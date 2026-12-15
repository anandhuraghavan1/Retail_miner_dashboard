import { AuditLog } from "../models/tenancy.js";

// Best-effort audit trail: an audit failure must never break the business operation.
export async function audit(req, action, { entityType, entityId, details } = {}) {
  try {
    await AuditLog.create({
      organizationId: req.org?.id || details?.organizationId || null,
      branchId: req.branchId || null,
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || null,
      action,
      entityType,
      entityId,
      details,
      ip: req.ip,
    });
  } catch (err) {
    console.error("audit log failed:", err.message);
  }
}
