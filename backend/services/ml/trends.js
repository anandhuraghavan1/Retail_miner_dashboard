// Emerging and declining demand, from the business's own sales.
//
// For each product (or category) the most recent window is compared with the window before it,
// counting back from the last day with sales. A change is only reported when it is large (>= 20%)
// AND unlikely to be chance: z = (recent - previous) / sqrt(recent + previous) on the number of
// sales lines (a Poisson comparison), |z| >= 2. Where a trained ML forecast exists, its expected
// growth for the next 30 days is shown alongside, as confirmation or contradiction.
import { MlForecast } from "../../models/ml.js";
import { Product, Transaction } from "../../models/schemas.js";
import { DATE_EXPR, round2, saleMatch } from "../sales.js";

const DAY = 86400000;
export const TREND_WINDOWS = [14, 28, 56];
export const TREND_TYPES = ["emerging", "new", "declining", "stable"];
const MIN_CHANGE_PCT = 20;
const MIN_Z = 2;
const MIN_LINES = 5;

export function classify({ recentLines, previousLines, recentUnits, previousUnits }) {
  const changePct = previousUnits > 0 ? round2(((recentUnits - previousUnits) / previousUnits) * 100) : null;
  const z = recentLines + previousLines > 0 ? round2((recentLines - previousLines) / Math.sqrt(recentLines + previousLines)) : 0;
  let trend = "stable";
  if (previousLines === 0 && recentLines >= MIN_LINES) trend = "new";
  else if (changePct !== null && changePct >= MIN_CHANGE_PCT && z >= MIN_Z && recentLines >= MIN_LINES) trend = "emerging";
  else if (changePct !== null && changePct <= -MIN_CHANGE_PCT && z <= -MIN_Z && previousLines >= MIN_LINES) trend = "declining";
  return { trend, changePct, z };
}

export async function emergingTrends({ orgId, timeZone, windowDays = 28, level = "product" }) {
  const orgFilter = { organizationId: orgId };
  const [last] = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR } },
    { $match: { _date: { $ne: null } } },
    { $group: { _id: null, to: { $max: "$_date" } } },
  ]);
  if (!last) return { status: "no_data", reason: "No sales recorded or imported yet.", items: [], summary: null };

  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone });
  const anchorDay = dayFmt.format(last.to);
  const anchorEnd = Date.parse(`${anchorDay}T00:00:00Z`) + DAY; // exclusive, as a calendar day
  const startDay = new Date(anchorEnd - 2 * windowDays * DAY).toISOString().slice(0, 10);
  const splitDay = new Date(anchorEnd - windowDays * DAY).toISOString().slice(0, 10);

  const rows = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR } },
    // Coarse UTC prefilter with a day of slack either side; exact day bucketing below uses the zone.
    { $match: { _date: { $gte: new Date(Date.parse(`${startDay}T00:00:00Z`) - DAY), $lt: new Date(anchorEnd + DAY) } } },
    { $unwind: "$items" },
    { $match: { "items.sku": { $nin: [null, ""] } } },
    {
      $group: {
        _id: { sku: "$items.sku", day: { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } } },
        units: { $sum: { $ifNull: ["$items.qty", 0] } },
        lines: { $sum: 1 },
        name: { $first: "$items.name" },
      },
    },
  ]);

  const products = await Product.find({ organizationId: orgId }).select("sku name category unit").lean();
  const productBySku = new Map(products.map((p) => [p.sku, p]));
  const groups = new Map();
  for (const r of rows) {
    const day = r._id.day;
    if (day < startDay || day > anchorDay) continue;
    const p = productBySku.get(r._id.sku);
    const key = level === "category" ? p?.category || "Uncategorised" : r._id.sku;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: level === "category" ? key : p?.name || r.name || r._id.sku,
        category: level === "category" ? null : p?.category || null,
        unit: level === "category" ? "units" : p?.unit || "units",
        recentUnits: 0,
        previousUnits: 0,
        recentLines: 0,
        previousLines: 0,
        daily: new Map(),
      });
    }
    const g = groups.get(key);
    const recent = day >= splitDay;
    g[recent ? "recentUnits" : "previousUnits"] += r.units;
    g[recent ? "recentLines" : "previousLines"] += r.lines;
    g.daily.set(day, (g.daily.get(day) || 0) + r.units);
  }

  const forecasts = new Map(
    (await MlForecast.find({ organizationId: orgId, level, key: { $in: [...groups.keys()] }, status: "ready" }).select("key growthPct next30Forecast last30Actual").lean()).map((f) => [f.key, f])
  );

  // Weekly totals across both windows, for a small trend line.
  const weeks = Math.ceil((2 * windowDays) / 7);
  const items = [...groups.values()].map((g) => {
    const c = classify(g);
    const fc = forecasts.get(g.key);
    const weekly = new Array(weeks).fill(0);
    for (const [day, units] of g.daily) {
      const idx = Math.floor((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${startDay}T00:00:00Z`)) / (7 * DAY));
      if (idx >= 0 && idx < weeks) weekly[idx] += units;
    }
    const forecastGrowthPct = fc?.growthPct ?? null;
    return {
      key: g.key,
      name: g.name,
      category: g.category,
      unit: g.unit,
      trend: c.trend,
      changePct: c.changePct,
      z: c.z,
      recentUnits: round2(g.recentUnits),
      previousUnits: round2(g.previousUnits),
      recentLines: g.recentLines,
      previousLines: g.previousLines,
      weekly: weekly.map(round2),
      forecastGrowthPct,
      forecastNext30: fc?.next30Forecast ?? null,
      // Does the ML forecast expect the same direction to continue?
      forecastAgrees:
        forecastGrowthPct === null || c.trend === "stable" ? null : c.trend === "declining" ? forecastGrowthPct < 0 : forecastGrowthPct > 0,
    };
  });

  const order = { emerging: 0, new: 1, declining: 2, stable: 3 };
  items.sort((a, b) => order[a.trend] - order[b.trend] || Math.abs(b.z) - Math.abs(a.z));
  const count = (t) => items.filter((i) => i.trend === t).length;
  return {
    status: "ready",
    level,
    windowDays,
    anchorDate: anchorDay,
    recentFrom: splitDay,
    previousFrom: startDay,
    rules: { minChangePct: MIN_CHANGE_PCT, minZ: MIN_Z, minLines: MIN_LINES },
    forecastsAvailable: forecasts.size > 0,
    summary: { analysed: items.length, emerging: count("emerging"), new: count("new"), declining: count("declining"), stable: count("stable") },
    items,
  };
}
