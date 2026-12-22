// Training runs and stored forecasts. Training is asynchronous: startForecastTraining() hands the
// data to the ML service and returns; syncLatestJob() (called from status and read requests) checks
// progress and, once the service is done, saves the results so pages never wait for a model fit.
import { HttpError } from "../../middleware/auth.js";
import { MlForecast, MlJob } from "../../models/ml.js";
import { Product } from "../../models/schemas.js";
import { genId } from "../ids.js";
import { mlClient } from "./client.js";
import { STORE_REVENUE_KEY, STORE_UNITS_KEY, buildForecastDataset } from "./dataset.js";

export const HORIZONS = [7, 15, 30, 60, 90];
export const MODEL_CHOICES = ["auto", "arima", "prophet"];
export const ACTIVE_JOB_STATUSES = ["queued", "running", "ingesting"];
const ACTIVE = ACTIVE_JOB_STATUSES;
// A job stuck in "ingesting" this long (a crashed request) may be picked up again.
const INGEST_LOCK_MS = 5 * 60 * 1000;

export function jobView(job) {
  if (!job) return null;
  const { _id, __v, ...rest } = job;
  return rest;
}

export async function latestJob(orgId, type = "forecast") {
  return MlJob.findOne({ organizationId: orgId, type }).sort({ createdAt: -1 }).lean();
}

export async function startForecastTraining({ orgId, timeZone, models = ["arima", "prophet"], trigger = "manual", userId = null }) {
  const running = await MlJob.findOne({ organizationId: orgId, type: "forecast", status: { $in: ACTIVE } }).lean();
  if (running) throw new HttpError(409, "A training run is already in progress.", "ML_BUSY");

  const data = await buildForecastDataset({ orgFilter: { organizationId: orgId }, timeZone });
  if (!data.series.length) throw new HttpError(422, data.reason || "There is no sales history to train on.", "ML_NO_DATA");

  const job = await MlJob.create({
    id: genId("MLJ"),
    organizationId: orgId,
    status: "queued",
    models,
    seriesCount: data.series.length,
    progress: { done: 0, total: data.series.length },
    dataFrom: data.from,
    dataThrough: data.to,
    trigger,
    requestedBy: userId,
  });
  try {
    const remote = await mlClient.submitForecast({ orgId, models, horizon: 90, series: data.series });
    await MlJob.updateOne({ id: job.id }, { remoteJobId: remote.id, status: remote.status === "running" ? "running" : "queued", startedAt: new Date() });
  } catch (err) {
    await MlJob.updateOne({ id: job.id }, { status: "failed", error: err.message, finishedAt: new Date() });
    throw err;
  }
  return { job: jobView(await MlJob.findOne({ id: job.id }).lean()), skippedProducts: data.skippedProducts };
}

/** Checks the latest job with the ML service and stores its results when it has finished. */
export async function syncLatestJob(orgId, type = "forecast") {
  let job = await latestJob(orgId, type);
  if (!job || !job.remoteJobId) return jobView(job);
  const stale = job.status === "ingesting" && Date.now() - new Date(job.updatedAt).getTime() > INGEST_LOCK_MS;
  if (!["queued", "running"].includes(job.status) && !stale) return jobView(job);

  let remote;
  try {
    remote = await mlClient.job(job.remoteJobId);
  } catch (err) {
    // The service is unreachable or lost the job: report it without failing the page.
    if (err.status === 404) {
      await MlJob.updateOne({ id: job.id }, { status: "failed", error: "The ML service no longer has this job (it may have restarted).", finishedAt: new Date() });
      return jobView(await MlJob.findOne({ id: job.id }).lean());
    }
    return { ...jobView(job), serviceError: err.message };
  }

  if (remote.status === "failed") {
    await MlJob.updateOne({ id: job.id }, { status: "failed", error: remote.error || "Training failed.", finishedAt: new Date() });
  } else if (remote.status === "done") {
    // Only one request ingests: the status flips to "ingesting" atomically.
    const claimed = await MlJob.findOneAndUpdate(
      { id: job.id, $or: [{ status: { $in: ["queued", "running"] } }, { status: "ingesting", updatedAt: { $lt: new Date(Date.now() - INGEST_LOCK_MS) } }] },
      { status: "ingesting", progress: remote.progress },
      { new: true }
    ).lean();
    if (claimed) {
      try {
        const { results } = await mlClient.results(job.remoteJobId);
        if (type === "customers") {
          const { saveCustomerResults } = await import("./customers.js");
          await saveCustomerResults(orgId, job, results || []);
          await MlJob.updateOne({ id: job.id }, { status: "done", summary: remote.summary, finishedAt: new Date() });
        } else {
          await saveResults(orgId, job.id, results || []);
          await MlJob.updateOne({ id: job.id }, { status: "done", summary: remote.summary, finishedAt: new Date() });
          // New forecasts change reorder points: re-check alerts straight away.
          const { evaluateReorderAlerts } = await import("./reorder.js");
          await evaluateReorderAlerts(orgId).catch((err) => console.error("Reorder evaluation failed:", err.message));
        }
      } catch (err) {
        await MlJob.updateOne({ id: job.id }, { status: "failed", error: `Saving results failed: ${err.message}`, finishedAt: new Date() });
      }
    }
  } else {
    await MlJob.updateOne({ id: job.id }, { status: remote.status, progress: remote.progress });
  }
  job = await MlJob.findOne({ id: job.id }).lean();
  return jobView(job);
}

