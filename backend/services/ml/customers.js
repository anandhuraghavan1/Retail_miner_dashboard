// Customer segmentation and lifetime value via the ML service.
//
// The backend turns one business's invoices into per-customer purchase summaries (purchase
// occasions are counted per day), sends them with internal customer ids only (no names, phones or
// emails), and stores the results. "Now" is the last day with linked sales, so a migrated history
// that ended months ago is not all treated as lost customers.
import { HttpError } from "../../middleware/auth.js";
import { MlCustomerModel, MlCustomerScore, MlJob } from "../../models/ml.js";
import { Customer, Product, Transaction } from "../../models/schemas.js";
import { genId } from "../ids.js";
import { AMOUNT_EXPR, DATE_EXPR, LINE_AMOUNT_EXPR, round2, saleMatch } from "../sales.js";
import { mlClient } from "./client.js";
import { ACTIVE_JOB_STATUSES, jobView } from "./forecasts.js";

const DAY = 86400000;
export const CLV_HORIZONS = ["3m", "6m", "12m"];
const MIN_MARGIN_COVERAGE = 0.8;

function dayNum(day) {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
}

/** Per-customer purchase-day summaries, plus a calibration split for validating the CLV model. */
export async function buildCustomerDataset({ orgId, timeZone }) {
  const rows = await Transaction.aggregate([
    { $match: saleMatch({ organizationId: orgId }, { customerId: { $nin: [null, ""] } }) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $ne: null } } },
    {
      $group: {
        _id: { c: "$customerId", d: { $dateToString: { date: "$_date", format: "%Y-%m-%d", timezone: timeZone } } },
        amount: { $sum: "$_amount" },
      },
    },
  ]).allowDiskUse(true);
  if (!rows.length) return { customers: [], reason: "No sales are linked to customers yet. Include a customer phone or code when importing or billing." };

  const byCustomer = new Map();
  let asOf = -Infinity;
  let earliest = Infinity;
  for (const r of rows) {
    const d = dayNum(r._id.d);
    asOf = Math.max(asOf, d);
    earliest = Math.min(earliest, d);
    if (!byCustomer.has(r._id.c)) byCustomer.set(r._id.c, []);
    byCustomer.get(r._id.c).push([d, r.amount]);
  }

  const customers = [];
  for (const [id, days] of byCustomer) {
    days.sort((a, b) => a[0] - b[0]);
    const first = days[0][0];
    const last = days.at(-1)[0];
    const revenue = days.reduce((s, x) => s + x[1], 0);
    const repeat = days.slice(1);
    customers.push({
      id,
      recencyDays: asOf - last,
      orders: days.length,
      revenue: round2(revenue),
      frequency: repeat.length,
      recency: last - first,
      T: asOf - first,
      // Gamma-Gamma uses the mean of repeat purchases only; refunds can make a day negative.
      monetary: repeat.length ? Math.max(0, round2(repeat.reduce((s, x) => s + x[1], 0) / repeat.length)) : 0,
    });
  }

  // Hold out the most recent 90 (or 60) days when the history is long enough to check the model.
  const span = asOf - earliest;
  const holdoutDays = span >= 270 ? 90 : span >= 180 ? 60 : null;
  let calibration = null;
  if (holdoutDays) {
    const cutoff = asOf - holdoutDays;
    const cal = [];
    for (const days of byCustomer.values()) {
      const before = days.filter((x) => x[0] <= cutoff);
      if (!before.length) continue;
      cal.push({
        frequency: before.length - 1,
        recency: before.at(-1)[0] - before[0][0],
        T: cutoff - before[0][0],
        holdoutPurchases: days.length - before.length,
      });
    }
    calibration = { holdoutDays, customers: cal };
  }
  return { customers, calibration, asOf: new Date(asOf * DAY).toISOString().slice(0, 10), from: new Date(earliest * DAY).toISOString().slice(0, 10) };
}

/** Gross margin of customer-linked sales, from product cost prices. Null when costs are mostly unknown. */
export async function customerMargin(orgId) {
  const lines = await Transaction.aggregate([
    { $match: saleMatch({ organizationId: orgId }, { customerId: { $nin: [null, ""] } }) },
    { $unwind: "$items" },
    { $group: { _id: "$items.sku", qty: { $sum: { $ifNull: ["$items.qty", 0] } }, revenue: { $sum: LINE_AMOUNT_EXPR } } },
  ]).allowDiskUse(true);
  const costs = new Map(
    (await Product.find({ organizationId: orgId, sku: { $in: lines.map((l) => l._id) } }).select("sku costPrice avgCost").lean()).map((p) => [p.sku, p.costPrice ?? p.avgCost ?? null])
  );
  let total = 0;
  let covered = 0;
  let cost = 0;
  for (const l of lines) {
    total += l.revenue;
    const c = costs.get(l._id);
    if (c !== null && c !== undefined) {
      covered += l.revenue;
      cost += c * l.qty;
    }
  }
  const coverage = total > 0 ? covered / total : 0;
  return { coverage: round2(coverage), marginPct: coverage >= MIN_MARGIN_COVERAGE && covered > 0 ? round2(((covered - cost) / covered) * 100) : null };
}

