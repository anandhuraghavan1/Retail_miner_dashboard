// One call for the Overview page: the headline numbers from every ML feature, read from stored
// results (no training happens here). Each section is null when its model has not produced results.
import { MlCustomerModel, MlCustomerScore, MlForecast, ReorderAlert } from "../../models/ml.js";
import { round2 } from "../sales.js";
import { STORE_REVENUE_KEY, STORE_UNITS_KEY, syncLatestJob } from "./forecasts.js";
import { trainingFreshness } from "./history.js";
import { alertSummary, evaluateIfStale } from "./reorder.js";
import { emergingTrends } from "./trends.js";

const sum = (a) => a.reduce((s, v) => s + (Number(v) || 0), 0);

function median(values) {
  const s = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  return s.length ? round2(s[Math.floor(s.length / 2)]) : null;
}

/** Forecast totals for the next 7 and 30 days from the store-level series, with the last 30 days for comparison. */
function storeOutlook(doc) {
  if (!doc || doc.status !== "ready") return null;
  const model = doc.forecasts?.[doc.bestModel]?.mean?.length ? doc.bestModel : null;
  if (!model) return null;
  const mean = doc.forecasts[model].mean;
  const history = doc.history?.values || [];
  const last30 = history.length >= 30 ? sum(history.slice(-30)) : null;
  const next30 = sum(mean.slice(0, 30));
  return {
    model,
    wape: doc.metrics?.[model]?.wape ?? null,
    forecastStart: doc.forecastStart,
    dataThrough: doc.dataThrough,
    next7: round2(sum(mean.slice(0, 7))),
    next30: round2(next30),
    last30: last30 === null ? null : round2(last30),
    changePct: last30 ? round2(((next30 - last30) / last30) * 100) : null,
  };
}

export async function dashboardSummary({ orgId, timeZone }) {
  // Collect finished runs first so the numbers are current.
  await Promise.all([syncLatestJob(orgId, "forecast").catch(() => null), syncLatestJob(orgId, "customers").catch(() => null)]);
  await evaluateIfStale(orgId).catch(() => null);

  const [units, revenue, productMetrics, alerts, topAlerts, trends, customerModel, freshness] = await Promise.all([
    MlForecast.findOne({ organizationId: orgId, level: "store", key: STORE_UNITS_KEY }).lean(),
    MlForecast.findOne({ organizationId: orgId, level: "store", key: STORE_REVENUE_KEY }).lean(),
    MlForecast.find({ organizationId: orgId, level: "product" }, { status: 1, bestModel: 1, metrics: 1, _id: 0 }).lean(),
    alertSummary(orgId),
    ReorderAlert.find({ organizationId: orgId, active: true, severity: { $in: ["critical", "high"] } })
      .sort({ severity: 1, coverageDays: 1 })
      .limit(5)
      .select("id name sku severity status coverageDays stockoutDate recommendedQty unit")
      .lean(),
    emergingTrends({ orgId, timeZone, windowDays: 28 }).catch(() => null),
    MlCustomerModel.findOne({ organizationId: orgId }).lean(),
    trainingFreshness(orgId),
  ]);

  const ready = productMetrics.filter((d) => d.status === "ready");
  const forecasting = productMetrics.length
    ? {
        products: { ready: ready.length, total: productMetrics.length },
        medianWape: median(ready.map((d) => d.metrics?.[d.bestModel]?.wape)),
        baselineWape: median(ready.map((d) => d.metrics?.seasonal_naive?.wape)),
        units: storeOutlook(units),
        revenue: storeOutlook(revenue),
        trainedAt: freshness.forecast.trainedAt,
      }
    : null;

  const trendSection =
    trends?.status === "ready"
      ? {
          windowDays: trends.windowDays,
          anchorDate: trends.anchorDate,
          counts: trends.summary,
          top: trends.items
            .filter((i) => i.trend === "emerging" || i.trend === "new")
            .slice(0, 3)
            .map((i) => ({ key: i.key, name: i.name, trend: i.trend, changePct: i.changePct })),
          declining: trends.items
            .filter((i) => i.trend === "declining")
            .slice(0, 3)
            .map((i) => ({ key: i.key, name: i.name, trend: i.trend, changePct: i.changePct })),
        }
      : null;

  let customers = null;
  if (customerModel?.status === "ready" || customerModel?.segmentation?.status === "ready") {
    const clvReady = customerModel.clv?.status === "ready";
    const hasMargin = customerModel.marginPct !== null && customerModel.marginPct !== undefined;
    const factor = hasMargin ? customerModel.marginPct / 100 : 1;
    const [lapsing] = clvReady
      ? await MlCustomerScore.aggregate([
          { $match: { organizationId: orgId, pAlive: { $ne: null } } },
          { $group: { _id: null, likelyLapsed: { $sum: { $cond: [{ $lt: ["$pAlive", 0.25] }, 1, 0] } }, total: { $sum: 1 } } },
        ])
      : [];
    const seg = customerModel.segmentation;
    customers = {
      analysed: customerModel.customers,
      asOf: customerModel.asOf,
      trainedAt: customerModel.generatedAt,
      segments:
        seg?.status === "ready"
          ? seg.clusters.map((c) => ({ name: c.name, customers: c.customers, revenueShare: c.revenueShare })).sort((a, b) => b.revenueShare - a.revenueShare)
          : null,
      clv: clvReady
        ? {
            valueBasis: hasMargin ? "margin" : "revenue",
            next12m: round2((customerModel.clv.totals?.["12m"] || 0) * factor),
            next3m: round2((customerModel.clv.totals?.["3m"] || 0) * factor),
            likelyLapsed: lapsing?.likelyLapsed ?? null,
            avgPAlive: customerModel.clv.avgPAlive ?? null,
          }
        : null,
    };
  }

  return {
    forecasting,
    reorder: { ...alerts, top: topAlerts },
    trends: trendSection,
    customers,
    freshness,
  };
}
