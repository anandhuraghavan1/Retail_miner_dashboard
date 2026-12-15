// SKU-level weekly demand forecasts from real sales history.
// Several simple, well-understood models are tried per product and the one with the lowest error in
// rolling-origin backtests (time-series cross-validation) is used. No values are simulated: a product
// with too little history is marked "insufficient" with the reason.
import { DemandForecast, Product, Transaction } from "../../models/schemas.js";
import { DATE_EXPR, round2, saleMatch } from "../sales.js";

const DAY = 86400000;
const WEEK = 7 * DAY;
export const MIN_WEEKS = 8;
const MIN_NONZERO_WEEKS = 4;
const HORIZON = 12; // weeks forecast
const CV_HORIZON = 4; // weeks per backtest fold
const MAX_FOLDS = 6;

// ---------------------------------------------------------------- Models (pure functions)
// Each takes the history y[] and returns h future values.

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

function naive(y, h) {
  return Array(h).fill(y.at(-1) ?? 0);
}

function movingAverage(y, h, k = 4) {
  return Array(h).fill(mean(y.slice(-k)));
}

function ses(y, h) {
  // Simple exponential smoothing; alpha chosen by one-step-ahead squared error.
  let best = null;
  for (const alpha of [0.1, 0.2, 0.3, 0.5, 0.7, 0.9]) {
    let level = y[0];
    let sse = 0;
    for (let t = 1; t < y.length; t++) {
      sse += (y[t] - level) ** 2;
      level = alpha * y[t] + (1 - alpha) * level;
    }
    if (!best || sse < best.sse) best = { sse, level };
  }
  return Array(h).fill(Math.max(0, best.level));
}

function holtDamped(y, h) {
  // Holt's linear trend with damping, so trends flatten out instead of running away.
  const phi = 0.9;
  let best = null;
  for (const alpha of [0.2, 0.4, 0.6, 0.8]) {
    for (const beta of [0.05, 0.1, 0.2]) {
      let level = y[0];
      let trend = y.length > 1 ? y[1] - y[0] : 0;
      let sse = 0;
      for (let t = 1; t < y.length; t++) {
        const fc = level + phi * trend;
        sse += (y[t] - fc) ** 2;
        const prevLevel = level;
        level = alpha * y[t] + (1 - alpha) * (level + phi * trend);
        trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
      }
      if (!best || sse < best.sse) best = { sse, level, trend };
    }
  }
  const out = [];
  let damp = 0;
  for (let i = 1; i <= h; i++) {
    damp += phi ** i;
    out.push(Math.max(0, best.level + damp * best.trend));
  }
  return out;
}

function seasonalNaive(y, h, season = 52) {
  const out = [];
  for (let i = 0; i < h; i++) out.push(y[y.length - season + (i % season)] ?? 0);
  return out;
}

function crostonSba(y, h) {
  // Croston's method (Syntetos-Boylan approximation) for intermittent demand.
  const alpha = 0.1;
  let z = null;
  let p = null;
  let q = 1;
  for (const v of y) {
    if (v > 0) {
      if (z === null) {
        z = v;
        p = q;
      } else {
        z = alpha * v + (1 - alpha) * z;
        p = alpha * q + (1 - alpha) * p;
      }
      q = 1;
    } else {
      q += 1;
    }
  }
  const rate = z === null ? 0 : (1 - alpha / 2) * (z / p);
  return Array(h).fill(rate);
}

export const MODELS = {
  naive: { label: "Last week", fit: naive },
  moving_average: { label: "4-week moving average", fit: (y, h) => movingAverage(y, h, 4) },
  exponential_smoothing: { label: "Exponential smoothing", fit: ses },
  holt_damped: { label: "Damped trend (Holt)", fit: holtDamped },
  seasonal_naive: { label: "Same week last year", fit: (y, h) => seasonalNaive(y, h, 52), minWeeks: 60 },
  croston: { label: "Intermittent demand (Croston SBA)", fit: crostonSba },
};

