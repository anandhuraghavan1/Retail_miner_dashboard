// /api/ml: the dashboard's only route to machine learning results. The Python service stays
// private behind these endpoints; every query is limited to the caller's organization.
import express from "express";
import { HttpError, requireAuth, requireOrg, requirePermission } from "../middleware/auth.js";
import crypto from "node:crypto";
import { MlCustomerModel, MlCustomerScore, MlForecast, MlJob, ML_LEVELS, REORDER_SEVERITIES, REORDER_STATUSES, ReorderAlert } from "../models/ml.js";
import { PurchaseOrder } from "../models/schemas.js";
import { Organization } from "../models/tenancy.js";
import { createDraftOrders } from "../services/analytics/planning.js";
import { audit } from "../services/audit.js";
import { mlClient, mlConfigured } from "../services/ml/client.js";
import {
  HORIZONS,
  MODEL_CHOICES,
  STORE_UNITS_KEY,
  detailView,
  startForecastTraining,
  summaryRow,
  syncLatestJob,
} from "../services/ml/forecasts.js";
import { DISMISS_DAYS, SEVERITY_RANK, alertSummary, alertView, evaluateIfStale, evaluateReorderAlerts, mlSettings } from "../services/ml/reorder.js";
import { TREND_TYPES, TREND_WINDOWS, emergingTrends } from "../services/ml/trends.js";
import { CLV_HORIZONS, attachNames, startCustomerTraining } from "../services/ml/customers.js";
import { num, oneOf, pageParams, str } from "../utils/validate.js";

const router = express.Router();
const tenant = [requireAuth, requireOrg];
const view = requirePermission("analytics.view");
const manage = requirePermission("ml.manage");
const inventory = requirePermission("inventory.manage");

function horizonParam(value) {
  if (value === undefined || value === "") return 30;
  const h = Number(value);
  if (!HORIZONS.includes(h)) throw new HttpError(400, `Forecast period must be one of ${HORIZONS.join(", ")} days.`, "VALIDATION");
  return h;
}

router.get("/ml/health", tenant, view, async (req, res) => {
  if (!mlConfigured()) return res.json({ configured: false, online: false, message: "ML service is not configured." });
  const started = Date.now();
  try {
    const info = await mlClient.info();
    res.json({ configured: true, online: true, latencyMs: Date.now() - started, version: info.version, python: info.python, libraries: info.libraries, jobsRunning: info.jobsRunning });
  } catch (err) {
    res.json({ configured: true, online: false, message: err.message });
  }
});

router.get("/ml/models", tenant, view, async (req, res, next) => {
  try {
    const info = await mlClient.info();
    res.json({ models: info.models, limits: info.limits });
  } catch (err) {
    next(err);
  }
});

const JOB_TYPES = ["forecast", "customers"];

// Body { type: "forecast" (default) | "customers" }.
router.post("/ml/train", tenant, manage, async (req, res, next) => {
  try {
    const type = oneOf(req.body?.type || "forecast", JOB_TYPES, { field: "Type" });
    const args = { orgId: req.org.id, timeZone: req.org.timezone || "Asia/Kolkata", userId: req.user?.id || null };
    const result = type === "customers" ? await startCustomerTraining(args) : await startForecastTraining(args);
    await audit(req, "ml.training_started", { entityType: "ml_job", entityId: result.job.id, details: { type, items: result.job.seriesCount } });
    res.status(202).json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/ml/training/status", tenant, view, async (req, res, next) => {
  try {
    const type = oneOf(req.query.type || "forecast", JOB_TYPES, { field: "Type" });
    const job = await syncLatestJob(req.org.id, type);
    if (type === "customers") {
      const model = await MlCustomerModel.findOne({ organizationId: req.org.id }).select("generatedAt customers status").lean();
      return res.json({ job, customers: model ? { generatedAt: model.generatedAt, total: model.customers, status: model.status } : { generatedAt: null, total: 0 } });
    }
    const [counts] = await MlForecast.aggregate([
      { $match: { organizationId: req.org.id } },
      { $group: { _id: null, ready: { $sum: { $cond: [{ $eq: ["$status", "ready"] }, 1, 0] } }, total: { $sum: 1 }, generatedAt: { $max: "$generatedAt" } } },
    ]);
    res.json({ job, forecasts: counts ? { ready: counts.ready, total: counts.total, generatedAt: counts.generatedAt } : { ready: 0, total: 0, generatedAt: null } });
  } catch (err) {
    next(err);
  }
});

router.get("/ml/training/jobs", tenant, view, async (req, res, next) => {
  try {
    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 10, maxLimit: 50 });
    const filter = { organizationId: req.org.id };
    const type = oneOf(req.query.type, JOB_TYPES, { field: "Type" });
    if (type) filter.type = type;
    const [items, total] = await Promise.all([
      MlJob.find(filter, { _id: 0, __v: 0, meta: 0 }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      MlJob.countDocuments(filter),
    ]);
    res.json({ items, total, page, limit });
  } catch (err) {
    next(err);
  }
});

