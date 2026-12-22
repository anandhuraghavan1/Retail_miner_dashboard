// Customer segmentation (RFM + K-Means) and customer lifetime value (BG/NBD + Gamma-Gamma), built into
// the API. Input is one row per customer, prepared from the business's own invoices with purchases
// counted per day (several invoices on one day are one purchase occasion):
//
//   id            internal customer id (names, phones and emails are never used here)
//   recencyDays   days from the last purchase to the analysis date
//   orders        purchase days
//   revenue       total spent
//   frequency     repeat purchase days (orders - 1)              BG/NBD
//   recency       days from first to last purchase                BG/NBD
//   T             days from first purchase to the analysis date   BG/NBD
//   monetary      mean spend per repeat purchase day (0 if none)  Gamma-Gamma
//
// Segmentation: log-scaled, standardised recency / frequency / spend; K-Means for k = 2..8 and the k
// with the best silhouette score is kept. Clusters are named by comparing their median customer with
// the median of all customers. Classic RFM quintile scores (1-5) are returned too.
//
// CLV: BG/NBD (Fader, Hardie & Lee 2005) for purchase frequency and drop-out, Gamma-Gamma (Fader &
// Hardie 2013) for spend per purchase, both fitted by maximum likelihood. Expected value over the next
// 3, 6 and 12 months = expected purchases x expected spend per purchase. With a calibration set,
// BG/NBD is re-fitted on data up to a cut-off and checked against the purchases that happened after.
import { hyp2f1, lbeta, lgamma, logAddExp, mean, median, nelderMead, pearson, round, seededRandom, sum } from "./math.js";

export const MIN_SEGMENT_CUSTOMERS = 20;
export const MIN_CLV_CUSTOMERS = 50;
export const MIN_REPEAT_CUSTOMERS = 20;
export const HORIZON_DAYS = { "3m": 91, "6m": 182, "12m": 365 };
const K_RANGE = [2, 3, 4, 5, 6, 7, 8];
const SILHOUETTE_SAMPLE = 2000;

export const CUSTOMER_MODEL_INFO = {
  kmeans: { label: "K-Means + RFM", library: "built-in", description: "Customer segmentation on recency, frequency and spend; number of groups chosen by silhouette score." },
  bgnbd: { label: "BG/NBD", library: "built-in (maximum likelihood)", description: "Expected purchases and the probability a customer is still active." },
  gamma_gamma: { label: "Gamma-Gamma", library: "built-in (maximum likelihood)", description: "Expected spend per purchase, for customer lifetime value." },
};

// ---------------------------------------------------------------- segmentation

/** 1-5 quintile scores from ranks (ties broken by order), as pandas qcut on rank(method="first"). */
function quintiles(values, higherIsBetter) {
  const n = values.length;
  const order = values.map((v, i) => i).sort((a, b) => (higherIsBetter ? values[a] - values[b] : values[b] - values[a]) || a - b);
  const scores = Array(n);
  order.forEach((idx, pos) => {
    const rank = pos + 1;
    let s = 1;
    while (s < 5 && rank > 1 + ((n - 1) * s) / 5) s += 1;
    scores[idx] = s;
  });
  return scores;
}

export function rfmSegment(r, f, m) {
  if (r >= 4 && f >= 4 && m >= 4) return "Champions";
  if (r >= 3 && f >= 4) return "Loyal";
  if (r >= 4 && f <= 2) return "New / Promising";
  if (r >= 3 && f >= 2) return "Potential Loyalist";
  if (r <= 2 && f >= 4) return "At Risk";
  if (r <= 2 && f >= 2) return "Needs Attention";
  if (r <= 1) return "Lost";
  return "Hibernating";
}

function nameCluster(c, overall) {
  const recent = c.recencyDays <= overall.recencyDays;
  const frequent = c.orders > overall.orders;
  const valuable = c.revenue > overall.revenue;
  if (recent && frequent && valuable) return ["Best customers", "Recent, frequent and high spending. Reward and retain them."];
  if (recent && (frequent || valuable)) return ["Loyal regulars", "Buy often and recently. Encourage larger baskets."];
  if (recent) return ["New or occasional", "Bought recently but rarely so far. Encourage a second and third visit."];
  if (frequent || valuable) return ["At risk", "Used to buy often or spend well but have not been back for a while. Win them back."];
  return ["Lapsed", "Infrequent, low spend and not seen recently."];
}

