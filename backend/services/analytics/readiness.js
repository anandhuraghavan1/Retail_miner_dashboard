// What the business's data supports today: per-feature readiness, data coverage and quality.
// Readiness is derived from the records themselves, never from assumptions.
import { ImportJob } from "../../models/imports.js";
import { Customer, DemandForecast, Product, RecommendationRule, SmartBasket, Transaction } from "../../models/schemas.js";
import { AMOUNT_EXPR, DATE_EXPR, HISTORICAL_SOURCES, round2, saleMatch } from "../sales.js";
import { MIN_INVOICES } from "./associations.js";
import { MIN_CUSTOMERS } from "./customers.js";
import { MIN_WEEKS } from "./forecast.js";
import { hasStockSnapshot } from "./planning.js";

const DAY = 86400000;

export async function dataReadiness({ orgId, filter, modules = {} }) {
  const [salesRow] = await Transaction.aggregate([
    { $match: saleMatch(filter) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $ne: null } } },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        revenue: { $sum: "$_amount" },
        first: { $min: "$_date" },
        last: { $max: "$_date" },
        historical: { $sum: { $cond: [{ $in: ["$source", HISTORICAL_SOURCES] }, 1, 0] } },
        multiItem: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ["$items", []] } }, 1] }, 1, 0] } },
        withItems: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ["$items", []] } }, 0] }, 1, 0] } },
        withCustomer: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ["$customerId", ""] } }, 0] }, 1, 0] } },
      },
    },
  ]);
  const [lineRow] = salesRow
    ? await Transaction.aggregate([
        { $match: saleMatch(filter) },
        { $unwind: "$items" },
        {
          $group: {
            _id: null,
            lines: { $sum: 1 },
            withCost: { $sum: { $cond: [{ $ne: [{ $ifNull: ["$items.costPrice", null] }, null] }, 1, 0] } },
          },
        },
      ])
    : [];
  const [products, needsReview, uncategorised, customers, forecasts, minedRules, baskets, stockKnown, lastJob, failedJobs] = await Promise.all([
    Product.countDocuments({ organizationId: orgId }),
    Product.countDocuments({ organizationId: orgId, needsReview: true }),
    Product.countDocuments({ organizationId: orgId, category: "Uncategorised" }),
    Customer.countDocuments({ organizationId: orgId }),
    DemandForecast.aggregate([
      { $match: { organizationId: orgId, isSimulated: { $ne: true }, status: { $ne: null } } },
      { $group: { _id: "$status", n: { $sum: 1 }, at: { $max: "$generatedAt" } } },
    ]),
    RecommendationRule.countDocuments({ organizationId: orgId, origin: "mined" }),
    SmartBasket.countDocuments({ organizationId: orgId }),
    hasStockSnapshot(orgId),
    ImportJob.findOne({ organizationId: orgId, status: { $in: ["completed", "completed_with_errors"] }, rolledBackAt: null })
      .sort({ completedAt: -1 })
      .select("id importType completedAt fileName")
      .lean(),
    ImportJob.countDocuments({ organizationId: orgId, status: "failed" }),
  ]);
  const forecastBy = Object.fromEntries(forecasts.map((f) => [f._id, f]));

  const sales = salesRow
    ? {
        transactions: salesRow.count,
        revenue: round2(salesRow.revenue),
        from: salesRow.first,
        to: salesRow.last,
        spanDays: Math.round((salesRow.last - salesRow.first) / DAY) + 1,
        historical: salesRow.historical,
        live: salesRow.count - salesRow.historical,
        itemLevelPct: round2((salesRow.withItems / salesRow.count) * 100),
        multiItemInvoices: salesRow.multiItem,
        customerLinkedPct: round2((salesRow.withCustomer / salesRow.count) * 100),
        costCoveragePct: lineRow?.lines ? round2((lineRow.withCost / lineRow.lines) * 100) : 0,
      }
    : null;
  const weeks = sales ? Math.floor(sales.spanDays / 7) : 0;

  const f = (key, label, ready, readyText, notReadyText, action = null) => ({ key, label, ready, status: ready ? readyText : notReadyText, action: ready ? null : action });
  const features = [
    f("salesAnalytics", "Sales Analytics", Boolean(sales), "Ready", "Sales Data Required", "sales"),
    f("trendAnalytics", "Trend Analytics", Boolean(sales && sales.spanDays >= 14), "Ready", sales ? "Insufficient Data" : "Sales Data Required", "sales"),
    f(
      "demandForecasting",
      "Demand Forecasting",
      Boolean(sales && weeks >= MIN_WEEKS && sales.itemLevelPct > 0),
      forecastBy.ready ? "Ready" : "Ready to Generate",
      "Insufficient Data",
      "sales"
    ),
    f("inventoryManagement", "Inventory Management", stockKnown, "Ready", "Stock Import Required", "opening_inventory"),
    f("recommendationEngine", "Recommendation Engine", Boolean(sales && sales.multiItemInvoices >= MIN_INVOICES), minedRules ? "Ready" : "Ready to Generate", "Invoice Data Required", "sales"),
    f("customerIntelligence", "Customer Intelligence", Boolean(sales && sales.customerLinkedPct > 0 && customers >= MIN_CUSTOMERS), "Ready", "Customer Data Required", "customers"),
    f("profitAnalysis", "Profit Analysis", Boolean(sales && sales.costCoveragePct >= 50), "Ready", "Cost Data Required", "products"),
  ];
  if (modules.smartShopping) {
    features.push(f("smartBaskets", "Smart Baskets", baskets > 0, "Ready", "Device Registration Required"));
  }

  const notices = [];
  if (!sales) notices.push({ level: "info", text: "No sales yet. Import historical sales to see analytics from your past data.", action: "sales" });
  if (needsReview) notices.push({ level: "warning", text: `${needsReview} product(s) were created from imported data with missing details and need review.`, action: "products-review" });
  if (sales && !stockKnown) notices.push({ level: "info", text: "Current stock is unknown. Import an opening stock snapshot to enable reorder and stock-out advice.", action: "opening_inventory" });
  if (sales && sales.costCoveragePct < 50) notices.push({ level: "info", text: `Cost price is known for ${sales.costCoveragePct}% of sold items, so profit figures are limited.`, action: "products" });
  if (failedJobs) notices.push({ level: "warning", text: `${failedJobs} import(s) failed and can be resumed or reviewed.`, action: "history" });

  return {
    sales,
    products: { total: products, needsReview, uncategorised },
    customers,
    stockKnown,
    forecasts: { ready: forecastBy.ready?.n || 0, insufficient: forecastBy.insufficient?.n || 0, generatedAt: forecastBy.ready?.at || forecastBy.insufficient?.at || null },
    recommendationRules: minedRules,
    lastImport: lastJob,
    features,
    notices,
  };
}
