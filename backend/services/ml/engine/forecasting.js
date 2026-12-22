// Daily demand forecasting, built into the API (no separate ML server).
//
// For each series (a product, a category or the whole store):
//   1. Check there is enough history; otherwise return status "insufficient" with the reason.
//   2. Rolling-origin backtests: train on the past up to a cut-off, forecast the next days and compare
//      with what actually sold. Folds move forward in time; data is never shuffled.
//   3. Report MAE, RMSE, WAPE and (where meaningful) MAPE per model, plus a seasonal-naive baseline.
//   4. Refit every model on all history and forecast up to 90 days with an 80% prediction interval.
//   5. "auto" picks the model with the lowest backtest WAPE.
//
// Models:
//   arima         Seasonal ARIMA with automatic order selection (Hyndman-Khandakar style stepwise search
//                 on AICc; differencing chosen by a KPSS test and the strength of the weekly season).
//   holt_winters  Additive Holt-Winters (ETS A,Ad,A) with a damped trend and weekly season, parameters
//                 fitted by least squares.
import { mean, nelderMead, round, sum, variance } from "./math.js";

export const MAX_HORIZON = 90;
export const MIN_DAYS = 56;
export const MIN_SALE_DAYS = 14;
export const INTERVAL = 80;
const Z80 = 1.2815515655446004;
const HISTORY_TAIL = 180;
const SEASON = 7;
export const MODELS = ["arima", "holt_winters"];

export const MODEL_INFO = {
  arima: {
    label: "ARIMA",
    library: "built-in (seasonal ARIMA, stepwise AICc)",
    description: "Statistical model that picks its ARIMA order automatically, with a weekly season.",
  },
  holt_winters: {
    label: "Holt-Winters",
    library: "built-in (ETS A,Ad,A)",
    description: "Exponential smoothing of level, damped trend and weekly pattern; reacts quickly to recent changes.",
  },
  auto: {
    label: "Automatic best model",
    library: "-",
    description: "Uses whichever model had the lowest WAPE in rolling backtests for that series.",
  },
};

// ---------------------------------------------------------------- metrics

export function summarize(actual, predicted) {
  const n = actual.length;
  if (!n) return { mae: null, rmse: null, wape: null, mape: null };
  let abs = 0;
  let sq = 0;
  let total = 0;
  let nonzero = 0;
  let pct = 0;
  for (let i = 0; i < n; i++) {
    const err = actual[i] - predicted[i];
    abs += Math.abs(err);
    sq += err * err;
    total += Math.abs(actual[i]);
    if (actual[i] !== 0) {
      nonzero += 1;
      pct += Math.abs(err / actual[i]);
    }
  }
  return {
    mae: round(abs / n),
    rmse: round(Math.sqrt(sq / n)),
    // Total absolute error / total demand: robust to zero-sale days, so it picks the best model.
    wape: total > 0 ? round((abs / total) * 100) : null,
    // Only meaningful when nearly every day had sales.
    mape: nonzero / n >= 0.8 ? round((pct / nonzero) * 100) : null,
  };
}

// ---------------------------------------------------------------- ARIMA

function polyMul(a, b) {
  const out = Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  return out;
}

/** Unconstrained values -> coefficients of a stationary AR polynomial (via partial autocorrelations). */
function toStationary(u) {
  let phi = [];
  for (let k = 0; k < u.length; k++) {
    const r = Math.tanh(u[k]);
    const next = phi.map((p, j) => p - r * phi[k - 1 - j]);
    next.push(r);
    phi = next;
  }
  return phi;
}

function difference(y, lag) {
  const out = [];
  for (let i = lag; i < y.length; i++) out.push(y[i] - y[i - lag]);
  return out;
}

/** KPSS level-stationarity statistic; above 0.463 the series needs differencing (5% level). */
function kpss(x) {
  const n = x.length;
  const m = mean(x);
  const e = x.map((v) => v - m);
  let s = 0;
  let num = 0;
  for (const v of e) {
    s += v;
    num += s * s;
  }
  const lags = Math.trunc(4 * (n / 100) ** 0.25);
  let lrv = sum(e.map((v) => v * v)) / n;
  for (let j = 1; j <= lags; j++) {
    let c = 0;
    for (let t = j; t < n; t++) c += e[t] * e[t - j];
    lrv += (2 * (1 - j / (lags + 1)) * c) / n;
  }
  return lrv > 0 ? num / (n * n) / lrv : 0;
}

