import express from "express";
import { ManagerUser, StoreSettings } from "../models/schemas.js";
import { AuditLog, Branch, MODULE_KEYS, Organization, OrganizationMember } from "../models/tenancy.js";
import {
  HttpError,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  requireAuth,
  requireModule,
  requireOrg,
  requirePermission,
} from "../middleware/auth.js";
import { audit } from "../services/audit.js";
import { genId } from "../services/ids.js";
import { generateDeviceKey, hashDeviceKey, hashPassword } from "../utils/auth.js";
import { buildWorkspaces } from "./auth.js";
import { bool, compact, email as emailField, num, oneOf, pageParams, str } from "../utils/validate.js";

const router = express.Router();

const BUSINESS_TYPES = [
  "Supermarket",
  "Hypermarket",
  "Grocery Store",
  "Convenience Store",
  "Department Store",
  "Pharmacy",
  "Specialty Retail",
  "Other",
];
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "LKR", "NPR", "BDT"];

function readBusinessInfo(body, { partial = false } = {}) {
  const required = !partial;
  const address = body.address && typeof body.address === "object" ? body.address : {};
  return compact({
    name: str(body.name, { max: 120, required, field: "Business name" }),
    businessType: oneOf(body.businessType, BUSINESS_TYPES, { field: "Business type", required }),
    ownerName: str(body.ownerName, { max: 120, required, field: "Owner name" }),
    email: emailField(body.email, { required, field: "Business email" }),
    phone: str(body.phone, { max: 30, required, field: "Phone number" }),
    address:
      body.address === undefined
        ? undefined
        : compact({
            line1: str(address.line1, { max: 200, required, field: "Address" }),
            line2: str(address.line2, { max: 200, field: "Address line 2" }),
            city: str(address.city, { max: 80, required, field: "City" }),
            state: str(address.state, { max: 80, field: "State" }),
            postalCode: str(address.postalCode, { max: 12, field: "PIN code" }),
            country: str(address.country, { max: 60, field: "Country" }) || "India",
          }),
    gstin: str(body.gstin, { max: 15, field: "GSTIN" }),
    currency: oneOf(body.currency, CURRENCIES, { field: "Currency", required }),
    timezone: str(body.timezone, { max: 60, required, field: "Time zone" }),
    financialYearStartMonth: num(body.financialYearStartMonth, {
      min: 1,
      max: 12,
      integer: true,
      field: "Financial year start month",
    }),
    plannedBranchCount: num(body.plannedBranchCount, { min: 1, max: 500, integer: true, field: "Number of branches" }),
  });
}

function readModules(raw) {
  if (!raw || typeof raw !== "object") return undefined;
  const modules = {};
  for (const key of MODULE_KEYS) modules[key] = bool(raw[key]) ?? false;
  if (!Object.values(modules).some(Boolean)) {
    throw new HttpError(400, "Select at least one module.", "VALIDATION");
  }
  return modules;
}

