import mongoose from "mongoose";
import { ManagerUser, StoreSettings, TENANT_MODELS } from "../models/schemas.js";
import { Branch, Migration, Organization, OrganizationMember } from "../models/tenancy.js";
import { genId } from "./ids.js";

export const TENANCY_MIGRATION_KEY = "2026-12-tenancy-v1";
export const LEGACY_ORG_ID = "ORG-RM1X";
export const LEGACY_BRANCH_ID = "BR-RM1X-MAIN";

// Models whose records belong to a branch rather than to the organization as a whole.
const BRANCH_LEVEL = new Set([
  "SmartBasket",
  "ShoppingSession",
  "WeightVerificationLog",
  "Transaction",
  "StockMovement",
  "PurchaseOrder",
]);

// 1.x single-field unique indexes that would block the same SKU/code in two businesses.
const LEGACY_INDEXES = {
  products: ["sku_1", "barcode_1"],
  offers: ["code_1"],
  demandforecasts: ["sku_1"],
};

const missingOrg = { $or: [{ organizationId: { $exists: false } }, { organizationId: null }] };

async function dropLegacyIndexes(log, dryRun) {
  const db = mongoose.connection.db;
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [collection, names] of Object.entries(LEGACY_INDEXES)) {
    if (!existing.has(collection)) continue;
    const indexes = await db.collection(collection).indexes();
    for (const name of names) {
      if (!indexes.some((i) => i.name === name)) continue;
      log.push(`drop index ${collection}.${name}`);
      if (!dryRun) await db.collection(collection).dropIndex(name);
    }
  }
}

/**
 * Moves RetailMiner 1.x data into a tenant workspace. Idempotent and additive:
 * it only sets organizationId/branchId where missing and never deletes records.
 */
export async function runTenancyMigration({ dryRun = false } = {}) {
  const log = [];
  const done = await Migration.findOne({ key: TENANCY_MIGRATION_KEY }).lean();
  if (done?.status === "completed" && !dryRun) return { skipped: true, log };

  if (!dryRun) {
    // Single-runner lock: a "running" marker younger than 5 minutes means another instance is on it.
    const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
    const lock = await Migration.findOneAndUpdate(
      {
        key: TENANCY_MIGRATION_KEY,
        $or: [{ status: "failed" }, { status: "running", startedAt: { $lt: staleBefore } }],
      },
      { $set: { status: "running", startedAt: new Date() } },
      { new: true }
    ).catch(() => null);
    if (!lock) {
      try {
        await Migration.create({ key: TENANCY_MIGRATION_KEY, status: "running", startedAt: new Date() });
      } catch {
        return { skipped: true, reason: "migration already running", log };
      }
    }
  }

  try {
    await dropLegacyIndexes(log, dryRun);

    const counts = {};
    for (const [name, Model] of Object.entries(TENANT_MODELS)) {
      counts[name] = await Model.countDocuments(missingOrg);
    }
    const legacyRecords = Object.values(counts).reduce((s, n) => s + n, 0);
    const memberUserIds = await OrganizationMember.distinct("userId", { userId: { $ne: null } });
    const legacyUsers = await ManagerUser.find({ id: { $nin: memberUserIds } })
      .sort({ createdAt: 1 })
      .lean();
    log.push(`legacy records: ${legacyRecords}`, `users without a workspace: ${legacyUsers.length}`);

    if (legacyRecords === 0 && legacyUsers.length === 0) {
      if (!dryRun) await markDone({ legacyRecords, counts });
      return { migrated: false, counts, log };
    }

    if (dryRun) return { dryRun: true, counts, legacyUsers: legacyUsers.length, log };

    const settings = await StoreSettings.findOne({ id: "STORE-DEFAULT" }).lean();
    let org = await Organization.findOne({ id: LEGACY_ORG_ID }).lean();
    if (!org) {
      org = (
        await Organization.create({
          id: LEGACY_ORG_ID,
          name: settings?.storeName || legacyUsers[0]?.storeName || "My Supermarket",
          ownerName: legacyUsers[0]?.name,
          email: legacyUsers[0]?.email,
          gstin: settings?.gstin,
          modules: { retailIntelligence: true, retailOperations: true, smartShopping: true },
          onboarding: { status: "completed", step: 4, completedAt: new Date() },
          containsSampleData: true,
          createdBy: legacyUsers[0]?.id,
        })
      ).toObject();
      log.push(`created organization ${org.id} (${org.name})`);
    }
    await Branch.updateOne(
      { id: LEGACY_BRANCH_ID },
      {
        $setOnInsert: {
          id: LEGACY_BRANCH_ID,
          organizationId: org.id,
          name: "Main Branch",
          code: "MAIN",
          isPrimary: true,
        },
      },
      { upsert: true }
    );

    for (const [name, Model] of Object.entries(TENANT_MODELS)) {
      if (!counts[name]) continue;
      const set = { organizationId: org.id };
      if (BRANCH_LEVEL.has(name)) set.branchId = LEGACY_BRANCH_ID;
      const res = await Model.updateMany(missingOrg, { $set: set });
      log.push(`${name}: tagged ${res.modifiedCount}`);
    }

    // 1.x transactions were all smart basket checkouts that already deducted stock.
    await TENANT_MODELS.Transaction.updateMany(
      { organizationId: org.id, transactionDate: null },
      [
        {
          $set: {
            transactionDate: {
              $convert: { input: "$timestamp", to: "date", onError: null, onNull: null },
            },
            source: { $ifNull: ["$source", "smart_basket"] },
            type: { $ifNull: ["$type", "sale"] },
            saleStatus: { $ifNull: ["$saleStatus", "completed"] },
            inventoryImpact: { $ifNull: ["$inventoryImpact", "applied"] },
            netAmount: { $ifNull: ["$netAmount", "$finalAmount"] },
          },
        },
      ]
    );
    // Seeded 1.x forecasts were never computed from sales.
    await TENANT_MODELS.DemandForecast.updateMany(
      { organizationId: org.id, isSimulated: { $ne: true } },
      { $set: { isSimulated: true } }
    );

    for (const [idx, user] of legacyUsers.entries()) {
      const hasOwner = await OrganizationMember.exists({ organizationId: org.id, role: "owner" });
      await OrganizationMember.updateOne(
        { organizationId: org.id, email: user.email },
        {
          $setOnInsert: {
            id: genId("MEM"),
            organizationId: org.id,
            email: user.email,
            role: !hasOwner && idx === 0 ? "owner" : "manager",
          },
          $set: { userId: user.id, status: "active" },
        },
        { upsert: true }
      );
      await ManagerUser.updateOne(
        { id: user.id, lastActiveOrganizationId: null },
        { $set: { lastActiveOrganizationId: org.id } }
      );
    }
    log.push(`added ${legacyUsers.length} member(s)`);

    await markDone({ legacyRecords, counts, organizationId: org.id });
    return { migrated: true, organizationId: org.id, counts, log };
  } catch (err) {
    if (!dryRun) {
      await Migration.updateOne(
        { key: TENANCY_MIGRATION_KEY },
        { $set: { status: "failed", details: { error: err.message } } }
      );
    }
    throw err;
  }
}

async function markDone(details) {
  await Migration.updateOne(
    { key: TENANCY_MIGRATION_KEY },
    { $set: { status: "completed", completedAt: new Date(), details } },
    { upsert: true }
  );
}
