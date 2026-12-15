import express from "express";
import { ManagerUser } from "../models/schemas.js";
import { Branch, Organization, OrganizationMember } from "../models/tenancy.js";
import { HttpError, effectivePermissions, requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { audit } from "../services/audit.js";
import { genId } from "../services/ids.js";
import { hashPassword, signToken, verifyPassword } from "../utils/auth.js";
import { compact, email as emailField, str } from "../utils/validate.js";

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: "auth" });

function safeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    shift: user.shift,
    lastActiveOrganizationId: user.lastActiveOrganizationId || null,
    lastActiveBranchId: user.lastActiveBranchId || null,
  };
}

// Invitations are keyed by email; they become active when that person signs in or registers.
async function acceptInvitations(user) {
  await OrganizationMember.updateMany(
    { email: user.email, status: "invited", userId: null },
    { $set: { userId: user.id, status: "active" } }
  );
}

export async function buildWorkspaces(user) {
  const memberships = await OrganizationMember.find({ userId: user.id, status: "active" }).lean();
  const orgIds = memberships.map((m) => m.organizationId);
  const [orgs, branches] = await Promise.all([
    Organization.find({ id: { $in: orgIds }, status: "active" }).lean(),
    Branch.find({ organizationId: { $in: orgIds }, status: "active" }).sort({ isPrimary: -1, name: 1 }).lean(),
  ]);
  return orgs.map((org) => {
    const member = memberships.find((m) => m.organizationId === org.id);
    const allowed = member.branchIds?.length ? new Set(member.branchIds) : null;
    return {
      id: org.id,
      name: org.name,
      businessType: org.businessType,
      currency: org.currency,
      timezone: org.timezone,
      modules: org.modules,
      onboarding: org.onboarding,
      isDemo: org.isDemo,
      containsSampleData: org.containsSampleData,
      dataStatus: org.dataStatus,
      role: member.role,
      permissions: [...effectivePermissions(member)],
      branches: branches
        .filter((b) => b.organizationId === org.id && (!allowed || allowed.has(b.id)))
        .map((b) => ({ id: b.id, name: b.name, code: b.code, isPrimary: b.isPrimary })),
      allBranchesAccess: !allowed,
    };
  });
}

async function sessionPayload(user) {
  const workspaces = await buildWorkspaces(user);
  return {
    user: safeUser(user),
    workspaces,
    needsOnboarding:
      workspaces.length === 0 ||
      workspaces.every((w) => w.role === "owner" && w.onboarding?.status !== "completed"),
  };
}

router.post("/register", authLimiter, async (req, res, next) => {
  try {
    const name = str(req.body.name, { max: 120, required: true, field: "Name" });
    const email = emailField(req.body.email, { required: true });
    const phone = str(req.body.phone, { max: 30, field: "Phone" }) || "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    if (password.length < 8 || password.length > 200) {
      throw new HttpError(400, "Password must be at least 8 characters.", "VALIDATION");
    }
    if (await ManagerUser.exists({ email })) {
      throw new HttpError(409, "An account with this email already exists.", "EMAIL_TAKEN");
    }
    const user = (
      await ManagerUser.create({
        id: genId("USR"),
        name,
        email,
        phone,
        passwordHash: hashPassword(password),
        role: "Business Owner",
      })
    ).toObject();
    await acceptInvitations(user);
    await audit({ user, ip: req.ip }, "user.registered", { entityType: "user", entityId: user.id });
    const token = signToken({ id: user.id, email: user.email });
    res.status(201).json({ token, ...(await sessionPayload(user)) });
  } catch (err) {
    next(err);
  }
});

router.post("/login", authLimiter, async (req, res, next) => {
  try {
    const email = emailField(req.body.email, { required: true });
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const user = await ManagerUser.findOne({ email }).lean();
    if (!user || !password || !verifyPassword(password, user.passwordHash)) {
      throw new HttpError(401, "Invalid email or password.", "INVALID_CREDENTIALS");
    }
    await acceptInvitations(user);
    const token = signToken({ id: user.id, email: user.email });
    res.json({ token, ...(await sessionPayload(user)) });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    res.json(await sessionPayload(req.user));
  } catch (err) {
    next(err);
  }
});

router.put("/profile", requireAuth, async (req, res, next) => {
  try {
    const updates = compact({
      name: str(req.body.name, { max: 120, field: "Name" }),
      phone: str(req.body.phone, { max: 30, field: "Phone" }),
      role: str(req.body.role, { max: 80, field: "Job title" }),
      shift: str(req.body.shift, { max: 80, field: "Shift" }),
    });
    const updated = await ManagerUser.findOneAndUpdate({ id: req.user.id }, { $set: updates }, { new: true })
      .select("-passwordHash")
      .lean();
    res.json({ user: safeUser(updated) });
  } catch (err) {
    next(err);
  }
});

export default router;