/** Strength of the weekly pattern (0-1) from a classical decomposition. */
export function seasonalStrength(y, m = SEASON) {
  const n = y.length;
  if (n < 2 * m + 1) return 0;
  const half = Math.floor(m / 2);
  const detr = [];
  for (let t = half; t < n - half; t++) {
    let s = 0;
    for (let k = -half; k <= half; k++) s += y[t + k];
    detr.push({ t, v: y[t] - s / m });
  }
  const idx = Array(m).fill(0);
  const cnt = Array(m).fill(0);
  for (const d of detr) {
    idx[d.t % m] += d.v;
    cnt[d.t % m] += 1;
  }
  const seas = idx.map((v, i) => (cnt[i] ? v / cnt[i] : 0));
  const sm = mean(seas);
  const rem = detr.map((d) => d.v - (seas[d.t % m] - sm));
  const total = detr.map((d) => d.v);
  const vt = variance(total);
  return vt > 0 ? Math.max(0, 1 - variance(rem) / vt) : 0;
}

/** Fits one SARIMA(p,0,q)(P,0,Q)7 on the differenced series w by conditional sum of squares. */
function fitArma(w, { p, q, P, Q, withMean, season }) {
  const nPar = p + q + P + Q + (withMean ? 1 : 0);
  const mu0 = withMean ? mean(w) : 0;
  const build = (x) => {
    let i = 0;
    const phi = toStationary(x.slice(i, (i += p)));
    const theta = toStationary(x.slice(i, (i += q))).map((v) => -v);
    const PHI = toStationary(x.slice(i, (i += P)));
    const THETA = toStationary(x.slice(i, (i += Q))).map((v) => -v);
    const mu = withMean ? x[i] : 0;
    const arPoly = polyMul([1, ...phi.map((v) => -v)], P ? [1, ...Array(season - 1).fill(0), -PHI[0]] : [1]);
    const maPoly = polyMul([1, ...theta], Q ? [1, ...Array(season - 1).fill(0), THETA[0]] : [1]);
    return { ar: arPoly.slice(1).map((v) => -v), ma: maPoly.slice(1), mu };
  };
  const residuals = (model) => {
    const { ar, ma, mu } = model;
    const start = ar.length;
    const e = Array(w.length).fill(0);
    let sse = 0;
    for (let t = start; t < w.length; t++) {
      let pred = mu;
      for (let k = 0; k < ar.length; k++) pred += ar[k] * (w[t - k - 1] - mu);
      for (let k = 0; k < ma.length; k++) if (t - k - 1 >= start) pred += ma[k] * e[t - k - 1];
      e[t] = w[t] - pred;
      sse += e[t] * e[t];
    }
    return { e, sse, nEff: w.length - start };
  };
  let x = Array(nPar).fill(0);
  if (withMean) x[nPar - 1] = mu0;
  if (nPar > 0) {
    const res = nelderMead((v) => residuals(build(v)).sse, x, { maxIter: 250 * nPar, tol: 1e-7, step: 0.5 });
    x = res.x;
  }
  const model = build(x);
  const { e, sse, nEff } = residuals(model);
  const sigma2 = sse / Math.max(1, nEff);
  const k = nPar + 1;
  const ll = -0.5 * nEff * (Math.log(2 * Math.PI * Math.max(sigma2, 1e-12)) + 1);
  const aicc = nEff - k - 1 > 0 ? -2 * ll + 2 * k + (2 * k * (k + 1)) / (nEff - k - 1) : Infinity;
  return { ...model, e, sigma2, aicc, order: { p, q, P, Q } };
}

