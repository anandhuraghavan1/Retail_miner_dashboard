// Numerical helpers for the built-in models: optimisation, special functions, statistics.
// Plain JavaScript, no dependencies, deterministic (seeded random numbers only).

/**
 * Nelder-Mead minimisation of f over R^n. Non-finite values of f are treated as +Infinity, so
 * objectives can reject invalid parameters by returning NaN or Infinity.
 */
export function nelderMead(f, x0, { maxIter = 400 * x0.length, tol = 1e-8, step = 0.5 } = {}) {
  const n = x0.length;
  const value = (x) => {
    const v = f(x);
    return Number.isFinite(v) ? v : Infinity;
  };
  let simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const x = x0.slice();
    x[i] = x[i] !== 0 ? x[i] * (1 + step) : step * 0.5;
    simplex.push(x);
  }
  let fx = simplex.map(value);
  for (let iter = 0; iter < maxIter; iter++) {
    const order = fx.map((v, i) => i).sort((a, b) => fx[a] - fx[b]);
    simplex = order.map((i) => simplex[i]);
    fx = order.map((i) => fx[i]);
    if (Math.abs(fx[n] - fx[0]) <= tol * (Math.abs(fx[0]) + tol) && Number.isFinite(fx[0])) break;

    const centroid = Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    const along = (t) => centroid.map((c, j) => c + t * (simplex[n][j] - c));

    const xr = along(-1);
    const fr = value(xr);
    if (fr < fx[0]) {
      const xe = along(-2);
      const fe = value(xe);
      if (fe < fr) [simplex[n], fx[n]] = [xe, fe];
      else [simplex[n], fx[n]] = [xr, fr];
    } else if (fr < fx[n - 1]) {
      [simplex[n], fx[n]] = [xr, fr];
    } else {
      const outside = fr < fx[n];
      const xc = along(outside ? -0.5 : 0.5);
      const fc = value(xc);
      if (fc < (outside ? fr : fx[n])) {
        [simplex[n], fx[n]] = [xc, fc];
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          fx[i] = value(simplex[i]);
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i <= n; i++) if (fx[i] < fx[best]) best = i;
  return { x: simplex[best], fx: fx[best] };
}

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Natural log of the gamma function for x > 0. */
export function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

export function lbeta(a, b) {
  return lgamma(a) + lgamma(b) - lgamma(a + b);
}

/** Gauss hypergeometric function 2F1(a, b; c; z) for 0 <= z < 1, by its power series. */
export function hyp2f1(a, b, c, z) {
  let term = 1;
  let sum = 1;
  for (let k = 0; k < 20000; k++) {
    term *= ((a + k) * (b + k)) / ((c + k) * (k + 1)) * z;
    sum += term;
    if (Math.abs(term) < 1e-12 * Math.abs(sum)) break;
  }
  return sum;
}

export function logAddExp(a, b) {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const m = Math.max(a, b);
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

/** Small seeded generator (mulberry32) so clustering gives the same answer on every run. */
export function seededRandom(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sum = (a) => a.reduce((s, v) => s + v, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : NaN);

export function median(a) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Population variance (divides by n), as numpy's default. */
export function variance(a) {
  const m = mean(a);
  return mean(a.map((v) => (v - m) ** 2));
}

export function pearson(x, y) {
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
}

export function round(v, d = 3) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** d;
  return Math.round(v * p) / p;
}
