import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { registerWithBusiness, startTestServer } from "./helpers.js";
import { csvCell, parseDate, parseMoney, parseQuantity } from "../services/imports/parsers.js";
import { suggestMapping } from "../services/imports/mapping.js";

describe("parsers", () => {
  const tz = "Asia/Kolkata";
  const iso = (r) => r.value?.toISOString();

  test("Indian date formats are day-first and keep the business time zone", () => {
    assert.equal(iso(parseDate("05/01/2024", { timeZone: tz })), "2024-01-04T18:30:00.000Z");
    assert.equal(iso(parseDate("05-01-24 10:30", { timeZone: tz })), "2024-01-05T05:00:00.000Z");
    assert.equal(iso(parseDate("5.1.2024", { timeZone: tz })), "2024-01-04T18:30:00.000Z");
    assert.equal(iso(parseDate("05-Jan-2024 02:15 PM", { timeZone: tz })), "2024-01-05T08:45:00.000Z");
    assert.equal(iso(parseDate("2024-01-05", { timeZone: tz })), "2024-01-04T18:30:00.000Z");
    assert.equal(iso(parseDate("45296", { timeZone: tz })), "2024-01-04T18:30:00.000Z"); // Excel serial
  });

  test("invalid and ambiguous dates are rejected with a reason", () => {
    assert.match(parseDate("31/02/2024", { timeZone: tz }).error, /not a valid date/);
    assert.match(parseDate("01/13/2024", { timeZone: tz }).error, /MM\/DD\/YYYY/);
    assert.equal(iso(parseDate("01/13/2024", { timeZone: tz, format: "MDY" })), "2024-01-12T18:30:00.000Z");
    assert.match(parseDate("05/01/2099", { timeZone: tz }).error, /future/);
    assert.match(parseDate("yesterday", { timeZone: tz }).error, /not a valid date/);
  });

  test("INR amounts", () => {
    assert.equal(parseMoney("₹1,23,456.50").value, 123456.5);
    assert.equal(parseMoney("Rs. 1,234").value, 1234);
    assert.equal(parseMoney("INR 500").value, 500);
    assert.equal(parseMoney("(250.00)", { allowNegative: true }).value, -250);
    assert.match(parseMoney("(250.00)").error, /negative/);
    assert.match(parseMoney("12abc").error, /not a valid amount/);
  });

  test("decimal quantities with units", () => {
    assert.deepEqual(parseQuantity("1.5 kg"), { value: 1.5, unit: "kg" });
    assert.deepEqual(parseQuantity("500g"), { value: 500, unit: "g" });
    assert.match(parseQuantity("0").error, /greater than zero/);
    assert.match(parseQuantity("2 bananas").error, /unknown unit/);
  });

  test("exported cells cannot run as spreadsheet formulas", () => {
    assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
    assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
    assert.equal(csvCell("-12.5"), "-12.5");
    assert.equal(csvCell("+91 98450"), "'+91 98450");
  });

  test("column mapping understands common billing-software headers", () => {
    const { mapping } = suggestMapping("sales", ["Bill No", "Invoice Date", "Item Description", "Qty", "Rate", "Net Amount", "Item Code"]);
    assert.equal(mapping.transactionId, "Bill No");
    assert.equal(mapping.transactionDate, "Invoice Date");
    assert.equal(mapping.productName, "Item Description");
    assert.equal(mapping.quantity, "Qty");
    assert.equal(mapping.unitPrice, "Rate");
    assert.equal(mapping.lineTotal, "Net Amount");
    assert.equal(mapping.sku, "Item Code");
  });
});

