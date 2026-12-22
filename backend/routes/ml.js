// /api/ml: the dashboard's only route to machine learning results. The Python service stays
// private behind these endpoints; every query is limited to the caller's organization.
import express from "express";
import { HttpError, requireAuth, requireOrg, requirePermission } from "../middleware/auth.js";
import { MlForecast, MlJob, ML_LEVELS } from "../models/ml.js";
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
import { oneOf, pageParams, str } from "../utils/validate.js";

const router = express.Router();
const tenant = [requireAuth, requireOrg];
const view = requirePermission("analytics.view");
const manage = requirePermission("ml.manage");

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

router.post("/ml/train", tenant, manage, async (req, res, next) => {
  try {
    const result = await startForecastTraining({
      orgId: req.org.id,
      timeZone: req.org.timezone || "Asia/Kolkata",
      userId: req.user?.id || null,
    });
    await audit(req, "ml.training_started", { entityType: "ml_job", entityId: result.job.id, details: { series: result.job.seriesCount } });
    res.status(202).json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/ml/training/status", tenant, view, async (req, res, next) => {
  try {
    const job = await syncLatestJob(req.org.id);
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
    const [items, total] = await Promise.all([
      MlJob.find(filter, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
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

export default router;
