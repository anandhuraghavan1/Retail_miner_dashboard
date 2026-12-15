// Forecast-based inventory planning. Uses computed forecasts and the imported/maintained stock;
// stock-dependent advice is withheld when no stock snapshot exists, instead of assuming quantities.
import { DemandForecast, Product, PurchaseOrder, StockMovement, Supplier } from "../../models/schemas.js";
import { genId } from "../ids.js";
import { round2 } from "../sales.js";

const DAY = 86400000;
const Z_SERVICE = 1.65; // ~95% cycle service level
const DEFAULT_LEAD_DAYS = 7;
const REVIEW_DAYS = 14; // order covers lead time + two weeks
const OVERSTOCK_DAYS = 90;

export async function hasStockSnapshot(orgId) {
  const [opening, product] = await Promise.all([
    StockMovement.exists({ organizationId: orgId, type: "OPENING_BALANCE" }),
    Product.exists({ organizationId: orgId, stock: { $gt: 0 } }),
  ]);
  return Boolean(opening || product);
}

export async function inventoryPlan({ orgId, timeZone }) {
  void timeZone;
  const [forecasts, products, stockKnown] = await Promise.all([
    DemandForecast.find({ organizationId: orgId, isSimulated: { $ne: true }, status: { $in: ["ready", "insufficient"] } })
      .select("sku productName status avgDailyDemand dailyDemandStd forecast accuracy method dataThrough")
      .lean(),
    Product.find({ organizationId: orgId, status: { $ne: "Inactive" } })
      .select("id sku name category unit stock reservedStock costPrice avgCost price supplierId reorderPoint nearestExpiry")
      .lean(),
    hasStockSnapshot(orgId),
  ]);
  if (!forecasts.length) {
    return { status: "no_forecast", stockKnown, reason: "Run demand forecasting first.", rows: [] };
  }
  const supplierIds = [...new Set(products.map((p) => p.supplierId).filter(Boolean))];
  const suppliers = new Map(
    (await Supplier.find({ organizationId: orgId, id: { $in: supplierIds } }).select("id name leadTimeDays").lean()).map((s) => [s.id, s])
  );
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const today = new Date();
  const rows = [];
  for (const f of forecasts) {
    const p = bySku.get(f.sku);
    if (!p) continue;
    const supplier = p.supplierId ? suppliers.get(p.supplierId) : null;
    const lead = supplier?.leadTimeDays || DEFAULT_LEAD_DAYS;
    const row = {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      unit: p.unit,
      supplierId: supplier?.id || null,
      supplierName: supplier?.name || null,
      leadTimeDays: lead,
      leadTimeAssumed: !supplier?.leadTimeDays,
      forecastStatus: f.status,
      method: f.method || null,
      forecastWape: f.accuracy?.wape ?? null,
      avgDailyDemand: f.avgDailyDemand ?? null,
      next4WeeksDemand: f.forecast?.length ? round2(f.forecast.slice(0, 4).reduce((s, w) => s + w.qty, 0)) : null,
      stock: stockKnown ? Math.max(0, (p.stock || 0) - (p.reservedStock || 0)) : null,
      nearestExpiry: p.nearestExpiry || null,
    };
    if (f.status !== "ready" || !stockKnown) {
      row.status = f.status !== "ready" ? "insufficient_history" : "stock_unknown";
      rows.push(row);
      continue;
    }
    const d = f.avgDailyDemand || 0;
    const sd = f.dailyDemandStd || 0;
    const safety = Z_SERVICE * sd * Math.sqrt(lead);
    const reorderPoint = d * lead + safety;
    const target = d * (lead + REVIEW_DAYS) + safety;
    const stock = row.stock;
    const coverDays = d > 0 ? stock / d : null;
    const unitCost = p.costPrice ?? p.avgCost ?? null;
    Object.assign(row, {
      coverageDays: coverDays === null ? null : round2(coverDays),
      stockoutDate: coverDays === null ? null : new Date(today.getTime() + coverDays * DAY),
      safetyStock: round2(safety),
      reorderPoint: round2(reorderPoint),
      recommendedQty: stock <= reorderPoint ? Math.ceil(Math.max(0, target - stock)) : 0,
      unitCost,
    });
    row.purchaseValue = unitCost !== null ? round2(row.recommendedQty * unitCost) : null;
    if (d === 0) row.status = stock > 0 ? "slow_moving" : "no_demand";
    else if (stock <= 0) row.status = "out_of_stock";
    else if (stock <= safety) row.status = "critical";
    else if (stock <= reorderPoint) row.status = "reorder";
    else if (coverDays > OVERSTOCK_DAYS) row.status = "overstock";
    else row.status = "healthy";
    if (row.status === "overstock") row.excessQty = Math.floor(stock - d * OVERSTOCK_DAYS);
    rows.push(row);
  }
  const order = { out_of_stock: 0, critical: 1, reorder: 2, overstock: 3, slow_moving: 4, healthy: 5, no_demand: 6, stock_unknown: 7, insufficient_history: 8 };
  rows.sort((a, b) => order[a.status] - order[b.status] || (a.coverageDays ?? 1e9) - (b.coverageDays ?? 1e9));
  const count = (s) => rows.filter((r) => r.status === s).length;
  const toOrder = rows.filter((r) => r.recommendedQty > 0);
  return {
    status: stockKnown ? "ready" : "stock_unknown",
    stockKnown,
    serviceLevelPct: 95,
    defaultLeadTimeDays: DEFAULT_LEAD_DAYS,
    summary: {
      products: rows.length,
      outOfStock: count("out_of_stock"),
      critical: count("critical"),
      reorder: count("reorder"),
      overstock: count("overstock"),
      slowMoving: count("slow_moving"),
      insufficientHistory: count("insufficient_history"),
      toOrder: toOrder.length,
      purchaseValue: round2(toOrder.reduce((s, r) => s + (r.purchaseValue || 0), 0)),
      purchaseValueComplete: toOrder.every((r) => r.purchaseValue !== null),
    },
    rows,
  };
}

