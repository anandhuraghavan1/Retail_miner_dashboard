// Emerging trends, intelligent reorder alerts and the purchase order approval workflow.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { registerWithBusiness, startTestServer } from "./helpers.js";
import { assess } from "../services/ml/reorder.js";
import { classify } from "../services/ml/trends.js";

describe("rules", () => {
  test("severity follows inventory position against lead-time demand and the reorder point", () => {
    const base = { reserved: 0, incoming: 0, leadDemand: 70, safety: 9, lowDemand: 70 };
    assert.equal(assess({ ...base, stock: 0 }).severity, "critical"); // nothing to sell
    assert.equal(assess({ ...base, stock: 30 }).severity, "critical"); // < half the lead-time demand
    assert.equal(assess({ ...base, stock: 60 }).severity, "high"); // runs out before an order arrives
    assert.equal(assess({ ...base, stock: 75 }).severity, "medium"); // inside safety stock
    assert.equal(assess({ ...base, stock: 120 }).severity, "low"); // reaches ROP within a week
    assert.equal(assess({ ...base, stock: 500 }).severity, null);
    // IP = available + incoming - reserved
    const r = assess({ ...base, stock: 40, incoming: 100, reserved: 10 });
    assert.equal(r.ip, 130);
    assert.equal(r.rop, 79);
    assert.equal(r.severity, "low");
    // Reserved stock that leaves nothing to sell is critical even with incoming stock.
    assert.equal(assess({ ...base, stock: 10, reserved: 10, incoming: 500 }).severity, "critical");
  });

  test("trends need a large and statistically clear change", () => {
    assert.equal(classify({ recentLines: 60, previousLines: 30, recentUnits: 60, previousUnits: 30 }).trend, "emerging");
    assert.equal(classify({ recentLines: 6, previousLines: 4, recentUnits: 6, previousUnits: 4 }).trend, "stable"); // +50% but noise
    assert.equal(classify({ recentLines: 33, previousLines: 30, recentUnits: 33, previousUnits: 30 }).trend, "stable"); // small change
    assert.equal(classify({ recentLines: 10, previousLines: 40, recentUnits: 10, previousUnits: 40 }).trend, "declining");
    assert.equal(classify({ recentLines: 8, previousLines: 0, recentUnits: 8, previousUnits: 0 }).trend, "new");
  });
});

