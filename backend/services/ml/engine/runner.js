// Runs ML training inside the API, in short resumable batches.
//
// A training run is an MlJob plus one MlJobItem per unit of work (a series to forecast, or the whole
// customer analysis). Any request that checks on the run (status polling, opening an ML page, the
// daily job) calls advanceJob(), which claims pending items, works through them until its time budget
// is spent and stores each result. So no single request runs longer than the host allows (Vercel
// functions have a time limit), and a run survives restarts: unfinished items are picked up again.
//
// On a long-running server (local development, Docker, a VM) the run is also driven in the background
// right after it starts, so it finishes even if nobody keeps a page open.
import { MlJob, MlJobItem } from "../../../models/ml.js";
import { analyseCustomers } from "./customers.js";
import { forecastSeries } from "./forecasting.js";

const LEASE_MS = 2 * 60 * 1000; // an item claimed by a request that died is retried after this
const MAX_ATTEMPTS = 3;

export function batchBudgetMs() {
  return Math.max(0.05, Number(process.env.ML_BATCH_SECONDS) || 8) * 1000;
}

export function backgroundEnabled() {
  if (process.env.ML_BACKGROUND === "off" || process.env.NODE_ENV === "test") return false;
  if (process.env.ML_BACKGROUND === "on") return true;
  return !process.env.VERCEL; // serverless functions stop when the response is sent
}

export async function enqueueItems(job, inputs) {
  const docs = inputs.map((input, idx) => ({ jobId: job.id, organizationId: job.organizationId, idx, input }));
  for (let i = 0; i < docs.length; i += 200) await MlJobItem.insertMany(docs.slice(i, i + 200), { ordered: false });
}

function runItem(type, input) {
  if (type === "customers") return analyseCustomers(input);
  return forecastSeries(input.series, { models: input.models, horizon: input.horizon });
}

function failedResult(type, input, message) {
  if (type === "customers") return { key: "customers", status: "failed", reason: message, segmentation: { status: "failed", reason: message }, clv: { status: "failed", reason: message }, customerResults: [] };
  const s = input?.series || {};
  return { key: s.key, level: s.level, name: s.name, status: "failed", reason: message };
}

const yieldToEventLoop = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Works on a job for up to `budgetMs`. Returns progress; `finished` is true once every item has a
 * result. Safe to call from several requests at once: items are claimed atomically.
 */
export async function advanceJob(job, { budgetMs = batchBudgetMs() } = {}) {
  const started = Date.now();
  if (job.status === "queued") {
    await MlJob.updateOne({ id: job.id, status: "queued" }, { $set: { status: "running", startedAt: new Date() } });
  }
  // Items that crashed their request several times are given up on, so the run can still finish.
  await MlJobItem.updateMany(
    { jobId: job.id, status: "running", leaseUntil: { $lt: new Date() }, attempts: { $gte: MAX_ATTEMPTS } },
    { $set: { status: "done", result: { status: "failed", reason: "Training this item kept failing." } } }
  );
  let slowest = 0;
  while (Date.now() - started + slowest < budgetMs) {
    const now = new Date();
    const item = await MlJobItem.findOneAndUpdate(
      { jobId: job.id, $or: [{ status: "pending" }, { status: "running", leaseUntil: { $lt: now }, attempts: { $lt: MAX_ATTEMPTS } }] },
      { $set: { status: "running", leaseUntil: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
      { sort: { idx: 1 }, new: true }
    ).lean();
    if (!item) break;
    const t0 = Date.now();
    let result;
    try {
      result = runItem(job.type, item.input);
    } catch (err) {
      result = failedResult(job.type, item.input, String(err?.message || err).slice(0, 300));
    }
    await MlJobItem.updateOne({ _id: item._id, status: "running" }, { $set: { status: "done", result, input: null } });
    slowest = Math.max(slowest, Date.now() - t0);
    await yieldToEventLoop(); // let other requests in between model fits
  }
  const [total, done] = await Promise.all([MlJobItem.countDocuments({ jobId: job.id }), MlJobItem.countDocuments({ jobId: job.id, status: "done" })]);
  await MlJob.updateOne({ id: job.id, status: { $in: ["queued", "running"] } }, { $set: { progress: { done, total } } });
  return { done, total, finished: total > 0 && done === total };
}

/** Results in item order, for saving once the run has finished. */
export async function collectResults(jobId) {
  const items = await MlJobItem.find({ jobId }, { result: 1, idx: 1 }).sort({ idx: 1 }).lean();
  return items.map((i) => i.result);
}

export async function clearItems(jobId) {
  await MlJobItem.deleteMany({ jobId });
}

export function summarizeResults(results) {
  const counts = {};
  for (const r of results) {
    const s = r?.status || "failed";
    counts[s] = (counts[s] || 0) + 1;
  }
  return counts;
}

/**
 * Keeps calling `step` (which advances and, when finished, saves a job) until it reports the job is no
 * longer active. Used on long-running servers right after a run starts.
 */
export function driveInBackground(step) {
  if (!backgroundEnabled()) return;
  (async () => {
    for (let i = 0; i < 100000; i++) {
      const job = await step();
      if (!job || !["queued", "running", "ingesting"].includes(job.status)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  })().catch((err) => console.error("Background ML training stopped:", err.message));
}