/** Rolling-origin backtest: forecast CV_HORIZON weeks from several past origins; WAPE over all folds. */
export function backtest(y, fit) {
  const folds = Math.min(MAX_FOLDS, y.length - MIN_WEEKS - CV_HORIZON + 1);
  if (folds < 1) return null;
  let absErr = 0;
  let actual = 0;
  const errors = [];
  for (let f = 0; f < folds; f++) {
    const origin = y.length - CV_HORIZON - f;
    const train = y.slice(0, origin);
    const test = y.slice(origin, origin + CV_HORIZON);
    const fc = fit(train, test.length);
    for (let i = 0; i < test.length; i++) {
      const e = test[i] - fc[i];
      errors.push(e);
      absErr += Math.abs(e);
      actual += Math.abs(test[i]);
    }
  }
  return {
    wape: actual > 0 ? absErr / actual : absErr > 0 ? Infinity : 0,
    mae: absErr / errors.length,
    sd: Math.sqrt(mean(errors.map((e) => e * e))),
    folds,
  };
}

/** Picks the model with the lowest backtest error and forecasts HORIZON weeks. */
export function forecastSeries(y) {
  const nonZero = y.filter((v) => v > 0).length;
  if (y.length < MIN_WEEKS || nonZero < MIN_NONZERO_WEEKS) {
    return {
      status: "insufficient",
      reason: `Needs at least ${MIN_WEEKS} weeks of history with sales in ${MIN_NONZERO_WEEKS} or more weeks (has ${y.length} weeks, ${nonZero} with sales).`,
    };
  }
  const intermittent = nonZero / y.length < 0.7;
  const candidates = [];
  for (const [method, model] of Object.entries(MODELS)) {
    if (model.minWeeks && y.length < model.minWeeks) continue;
    if (method === "croston" && !intermittent) continue;
    const score = backtest(y, model.fit);
    if (score) candidates.push({ method, ...score });
  }
  // Lowest WAPE wins; ties go to the simpler model (earlier in the list).
  candidates.sort((a, b) => a.wape - b.wape || a.mae - b.mae);
  const best = candidates[0];
  const baseline = candidates.find((c) => c.method === "naive");
  const fc = MODELS[best.method].fit(y, HORIZON);
  const z80 = 1.2816;
  return {
    status: "ready",
    method: best.method,
    accuracy: {
      wape: Number.isFinite(best.wape) ? round2(best.wape * 100) : null,
      mae: round2(best.mae),
      folds: best.folds,
      horizonWeeks: CV_HORIZON,
      baselineWape: baseline && Number.isFinite(baseline.wape) ? round2(baseline.wape * 100) : null,
    },
    candidates: candidates.map((c) => ({ method: c.method, wape: Number.isFinite(c.wape) ? round2(c.wape * 100) : null })),
    forecast: fc.map((v) => ({
      qty: round2(v),
      lower: round2(Math.max(0, v - z80 * best.sd)),
      upper: round2(v + z80 * best.sd),
    })),
    weeklySd: best.sd,
    seasonal: best.method === "seasonal_naive",
  };
}

// ---------------------------------------------------------------- Data

/** Monday 00:00 (UTC-based calendar) of the week containing a YYYY-MM-DD date string. */
function mondayOf(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
}

const iso = (d) => d.toISOString().slice(0, 10);

async function lastSaleDay(filter, timeZone) {
  const [row] = await Transaction.aggregate([
    { $match: saleMatch(filter) },
    { $addFields: { _date: DATE_EXPR } },
    { $match: { _date: { $ne: null } } },
    { $sort: { _date: -1 } },
    { $limit: 1 },
    { $project: { day: { $dateToString: { format: "%Y-%m-%d", date: "$_date", timezone: timeZone } } } },
  ]);
  return row?.day || null;
}

/**
 * Forecasts the next batch of products, in SKU order after `cursor`. The client calls this
 * repeatedly until `done`, so no single request runs long on Vercel.
 */
