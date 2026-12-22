// Intelligent reorder alerts, driven by each product's ML demand forecast.
//
//   Inventory position (IP) = available + incoming - reserved
//   Reorder point (ROP)     = forecast demand during lead time + safety stock
//   Safety stock            = z(service level) x forecast error (backtest RMSE per day) x sqrt(lead time)
//
// Severity (first rule that matches):
//   critical  sellable stock is 0 now, or IP covers less than half of the lead-time demand
//   high      IP is below the demand expected before a new order could arrive
//   medium    IP is at or below the reorder point (eating into safety stock)
//   low       IP will reach the reorder point within 7 days
//
// Nothing is ordered automatically: an alert can only become a DRAFT purchase order, which a person
// with the purchasing.approve permission must approve before it counts as incoming stock.
import { MlForecast, MlSettings, ReorderAlert } from "../../models/ml.js";
import { Alert, Product, PurchaseOrder, Supplier } from "../../models/schemas.js";
import { genId } from "../ids.js";
import { round2 } from "../sales.js";

const DAY = 86400000;
const LOW_WINDOW_DAYS = 7;
const DISMISS_DAYS = 7;
const STALE_MS = 60 * 60 * 1000; // re-evaluate on read when the last check is older than this
export const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
const ACTIVE = ["open", "acknowledged", "ordered"];

// One-sided standard normal quantiles for the supported service levels.
export const Z = { 90: 1.2816, 95: 1.6449, 97.5: 1.96, 99: 2.3263 };

export async function mlSettings(orgId) {
  return (
    (await MlSettings.findOne({ organizationId: orgId }).lean()) ||
    (await MlSettings.findOneAndUpdate({ organizationId: orgId }, { $setOnInsert: { organizationId: orgId } }, { upsert: true, new: true }).lean())
  );
}

function dayString(d) {
  return d.toISOString().slice(0, 10);
}

/** Mean daily forecast values from today onwards, using the item's recommended model. */
function forwardForecast(fc, today) {
  const model = fc.bestModel && fc.forecasts?.[fc.bestModel]?.mean?.length ? fc.bestModel : Object.keys(fc.forecasts || {}).find((m) => fc.forecasts[m]?.mean?.length);
  if (!model) return null;
  const mean = fc.forecasts[model].mean;
  const start = Date.parse(`${fc.forecastStart}T00:00:00Z`);
  // Forecasts start the day after the last recorded sale; skip days that are already past.
  const offset = Math.max(0, Math.min(mean.length - 1, Math.round((Date.parse(`${dayString(today)}T00:00:00Z`) - start) / DAY)));
  const values = mean.slice(offset);
  const avg = values.reduce((s, v) => s + v, 0) / values.length;
  const sum = (days) => {
    let total = 0;
    for (let i = 0; i < days; i++) total += i < values.length ? values[i] : avg; // beyond the horizon: average
    return total;
  };
  return { model, sum, avg, rmse: fc.metrics?.[model]?.rmse ?? null, wape: fc.metrics?.[model]?.wape ?? null };
}