async function saveResults(orgId, jobId, results) {
  const skus = results.filter((r) => r?.level === "product").map((r) => r.key);
  const products = await Product.find({ organizationId: orgId, sku: { $in: skus } }, { sku: 1, category: 1, unit: 1 }).lean();
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const now = new Date();
  const ops = results
    .filter((r) => r && r.key && r.level)
    .map((r) => {
      const p = r.level === "product" ? bySku.get(r.key) : null;
      const doc = {
        organizationId: orgId,
        jobId,
        level: r.level,
        key: r.key,
        name: r.name,
        category: r.level === "product" ? p?.category || null : r.level === "category" ? r.key : null,
        unit: r.key === STORE_REVENUE_KEY ? "INR" : p?.unit || "units",
        status: ["ready", "insufficient"].includes(r.status) ? r.status : "failed",
        reason: r.reason || null,
        bestModel: r.bestModel || null,
        metrics: r.backtest?.metrics || {},
        backtest: r.backtest ? { foldDays: r.backtest.foldDays, folds: r.backtest.folds } : null,
        modelErrors: r.errors && Object.keys(r.errors).length ? r.errors : undefined,
        forecastStart: r.forecastStart || null,
        forecasts: r.forecasts || {},
        history: r.historyTail || null,
        seasonality: r.seasonality || null,
        growthPct: r.growthPct ?? null,
        last30Actual: r.last30Actual ?? null,
        next30Forecast: r.next30Forecast ?? null,
        historyDays: r.historyDays ?? null,
        saleDays: r.saleDays ?? null,
        dataThrough: r.dataThrough || null,
        interval: r.interval || 80,
        generatedAt: now,
      };
      return { replaceOne: { filter: { organizationId: orgId, level: r.level, key: r.key }, replacement: doc, upsert: true } };
    });
  for (let i = 0; i < ops.length; i += 200) await MlForecast.bulkWrite(ops.slice(i, i + 200), { ordered: false });
  // Series that were not in this run (e.g. a product that stopped selling) are removed.
  await MlForecast.deleteMany({ organizationId: orgId, jobId: { $ne: jobId } });
}

// ---------------------------------------------------------------- reading forecasts

function chosenModel(doc, model) {
  if (model !== "auto" && doc.forecasts?.[model]?.mean?.length) return model;
  return doc.bestModel;
}

function sum(a) {
  return a.reduce((s, v) => s + v, 0);
}

function round(v, d = 2) {
  return v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d;
}

function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** Compact row for lists: totals for the chosen horizon and the model's backtest accuracy. */
export function summaryRow(doc, horizon, model = "auto") {
  const m = doc.status === "ready" ? chosenModel(doc, model) : null;
  const f = m ? doc.forecasts[m] : null;
  return {
    level: doc.level,
    key: doc.key,
    name: doc.name,
    category: doc.category,
    unit: doc.unit,
    status: doc.status,
    reason: doc.reason,
    model: m,
    bestModel: doc.bestModel,
    wape: m ? doc.metrics?.[m]?.wape ?? null : null,
    forecastTotal: f ? round(sum(f.mean.slice(0, horizon))) : null,
    forecastDaily: f ? round(sum(f.mean.slice(0, horizon)) / horizon, 3) : null,
    growthPct: doc.growthPct,
    historyDays: doc.historyDays,
    dataThrough: doc.dataThrough,
  };
}

/** Full detail for one series: recent actuals, forecast with interval, metrics, seasonality. */
export function detailView(doc, horizon, model = "auto") {
  const base = summaryRow(doc, horizon, model);
  if (doc.status !== "ready") return { ...base, history: historyPoints(doc) };
  const m = base.model;
  const f = doc.forecasts[m];
  const forecast = f.mean.slice(0, horizon).map((v, i) => ({
    date: addDays(doc.forecastStart, i),
    value: round(v, 3),
    lower: round(f.lower[i], 3),
    upper: round(f.upper[i], 3),
  }));
  const recent = doc.history?.values?.slice(-horizon) || [];
  const recentTotal = recent.length === horizon ? sum(recent) : null;
  return {
    ...base,
    recommendedModel: doc.bestModel,
    availableModels: Object.keys(doc.forecasts || {}).filter((k) => doc.forecasts[k]?.mean?.length),
    interval: doc.interval,
    metrics: doc.metrics,
    backtest: doc.backtest,
    modelErrors: doc.modelErrors || null,
    seasonality: doc.seasonality,
    history: historyPoints(doc),
    forecast,
    previousPeriodTotal: recentTotal === null ? null : round(recentTotal),
    periodGrowthPct: recentTotal ? round(((base.forecastTotal - recentTotal) / recentTotal) * 100, 1) : null,
    generatedAt: doc.generatedAt,
  };
}

function historyPoints(doc) {
  if (!doc.history?.start) return [];
  return doc.history.values.map((v, i) => ({ date: addDays(doc.history.start, i), value: v }));
}

export { STORE_REVENUE_KEY, STORE_UNITS_KEY };