export async function runForecastBatch({ filter, orgId, timeZone, cursor = null, batchSize = 60 }) {
  const lastDay = await lastSaleDay(filter, timeZone);
  if (!lastDay) return { done: true, processed: 0, ready: 0, insufficient: 0, nextCursor: null, reason: "No sales recorded yet." };

  if (!cursor) {
    // Real forecasts replace the sample ones shipped with RetailMiner 1.x.
    await DemandForecast.deleteMany({ organizationId: orgId, isSimulated: true });
  }

  const skuRows = await Transaction.aggregate([
    { $match: saleMatch(filter) },
    { $unwind: "$items" },
    { $match: { "items.sku": cursor ? { $gt: cursor, $ne: null } : { $ne: null } } },
    { $group: { _id: "$items.sku" } },
    { $sort: { _id: 1 } },
    { $limit: batchSize },
  ]).allowDiskUse(true);
  const skus = skuRows.map((r) => r._id).filter(Boolean);
  if (!skus.length) return { done: true, processed: 0, ready: 0, insufficient: 0, nextCursor: null, dataThrough: lastDay };

  // The last week counts only when it is complete; a partial week would look like a sales drop.
  const lastMonday = mondayOf(lastDay);
  const lastCompleteMonday = new Date(lastMonday.getTime() + 6 * DAY) <= new Date(`${lastDay}T00:00:00Z`) ? lastMonday : new Date(lastMonday.getTime() - WEEK);

  const rows = await Transaction.aggregate([
    { $match: saleMatch(filter, { "items.sku": { $in: skus } }) },
    { $addFields: { _date: DATE_EXPR } },
    { $match: { _date: { $ne: null } } },
    { $unwind: "$items" },
    { $match: { "items.sku": { $in: skus } } },
    {
      $group: {
        _id: { sku: "$items.sku", day: { $dateToString: { format: "%Y-%m-%d", date: "$_date", timezone: timeZone } } },
        qty: { $sum: { $ifNull: ["$items.qty", 0] } },
      },
    },
  ]).allowDiskUse(true);

  const bySku = new Map();
  for (const r of rows) {
    const week = iso(mondayOf(r._id.day));
    if (!bySku.has(r._id.sku)) bySku.set(r._id.sku, new Map());
    const m = bySku.get(r._id.sku);
    m.set(week, (m.get(week) || 0) + r.qty);
  }
  const products = new Map(
    (await Product.find({ organizationId: orgId, sku: { $in: skus } }).select("sku name category stock unit reorderPoint").lean()).map((p) => [p.sku, p])
  );

  let ready = 0;
  let insufficient = 0;
  const ops = [];
  const now = new Date();
  for (const sku of skus) {
    const weeks = bySku.get(sku) || new Map();
    const firstWeek = [...weeks.keys()].sort()[0];
    const history = [];
    if (firstWeek) {
      for (let t = new Date(`${firstWeek}T00:00:00Z`).getTime(); t <= lastCompleteMonday.getTime(); t += WEEK) {
        const key = iso(new Date(t));
        history.push({ week: key, qty: round2(weeks.get(key) || 0) });
      }
    }
    const result = forecastSeries(history.map((h) => h.qty));
    const product = products.get(sku);
    const doc = {
      organizationId: orgId,
      sku,
      productName: product?.name || sku,
      category: product?.category || null,
      unit: product?.unit || null,
      currentStock: product?.stock ?? null,
      isSimulated: false,
      status: result.status,
      reason: result.reason || null,
      history: history.slice(-104),
      historyWeeks: history.length,
      dataThrough: new Date(`${lastDay}T00:00:00Z`),
      generatedAt: now,
    };
    if (result.status === "ready") {
      ready++;
      const startNext = lastCompleteMonday.getTime() + WEEK;
      const forecast = result.forecast.map((f, i) => ({ week: iso(new Date(startNext + i * WEEK)), ...f }));
      const monthly = new Map();
      for (const f of forecast) {
        for (let d = 0; d < 7; d++) {
          const day = new Date(new Date(`${f.week}T00:00:00Z`).getTime() + d * DAY);
          const key = iso(day).slice(0, 7);
          monthly.set(key, (monthly.get(key) || 0) + f.qty / 7);
        }
      }
      const avgDaily = result.forecast.slice(0, 4).reduce((s, f) => s + f.qty, 0) / 28;
      Object.assign(doc, {
        method: result.method,
        accuracy: result.accuracy,
        candidates: result.candidates,
        forecast,
        monthlyForecast: [...monthly].map(([month, qty]) => ({ month, qty: round2(qty) })),
        avgDailyDemand: round2(avgDaily),
        dailyDemandStd: round2(result.weeklySd / Math.sqrt(7)),
        seasonal: result.seasonal,
        predictedDepletionDays: product && avgDaily > 0 ? Math.floor(Math.max(0, product.stock) / avgDaily) : null,
      });
    } else {
      insufficient++;
      Object.assign(doc, { method: null, forecast: [], monthlyForecast: [], avgDailyDemand: null, dailyDemandStd: null, predictedDepletionDays: null });
    }
    ops.push({ updateOne: { filter: { organizationId: orgId, sku }, update: { $set: doc }, upsert: true } });
  }
  if (ops.length) await DemandForecast.bulkWrite(ops, { ordered: false });
  return {
    done: skus.length < batchSize,
    processed: skus.length,
    ready,
    insufficient,
    nextCursor: skus.at(-1),
    dataThrough: lastDay,
  };
}
