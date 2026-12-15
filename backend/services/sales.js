// Shared definitions for what counts as revenue, so every page agrees.
// A sale counts unless it was cancelled or its payment is known to have failed or be pending.
// Imported sales usually carry no payment status: that is "unknown", not "unpaid".
export const REVENUE_PAYMENT_STATUSES = [null, "Completed", "Paid", "Success", "Settled"];

export function saleMatch(orgFilter, extra = {}) {
  return {
    ...orgFilter,
    type: { $ne: "return" },
    saleStatus: { $ne: "cancelled" },
    paymentStatus: { $in: REVENUE_PAYMENT_STATUSES },
    ...extra,
  };
}

export function returnMatch(orgFilter, extra = {}) {
  return { ...orgFilter, type: "return", saleStatus: { $ne: "cancelled" }, ...extra };
}

export const AMOUNT_EXPR = { $ifNull: ["$netAmount", { $ifNull: ["$finalAmount", 0] }] };
export const DATE_EXPR = {
  $ifNull: ["$transactionDate", { $convert: { input: "$timestamp", to: "date", onError: null, onNull: null } }],
};

// Start of "today" in the business time zone, as a UTC Date.
export function startOfDayInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  const localMidnightAsUtc = Date.UTC(Number(get("year")), Number(get("month")) - 1, Number(get("day")));
  return new Date(localMidnightAsUtc - zoneOffsetMs(new Date(localMidnightAsUtc), timeZone));
}

// Offset of a time zone from UTC at a given instant, in ms (e.g. +05:30 → 19800000).
export function zoneOffsetMs(date, timeZone) {
  const label = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(date)
    .find((p) => p.type === "timeZoneName").value;
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(label);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0)) * 60 * 1000;
}

/**
 * Revenue and transaction totals bucketed by hour/day/week for a range, computed in the
 * business time zone. Returns [] when there is nothing to show; never invents values.
 */
export async function revenueBuckets(Transaction, orgFilter, { from, to, unit, timeZone }) {
  const rows = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $gte: from, $lt: to } } },
    {
      $group: {
        _id: { $dateTrunc: { date: "$_date", unit, timezone: timeZone, startOfWeek: "monday" } },
        revenue: { $sum: "$_amount" },
        txns: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  return rows.map((r) => ({ bucket: r._id, revenue: round2(r.revenue), txns: r.txns }));
}

export async function totals(Transaction, orgFilter, { from, to }) {
  const [sales] = await Transaction.aggregate([
    { $match: saleMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $gte: from, $lt: to } } },
    { $group: { _id: null, revenue: { $sum: "$_amount" }, txns: { $sum: 1 } } },
  ]);
  const [returns] = await Transaction.aggregate([
    { $match: returnMatch(orgFilter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $gte: from, $lt: to } } },
    { $group: { _id: null, amount: { $sum: "$_amount" } } },
  ]);
  const revenue = round2(sales?.revenue || 0);
  const returnsAmount = round2(Math.abs(returns?.amount || 0));
  return {
    revenue,
    returns: returnsAmount,
    netSales: round2(revenue - returnsAmount),
    txns: sales?.txns || 0,
  };
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function pctChange(current, previous) {
  if (!previous) return null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}

// ---------------------------------------------------------------- Origin of a transaction
// "historical": migrated from the previous billing/ERP software; "live": recorded in RetailMiner.
export const HISTORICAL_SOURCES = ["csv_import", "excel_import"];
export const ORIGINS = ["all", "historical", "live", "smart_basket"];

export function originFilter(origin) {
  switch (origin) {
    case "historical":
      return { source: { $in: HISTORICAL_SOURCES } };
    case "live":
      return { source: { $nin: HISTORICAL_SOURCES } };
    case "smart_basket":
      return { source: "smart_basket" };
    default:
      return {};
  }
}

/** Value of one invoice line: the line total when known, otherwise quantity × price. */
export const LINE_AMOUNT_EXPR = {
  $ifNull: ["$items.lineTotal", { $multiply: [{ $ifNull: ["$items.qty", 0] }, { $ifNull: ["$items.price", 0] }] }],
};

/** Calendar date (YYYY-MM-DD) of a Date in the business time zone. */
export function dayKey(date, timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
