// /api/ml integration tests: training runs on the built-in models inside the API.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { registerWithBusiness, startTestServer } from "./helpers.js";

/** Polls the status endpoint (each call trains one batch) until the run has finished. */
export async function trainToCompletion(api, auth, type = "forecast") {
  for (let i = 0; i < 200; i++) {
    const s = await api(`/ml/training/status${type === "forecast" ? "" : `?type=${type}`}`, auth);
    if (!["queued", "running", "ingesting"].includes(s.data.job?.status)) return { ...s, calls: i + 1 };
  }
  throw new Error("training did not finish");
}

describe("ML integration", () => {
  let ctx;
  let a;
  let b;

  before(async () => {
    process.env.ML_BATCH_SECONDS = "0.05"; // tiny batches, so a run takes several requests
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
    delete process.env.ML_BATCH_SECONDS;
  });

  test("health reports the built-in engine", async () => {
    const r = await ctx.api("/ml/health", a);
    assert.equal(r.status, 200);
    assert.equal(r.data.configured, true);
    assert.equal(r.data.online, true);
    assert.equal(r.data.engine, "built-in");
  });

  test("forecast before training explains what to do", async () => {
    const r = await ctx.api("/ml/forecast?level=store", a);
    assert.equal(r.status, 404);
    assert.equal(r.data.code, "ML_NO_FORECAST");
  });

  test("training queues only this business's valid sales as daily series", async () => {
    const r = await ctx.api("/ml/train", { ...a, method: "POST" });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    assert.equal(r.data.job.status, "queued");
    assert.deepEqual(r.data.job.models, ["arima", "holt_winters"]);
    const { MlJobItem } = await import("../models/ml.js");
    const items = await MlJobItem.find({ jobId: r.data.job.id }).lean();
    assert.ok(items.every((i) => i.organizationId === a.org));
    const byKey = Object.fromEntries(items.map((i) => [`${i.input.series.level}:${i.input.series.key}`, i.input.series]));
    assert.deepEqual(Object.keys(byKey).sort(), ["category:Spices", "category:Staples", "product:RICE-5", "product:SAFFRON", "store:__revenue__", "store:__units__"]);
    const rice = byKey["product:RICE-5"];
    assert.equal(rice.start, "2024-01-01");
    assert.equal(rice.values.length, 168);
    assert.equal(rice.values.reduce((s, v) => s + v, 0), Array.from({ length: 168 }, (_, d) => 2 + (d % 3)).reduce((s, v) => s + v, 0), "cancelled sale excluded");

    const again = await ctx.api("/ml/train", { ...a, method: "POST" });
    assert.equal(again.status, 409, "one run at a time");
  });

  test("status requests train in batches, then results are served per horizon and model", async () => {
    const s = await trainToCompletion(ctx.api, a);
    assert.equal(s.data.job.status, "done", JSON.stringify(s.data));
    assert.equal(s.data.forecasts.total, 6);
    assert.ok(s.calls > 2, `trained over ${s.calls} requests`);
    const { MlJobItem } = await import("../models/ml.js");
    assert.equal(await MlJobItem.countDocuments({ jobId: s.data.job.id }), 0, "work items are cleaned up");

    const store = await ctx.api("/ml/forecast?level=store&horizon=7", a);
    assert.equal(store.status, 200, JSON.stringify(store.data));
    const item = store.data.item;
    assert.ok(["arima", "holt_winters"].includes(item.model));
    assert.equal(item.model, item.recommendedModel, "auto = best backtest model");
    assert.equal(item.forecast.length, 7);
    assert.ok(item.history.length > 100);
    const best = item.metrics[item.model].wape;
    for (const m of ["arima", "holt_winters"]) assert.ok(item.metrics[m].wape >= best, "recommended model has the lowest WAPE");
    assert.ok(item.metrics.seasonal_naive, "baseline is reported");

    // Rice sells 2, 3, 4, 2, 3, 4... units a day: about 3 a day, so about 90 in 30 days.
    const arima = await ctx.api("/ml/forecast?level=product&key=RICE-5&horizon=30&model=arima", a);
    assert.equal(arima.data.item.model, "arima");
    assert.ok(arima.data.item.forecastTotal > 75 && arima.data.item.forecastTotal < 105, `rice 30-day forecast ${arima.data.item.forecastTotal}`);
    assert.equal(arima.data.item.category, "Staples");
    assert.equal(arima.data.item.unit, "bag");
    const hw = await ctx.api("/ml/forecast?level=product&key=RICE-5&horizon=30&model=holt_winters", a);
    assert.ok(hw.data.item.forecastTotal > 75 && hw.data.item.forecastTotal < 105, `rice Holt-Winters forecast ${hw.data.item.forecastTotal}`);

    const list = await ctx.api("/ml/forecast?level=product&horizon=15&limit=1", a);
    assert.equal(list.data.total, 2);
    assert.equal(list.data.items.length, 1);
    const rare = await ctx.api("/ml/forecast?level=product&key=SAFFRON", a);
    assert.equal(rare.data.item.status, "insufficient", "too few sale days is reported, not forecast");
    assert.equal(rare.data.item.forecastTotal, null);

    const acc = await ctx.api("/ml/forecast/accuracy", a);
    assert.equal(typeof acc.data.byLevel.product.medianWape.best, "number");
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
