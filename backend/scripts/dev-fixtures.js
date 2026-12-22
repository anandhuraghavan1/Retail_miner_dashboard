// LOCAL DEVELOPMENT ONLY. Used by dev-memory.js when DEV_FIXTURES=ml, against the throwaway
// in-memory database. Creates a sign-in and ~14 months of synthetic daily sales so the ML pages can
// be exercised end to end. Never runs against a real database and is never shown as real data.
import { Customer, Product, Supplier, Transaction, ManagerUser } from "../models/schemas.js";
import { hashPassword } from "../utils/auth.js";
import { genId } from "../services/ids.js";

export const DEV_LOGIN = { email: "dev@retailminer.test", password: "DevPass123" };

const PRODUCTS = [
  ["RICE-5", "Sona Masoori Rice 5kg", "Staples", 385, 6, "bag"],
  ["ATTA-5", "Whole Wheat Atta 5kg", "Staples", 285, 4, "bag"],
  ["DAL-1", "Toor Dal 1kg", "Staples", 170, 5, "pack"],
  ["MILK-1", "Toned Milk 1L", "Dairy", 62, 30, "pack"],
  ["CURD-4", "Curd 400g", "Dairy", 45, 12, "pack"],
  ["BREAD-4", "Bread 400g", "Bakery", 45, 14, "pcs"],
  ["CHIPS-1", "Banana Chips 200g", "Snacks", 89, 5, "pack"],
  ["SWEET-1", "Kaju Katli 250g", "Sweets", 320, 1, "box"],
  ["SAFFRON", "Saffron 1g", "Spices", 300, 0.05, "pcs"],
];

export async function loadDevFixtures(port) {
  if (await ManagerUser.exists({ email: DEV_LOGIN.email })) return;
  await ManagerUser.create({ id: genId("USR"), name: "Dev Manager", email: DEV_LOGIN.email, passwordHash: hashPassword(DEV_LOGIN.password) });
  const base = `http://127.0.0.1:${port}/api`;
  const login = await (await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(DEV_LOGIN) })).json();
  const created = await (
    await fetch(`${base}/organizations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${login.token}` },
      body: JSON.stringify({
        name: "Dev Fresh Mart",
        businessType: "Supermarket",
        ownerName: "Dev",
        email: "owner@devmart.test",
        phone: "9845000000",
        address: { line1: "1 Test Road", city: "Kochi", state: "Kerala", postalCode: "682001" },
        currency: "INR",
        timezone: "Asia/Kolkata",
        financialYearStartMonth: 4,
        modules: { retailIntelligence: true, retailOperations: true, smartShopping: false },
        branches: [{ name: "Main", city: "Kochi" }],
      }),
    })
  ).json();
  const orgId = created.organization.id;

  await Supplier.create({ organizationId: orgId, id: "SUP-DEV-1", code: "AGRO", name: "Kerala Agro Traders", leadTimeDays: 5 });
  await Product.insertMany(
    PRODUCTS.map(([sku, name, category, price, perDay, unit]) => ({
      organizationId: orgId,
      id: genId("PRD"),
      sku,
      name,
      category,
      price,
      costPrice: Math.round(price * 0.8),
      unit,
      // Varied stock so every alert severity can appear.
      stock: Math.round(perDay * { Staples: 12, Dairy: 2, Bakery: 6, Snacks: 40, Sweets: 3, Spices: 200 }[category]),
      reorderPoint: 20,
      supplierId: category === "Staples" ? "SUP-DEV-1" : null,
    }))
  );

  // Weekly rhythm (weekend peak), gentle growth, a Diwali bump for sweets, pseudo-random noise.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const days = 420;
  const docs = [];
  for (let d = days; d >= 1; d--) {
    const ts = today - d * 86400000;
    const date = new Date(ts);
    const dow = (date.getUTCDay() + 6) % 7; // Monday = 0
    const weekly = [0.85, 0.9, 0.95, 1, 1.05, 1.35, 1.25][dow];
    const growth = 1 + (days - d) / days * 0.25;
    const items = [];
    for (const [sku, name, category, price, perDay, unit] of PRODUCTS) {
      let mean = perDay * weekly * growth;
      const m = date.getUTCMonth();
      if (category === "Sweets" && (m === 9 || m === 10)) mean *= 6; // festival season
      const qty = Math.round(mean * (0.7 + rand() * 0.6));
      if (qty > 0) items.push({ sku, name, qty, unit, price, lineTotal: qty * price });
    }
    if (!items.length) continue;
    const total = items.reduce((s, i) => s + i.lineTotal, 0);
    docs.push({ organizationId: orgId, id: genId("TXN"), source: "csv_import", transactionDate: new Date(ts + 11 * 3600000), items, subtotal: total, finalAmount: total, netAmount: total, inventoryImpact: "none" });
  }
  // Customers with distinct habits (regulars, occasional shoppers, lapsed) buying small baskets.
  const groups = [
    ["Regular", 30, 0.22, 3, false],
    ["Occasional", 70, 0.03, 1, false],
    ["Lapsed", 60, 0.07, 2, true],
  ];
  const customers = [];
  let n = 0;
  for (const [label, count, rate, size, lapses] of groups) {
    for (let i = 0; i < count; i++) {
      const id = `CUS-DEV-${++n}`;
      customers.push({ organizationId: orgId, id, name: `${label} Customer ${i + 1}`, phone: `90000${String(n).padStart(5, "0")}`, source: "csv_import" });
      const start = Math.floor(rand() * 200) + 200; // first visit 200-400 days ago
      const stop = lapses ? Math.max(1, start - 60 - Math.floor(rand() * 100)) : 1;
      for (let d = start; d >= stop; d--) {
        if (d !== start && rand() > rate) continue;
        const items = [];
        for (let k = 0; k < size; k++) {
          const [sku, name, , price, , unit] = PRODUCTS[Math.floor(rand() * (PRODUCTS.length - 1))];
          const qty = 1 + Math.floor(rand() * 2);
          items.push({ sku, name, qty, unit, price, lineTotal: qty * price });
        }
        const total = items.reduce((t, x) => t + x.lineTotal, 0);
        docs.push({ organizationId: orgId, id: genId("TXN"), customerId: id, source: "csv_import", transactionDate: new Date(today - d * 86400000 + 15 * 3600000), items, subtotal: total, finalAmount: total, netAmount: total, inventoryImpact: "none" });
      }
    }
  }
  await Customer.insertMany(customers);
  await Transaction.insertMany(docs);
  console.log(`Dev fixtures loaded: sign in as ${DEV_LOGIN.email} / ${DEV_LOGIN.password} (${days} days of synthetic sales, ${customers.length} customers).`);
}