describe("trends, reorder alerts and purchase orders", () => {
  let ctx;
  let a;
  let b;

  before(async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    ctx = await startTestServer();
    a = await registerWithBusiness(ctx.api, "inv-a@example.com", { name: "Inventory Mart" });
    b = await registerWithBusiness(ctx.api, "inv-b@example.com", { name: "Other Mart" });
    const { Product, Transaction } = await import("../models/schemas.js");
    const { MlForecast } = await import("../models/ml.js");

    await Product.insertMany([
      { organizationId: a.org, id: "P-MILK", sku: "MILK", name: "Milk 1L", category: "Dairy", price: 60, unit: "pack", stock: 30, costPrice: 50 },
      { organizationId: a.org, id: "P-BREAD", sku: "BREAD", name: "Bread", category: "Bakery", price: 45, unit: "pcs", stock: 75, costPrice: 35 },
      { organizationId: a.org, id: "P-RICE", sku: "RICE", name: "Rice 5kg", category: "Staples", price: 385, unit: "bag", stock: 500 },
      { organizationId: a.org, id: "P-OLD", sku: "OLD", name: "Old Snack", category: "Snacks", price: 20, stock: 100 },
    ]);

    // 56 days of sales ending 2025-03-01: milk doubles in the last 28 days, the old snack fades.
    const end = Date.UTC(2025, 2, 1, 6);
    const docs = [];
    for (let d = 55; d >= 0; d--) {
      const recent = d < 28;
      const items = [{ sku: "MILK", name: "Milk 1L", qty: recent ? 4 : 2, price: 60 }, { sku: "RICE", name: "Rice 5kg", qty: 1, price: 385 }];
      if (recent ? d % 4 === 0 : true) items.push({ sku: "OLD", name: "Old Snack", qty: 1, price: 20 });
      // Two orders a day of milk in the recent window, one before, so the lines double too.
      const orders = recent ? [items, [{ sku: "MILK", name: "Milk 1L", qty: 4, price: 60 }]] : [items];
      orders.forEach((its, k) => {
        const total = its.reduce((s, i) => s + i.qty * i.price, 0);
        docs.push({ organizationId: a.org, id: `T${d}-${k}`, source: "csv_import", transactionDate: new Date(end - d * 86400000), items: its, finalAmount: total, netAmount: total, inventoryImpact: "none" });
      });
    }
    await Transaction.insertMany(docs);

    // Forecasts as the ML service would have produced them: 10 a day, backtest RMSE 2, from today.
    const today = new Date().toISOString().slice(0, 10);
    const fc = (key, name) => ({
      organizationId: a.org,
      jobId: "MLJ-T",
      level: "product",
      key,
      name,
      status: "ready",
      bestModel: "prophet",
      metrics: { prophet: { mae: 1.5, rmse: 2, wape: 15, mape: null } },
      forecastStart: today,
      forecasts: { prophet: { mean: Array(90).fill(10), lower: Array(90).fill(7), upper: Array(90).fill(13) } },
      growthPct: 20,
      next30Forecast: 300,
      dataThrough: today,
      generatedAt: new Date(),
    });
    await MlForecast.insertMany([fc("MILK", "Milk 1L"), fc("BREAD", "Bread"), fc("RICE", "Rice 5kg")]);
  });

  after(async () => {
    await ctx?.stop();
  });

  test("emerging and declining products come from real sales", async () => {
    const r = await ctx.api("/ml/trends?window=28", { token: a.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.anchorDate, "2025-03-01");
    const milk = r.data.items.find((i) => i.key === "MILK");
    assert.equal(milk.trend, "emerging");
    assert.equal(milk.changePct, 300); // 2/day -> 8/day
    assert.equal(milk.forecastAgrees, true);
    assert.equal(r.data.items.find((i) => i.key === "OLD").trend, "declining");
    assert.equal(r.data.items.find((i) => i.key === "RICE"), undefined); // stable is hidden by default
    assert.equal(r.data.summary.stable, 1);
    const cat = await ctx.api("/ml/trends?level=category&trend=emerging", { token: a.token });
    assert.deepEqual(cat.data.items.map((i) => i.key), ["Dairy"]);
    assert.equal((await ctx.api("/ml/trends?window=10", { token: a.token })).status, 400);
    const other = await ctx.api("/ml/trends", { token: b.token });
    assert.equal(other.data.status, "no_data");
  });

  let critical;
  test("alerts use the forecast, are ranked by severity and are not duplicated", async () => {
    const r = await ctx.api("/ml/reorder-alerts", { token: a.token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.items.map((i) => [i.sku, i.severity]), [["MILK", "critical"], ["BREAD", "medium"]]);
    critical = r.data.items[0];
    assert.equal(critical.leadTimeDays, 7);
    assert.equal(critical.leadTimeAssumed, true);
    assert.equal(critical.leadTimeDemand, 70);
    assert.equal(critical.safetyStock, 8.7); // 1.645 x 2 x sqrt(7)
    assert.equal(critical.reorderPoint, 78.7);
    assert.equal(critical.inventoryPosition, 30);
    assert.equal(critical.recommendedQty, Math.ceil(78.7 + 140 - 30)); // ROP + 14 days review - IP
    assert.equal(critical.estimatedCost, 189 * 50);
    assert.equal(r.data.summary.critical, 1);

    await ctx.api("/ml/reorder-alerts/evaluate", { method: "POST", token: a.token });
    const again = await ctx.api("/ml/reorder-alerts", { token: a.token });
    assert.equal(again.data.total, 2);
    assert.equal(again.data.items[0].id, critical.id);

    // Other businesses see nothing and cannot act on these alerts.
    assert.equal((await ctx.api("/ml/reorder-alerts", { token: b.token })).data.total, 0);
    assert.equal((await ctx.api(`/ml/reorder-alerts/${critical.id}/acknowledge`, { method: "POST", token: b.token })).status, 404);
    // A critical alert also appears under Notifications.
    const notes = await ctx.api("/alerts", { token: a.token });
    assert.ok(notes.data.some((n) => n.title === "Reorder Milk 1L" && n.severity === "Critical"));
  });

  test("acknowledge and dismiss; a dismissed alert stays away unless it gets worse", async () => {
    const list = await ctx.api("/ml/reorder-alerts", { token: a.token });
    const medium = list.data.items.find((i) => i.sku === "BREAD");
    const ack = await ctx.api(`/ml/reorder-alerts/${critical.id}/acknowledge`, { method: "POST", token: a.token });
    assert.equal(ack.data.status, "acknowledged");
    const dis = await ctx.api(`/ml/reorder-alerts/${medium.id}/dismiss`, { method: "POST", token: a.token, body: { reason: "Supplier delivers daily" } });
    assert.equal(dis.data.status, "dismissed");
    await ctx.api("/ml/reorder-alerts/evaluate", { method: "POST", token: a.token });
    let after1 = await ctx.api("/ml/reorder-alerts", { token: a.token });
    assert.deepEqual(after1.data.items.map((i) => i.sku), ["MILK"]);

    const { Product } = await import("../models/schemas.js");
    await Product.updateOne({ organizationId: a.org, sku: "BREAD" }, { stock: 20 }); // now critical
    await ctx.api("/ml/reorder-alerts/evaluate", { method: "POST", token: a.token });
    after1 = await ctx.api("/ml/reorder-alerts", { token: a.token });
    assert.deepEqual(after1.data.items.map((i) => [i.sku, i.severity]).sort(), [["BREAD", "critical"], ["MILK", "critical"]]);
  });

  test("an alert becomes a draft order; approval and receipt are separate steps", async () => {
    const { Product, StockMovement } = await import("../models/schemas.js");
    const made = await ctx.api("/ml/reorder-alerts/purchase-orders", { method: "POST", token: a.token, body: { alerts: [{ id: critical.id, qty: 200 }] } });
    assert.equal(made.status, 201);
    const poNumber = made.data.orders[0].poNumber;
    let po = await ctx.api(`/purchase-orders/${poNumber}`, { token: a.token });
    assert.equal(po.data.status, "Draft");
    assert.equal(po.data.lines[0].qty, 200);
    assert.equal(po.data.totalAmount, 200 * 50);
    // Drafting buys nothing.
    assert.equal((await Product.findOne({ organizationId: a.org, sku: "MILK" }).lean()).stock, 30);
    let alerts = await ctx.api("/ml/reorder-alerts", { token: a.token });
    assert.equal(alerts.data.items.find((i) => i.id === critical.id).status, "ordered");
    // The same alert cannot be ordered twice.
    assert.equal((await ctx.api("/ml/reorder-alerts/purchase-orders", { method: "POST", token: a.token, body: { alerts: [{ id: critical.id }] } })).status, 400);

    // Staff may not approve; receipt before approval is refused.
    const inv = await ctx.api("/organizations/current/members", { method: "POST", token: a.token, body: { email: "inv-b@example.com", role: "staff" } });
    assert.equal(inv.status, 201);
    assert.equal((await ctx.api(`/purchase-orders/${poNumber}/approve`, { method: "POST", token: b.token, org: a.org })).status, 403);
    assert.equal((await ctx.api(`/purchase-orders/${poNumber}/receive`, { method: "POST", token: a.token })).status, 409);

    // Draft quantities can be edited before approval.
    po = await ctx.api(`/purchase-orders/${poNumber}/lines`, { method: "PUT", token: a.token, body: { lines: [{ sku: "MILK", qty: 150 }] } });
    assert.equal(po.data.lines[0].qty, 150);

    po = await ctx.api(`/purchase-orders/${poNumber}/approve`, { method: "POST", token: a.token });
    assert.equal(po.data.status, "Approved");
    assert.equal((await ctx.api(`/purchase-orders/${poNumber}/approve`, { method: "POST", token: a.token })).status, 409);
    alerts = await ctx.api("/ml/reorder-alerts", { token: a.token });
    assert.equal(alerts.data.items.find((i) => i.id === critical.id).incoming, 150); // approved = incoming

    po = await ctx.api(`/purchase-orders/${poNumber}/receive`, { method: "POST", token: b.token, org: a.org }); // staff can receive goods
    assert.equal(po.data.status, "Received");
    assert.equal((await Product.findOne({ organizationId: a.org, sku: "MILK" }).lean()).stock, 180);
    const mov = await StockMovement.findOne({ organizationId: a.org, sku: "MILK", reference: `Purchase Order ${poNumber}` }).lean();
    assert.equal(mov.qtyChange, 150);
    alerts = await ctx.api("/ml/reorder-alerts?status=resolved", { token: a.token });
    assert.ok(alerts.data.items.some((i) => i.id === critical.id));

    const listing = await ctx.api("/purchase-orders/list?status=Received", { token: a.token });
    assert.equal(listing.data.total, 1);
    assert.equal(listing.data.counts.Received, 1);
    assert.equal((await ctx.api(`/purchase-orders/${poNumber}`, { token: b.token })).status, 404); // b's own workspace
  });

  test("the quick reorder button only drafts an order", async () => {
    const { Product } = await import("../models/schemas.js");
    const r = await ctx.api("/inventory/reorder", { method: "POST", token: a.token, body: { sku: "RICE", orderQty: 40 } });
    assert.equal(r.status, 201);
    assert.equal(r.data.purchaseOrder.status, "Draft");
    assert.equal((await Product.findOne({ organizationId: a.org, sku: "RICE" }).lean()).stock, 500);
    const cancel = await ctx.api(`/purchase-orders/${r.data.purchaseOrder.poNumber}/cancel`, { method: "POST", token: a.token });
    assert.equal(cancel.data.status, "Cancelled");
  });

  test("the scheduled check needs the cron secret", async () => {
    assert.equal((await ctx.api("/ml/cron/reorder-check")).status, 401);
    assert.equal((await ctx.api("/ml/cron/reorder-check", { headers: { Authorization: "Bearer wrong-secret-xxxxx" } })).status, 401);
    const ok = await ctx.api("/ml/cron/reorder-check", { headers: { Authorization: "Bearer cron-test-secret" } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.businesses, 1);
  });
});