export async function startCustomerTraining({ orgId, timeZone, userId = null, trigger = "manual" }) {
  const running = await MlJob.findOne({ organizationId: orgId, type: "customers", status: { $in: ACTIVE_JOB_STATUSES } }).lean();
  if (running) throw new HttpError(409, "Customer models are already being trained.", "ML_BUSY");
  const data = await buildCustomerDataset({ orgId, timeZone });
  if (!data.customers.length) throw new HttpError(422, data.reason, "ML_NO_DATA");
  const margin = await customerMargin(orgId);

  const job = await MlJob.create({
    id: genId("MLJ"),
    organizationId: orgId,
    type: "customers",
    status: "queued",
    models: ["kmeans", "bgnbd", "gamma_gamma"],
    seriesCount: data.customers.length,
    progress: { done: 0, total: 1 },
    dataFrom: new Date(`${data.from}T00:00:00Z`),
    dataThrough: new Date(`${data.asOf}T00:00:00Z`),
    trigger,
    requestedBy: userId,
    meta: { asOf: data.asOf, marginPct: margin.marginPct, marginCoverage: margin.coverage },
  });
  try {
    const remote = await mlClient.submitCustomers({ orgId, asOf: data.asOf, customers: data.customers, calibration: data.calibration });
    await MlJob.updateOne({ id: job.id }, { remoteJobId: remote.id, status: remote.status === "running" ? "running" : "queued", startedAt: new Date() });
  } catch (err) {
    await MlJob.updateOne({ id: job.id }, { status: "failed", error: err.message, finishedAt: new Date() });
    throw err;
  }
  return { job: jobView(await MlJob.findOne({ id: job.id }).lean()) };
}

const SCORE_FIELDS = ["recencyDays", "orders", "revenue", "cluster", "clusterName", "r", "f", "m", "rfmSegment", "pAlive", "expectedSpend", "purchases3m", "purchases6m", "purchases12m", "value3m", "value6m", "value12m"];

export async function saveCustomerResults(orgId, job, results) {
  const r = results[0];
  if (!r) throw new Error("The ML service returned no customer results.");
  const now = new Date();
  const known = new Set((await Customer.find({ organizationId: orgId }).select("id").lean()).map((c) => c.id));
  const rows = (r.customerResults || []).filter((c) => known.has(c.id));
  const ops = rows.map((c) => {
    const doc = { organizationId: orgId, customerId: c.id, jobId: job.id };
    for (const f of SCORE_FIELDS) doc[f] = c[f] ?? null;
    return { replaceOne: { filter: { organizationId: orgId, customerId: c.id }, replacement: doc, upsert: true } };
  });
  for (let i = 0; i < ops.length; i += 500) await MlCustomerScore.bulkWrite(ops.slice(i, i + 500), { ordered: false });
  await MlCustomerScore.deleteMany({ organizationId: orgId, jobId: { $ne: job.id } });

  // Keep the customer records' segment and predicted value in step (shown on the Customers pages).
  const custOps = rows
    .filter((c) => c.rfmSegment || c.value12m !== undefined)
    .map((c) => ({
      updateOne: {
        filter: { organizationId: orgId, id: c.id },
        update: { $set: { ...(c.rfmSegment ? { segment: c.rfmSegment, recencyDays: c.recencyDays, frequencyScore: c.f, monetaryScore: c.m } : {}), ...(c.value12m !== undefined ? { predictedClv: c.value12m } : {}) } },
      },
    }));
  for (let i = 0; i < custOps.length; i += 500) await Customer.bulkWrite(custOps.slice(i, i + 500), { ordered: false });

  await MlCustomerModel.findOneAndUpdate(
    { organizationId: orgId },
    {
      organizationId: orgId,
      jobId: job.id,
      status: r.status,
      asOf: r.asOf,
      customers: rows.length,
      segmentation: r.segmentation || null,
      clv: r.clv || null,
      marginPct: job.meta?.marginPct ?? null,
      marginCoverage: job.meta?.marginCoverage ?? null,
      generatedAt: now,
    },
    { upsert: true }
  );
}

/** Customer names are personal data: only members who may view customers get them. */
export async function attachNames(orgId, rows, includeNames) {
  if (!includeNames) return rows.map((r) => ({ ...r, name: null }));
  const customers = await Customer.find({ organizationId: orgId, id: { $in: rows.map((r) => r.customerId) } }).select("id name").lean();
  const names = new Map(customers.map((c) => [c.id, c.name]));
  return rows.map((r) => ({ ...r, name: names.get(r.customerId) || null }));
}
