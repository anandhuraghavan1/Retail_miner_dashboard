// Historical data coverage: how much sales history the business has, where it came from, and
// whether it is enough for each ML model. Everything here is counted from stored records.
import { ImportJob } from "../../models/imports.js";
import { MlCustomerModel, MlForecast } from "../../models/ml.js";
import { Transaction } from "../../models/schemas.js";
import { AMOUNT_EXPR, DATE_EXPR, HISTORICAL_SOURCES, round2, saleMatch } from "../sales.js";

const DAY = 86400000;

// Same minimums the ML service applies (see ml-service/README.md).
export const MODEL_MINIMUMS = {
  forecastHistoryDays: 56,
  forecastSaleDays: 14,
  trendDays: 28,
  segmentCustomers: 20,
  clvCustomers: 50,
  clvRepeatCustomers: 20,
  validationDays: 180,
};

function requirement(ready, text, have, need) {
  return { ready, text, have, need };
}

/** Coverage of the stored sales history, per month and per model. */
export async function historyCoverage({ orgId, timeZone }) {
  const m = MODEL_MINIMUMS;
  const base = [
    { $match: saleMatch({ organizationId: orgId }) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $ne: null } } },
  ];
  const [facets] = await Transaction.aggregate([
    ...base,
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              transactions: { $sum: 1 },
              revenue: { $sum: "$_amount" },
              from: { $min: "$_date" },
              to: { $max: "$_date" },
              historical: { $sum: { $cond: [{ $in: ["$source", HISTORICAL_SOURCES] }, 1, 0] } },
              withCustomer: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ["$customerId", ""] } }, 0] }, 1, 0] } },
            },
          },
        ],
        days: [
          { $group: { _id: { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } } } },
          { $count: "n" },
        ],
        months: [
          {
            $group: {
              _id: { $dateToString: { date: "$_date", format: "%Y-%m", timezone: timeZone } },
              transactions: { $sum: 1 },
              revenue: { $sum: "$_amount" },
              historical: { $sum: { $cond: [{ $in: ["$source", HISTORICAL_SOURCES] }, 1, 0] } },
              days: { $addToSet: { $dateToString: { date: "$_date", format: "%d", timezone: timeZone } } },
            },
          },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]).allowDiskUse(true);

  const t = facets?.totals?.[0];
  if (!t) {
    return {
      sales: null,
      months: [],
      models: modelReadiness({ spanDays: 0, saleDays: 0, forecastableProducts: 0, products: 0, customers: 0, repeatCustomers: 0 }),
    };
  }
  const spanDays = Math.round((t.to - t.from) / DAY) + 1;
  // A product series runs from its first sale to the last sale day of the business.
  const cutoff = new Date(t.to.getTime() - (m.forecastHistoryDays - 1) * DAY);

  const [products, customers] = await Promise.all([
    Transaction.aggregate([
      ...base,
      { $unwind: "$items" },
      { $match: { "items.qty": { $gt: 0 } } },
      {
        $group: {
          _id: { sku: { $ifNull: ["$items.sku", "$items.productId"] }, day: { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } } },
          first: { $min: "$_date" },
        },
      },
      { $group: { _id: "$_id.sku", saleDays: { $sum: 1 }, first: { $min: "$first" } } },
      {
        $group: {
          _id: null,
          products: { $sum: 1 },
          forecastable: { $sum: { $cond: [{ $and: [{ $gte: ["$saleDays", m.forecastSaleDays] }, { $lte: ["$first", cutoff] }] }, 1, 0] } },
        },
      },
    ]).allowDiskUse(true),
    Transaction.aggregate([
      ...base,
      { $match: { customerId: { $nin: [null, ""] } } },
      { $group: { _id: { c: "$customerId", d: { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } } } } },
      { $group: { _id: "$_id.c", days: { $sum: 1 } } },
      { $group: { _id: null, customers: { $sum: 1 }, repeat: { $sum: { $cond: [{ $gte: ["$days", 2] }, 1, 0] } } } },
    ]).allowDiskUse(true),
  ]);

  const counts = {
    spanDays,
    saleDays: facets.days?.[0]?.n || 0,
    products: products[0]?.products || 0,
    forecastableProducts: products[0]?.forecastable || 0,
    customers: customers[0]?.customers || 0,
    repeatCustomers: customers[0]?.repeat || 0,
  };

  return {
    sales: {
      transactions: t.transactions,
      revenue: round2(t.revenue),
      from: t.from,
      to: t.to,
      spanDays,
      saleDays: counts.saleDays,
      historical: t.historical,
      live: t.transactions - t.historical,
      customerLinkedPct: round2((t.withCustomer / t.transactions) * 100),
      ...counts,
    },
    months: (facets.months || []).map((mo) => ({
      month: mo._id,
      transactions: mo.transactions,
      revenue: round2(mo.revenue),
      historical: mo.historical,
      live: mo.transactions - mo.historical,
      saleDays: mo.days.length,
    })),
    models: modelReadiness(counts),
  };
}

function modelReadiness(c) {
  const m = MODEL_MINIMUMS;
  return {
    forecasting: requirement(
      c.forecastableProducts > 0,
      `Products need ${m.forecastHistoryDays}+ days of history with sales on ${m.forecastSaleDays}+ days`,
      c.forecastableProducts,
      1
    ),
    trends: requirement(c.spanDays >= m.trendDays, `${m.trendDays}+ days of sales to compare two 14-day windows`, c.spanDays, m.trendDays),
    segmentation: requirement(c.customers >= m.segmentCustomers, `${m.segmentCustomers}+ customers with linked sales`, c.customers, m.segmentCustomers),
    clv: requirement(
      c.customers >= m.clvCustomers && c.repeatCustomers >= m.clvRepeatCustomers,
      `${m.clvCustomers}+ customers, ${m.clvRepeatCustomers}+ of them buying on more than one day`,
      Math.min(c.customers, c.repeatCustomers),
      m.clvRepeatCustomers
    ),
    validation: requirement(c.spanDays >= m.validationDays, `${m.validationDays}+ days of history to check CLV against real purchases`, c.spanDays, m.validationDays),
  };
}

/** When each model family was last trained and whether sales were added since. */
export async function trainingFreshness(orgId) {
  const [forecastAt, customerModel, lastImport] = await Promise.all([
    MlForecast.findOne({ organizationId: orgId }).sort({ generatedAt: -1 }).select("generatedAt").lean(),
    MlCustomerModel.findOne({ organizationId: orgId }).select("generatedAt").lean(),
    ImportJob.findOne({ organizationId: orgId, importType: "sales", status: { $in: ["completed", "completed_with_errors"] } })
      .sort({ completedAt: -1 })
      .select("id fileName completedAt counts")
      .lean(),
  ]);
  const since = async (date) => (date ? Transaction.countDocuments(saleMatch({ organizationId: orgId }, { createdAt: { $gt: date } })) : null);
  const [newSinceForecast, newSinceCustomers] = await Promise.all([since(forecastAt?.generatedAt), since(customerModel?.generatedAt)]);
  return {
    forecast: { trainedAt: forecastAt?.generatedAt || null, newSales: newSinceForecast },
    customers: { trainedAt: customerModel?.generatedAt || null, newSales: newSinceCustomers },
    lastSalesImport: lastImport ? { id: lastImport.id, fileName: lastImport.fileName, completedAt: lastImport.completedAt, imported: lastImport.counts?.committed || 0 } : null,
  };
}
