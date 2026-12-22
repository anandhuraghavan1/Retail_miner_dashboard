// Customer segmentation and CLV through /api/ml, against a stand-in ML service.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerWithBusiness, startTestServer } from "./helpers.js";

const KEY = "ml-test-key";

function startFakeMl() {
  const state = { submitted: null, status: "running" };
  const server = http.createServer((req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["x-ml-key"] !== KEY) return send(401, { detail: "bad key" });
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/v1/customers/jobs") {
        state.submitted = JSON.parse(raw);
        return send(202, { id: "cjob1", status: "queued", progress: { done: 0, total: 1 } });
      }
      if (req.url === "/v1/jobs/cjob1") return send(200, { id: "cjob1", status: state.status, progress: { done: state.status === "done" ? 1 : 0, total: 1 }, summary: { ready: 1 } });
      if (req.url === "/v1/jobs/cjob1/results") {
        const customerResults = state.submitted.customers.map((c, i) => ({
          ...c,
          cluster: c.orders > 3 ? 0 : 1,
          clusterName: c.orders > 3 ? "Best customers" : "New or occasional",
          r: 3,
          f: c.orders > 3 ? 5 : 1,
          m: 3,
          rfmSegment: c.orders > 3 ? "Loyal" : "New / Promising",
          pAlive: c.orders > 3 ? 0.9 : 0.4,
          expectedSpend: 100,
          purchases3m: 1,
          purchases6m: 2,
          purchases12m: 4,
          value3m: 100,
          value6m: 200,
          value12m: c.orders > 3 ? 1000 - i : 50,
        }));
        customerResults.push({ id: "CUST-FROM-ANOTHER-BUSINESS", value12m: 99999 }); // must be ignored
        return send(200, {
          job: { id: "cjob1", status: "done" },
          results: [
            {
              key: "customers",
              status: "ready",
              asOf: state.submitted.asOf,
              segmentation: { status: "ready", k: 2, silhouette: 0.61, silhouetteByK: { 2: 0.61, 3: 0.4 }, clusters: [{ cluster: 0, name: "Best customers", customers: 2 }] },
              clv: { status: "ready", totals: { "3m": 300, "6m": 600, "12m": 2049 }, validation: { holdoutDays: 60, totalErrorPct: 12.5 }, parameters: { bgnbd: { r: 1 } } },
              customerResults,
            },
          ],
        });
      }
      send(404, { detail: "Job not found." });
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}

