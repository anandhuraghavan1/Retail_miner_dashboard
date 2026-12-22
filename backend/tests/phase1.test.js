import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { registerWithBusiness, startTestServer } from "./helpers.js";
import { hashPassword } from "../utils/auth.js";

let ctx;


// A RetailMiner 1.x database: records without organizationId, global unique SKU index, one manager.
async function seedLegacy(uri) {
  const conn = await mongoose.createConnection(uri).asPromise();
  const db = conn.db;
  await db.collection("products").createIndex({ sku: 1 }, { unique: true, name: "sku_1" });
  await db.collection("products").createIndex({ barcode: 1 }, { unique: true, name: "barcode_1" });
  await db.collection("products").insertMany([
    { id: "PRD-1001", sku: "RM-GRN-001", barcode: "8901000000011", name: "Legacy Rice", category: "Rice", price: 100, expectedWeightGrams: 1000, stock: 50, reorderPoint: 10 },
    { id: "PRD-1002", sku: "RM-GRN-002", barcode: "8901000000028", name: "Legacy Dal", category: "Pulses", price: 150, expectedWeightGrams: 1000, stock: 20, reorderPoint: 10 },
  ]);
  await db.collection("customers").insertOne({ id: "CUST-1", name: "Legacy Customer" });
  await db.collection("smartbaskets").insertOne({ deviceId: "BSK-LEGACY-1", connectionStatus: "Online", availability: "Occupied", logs: [] });
  await db.collection("shoppingsessions").insertOne({
    sessionId: "SES-LEGACY-1",
    customerId: "CUST-1",
    basketId: "BSK-LEGACY-1",
    items: [{ productId: "PRD-1001", sku: "RM-GRN-001", name: "Legacy Rice", qty: 3, price: 100 }],
    verificationStatus: "Verified",
    paymentStatus: "Unpaid",
    sessionStatus: "Ready for checkout",
  });
  await db.collection("transactions").insertOne({
    id: "TXN-OLD-1",
    customerId: "CUST-1",
    items: [{ sku: "RM-GRN-001", qty: 1, price: 100 }],
    finalAmount: 105,
    paymentStatus: "Completed",
    timestamp: "2026-12-01T10:00:00.000Z",
  });
  await db.collection("storesettings").insertOne({ id: "STORE-DEFAULT", storeName: "Legacy Flagship Store" });
  await db.collection("managerusers").insertMany([
    { id: "MGR-101", name: "First Manager", email: "first@legacy.example", passwordHash: hashPassword("legacy-pass"), createdAt: new Date("2025-01-01") },
    { id: "MGR-102", name: "Second Manager", email: "second@legacy.example", passwordHash: hashPassword("legacy-pass"), createdAt: new Date("2025-02-01") },
  ]);
  await conn.close();
}

before(async () => {
  ctx = await startTestServer({ beforeApp: seedLegacy });
});
after(async () => ctx.stop());