function autoArima(y) {
  const season = y.length >= 4 * SEASON ? SEASON : 1;
  const D = season > 1 && seasonalStrength(y, season) > 0.64 ? 1 : 0;
  let w = D ? difference(y, season) : y.slice();
  let d = 0;
  if (variance(w) > 0 && kpss(w) > 0.463) {
    d = 1;
    w = difference(w, 1);
  }
  const withMean = d + D === 0;
  const seasonal = season > 1;
  const cache = new Map();
  const fit = (o) => {
    const key = `${o.p},${o.q},${o.P},${o.Q}`;
    if (!cache.has(key)) cache.set(key, fitArma(w, { ...o, withMean, season }));
    return cache.get(key);
  };
  const valid = (o) => o.p >= 0 && o.q >= 0 && o.p <= 3 && o.q <= 3 && o.P >= 0 && o.Q >= 0 && o.P <= (seasonal ? 1 : 0) && o.Q <= (seasonal ? 1 : 0);
  const starts = [
    { p: 2, q: 2, P: seasonal ? 1 : 0, Q: seasonal ? 1 : 0 },
    { p: 0, q: 0, P: 0, Q: 0 },
    { p: 1, q: 0, P: seasonal ? 1 : 0, Q: 0 },
    { p: 0, q: 1, P: 0, Q: seasonal ? 1 : 0 },
  ];
  let best = starts.map(fit).reduce((a, b) => (b.aicc < a.aicc ? b : a));
  for (let round = 0; round < 12 && cache.size < 40; round++) {
    const o = best.order;
    const moves = [
      [1, 0, 0, 0], [-1, 0, 0, 0], [0, 1, 0, 0], [0, -1, 0, 0], [1, 1, 0, 0], [-1, -1, 0, 0],
      [0, 0, 1, 0], [0, 0, -1, 0], [0, 0, 0, 1], [0, 0, 0, -1], [0, 0, 1, 1], [0, 0, -1, -1],
    ];
    let improved = false;
    for (const [dp, dq, dP, dQ] of moves) {
      const c = { p: o.p + dp, q: o.q + dq, P: o.P + dP, Q: o.Q + dQ };
      if (!valid(c)) continue;
      const m = fit(c);
      if (m.aicc < best.aicc - 1e-9) {
        best = m;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return { ...best, d, D, season };
}

/** Full AR polynomial including differencing, as coefficients of y_{t-1}, y_{t-2}, ... */
function integratedAr(ar, d, D, season) {
  let poly = [1, ...ar.map((v) => -v)];
  if (d) poly = polyMul(poly, [1, -1]);
  if (D) poly = polyMul(poly, [1, ...Array(season - 1).fill(0), -1]);
  return poly.slice(1).map((v) => -v);
}

export function arimaForecast(y, h) {
  const fit = autoArima(y);
  const phi = integratedAr(fit.ar, fit.d, fit.D, fit.season);
  const offset = y.length - fit.e.length; // residuals are aligned to the end of y
  const eAt = (t) => (t >= offset && t < y.length ? fit.e[t - offset] : 0);
  const ext = y.slice();
  const mean_ = [];
  for (let i = 0; i < h; i++) {
    const t = y.length + i;
    let v = fit.mu;
    for (let k = 0; k < phi.length; k++) v += phi[k] * ((ext[t - k - 1] ?? 0) - fit.mu);
    for (let k = 0; k < fit.ma.length; k++) v += fit.ma[k] * eAt(t - k - 1);
    ext.push(v);
    mean_.push(v);
  }
  // Prediction intervals from the psi (MA-infinity) weights of the full model.
  const psi = [1];
  for (let j = 1; j < h; j++) {
    let v = fit.ma[j - 1] ?? 0;
    for (let k = 1; k <= Math.min(j, phi.length); k++) v += phi[k - 1] * psi[j - k];
    psi.push(v);
  }
  let acc = 0;
  const lower = [];
  const upper = [];
  for (let i = 0; i < h; i++) {
    acc += psi[i] * psi[i];
    const half = Z80 * Math.sqrt(fit.sigma2 * acc);
    lower.push(mean_[i] - half);
    upper.push(mean_[i] + half);
  }
  return clip({ mean: mean_, lower, upper, order: { ...fit.order, d: fit.d, D: fit.D } });
}

// ---------------------------------------------------------------- Holt-Winters

const logistic = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => Math.log(p / (1 - p));

function holtWintersRun(y, m, { alpha, beta, gamma, phi }, keepStates = false) {
  let level = mean(y.slice(0, m));
  let trend = y.length >= 2 * m ? (mean(y.slice(m, 2 * m)) - level) / m : 0;
  const seas = y.slice(0, m).map((v) => v - level);
  let sse = 0;
  for (let t = 0; t < y.length; t++) {
    const s = seas[t % m];
    const pred = level + phi * trend + s;
    const e = y[t] - pred;
    sse += e * e;
    const prevLevel = level;
    level = prevLevel + phi * trend + alpha * e;
    trend = phi * trend + beta * e;
    seas[t % m] = s + gamma * e;
  }
  return keepStates ? { sse, level, trend, seas } : { sse };
}

export function holtWintersForecast(y, h) {
  const m = y.length >= 2 * SEASON ? SEASON : 1;
  const params = (x) => {
    const alpha = 0.0001 + 0.9998 * logistic(x[0]);
    const beta = alpha * logistic(x[1]) * 0.999;
    const gamma = (1 - alpha) * logistic(x[2]) * 0.999;
    const phi = 0.8 + 0.18 * logistic(x[3]);
    return { alpha, beta, gamma, phi };
  };
  const res = nelderMead((x) => holtWintersRun(y, m, params(x)).sse, [logit(0.2), logit(0.1), logit(0.1), logit(0.8)], { maxIter: 1200, tol: 1e-9 });
  const p = params(res.x);
  const st = holtWintersRun(y, m, p, true);
  const sigma2 = st.sse / y.length;
  const mean_ = [];
  const lower = [];
  const upper = [];
  let damp = 0;
  let varAcc = 1;
  for (let i = 1; i <= h; i++) {
    damp += p.phi ** i;
    const v = st.level + damp * st.trend + st.seas[(y.length + i - 1) % m];
    if (i > 1) {
      const j = i - 1;
      const c = p.alpha + (p.beta * p.phi * (1 - p.phi ** j)) / (1 - p.phi) + (m > 1 && j % m === 0 ? p.gamma : 0);
      varAcc += c * c;
    }
    const half = Z80 * Math.sqrt(sigma2 * varAcc);
    mean_.push(v);
    lower.push(v - half);
    upper.push(v + half);
  }
  return clip({ mean: mean_, lower, upper, params: p });
}

function clip(out) {
  for (const k of ["mean", "lower", "upper"]) out[k] = out[k].map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0));
  return out;
}

export function seasonalNaive(y, h) {
  const season = y.length >= SEASON ? y.slice(-SEASON) : y;
  return Array.from({ length: h }, (_, i) => season[i % season.length]);
}

function predict(model, y, h) {
  if (model === "arima") return arimaForecast(y, h);
  if (model === "holt_winters") return holtWintersForecast(y, h);
  throw new Error(`Unknown model ${model}`);
}

// ---------------------------------------------------------------- seasonality

/** Weekday (and, with a year of history, month) effects in % above or below the average day. */
export function seasonality(y, start) {
  const recent = Math.min(y.length, 364);
  const from = y.length - recent;
  const dayOf = (i) => (new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000).getUTCDay() + 6) % 7; // Monday = 0
  const avg = mean(y.slice(from));
  const out = { weekly: null, yearly: null, holidays: [] };
  if (avg <= 0) return out;
  const byDow = Array.from({ length: 7 }, () => []);
  for (let i = from; i < y.length; i++) byDow[dayOf(i)].push(y[i]);
  const weekly = byDow.map((v) => round((v.length ? mean(v) / avg - 1 : 0) * 100, 1));
  out.weekly = { effectPct: weekly, strong: Math.max(...weekly) - Math.min(...weekly) >= 20, peakDay: weekly.indexOf(Math.max(...weekly)) };
  if (y.length >= 365) {
    const byMonth = Array.from({ length: 12 }, () => []);
    const overall = mean(y);
    for (let i = 0; i < y.length; i++) byMonth[new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000).getUTCMonth()].push(y[i]);
    const yearly = byMonth.map((v) => round((v.length && overall > 0 ? mean(v) / overall - 1 : 0) * 100, 1));
    out.yearly = { effectPct: yearly, strong: Math.max(...yearly) - Math.min(...yearly) >= 20, peakMonth: yearly.indexOf(Math.max(...yearly)) + 1 };
  }
  return out;
}