function validTimezone(tz) {
  try {
    new Intl.DateTimeFormat("en-IN", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

router.get("/permissions", (req, res) => {
  res.json({ permissions: PERMISSIONS, roles: ROLE_PERMISSIONS, modules: MODULE_KEYS });
});

router.get("/", requireAuth, async (req, res, next) => {
  try {
    res.json({ workspaces: await buildWorkspaces(req.user) });
  } catch (err) {
    next(err);
  }
});

// Onboarding steps 1 and 2: business information and modules.
router.post("/", requireAuth, async (req, res, next) => {
  try {
    const info = readBusinessInfo(req.body);
    if (!validTimezone(info.timezone)) throw new HttpError(400, "Time zone is not valid.", "VALIDATION");
    const modules = readModules(req.body.modules);
    if (!modules) throw new HttpError(400, "Select at least one module.", "VALIDATION");

    const owned = await OrganizationMember.countDocuments({ userId: req.user.id, role: "owner" });
    if (owned >= 10) throw new HttpError(400, "You can own at most 10 businesses.", "LIMIT");

    const rawBranches = Array.isArray(req.body.branches) ? req.body.branches.slice(0, 50) : [];
    const branchInputs = rawBranches
      .map((b, i) => ({
        name: str(b?.name, { max: 80, field: `Branch ${i + 1} name` }),
        city: str(b?.city, { max: 80, field: `Branch ${i + 1} city` }),
        address: str(b?.address, { max: 200, field: `Branch ${i + 1} address` }),
      }))
      .filter((b) => b.name);
    if (branchInputs.length === 0) branchInputs.push({ name: "Main Branch", city: info.address?.city });
    const names = new Set(branchInputs.map((b) => b.name.toLowerCase()));
    if (names.size !== branchInputs.length) throw new HttpError(400, "Branch names must be unique.", "VALIDATION");

    const orgId = genId("ORG");
    const org = await Organization.create({
      ...info,
      id: orgId,
      plannedBranchCount: info.plannedBranchCount || branchInputs.length,
      modules,
      onboarding: { status: "in_progress", step: 3 },
      createdBy: req.user.id,
    });
    const branches = await Branch.insertMany(
      branchInputs.map((b, i) => ({
        id: genId("BR"),
        organizationId: orgId,
        name: b.name,
        city: b.city,
        address: b.address,
        code: `B${String(i + 1).padStart(2, "0")}`,
        isPrimary: i === 0,
      }))
    );
    await OrganizationMember.create({
      id: genId("MEM"),
      organizationId: orgId,
      userId: req.user.id,
      email: req.user.email,
      role: "owner",
    });
    await StoreSettings.create({
      id: `SET-${orgId}`,
      organizationId: orgId,
      storeName: info.name,
      gstin: info.gstin,
      defaultWeightToleranceGrams: 15,
    });
    await ManagerUser.updateOne(
      { id: req.user.id },
      { $set: { lastActiveOrganizationId: orgId, lastActiveBranchId: null } }
    );
    await audit({ user: req.user, ip: req.ip, org: { id: orgId } }, "organization.created", {
      entityType: "organization",
      entityId: orgId,
      details: { modules, branches: branches.length },
    });
    res.status(201).json({ organization: org.toObject(), workspaces: await buildWorkspaces(req.user) });
  } catch (err) {
    next(err);
  }
});

router.post("/switch", requireAuth, async (req, res, next) => {
  try {
    const organizationId = str(req.body.organizationId, { max: 60, required: true, field: "organizationId" });
    const member = await OrganizationMember.findOne({
      organizationId,
      userId: req.user.id,
      status: "active",
    }).lean();
    if (!member) throw new HttpError(403, "You do not have access to this business.", "FORBIDDEN_ORG");
    let branchId = str(req.body.branchId, { max: 60 }) || null;
    if (branchId) {
      const branch = await Branch.exists({ id: branchId, organizationId });
      const allowed = !member.branchIds?.length || member.branchIds.includes(branchId);
      if (!branch || !allowed) throw new HttpError(403, "You do not have access to this branch.", "FORBIDDEN_BRANCH");
    }
    await ManagerUser.updateOne(
      { id: req.user.id },
      { $set: { lastActiveOrganizationId: organizationId, lastActiveBranchId: branchId } }
    );
    res.json({ ok: true, organizationId, branchId });
  } catch (err) {
    next(err);
  }
});

// Everything below acts on the caller's active, membership-verified organization.
router.use("/current", requireAuth, requireOrg);

router.get("/current", async (req, res, next) => {
  try {
    const branches = await Branch.find({ organizationId: req.org.id }).sort({ isPrimary: -1, name: 1 }).lean();
    res.json({
      organization: req.org,
      branches,
      role: req.member.role,
      permissions: [...req.permissions],
      activeBranchId: req.branchId,
    });
  } catch (err) {
    next(err);
  }
});

router.put("/current", requirePermission("org.manage"), async (req, res, next) => {
  try {
    const info = readBusinessInfo(req.body, { partial: true });
    if (info.timezone && !validTimezone(info.timezone)) {
      throw new HttpError(400, "Time zone is not valid.", "VALIDATION");
    }
    const set = { ...info };
    if (info.address) {
      delete set.address;
      for (const [k, v] of Object.entries(info.address)) set[`address.${k}`] = v;
    }
    const modules = readModules(req.body.modules);
    if (modules) for (const [k, v] of Object.entries(modules)) set[`modules.${k}`] = v;

    const ob = req.body.onboarding;
    if (ob && typeof ob === "object") {
      const step = num(ob.step, { min: 1, max: 4, integer: true, field: "Onboarding step" });
      const choice = oneOf(ob.dataImportChoice, ["import", "skip"], { field: "Data import choice" });
      const status = oneOf(ob.status, ["in_progress", "completed"], { field: "Onboarding status" });
      if (step) set["onboarding.step"] = step;
      if (choice) set["onboarding.dataImportChoice"] = choice;
      if (status) {
        set["onboarding.status"] = status;
        if (status === "completed") set["onboarding.completedAt"] = new Date();
      }
    }
    const updated = await Organization.findOneAndUpdate({ id: req.org.id }, { $set: set }, { new: true }).lean();
    if (info.name) await StoreSettings.updateOne({ organizationId: req.org.id }, { $set: { storeName: info.name } });
    await audit(req, "organization.updated", {
      entityType: "organization",
      entityId: req.org.id,
      details: { fields: Object.keys(set) },
    });
    res.json({ organization: updated });
  } catch (err) {
    next(err);
  }
});

// Branches
router.get("/current/branches", async (req, res, next) => {
  try {
    res.json(await Branch.find({ organizationId: req.org.id }).sort({ isPrimary: -1, name: 1 }).lean());
  } catch (err) {
    next(err);
  }
});

function readBranch(body, { partial = false } = {}) {
  return compact({
    name: str(body.name, { max: 80, required: !partial, field: "Branch name" }),
    code: str(body.code, { max: 20, field: "Branch code" }),
    address: str(body.address, { max: 200, field: "Address" }),
    city: str(body.city, { max: 80, field: "City" }),
    phone: str(body.phone, { max: 30, field: "Phone" }),
    status: oneOf(body.status, ["active", "inactive"], { field: "Status" }),
  });
}

router.post("/current/branches", requirePermission("org.manage"), async (req, res, next) => {
  try {
    const data = readBranch(req.body);
    if (await Branch.exists({ organizationId: req.org.id, name: data.name })) {
      throw new HttpError(409, "A branch with this name already exists.", "DUPLICATE");
    }
    const count = await Branch.countDocuments({ organizationId: req.org.id });
    if (count >= 500) throw new HttpError(400, "Branch limit reached.", "LIMIT");
    const branch = await Branch.create({
      ...data,
      id: genId("BR"),
      organizationId: req.org.id,
      code: data.code || `B${String(count + 1).padStart(2, "0")}`,
      isPrimary: count === 0,
    });
    await audit(req, "branch.created", { entityType: "branch", entityId: branch.id, details: { name: branch.name } });
    res.status(201).json(branch);
  } catch (err) {
    next(err);
  }
});

router.put("/current/branches/:id", requirePermission("org.manage"), async (req, res, next) => {
  try {
    const data = readBranch(req.body, { partial: true });
    const branch = await Branch.findOne({ id: req.params.id, organizationId: req.org.id });
    if (!branch) throw new HttpError(404, "Branch not found.", "NOT_FOUND");
    if (data.status === "inactive" && branch.isPrimary) {
      throw new HttpError(400, "The primary branch cannot be deactivated.", "VALIDATION");
    }
    if (data.name && data.name !== branch.name) {
      if (await Branch.exists({ organizationId: req.org.id, name: data.name })) {
        throw new HttpError(409, "A branch with this name already exists.", "DUPLICATE");
      }
    }
    Object.assign(branch, data);
    await branch.save();
    await audit(req, "branch.updated", { entityType: "branch", entityId: branch.id, details: data });
    res.json(branch);
  } catch (err) {
    next(err);
  }
});

// Members & permissions
function readMemberAccess(body, branchIds) {
  const perms = (list) =>
    Array.isArray(list) ? [...new Set(list.filter((p) => typeof p === "string" && PERMISSIONS[p]))] : undefined;
  const branches = Array.isArray(body.branchIds)
    ? [...new Set(body.branchIds.filter((b) => typeof b === "string"))]
    : undefined;
  if (branches && branches.some((b) => !branchIds.has(b))) {
    throw new HttpError(400, "One of the selected branches does not belong to this business.", "VALIDATION");
  }
  return compact({
    role: oneOf(body.role, ["owner", "manager", "staff"], { field: "Role" }),
    grantedPermissions: perms(body.grantedPermissions),
    revokedPermissions: perms(body.revokedPermissions),
    branchIds: branches,
  });
}

async function orgBranchIds(orgId) {
  return new Set((await Branch.find({ organizationId: orgId }, { id: 1 }).lean()).map((b) => b.id));
}

router.get("/current/members", requirePermission("members.manage"), async (req, res, next) => {
  try {
    const members = await OrganizationMember.find({ organizationId: req.org.id }).sort({ createdAt: 1 }).lean();
    const users = await ManagerUser.find({ id: { $in: members.map((m) => m.userId).filter(Boolean) } })
      .select("id name phone")
      .lean();
    res.json(
      members.map((m) => ({
        ...m,
        name: users.find((u) => u.id === m.userId)?.name || null,
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.post("/current/members", requirePermission("members.manage"), async (req, res, next) => {
  try {
    const email = emailField(req.body.email, { required: true });
    const access = readMemberAccess(req.body, await orgBranchIds(req.org.id));
    if (!access.role) throw new HttpError(400, "Role is required.", "VALIDATION");
    if (access.role === "owner" && req.member.role !== "owner") {
      throw new HttpError(403, "Only an owner can add another owner.", "FORBIDDEN_PERMISSION");
    }
    if (await OrganizationMember.exists({ organizationId: req.org.id, email })) {
      throw new HttpError(409, "This person is already a member or has been invited.", "DUPLICATE");
    }

    let user = await ManagerUser.findOne({ email }).lean();
    if (!user) {
      const name = str(req.body.name, { max: 120, required: true, field: "Full name" });
      const password = typeof req.body.password === "string" ? req.body.password : "";
      if (password.length < 8 || password.length > 200) {
        throw new HttpError(400, "Password must be at least 8 characters.", "VALIDATION");
      }
      user = (
        await ManagerUser.create({
          id: genId("USR"),
          name,
          email,
          passwordHash: hashPassword(password),
          role: access.role === "owner" ? "Business Owner" : access.role === "manager" ? "Store Manager" : "Store Staff",
          lastActiveOrganizationId: req.org.id,
        })
      ).toObject();
    }

    const member = await OrganizationMember.create({
      ...access,
      id: genId("MEM"),
      organizationId: req.org.id,
      email,
      userId: user.id,
      status: "active",
      invitedBy: req.user.id,
    });
    await audit(req, "member.added", {
      entityType: "member",
      entityId: member.id,
      details: { email, role: access.role, status: member.status },
    });
    res.status(201).json(member);
  } catch (err) {
    next(err);
  }
});

async function assertOwnerRemains(orgId, excludingMemberId) {
  const owners = await OrganizationMember.countDocuments({
    organizationId: orgId,
    role: "owner",
    status: "active",
    id: { $ne: excludingMemberId },
  });
  if (owners === 0) throw new HttpError(400, "A business must keep at least one active owner.", "LAST_OWNER");
}

const SUPER_ADMIN_EMAIL = "admin@gmail.com";

router.put("/current/members/:id", requirePermission("members.manage"), async (req, res, next) => {
  try {
    const member = await OrganizationMember.findOne({ id: req.params.id, organizationId: req.org.id });
    if (!member) throw new HttpError(404, "Member not found.", "NOT_FOUND");
    if (String(member.email || "").toLowerCase() === SUPER_ADMIN_EMAIL) {
      throw new HttpError(403, `${SUPER_ADMIN_EMAIL} is the protected Super Admin and cannot be modified.`, "SUPER_ADMIN_PROTECTED");
    }
    const access = readMemberAccess(req.body, await orgBranchIds(req.org.id));
    const status = oneOf(req.body.status, ["active", "disabled"], { field: "Status" });
    const touchesOwner = member.role === "owner" || access.role === "owner";
    if (touchesOwner && req.member.role !== "owner") {
      throw new HttpError(403, "Only an owner can change an owner.", "FORBIDDEN_PERMISSION");
    }
    if (member.role === "owner" && ((access.role && access.role !== "owner") || status === "disabled")) {
      await assertOwnerRemains(req.org.id, member.id);
    }
    Object.assign(member, access);
    if (status && member.userId) member.status = status;
    await member.save();
    await audit(req, "member.updated", { entityType: "member", entityId: member.id, details: { ...access, status } });
    res.json(member);
  } catch (err) {
    next(err);
  }
});

router.delete("/current/members/:id", requirePermission("members.manage"), async (req, res, next) => {
  try {
    const member = await OrganizationMember.findOne({ id: req.params.id, organizationId: req.org.id });
    if (!member) throw new HttpError(404, "Member not found.", "NOT_FOUND");
    if (String(member.email || "").toLowerCase() === SUPER_ADMIN_EMAIL) {
      throw new HttpError(403, `${SUPER_ADMIN_EMAIL} is the protected Super Admin and cannot be deleted.`, "SUPER_ADMIN_PROTECTED");
    }
    if (member.role === "owner") {
      if (req.member.role !== "owner") throw new HttpError(403, "Only an owner can remove an owner.", "FORBIDDEN_PERMISSION");
      await assertOwnerRemains(req.org.id, member.id);
    }
    await member.deleteOne();
    await audit(req, "member.removed", { entityType: "member", entityId: member.id, details: { email: member.email } });
    res.json({ removed: true });
  } catch (err) {
    next(err);
  }
});

// Smart basket device key: returned once, stored only as a hash.
router.post(
  "/current/device-key",
  requirePermission("org.manage"),
  requireModule("smartShopping"),
  async (req, res, next) => {
    try {
      const key = generateDeviceKey();
      await Organization.updateOne(
        { id: req.org.id },
        { $set: { deviceKeyHash: hashDeviceKey(key), deviceKeyPrefix: key.slice(0, 9) } }
      );
      await audit(req, "device_key.rotated", { entityType: "organization", entityId: req.org.id });
      res.status(201).json({ deviceKey: key, prefix: key.slice(0, 9) });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/current/audit-logs", requirePermission("audit.view"), async (req, res, next) => {
  try {
    const { page, limit, skip } = pageParams(req.query, { defaultLimit: 50 });
    const filter = { organizationId: req.org.id };
    const [items, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ]);
    res.json({ items, total, page, limit });
  } catch (err) {
    next(err);
  }
});

export default router;