describe("legacy migration", () => {
  let first;

  test("1.x users log in to a migrated workspace that holds their data", async () => {
    const login = await ctx.api("/auth/login", { method: "POST", body: { email: "first@legacy.example", password: "legacy-pass" } });
    assert.equal(login.status, 200);
    assert.equal(login.data.workspaces.length, 1);
    const ws = login.data.workspaces[0];
    assert.equal(ws.name, "Legacy Flagship Store");
    assert.equal(ws.role, "owner");
    assert.equal(ws.containsSampleData, true);
    assert.equal(ws.modules.smartShopping, true);
    first = { token: login.data.token, org: ws.id };

    const products = await ctx.api("/products", { token: first.token });
    assert.equal(products.status, 200);
    assert.deepEqual(products.data.map((p) => p.sku).sort(), ["RM-GRN-001", "RM-GRN-002"]);


    const second = await ctx.api("/auth/login", { method: "POST", body: { email: "second@legacy.example", password: "legacy-pass" } });
    assert.equal(second.data.workspaces[0].role, "manager");
  });

  test("migration tagged every record and dropped the global SKU index", async () => {
    const db = mongoose.connection.db;
    for (const c of ["products", "customers", "smartbaskets", "shoppingsessions", "transactions", "storesettings"]) {
      assert.equal(await db.collection(c).countDocuments({ organizationId: { $exists: false } }), 0, c);
    }
    const txn = await db.collection("transactions").findOne({ id: "TXN-OLD-1" });
    assert.equal(txn.source, "smart_basket");
    assert.ok(txn.transactionDate instanceof Date);
    const names = (await db.collection("products").indexes()).map((i) => i.name);
    assert.ok(!names.includes("sku_1"));
    assert.ok(!names.includes("barcode_1"));
  });

  test("running the migration again changes nothing", async () => {
    const { runTenancyMigration } = await import("../services/migration.js");
    const again = await runTenancyMigration();
    assert.equal(again.skipped, true);
    assert.equal(await mongoose.connection.db.collection("organizations").countDocuments(), 1);
  });

  test("smart basket checkout with a device key deducts stock exactly once", async () => {
    const key = await ctx.api("/organizations/current/device-key", { method: "POST", token: first.token });
    assert.equal(key.status, 201);
    const headers = { "X-Device-Key": key.data.deviceKey };
    const [a, b] = await Promise.all([
      ctx.api("/sessions/SES-LEGACY-1/checkout", { method: "POST", headers, body: { paymentMethod: "UPI" } }),
      ctx.api("/sessions/SES-LEGACY-1/checkout", { method: "POST", headers, body: { paymentMethod: "UPI" } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    const stock = await mongoose.connection.db.collection("products").findOne({ sku: "RM-GRN-001" });
    assert.equal(stock.stock, 47);
  });

  test("a wrong device key is refused", async () => {
    const r = await ctx.api("/sessions/start", { method: "POST", headers: { "X-Device-Key": "rmdk_nope" }, body: { customerId: "CUST-1", basketId: "BSK-LEGACY-1" } });
    assert.equal(r.status, 401);
  });
});

describe("tenant isolation", () => {
  let a;
  let b;
  let aProduct;

  before(async () => {
    a = await registerWithBusiness(ctx.api, "owner-a@example.com", { name: "Shop A" });
    b = await registerWithBusiness(ctx.api, "owner-b@example.com", { name: "Shop B" });
  });

  test("data APIs require a signed-in user", async () => {
    for (const path of ["/products", "/transactions", "/customers", "/overview", "/settings", "/import-jobs"]) {
      const r = await ctx.api(path);
      assert.equal(r.status, 401, path);
    }
  });

  test("a new account must create its business first", async () => {
    // Public sign-up was removed; an administrator creates the account, then the user signs in.
    const { ManagerUser } = await import("../models/schemas.js");
    const { hashPassword } = await import("../utils/auth.js");
    const { genId } = await import("../services/ids.js");
    await ManagerUser.create({ id: genId("USR"), name: "New", email: "new@example.com", passwordHash: hashPassword("long-enough-1") });
    const reg = await ctx.api("/auth/login", { method: "POST", body: { email: "new@example.com", password: "long-enough-1" } });
    assert.equal(reg.data.needsOnboarding, true);
    const r = await ctx.api("/products", { token: reg.data.token });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, "ONBOARDING_REQUIRED");
  });

  test("two businesses can use the same SKU and only see their own", async () => {
    const pa = await ctx.api("/products", { method: "POST", token: a.token, body: { name: "Rice A", sku: "SKU-1", category: "Rice", price: 50 } });
    const pb = await ctx.api("/products", { method: "POST", token: b.token, body: { name: "Rice B", sku: "SKU-1", category: "Rice", price: 60 } });
    assert.equal(pa.status, 201);
    assert.equal(pb.status, 201);
    aProduct = pa.data;
    const listB = await ctx.api("/products", { token: b.token });
    assert.deepEqual(listB.data.map((p) => p.name), ["Rice B"]);
  });

  test("another business's records cannot be read or changed by ID", async () => {
    assert.equal((await ctx.api(`/products/${aProduct.id}`, { token: b.token })).status, 404);
    const put = await ctx.api(`/products/${aProduct.id}`, { method: "PUT", token: b.token, body: { price: 1 } });
    assert.equal(put.status, 404);
    const del = await ctx.api(`/products/${aProduct.id}`, { method: "DELETE", token: b.token });
    assert.equal(del.status, 404);
    const stillThere = await ctx.api(`/products/${aProduct.id}`, { token: a.token });
    assert.equal(stillThere.data.price, 50);
  });

  test("a forged X-Organization-Id is refused", async () => {
    const r = await ctx.api("/products", { token: b.token, org: a.org });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, "FORBIDDEN_ORG");
    const br = await ctx.api("/products", { token: b.token, branch: a.branch });
    assert.equal(br.status, 403);
  });

  test("invited staff get only staff permissions", async () => {
    const inv = await ctx.api("/organizations/current/members", { method: "POST", token: a.token, body: { email: "owner-b@example.com", role: "staff" } });
    assert.equal(inv.status, 201);
    const me = await ctx.api("/auth/me", { token: b.token });
    assert.equal(me.data.workspaces.length, 2);
    assert.equal((await ctx.api("/products", { token: b.token, org: a.org })).status, 200);
    assert.equal(
      (await ctx.api("/products", { method: "POST", token: b.token, org: a.org, body: { name: "X", sku: "S2", category: "C", price: 1 } })).status,
      403
    );
    assert.equal((await ctx.api("/customers", { token: b.token, org: a.org })).status, 403);
    assert.equal((await ctx.api("/organizations/current/members", { token: b.token, org: a.org })).status, 403);
  });

  test("the last owner cannot be removed or demoted", async () => {
    const members = await ctx.api("/organizations/current/members", { token: a.token });
    const owner = members.data.find((m) => m.role === "owner");
    const r = await ctx.api(`/organizations/current/members/${owner.id}`, { method: "PUT", token: a.token, body: { role: "manager" } });
    assert.equal(r.status, 400);
    assert.equal(r.data.code, "LAST_OWNER");
  });

  test("disabled modules are enforced on the server", async () => {
    const r = await ctx.api("/smart-baskets", { token: a.token });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, "MODULE_DISABLED");
  });

  test("a new business sees no fabricated metrics", async () => {
    const o = await ctx.api("/overview", { token: a.token });
    assert.equal(o.status, 200);
    assert.equal(o.data.hasSalesData, false);
    assert.equal(o.data.kpis.todaysRevenue, 0);
    assert.equal(o.data.kpis.revenueChangePct, null);
    assert.deepEqual(o.data.salesSeriesByRange.Weekly, []);
  });

  test("onboarding can be completed and is audited", async () => {
    const r = await ctx.api("/organizations/current", { method: "PUT", token: a.token, body: { onboarding: { status: "completed", dataImportChoice: "skip", step: 4 } } });
    assert.equal(r.data.organization.onboarding.status, "completed");
    const logs = await ctx.api("/organizations/current/audit-logs", { token: a.token });
    assert.ok(logs.data.items.some((l) => l.action === "organization.created"));
  });
});
