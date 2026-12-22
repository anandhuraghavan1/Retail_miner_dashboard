// Daily maintenance run by the platform scheduler (Vercel Cron) or, on a plain Node host, by an
// in-process timer. For each business that uses the ML features it:
//   1. continues unfinished training runs and saves finished ones,
//   2. starts due retraining (per the business's autoTrain setting) when new sales were added,
//   3. re-evaluates reorder alerts.
// It never orders stock: alerts and draft purchase orders still need a manager.
import { MlForecast, MlJob, MlSettings } from "../../models/ml.js";
import { Organization } from "../../models/tenancy.js";
import { startCustomerTraining } from "./customers.js";
import { ACTIVE_JOB_STATUSES, startForecastTraining, syncLatestJob } from "./forecasts.js";
import { trainingFreshness } from "./history.js";
import { evaluateReorderAlerts, mlSettings } from "./reorder.js";

const HOUR = 3600000;
const cronBudgetMs = () => Math.max(1, Number(process.env.ML_CRON_SECONDS) || 20) * 1000;
// A little under a day/week so a run that started a few minutes later than last time still counts.
export const AUTO_TRAIN_INTERVAL = { daily: 20 * HOUR, weekly: 6.5 * 24 * HOUR };
const JOB_TYPES = ["forecast", "customers"];

async function lastJob(orgId, type) {
  return MlJob.findOne({ organizationId: orgId, type }).sort({ createdAt: -1 }).lean();
}

/** Whether a scheduled retrain of `type` should start now, and why not when it should not. */
export async function retrainDue({ orgId, type, settings, freshness, now = new Date() }) {
  const mode = settings.autoTrain || "weekly";
  if (mode === "off") return { due: false, reason: "Automatic training is off." };
  const job = await lastJob(orgId, type);
  if (!job) return { due: false, reason: "Never trained: train once from the dashboard first." };
  if (ACTIVE_JOB_STATUSES.includes(job.status)) return { due: false, reason: "A training run is in progress." };
  if (now - new Date(job.createdAt) < AUTO_TRAIN_INTERVAL[mode]) return { due: false, reason: `Trained recently (${mode}).` };
  const info = freshness[type];
  // A failed last run is retried; otherwise only retrain when sales were added since the last results.
  if (job.status !== "failed" && info.trainedAt && !info.newSales) return { due: false, reason: "No new sales since the last training." };
  return { due: true };
}

export async function runScheduledMaintenance({ now = new Date(), log = () => {} } = {}) {
  const [trained, forecasted] = await Promise.all([MlJob.distinct("organizationId"), MlForecast.distinct("organizationId", { level: "product", status: "ready" })]);
  const orgIds = [...new Set([...trained, ...forecasted])];
  const orgs = await Organization.find({ id: { $in: orgIds } }).select("id timezone").lean();
  const results = [];
  for (const org of orgs) {
    const r = { orgId: org.id, collected: [], started: [], skipped: {}, reorder: null };
    try {
      for (const type of JOB_TYPES) {
        const job = await syncLatestJob(org.id, type, { budgetMs: cronBudgetMs() }).catch(() => null);
        if (job?.status === "done") r.collected.push(type);
      }
      const settings = await mlSettings(org.id);
      {
        const freshness = await trainingFreshness(org.id);
        for (const type of JOB_TYPES) {
          const due = await retrainDue({ orgId: org.id, type, settings, freshness, now });
          if (!due.due) {
            r.skipped[type] = due.reason;
            continue;
          }
          const args = { orgId: org.id, timeZone: org.timezone || "Asia/Kolkata", trigger: "scheduled" };
          try {
            await (type === "customers" ? startCustomerTraining(args) : startForecastTraining(args));
            r.started.push(type);
            // Make a start straight away; pages and the next daily run continue it if it needs longer.
            await syncLatestJob(org.id, type, { budgetMs: cronBudgetMs() }).catch(() => null);
          } catch (err) {
            r.skipped[type] = err.message;
          }
        }
      }
      const reorder = await evaluateReorderAlerts(org.id, { now });
      r.reorder = { created: reorder.created, resolved: reorder.resolved };
      await MlSettings.updateOne({ organizationId: org.id }, { $set: { lastScheduledRunAt: now } });
    } catch (err) {
      r.error = err.message;
    }
    log(r);
    results.push(r);
  }
  return { businesses: results.length, results };
}

/** For hosts without a platform scheduler: run maintenance every `hours` hours in this process. */
export function startInProcessScheduler(hours) {
  const ms = Math.max(1, Number(hours)) * HOUR;
  const run = () =>
    runScheduledMaintenance()
      .then((out) => console.log(`ML maintenance: ${out.businesses} business(es) checked.`))
      .catch((err) => console.error("ML maintenance failed:", err.message));
  const timer = setInterval(run, ms);
  timer.unref?.();
  setTimeout(run, 60_000).unref?.(); // first run a minute after start-up
  return timer;
}