const dist2 = (a, b) => {
  let s = 0;
  for (let j = 0; j < a.length; j++) s += (a[j] - b[j]) ** 2;
  return s;
};

/** K-Means with k-means++ starts; best of nInit runs by inertia. */
export function kmeans(X, k, { nInit = 10, maxIter = 300, seed = 42 } = {}) {
  const rand = seededRandom(seed + k);
  let best = null;
  for (let run = 0; run < nInit; run++) {
    const centers = [X[Math.floor(rand() * X.length)].slice()];
    const d = X.map((x) => dist2(x, centers[0]));
    while (centers.length < k) {
      const total = sum(d);
      let r = rand() * total;
      let pick = 0;
      for (; pick < X.length - 1 && r > d[pick]; pick++) r -= d[pick];
      centers.push(X[pick].slice());
      for (let i = 0; i < X.length; i++) d[i] = Math.min(d[i], dist2(X[i], centers[centers.length - 1]));
    }
    const labels = Array(X.length).fill(0);
    let inertia = Infinity;
    for (let iter = 0; iter < maxIter; iter++) {
      let moved = 0;
      inertia = 0;
      for (let i = 0; i < X.length; i++) {
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const dd = dist2(X[i], centers[c]);
          if (dd < bestD) [bestD, bestC] = [dd, c];
        }
        if (labels[i] !== bestC) moved += 1;
        labels[i] = bestC;
        inertia += bestD;
      }
      const sums = Array.from({ length: k }, () => Array(X[0].length).fill(0));
      const counts = Array(k).fill(0);
      X.forEach((x, i) => {
        counts[labels[i]] += 1;
        x.forEach((v, j) => (sums[labels[i]][j] += v));
      });
      let shift = 0;
      for (let c = 0; c < k; c++) {
        if (!counts[c]) continue; // empty cluster keeps its centre
        const next = sums[c].map((v) => v / counts[c]);
        shift += dist2(next, centers[c]);
        centers[c] = next;
      }
      if (iter > 0 && (moved === 0 || shift < 1e-8)) break;
    }
    if (!best || inertia < best.inertia) best = { labels: labels.slice(), centers, inertia };
  }
  return best;
}

export function silhouette(X, labels, { sample = SILHOUETTE_SAMPLE, seed = 42 } = {}) {
  let idx = X.map((_, i) => i);
  if (idx.length > sample) {
    const rand = seededRandom(seed);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    idx = idx.slice(0, sample);
  }
  const ks = [...new Set(idx.map((i) => labels[i]))];
  if (ks.length < 2) return NaN;
  let total = 0;
  for (const i of idx) {
    const byCluster = new Map();
    for (const j of idx) {
      if (i === j) continue;
      const e = byCluster.get(labels[j]) || [0, 0];
      e[0] += Math.sqrt(dist2(X[i], X[j]));
      e[1] += 1;
      byCluster.set(labels[j], e);
    }
    const own = byCluster.get(labels[i]);
    if (!own || !own[1]) continue; // singleton: silhouette 0
    const a = own[0] / own[1];
    let b = Infinity;
    for (const [c, [s, n]] of byCluster) if (c !== labels[i] && n) b = Math.min(b, s / n);
    total += (b - a) / Math.max(a, b);
  }
  return total / idx.length;
}