/** Units on approved purchase orders that have not been received yet, by SKU. */
async function incomingBySku(orgId) {
  const rows = await PurchaseOrder.aggregate([
    { $match: { organizationId: orgId, status: "Approved", isHistorical: { $ne: true } } },
    { $unwind: "$lines" },
    { $group: { _id: "$lines.sku", qty: { $sum: "$lines.qty" } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.qty]));
}

export function assess({ stock, reserved, incoming, leadDemand, safety, lowDemand }) {
  const sellable = stock - reserved;
  const ip = stock + incoming - reserved;
  const rop = leadDemand + safety;
  let severity = null;
  if (leadDemand <= 0 && sellable > 0) severity = null;
  else if (sellable <= 0 || ip < leadDemand * 0.5) severity = "critical";
  else if (ip < leadDemand) severity = "high";
  else if (ip <= rop) severity = "medium";
  else if (ip <= rop + lowDemand) severity = "low";
  return { severity, ip, rop };
}

/**
 * Re-evaluates every forecast product of one business: creates, updates or resolves alerts.
 * Returns counts of what changed.
 */
export async function evaluateReorderAlerts(orgId, { now = new Date() } = {}) {
  const settings = await mlSettings(orgId);
  const z = Z[settings.serviceLevelPct] ?? Z[95];
  const [forecasts, incoming, existing] = await Promise.all([
    MlForecast.find({ organizationId: orgId, level: "product", status: "ready" })
      .select("key bestModel forecasts forecastStart metrics dataThrough")
      .lean(),
    incomingBySku(orgId),
    ReorderAlert.find({ organizationId: orgId, $or: [{ active: true }, { status: "dismissed", dismissedUntil: { $gt: now } }] }).lean(),
  ]);
  const products = await Product.find({ organizationId: orgId, sku: { $in: forecasts.map((f) => f.key) }, status: { $ne: "Inactive" } })
    .select("id sku name category unit stock reservedStock costPrice avgCost supplierId")
    .lean();
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const supplierIds = [...new Set(products.map((p) => p.supplierId).filter(Boolean))];
  const suppliers = new Map((await Supplier.find({ organizationId: orgId, id: { $in: supplierIds } }).select("id name leadTimeDays").lean()).map((s) => [s.id, s]));
  const activeByProduct = new Map(existing.filter((a) => a.active).map((a) => [a.productId, a]));
  const dismissedByProduct = new Map(existing.filter((a) => !a.active).map((a) => [a.productId, a]));
  const poStatus = new Map(
    (await PurchaseOrder.find({ organizationId: orgId, poNumber: { $in: existing.map((a) => a.poNumber).filter(Boolean) } }).select("poNumber status").lean()).map((p) => [p.poNumber, p.status])
  );

  const counts = { evaluated: 0, created: 0, updated: 0, resolved: 0 };
  const seen = new Set();
  const notify = [];

  for (const fc of forecasts) {
    const p = bySku.get(fc.key);
    if (!p) continue;
    const f = forwardForecast(fc, now);
    if (!f) continue;
    counts.evaluated++;
    seen.add(p.id);
    const supplier = p.supplierId ? suppliers.get(p.supplierId) : null;
    const lead = supplier?.leadTimeDays || settings.defaultLeadTimeDays;
    const leadDemand = f.sum(lead);
    const safety = f.rmse !== null ? z * f.rmse * Math.sqrt(lead) : 0;
    const lowDemand = f.sum(lead + LOW_WINDOW_DAYS) - leadDemand;
    const stock = p.stock || 0;
    const reserved = p.reservedStock || 0;
    const inc = incoming.get(p.sku) || 0;
    const { severity, ip, rop } = assess({ stock, reserved, incoming: inc, leadDemand, safety, lowDemand });
    const reviewDemand = f.sum(lead + settings.reviewDays) - leadDemand;
    const unitCost = p.costPrice ?? p.avgCost ?? null;
    const recommendedQty = Math.max(0, Math.ceil(rop + reviewDemand - ip));
    const coverage = f.avg > 0 ? Math.max(0, stock - reserved) / f.avg : null;
    const fields = {
      sku: p.sku,
      name: p.name,
      category: p.category,
      unit: p.unit,
      available: round2(stock),
      incoming: round2(inc),
      reserved: round2(reserved),
      inventoryPosition: round2(ip),
      dailyDemand: round2(f.avg),
      leadTimeDays: lead,
      leadTimeAssumed: !supplier?.leadTimeDays,
      leadTimeDemand: round2(leadDemand),
      safetyStock: round2(safety),
      reorderPoint: round2(rop),
      reviewDays: settings.reviewDays,
      recommendedQty,
      coverageDays: coverage === null ? null : round2(coverage),
      stockoutDate: coverage === null ? null : new Date(now.getTime() + coverage * DAY),
      unitCost,
      estimatedCost: unitCost === null ? null : round2(unitCost * recommendedQty),
      model: f.model,
      forecastWape: f.wape,
      forecastDataThrough: fc.dataThrough,
      supplierId: supplier?.id || null,
      supplierName: supplier?.name || null,
      lastEvaluatedAt: now,
    };

    let active = activeByProduct.get(p.id);
    // An ordered alert follows its purchase order: cancelled -> open again, received -> resolved.
    if (active?.status === "ordered") {
      const st = poStatus.get(active.poNumber);
      if (st === "Received" || !st) {
        await ReorderAlert.updateOne({ id: active.id }, { status: "resolved", active: false, resolvedAt: now, resolution: st ? "Purchase order received" : "Purchase order removed" });
        counts.resolved++;
        active = null;
      } else if (st === "Cancelled") {
        await ReorderAlert.updateOne({ id: active.id }, { status: "open", poNumber: null });
        active = { ...active, status: "open" };
      }
    }

    if (!severity) {
      if (active && active.status !== "ordered") {
        await ReorderAlert.updateOne({ id: active.id }, { ...fields, status: "resolved", active: false, resolvedAt: now, resolution: "Stock is above the reorder point" });
        counts.resolved++;
      } else if (active) {
        await ReorderAlert.updateOne({ id: active.id }, fields);
      }
      continue;
    }

    if (active) {
      await ReorderAlert.updateOne({ id: active.id }, { ...fields, severity });
      counts.updated++;
      if (SEVERITY_RANK[severity] > SEVERITY_RANK[active.severity] && SEVERITY_RANK[severity] >= SEVERITY_RANK.high) notify.push({ ...fields, severity });
      continue;
    }
    // A recent dismissal suppresses the alert unless things got worse than when it was dismissed.
    const dismissed = dismissedByProduct.get(p.id);
    if (dismissed && SEVERITY_RANK[severity] <= SEVERITY_RANK[dismissed.severity]) continue;

    try {
      await ReorderAlert.create({ id: genId("RA"), organizationId: orgId, productId: p.id, ...fields, severity, status: "open", active: true, firstDetectedAt: now });
      counts.created++;
      if (SEVERITY_RANK[severity] >= SEVERITY_RANK.high) notify.push({ ...fields, severity });
    } catch (err) {
      if (err?.code !== 11000) throw err; // a concurrent evaluation created it first
    }
  }

  // Products that are no longer forecast (inactive, deleted, stopped selling) close their alerts.
  for (const a of activeByProduct.values()) {
    if (!seen.has(a.productId) && a.status !== "ordered") {
      await ReorderAlert.updateOne({ id: a.id }, { status: "resolved", active: false, resolvedAt: now, resolution: "No current forecast for this product" });
      counts.resolved++;
    }
  }

  if (notify.length) {
    await Alert.insertMany(
      notify.map((a) => ({
        organizationId: orgId,
        id: genId("ALR"),
        severity: a.severity === "critical" ? "Critical" : "Warning",
        category: "Inventory",
        title: `Reorder ${a.name}`,
        detail: `${a.severity === "critical" ? "Critical" : "High"} reorder alert: stock position ${a.inventoryPosition} ${a.unit || "units"} vs ${a.leadTimeDemand} expected to sell in the ${a.leadTimeDays}-day lead time. Suggested order: ${a.recommendedQty}.`,
        timestamp: now.toISOString(),
      }))
    );
  }
  await MlSettings.updateOne({ organizationId: orgId }, { reorderCheckedAt: now });
  return { ...counts, checkedAt: now };
}

/** Re-evaluates when the last check is older than an hour (or never ran). */
export async function evaluateIfStale(orgId) {
  const s = await mlSettings(orgId);
  if (s.reorderCheckedAt && Date.now() - new Date(s.reorderCheckedAt).getTime() < STALE_MS) return null;
  return evaluateReorderAlerts(orgId);
}

export function alertView(a) {
  if (!a) return null;
  const { _id, __v, organizationId, active, ...rest } = a;
  void _id;
  void __v;
  void organizationId;
  void active;
  return rest;
}

export async function alertSummary(orgId) {
  const rows = await ReorderAlert.aggregate([
    { $match: { organizationId: orgId, active: true } },
    { $group: { _id: { severity: "$severity", status: "$status" }, n: { $sum: 1 }, cost: { $sum: { $ifNull: ["$estimatedCost", 0] } } } },
  ]);
  const out = { critical: 0, high: 0, medium: 0, low: 0, open: 0, acknowledged: 0, ordered: 0, active: 0, estimatedCost: 0 };
  for (const r of rows) {
    out[r._id.severity] += r.n;
    out[r._id.status] += r.n;
    out.active += r.n;
    if (r._id.status !== "ordered") out.estimatedCost += r.cost;
  }
  out.estimatedCost = round2(out.estimatedCost);
  return out;
}

export { ACTIVE as ACTIVE_ALERT_STATUSES, DISMISS_DAYS };
