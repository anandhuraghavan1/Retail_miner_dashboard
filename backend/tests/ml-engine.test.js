// The built-in ML models on synthetic data with known structure.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { analyseCustomers, bgExpectedPurchases, fitBgNbd, kmeans, rfmSegment } from "../services/ml/engine/customers.js";
import { arimaForecast, forecastSeries, holtWintersForecast, summarize } from "../services/ml/engine/forecasting.js";
import { hyp2f1, lgamma, nelderMead, seededRandom } from "../services/ml/engine/math.js";

const WEEK = [1.0, 0.9, 0.95, 1.0, 1.2, 1.6, 1.4];

function weeklySeries(n, base, { trend = 0, noise = 0.2, seed = 7 } = {}) {
  const rand = seededRandom(seed);
  return Array.from({ length: n }, (_, i) => Math.max(0, Math.round((base + trend * i) * WEEK[i % 7] + (rand() - 0.5) * base * noise * 2)));
}

describe("maths helpers", () => {
  test("special functions and the optimiser", () => {
    assert.ok(Math.abs(lgamma(5) - Math.log(24)) < 1e-10);
    assert.ok(Math.abs(lgamma(0.5) - Math.log(Math.sqrt(Math.PI))) < 1e-10);
    // 2F1(1, 1; 2; z) = -ln(1 - z) / z
    assert.ok(Math.abs(hyp2f1(1, 1, 2, 0.5) - -Math.log(0.5) / 0.5) < 1e-9);
    const r = nelderMead(([x, y]) => (x - 3) ** 2 + 10 * (y + 1) ** 2, [0, 0]);
    assert.ok(Math.abs(r.x[0] - 3) < 1e-3 && Math.abs(r.x[1] + 1) < 1e-3);
  });

  test("metrics: WAPE handles zero days, MAPE only when nearly every day sold", () => {
    const m = summarize([0, 10, 10, 0, 10], [1, 9, 11, 0, 10]);
    assert.equal(m.mae, 0.6);
    assert.equal(m.wape, 10);
    assert.equal(m.mape, null);
    assert.equal(summarize([10, 10, 10, 10, 10], [9, 11, 10, 10, 10]).mape, 4);
  });
});

describe("forecasting", () => {
  test("ARIMA and Holt-Winters follow level and weekly pattern", () => {
    const y = weeklySeries(364, 40);
    for (const fit of [arimaForecast, holtWintersForecast]) {
      const f = fit(y, 14);
      assert.equal(f.mean.length, 14);
      const week = f.mean.slice(0, 7).reduce((s, v) => s + v, 0);
      assert.ok(Math.abs(week - 40 * 8.05) / (40 * 8.05) < 0.1, `${fit.name} weekly total ${week}`);
      // Saturday (index 5 of the cycle) is the busiest day; 364 days = whole weeks, so day 0 is a cycle start.
      assert.equal(f.mean.slice(0, 7).indexOf(Math.max(...f.mean.slice(0, 7))), 5, fit.name);
      for (let i = 0; i < 14; i++) assert.ok(f.lower[i] <= f.mean[i] && f.mean[i] <= f.upper[i]);
      assert.ok(f.upper[13] - f.lower[13] >= f.upper[0] - f.lower[0] - 1e-9, "intervals widen with the horizon");
    }
  });

  test("a growing series is forecast to keep growing", () => {
    const y = weeklySeries(300, 20, { trend: 0.2, noise: 0.05 });
    const r = forecastSeries({ key: "G", level: "product", name: "Growing", start: "2025-01-06", values: y });
    assert.equal(r.status, "ready");
    assert.ok(r.growthPct > 5, `growth ${r.growthPct}`);
  });

  test("backtests beat the naive baseline on a smooth weekly series and report everything", () => {
    const y = weeklySeries(420, 50, { trend: 0.03, noise: 0.15 });
    const r = forecastSeries({ key: "P1", level: "product", name: "Rice", start: "2025-01-06", values: y });
    assert.equal(r.status, "ready");
    assert.deepEqual(Object.keys(r.forecasts).sort(), ["arima", "holt_winters"]);
    assert.equal(r.forecasts.arima.mean.length, 90);
    assert.equal(r.backtest.folds, 3);
    assert.equal(r.backtest.foldDays, 28);
    const m = r.backtest.metrics;
    assert.ok(m[r.bestModel].wape <= m.seasonal_naive.wape, "best model is at least as good as same-day-last-week");
    assert.ok(m[r.bestModel].wape <= Math.min(m.arima.wape, m.holt_winters.wape));
    assert.equal(r.forecastStart, "2026-03-02");
    assert.equal(r.historyTail.values.length, 180);
    assert.equal(r.seasonality.weekly.peakDay, 5, "Saturday (Monday = 0)");
    assert.equal(r.seasonality.weekly.strong, true);
    assert.ok(r.seasonality.yearly, "monthly effects with a year of history");
  });

  test("short or sparse history is reported, not forecast", () => {
    const short = forecastSeries({ key: "S", level: "product", name: "S", start: "2025-01-01", values: Array(40).fill(3) });
    assert.equal(short.status, "insufficient");
    assert.match(short.reason, /56 days/);
    const sparse = Array(120).fill(0);
    for (let i = 0; i < 120; i += 20) sparse[i] = 5;
    const r = forecastSeries({ key: "R", level: "product", name: "R", start: "2025-01-01", values: sparse });
    assert.equal(r.status, "insufficient");
    assert.match(r.reason, /14 days with sales/);
  });

  test("all-zero recent sales give zero, never negative, forecasts", () => {
    const y = [...weeklySeries(100, 10), ...Array(60).fill(0)];
    const r = forecastSeries({ key: "Z", level: "product", name: "Z", start: "2025-01-01", values: y });
    assert.equal(r.status, "ready");
    for (const f of Object.values(r.forecasts)) assert.ok(f.lower.every((v) => v >= 0) && f.mean.every((v) => v >= 0));
    assert.ok(r.next30Forecast < 30);
  });
});

