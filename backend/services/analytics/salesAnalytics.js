// Sales and trend analytics computed from real transactions (imported history and live sales alike).
import { Product, Transaction } from "../../models/schemas.js";
import { AMOUNT_EXPR, DATE_EXPR, LINE_AMOUNT_EXPR, pctChange, returnMatch, round2, saleMatch } from "../sales.js";

const DAY = 86400000;

function dateRange(from, to) {
  const m = {};
  if (from) m.$gte = from;
  if (to) m.$lt = to;
  return Object.keys(m).length ? { _date: m } : {};
}

async function categoryOf(orgId, skus) {
  const products = await Product.find({ organizationId: orgId, sku: { $in: skus } }).select("sku name category").lean();
  return new Map(products.map((p) => [p.sku, p]));
}

/**
 * Revenue, transactions, category/product breakdowns, monthly/yearly performance and growth.
 * Profit is reported only over invoice lines that carry a historical cost; the share is returned
 * so the page can say how much of revenue the profit figure covers.
 */
export async function salesAnalytics({ filter, orgId, timeZone, from, to }) {
  const base = [{ $match: saleMatch(filter) }, { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } }, { $match: { _date: { $ne: null }, ...dateRange(from, to) } }];

  const [totalsRow] = await Transaction.aggregate([
    ...base,
    {
      $group: {
        _id: null,
        revenue: { $sum: "$_amount" },
        txns: { $sum: 1 },
        first: { $min: "$_date" },
        last: { $max: "$_date" },
        withCustomer: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ["$customerId", ""] } }, 0] }, 1, 0] } },
      },
    },
  ]);
  if (!totalsRow) {
    return { hasData: false, totals: { revenue: 0, transactions: 0, avgTransactionValue: 0, returns: 0, netRevenue: 0 } };
  }

  const [returnsRow] = await Transaction.aggregate([
    { $match: returnMatch(filter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $ne: null }, ...dateRange(from, to) } },
    { $group: { _id: null, amount: { $sum: "$_amount" }, count: { $sum: 1 } } },
  ]);

  const [monthly, lines] = await Promise.all([
    Transaction.aggregate([
      ...base,
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$_date", timezone: timeZone } },
          revenue: { $sum: "$_amount" },
          txns: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Transaction.aggregate([
      ...base,
      { $unwind: "$items" },
      { $addFields: { _line: LINE_AMOUNT_EXPR } },
      {
        $group: {
          _id: "$items.sku",
          name: { $first: "$items.name" },
          qty: { $sum: { $ifNull: ["$items.qty", 0] } },
          revenue: { $sum: "$_line" },
          costedRevenue: { $sum: { $cond: [{ $ne: [{ $ifNull: ["$items.costPrice", null] }, null] }, "$_line", 0] } },
          cost: { $sum: { $multiply: [{ $ifNull: ["$items.costPrice", 0] }, { $ifNull: ["$items.qty", 0] }] } },
          invoices: { $sum: 1 },
        },
      },
    ]).allowDiskUse(true),
  ]);

  const products = await categoryOf(orgId, lines.map((l) => l._id));
  const byCategory = new Map();
  let lineRevenue = 0;
  let costedRevenue = 0;
  let cost = 0;
  const byProduct = lines.map((l) => {
    const p = products.get(l._id);
    const category = p?.category || "Uncategorised";
    lineRevenue += l.revenue;
    costedRevenue += l.costedRevenue;
    cost += l.cost;
    const c = byCategory.get(category) || { category, revenue: 0, qty: 0, costedRevenue: 0, cost: 0, products: 0 };
    c.revenue += l.revenue;
    c.qty += l.qty;
    c.costedRevenue += l.costedRevenue;
    c.cost += l.cost;
    c.products += 1;
    byCategory.set(category, c);
    return {
      sku: l._id,
      name: p?.name || l.name || l._id,
      category,
      qty: round2(l.qty),
      revenue: round2(l.revenue),
      invoices: l.invoices,
      profit: l.costedRevenue > 0 ? round2(l.costedRevenue - l.cost) : null,
      margin: l.costedRevenue > 0 ? round2(((l.costedRevenue - l.cost) / l.costedRevenue) * 100) : null,
    };
  });
  byProduct.sort((a, b) => b.revenue - a.revenue);

  const yearly = new Map();
  for (const m of monthly) {
    const y = m._id.slice(0, 4);
    const row = yearly.get(y) || { year: y, revenue: 0, txns: 0, months: 0 };
    row.revenue += m.revenue;
    row.txns += m.txns;
    row.months += 1;
    yearly.set(y, row);
  }
  const monthlyRows = monthly.map((m, i) => {
    const prevYearKey = `${Number(m._id.slice(0, 4)) - 1}${m._id.slice(4)}`;
    const prevYear = monthly.find((x) => x._id === prevYearKey);
    return {
      month: m._id,
      revenue: round2(m.revenue),
      transactions: m.txns,
      avgTransactionValue: round2(m.revenue / m.txns),
      momGrowthPct: i > 0 ? pctChange(m.revenue, monthly[i - 1].revenue) : null,
      yoyGrowthPct: prevYear ? pctChange(m.revenue, prevYear.revenue) : null,
    };
  });

  const costCoverage = lineRevenue > 0 ? costedRevenue / lineRevenue : 0;
  return {
    hasData: true,
    period: { from: totalsRow.first, to: totalsRow.last },
    totals: {
      revenue: round2(totalsRow.revenue),
      transactions: totalsRow.txns,
      avgTransactionValue: round2(totalsRow.revenue / totalsRow.txns),
      returns: round2(returnsRow?.amount || 0),
      returnsCount: returnsRow?.count || 0,
      netRevenue: round2(totalsRow.revenue - (returnsRow?.amount || 0)),
      unitsSold: round2(byProduct.reduce((s, p) => s + p.qty, 0)),
      productsSold: byProduct.length,
    },
    monthly: monthlyRows,
    yearly: [...yearly.values()].map((y, i, arr) => ({
      year: y.year,
      revenue: round2(y.revenue),
      transactions: y.txns,
      months: y.months,
      growthPct: i > 0 && arr[i - 1].months === 12 && y.months === 12 ? pctChange(y.revenue, arr[i - 1].revenue) : null,
    })),
    byCategory: [...byCategory.values()]
      .map((c) => ({
        category: c.category,
        revenue: round2(c.revenue),
        qty: round2(c.qty),
        products: c.products,
        sharePct: lineRevenue > 0 ? round2((c.revenue / lineRevenue) * 100) : 0,
        profit: c.costedRevenue > 0 ? round2(c.costedRevenue - c.cost) : null,
        margin: c.costedRevenue > 0 ? round2(((c.costedRevenue - c.cost) / c.costedRevenue) * 100) : null,
      }))
      .sort((a, b) => b.revenue - a.revenue),
    topProducts: byProduct.slice(0, 25),
    profit: {
      available: costCoverage >= 0.5,
      costCoveragePct: round2(costCoverage * 100),
      revenueWithCost: round2(costedRevenue),
      cost: round2(cost),
      grossProfit: costedRevenue > 0 ? round2(costedRevenue - cost) : null,
      marginPct: costedRevenue > 0 ? round2(((costedRevenue - cost) / costedRevenue) * 100) : null,
    },
    coverage: {
      customerLinkedPct: round2((totalsRow.withCustomer / totalsRow.txns) * 100),
      costCoveragePct: round2(costCoverage * 100),
    },
  };
}

// ---------------------------------------------------------------- Trends

function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Robust anomaly score: distance from the rolling median in units of median absolute deviation. */
export function findAnomalies(daily, { window = 28, threshold = 3.5 } = {}) {
  const out = [];
  for (let i = window; i < daily.length; i++) {
    const past = daily.slice(i - window, i).map((d) => d.revenue).filter((v) => v > 0);
    if (past.length < window / 2 || daily[i].revenue <= 0) continue;
    const med = median(past);
    const mad = median(past.map((v) => Math.abs(v - med)));
    if (!(mad > 0)) continue;
    const z = (0.6745 * (daily[i].revenue - med)) / mad;
    if (Math.abs(z) >= threshold) {
      out.push({ date: daily[i].date, revenue: round2(daily[i].revenue), expected: round2(med), score: round2(z), kind: z > 0 ? "spike" : "drop" });
    }
  }
  return out;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export async function trendAnalytics({ filter, orgId, timeZone }) {
  const base = [{ $match: saleMatch(filter) }, { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } }, { $match: { _date: { $ne: null } } }];
  const [dailyRows, hourlyRows] = await Promise.all([
    Transaction.aggregate([
      ...base,
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$_date", timezone: timeZone } },
          revenue: { $sum: "$_amount" },
          txns: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]).allowDiskUse(true),
    Transaction.aggregate([
      ...base,
      {
        $group: {
          _id: {
            h: { $hour: { date: "$_date", timezone: timeZone } },
            midnight: {
              $and: [{ $eq: [{ $hour: { date: "$_date", timezone: timeZone } }, 0] }, { $eq: [{ $minute: { date: "$_date", timezone: timeZone } }, 0] }],
            },
          },
          revenue: { $sum: "$_amount" },
          txns: { $sum: 1 },
        },
      },
    ]),
  ]);
  if (!dailyRows.length) return { hasData: false };

  // Fill calendar days between the first and last sale so weekday averages and anomalies are fair.
  const byDay = new Map(dailyRows.map((d) => [d._id, d]));
  const daily = [];
  const start = new Date(`${dailyRows[0]._id}T00:00:00Z`);
  const end = new Date(`${dailyRows.at(-1)._id}T00:00:00Z`);
  for (let t = start.getTime(); t <= end.getTime(); t += DAY) {
    const key = new Date(t).toISOString().slice(0, 10);
    const row = byDay.get(key);
    daily.push({ date: key, revenue: row?.revenue || 0, txns: row?.txns || 0, weekday: (new Date(t).getUTCDay() + 6) % 7 });
  }

  const weekday = WEEKDAYS.map((label, i) => {
    const days = daily.filter((d) => d.weekday === i);
    const revenue = days.reduce((s, d) => s + d.revenue, 0);
    return { weekday: label, avgRevenue: round2(days.length ? revenue / days.length : 0), avgTransactions: round2(days.length ? days.reduce((s, d) => s + d.txns, 0) / days.length : 0) };
  });
  const weekdayMean = weekday.reduce((s, w) => s + w.avgRevenue, 0) / 7 || 1;
  weekday.forEach((w) => (w.index = round2(w.avgRevenue / weekdayMean)));

  // Time of day is only meaningful when the source recorded times (many exports keep dates only).
  const totalTxns = hourlyRows.reduce((s, r) => s + r.txns, 0);
  const midnightTxns = hourlyRows.filter((r) => r._id.midnight).reduce((s, r) => s + r.txns, 0);
  const hasTimeOfDay = totalTxns > 0 && midnightTxns / totalTxns < 0.8;
  const hourly = Array.from({ length: 24 }, (_, h) => {
    const rows = hourlyRows.filter((r) => r._id.h === h && !(r._id.midnight && !hasTimeOfDay));
    return { hour: `${String(h).padStart(2, "0")}:00`, revenue: round2(rows.reduce((s, r) => s + r.revenue, 0)), transactions: rows.reduce((s, r) => s + r.txns, 0) };
  });

  const monthlyMap = new Map();
  for (const d of daily) {
    const k = d.date.slice(0, 7);
    const m = monthlyMap.get(k) || { month: k, revenue: 0, transactions: 0, days: 0 };
    m.revenue += d.revenue;
    m.transactions += d.txns;
    m.days += 1;
    monthlyMap.set(k, m);
  }
  const monthly = [...monthlyMap.values()].map((m) => ({ ...m, revenue: round2(m.revenue) }));

  // Month-of-year seasonality needs at least a full year; partial months are compared per day.
  const fullYear = daily.length >= 365;
  let seasonality = null;
  if (fullYear) {
    const perMonth = MONTHS.map(() => ({ revenue: 0, days: 0 }));
    for (const d of daily) {
      const m = Number(d.date.slice(5, 7)) - 1;
      perMonth[m].revenue += d.revenue;
      perMonth[m].days += 1;
    }
    const perDay = perMonth.map((m) => (m.days ? m.revenue / m.days : null));
    const mean = perDay.filter((v) => v !== null).reduce((s, v) => s + v, 0) / perDay.filter((v) => v !== null).length || 1;
    seasonality = MONTHS.map((label, i) => ({ month: label, index: perDay[i] === null ? null : round2(perDay[i] / mean) }));
  }

  // Category growth and product demand trends, anchored at the latest sale date.
  const lastDate = new Date(`${daily.at(-1).date}T00:00:00Z`);
  const lineWindow = async (fromDays, toDays) =>
    Transaction.aggregate([
      ...base,
      { $match: { _date: { $gte: new Date(lastDate.getTime() - fromDays * DAY), $lt: new Date(lastDate.getTime() - toDays * DAY + DAY) } } },
      { $unwind: "$items" },
      { $group: { _id: "$items.sku", qty: { $sum: { $ifNull: ["$items.qty", 0] } }, revenue: { $sum: LINE_AMOUNT_EXPR } } },
    ]);
  const [last90, prev90, last28, prev28] = await Promise.all([lineWindow(89, 0), lineWindow(179, 90), lineWindow(27, 0), lineWindow(55, 28)]);
  const skus = [...new Set([...last90, ...prev90].map((r) => r._id))];
  const products = await categoryOf(orgId, skus);
  const catTotals = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const c = products.get(r._id)?.category || "Uncategorised";
      m.set(c, (m.get(c) || 0) + r.revenue);
    }
    return m;
  };
  const c90 = catTotals(last90);
  const cPrev = catTotals(prev90);
  const categoryGrowth = [...new Set([...c90.keys(), ...cPrev.keys()])]
    .map((category) => ({
      category,
      last90: round2(c90.get(category) || 0),
      previous90: round2(cPrev.get(category) || 0),
      growthPct: daily.length >= 180 ? pctChange(c90.get(category) || 0, cPrev.get(category) || 0) : null,
    }))
    .sort((a, b) => b.last90 - a.last90);

  const prev28Map = new Map(prev28.map((r) => [r._id, r.qty]));
  const minQty = 5;
  const productTrends = last28
    .map((r) => ({
      sku: r._id,
      name: products.get(r._id)?.name || r._id,
      last28: round2(r.qty),
      previous28: round2(prev28Map.get(r._id) || 0),
      changePct: pctChange(r.qty, prev28Map.get(r._id) || 0),
    }))
    .filter((r) => r.last28 + r.previous28 >= minQty && r.changePct !== null && daily.length >= 56);
  const rising = [...productTrends].sort((a, b) => b.changePct - a.changePct).slice(0, 8);
  const declining = [...productTrends].sort((a, b) => a.changePct - b.changePct).slice(0, 8);

  const peakWeekday = [...weekday].sort((a, b) => b.avgRevenue - a.avgRevenue)[0];
  const peakHours = hasTimeOfDay ? [...hourly].sort((a, b) => b.revenue - a.revenue).slice(0, 3).map((h) => h.hour) : [];

  return {
    hasData: true,
    period: { from: daily[0].date, to: daily.at(-1).date, days: daily.length, daysWithoutSales: daily.filter((d) => d.revenue === 0).length },
    daily: daily.slice(-180).map(({ date, revenue, txns }) => ({ date, revenue: round2(revenue), transactions: txns })),
    monthly,
    weekday,
    hourly,
    hasTimeOfDay,
    seasonality,
    categoryGrowth,
    rising,
    declining,
    anomalies: findAnomalies(daily.slice(-400)).slice(-20).reverse(),
    peaks: { weekday: peakWeekday?.weekday || null, hours: peakHours },
  };
}
