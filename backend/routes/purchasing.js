// Purchase order workflow: Draft -> Approved -> Received, or Cancelled.
// Drafts come from reorder alerts or a manager's reorder button. Nothing is bought automatically:
// approval needs the purchasing.approve permission, and stock only increases when goods are received.
import express from "express";
import { HttpError, branchScoped, requireAuth, requireOrg, requirePermission, scoped } from "../middleware/auth.js";
import { Product, PurchaseOrder, StockMovement } from "../models/schemas.js";
import { audit } from "../services/audit.js";
import { genId } from "../services/ids.js";
import { evaluateReorderAlerts } from "../services/ml/reorder.js";
import { round2 } from "../services/sales.js";
import { num, oneOf, pageParams, str } from "../utils/validate.js";

const router = express.Router();
const tenant = [requireAuth, requireOrg];
const inventory = requirePermission("inventory.manage");
const approve = requirePermission("purchasing.approve");
export const PO_STATUSES = ["Draft", "Approved", "Received", "Cancelled", "Dispatched"];

function view(po) {
  if (!po) return null;
  const { _id, __v, organizationId, ...rest } = po;
  void _id;
  void __v;
  void organizationId;
  return rest;
}

async function findPo(req) {
  const po = await PurchaseOrder.findOne(scoped(req, { poNumber: str(req.params.poNumber, { max: 64 }) })).lean();
  if (!po) throw new HttpError(404, "Purchase order not found.", "NOT_FOUND");
  return po;
}

/** Atomically moves an order from one of `from` to `to`; fails if someone else changed it first. */
async function transition(req, po, from, update) {
  const updated = await PurchaseOrder.findOneAndUpdate(scoped(req, { poNumber: po.poNumber, status: { $in: from } }), update, { new: true }).lean();
  if (!updated) throw new HttpError(409, `This order is ${po.status.toLowerCase()} and cannot be changed this way.`, "PO_STATE");
  return updated;
}

function refreshAlerts(orgId) {
  return evaluateReorderAlerts(orgId).catch((err) => console.error("Reorder evaluation failed:", err.message));
}

router.get("/purchase-orders/list", tenant, async (req, res, next) => {
  try {
    const filter = { ...branchScoped(req), isHistorical: { $ne: true } };
    const status = oneOf(req.query.status, PO_STATUSES, { field: "Status" });
    if (status) filter.status = status;
    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 25, maxLimit: 100 });
    const [items, total, counts] = await Promise.all([
      PurchaseOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PurchaseOrder.countDocuments(filter),
      PurchaseOrder.aggregate([{ $match: { ...branchScoped(req), isHistorical: { $ne: true } } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    ]);
    res.json({ items: items.map(view), total, page, limit, counts: Object.fromEntries(counts.map((c) => [c._id, c.n])) });
  } catch (err) {
    next(err);
  }
});

router.get("/purchase-orders/:poNumber", tenant, async (req, res, next) => {
  try {
    res.json(view(await findPo(req)));
  } catch (err) {
    next(err);
  }
});

// Change quantities on a draft. A line with quantity 0 is removed.
router.put("/purchase-orders/:poNumber/lines", tenant, inventory, async (req, res, next) => {
  try {
    const po = await findPo(req);
    if (po.status !== "Draft") throw new HttpError(409, "Only draft orders can be edited.", "PO_STATE");
    const qtyBySku = new Map();
    for (const l of Array.isArray(req.body?.lines) ? req.body.lines.slice(0, 500) : []) {
      const sku = str(l?.sku, { max: 64 });
      if (sku) qtyBySku.set(sku, num(l.qty, { min: 0, max: 1e7, field: "Quantity" }) || 0);
    }
    const lines = po.lines
      .map((l) => {
        const qty = qtyBySku.has(l.sku) ? qtyBySku.get(l.sku) : l.qty;
        return { ...l, qty, lineTotal: l.unitCost === null || l.unitCost === undefined ? null : round2(l.unitCost * qty) };
      })
      .filter((l) => l.qty > 0);
    if (!lines.length) throw new HttpError(400, "An order needs at least one line. Cancel it instead.", "VALIDATION");
    const updated = await transition(req, po, ["Draft"], {
      lines,
      orderQty: lines.reduce((s, l) => s + l.qty, 0),
      totalAmount: lines.every((l) => l.lineTotal !== null) ? round2(lines.reduce((s, l) => s + l.lineTotal, 0)) : null,
    });
    await audit(req, "purchase_order.edited", { entityType: "purchase_order", entityId: po.poNumber, details: { lines: lines.length } });
    res.json(view(updated));
  } catch (err) {
    next(err);
  }
});

router.post("/purchase-orders/:poNumber/approve", tenant, approve, async (req, res, next) => {
  try {
    const po = await findPo(req);
    const updated = await transition(req, po, ["Draft"], { status: "Approved", approvedBy: req.user.name, approvedAt: new Date(), orderDate: new Date() });
    await audit(req, "purchase_order.approved", { entityType: "purchase_order", entityId: po.poNumber, details: { total: po.totalAmount } });
    await refreshAlerts(req.org.id); // approved quantities now count as incoming stock
    res.json(view(updated));
  } catch (err) {
    next(err);
  }
});

router.post("/purchase-orders/:poNumber/cancel", tenant, inventory, async (req, res, next) => {
  try {
    const po = await findPo(req);
    const updated = await transition(req, po, ["Draft", "Approved"], { status: "Cancelled", cancelledBy: req.user.name, cancelledAt: new Date() });
    await audit(req, "purchase_order.cancelled", { entityType: "purchase_order", entityId: po.poNumber });
    await refreshAlerts(req.org.id);
    res.json(view(updated));
  } catch (err) {
    next(err);
  }
});

// Goods arrived: adds every line to stock and records the movements.
router.post("/purchase-orders/:poNumber/receive", tenant, inventory, async (req, res, next) => {
  try {
    const po = await findPo(req);
    const updated = await transition(req, po, ["Approved"], { status: "Received", receivedBy: req.user.name, receivedDate: new Date() });
    const at = new Date().toISOString();
    for (const line of updated.lines) {
      const product = await Product.findOneAndUpdate(scoped(req, { sku: line.sku }), { $inc: { stock: line.qty }, ...(line.unitCost ? { $set: { costPrice: line.unitCost } } : {}) }, { new: true }).lean();
      if (!product) continue;
      await StockMovement.create({
        organizationId: req.org.id,
        branchId: req.branchId,
        id: genId("MOV"),
        timestamp: at,
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        type: "STOCK_IN",
        qtyChange: line.qty,
        balanceAfter: product.stock,
        unitCost: line.unitCost ?? null,
        reference: `Purchase Order ${po.poNumber}`,
        actor: req.user.name,
      });
    }
    await audit(req, "purchase_order.received", { entityType: "purchase_order", entityId: po.poNumber, details: { lines: updated.lines.length } });
    await refreshAlerts(req.org.id);
    res.json(view(updated));
  } catch (err) {
    next(err);
  }
});

export default router;
