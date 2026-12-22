// Sales heatmap (when sales happen) and customer cohorts (whether customers come back), both
// computed from stored sales in the business's time zone.
import { Transaction } from "../../models/schemas.js";
import { AMOUNT_EXPR, DATE_EXPR, round2, saleMatch } from "../sales.js";

const DAY = 86400000;
export const HEATMAP_PERIODS = [30, 90, 180, 365];
export const COHORT_MONTHS = [6, 12, 24];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

async function lastSaleDate(filter) {
  const [row] = await Transaction.aggregate([
    { $match: saleMatch(filter) },
    { $addFields: { _date: DATE_EXPR } },
    { $match: { _date: { $ne: null } } },
    { $group: { _id: null, to: { $max: "$_date" } } },
  ]);
  return row?.to || null;
}

/**
 * Revenue and bills by weekday x hour over the `days` up to the last sale. Imported sales often have
 * dates without times; when most bills fall exactly on midnight, hours are reported as unavailable
 * instead of piling everything into 00:00.
 */
export async function salesHeatmap({ filter, timeZone, days = 90 }) {
  const to = await lastSaleDate(filter);
  if (!to) return { status: "no_data", reason: "No sales recorded or imported yet." };
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone });
  const toDay = dayFmt.format(to);
  const fromDay = new Date(Date.parse(`${toDay}T00:00:00Z`) - (days - 1) * DAY).toISOString().slice(0, 10);
  // Generous UTC bounds; exact day filtering happens on the local day string.
  const lower = new Date(Date.parse(`${fromDay}T00:00:00Z`) - DAY);

  const [facets] = await Transaction.aggregate([
    { $match: saleMatch(filter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $gte: lower, $lte: to } } },
    {
      $addFields: {
        _day: { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } },
        _parts: { $dateToParts: { date: "$_date", timezone: timeZone, iso8601: true } },
      },
    },
    { $match: { _day: { $gte: fromDay, $lte: toDay } } },
    {
      $facet: {
        cells: [
          { $group: { _id: { dow: "$_parts.isoDayOfWeek", hour: "$_parts.hour" }, transactions: { $sum: 1 }, revenue: { $sum: "$_amount" } } },
        ],
        days: [{ $group: { _id: "$_day", transactions: { $sum: 1 }, revenue: { $sum: "$_amount" } } }, { $sort: { _id: 1 } }],
        midnight: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              midnight: { $sum: { $cond: [{ $and: [{ $eq: ["$_parts.hour", 0] }, { $eq: ["$_parts.minute", 0] }, { $eq: ["$_parts.second", 0] }] }, 1, 0] } },
            },
          },
        ],
      },
    },
  ]).allowDiskUse(true);

  const total = facets.midnight[0]?.total || 0;
  if (!total) return { status: "no_data", reason: `No sales in the ${days} days up to ${toDay}.` };
  const hasTimes = facets.midnight[0].midnight / total < 0.8;

  // Average per occurrence of each weekday in the window (a window can hold 4 or 5 Mondays).
  const occurrences = Array(7).fill(0);
  for (let t = Date.parse(`${fromDay}T00:00:00Z`); t <= Date.parse(`${toDay}T00:00:00Z`); t += DAY) {
    occurrences[(new Date(t).getUTCDay() + 6) % 7] += 1;
  }
  const weekdays = WEEKDAYS.map((label, i) => {
    const rows = facets.cells.filter((c) => c._id.dow === i + 1);
    const revenue = rows.reduce((s, c) => s + c.revenue, 0);
    const transactions = rows.reduce((s, c) => s + c.transactions, 0);
    return { dow: i + 1, label, revenue: round2(revenue), transactions, days: occurrences[i], avgRevenue: round2(revenue / occurrences[i]), avgTransactions: round2(transactions / occurrences[i]) };
  });
  const cells = hasTimes
    ? facets.cells.map((c) => ({ dow: c._id.dow, hour: c._id.hour, transactions: c.transactions, revenue: round2(c.revenue), avgRevenue: round2(c.revenue / occurrences[c._id.dow - 1]) }))
    : [];
  const hours = hasTimes
    ? Array.from({ length: 24 }, (_, hour) => {
        const rows = cells.filter((c) => c.hour === hour);
        return { hour, revenue: round2(rows.reduce((s, c) => s + c.revenue, 0)), transactions: rows.reduce((s, c) => s + c.transactions, 0) };
      })
    : [];
  const peak = hasTimes ? [...cells].sort((a, b) => b.revenue - a.revenue)[0] : null;
  const busiestDay = [...weekdays].sort((a, b) => b.avgRevenue - a.avgRevenue)[0];
  const quietestDay = [...weekdays].sort((a, b) => a.avgRevenue - b.avgRevenue)[0];

  return {
    status: "ready",
    days,
    from: fromDay,
    to: toDay,
    hasTimes,
    transactions: total,
    cells,
    hours,
    weekdays,
    calendar: facets.days.map((d) => ({ date: d._id, transactions: d.transactions, revenue: round2(d.revenue) })),
    peak: peak ? { ...peak, label: WEEKDAYS[peak.dow - 1] } : null,
    busiestDay,
    quietestDay,
  };
}

