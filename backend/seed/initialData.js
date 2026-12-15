import {
  ALERTS,
  CATEGORIES,
  CUSTOMERS,
  FORECAST_SERIES_BY_SKU,
  OFFERS,
  PRODUCTS,
  RECOMMENDATION_RULES,
  SHOPPING_SESSIONS,
  SMART_BASKETS,
  STOCK_MOVEMENTS,
  TRANSACTIONS,
  WEIGHT_VERIFICATION_LOGS,
} from "./data/indianSupermarketData.js";
import {
  Alert,
  Category,
  Customer,
  DemandForecast,
  Offer,
  Product,
  RecommendationRule,
  ShoppingSession,
  SmartBasket,
  StockMovement,
  StoreSettings,
  Transaction,
  WeightVerificationLog,
} from "../models/schemas.js";
import { Branch, Organization, OrganizationMember } from "../models/tenancy.js";
import { genId } from "../services/ids.js";

export const DEMO_ORG_ID = "ORG-DEMO";
const DEMO_BRANCH_ID = "BR-DEMO-MAIN";

// Global identifiers in the sample data get a suffix so the demo workspace never collides
// with (or shares records with) a real business.
const ID_FIELDS = [
  "id",
  "customerId",
  "sessionId",
  "deviceId",
  "basketId",
  "currentSessionId",
  "productId",
  "antecedentProductId",
  "consequentProductId",
];

function toDemo(record, { branch = false } = {}) {
  const copy = JSON.parse(JSON.stringify(record));
  for (const f of ID_FIELDS) if (copy[f]) copy[f] = `${copy[f]}-DEMO`;
  if (Array.isArray(copy.items)) {
    copy.items = copy.items.map((it) => ({ ...it, productId: it.productId ? `${it.productId}-DEMO` : it.productId }));
  }
  copy.organizationId = DEMO_ORG_ID;
  if (branch) copy.branchId = DEMO_BRANCH_ID;
  return copy;
}

/**
 * Seeds the sample Indian supermarket dataset into a dedicated, clearly flagged demo
 * workspace. Runs only when SEED_DEMO_DATA=true; real workspaces are never seeded.
 */
export async function seedDemoOrganizationIfEnabled() {
  if (process.env.SEED_DEMO_DATA !== "true") return { seeded: false };
  // DEMO_MEMBER_EMAILS: comma-separated accounts that may open the demo workspace.
  const demoEmails = String(process.env.DEMO_MEMBER_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  for (const email of demoEmails) {
    await OrganizationMember.updateOne(
      { organizationId: DEMO_ORG_ID, email },
      { $setOnInsert: { id: genId("MEM"), organizationId: DEMO_ORG_ID, email, role: "manager", status: "invited" } },
      { upsert: true }
    );
  }
  if (await Organization.exists({ id: DEMO_ORG_ID })) return { seeded: false };

  await Organization.create({
    id: DEMO_ORG_ID,
    name: "Demo Supermarket (sample data)",
    modules: { retailIntelligence: true, retailOperations: true, smartShopping: true },
    onboarding: { status: "completed", step: 4, completedAt: new Date() },
    isDemo: true,
    containsSampleData: true,
  });
  await Branch.create({
    id: DEMO_BRANCH_ID,
    organizationId: DEMO_ORG_ID,
    name: "Demo Branch",
    code: "DEMO",
    isPrimary: true,
  });

  const sets = [
    [Category, CATEGORIES, false],
    [Product, PRODUCTS, false],
    [Customer, CUSTOMERS, false],
    [SmartBasket, SMART_BASKETS, true],
    [ShoppingSession, SHOPPING_SESSIONS, true],
    [WeightVerificationLog, WEIGHT_VERIFICATION_LOGS, true],
    [Transaction, TRANSACTIONS, true],
    [StockMovement, STOCK_MOVEMENTS, true],
    [Offer, OFFERS, false],
    [RecommendationRule, RECOMMENDATION_RULES, false],
    [Alert, ALERTS, false],
  ];
  for (const [Model, records, branch] of sets) {
    await Model.insertMany(records.map((r) => toDemo(r, { branch })), { ordered: false });
  }
  await DemandForecast.insertMany(
    Object.values(FORECAST_SERIES_BY_SKU).map((f) => ({ ...toDemo(f), isSimulated: true }))
  );
  await Transaction.updateMany({ organizationId: DEMO_ORG_ID }, [
    {
      $set: {
        transactionDate: { $convert: { input: "$timestamp", to: "date", onError: null, onNull: null } },
        source: "smart_basket",
        netAmount: "$finalAmount",
      },
    },
  ]);
  await StoreSettings.create({
    id: `SET-${DEMO_ORG_ID}`,
    organizationId: DEMO_ORG_ID,
    storeName: "Demo Supermarket (sample data)",
    defaultWeightToleranceGrams: 15,
  });
  return { seeded: true };
}