describe("customer segmentation and CLV", () => {
  let ctx;
  let fake;
  let a;
  let b;

  before(async () => {
    fake = await startFakeMl();
    process.env.ML_SERVICE_URL = fake.url;
    process.env.ML_SERVICE_KEY = KEY;
    ctx = await startTestServer();
    a = await registerWithBusiness(ctx.api, "cust-a@example.com", { name: "Customer Mart" });
    b = await registerWithBusiness(ctx.api, "cust-b@example.com", { name: "Other Mart" });
    const { Customer, Product, Transaction } = await import("../models/schemas.js");
    await Customer.insertMany([
      { organizationId: a.org, id: "C1", name: "Asha", phone: "9800000001" },
      { organizationId: a.org, id: "C2", name: "Ravi", phone: "9800000002" },
      { organizationId: a.org, id: "C3", name: "Meera" },
    ]);
    await Product.create({ organizationId: a.org, id: "P1", sku: "RICE", name: "Rice", category: "Staples", price: 100, costPrice: 75 });
    const day = (d, h = 10) => new Date(Date.UTC(2025, 0, 1 + d, h));
    const sale = (id, customerId, d, amount, extra = {}) => ({
      organizationId: a.org,
      id,
      customerId,
      source: "csv_import",
      transactionDate: day(d),
      items: [{ sku: "RICE", name: "Rice", qty: amount / 100, price: 100 }],
      finalAmount: amount,
      netAmount: amount,
      inventoryImpact: "none",
      ...extra,
    });
    await Transaction.insertMany([
      // C1: five purchase days, two invoices on day 0 (one occasion), last on day 200.
      sale("T1", "C1", 0, 200),
      sale("T2", "C1", 0, 100, { transactionDate: day(0, 18) }),
      sale("T3", "C1", 50, 300),
      sale("T4", "C1", 100, 500),
      sale("T5", "C1", 150, 100),
      sale("T6", "C1", 200, 300),
      // C2: once on day 10, cancelled sale on day 250 is ignored.
      sale("T7", "C2", 10, 400),
      sale("T8", "C2", 250, 900, { saleStatus: "cancelled" }),
      // C3: twice; the last day with linked sales (day 260) is "now".
      sale("T9", "C3", 100, 200),
      sale("T10", "C3", 260, 600),
      // Unlinked sale: not part of customer analytics.
      sale("T11", null, 300, 1000),
    ]);
  });

  after(async () => {
    await ctx?.stop();
    fake?.server.close();
  });

  test("nothing before training", async () => {
    const r = await ctx.api("/ml/customer-segments", { token: a.token });
    assert.equal(r.status, 404);
    assert.equal(r.data.code, "ML_NO_MODEL");
  });

  test("training sends per-day purchase summaries without personal data", async () => {
    const r = await ctx.api("/ml/train", { method: "POST", token: a.token, body: { type: "customers" } });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    const sent = fake.state.submitted;
    assert.equal(sent.asOf, "2025-09-18"); // day 260
    const c1 = sent.customers.find((c) => c.id === "C1");
    assert.deepEqual(c1, { id: "C1", recencyDays: 60, orders: 5, revenue: 1500, frequency: 4, recency: 200, T: 260, monetary: 300 });
    const c2 = sent.customers.find((c) => c.id === "C2");
    assert.equal(c2.orders, 1);
    assert.equal(c2.monetary, 0);
    assert.equal(sent.customers.length, 3);
    assert.ok(!JSON.stringify(sent).includes("Asha") && !JSON.stringify(sent).includes("9800000001"));
    // History of 260 days: the last 60 are held out to check the model.
    assert.equal(sent.calibration.holdoutDays, 60);
    // Cut-off is day 200: C1 has 5 purchase days up to it, C3 one (day 100) and one held out.
    const cal = [...sent.calibration.customers].sort((x, y) => y.frequency - x.frequency || y.holdoutPurchases - x.holdoutPurchases);
    assert.deepEqual(cal, [
      { frequency: 4, recency: 200, T: 200, holdoutPurchases: 0 },
      { frequency: 0, recency: 0, T: 100, holdoutPurchases: 1 },
      { frequency: 0, recency: 0, T: 190, holdoutPurchases: 0 },
    ]);
    // A second run while one is active is refused.
    assert.equal((await ctx.api("/ml/train", { method: "POST", token: a.token, body: { type: "customers" } })).status, 409);
    // The forecast job type is independent.
    const st = await ctx.api("/ml/training/status?type=customers", { token: a.token });
    assert.equal(st.data.job.type, "customers");
  });

  test("results are stored per business and shown with names only to those allowed", async () => {
    fake.state.status = "done";
    const st = await ctx.api("/ml/training/status?type=customers", { token: a.token });
    assert.equal(st.data.job.status, "done");
    assert.equal(st.data.customers.total, 3); // the unknown id was dropped

    const seg = await ctx.api("/ml/customer-segments", { token: a.token });
    assert.equal(seg.status, 200);
    assert.equal(seg.data.segmentation.k, 2);
    assert.equal(seg.data.items[0].customerId, "C1");
    assert.equal(seg.data.items[0].name, "Asha");
    assert.ok(seg.data.rfmSegments.some((s) => s.segment === "Loyal" && s.customers === 1));
    const filtered = await ctx.api("/ml/customer-segments?cluster=New%20or%20occasional", { token: a.token });
    assert.equal(filtered.data.total, 2);

    // Customer records carry the segment and predicted value for the Customers pages.
    const { Customer } = await import("../models/schemas.js");
    const c1 = await Customer.findOne({ organizationId: a.org, id: "C1" }).lean();
    assert.equal(c1.segment, "Loyal");
    assert.equal(c1.predictedClv, 1000);
  });

  test("CLV is labelled as profit when cost prices are known", async () => {
    const r = await ctx.api("/ml/customer-clv?horizon=12m", { token: a.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.valueBasis, "margin");
    assert.equal(r.data.marginPct, 25); // cost 75 on price 100
    assert.equal(r.data.items[0].customerId, "C1");
    assert.equal(r.data.items[0].value, 250); // 1000 x 25%
    assert.equal(r.data.totalRevenue, 2049);
    assert.equal(r.data.clv.validation.totalErrorPct, 12.5);
    assert.equal(r.data.distribution.reduce((s, d) => s + d.customers, 0), 3);
    assert.equal((await ctx.api("/ml/customer-clv?horizon=24m", { token: a.token })).status, 400);
  });

  test("isolation and permissions", async () => {
    assert.equal((await ctx.api("/ml/customer-clv", { token: b.token })).status, 404);
    assert.equal((await ctx.api("/ml/train", { method: "POST", token: b.token, body: { type: "nope" } })).status, 400);
    // Staff (no analytics.view) cannot see customer models; ml.manage is needed to train.
    await ctx.api("/organizations/current/members", { method: "POST", token: a.token, body: { email: "cust-b@example.com", role: "staff" } });
    assert.equal((await ctx.api("/ml/customer-segments", { token: b.token, org: a.org })).status, 403);
    assert.equal((await ctx.api("/ml/train", { method: "POST", token: b.token, org: a.org, body: { type: "customers" } })).status, 403);
  });
});