/**
 * Creates DRAFT purchase orders (one per supplier) from the given lines. Nothing is sent or received:
 * stock changes only when a manager later receives the order.
 */
export async function createDraftOrders({ orgId, branchId, lines }) {
  const products = new Map(
    (await Product.find({ organizationId: orgId, sku: { $in: lines.map((l) => l.sku) } }).select("id sku name unit costPrice avgCost supplierId").lean()).map((p) => [p.sku, p])
  );
  const groups = new Map();
  for (const l of lines) {
    const p = products.get(l.sku);
    if (!p || !(l.qty > 0)) continue;
    const key = p.supplierId || "";
    if (!groups.has(key)) groups.set(key, []);
    const unitCost = p.costPrice ?? p.avgCost ?? null;
    groups.get(key).push({ productId: p.id, sku: p.sku, productName: p.name, qty: l.qty, unit: p.unit, unitCost, lineTotal: unitCost !== null ? round2(unitCost * l.qty) : null });
  }
  const suppliers = new Map(
    (await Supplier.find({ organizationId: orgId, id: { $in: [...groups.keys()].filter(Boolean) } }).select("id name").lean()).map((s) => [s.id, s])
  );
  const created = [];
  for (const [supplierId, poLines] of groups) {
    const po = await PurchaseOrder.create({
      organizationId: orgId,
      branchId,
      poNumber: genId("PO"),
      status: "Draft",
      supplierId: supplierId || null,
      supplierName: suppliers.get(supplierId)?.name || null,
      orderDate: null,
      lines: poLines,
      totalAmount: poLines.every((l) => l.lineTotal !== null) ? round2(poLines.reduce((s, l) => s + l.lineTotal, 0)) : null,
      // Single-product fields keep 1.x lists readable.
      sku: poLines.length === 1 ? poLines[0].sku : null,
      productName: poLines.length === 1 ? poLines[0].productName : `${poLines.length} products`,
      orderQty: poLines.reduce((s, l) => s + l.qty, 0),
      source: "forecast",
    });
    created.push(po.toObject());
  }
  return created;
}
