// Historical data coverage, ML settings, scheduled training, the Overview summary,
// the sales heatmap and customer cohorts.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { registerWithBusiness, startTestServer } from "./helpers.js";

const DAY = 86400000;

describe("ML phase 4", () => {
  let ctx;
  let a;
  let b;

  before(async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    ctx = await startTestServer();
    a = await registerWithBusiness(ctx.api, "p4-a@example.com", { name: "Pattern Mart" });
    b = await registerWithBusiness(ctx.api, "p4-b@example.com", { name: "Empty Mart" });
    const { Transaction } = await import("../models/schemas.js");
    // 2025-03-03 is a Monday. Times are India time (UTC+5:30).
    const at = (day, hh, mm = 0) => new Date(Date.parse("2025-03-03T00:00:00Z") + day * DAY + (hh * 60 + mm - 330) * 60000);
    const sale = (id, date, amount, extra = {}) => ({
      organizationId: a.org,
      id,
      source: "manual_billing",
      transactionDate: date,
      items: [{ sku: "TEA", name: "Tea", qty: 1, price: amount }],
      finalAmount: amount,
      netAmount: amount,
      inventoryImpact: "none",
      ...extra,
    });
    const docs = [];
    // Two weeks of sales: Mondays 10:30 are the peak, Sundays are quiet.
    for (let d = 0; d < 14; d++) {
      const dow = d % 7;
      if (dow === 6) docs.push(sale(`S${d}-sun`, at(d, 9), 50));
      else {
        docs.push(sale(`S${d}-am`, at(d, 10, 30), dow === 0 ? 1000 : 200));
        docs.push(sale(`S${d}-pm`, at(d, 18), 100));
      }
    }
    // Cohorts: C1 and C2 first buy in March, C3 in April. C1 returns in April and May, C2 never.
    docs.push(sale("C1-mar", at(1, 11), 100, { customerId: "C1" }));
    docs.push(sale("C2-mar", at(2, 11), 100, { customerId: "C2" }));
    docs.push(sale("C1-apr", at(35, 11), 300, { customerId: "C1" }));
    docs.push(sale("C3-apr", at(36, 11), 100, { customerId: "C3" }));
    docs.push(sale("C1-may", at(70, 11), 50, { customerId: "C1" }));
    docs.push(sale("X-cancelled", at(70, 12), 9999, { customerId: "C2", saleStatus: "cancelled" }));
    await Transaction.insertMany(docs);
  });

  after(async () => {
    await ctx?.stop();
    delete process.env.CRON_SECRET;
  });

  test("history coverage counts stored sales and says which models have enough data", async () => {
    const r = await ctx.api("/ml/history/imports", { token: a.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = r.data.coverage.sales;
    assert.equal(s.transactions, 31); // 26 + 5 linked; the cancelled sale is excluded
    assert.equal(s.live, 31);
    assert.equal(s.historical, 0);
    assert.equal(s.customers, 3);
    assert.equal(s.repeatCustomers, 1);
    assert.equal(s.products, 1);
    assert.equal(s.spanDays, 71);
    assert.deepEqual(r.data.coverage.months.map((m) => m.month), ["2025-03", "2025-04", "2025-05"]);
    const models = r.data.coverage.models;
    assert.equal(models.forecasting.ready, true); // TEA sold on 15 days, first sale 71 days before the last
    assert.equal(models.trends.ready, true);
    assert.equal(models.segmentation.ready, false);
    assert.equal(models.segmentation.have, 3);
    assert.equal(models.clv.ready, false);
    assert.deepEqual(r.data.items, []);
    assert.equal(r.data.freshness.forecast.trainedAt, null);

    const empty = await ctx.api("/ml/history/imports", { token: b.token });
    assert.equal(empty.data.coverage.sales, null);
    assert.equal(empty.data.coverage.models.forecasting.ready, false);
  });

  test("history import creates a sales import job and accepts nothing else", async () => {
    const body = {
      fileName: "old-sales.csv",
      fileType: "csv",
      fileSize: 120,
      fileHash: "a".repeat(64),
      expectedRows: 2,
      headers: ["Invoice", "Date", "Item", "Qty", "Amount"],
      mapping: { transactionId: "Invoice", transactionDate: "Date", productName: "Item", quantity: "Qty", lineTotal: "Amount" },
    };
    const r = await ctx.api("/ml/history/import", { method: "POST", token: a.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.importType, "sales");
    assert.equal(r.data.status, "uploading");
    const bad = await ctx.api("/ml/history/import", { method: "POST", token: a.token, body: { ...body, importType: "products" } });
    assert.equal(bad.status, 400);
    const list = await ctx.api("/ml/history/imports?coverage=0", { token: a.token });
    assert.equal(list.data.coverage, null);
    assert.equal(list.data.items[0].fileName, "old-sales.csv");
    // Another business cannot see it.
    assert.equal((await ctx.api("/ml/history/imports?coverage=0", { token: b.token })).data.total, 0);
  });

  test("ML settings are validated and need ml.manage to change", async () => {
    const get = await ctx.api("/ml/settings", { token: a.token });
    assert.equal(get.data.autoTrain, "weekly");
    assert.deepEqual(get.data.serviceLevels, [90, 95, 97.5, 99]);
    const put = await ctx.api("/ml/settings", { method: "PUT", token: a.token, body: { autoTrain: "daily", serviceLevelPct: 99, defaultLeadTimeDays: 10 } });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal(put.data.autoTrain, "daily");
    assert.equal(put.data.serviceLevelPct, 99);
    for (const body of [{ serviceLevelPct: 80 }, { defaultLeadTimeDays: 0 }, { autoTrain: "hourly" }, {}]) {
      assert.equal((await ctx.api("/ml/settings", { method: "PUT", token: a.token, body })).status, 400, JSON.stringify(body));
    }
    await ctx.api("/organizations/current/members", { method: "POST", token: a.token, body: { email: "p4-b@example.com", role: "staff" } });
    assert.equal((await ctx.api("/ml/settings", { method: "PUT", token: b.token, org: a.org, body: { autoTrain: "off" } })).status, 403);
  });

  test("dashboard summary has no invented numbers before training", async () => {
    const r = await ctx.api("/ml/dashboard-summary", { token: a.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.forecasting, null);
    assert.equal(r.data.customers, null);
    assert.equal(r.data.reorder.active, 0);
    assert.equal(r.data.trends.windowDays, 28);
  });

  test("scheduled retraining runs only when due and when sales were added", async () => {
    const { retrainDue } = await import("../services/ml/schedule.js");
    const { MlJob } = await import("../models/ml.js");
    const now = new Date("2025-06-01T00:00:00Z");
    const fresh = { forecast: { trainedAt: new Date("2025-05-20"), newSales: 4 }, customers: { trainedAt: null, newSales: null } };
    const due = (type, settings, freshness = fresh) => retrainDue({ orgId: a.org, type, settings, freshness, now });

    assert.match((await due("forecast", { autoTrain: "weekly" })).reason, /Never trained/);
    await MlJob.create({ id: "MLJ-P4-1", organizationId: a.org, type: "forecast", status: "done", createdAt: new Date("2025-05-20") });
    assert.equal((await due("forecast", { autoTrain: "weekly" })).due, true);
    assert.equal((await due("forecast", { autoTrain: "off" })).due, false);
    const noNew = { ...fresh, forecast: { trainedAt: new Date("2025-05-20"), newSales: 0 } };
    assert.match((await due("forecast", { autoTrain: "weekly" }, noNew)).reason, /No new sales/);
    await MlJob.create({ id: "MLJ-P4-2", organizationId: a.org, type: "forecast", status: "done", createdAt: new Date("2025-05-30") });
    assert.match((await due("forecast", { autoTrain: "weekly" })).reason, /recently/);
    assert.equal((await due("forecast", { autoTrain: "daily" })).due, true);
    await MlJob.create({ id: "MLJ-P4-3", organizationId: a.org, type: "forecast", status: "running", createdAt: new Date("2025-05-31T23:00:00Z") });
    assert.match((await due("forecast", { autoTrain: "daily" })).reason, /in progress/);
  });

  test("the daily job needs the cron secret and reports each business", async () => {
    assert.equal((await ctx.api("/ml/cron/daily")).status, 401);
    const r = await ctx.api("/ml/cron/daily", { headers: { Authorization: "Bearer cron-test-secret" } });
    assert.equal(r.status, 200);
    const mine = r.data.results.find((x) => x.orgId === a.org);
    assert.ok(mine);
    // The run left by the previous test has no work items, so it is closed and, being failed,
    // retrained straight away on the built-in models.
    const { MlJob } = await import("../models/ml.js");
    assert.equal((await MlJob.findOne({ id: "MLJ-P4-3" }).lean()).status, "failed");
    assert.deepEqual(mine.started, ["forecast"]);
    assert.ok(mine.skipped.customers, "customer models were never trained, so they are not started automatically");
    assert.ok(mine.reorder);
  });

  test("sales heatmap by weekday and hour, in the business time zone", async () => {
    const r = await ctx.api("/analytics/sales-heatmap?days=30", { token: a.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const h = r.data;
    assert.equal(h.hasTimes, true);
    assert.equal(h.to, "2025-05-12");
    // Only the May sale (Monday 2025-05-12, 11:00) is in the last 30 days.
    assert.equal(h.transactions, 1);
    const wide = (await ctx.api("/analytics/sales-heatmap?days=90", { token: a.token })).data;
    assert.equal(wide.peak.label, "Mon");
    assert.equal(wide.peak.hour, 10);
    assert.equal(wide.peak.revenue, 2000);
    assert.equal(wide.busiestDay.label, "Mon");
    assert.equal(wide.quietestDay.label, "Sun");
    const sunday = wide.weekdays.find((d) => d.label === "Sun");
    assert.equal(sunday.revenue, 100);
    assert.equal(sunday.days, 13); // Sundays in the 90 days to 2025-05-12
    assert.equal((await ctx.api("/analytics/sales-heatmap?days=7", { token: a.token })).status, 400);
    assert.equal((await ctx.api("/analytics/sales-heatmap", { token: b.token })).data.status, "no_data");
  });

  test("imported sales without times are not shown as midnight sales", async () => {
    const { Transaction } = await import("../models/schemas.js");
    const midnight = (d) => new Date(Date.parse("2025-03-03T00:00:00Z") + d * DAY - 330 * 60000);
    await Transaction.insertMany(
      Array.from({ length: 10 }, (_, i) => ({ organizationId: b.org, id: `B${i}`, source: "csv_import", transactionDate: midnight(i), items: [], finalAmount: 10, netAmount: 10, inventoryImpact: "none" }))
    );
    const r = await ctx.api("/analytics/sales-heatmap?days=30", { token: b.token });
    assert.equal(r.data.hasTimes, false);
    assert.deepEqual(r.data.cells, []);
    assert.equal(r.data.calendar.length, 10);
  });

  test("customer cohorts by first purchase month", async () => {
    const r = await ctx.api("/analytics/cohorts?months=6", { token: a.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const c = r.data;
    assert.equal(c.lastMonth, "2025-05");
    assert.equal(c.newCustomers, 3);
    const march = c.cohorts.find((x) => x.cohort === "2025-03");
    assert.equal(march.customers, 2);
    assert.deepEqual(march.retention, [100, 50, 50]);
    assert.deepEqual(march.revenue, [200, 300, 50]); // the cancelled May sale is not counted
    const april = c.cohorts.find((x) => x.cohort === "2025-04");
    assert.deepEqual(april.retention, [100, 0]);
    assert.equal(c.average[1].retentionPct, 33.33); // 1 of 3 customers came back the next month
    assert.equal(c.average[2].customers, 2); // only March has reached its third month
    assert.equal((await ctx.api("/analytics/cohorts?months=5", { token: a.token })).status, 400);
  });
});