// ---------------------------------------------------------------- backtesting

function folds(n) {
  const foldH = Math.trunc(Math.min(28, Math.max(7, Math.floor(n / 8))));
  const count = Math.trunc(Math.min(3, Math.max(1, Math.floor((n - 42) / foldH))));
  return { foldH, count };
}

export function backtest(y, models = MODELS) {
  const n = y.length;
  const { foldH, count } = folds(n);
  const actualAll = [];
  const preds = Object.fromEntries([...models, "seasonal_naive"].map((m) => [m, []]));
  const errors = {};
  for (let k = count; k > 0; k--) {
    const cut = n - k * foldH;
    const train = y.slice(0, cut);
    const test = y.slice(cut, cut + foldH);
    actualAll.push(test);
    preds.seasonal_naive.push(seasonalNaive(train, test.length));
    for (const m of models) {
      if (errors[m]) continue;
      try {
        preds[m].push(predict(m, train, test.length).mean);
      } catch (err) {
        errors[m] = String(err.message || err).slice(0, 300);
      }
    }
  }
  const actual = actualAll.flat();
  const metrics = {};
  for (const [m, p] of Object.entries(preds)) {
    if (errors[m] || p.length !== actualAll.length) continue;
    metrics[m] = summarize(actual, p.flat());
  }
  return { foldDays: foldH, folds: count, metrics, errors };
}

