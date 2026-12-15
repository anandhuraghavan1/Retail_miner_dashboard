import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { registerWithBusiness, startTestServer } from "./helpers.js";
import { apriori } from "../services/analytics/associations.js";
import { backtest, forecastSeries, MODELS } from "../services/analytics/forecast.js";
import { findAnomalies } from "../services/analytics/salesAnalytics.js";
import { kmeans, segmentFor } from "../services/analytics/customers.js";
import { nameSimilarity, normalizeProductName } from "../services/imports/engine.js";

describe("analytics building blocks", () => {
  test("apriori finds products bought together and scores them", () => {
    const baskets = [];
    for (let i = 0; i < 40; i++) baskets.push(["BREAD", "BUTTER", ...(i % 2 ? ["MILK"] : [])]);
    for (let i = 0; i < 40; i++) baskets.push(["RICE", i % 4 === 0 ? "DAL" : "SALT"]);
    const rules = apriori(baskets, { minSupportCount: 3 });
    const bb = rules.find((r) => r.antecedent.join() === "BREAD" && r.consequent === "BUTTER");
    assert.ok(bb, "bread -> butter");
    assert.equal(bb.confidence, 1);
    assert.equal(bb.lift, 2);
    assert.ok(rules.some((r) => r.antecedent.length === 2), "has a 3-item rule");
    assert.ok(!rules.some((r) => r.antecedent.includes("BREAD") && r.consequent === "RICE"), "never bought together");
  });

  test("forecasting refuses short history and picks a validated model", () => {
    assert.equal(forecastSeries([1, 2, 3]).status, "insufficient");
    const steady = Array.from({ length: 30 }, (_, i) => 20 + (i % 2));
    const r = forecastSeries(steady);
    assert.equal(r.status, "ready");
    assert.equal(r.forecast.length, 12);
    assert.ok(Math.abs(r.forecast[0].qty - 20.5) < 1.5, `close to 20.5, got ${r.forecast[0].qty}`);
    assert.ok(r.accuracy.wape < 10);
    assert.ok(r.accuracy.folds >= 1);
    // A clear trend is captured better by the trend model than by "last week".
    const trend = Array.from({ length: 30 }, (_, i) => 10 + 2 * i);
    const holt = backtest(trend, MODELS.holt_damped.fit);
    const ma = backtest(trend, MODELS.moving_average.fit);
    assert.ok(holt.wape < ma.wape);
  });

  test("anomalies are flagged against the rolling median", () => {
    const daily = Array.from({ length: 40 }, (_, i) => ({ date: `d${i}`, revenue: 1000 + (i % 5) * 20 }));
    daily[35].revenue = 9000;
    const found = findAnomalies(daily);
    assert.equal(found.length, 1);
    assert.equal(found[0].date, "d35");
    assert.equal(found[0].kind, "spike");
  });

  test("customer segments and clusters", () => {
    assert.equal(segmentFor(5, 5, 5), "Champions");
    assert.equal(segmentFor(1, 5, 5), "At Risk");
    const { labels } = kmeans([[0, 0], [0.1, 0], [5, 5], [5.1, 5]], 2);
    assert.equal(labels[0], labels[1]);
    assert.notEqual(labels[0], labels[2]);
  });

  test("similar product names are matched, different sizes are not", () => {
    const n = normalizeProductName;
    assert.equal(n("Sona Masoori Rice 5 Kg"), n("sona masoori rice 5kg"));
    assert.ok(nameSimilarity(n("Sona Masoori Rice 5 Kg"), n("Sona Masoori Rice 5kg")) === 1);
    assert.equal(nameSimilarity(n("Sona Masoori Rice 5kg"), n("Sona Masoori Rice 10kg")), 0);
    assert.ok(nameSimilarity(n("Aashirvaad Atta 5kg"), n("Aashirvaad Whole Wheat Atta 5kg")) >= 0.75);
  });
});