// Without `key`: a paginated list of series at that level. With `key` (or level=store): one series.
router.get("/ml/forecast", tenant, view, async (req, res, next) => {
  try {
    // Opportunistically collect finished results so the page shows them without a manual refresh.
    await syncLatestJob(req.org.id).catch(() => null);
    const level = oneOf(req.query.level || "store", ML_LEVELS, { field: "Level" });
    const horizon = horizonParam(req.query.horizon);
    const model = oneOf(req.query.model || "auto", MODEL_CHOICES, { field: "Model" });
    const key = str(req.query.key, { max: 200 }) || (level === "store" ? STORE_UNITS_KEY : null);

    if (key) {
      const doc = await MlForecast.findOne({ organizationId: req.org.id, level, key }).lean();
      if (!doc) return res.status(404).json({ error: "No forecast for this item yet. Train the models first.", code: "ML_NO_FORECAST" });
      return res.json({ horizon, model, item: detailView(doc, horizon, model) });
    }

    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 25, maxLimit: 100 });
    const filter = { organizationId: req.org.id, level };
    const q = str(req.query.q, { max: 100 });
    if (q) filter.$or = [{ name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { key: q }];
    const status = oneOf(req.query.status, ["ready", "insufficient", "failed"], { field: "Status" });
    if (status) filter.status = status;
    const [docs, total] = await Promise.all([
      MlForecast.find(filter, { history: 0, seasonality: 0 }).sort({ status: -1, next30Forecast: -1, name: 1 }).skip(skip).limit(limit).lean(),
      MlForecast.countDocuments(filter),
    ]);
    res.json({ horizon, model, level, items: docs.map((d) => summaryRow(d, horizon, model)), total, page, limit });
  } catch (err) {
    next(err);
  }
});