export function segment(rows, { seed = 42 } = {}) {
  const n = rows.length;
  if (n < MIN_SEGMENT_CUSTOMERS) return { status: "insufficient", reason: `Needs at least ${MIN_SEGMENT_CUSTOMERS} customers with purchases (found ${n}).` };

  const raw = rows.map((r) => [Math.log1p(r.recencyDays), Math.log1p(r.orders), Math.log1p(Math.max(0, r.revenue))]);
  const mu = [0, 1, 2].map((j) => mean(raw.map((x) => x[j])));
  const sd = [0, 1, 2].map((j) => Math.sqrt(mean(raw.map((x) => (x[j] - mu[j]) ** 2))));
  if (sd.every((s) => s < 1e-12)) return { status: "insufficient", reason: "All customers behave identically, so there is nothing to segment." };
  const X = raw.map((x) => x.map((v, j) => (sd[j] > 1e-12 ? (v - mu[j]) / sd[j] : 0)));

  const scores = {};
  const fits = {};
  for (const k of K_RANGE) {
    if (k >= n || n / k < 5) break;
    const km = kmeans(X, k, { seed });
    if (new Set(km.labels).size < 2) continue;
    const s = silhouette(X, km.labels, { seed });
    if (!Number.isFinite(s)) continue;
    scores[k] = s;
    fits[k] = km;
  }
  const ks = Object.keys(scores).map(Number);
  if (!ks.length) return { status: "insufficient", reason: "Customers could not be split into distinct groups." };
  const bestK = ks.reduce((a, b) => (scores[b] > scores[a] ? b : a));
  const labels = fits[bestK].labels;

  const overall = { recencyDays: median(rows.map((r) => r.recencyDays)), orders: median(rows.map((r) => r.orders)), revenue: median(rows.map((r) => r.revenue)) };
  const totalRevenue = Math.max(sum(rows.map((r) => r.revenue)), 1e-9);
  const clusters = [];
  for (let c = 0; c < bestK; c++) {
    const members = rows.filter((_, i) => labels[i] === c);
    if (!members.length) continue;
    clusters.push({
      cluster: c,
      customers: members.length,
      medians: { recencyDays: median(members.map((r) => r.recencyDays)), orders: median(members.map((r) => r.orders)), revenue: median(members.map((r) => r.revenue)) },
      means: {
        recencyDays: round(mean(members.map((r) => r.recencyDays)), 1),
        orders: round(mean(members.map((r) => r.orders)), 2),
        revenue: round(mean(members.map((r) => r.revenue)), 2),
      },
      revenueShare: round((sum(members.map((r) => r.revenue)) / totalRevenue) * 100, 1),
    });
  }
  for (const c of clusters) [c.name, c.advice] = nameCluster(c.medians, overall);
  const byName = new Map();
  for (const c of clusters) byName.set(c.name, [...(byName.get(c.name) || []), c]);
  for (const [name, group] of byName) {
    if (group.length < 2) continue;
    group.sort((a, b) => b.medians.revenue - a.medians.revenue);
    group.forEach((c, i) => (c.name = `${name} (${i === 0 ? "higher" : i === group.length - 1 ? "lower" : "mid"} spend)`));
  }

  const r = quintiles(rows.map((x) => x.recencyDays), false);
  const f = quintiles(rows.map((x) => x.orders), true);
  const m = quintiles(rows.map((x) => x.revenue), true);
  const names = new Map(clusters.map((c) => [c.cluster, c.name]));
  const customers = rows.map((row, i) => ({ id: row.id, cluster: labels[i], clusterName: names.get(labels[i]), r: r[i], f: f[i], m: m[i], rfmSegment: rfmSegment(r[i], f[i], m[i]) }));
  clusters.sort((a, b) => b.medians.revenue - a.medians.revenue);
  return {
    status: "ready",
    k: bestK,
    silhouette: round(scores[bestK], 3),
    silhouetteByK: Object.fromEntries(ks.map((k) => [String(k), round(scores[k], 3)])),
    features: ["recency (days, log)", "purchase days (log)", "total spent (log)"],
    overallMedians: overall,
    clusters,
    customers,
  };
}

// ---------------------------------------------------------------- BG/NBD

/** Fits BG/NBD by maximum likelihood. Times are rescaled so the longest T is 10, for stability. */
export function fitBgNbd(data) {
  const scale = 10 / Math.max(...data.map((d) => d.T), 1e-9);
  const xs = data.map((d) => ({ x: d.frequency, tx: d.recency * scale, T: d.T * scale }));
  const negLL = (p) => {
    const [r, alpha, a, b] = p.map(Math.exp);
    if (![r, alpha, a, b].every((v) => Number.isFinite(v) && v > 0 && v < 1e6)) return Infinity;
    const base = lgamma(r) - r * Math.log(alpha) + lbeta(a, b);
    let ll = 0;
    for (const { x, tx, T } of xs) {
      const a1 = lgamma(r + x) + lbeta(a, b + x) - base;
      const a3 = -(r + x) * Math.log(alpha + T);
      const a4 = x > 0 ? Math.log(a) - Math.log(b + x - 1) - (r + x) * Math.log(alpha + tx) : -Infinity;
      ll += a1 + logAddExp(a3, a4);
    }
    return -ll;
  };
  let best = null;
  for (const start of [[0, 0, 0, 0], [Math.log(0.5), Math.log(2), Math.log(0.5), Math.log(2)], [Math.log(2), Math.log(5), Math.log(1.5), Math.log(5)]]) {
    let res = nelderMead(negLL, start, { maxIter: 3000, tol: 1e-10 });
    res = nelderMead(negLL, res.x, { maxIter: 3000, tol: 1e-12 }); // restart to escape a collapsed simplex
    if (!best || res.fx < best.fx) best = res;
  }
  const [r, alpha, a, b] = best.x.map(Math.exp);
  return { r, alpha, a, b, scale, logLik: -best.fx };
}