function monthIndex(ym) {
  const [y, m] = ym.split("-").map(Number);
  return y * 12 + (m - 1);
}

function monthLabel(index) {
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

/**
 * Monthly acquisition cohorts: customers grouped by the month of their first linked purchase, and the
 * share of each cohort that bought again in each following month. Uses every linked sale, so a
 * customer's first month is their real first month, not the first month inside the window.
 */
export async function customerCohorts({ filter, timeZone, months = 12 }) {
  const [rows, linked] = await Promise.all([
    Transaction.aggregate([
      { $match: saleMatch(filter, { customerId: { $nin: [null, ""] } }) },
      { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
      { $match: { _date: { $ne: null } } },
      { $group: { _id: { c: "$customerId", m: { $dateToString: { date: "$_date", format: "%Y-%m", timezone: timeZone } } }, revenue: { $sum: "$_amount" } } },
    ]).allowDiskUse(true),
    Transaction.aggregate([
      { $match: saleMatch(filter) },
      { $group: { _id: null, total: { $sum: 1 }, linked: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ["$customerId", ""] } }, 0] }, 1, 0] } } } },
    ]),
  ]);
  const linkedPct = linked[0]?.total ? round2((linked[0].linked / linked[0].total) * 100) : 0;
  if (!rows.length) {
    return { status: "no_data", reason: "No sales are linked to customers. Include a customer phone or code on bills and imported sales.", linkedPct };
  }

  const byCustomer = new Map();
  let lastMonth = -Infinity;
  for (const r of rows) {
    const idx = monthIndex(r._id.m);
    lastMonth = Math.max(lastMonth, idx);
    if (!byCustomer.has(r._id.c)) byCustomer.set(r._id.c, new Map());
    byCustomer.get(r._id.c).set(idx, r.revenue);
  }
  const firstCohort = lastMonth - months + 1;
  const cohorts = new Map();
  for (const activity of byCustomer.values()) {
    const first = Math.min(...activity.keys());
    if (first < firstCohort) continue;
    if (!cohorts.has(first)) cohorts.set(first, { size: 0, active: Array(months).fill(0), revenue: Array(months).fill(0) });
    const c = cohorts.get(first);
    c.size += 1;
    for (const [idx, revenue] of activity) {
      const k = idx - first;
      if (k < months) {
        c.active[k] += 1;
        c.revenue[k] += revenue;
      }
    }
  }

  const table = [];
  for (let idx = firstCohort; idx <= lastMonth; idx++) {
    const c = cohorts.get(idx);
    const observable = lastMonth - idx + 1; // months that have happened for this cohort
    if (!c) {
      table.push({ cohort: monthLabel(idx), customers: 0, retention: [], revenue: [] });
      continue;
    }
    table.push({
      cohort: monthLabel(idx),
      customers: c.size,
      retention: c.active.slice(0, observable).map((n) => round2((n / c.size) * 100)),
      active: c.active.slice(0, observable),
      revenue: c.revenue.slice(0, observable).map(round2),
      revenuePerCustomer: round2(c.revenue.slice(0, observable).reduce((s, v) => s + v, 0) / c.size),
    });
  }
  // Average retention by month since first purchase, weighted by cohort size, over cohorts that reached that month.
  const average = Array.from({ length: months }, (_, k) => {
    const eligible = table.filter((r) => r.customers && r.active && r.active.length > k);
    const size = eligible.reduce((s, r) => s + r.customers, 0);
    return size ? { month: k, retentionPct: round2((eligible.reduce((s, r) => s + r.active[k], 0) / size) * 100), cohorts: eligible.length, customers: size } : null;
  }).filter(Boolean);

  return {
    status: "ready",
    months,
    lastMonth: monthLabel(lastMonth),
    linkedPct,
    newCustomers: table.reduce((s, r) => s + r.customers, 0),
    cohorts: table,
    average,
  };
}