router.get("/ml/forecast/accuracy", tenant, view, async (req, res, next) => {
  try {
    const docs = await MlForecast.find(
      { organizationId: req.org.id, status: "ready" },
      { level: 1, bestModel: 1, metrics: 1, _id: 0 }
    ).lean();
    const median = (a) => {
      const s = a.filter((v) => v !== null && v !== undefined).sort((x, y) => x - y);
      return s.length ? Math.round(s[Math.floor(s.length / 2)] * 10) / 10 : null;
    };
    const byLevel = {};
    for (const level of ML_LEVELS) {
      const rows = docs.filter((d) => d.level === level);
      byLevel[level] = {
        series: rows.length,
        bestModelCounts: rows.reduce((acc, d) => ({ ...acc, [d.bestModel]: (acc[d.bestModel] || 0) + 1 }), {}),
        medianWape: {
          arima: median(rows.map((d) => d.metrics?.arima?.wape)),
          prophet: median(rows.map((d) => d.metrics?.prophet?.wape)),
          baseline: median(rows.map((d) => d.metrics?.seasonal_naive?.wape)),
          best: median(rows.map((d) => d.metrics?.[d.bestModel]?.wape)),
        },
      };
    }
    res.json({ byLevel, note: "WAPE: total absolute error as a % of actual demand, from rolling backtests on past data the model had not seen. Baseline: same day last week." });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- emerging trends

router.get("/ml/trends", tenant, view, async (req, res, next) => {
  try {
    const windowDays = req.query.window ? Number(req.query.window) : 28;
    if (!TREND_WINDOWS.includes(windowDays)) throw new HttpError(400, `Window must be one of ${TREND_WINDOWS.join(", ")} days.`, "VALIDATION");
    const level = oneOf(req.query.level || "product", ["product", "category"], { field: "Level" });
    const trend = oneOf(req.query.trend, TREND_TYPES, { field: "Trend" });
    const result = await emergingTrends({ orgId: req.org.id, timeZone: req.org.timezone || "Asia/Kolkata", windowDays, level });
    const items = trend ? result.items.filter((i) => i.trend === trend) : result.items.filter((i) => i.trend !== "stable");
    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 50, maxLimit: 200 });
    res.json({ ...result, items: items.slice(skip, skip + limit), total: items.length, page, limit });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- reorder alerts

const SEVERITY_SORT = { $switch: { branches: REORDER_SEVERITIES.map((s) => ({ case: { $eq: ["$severity", s] }, then: SEVERITY_RANK[s] })), default: 0 } };

router.get("/ml/reorder-alerts", tenant, view, async (req, res, next) => {
  try {
    await syncLatestJob(req.org.id).catch(() => null);
    await evaluateIfStale(req.org.id);
    const status = oneOf(req.query.status || "active", ["active", ...REORDER_STATUSES], { field: "Status" });
    const severity = oneOf(req.query.severity, REORDER_SEVERITIES, { field: "Severity" });
    const filter = { organizationId: req.org.id, ...(status === "active" ? { active: true } : { status }) };
    if (severity) filter.severity = severity;
    const q = str(req.query.q, { max: 100 });
    if (q) {
      const rx = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
      filter.$or = [{ name: rx }, { sku: rx }, { category: rx }];
    }
    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 25, maxLimit: 100 });
    const [items, total, summary, settings, forecastCount] = await Promise.all([
      ReorderAlert.aggregate([
        { $match: filter },
        { $addFields: { _rank: SEVERITY_SORT } },
        { $sort: { _rank: -1, coverageDays: 1, name: 1 } },
        { $skip: skip },
        { $limit: limit },
        { $project: { _id: 0, __v: 0, _rank: 0 } },
      ]),
      ReorderAlert.countDocuments(filter),
      alertSummary(req.org.id),
      mlSettings(req.org.id),
      MlForecast.countDocuments({ organizationId: req.org.id, level: "product", status: "ready" }),
    ]);
    res.json({
      items: items.map(alertView),
      total,
      page,
      limit,
      summary,
      checkedAt: settings.reorderCheckedAt,
      forecastProducts: forecastCount,
      settings: { serviceLevelPct: settings.serviceLevelPct, defaultLeadTimeDays: settings.defaultLeadTimeDays, reviewDays: settings.reviewDays },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/ml/reorder-alerts/evaluate", tenant, view, async (req, res, next) => {
  try {
    res.json(await evaluateReorderAlerts(req.org.id));
  } catch (err) {
    next(err);
  }
});

async function activeAlert(req) {
  const alert = await ReorderAlert.findOne({ organizationId: req.org.id, id: str(req.params.id, { max: 64 }) }).lean();
  if (!alert) throw new HttpError(404, "Alert not found.", "NOT_FOUND");
  if (!alert.active) throw new HttpError(409, "This alert is no longer active.", "ALERT_CLOSED");
  return alert;
}

router.post("/ml/reorder-alerts/:id/acknowledge", tenant, inventory, async (req, res, next) => {
  try {
    const alert = await activeAlert(req);
    if (alert.status === "ordered") throw new HttpError(409, "A purchase order already exists for this alert.", "ALERT_ORDERED");
    const updated = await ReorderAlert.findOneAndUpdate(
      { id: alert.id, organizationId: req.org.id, active: true },
      { status: "acknowledged", acknowledgedBy: req.user.name, acknowledgedAt: new Date() },
      { new: true }
    ).lean();
    await audit(req, "reorder_alert.acknowledged", { entityType: "reorder_alert", entityId: alert.id, details: { sku: alert.sku } });
    res.json(alertView(updated));
  } catch (err) {
    next(err);
  }
});

router.post("/ml/reorder-alerts/:id/dismiss", tenant, inventory, async (req, res, next) => {
  try {
    const alert = await activeAlert(req);
    if (alert.status === "ordered") throw new HttpError(409, "Cancel the purchase order instead.", "ALERT_ORDERED");
    const days = num(req.body?.days, { min: 1, max: 90, integer: true, field: "Days" }) || DISMISS_DAYS;
    const updated = await ReorderAlert.findOneAndUpdate(
      { id: alert.id, organizationId: req.org.id, active: true },
      {
        status: "dismissed",
        active: false,
        dismissedBy: req.user.name,
        dismissedAt: new Date(),
        dismissedUntil: new Date(Date.now() + days * 86400000),
        dismissReason: str(req.body?.reason, { max: 300 }) || null,
      },
      { new: true }
    ).lean();
    await audit(req, "reorder_alert.dismissed", { entityType: "reorder_alert", entityId: alert.id, details: { sku: alert.sku, days } });
    res.json(alertView(updated));
  } catch (err) {
    next(err);
  }
});

// Turns chosen alerts into DRAFT purchase orders (one per supplier). Nothing is ordered: a draft
// must be approved, and stock only changes when the order is received.
router.post("/ml/reorder-alerts/purchase-orders", tenant, inventory, async (req, res, next) => {
  try {
    const requested = Array.isArray(req.body?.alerts) ? req.body.alerts.slice(0, 200) : [];
    const wanted = new Map();
    for (const r of requested) {
      const id = str(r?.id, { max: 64 });
      if (!id) continue;
      const qty = r?.qty === undefined || r?.qty === null || r?.qty === "" ? null : num(r.qty, { min: 0, max: 1e7, field: "Quantity" });
      wanted.set(id, qty);
    }
    if (!wanted.size) throw new HttpError(400, "Choose at least one alert.", "VALIDATION");
    const alerts = await ReorderAlert.find({ organizationId: req.org.id, id: { $in: [...wanted.keys()] }, active: true, status: { $ne: "ordered" } }).lean();
    const lines = alerts.map((a) => ({ sku: a.sku, qty: wanted.get(a.id) ?? a.recommendedQty, alertId: a.id })).filter((l) => l.qty > 0);
    if (!lines.length) throw new HttpError(400, "None of the chosen alerts needs an order (already ordered, closed or quantity 0).", "VALIDATION");
    const orders = await createDraftOrders({ orgId: req.org.id, branchId: req.branchId, lines });
    const alertBySku = new Map(lines.map((l) => [l.sku, l.alertId]));
    for (const po of orders) {
      const ids = po.lines.map((l) => alertBySku.get(l.sku)).filter(Boolean);
      await PurchaseOrder.updateOne({ poNumber: po.poNumber }, { createdBy: req.user.name, alertIds: ids, source: "reorder_alert" });
      await ReorderAlert.updateMany({ organizationId: req.org.id, id: { $in: ids }, active: true }, { status: "ordered", poNumber: po.poNumber });
    }
    await audit(req, "purchase_order.drafted", { entityType: "purchase_order", details: { orders: orders.map((o) => o.poNumber), alerts: lines.length } });
    res.status(201).json({ orders: orders.map((o) => ({ poNumber: o.poNumber, supplierName: o.supplierName, lines: o.lines.length, totalAmount: o.totalAmount })) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- customer segments and CLV

async function customerModel(req) {
  await syncLatestJob(req.org.id, "customers").catch(() => null);
  return MlCustomerModel.findOne({ organizationId: req.org.id }).lean();
}

router.get("/ml/customer-segments", tenant, view, async (req, res, next) => {
  try {
    const model = await customerModel(req);
    if (!model) return res.status(404).json({ error: "Customer models have not been trained yet.", code: "ML_NO_MODEL" });
    const seg = model.segmentation || { status: "insufficient" };
    const base = { generatedAt: model.generatedAt, asOf: model.asOf, customers: model.customers, segmentation: seg };
    if (seg.status !== "ready") return res.json({ ...base, rfmSegments: [], items: [], total: 0 });

    const rfmSegments = await MlCustomerScore.aggregate([
      { $match: { organizationId: req.org.id, rfmSegment: { $ne: null } } },
      { $group: { _id: "$rfmSegment", customers: { $sum: 1 }, revenue: { $sum: "$revenue" }, avgRecencyDays: { $avg: "$recencyDays" }, avgOrders: { $avg: "$orders" } } },
      { $sort: { revenue: -1 } },
    ]);
    const filter = { organizationId: req.org.id };
    const cluster = str(req.query.cluster, { max: 100 });
    if (cluster) filter.clusterName = cluster;
    const rfm = str(req.query.rfmSegment, { max: 100 });
    if (rfm) filter.rfmSegment = rfm;
    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 25, maxLimit: 100 });
    const [rows, total] = await Promise.all([
      MlCustomerScore.find(filter, { _id: 0, __v: 0, organizationId: 0, jobId: 0 }).sort({ revenue: -1 }).skip(skip).limit(limit).lean(),
      MlCustomerScore.countDocuments(filter),
    ]);
    res.json({
      ...base,
      rfmSegments: rfmSegments.map((s) => ({ segment: s._id, customers: s.customers, revenue: Math.round(s.revenue * 100) / 100, avgRecencyDays: Math.round(s.avgRecencyDays), avgOrders: Math.round(s.avgOrders * 10) / 10 })),
      items: await attachNames(req.org.id, rows, req.permissions.has("customers.view")),
      total,
      page,
      limit,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/ml/customer-clv", tenant, view, async (req, res, next) => {
  try {
    const horizon = oneOf(req.query.horizon || "12m", CLV_HORIZONS, { field: "Horizon" });
    const model = await customerModel(req);
    if (!model) return res.status(404).json({ error: "Customer models have not been trained yet.", code: "ML_NO_MODEL" });
    const clv = model.clv || { status: "insufficient" };
    const margin = model.marginPct;
    const base = {
      horizon,
      generatedAt: model.generatedAt,
      asOf: model.asOf,
      customers: model.customers,
      // Without cost prices for most sales, values are expected revenue, not profit.
      valueBasis: margin === null ? "revenue" : "margin",
      marginPct: margin,
      marginCoverage: model.marginCoverage,
      clv: { ...clv },
    };
    if (clv.status !== "ready") return res.json({ ...base, items: [], total: 0, distribution: [] });

    const field = `value${horizon}`;
    const factor = margin === null ? 1 : margin / 100;
    const filter = { organizationId: req.org.id, [field]: { $ne: null } };
    const customerId = str(req.query.customerId, { max: 64 });
    if (customerId) filter.customerId = customerId;
    const cluster = str(req.query.cluster, { max: 100 });
    if (cluster) filter.clusterName = cluster;
    const { limit, skip, page } = pageParams(req.query, { defaultLimit: 25, maxLimit: 100 });
    const [rows, total, deciles, alive] = await Promise.all([
      MlCustomerScore.find(filter, { _id: 0, __v: 0, organizationId: 0, jobId: 0 }).sort({ [field]: -1 }).skip(skip).limit(limit).lean(),
      MlCustomerScore.countDocuments(filter),
      // Share of expected value held by each tenth of customers (ranked by value).
      MlCustomerScore.aggregate([
        { $match: { organizationId: req.org.id, [field]: { $ne: null } } },
        { $setWindowFields: { sortBy: { [field]: -1 }, output: { rank: { $rank: {} }, n: { $count: {} } } } },
        { $group: { _id: { $floor: { $divide: [{ $multiply: [{ $subtract: ["$rank", 1] }, 10] }, "$n"] } }, value: { $sum: `$${field}` }, customers: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      MlCustomerScore.aggregate([
        { $match: { organizationId: req.org.id, pAlive: { $ne: null } } },
        { $bucket: { groupBy: "$pAlive", boundaries: [0, 0.25, 0.5, 0.75, 1.0001], default: "other", output: { customers: { $sum: 1 }, value: { $sum: `$${field}` } } } },
      ]),
    ]);
    const totalValue = clv.totals?.[horizon] ?? 0;
    res.json({
      ...base,
      totalValue: Math.round(totalValue * factor * 100) / 100,
      totalRevenue: totalValue,
      distribution: deciles.map((d) => ({ decile: d._id + 1, customers: d.customers, value: Math.round(d.value * factor * 100) / 100, sharePct: totalValue ? Math.round((d.value / totalValue) * 1000) / 10 : 0 })),
      activity: alive.map((b) => ({ from: b._id, customers: b.customers, value: Math.round(b.value * factor * 100) / 100 })),
      items: (await attachNames(req.org.id, rows, req.permissions.has("customers.view"))).map((r) => ({
        ...r,
        value: r[field] === null ? null : Math.round(r[field] * factor * 100) / 100,
        purchases: r[`purchases${horizon}`],
      })),
      total,
      page,
      limit,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- scheduled checks
// Called by the platform scheduler (Vercel Cron sends "Authorization: Bearer <CRON_SECRET>").
// Collects finished training results and re-evaluates reorder alerts for every business with forecasts.
router.get("/ml/cron/reorder-check", async (req, res, next) => {
  try {
    const secret = process.env.CRON_SECRET || "";
    const given = String(req.headers.authorization || "").replace(/^Bearer /, "");
    const ok = secret && given.length === secret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
    if (!ok) return res.status(401).json({ error: "Unauthorized", code: "UNAUTHORIZED" });
    const orgIds = await MlForecast.distinct("organizationId", { level: "product", status: "ready" });
    const known = new Set(await Organization.distinct("id", { id: { $in: orgIds } }));
    const results = [];
    for (const orgId of orgIds.filter((id) => known.has(id))) {
      try {
        await syncLatestJob(orgId).catch(() => null);
        const r = await evaluateReorderAlerts(orgId);
        results.push({ orgId, created: r.created, resolved: r.resolved });
      } catch (err) {
        results.push({ orgId, error: err.message });
      }
    }
    res.json({ businesses: results.length, results });
  } catch (err) {
    next(err);
  }
});

export default router;