/** Customers from three known groups, observed for one year. */
function syntheticCustomers(seed = 1) {
  const rand = seededRandom(seed);
  const gamma4 = (scale) => {
    let t = 0;
    for (let i = 0; i < 4; i++) t += -Math.log(rand());
    return t * scale;
  };
  const T = 365;
  const rows = [];
  const add = (prefix, count, rate, spend, lapses) => {
    for (let i = 0; i < count; i++) {
      const first = Math.floor(5 + rand() * 160);
      const end = lapses ? Math.min(T, first + 30 + Math.floor(rand() * 120)) : T;
      const days = [first];
      for (let d = first + 1; d < end; d++) if (rand() < rate) days.push(d);
      const amounts = days.map(() => gamma4(spend / 4));
      const rep = amounts.slice(1);
      rows.push({
        id: `${prefix}${i}`,
        recencyDays: T - days.at(-1),
        orders: days.length,
        revenue: amounts.reduce((a, b) => a + b, 0),
        frequency: days.length - 1,
        recency: days.at(-1) - days[0],
        T: T - days[0],
        monetary: rep.length ? rep.reduce((a, b) => a + b, 0) / rep.length : 0,
      });
    }
  };
  add("best", 60, 0.15, 900, false);
  add("occ", 60, 0.02, 250, false);
  add("lapsed", 60, 0.05, 300, true);
  return rows;
}

describe("customer models", () => {
  test("RFM rules", () => {
    assert.equal(rfmSegment(5, 5, 5), "Champions");
    assert.equal(rfmSegment(1, 5, 3), "At Risk");
    assert.equal(rfmSegment(1, 1, 1), "Lost");
    assert.equal(rfmSegment(5, 1, 1), "New / Promising");
  });

  test("k-means finds well separated groups and is repeatable", () => {
    const rand = seededRandom(3);
    const X = [];
    for (const [cx, cy] of [[0, 0], [10, 0], [0, 10]]) for (let i = 0; i < 30; i++) X.push([cx + rand(), cy + rand()]);
    const a = kmeans(X, 3);
    const b = kmeans(X, 3);
    assert.deepEqual(a.labels, b.labels);
    for (let g = 0; g < 3; g++) assert.equal(new Set(a.labels.slice(g * 30, g * 30 + 30)).size, 1);
  });

  test("segments, CLV and its holdout check on three known customer groups", () => {
    const rows = syntheticCustomers();
    // Calibration: the same customers seen 60 days earlier, and what they bought in those 60 days.
    const out = analyseCustomers({ asOf: "2026-01-01", customers: rows });
    assert.equal(out.status, "ready");
    const seg = out.segmentation;
    assert.equal(seg.status, "ready");
    assert.ok(seg.k >= 2 && seg.silhouette > 0.4);
    assert.equal(seg.clusters[0].name.startsWith("Best customers"), true, "highest spending cluster first");

    const clv = out.clv;
    assert.equal(clv.status, "ready");
    assert.ok(clv.frequencySpendCorrelation < 0.95);
    const avg = (prefix, field) => {
      const v = out.customerResults.filter((c) => c.id.startsWith(prefix)).map((c) => c[field]);
      return v.reduce((a, b) => a + b, 0) / v.length;
    };
    assert.ok(avg("best", "value12m") > 10 * avg("occ", "value12m"), "frequent big spenders are worth most");
    assert.ok(avg("best", "pAlive") > 0.9 && avg("lapsed", "pAlive") < 0.5, "lapsed customers are recognised");
    assert.ok(Math.abs(avg("best", "expectedSpend") - 900) < 120, "expected spend close to the true 900");
    const c = out.customerResults[0];
    assert.ok(c.purchases3m <= c.purchases6m && c.purchases6m <= c.purchases12m);
    assert.equal(out.customerResults.length, rows.length);
    assert.equal(seg.customers, undefined, "per-customer rows are only in customerResults");
  });

  test("BG/NBD predicts total purchases in a holdout period", () => {
    // Simulate one population, fit on the first 300 days and predict the next 65.
    const rand = seededRandom(11);
    const cal = [];
    let actual = 0;
    for (let i = 0; i < 400; i++) {
      const rate = (-Math.log(rand()) * 2) / 30; // gamma(r=1)-distributed purchase rate per day
      const p = 0.1 + rand() * 0.2; // drop-out chance after each purchase
      const first = Math.floor(rand() * 200);
      let alive = true;
      let t = first;
      let x = 0;
      let last = first;
      let hold = 0;
      while (alive) {
        t += -Math.log(rand()) / rate;
        if (t > 365) break;
        if (t <= 300) {
          x += 1;
          last = t;
        } else hold += 1;
        if (rand() < p) alive = false;
      }
      actual += hold;
      cal.push({ frequency: x, recency: last - first, T: 300 - first, holdout: hold });
    }
    const model = fitBgNbd(cal);
    const predicted = cal.reduce((s, c) => s + bgExpectedPurchases(model, c, 65), 0);
    assert.ok(Math.abs(predicted - actual) / actual < 0.2, `predicted ${predicted.toFixed(1)} vs actual ${actual}`);
  });

  test("too few customers or repeat buyers are explained", () => {
    const out = analyseCustomers({ asOf: "2026-01-01", customers: syntheticCustomers().slice(0, 30) });
    assert.equal(out.segmentation.status, "ready");
    assert.equal(out.clv.status, "insufficient");
    assert.match(out.clv.reason, /50 customers/);
  });
});