export function bgPAlive({ r, alpha, a, b, scale }, { frequency: x, recency, T }) {
  if (x === 0) return 1;
  const tx = recency * scale;
  const t = T * scale;
  const logRatio = Math.log(a) - Math.log(b + x - 1) + (r + x) * (Math.log(alpha + t) - Math.log(alpha + tx));
  return 1 / (1 + Math.exp(logRatio));
}

/** Expected purchases in the next `days` days for one customer. */
export function bgExpectedPurchases(params, c, days) {
  const { r, alpha, a, b, scale } = params;
  const x = c.frequency;
  const tx = c.recency * scale;
  const T = c.T * scale;
  const t = days * scale;
  // The closed form holds for any a except exactly 1 (for a < 1 both factors below are negative).
  const aa = Math.abs(a - 1) < 1e-6 ? 1 + 1e-6 : a;
  const hyp = hyp2f1(r + x, b + x, aa + b + x - 1, t / (alpha + T + t));
  const num = ((aa + b + x - 1) / (aa - 1)) * (1 - ((alpha + T) / (alpha + T + t)) ** (r + x) * hyp);
  const den = x > 0 ? 1 + (a / (b + x - 1)) * ((alpha + T) / (alpha + tx)) ** (r + x) : 1;
  const v = num / den;
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// ---------------------------------------------------------------- Gamma-Gamma

/** Fits Gamma-Gamma on repeat customers (x >= 1, m > 0). Spend is rescaled to a mean of 1 for stability. */
export function fitGammaGamma(rows) {
  const scale = 1 / mean(rows.map((r) => r.monetary));
  const data = rows.map((r) => ({ x: r.frequency, m: r.monetary * scale }));
  const negLL = (p) => {
    const [pp, q, v] = p.map(Math.exp);
    if (![pp, q, v].every((z) => Number.isFinite(z) && z > 0 && z < 1e6)) return Infinity;
    let ll = 0;
    for (const { x, m } of data) {
      ll += lgamma(pp * x + q) - lgamma(pp * x) - lgamma(q) + q * Math.log(v) + (pp * x - 1) * Math.log(m) + pp * x * Math.log(x) - (pp * x + q) * Math.log(x * m + v);
    }
    return -ll;
  };
  let best = null;
  for (const start of [[0, 0, 0], [Math.log(5), Math.log(3), Math.log(2)], [Math.log(1), Math.log(10), Math.log(10)]]) {
    let res = nelderMead(negLL, start, { maxIter: 3000, tol: 1e-10 });
    res = nelderMead(negLL, res.x, { maxIter: 3000, tol: 1e-12 });
    if (!best || res.fx < best.fx) best = res;
  }
  const [p, q, v] = best.x.map(Math.exp);
  return { p, q, v, scale, logLik: -best.fx };
}

export function ggExpectedSpend({ p, q, v, scale }, { frequency: x, monetary }) {
  const m = monetary * scale;
  const qq = Math.max(q, 1 + 1e-6);
  const value = x > 0 && m > 0 ? (p * (v + x * m)) / (p * x + qq - 1) : (p * v) / (qq - 1);
  return value / scale;
}

// ---------------------------------------------------------------- CLV

export function clv(rows, calibration = null, holdoutDays = null) {
  const n = rows.length;
  const repeat = rows.filter((r) => r.frequency > 0);
  if (n < MIN_CLV_CUSTOMERS) return { status: "insufficient", reason: `Needs at least ${MIN_CLV_CUSTOMERS} customers with purchases (found ${n}).` };
  if (repeat.length < MIN_REPEAT_CUSTOMERS) {
    return { status: "insufficient", reason: `Needs at least ${MIN_REPEAT_CUSTOMERS} customers who came back on another day (found ${repeat.length}).` };
  }

  const bg = fitBgNbd(rows);
  const ggRows = repeat.filter((r) => r.monetary > 0);
  const gg = fitGammaGamma(ggRows);
  const corr = ggRows.length > 2 ? pearson(ggRows.map((r) => r.frequency), ggRows.map((r) => r.monetary)) : null;

  let validation = null;
  if (calibration && holdoutDays && calibration.length >= MIN_CLV_CUSTOMERS && calibration.filter((c) => c.frequency > 0).length >= MIN_REPEAT_CUSTOMERS) {
    try {
      const calModel = fitBgNbd(calibration);
      const predicted = calibration.map((c) => bgExpectedPurchases(calModel, c, holdoutDays));
      const actual = calibration.map((c) => Number(c.holdoutPurchases) || 0);
      const totalPred = sum(predicted);
      const totalAct = sum(actual);
      validation = {
        holdoutDays,
        customers: calibration.length,
        predictedPurchases: round(totalPred, 1),
        actualPurchases: round(totalAct, 1),
        totalErrorPct: totalAct > 0 ? round((Math.abs(totalPred - totalAct) / totalAct) * 100, 1) : null,
        customerMae: round(mean(predicted.map((p, i) => Math.abs(p - actual[i]))), 3),
      };
    } catch (err) {
      validation = { holdoutDays, error: String(err.message || err).slice(0, 200) };
    }
  }

  const customers = rows.map((c) => {
    const spend = ggExpectedSpend(gg, c);
    const out = { id: c.id, pAlive: round(bgPAlive(bg, c), 4), expectedSpend: round(spend, 2) };
    for (const [h, days] of Object.entries(HORIZON_DAYS)) {
      const purchases = bgExpectedPurchases(bg, c, days);
      out[`purchases${h}`] = round(purchases, 3);
      out[`value${h}`] = round(purchases * spend, 2);
    }
    return out;
  });
  return {
    status: "ready",
    models: { transactions: "BG/NBD", spend: "Gamma-Gamma", fit: "maximum likelihood" },
    parameters: {
      bgnbd: { r: round(bg.r, 4), alpha: round(bg.alpha / bg.scale, 4), a: round(bg.a, 4), b: round(bg.b, 4) },
      gammaGamma: { p: round(gg.p, 4), q: round(gg.q, 4), v: round(gg.v / gg.scale, 4) },
    },
    repeatCustomers: repeat.length,
    frequencySpendCorrelation: corr === null || !Number.isFinite(corr) ? null : round(corr, 3),
    totals: Object.fromEntries(Object.keys(HORIZON_DAYS).map((h) => [h, round(sum(customers.map((c) => c[`value${h}`])), 2)])),
    avgPAlive: round(mean(customers.map((c) => c.pAlive)), 4),
    validation,
    customers,
  };
}

// ---------------------------------------------------------------- job entry

/** payload: { asOf, customers: [...], calibration?: { holdoutDays, customers: [...] } } */
export function analyseCustomers(payload) {
  const rows = (payload.customers || []).map((c) => ({
    id: String(c.id),
    recencyDays: Number(c.recencyDays) || 0,
    orders: Number(c.orders) || 0,
    revenue: Number(c.revenue) || 0,
    frequency: Number(c.frequency) || 0,
    recency: Number(c.recency) || 0,
    T: Number(c.T) || 0,
    monetary: Number(c.monetary) || 0,
  }));
  const out = { key: "customers", status: "ready", asOf: payload.asOf, customers: rows.length };
  out.segmentation = segment(rows);
  try {
    out.clv = clv(rows, payload.calibration?.customers || null, payload.calibration?.holdoutDays || null);
  } catch (err) {
    out.clv = { status: "failed", reason: `The CLV models could not be fitted: ${String(err.message || err).slice(0, 200)}` };
  }
  if (out.segmentation.status !== "ready" && out.clv.status !== "ready") out.status = "insufficient";

  const merged = new Map(rows.map((r) => [r.id, { id: r.id, recencyDays: r.recencyDays, orders: r.orders, revenue: round(r.revenue, 2) }]));
  for (const section of ["segmentation", "clv"]) {
    for (const c of out[section].customers || []) {
      const { id, ...rest } = c;
      Object.assign(merged.get(id), rest);
    }
    delete out[section].customers;
  }
  out.customerResults = [...merged.values()];
  return out;
}