function bestModel(metrics, models) {
  const scored = models.filter((m) => metrics[m]);
  if (!scored.length) return null;
  return scored.reduce((a, b) => {
    const wa = metrics[a].wape ?? Infinity;
    const wb = metrics[b].wape ?? Infinity;
    return wb < wa || (wb === wa && (metrics[b].mae ?? 0) < (metrics[a].mae ?? 0)) ? b : a;
  });
}

// ---------------------------------------------------------------- one series

function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

export function insufficientReason(values) {
  const n = values.length;
  const saleDays = values.filter((v) => v !== 0).length;
  if (n < MIN_DAYS) return `Only ${n} days of sales history; at least ${MIN_DAYS} days (8 weeks) are needed.`;
  if (saleDays < MIN_SALE_DAYS) return `Sales on only ${saleDays} days; at least ${MIN_SALE_DAYS} days with sales are needed.`;
  return null;
}

/** series: { key, level, name, start: "YYYY-MM-DD", values: number[] (one per day, zero-filled) } */
export function forecastSeries(series, { models = MODELS, horizon = MAX_HORIZON } = {}) {
  const y = (series.values || []).map((v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0));
  const n = y.length;
  const tail = Math.max(0, n - HISTORY_TAIL);
  const base = {
    key: series.key,
    level: series.level,
    name: series.name,
    historyDays: n,
    saleDays: y.filter((v) => v !== 0).length,
    dataThrough: n ? addDays(series.start, n - 1) : null,
    historyTail: { start: addDays(series.start, tail), values: y.slice(tail).map((v) => round(v, 3)) },
  };
  const reason = insufficientReason(y);
  if (reason) return { ...base, status: "insufficient", reason };

  const bt = backtest(y, models);
  let best = bestModel(bt.metrics, models);
  if (!best) return { ...base, status: "failed", reason: "No model could be fitted.", errors: bt.errors };

  const forecasts = {};
  for (const m of models) {
    if (!bt.metrics[m]) continue;
    try {
      const out = predict(m, y, horizon);
      forecasts[m] = { mean: out.mean.map((v) => round(v, 3)), lower: out.lower.map((v) => round(v, 3)), upper: out.upper.map((v) => round(v, 3)) };
    } catch (err) {
      bt.errors[m] = String(err.message || err).slice(0, 300);
    }
  }
  if (!forecasts[best]) best = Object.keys(forecasts)[0] || null;
  if (!best) return { ...base, status: "failed", reason: "No model could be fitted.", errors: bt.errors };

  const last30 = sum(y.slice(-30));
  const next30 = sum(forecasts[best].mean.slice(0, 30));
  return {
    ...base,
    status: "ready",
    bestModel: best,
    backtest: { foldDays: bt.foldDays, folds: bt.folds, metrics: bt.metrics },
    errors: bt.errors,
    forecastStart: addDays(series.start, n),
    forecasts,
    seasonality: seasonality(y, series.start),
    last30Actual: round(last30, 3),
    next30Forecast: round(next30, 3),
    growthPct: last30 > 0 ? round(((next30 - last30) / last30) * 100, 1) : null,
    interval: INTERVAL,
  };
}
