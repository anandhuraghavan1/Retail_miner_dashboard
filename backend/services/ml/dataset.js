// Builds the daily demand series sent to the ML service, from one business's own sales
// (imported history and sales recorded in RetailMiner). Returns and cancelled or unpaid sales are
// excluded by saleMatch. Days without sales are filled with zero, which is what happened.
import { Product, Transaction } from "../../models/schemas.js";
import { AMOUNT_EXPR, DATE_EXPR, saleMatch } from "../sales.js";

const DAY = 86400000;
export const MAX_HISTORY_DAYS = 730; // two years is enough for yearly seasonality
export const STORE_UNITS_KEY = "__units__";
export const STORE_REVENUE_KEY = "__revenue__";

function maxProducts() {
  return Math.max(10, Math.min(1500, Number(process.env.ML_MAX_PRODUCTS) || 300));
}

function dayIndex(day, startMs) {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - startMs) / DAY);
}

/** Turns { "YYYY-MM-DD": value } into a zero-filled array from `start` to `end` (inclusive). */
function fill(byDay, start, end) {
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const len = dayIndex(end, startMs) + 1;
  const values = new Array(len).fill(0);
  for (const [day, v] of byDay) {
    const i = dayIndex(day, startMs);
    if (i >= 0 && i < len) values[i] += v;
  }
  return values.map((v) => Math.round(v * 1000) / 1000);
}

export async function buildForecastDataset({ orgFilter, timeZone }) {
  const dayExpr = { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } };

  // Overall date range of sales, in the business time zone.
  const [range] = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR } },
    { $match: { _date: { $ne: null } } },
    { $group: { _id: null, from: { $min: "$_date" }, to: { $max: "$_date" } } },
  ]);
  if (!range) return { series: [], from: null, to: null, reason: "No sales recorded or imported yet." };

  const toDay = new Intl.DateTimeFormat("en-CA", { timeZone }).format(range.to);
  const earliest = new Date(Date.parse(`${toDay}T00:00:00Z`) - (MAX_HISTORY_DAYS - 1) * DAY);
  const from = range.from > earliest ? range.from : earliest;
  const fromDay = new Intl.DateTimeFormat("en-CA", { timeZone }).format(from);
  const dateMatch = { _date: { $gte: new Date(Date.parse(`${fromDay}T00:00:00Z`) - DAY), $lte: range.to } };

  // Store revenue per day.
  const revenueRows = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: dateMatch },
    { $group: { _id: dayExpr, revenue: { $sum: "$_amount" } } },
  ]);

  // Units per SKU per day.
  const unitRows = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR } },
    { $match: dateMatch },
    { $unwind: "$items" },
    { $match: { "items.qty": { $gt: 0 } } },
    {
      $group: {
        _id: { sku: { $ifNull: ["$items.sku", "$items.productId"] }, day: dayExpr },
        qty: { $sum: "$items.qty" },
        name: { $last: "$items.name" },
        unit: { $last: "$items.unit" },
      },
    },
  ]);

  const products = await Product.find(orgFilter, { sku: 1, id: 1, name: 1, category: 1, unit: 1, _id: 0 }).lean();
  const bySku = new Map();
  for (const p of products) {
    bySku.set(p.sku, p);
    if (p.id) bySku.set(p.id, p);
  }

  const perSku = new Map(); // sku -> { days: Map, total, name, unit }
  const perCategory = new Map();
  const storeUnits = new Map();
  for (const r of unitRows) {
    const sku = r._id.sku;
    if (!sku || r._id.day < fromDay || r._id.day > toDay) continue;
    const product = bySku.get(sku);
    const entry = perSku.get(product?.sku || sku) || { days: new Map(), total: 0, name: product?.name || r.name || sku, unit: product?.unit || r.unit, category: product?.category || "Uncategorised" };
    entry.days.set(r._id.day, (entry.days.get(r._id.day) || 0) + r.qty);
    entry.total += r.qty;
    perSku.set(product?.sku || sku, entry);

    const cat = perCategory.get(entry.category) || new Map();
    cat.set(r._id.day, (cat.get(r._id.day) || 0) + r.qty);
    perCategory.set(entry.category, cat);
    storeUnits.set(r._id.day, (storeUnits.get(r._id.day) || 0) + r.qty);
  }

  const series = [
    {
      key: STORE_REVENUE_KEY,
      level: "store",
      name: "Store revenue",
      start: fromDay,
      values: fill(revenueRows.filter((r) => r._id >= fromDay && r._id <= toDay).map((r) => [r._id, r.revenue]), fromDay, toDay),
    },
    { key: STORE_UNITS_KEY, level: "store", name: "All products (units)", start: fromDay, values: fill(storeUnits, fromDay, toDay) },
  ];
  for (const [name, days] of [...perCategory].slice(0, 200)) {
    series.push({ key: name, level: "category", name, start: fromDay, values: fill(days, fromDay, toDay) });
  }
  // Products with the most units sold first; the rest are left out to keep training time bounded.
  const top = [...perSku].sort((a, b) => b[1].total - a[1].total).slice(0, maxProducts());
  for (const [sku, e] of top) {
    series.push({ key: sku, level: "product", name: e.name, start: fromDay, values: fill(e.days, fromDay, toDay) });
  }
  return {
    series,
    from: new Date(`${fromDay}T00:00:00Z`),
    to: new Date(`${toDay}T00:00:00Z`),
    skippedProducts: Math.max(0, perSku.size - top.length),
  };
}