describe("business migration", () => {
  let ctx;
  let a;
  let b;

  async function runImport(auth, importType, headers, rows, mapping, options = {}) {
    const fileHash = crypto.createHash("sha256").update(JSON.stringify([importType, headers, rows])).digest("hex");
    const created = await ctx.api("/import-jobs", {
      method: "POST",
      ...auth,
      body: { importType, fileType: "csv", fileName: `${importType}.csv`, fileHash, fileSize: 1000, expectedRows: rows.length, headers, mapping, options, allowDuplicateFile: true },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const id = created.data.id;
    for (let i = 0; i < rows.length; i += 1000) {
      const r = await ctx.api(`/import-jobs/${id}/rows`, { method: "POST", ...auth, body: { startRow: i + 1, rows: rows.slice(i, i + 1000) } });
      assert.ok(r.status < 300, JSON.stringify(r.data));
    }
    const validated = await ctx.api(`/import-jobs/${id}/validate`, { method: "POST", ...auth });
    return { id, validated };
  }

  async function processAll(auth, id) {
    let result;
    for (let i = 0; i < 200; i++) {
      result = await ctx.api(`/import-jobs/${id}/process`, { method: "POST", ...auth });
      if (result.status !== 200 || result.data.done) break;
    }
    return result;
  }

  // 24 weeks of daily invoices: bread+butter baskets, rice steady, 12 repeat customers.
  const salesHeaders = ["Bill No", "Bill Date", "Item Code", "Item Name", "Qty", "Rate", "Cost", "Customer Phone", "Customer Name"];
  const salesMapping = {
    transactionId: "Bill No",
    transactionDate: "Bill Date",
    sku: "Item Code",
    productName: "Item Name",
    quantity: "Qty",
    unitPrice: "Rate",
    costPrice: "Cost",
    customerPhone: "Customer Phone",
    customerName: "Customer Name",
  };
  const salesRows = [];
  const start = Date.UTC(2024, 0, 1); // Monday
  for (let d = 0; d < 168; d++) {
    const date = new Date(start + d * 86400000);
    const ds = `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`;
    const c = d % 12;
    const phone = `98450${String(10000 + c).slice(-5)}`;
    salesRows.push([`B${d}`, ds, "BREAD-1", "Bread 400g", "2", "40", "30", phone, `Customer ${c}`]);
    salesRows.push([`B${d}`, ds, "BUTTER-1", "Butter 100g", "1", "55", "45", phone, `Customer ${c}`]);
    salesRows.push([`R${d}`, ds, "RICE-5", "Rice 5kg", String(3 + (d % 3)), "385", "", "", ""]);
  }

  before(async () => {
    ctx = await startTestServer();
    a = await registerWithBusiness(ctx.api, "migrate@example.com", { name: "Migrate Mart" });
    b = await registerWithBusiness(ctx.api, "nosy@example.com", { name: "Nosy Mart" });
  });
  after(async () => ctx.stop());

  test("a new business has no readiness and no analytics values", async () => {
    const r = await ctx.api("/migration/readiness", a);
    assert.equal(r.status, 200);
    assert.equal(r.data.sales, null);
    assert.ok(r.data.features.every((f) => !f.ready));
    const s = await ctx.api("/analytics/sales", a);
    assert.equal(s.data.hasData, false);
    assert.equal(s.data.totals.revenue, 0);
  });

  test("historical sales import initialises analytics without touching stock", async () => {
    const { id, validated } = await runImport(a, "sales", salesHeaders, salesRows, salesMapping);
    assert.equal(validated.status, 200, JSON.stringify(validated.data));
    const done = await processAll(a, id);
    assert.equal(done.data.status, "completed", JSON.stringify(done.data));

    const products = (await ctx.api("/products", a)).data;
    assert.ok(products.every((p) => p.stock === 0), "historical sales never deduct stock");
    assert.ok(products.find((p) => p.sku === "RICE-5").needsReview, "created without category");

    const s = (await ctx.api("/analytics/sales", a)).data;
    assert.equal(s.totals.transactions, 336);
    const rice = salesRows.filter((r) => r[2] === "RICE-5").reduce((t, r) => t + Number(r[4]) * 385, 0);
    assert.equal(s.totals.revenue, 168 * (80 + 55) + rice);
    assert.equal(s.monthly[0].month, "2024-01");
    assert.ok(s.profit.costCoveragePct > 0 && s.profit.costCoveragePct < 100);
    assert.equal(s.topProducts[0].sku, "RICE-5");

    const historical = await ctx.api("/transactions?origin=historical&limit=1", a);
    assert.equal(historical.headers.get("x-total-count"), "336");
    const live = await ctx.api("/transactions?origin=live&limit=1", a);
    assert.equal(live.headers.get("x-total-count"), "0");
    const ranged = await ctx.api("/transactions?from=2024-01-01&to=2024-01-01&limit=10", a);
    assert.equal(ranged.data.length, 2);

    const t = (await ctx.api("/analytics/trend-insights", a)).data;
    assert.equal(t.hasData, true);
    assert.equal(t.weekday.length, 7);
    assert.equal(t.hasTimeOfDay, false, "dates without times");

    // Another business sees none of it.
    const other = (await ctx.api("/analytics/sales", b)).data;
    assert.equal(other.hasData, false);
    const spoof = await ctx.api("/analytics/sales", { token: b.token, org: a.org });
    assert.equal(spoof.status, 403);
  });

  test("forecasts, rules and customer intelligence come from the imported data", async () => {
    let cursor = null;
    let ready = 0;
    for (let i = 0; i < 10; i++) {
      const r = await ctx.api("/forecasting/run", { method: "POST", ...a, body: { cursor, batchSize: 2 } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      ready += r.data.ready;
      cursor = r.data.nextCursor;
      if (r.data.done) break;
    }
    assert.equal(ready, 3);
    const f = (await ctx.api("/forecasting/RICE-5", a)).data;
    assert.equal(f.isSimulated, false);
    assert.equal(f.status, "ready");
    assert.equal(f.forecast.length, 12);
    assert.ok(Math.abs(f.forecast[0].qty - 28) < 3, `about 28/week, got ${f.forecast[0].qty}`);
    assert.equal(f.historyWeeks, 24);

    const mined = await ctx.api("/recommendations/mine", { method: "POST", ...a });
    assert.equal(mined.data.status, "ready", JSON.stringify(mined.data));
    const rules = (await ctx.api("/recommendations", a)).data;
    const rule = rules.find((r) => r.antecedentSkus?.[0] === "BREAD-1" && r.consequentSku === "BUTTER-1");
    assert.ok(rule);
    assert.equal(rule.confidence, 100);
    assert.equal(rule.origin, "mined");

    const c = (await ctx.api("/analytics/customers", a)).data;
    assert.equal(c.status, "ready", JSON.stringify(c));
    assert.equal(c.customers, 12);
    assert.equal(c.repeatRatePct, 100);

    const plan = (await ctx.api("/inventory/planning", a)).data;
    assert.equal(plan.stockKnown, false);
    assert.ok(plan.rows.every((r) => r.status === "stock_unknown" && r.recommendedQty === undefined));

    const readiness = (await ctx.api("/migration/readiness", a)).data;
    const by = Object.fromEntries(readiness.features.map((x) => [x.key, x]));
    assert.equal(by.salesAnalytics.status, "Ready");
    assert.equal(by.demandForecasting.status, "Ready");
    assert.equal(by.inventoryManagement.status, "Stock Import Required");
    assert.equal(by.recommendationEngine.status, "Ready");
    assert.equal(by.customerIntelligence.status, "Ready");
    assert.equal(by.smartBaskets, undefined, "smart shopping module is off");
  });

  test("opening stock with batches enables planning and draft purchase orders", async () => {
    const headers = ["Item Code", "Item Name", "Closing Stock", "Avg Cost", "Sale Rate", "Batch", "Expiry", "As On"];
    const rows = [
      ["RICE-5", "Rice 5kg", "4", "340", "999", "", "", "30/06/2024"],
      ["BREAD-1", "Bread 400g", "5", "30", "", "BR1", "20/12/2099", "30/06/2024"],
      ["BREAD-1", "Bread 400g", "7", "32", "", "BR2", "10/12/2099", "30/06/2024"],
    ];
    const mapping = { sku: "Item Code", productName: "Item Name", quantity: "Closing Stock", unitCost: "Avg Cost", sellingPrice: "Sale Rate", batchNo: "Batch", expiryDate: "Expiry", asOfDate: "As On" };
    const { id, validated } = await runImport(a, "opening_inventory", headers, rows, mapping);
    assert.equal(validated.data.counts.rejected, 0, JSON.stringify(validated.data));
    await processAll(a, id);
    const products = (await ctx.api("/products", a)).data;
    const bread = products.find((p) => p.sku === "BREAD-1");
    assert.equal(bread.stock, 12, "batch rows add up");
    assert.equal(bread.batches.length, 2);
    assert.equal(new Date(bread.nearestExpiry).getUTCFullYear(), 2099);
    const rice = products.find((p) => p.sku === "RICE-5");
    assert.equal(rice.price, 385, "an existing selling price is never changed by a stock import");

    const plan = (await ctx.api("/inventory/planning", a)).data;
    assert.equal(plan.stockKnown, true);
    const riceRow = plan.rows.find((r) => r.sku === "RICE-5");
    assert.ok(["critical", "reorder", "out_of_stock"].includes(riceRow.status), riceRow.status);
    assert.ok(riceRow.recommendedQty > 0);
    assert.ok(riceRow.coverageDays < 2);

    const drafts = await ctx.api("/purchase-orders/drafts", { method: "POST", ...a, body: { lines: [{ sku: "RICE-5", qty: riceRow.recommendedQty }] } });
    assert.equal(drafts.status, 201, JSON.stringify(drafts.data));
    assert.equal(drafts.data[0].status, "Draft");
    const after = (await ctx.api("/products", a)).data.find((p) => p.sku === "RICE-5");
    assert.equal(after.stock, 4, "a draft order does not change stock");
  });

  test("uncertain product matches must be confirmed before importing", async () => {
    const headers = ["Bill No", "Bill Date", "Item Code", "Item Name", "Qty", "Rate"];
    const rows = [["M1", "01/07/2024", "BRD-400", "bread 400 g", "1", "40"]];
    const mapping = { transactionId: "Bill No", transactionDate: "Bill Date", sku: "Item Code", productName: "Item Name", quantity: "Qty", unitPrice: "Rate" };
    const { id } = await runImport(a, "sales", headers, rows, mapping);
    const job = (await ctx.api(`/import-jobs/${id}`, a)).data;
    const match = (job.job || job).productMatches?.[0];
    assert.ok(match, JSON.stringify(job).slice(0, 400));
    assert.equal(match.candidateSku, "BREAD-1");
    const blocked = await ctx.api(`/import-jobs/${id}/process`, { method: "POST", ...a });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, "MATCH_REVIEW_REQUIRED");
    const reviewed = await ctx.api(`/import-jobs/${id}/product-matches`, { method: "PUT", ...a, body: { decisions: { [match.key]: "use_existing" } } });
    assert.equal(reviewed.status, 200);
    const done = await processAll(a, id);
    assert.equal(done.data.status, "completed");
    const products = (await ctx.api("/products", a)).data;
    assert.ok(!products.some((p) => p.sku === "BRD-400"), "no duplicate product created");
    const txn = (await ctx.api("/transactions?limit=1", a)).data[0];
    assert.equal(txn.items[0].sku, "BREAD-1");

    // Rolling the import back removes exactly its invoice.
    const rb = await ctx.api(`/import-jobs/${id}/rollback`, { method: "POST", ...a });
    assert.equal(rb.status, 200, JSON.stringify(rb.data));
    const count = await ctx.api("/transactions?origin=historical&limit=1", a);
    assert.equal(count.headers.get("x-total-count"), "336");
    const again = await ctx.api(`/import-jobs/${id}/rollback`, { method: "POST", ...a });
    assert.equal(again.status, 409);
  });

  test("a product import keeps existing prices unless asked to update them", async () => {
    const headers = ["SKU", "Name", "Category", "Price"];
    const rows = [["RICE-5", "Rice 5kg", "Rice", "999"]];
    const mapping = { sku: "SKU", productName: "Name", category: "Category", price: "Price" };
    let job = await runImport(a, "products", headers, rows, mapping);
    await processAll(a, job.id);
    let rice = (await ctx.api("/products", a)).data.find((p) => p.sku === "RICE-5");
    assert.equal(rice.price, 385);
    assert.equal(rice.category, "Rice", "empty category filled in");
    assert.equal(rice.needsReview, false);

    job = await runImport(a, "products", headers, rows, mapping, { existingProducts: "update" });
    await processAll(a, job.id);
    rice = (await ctx.api("/products", a)).data.find((p) => p.sku === "RICE-5");
    assert.equal(rice.price, 999);
  });
});