describe("import pipeline", () => {
  let ctx;
  let a;
  let b;
  const headers = ["Bill No", "Bill Date", "Item Code", "Item Name", "Qty", "Unit", "Rate", "Net Amount", "Payment Mode"];
  const rows = [
    ["INV-1", "05/01/2024 10:00", "RICE-5", "Rice 5kg", "2", "pcs", "385", "770", "UPI"],
    ["INV-1", "05/01/2024 10:00", "DAL-1", "Toor Dal", "1.5", "kg", "160", "240", "UPI"],
    ["INV-2", "06/01/2024", "RICE-5", "Rice 5kg", "1", "pcs", "385", "385", ""],
    ["INV-3", "31/02/2024", "RICE-5", "Rice 5kg", "1", "pcs", "385", "385", "Cash"], // invalid date
    ["INV-4", "07/01/2024", "", '=HYPERLINK("http://evil")', "", "pcs", "10", "10", "Cash"], // missing qty
    ["INV-2", "06/01/2024", "RICE-5", "Rice 5kg", "1", "pcs", "385", "385", ""], // exact duplicate row
    ["RET-1", "08/01/2024", "RICE-5", "Rice 5kg", "-1", "pcs", "385", "-385", "Cash"], // return
    ["", "", "", "", "", "", "", "", ""], // empty row
  ];
  const mapping = {
    transactionId: "Bill No",
    transactionDate: "Bill Date",
    sku: "Item Code",
    productName: "Item Name",
    quantity: "Qty",
    unit: "Unit",
    unitPrice: "Rate",
    lineTotal: "Net Amount",
    paymentMethod: "Payment Mode",
  };
  const fileHash = crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");

  async function runImport(auth, { allowDuplicateFile = false } = {}) {
    const created = await ctx.api("/import-jobs", {
      method: "POST",
      ...auth,
      body: { importType: "sales", fileType: "csv", fileName: "sales.csv", fileHash, fileSize: 1000, expectedRows: rows.length, headers, mapping, allowDuplicateFile },
    });
    if (created.status !== 201) return { created };
    const id = created.data.id;
    // Two chunks, the second sent twice to prove re-sending is harmless.
    await ctx.api(`/import-jobs/${id}/rows`, { method: "POST", ...auth, body: { startRow: 1, rows: rows.slice(0, 4) } });
    await ctx.api(`/import-jobs/${id}/rows`, { method: "POST", ...auth, body: { startRow: 5, rows: rows.slice(4) } });
    await ctx.api(`/import-jobs/${id}/rows`, { method: "POST", ...auth, body: { startRow: 5, rows: rows.slice(4) } });
    const validated = await ctx.api(`/import-jobs/${id}/validate`, { method: "POST", ...auth });
    let result;
    for (let i = 0; i < 20; i++) {
      result = await ctx.api(`/import-jobs/${id}/process`, { method: "POST", ...auth });
      if (result.data.done) break;
    }
    return { id, created, validated, result };
  }

  before(async () => {
    ctx = await startTestServer();
    a = await registerWithBusiness(ctx.api, "importer@example.com", { name: "Importer Mart" });
    b = await registerWithBusiness(ctx.api, "other@example.com", { name: "Other Mart" });
    // Rice already exists with stock 10 and unit pcs; dal will be created by the import.
    await ctx.api("/products", { method: "POST", token: a.token, body: { name: "Rice 5kg", sku: "RICE-5", category: "Rice", price: 385, stock: 10, unit: "pcs" } });
  });
  after(async () => ctx.stop());

  let first;
  test("validates, groups invoices and commits", async () => {
    first = await runImport({ token: a.token });
    assert.equal(first.created.status, 201);
    const c = first.validated.data.counts;
    assert.equal(c.received, rows.length);
    assert.equal(c.rejected, 2);
    assert.equal(c.duplicate, 1);
    assert.equal(c.skipped, 1);
    assert.equal(first.result.data.done, true);
    assert.equal(first.result.data.status, "completed_with_errors");
    assert.equal(first.result.data.summary.invoices, 3); // INV-1, INV-2, RET-1
    assert.equal(first.result.data.summary.productsCreated, 1);
  });

  test("imported invoices keep their dates, lines and source", async () => {
    const txns = await ctx.api("/transactions", { token: a.token });
    const inv1 = txns.data.find((t) => t.externalInvoiceId === "INV-1");
    assert.equal(inv1.items.length, 2);
    assert.equal(inv1.netAmount, 1010);
    assert.equal(inv1.source, "csv_import");
    assert.equal(inv1.inventoryImpact, "none");
    assert.equal(new Date(inv1.transactionDate).toISOString(), "2024-01-05T04:30:00.000Z");
    assert.equal(inv1.items.find((i) => i.sku === "DAL-1").qty, 1.5);
    const inv2 = txns.data.find((t) => t.externalInvoiceId === "INV-2");
    assert.equal(inv2.paymentMethod, null); // never assumed
    assert.equal(inv2.paymentStatus, null);
    const ret = txns.data.find((t) => t.externalInvoiceId === "RET-1");
    assert.equal(ret.type, "return");
    assert.equal(ret.netAmount, 385);
  });

  test("historical sales do not change current stock", async () => {
    const products = await ctx.api("/products", { token: a.token });
    assert.equal(products.data.find((p) => p.sku === "RICE-5").stock, 10);
    assert.equal(products.data.find((p) => p.sku === "DAL-1").stock, 0);
  });

  test("the overview charts imported history with empty days shown as zero", async () => {
    const o = await ctx.api("/overview", { token: a.token });
    assert.equal(o.data.hasSalesData, true);
    assert.equal(new Date(o.data.latestSaleDate).toISOString(), "2024-01-05T18:30:00.000Z"); // 06/01/2024 00:00 IST
    const weekly = o.data.salesSeriesByRange.Weekly;
    assert.equal(weekly.length, 7);
    assert.deepEqual(weekly.slice(-2).map((d) => d.current), [1010, 385]);
    assert.ok(weekly.slice(0, 5).every((d) => d.current === 0 && d.txns === 0));
    assert.equal(o.data.salesSeriesByRange.Daily.length, 24);
    const rice = o.data.topProducts.find((p) => p.sku === "RICE-5");
    assert.equal(rice.revenue, 1155); // actual line totals, not qty x current price
  });

  test("the error report lists rejected rows and neutralises formulas", async () => {
    const r = await ctx.api(`/import-jobs/${first.id}/error-report`, { token: a.token });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/csv/);
    const text = String(r.data);
    assert.match(text, /31\/02\/2024/);
    assert.match(text, /'=HYPERLINK/);
    assert.doesNotMatch(text, /,=HYPERLINK/);
  });

  test("uploading the same file again is flagged, and forcing it adds no duplicates", async () => {
    const again = await runImport({ token: a.token });
    assert.equal(again.created.status, 409);
    assert.equal(again.created.data.code, "DUPLICATE_FILE");
    const forced = await runImport({ token: a.token }, { allowDuplicateFile: true });
    assert.equal(forced.result.data.done, true);
    assert.equal(forced.result.data.summary.invoices || 0, 0);
    const txns = await ctx.api("/transactions", { token: a.token });
    assert.equal(txns.data.length, 3);
  });

  test("another business cannot see or act on the import", async () => {
    assert.equal((await ctx.api(`/import-jobs/${first.id}`, { token: b.token })).status, 404);
    assert.equal((await ctx.api(`/import-jobs/${first.id}/error-report`, { token: b.token })).status, 404);
    assert.equal((await ctx.api(`/import-jobs/${first.id}/process`, { method: "POST", token: b.token })).status, 404);
    const list = await ctx.api("/import-jobs", { token: b.token });
    assert.equal(list.data.total, 0);
  });

  test("opening inventory sets stock once, with unit conversion", async () => {
    const h = ["Item Code", "Closing Stock", "Unit", "Avg Cost", "As On"];
    const r = [
      ["RICE-5", "133", "pcs", "49", "31/03/2024"],
      ["DAL-1", "2500", "g", "0.14", "31/03/2024"], // ₹0.14 per g = ₹140 per kg
      ["NOPE-9", "5", "pcs", "1", "31/03/2024"],
    ];
    const body = {
      importType: "opening_inventory",
      fileType: "xlsx",
      fileName: "stock.xlsx",
      fileHash: crypto.createHash("sha256").update("stock").digest("hex"),
      expectedRows: r.length,
      headers: h,
      mapping: { sku: "Item Code", quantity: "Closing Stock", unit: "Unit", unitCost: "Avg Cost", asOfDate: "As On" },
    };
    async function run(extra = {}) {
      const job = await ctx.api("/import-jobs", { method: "POST", token: a.token, body: { ...body, ...extra } });
      await ctx.api(`/import-jobs/${job.data.id}/rows`, { method: "POST", token: a.token, body: { startRow: 1, rows: r } });
      const v = await ctx.api(`/import-jobs/${job.data.id}/validate`, { method: "POST", token: a.token });
      let p;
      do p = await ctx.api(`/import-jobs/${job.data.id}/process`, { method: "POST", token: a.token });
      while (!p.data.done);
      return { v, p };
    }
    const { v } = await run();
    assert.equal(v.data.counts.rejected, 1); // unknown product NOPE-9
    let products = (await ctx.api("/products", { token: a.token })).data;
    assert.equal(products.find((p) => p.sku === "RICE-5").stock, 133);
    assert.equal(products.find((p) => p.sku === "DAL-1").stock, 2.5); // 2500 g → 2.5 kg
    assert.equal(products.find((p) => p.sku === "DAL-1").avgCost, 140);

    await run({ allowDuplicateFile: true });
    products = (await ctx.api("/products", { token: a.token })).data;
    assert.equal(products.find((p) => p.sku === "RICE-5").stock, 133);
    const moves = (await ctx.api("/stock-movements", { token: a.token })).data.filter((m) => m.type === "OPENING_BALANCE" && m.source === "import");
    assert.equal(moves.length, 2);
  });

  test("mapping templates are found again for the same export layout", async () => {
    const save = await ctx.api("/imports/mappings", { method: "POST", token: a.token, body: { importType: "sales", name: "Marg export", headers, mapping } });
    assert.equal(save.status, 201);
    const shuffled = [...headers].reverse().map((h) => h.toUpperCase());
    const exact = await ctx.api("/imports/suggest-mapping", { method: "POST", token: a.token, body: { importType: "sales", headers } });
    assert.equal(exact.data.template.name, "Marg export");
    const other = await ctx.api("/imports/suggest-mapping", { method: "POST", token: a.token, body: { importType: "sales", headers: shuffled } });
    assert.equal(other.data.template?.name, "Marg export");
    assert.equal(other.data.mapping.transactionId, "BILL NO");
  });
});
