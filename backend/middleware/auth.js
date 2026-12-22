import { ManagerUser } from "../models/schemas.js";
import { Branch, Organization, OrganizationMember } from "../models/tenancy.js";
import { hashDeviceKey, verifyToken } from "../utils/auth.js";

export const PERMISSIONS = {
  "org.manage": "Edit business profile, modules, branches and device keys",
  "members.manage": "Invite members and change roles and permissions",
  "catalog.manage": "Create and edit products, categories and offers",
  "inventory.manage": "Adjust stock and create purchase orders",
  "purchasing.approve": "Approve purchase orders before they are placed",
  "sales.view": "View transactions and sales records",
  "customers.view": "View customer records and personal details",
  "analytics.view": "View analytics, forecasts and intelligence pages",
  "ml.manage": "Train machine learning models and change ML settings",
  "imports.manage": "Import data and manage data sources",
  "smartshopping.operate": "Operate smart baskets, sessions and checkout",
  "settings.manage": "Change store settings",
  "audit.view": "View the audit log",
};

const ALL = Object.keys(PERMISSIONS);

export const ROLE_PERMISSIONS = {
  owner: ALL,
  manager: ALL.filter((p) => p !== "org.manage" && p !== "members.manage"),
  staff: ["inventory.manage", "smartshopping.operate", "sales.view"],
};

export function effectivePermissions(member) {
  const set = new Set(ROLE_PERMISSIONS[member.role] || []);
  if (member.role !== "owner") {
    for (const p of member.grantedPermissions || []) if (PERMISSIONS[p]) set.add(p);
    for (const p of member.revokedPermissions || []) set.delete(p);
  }
  return set;
}

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function bearerToken(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

export async function requireAuth(req, res, next) {
  try {
    const payload = verifyToken(bearerToken(req));
    if (!payload?.id) throw new HttpError(401, "Please sign in to continue.", "UNAUTHENTICATED");
    const user = await ManagerUser.findOne({ id: payload.id }).select("-passwordHash").lean();
    if (!user) throw new HttpError(401, "Your account no longer exists.", "UNAUTHENTICATED");
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// Resolves the active organization from X-Organization-Id (or the user's last workspace) and
// verifies membership on the server. The client-supplied ID is never trusted on its own.
export async function resolveOrganization(req) {
  const requested = String(req.headers["x-organization-id"] || "").trim();
  const memberships = await OrganizationMember.find({
    userId: req.user.id,
    status: "active",
  }).lean();
  if (memberships.length === 0) {
    throw new HttpError(409, "Create your business workspace to continue.", "ONBOARDING_REQUIRED");
  }

  let member;
  if (requested) {
    member = memberships.find((m) => m.organizationId === requested);
    if (!member) throw new HttpError(403, "You do not have access to this business.", "FORBIDDEN_ORG");
  } else {
    member =
      memberships.find((m) => m.organizationId === req.user.lastActiveOrganizationId) || memberships[0];
  }

  const org = await Organization.findOne({ id: member.organizationId, status: "active" }).lean();
  if (!org) throw new HttpError(403, "This business workspace is not available.", "FORBIDDEN_ORG");

  const requestedBranch = String(req.headers["x-branch-id"] || "").trim();
  let branchId = null;
  if (requestedBranch && requestedBranch !== "all") {
    const branch = await Branch.findOne({ id: requestedBranch, organizationId: org.id }).lean();
    if (!branch) throw new HttpError(403, "Unknown branch for this business.", "FORBIDDEN_BRANCH");
    branchId = branch.id;
  }
  if (member.branchIds?.length) {
    if (branchId && !member.branchIds.includes(branchId)) {
      throw new HttpError(403, "You do not have access to this branch.", "FORBIDDEN_BRANCH");
    }
    if (!branchId) branchId = member.branchIds[0];
  }

  req.org = org;
  req.member = member;
  req.branchId = branchId;
  req.permissions = effectivePermissions(member);
}

export async function requireOrg(req, res, next) {
  try {
    await resolveOrganization(req);
    next();
  } catch (err) {
    next(err);
  }
}

// Smart basket hardware authenticates with an organization device key instead of a user token.
export async function requireOrgOrDevice(req, res, next) {
  try {
    const deviceKey = String(req.headers["x-device-key"] || "").trim();
    if (deviceKey) {
      const org = await Organization.findOne({
        deviceKeyHash: hashDeviceKey(deviceKey),
        status: "active",
      }).lean();
      if (!org) throw new HttpError(401, "Invalid device key.", "UNAUTHENTICATED");
      req.org = org;
      req.device = true;
      req.branchId = null;
      req.permissions = new Set(["smartshopping.operate"]);
      req.user = { id: "device", email: null, name: "Smart Basket Device" };
      return next();
    }
    await new Promise((resolve, reject) => requireAuth(req, res, (e) => (e ? reject(e) : resolve())));
    await resolveOrganization(req);
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(...perms) {
  return (req, res, next) => {
    const missing = perms.filter((p) => !req.permissions?.has(p));
    if (missing.length) {
      return next(new HttpError(403, "You do not have permission to do this.", "FORBIDDEN_PERMISSION"));
    }
    next();
  };
}

export function requireModule(moduleKey) {
  return (req, res, next) => {
    if (!req.org?.modules?.[moduleKey]) {
      return next(
        new HttpError(403, "This module is not enabled for your business.", "MODULE_DISABLED")
      );
    }
    next();
  };
}

// Filter helpers so every query is scoped to the caller's organization (and branch, when chosen).
export function scoped(req, extra = {}) {
  return { ...extra, organizationId: req.org.id };
}

export function branchScoped(req, extra = {}) {
  const filter = scoped(req, extra);
  if (req.branchId) filter.branchId = req.branchId;
  return filter;
}
