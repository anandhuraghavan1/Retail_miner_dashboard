// /api/ml integration tests against a stand-in ML service (the Python service has its own tests).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerWithBusiness, startTestServer } from "./helpers.js";

const KEY = "ml-test-key";

function startFakeMl() {
  const state = { submitted: [], status: "running", key: null };
  const server = http.createServer((req, res) => {
    state.key = req.headers["x-ml-key"];
    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (state.key !== KEY) return send(401, { detail: "bad key" });
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const last = state.submitted.at(-1);
      if (req.url === "/v1/info") return send(200, { version: "test", python: "3.12", libraries: {}, jobsRunning: 0, models: { arima: {}, prophet: {} }, limits: {} });
      if (req.method === "POST" && req.url === "/v1/forecast/jobs") {
        state.submitted.push(JSON.parse(raw));
        return send(202, { id: `job${state.submitted.length}`, status: "queued", progress: { done: 0, total: 1 } });
      }
      const m = /^\/v1\/jobs\/(job\d+)(\/results)?$/.exec(req.url);
      if (m && last) {
        const progress = { done: state.status === "done" ? last.series.length : 0, total: last.series.length };
        if (!m[2]) return send(200, { id: m[1], status: state.status, progress, summary: { ready: last.series.length } });
        const results = last.series.map((s) => {
          const sold = s.values.filter((v) => v > 0).length;
          if (s.values.length < 56 || sold < 14) return { key: s.key, level: s.level, name: s.name, status: "insufficient", reason: "short", historyTail: { start: s.start, values: s.values.slice(-180) } };
          const mean = Array(90).fill(5);
          return {
            key: s.key,
            level: s.level,
            name: s.name,
            status: "ready",
            bestModel: "prophet",
            backtest: { foldDays: 14, folds: 3, metrics: { arima: { mae: 2, rmse: 3, wape: 20, mape: null }, prophet: { mae: 1, rmse: 2, wape: 10, mape: null }, seasonal_naive: { mae: 3, rmse: 4, wape: 30, mape: null } } },
            errors: {},
            forecastStart: "2024-06-17",
            forecasts: { arima: { mean: Array(90).fill(6), lower: Array(90).fill(4), upper: Array(90).fill(8) }, prophet: { mean, lower: Array(90).fill(3), upper: Array(90).fill(7) } },
            historyTail: { start: s.start, values: s.values.slice(-180) },
            seasonality: { weekly: { effectPct: [0, 0, 0, 0, 0, 10, 10], strong: false, peakDay: 5 }, yearly: null, holidays: [] },
            growthPct: 12.5,
            last30Actual: 100,
            next30Forecast: 150,
            historyDays: s.values.length,
            saleDays: sold,
            dataThrough: "2024-06-16",
            interval: 80,
          };
        });
        return send(200, { job: { id: m[1], status: "done" }, results });
      }
      send(404, { detail: "Job not found." });
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}

describe("ML integration", () => {
  let ctx;
  let fake;
  let a;
  let b;

  before(async () => {
    fake = await startFakeMl();
    process.env.ML_SERVICE_URL = fake.url;
    process.env.ML_SERVICE_KEY = KEY;
    ctx = await startTestServer();
    a = await registerWithBusiness(ctx.api, "ml-a@example.com", { name: "ML Mart" });
    b = await registerWithBusiness(ctx.api, "ml-b@example.com", { name: "Other Mart" });

    // 168 days of sales for business A: rice every day, a rarely sold item, and one cancelled sale.
    const { Product, Transaction } = await import("../models/schemas.js");
    await Product.insertMany([
      { organizationId: a.org, id: "P-RICE", sku: "RICE-5", name: "Rice 5kg", category: "Staples", price: 385, unit: "bag" },
      { organizationId: a.org, id: "P-RARE", sku: "SAFFRON", name: "Saffron 1g", category: "Spices", price: 300 },
    ]);
    const start = Date.UTC(2024, 0, 1);
    const docs = [];
    for (let d = 0; d < 168; d++) {
      const items = [{ sku: "RICE-5", name: "Rice 5kg", qty: 2 + (d % 3), price: 385 }];
      if (d % 30 === 0) items.push({ sku: "SAFFRON", name: "Saffron 1g", qty: 1, price: 300 });
      const total = items.reduce((s, i) => s + i.qty * i.price, 0);
      docs.push({ organizationId: a.org, id: `T${d}`, source: "csv_import", transactionDate: new Date(start + d * 86400000 + 6 * 3600000), items, finalAmount: total, netAmount: total, inventoryImpact: "none" });
    }
    docs.push({ organizationId: a.org, id: "TX-CANCEL", transactionDate: new Date(start + 5 * 86400000), items: [{ sku: "RICE-5", qty: 100, price: 385 }], netAmount: 38500, saleStatus: "cancelled" });
    docs.push({ organizationId: b.org, id: "TB1", transactionDate: new Date(start), items: [{ sku: "X", qty: 999, price: 1 }], netAmount: 999 });
    await Transaction.insertMany(docs);
  });

  after(async () => {
    await ctx.stop();
    fake.server.close();
  });

  test("health reports the service without exposing its address", async () => {
    const r = await ctx.api("/ml/health", a);
    assert.equal(r.status, 200);
    assert.equal(r.data.online, true);
    assert.ok(!JSON.stringify(r.data).includes(fake.url), "URL is never sent to the browser");
  });

  test("forecast before training explains what to do", async () => {
    const r = await ctx.api("/ml/forecast?level=store", a);
    assert.equal(r.status, 404);
    assert.equal(r.data.code, "ML_NO_FORECAST");
  });

  test("training sends only this business's valid sales as daily series", async () => {
    const r = await ctx.api("/ml/train", { ...a, method: "POST" });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    assert.equal(r.data.job.status, "queued");
    assert.equal(fake.state.key, KEY);
    const sent = fake.state.submitted.at(-1);
    assert.equal(sent.orgId, a.org);
    const byKey = Object.fromEntries(sent.series.map((s) => [`${s.level}:${s.key}`, s]));
    assert.deepEqual(Object.keys(byKey).sort(), ["category:Spices", "category:Staples", "product:RICE-5", "product:SAFFRON", "store:__revenue__", "store:__units__"]);
    const rice = byKey["product:RICE-5"];
    assert.equal(rice.start, "2024-01-01");
    assert.equal(rice.values.length, 168);
    assert.equal(rice.values.reduce((s, v) => s + v, 0), Array.from({ length: 168 }, (_, d) => 2 + (d % 3)).reduce((s, v) => s + v, 0), "cancelled sale excluded");
    assert.ok(!sent.series.some((s) => s.key === "X"), "no other business's products");

    const again = await ctx.api("/ml/train", { ...a, method: "POST" });
    assert.equal(again.status, 409, "one run at a time");
  });

  test("results are stored once the service finishes, then served per horizon and model", async () => {
    let s = await ctx.api("/ml/training/status", a);
    assert.equal(s.data.job.status, "running");
    fake.state.status = "done";
    s = await ctx.api("/ml/training/status", a);
    assert.equal(s.data.job.status, "done", JSON.stringify(s.data));
    assert.equal(s.data.forecasts.total, 6);

    const store = await ctx.api("/ml/forecast?level=store&horizon=7", a);
    assert.equal(store.status, 200, JSON.stringify(store.data));
    assert.equal(store.data.item.model, "prophet", "auto = best backtest model");
    assert.equal(store.data.item.forecast.length, 7);
    assert.equal(store.data.item.forecastTotal, 35);
    assert.ok(store.data.item.history.length > 100);
    assert.equal(store.data.item.metrics.prophet.wape, 10);

    const arima = await ctx.api("/ml/forecast?level=product&key=RICE-5&horizon=30&model=arima", a);
    assert.equal(arima.data.item.model, "arima");
    assert.equal(arima.data.item.forecastTotal, 180);
    assert.equal(arima.data.item.category, "Staples");
    assert.equal(arima.data.item.unit, "bag");

    const list = await ctx.api("/ml/forecast?level=product&horizon=15&limit=1", a);
    assert.equal(list.data.total, 2);
    assert.equal(list.data.items.length, 1);
    const rare = await ctx.api("/ml/forecast?level=product&key=SAFFRON", a);
    assert.equal(rare.data.item.status, "insufficient", "too few sale days is reported, not forecast");
    assert.equal(rare.data.item.forecastTotal, null);

    const acc = await ctx.api("/ml/forecast/accuracy", a);
    assert.equal(acc.data.byLevel.product.medianWape.best, 10);
  });

  test("validation and business isolation", async () => {
    assert.equal((await ctx.api("/ml/forecast?horizon=10", a)).status, 400);
    assert.equal((await ctx.api("/ml/forecast?level=planet", a)).status, 400);
    assert.equal((await ctx.api("/ml/forecast?level=store", b)).status, 404, "B has no forecasts");
    assert.equal((await ctx.api("/ml/forecast?level=product", b)).data.total, 0);
    assert.equal((await ctx.api("/ml/forecast?level=store", { token: b.token, org: a.org })).status, 403);
    assert.equal((await ctx.api("/ml/training/status")).status, 401);
  });
});
