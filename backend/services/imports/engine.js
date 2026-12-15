import {
  Category,
  Customer,
  Product,
  PurchaseOrder,
  StockMovement,
  Supplier,
  Transaction,
} from "../../models/schemas.js";
import { DataSource, ImportJob, ImportRow } from "../../models/imports.js";
import { Organization } from "../../models/tenancy.js";
import { genId, sha256 } from "../ids.js";
import { unitFactor } from "./parsers.js";
import { customerKey, supplierKey } from "./validate.js";

const ACTIVE = ["valid", "warning"];
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const round3 = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
// Product names match regardless of letter case. SKUs are compared exactly in code.
const CASE_INSENSITIVE = { locale: "en", strength: 2 };

export function autoSku(name) {
  return `IMP-${sha256(String(name).trim().toLowerCase()).slice(0, 10).toUpperCase()}`;
}

async function addIssue(filter, issue, status) {
  const update = { $push: { issues: issue } };
  if (status) update.$set = { status };
  return ImportRow.updateMany(filter, update);
}

/** Loads the org's products referenced by the job's rows, keyed by SKU and lower-case name. */
async function productIndex(organizationId, jobId) {
  const [skus, names] = await Promise.all([
    ImportRow.distinct("data.sku", { importJobId: jobId, status: { $in: ACTIVE } }),
    ImportRow.distinct("data.productName", { importJobId: jobId, status: { $in: ACTIVE } }),
  ]);
  const bySku = new Map();
  const byName = new Map();
  for (let i = 0; i < Math.max(skus.length, names.length); i += 2000) {
    const products = await Product.find({
      organizationId,
      $or: [
        { sku: { $in: skus.slice(i, i + 2000) } },
        { name: { $in: names.slice(i, i + 2000) } },
      ],
    })
      .collation(CASE_INSENSITIVE)
      .select("id sku name unit price costPrice stock category")
      .lean();
    for (const p of products) {
      bySku.set(p.sku, p);
      byName.set(p.name.toLowerCase(), p);
    }
  }
  return { bySku, byName, skus, names };
}

function findProduct(index, data) {
  if (data.sku && index.bySku.has(data.sku)) return index.bySku.get(data.sku);
  if (!data.sku && data.productName) return index.byName.get(data.productName.toLowerCase()) || null;
  return null;
}

/**
 * Cross-row and database checks after every chunk is staged:
 * exact duplicate rows, invoices already imported, conflicting invoice dates,
 * unknown products and units that cannot be converted.
 */
export async function finalizeValidation(job) {
  const jobId = job.id;
  const orgId = job.organizationId;

  // 1. Exact duplicate rows inside the file: keep the first, flag the rest.
  const dupes = await ImportRow.aggregate([
    { $match: { importJobId: jobId, status: { $in: ACTIVE } } },
    { $sort: { rowNumber: 1 } },
    { $group: { _id: "$rowHash", rows: { $push: "$rowNumber" }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
  ]).allowDiskUse(true);
  for (const d of dupes) {
    await addIssue(
      { importJobId: jobId, rowNumber: { $in: d.rows.slice(1) } },
      { field: null, message: `Exact copy of row ${d.rows[0]}; skipped`, level: "warning" },
      "duplicate"
    );
  }

  const type = job.importType;

  if (type === "sales" || type === "purchases") {
    // 2. Every line of an invoice must carry the same date.
    const dateField = type === "sales" ? "transactionDate" : "purchaseDate";
    const conflicts = await ImportRow.aggregate([
      { $match: { importJobId: jobId, status: { $in: ACTIVE } } },
      { $group: { _id: "$groupKey", dates: { $addToSet: `$data.${dateField}` } } },
      { $match: { "dates.1": { $exists: true } } },
    ]).allowDiskUse(true);
    for (const c of conflicts) {
      await addIssue(
        { importJobId: jobId, groupKey: c._id, status: { $in: ACTIVE } },
        { field: dateField, message: "Lines of this invoice have different dates", level: "error" },
        "rejected"
      );
    }
  }

  if (type === "sales") {
    // 3. Invoices already in the database (an earlier import of the same data).
    const keys = await ImportRow.distinct("groupKey", { importJobId: jobId, status: { $in: ACTIVE } });
    for (let i = 0; i < keys.length; i += 2000) {
      const slice = keys.slice(i, i + 2000);
      const or = slice.map((k) => {
        const [txType, ...rest] = k.split("|");
        return { type: txType, externalInvoiceId: rest.join("|") };
      });
      const existing = await Transaction.find({ organizationId: orgId, branchId: job.branchId, $or: or })
        .select("type externalInvoiceId importJobId")
        .lean();
      for (const t of existing) {
        await addIssue(
          { importJobId: jobId, groupKey: `${t.type}|${t.externalInvoiceId}`, status: { $in: ACTIVE } },
          { field: "transactionId", message: `Invoice ${t.externalInvoiceId} was already imported; skipped`, level: "warning" },
          "duplicate"
        );
      }
    }
  }

  if (["sales", "purchases", "opening_inventory", "stock_movements"].includes(type)) {
    // 4. Product references and units.
    const index = await productIndex(orgId, jobId);
    const createAllowed = (type === "sales" || type === "purchases") && job.options?.unknownProducts !== "reject";
    const cursor = ImportRow.find({ importJobId: jobId, status: { $in: ACTIVE } })
      .select("rowNumber data status")
      .lean()
      .cursor();
    const ops = [];
    for await (const row of cursor) {
      const product = findProduct(index, row.data);
      const issues = [];
      let status = row.status;
      if (!product) {
        if (createAllowed && row.data.productName) {
          issues.push({ field: "sku", message: "Product not in catalogue; it will be created", level: "warning" });
          if (status === "valid") status = "warning";
        } else {
          const ref = row.data.sku || row.data.productName;
          issues.push({
            field: "sku",
            message: createAllowed
              ? `Unknown product "${ref}" and no product name to create it`
              : `Unknown product "${ref}". Import the product catalogue first`,
            level: "error",
          });
          status = "rejected";
        }
      } else if (row.data.unit && product.unit && unitFactor(row.data.unit, product.unit) === null) {
        issues.push({
          field: "unit",
          message: `Unit "${row.data.unit}" cannot be converted to the product unit "${product.unit}"`,
          level: "error",
        });
        status = "rejected";
      }
      if (issues.length) {
        ops.push({
          updateOne: {
            filter: { importJobId: jobId, rowNumber: row.rowNumber },
            update: { $push: { issues: { $each: issues } }, $set: { status } },
          },
        });
      }
      if (ops.length >= 1000) await ImportRow.bulkWrite(ops.splice(0));
    }
    if (ops.length) await ImportRow.bulkWrite(ops);
  }

  if (type === "sales") {
    // 5. An invoice is all-or-nothing: if any line was rejected, hold back the whole invoice.
    const bad = await ImportRow.distinct("groupKey", { importJobId: jobId, status: "rejected", groupKey: { $ne: null } });
    for (let i = 0; i < bad.length; i += 2000) {
      await addIssue(
        { importJobId: jobId, groupKey: { $in: bad.slice(i, i + 2000) }, status: { $in: ACTIVE } },
        { field: "transactionId", message: "Another line of this invoice has errors; the whole invoice is held back", level: "error" },
        "rejected"
      );
    }
  }

  if ((type === "sales" || type === "purchases") && job.options?.unknownProducts !== "reject") {
    // 5b. Unknown products that look like ones already in the catalogue need the manager's decision.
    await detectProductMatches(job);
  }

  if (type === "products" || type === "customers" || type === "suppliers" || type === "categories") {
    // 6. The same record twice in one file: the last row wins, earlier ones are skipped.
    const repeated = await ImportRow.aggregate([
      { $match: { importJobId: jobId, status: { $in: ACTIVE }, groupKey: { $ne: null } } },
      { $sort: { rowNumber: 1 } },
      { $group: { _id: "$groupKey", rows: { $push: "$rowNumber" }, n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
    ]).allowDiskUse(true);
    for (const r of repeated) {
      await addIssue(
        { importJobId: jobId, rowNumber: { $in: r.rows.slice(0, -1) } },
        { field: null, message: `Same record appears again in row ${r.rows.at(-1)}; the later row is used`, level: "warning" },
        "duplicate"
      );
    }
  }

  return refreshCounts(jobId);
}

export async function refreshCounts(jobId) {
  const rows = await ImportRow.aggregate([
    { $match: { importJobId: jobId } },
    { $group: { _id: "$status", n: { $sum: 1 } } },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  const counts = {
    received: rows.reduce((s, r) => s + r.n, 0),
    valid: by.valid || 0,
    warning: by.warning || 0,
    rejected: by.rejected || 0,
    duplicate: by.duplicate || 0,
    committed: by.committed || 0,
    skipped: by.skipped || 0,
  };
  await ImportJob.updateOne({ id: jobId }, { $set: { counts } });
  return counts;
}

// ---------------------------------------------------------------- Commit

function txSource(job) {
  return job.fileType === "csv" ? "csv_import" : "excel_import";
}


// ---------------------------------------------------------------- Product matching

/** "Sona Masoori Rice 5 Kg" and "sona masoori rice 5kg" normalise to the same text. */
export function normalizeProductName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9.]+/g, " ")
    .replace(/(\d)\s+(?=[a-z])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function nameTokens(norm) {
  return new Set(norm.split(" ").filter((t) => t.length > 1 || /\d/.test(t)));
}

/** 1 for the same name; token overlap otherwise. Sizes must agree ("rice 5kg" is not "rice 10kg"). */
export function nameSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  const numsA = [...ta].filter((t) => /\d/.test(t)).sort().join(",");
  const numsB = [...tb].filter((t) => /\d/.test(t)).sort().join(",");
  if (numsA !== numsB) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  // Dice coefficient: "Aashirvaad Atta 5kg" vs "Aashirvaad Whole Wheat Atta 5kg" = 0.75.
  return (2 * common) / (ta.size + tb.size || 1);
}

const MATCH_THRESHOLD = 0.75;

export function matchKey(data) {
  return data.sku ? `sku:${data.sku}` : `name:${String(data.productName || "").trim().toLowerCase()}`;
}

async function detectProductMatches(job) {
  const jobId = job.id;
  const unknown = await ImportRow.aggregate([
    { $match: { importJobId: jobId, status: { $in: ACTIVE }, "issues.message": /^Product not in catalogue/ } },
    { $group: { _id: { sku: "$data.sku", name: "$data.productName" }, rows: { $push: "$rowNumber" } } },
    { $limit: 5000 },
  ]).allowDiskUse(true);
  if (!unknown.length) {
    await ImportJob.updateOne({ id: jobId }, { $set: { productMatches: [] } });
    return;
  }
  const products = await Product.find({ organizationId: job.organizationId }).select("id sku name").limit(50000).lean();
  const byToken = new Map();
  const normById = new Map();
  for (const p of products) {
    const norm = normalizeProductName(p.name);
    normById.set(p.id, norm);
    for (const t of nameTokens(norm)) {
      if (!byToken.has(t)) byToken.set(t, []);
      byToken.get(t).push(p);
    }
  }

  const previous = new Map((job.productMatches || []).map((m) => [m.key, m.decision]));
  const matches = [];
  const issueOps = [];
  const fileNames = new Map(); // normalised name -> distinct file SKUs
  for (const u of unknown) {
    const data = { sku: u._id.sku, productName: u._id.name };
    const norm = normalizeProductName(data.productName);
    if (norm && data.sku) {
      if (!fileNames.has(norm)) fileNames.set(norm, new Map());
      fileNames.get(norm).set(data.sku, u.rows);
    }
    if (!norm) continue;
    const seen = new Set();
    let best = null;
    for (const t of nameTokens(norm)) {
      const list = byToken.get(t);
      if (!list || list.length > 2000) continue;
      for (const p of list) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        const score = nameSimilarity(norm, normById.get(p.id));
        if (score >= MATCH_THRESHOLD && (!best || score > best.score)) best = { p, score };
      }
    }
    if (!best) continue;
    const key = matchKey(data);
    matches.push({
      key,
      fileSku: data.sku || null,
      fileName: data.productName || null,
      candidateId: best.p.id,
      candidateSku: best.p.sku,
      candidateName: best.p.name,
      score: Math.round(best.score * 100) / 100,
      decision: previous.get(key) ?? null,
    });
    issueOps.push({
      updateMany: {
        filter: { importJobId: jobId, rowNumber: { $in: u.rows } },
        update: {
          $push: {
            issues: {
              field: "sku",
              message: `Looks like existing product "${best.p.name}" (${best.p.sku}); confirm in product review`,
              level: "warning",
            },
          },
        },
      },
    });
  }
  // Two different codes in the file for what looks like the same product.
  for (const [norm, bySku] of fileNames) {
    if (bySku.size < 2) continue;
    const codes = [...bySku.keys()];
    issueOps.push({
      updateMany: {
        filter: { importJobId: jobId, rowNumber: { $in: [...bySku.values()].flat() } },
        update: {
          $push: {
            issues: { field: "productName", message: `Same product name under several codes in this file: ${codes.slice(0, 4).join(", ")}`, level: "warning" },
          },
        },
      },
    });
    void norm;
  }
  if (issueOps.length) await ImportRow.bulkWrite(issueOps, { ordered: false });
  await ImportJob.updateOne({ id: jobId }, { $set: { productMatches: matches.slice(0, 2000) } });
}

/** Undecided matches block committing: the manager must confirm or reject each one. */
export function pendingMatchCount(job) {
  return (job.productMatches || []).filter((m) => !m.decision).length;
}

async function ensureProducts(job, rows, { createAllowed }) {
  const orgId = job.organizationId;
  const skus = [...new Set(rows.map((r) => r.data.sku).filter(Boolean))];
  const names = [...new Set(rows.filter((r) => !r.data.sku && r.data.productName).map((r) => r.data.productName))];
  const existing = await Product.find({
    organizationId: orgId,
    $or: [{ sku: { $in: skus } }, { name: { $in: names } }],
  })
    .collation(CASE_INSENSITIVE)
    .lean();
  const bySku = new Map(existing.map((p) => [p.sku, p]));
  const byName = new Map(existing.map((p) => [p.name.toLowerCase(), p]));
  // Matches the manager confirmed in product review point file rows at an existing product.
  const confirmed = (job.productMatches || []).filter((m) => m.decision === "use_existing");
  const confirmedProducts = confirmed.length
    ? new Map((await Product.find({ organizationId: orgId, id: { $in: confirmed.map((m) => m.candidateId) } }).lean()).map((p) => [p.id, p]))
    : new Map();
  const byMatchKey = new Map(confirmed.map((m) => [m.key, confirmedProducts.get(m.candidateId)]).filter(([, p]) => p));
  const resolve = (d) =>
    (d.sku ? bySku.get(d.sku) : byName.get(d.productName?.toLowerCase())) || byMatchKey.get(matchKey(d)) || null;

  let created = 0;
  if (createAllowed) {
    const missing = new Map();
    for (const r of rows) {
      if (resolve(r.data) || !r.data.productName) continue;
      const sku = r.data.sku || autoSku(r.data.productName);
      if (!missing.has(sku)) missing.set(sku, { ...r.data, autoSku: !r.data.sku });
    }
    if (missing.size) {
      const res = await Product.bulkWrite(
        [...missing].map(([sku, d]) => {
          const price = d.unitPrice ?? null;
          const reasons = [];
          if (!d.category) reasons.push("No category in the imported file");
          if (!(price > 0)) reasons.push("No selling price in the imported file");
          if (d.autoSku) reasons.push("SKU generated from the product name");
          return {
            updateOne: {
              filter: { organizationId: orgId, sku },
              update: {
                $setOnInsert: {
                  id: genId("PRD"),
                  organizationId: orgId,
                  sku,
                  name: d.productName,
                  barcode: d.barcode || null,
                  category: d.category || "Uncategorised",
                  unit: d.unit || "pcs",
                  // Latest selling price seen in the history; historical prices stay on each invoice line.
                  price: price ?? 0,
                  costPrice: d.unitCost ?? d.costPrice ?? null,
                  stock: 0,
                  reservedStock: 0,
                  status: "Active",
                  source: "import",
                  importJobId: job.id,
                  needsReview: reasons.length > 0,
                  ...(reasons.length ? { reviewReasons: reasons } : {}),
                },
              },
              upsert: true,
            },
          };
        }),
        { ordered: false }
      );
      created = res.upsertedCount || 0;
      const fresh = await Product.find({ organizationId: orgId, sku: { $in: [...missing.keys()] } }).lean();
      for (const p of fresh) {
        bySku.set(p.sku, p);
        byName.set(p.name.toLowerCase(), p);
      }
    }
  }
  const resolveWithAuto = (d) => resolve(d) || (d.productName ? bySku.get(autoSku(d.productName)) : null) || null;
  return { resolve: resolveWithAuto, created };
}

function convertQty(qty, rowUnit, product) {
  const factor = unitFactor(rowUnit, product.unit);
  return factor === null ? null : round3(qty * factor);
}

async function commitSales(job, rows) {
  const orgId = job.organizationId;
  const { resolve, created: productsCreated } = await ensureProducts(job, rows, {
    createAllowed: job.options?.unknownProducts !== "reject",
  });

  // Customers referenced by code/phone: link existing ones, create when a name is given.
  let customersCreated = 0;
  const custKeys = new Map();
  for (const r of rows) {
    const key = customerKey({ customerCode: r.data.customerCode, phone: r.data.customerPhone });
    if (key && !custKeys.has(key)) custKeys.set(key, r.data);
  }
  const customerIdByKey = new Map();
  if (custKeys.size) {
    const keys = [...custKeys.keys()];
    const existing = await Customer.find({ organizationId: orgId, customerCode: { $in: keys } }).select("id customerCode").lean();
    for (const c of existing) customerIdByKey.set(c.customerCode, c.id);
    const toCreate = keys.filter((k) => !customerIdByKey.has(k) && custKeys.get(k).customerName);
    if (toCreate.length) {
      const res = await Customer.bulkWrite(
        toCreate.map((k) => {
          const d = custKeys.get(k);
          return {
            updateOne: {
              filter: { organizationId: orgId, customerCode: k },
              update: {
                $setOnInsert: {
                  id: genId("CUS"),
                  organizationId: orgId,
                  customerCode: k,
                  name: d.customerName,
                  phone: d.customerPhone || null,
                  source: "import",
                  importJobId: job.id,
                },
              },
              upsert: true,
            },
          };
        }),
        { ordered: false }
      );
      customersCreated = res.upsertedCount || 0;
      const fresh = await Customer.find({ organizationId: orgId, customerCode: { $in: toCreate } }).select("id customerCode").lean();
      for (const c of fresh) customerIdByKey.set(c.customerCode, c.id);
    }
  }

  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.groupKey)) groups.set(r.groupKey, []);
    groups.get(r.groupKey).push(r);
  }

  const txOps = [];
  const rowRefs = [];
  for (const [key, lines] of groups) {
    const first = lines[0].data;
    const items = [];
    for (const l of lines) {
      const d = l.data;
      const product = resolve(d);
      const qty = product ? convertQty(d.quantity, d.unit, product) : d.quantity;
      const factor = product && d.unit ? unitFactor(d.unit, product.unit) || 1 : 1;
      items.push({
        productId: product?.id || null,
        sku: product?.sku || d.sku || null,
        name: product?.name || d.productName,
        qty,
        unit: product?.unit || d.unit || null,
        // Price and cost are per product unit after conversion.
        price: d.unitPrice !== undefined ? round2(d.unitPrice / factor) : null,
        costPrice: d.costPrice !== undefined ? round2(d.costPrice / factor) : null,
        discount: d.discount || 0,
        tax: d.tax || 0,
        lineTotal: d.lineTotal,
      });
    }
    const subtotal = round2(items.reduce((s, it) => s + (it.price ?? 0) * it.qty, 0));
    const discount = round2(items.reduce((s, it) => s + (it.discount || 0), 0));
    const tax = round2(items.reduce((s, it) => s + (it.tax || 0), 0));
    const netAmount = round2(items.reduce((s, it) => s + (it.lineTotal ?? 0), 0));
    const ckey = customerKey({ customerCode: first.customerCode, phone: first.customerPhone });
    const [txType, ...rest] = key.split("|");
    const invoice = rest.join("|");
    const id = genId("TXN");
    txOps.push({
      updateOne: {
        filter: { organizationId: orgId, branchId: job.branchId, type: txType, externalInvoiceId: invoice },
        update: {
          $setOnInsert: {
            id,
            organizationId: orgId,
            branchId: job.branchId,
            source: txSource(job),
            type: txType,
            externalInvoiceId: invoice,
            transactionDate: new Date(first.transactionDate),
            timestamp: new Date(first.transactionDate).toISOString(),
            customerId: ckey ? customerIdByKey.get(ckey) || null : null,
            items,
            subtotal,
            discount,
            tax,
            netAmount,
            finalAmount: netAmount,
            paymentMethod: lines.find((l) => l.data.paymentMethod)?.data.paymentMethod || null,
            paymentStatus: lines.find((l) => l.data.paymentStatus)?.data.paymentStatus || null,
            saleStatus: "completed",
            importJobId: job.id,
            // Historical sales never change today's stock.
            inventoryImpact: "none",
          },
        },
        upsert: true,
      },
    });
    rowRefs.push({ rows: lines.map((l) => l.rowNumber), ref: invoice, id });
  }
  const res = await Transaction.bulkWrite(txOps, { ordered: false });
  const insertedIdx = new Set(Object.keys(res.upsertedIds || {}).map(Number));

  const committedRows = [];
  const skippedRows = [];
  rowRefs.forEach((g, i) => (insertedIdx.has(i) ? committedRows : skippedRows).push(g));
  return {
    committedRows,
    skippedRows,
    stats: {
      invoices: insertedIdx.size,
      returns: rowRefs.filter((g, i) => insertedIdx.has(i) && [...groups.keys()][i].startsWith("return|")).length,
      productsCreated,
      customersCreated,
    },
  };
}

const PRICE_FIELDS = new Set(["price", "mrp", "costPrice"]);

async function commitProducts(job, rows) {
  const orgId = job.organizationId;
  const updateExisting = job.options?.existingProducts === "update";
  const existing = new Map(
    (await Product.find({ organizationId: orgId, sku: { $in: rows.map((r) => r.data.sku) } }).lean()).map((p) => [p.sku, p])
  );
  let unchanged = 0;
  const ops = [];
  for (const r of rows) {
    const d = r.data;
    const fields = {};
    for (const k of ["category", "subcategory", "brand", "barcode", "unit", "price", "mrp", "costPrice", "taxRate", "hsnCode", "reorderPoint", "description"]) {
      if (d[k] !== undefined && d[k] !== null && d[k] !== "") fields[k] = d[k];
    }
    const current = existing.get(d.sku);
    if (current) {
      // Without the manager's "update existing products" choice, only empty fields are filled in:
      // prices, names and categories the business already has are left as they are.
      const set = {};
      for (const [k, v] of Object.entries(fields)) {
        const empty =
          current[k] === undefined ||
          current[k] === null ||
          current[k] === "" ||
          (PRICE_FIELDS.has(k) && !current[k]) ||
          (k === "category" && current[k] === "Uncategorised");
        if (updateExisting || empty) set[k] = v;
      }
      if (updateExisting && d.productName) set.name = d.productName;
      if (set.category && current.category === "Uncategorised") set.needsReview = false;
      if (!Object.keys(set).length) {
        unchanged++;
        continue;
      }
      set.lastImportJobId = job.id;
      ops.push({ updateOne: { filter: { organizationId: orgId, id: current.id }, update: { $set: set } } });
    } else {
      const reasons = [];
      if (!fields.category) reasons.push("No category in the imported file");
      ops.push({
        updateOne: {
          filter: { organizationId: orgId, sku: d.sku },
          update: {
            $set: { lastImportJobId: job.id },
            $setOnInsert: {
              ...fields,
              id: genId("PRD"),
              organizationId: orgId,
              sku: d.sku,
              name: d.productName,
              category: fields.category || "Uncategorised",
              stock: 0,
              reservedStock: 0,
              status: "Active",
              source: "import",
              importJobId: job.id,
              needsReview: reasons.length > 0,
              ...(reasons.length ? { reviewReasons: reasons } : {}),
            },
          },
          upsert: true,
        },
      });
    }
  }
  const res = ops.length ? await Product.bulkWrite(ops, { ordered: false }) : { upsertedCount: 0, modifiedCount: 0 };
  return {
    committedRows: rows.map((r) => ({ rows: [r.rowNumber], ref: r.data.sku })),
    skippedRows: [],
    stats: { created: res.upsertedCount || 0, updated: res.modifiedCount || 0, unchanged },
  };
}

async function commitOpeningInventory(job, rows) {
  const orgId = job.organizationId;
  const { resolve } = await ensureProducts(job, rows, { createAllowed: false });
  const { idByKey: suppliers } = await ensureSuppliers(job, rows.filter((r) => r.data.supplierName));
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.groupKey)) groups.set(r.groupKey, []);
    groups.get(r.groupKey).push(r);
  }
  const committedRows = [];
  const skippedRows = [];
  let value = 0;
  let batchCount = 0;
  for (const group of groups.values()) {
    const rowNumbers = group.map((r) => r.rowNumber);
    const product = resolve(group[0].data);
    if (!product) {
      skippedRows.push({ rows: rowNumbers, ref: null });
      continue;
    }
    // One product may have several batch rows: quantities add up; cost is the weighted average.
    let qty = 0;
    let costQty = 0;
    let costValue = 0;
    let asOf = null;
    const batches = [];
    let sellingPrice = null;
    let reorderPoint;
    let supplier = null;
    for (const r of group) {
      const d = r.data;
      const q = convertQty(d.quantity, d.unit, product);
      qty += q;
      const factor = d.unit ? unitFactor(d.unit, product.unit) || 1 : 1;
      if (d.unitCost !== undefined && d.unitCost !== null) {
        costQty += q;
        costValue += q * (d.unitCost / factor);
      }
      if (d.asOfDate) {
        const t = new Date(d.asOfDate);
        if (!asOf || t > asOf) asOf = t;
      }
      if (d.batchNo || d.expiryDate) {
        batches.push({ batchNo: d.batchNo || null, expiryDate: d.expiryDate ? new Date(d.expiryDate) : null, qty: round3(q) });
      }
      if (d.sellingPrice !== undefined && d.sellingPrice !== null) sellingPrice = d.sellingPrice / factor;
      if (d.reorderPoint !== undefined) reorderPoint = d.reorderPoint;
      if (d.supplierName && !supplier) supplier = suppliers.get(supplierKey(d)) || null;
    }
    qty = round3(qty);
    asOf = asOf || new Date();
    const unitCost = costQty > 0 ? round2(costValue / costQty) : null;
    const importKey = `opening:${job.branchId}:${product.sku}:${asOf.toISOString().slice(0, 10)}`;
    // The movement is the idempotency guard: re-importing the same snapshot changes nothing.
    const mv = await StockMovement.updateOne(
      { organizationId: orgId, importKey },
      {
        $setOnInsert: {
          id: genId("MOV"),
          organizationId: orgId,
          branchId: job.branchId,
          timestamp: asOf.toISOString(),
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          type: "OPENING_BALANCE",
          qtyChange: round3(qty - (product.stock || 0)),
          balanceAfter: qty,
          unitCost,
          reference: `Opening inventory import ${job.id}`,
          actor: job.createdByName || "Import",
          source: "import",
          affectsStock: true,
          importJobId: job.id,
          importKey,
        },
      },
      { upsert: true }
    );
    if (!mv.upsertedCount) {
      skippedRows.push({ rows: rowNumbers, ref: product.sku });
      continue;
    }
    const set = { stock: qty, lastImportJobId: job.id };
    if (unitCost !== null) {
      set.costPrice = unitCost;
      set.avgCost = unitCost;
    }
    // Selling prices are only filled in where the product has none; existing prices are kept.
    if (sellingPrice !== null && !(product.price > 0)) set.price = round2(sellingPrice);
    if (reorderPoint !== undefined) set.reorderPoint = reorderPoint;
    if (supplier && !product.supplierId) set.supplierId = supplier.id;
    if (batches.length) {
      set.batches = batches.map((b) => ({ ...b, asOf }));
      const expiries = batches.map((b) => b.expiryDate).filter(Boolean).sort((a, b) => a - b);
      set.nearestExpiry = expiries[0] || null;
      batchCount += batches.length;
    }
    await Product.updateOne({ organizationId: orgId, id: product.id }, { $set: set });
    if (unitCost !== null) value += qty * unitCost;
    committedRows.push({ rows: rowNumbers, ref: product.sku });
  }
  return {
    committedRows,
    skippedRows,
    stats: { products: committedRows.length, valueAtCost: round2(value), batches: batchCount },
  };
}

async function ensureSuppliers(job, rows) {
  const orgId = job.organizationId;
  const wanted = new Map();
  for (const r of rows) {
    const key = supplierKey(r.data);
    if (key && !wanted.has(key)) wanted.set(key, r.data);
  }
  if (!wanted.size) return { idByKey: new Map(), created: 0 };
  const res = await Supplier.bulkWrite(
    [...wanted].map(([code, d]) => ({
      updateOne: {
        filter: { organizationId: orgId, code },
        update: {
          $setOnInsert: {
            id: genId("SUP"),
            organizationId: orgId,
            code,
            name: d.supplierName || d.supplierCode,
            source: "import",
            importJobId: job.id,
          },
        },
        upsert: true,
      },
    })),
    { ordered: false }
  );
  const suppliers = await Supplier.find({ organizationId: orgId, code: { $in: [...wanted.keys()] } }).lean();
  return { idByKey: new Map(suppliers.map((s) => [s.code, s])), created: res.upsertedCount || 0 };
}

async function commitPurchases(job, rows) {
  const orgId = job.organizationId;
  const { resolve, created: productsCreated } = await ensureProducts(
    job,
    rows.map((r) => ({ ...r, data: { ...r.data, unitPrice: r.data.unitCost } })),
    { createAllowed: job.options?.unknownProducts !== "reject" }
  );
  const { idByKey, created: suppliersCreated } = await ensureSuppliers(job, rows);
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.groupKey)) groups.set(r.groupKey, []);
    groups.get(r.groupKey).push(r);
  }
  const ops = [];
  const refs = [];
  for (const [key, lines] of groups) {
    const first = lines[0].data;
    const supplier = idByKey.get(supplierKey(first));
    const items = lines.map(({ data: d }) => {
      const product = resolve(d);
      const factor = product && d.unit ? unitFactor(d.unit, product.unit) || 1 : 1;
      return {
        productId: product?.id || null,
        sku: product?.sku || d.sku || null,
        productName: product?.name || d.productName,
        qty: product ? convertQty(d.quantity, d.unit, product) : d.quantity,
        unit: product?.unit || d.unit || null,
        unitCost: round2(d.unitCost / factor),
        tax: d.tax || 0,
        discount: d.discount || 0,
        lineTotal: d.lineTotal,
      };
    });
    ops.push({
      updateOne: {
        filter: { organizationId: orgId, branchId: job.branchId, externalRef: key },
        update: {
          $setOnInsert: {
            organizationId: orgId,
            branchId: job.branchId,
            poNumber: genId("PUR"),
            externalRef: key,
            supplierId: supplier?.id || null,
            supplierName: supplier?.name || first.supplierName || null,
            orderDate: new Date(first.purchaseDate),
            receivedDate: new Date(first.purchaseDate),
            lines: items,
            totalAmount: round2(items.reduce((s, it) => s + (it.lineTotal || 0), 0)),
            status: "Received",
            isHistorical: true,
            source: "import",
            importJobId: job.id,
          },
        },
        upsert: true,
      },
    });
    refs.push({ rows: lines.map((l) => l.rowNumber), ref: key });
  }
  const res = await PurchaseOrder.bulkWrite(ops, { ordered: false });
  const inserted = new Set(Object.keys(res.upsertedIds || {}).map(Number));
  return {
    committedRows: refs.filter((_, i) => inserted.has(i)),
    skippedRows: refs.filter((_, i) => !inserted.has(i)),
    stats: { invoices: inserted.size, productsCreated, suppliersCreated },
  };
}

async function commitCustomers(job, rows) {
  const orgId = job.organizationId;
  const ops = rows.map(({ data: d }) => {
    const code = customerKey(d);
    const set = { name: d.name, source: "import", importJobId: job.id };
    for (const k of ["phone", "email", "address", "city", "gender"]) if (d[k]) set[k] = d[k];
    if (d.dateOfBirth) set.dateOfBirth = new Date(d.dateOfBirth).toISOString().slice(0, 10);
    if (d.registeredAt) set.registeredAt = new Date(d.registeredAt).toISOString();
    return {
      updateOne: {
        filter: { organizationId: orgId, customerCode: code },
        update: { $set: set, $setOnInsert: { id: genId("CUS"), organizationId: orgId, customerCode: code } },
        upsert: true,
      },
    };
  });
  const res = await Customer.bulkWrite(ops, { ordered: false });
  return {
    committedRows: rows.map((r) => ({ rows: [r.rowNumber], ref: customerKey(r.data) })),
    skippedRows: [],
    stats: { created: res.upsertedCount || 0, updated: res.modifiedCount || 0 },
  };
}

async function commitSuppliers(job, rows) {
  const orgId = job.organizationId;
  const ops = rows.map(({ data: d }) => {
    const code = supplierKey(d);
    const set = { name: d.name, source: "import", importJobId: job.id };
    for (const k of ["contactPerson", "phone", "email", "address", "city", "gstin", "paymentTerms", "leadTimeDays", "minimumOrderValue"]) {
      if (d[k] !== undefined && d[k] !== null) set[k] = d[k];
    }
    return {
      updateOne: {
        filter: { organizationId: orgId, code },
        update: { $set: set, $setOnInsert: { id: genId("SUP"), organizationId: orgId, code } },
        upsert: true,
      },
    };
  });
  const res = await Supplier.bulkWrite(ops, { ordered: false });
  return {
    committedRows: rows.map((r) => ({ rows: [r.rowNumber], ref: supplierKey(r.data) })),
    skippedRows: [],
    stats: { created: res.upsertedCount || 0, updated: res.modifiedCount || 0 },
  };
}

async function commitCategories(job, rows) {
  const orgId = job.organizationId;
  const ops = rows.map(({ data: d }) => {
    const subs = d.subcategories ? d.subcategories.split(/[,;|]/).map((s) => s.trim()).filter(Boolean) : [];
    const update = {
      $setOnInsert: {
        id: genId("CAT"),
        organizationId: orgId,
        name: d.name,
        slug: d.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
        source: "import",
        importJobId: job.id,
      },
    };
    if (subs.length) update.$addToSet = { subcategories: { $each: subs } };
    if (d.displayOrder !== undefined) update.$set = { displayOrder: d.displayOrder };
    return { updateOne: { filter: { organizationId: orgId, name: d.name }, update, upsert: true } };
  });
  const res = await Category.bulkWrite(ops, { ordered: false });
  return {
    committedRows: rows.map((r) => ({ rows: [r.rowNumber], ref: r.data.name })),
    skippedRows: [],
    stats: { created: res.upsertedCount || 0, updated: res.modifiedCount || 0 },
  };
}

async function commitStockMovements(job, rows) {
  const orgId = job.organizationId;
  const { resolve } = await ensureProducts(job, rows, { createAllowed: false });
  const ops = [];
  const refs = [];
  for (const r of rows) {
    const d = r.data;
    const product = resolve(d);
    if (!product) continue;
    const factor = d.unit ? unitFactor(d.unit, product.unit) || 1 : 1;
    const qtyChange = round3(d.qtyChange * factor);
    const date = new Date(d.movementDate);
    const importKey = `hist:${sha256([job.branchId, product.sku, date.toISOString(), d.movementType, qtyChange, d.reference || ""].join("|"))}`;
    ops.push({
      updateOne: {
        filter: { organizationId: orgId, importKey },
        update: {
          $setOnInsert: {
            id: genId("MOV"),
            organizationId: orgId,
            branchId: job.branchId,
            timestamp: date.toISOString(),
            productId: product.id,
            sku: product.sku,
            productName: product.name,
            type: d.movementType,
            qtyChange,
            balanceAfter: null,
            unitCost: d.unitCost !== undefined ? round2(d.unitCost / factor) : null,
            reference: d.reference || "Imported history",
            actor: job.createdByName || "Import",
            source: "import",
            // Documents the past only; today's stock is not changed.
            affectsStock: false,
            importJobId: job.id,
            importKey,
          },
        },
        upsert: true,
      },
    });
    refs.push({ rows: [r.rowNumber], ref: product.sku });
  }
  const res = ops.length ? await StockMovement.bulkWrite(ops, { ordered: false }) : { upsertedIds: {} };
  const inserted = new Set(Object.keys(res.upsertedIds || {}).map(Number));
  return {
    committedRows: refs.filter((_, i) => inserted.has(i)),
    skippedRows: refs.filter((_, i) => !inserted.has(i)),
    stats: { movements: inserted.size },
  };
}

const COMMITTERS = {
  sales: commitSales,
  products: commitProducts,
  opening_inventory: commitOpeningInventory,
  purchases: commitPurchases,
  customers: commitCustomers,
  suppliers: commitSuppliers,
  categories: commitCategories,
  stock_movements: commitStockMovements,
};

const GROUPED = new Set(["sales", "purchases", "opening_inventory"]);
const BATCH_ROWS = 500;
const BATCH_GROUPS = 250;

function addStats(summary, stats) {
  const out = { ...(summary || {}) };
  for (const [k, v] of Object.entries(stats || {})) out[k] = round2((out[k] || 0) + (v || 0));
  return out;
}

/**
 * Commits the next batch of staged rows. Safe to call repeatedly (resumable after a
 * timeout or closed tab): committed rows are marked, and every write is an idempotent upsert.
 */
export async function processBatch(job) {
  let rows;
  if (GROUPED.has(job.importType)) {
    const keys = await ImportRow.aggregate([
      { $match: { importJobId: job.id, status: { $in: ACTIVE } } },
      { $group: { _id: "$groupKey", first: { $min: "$rowNumber" } } },
      { $sort: { first: 1 } },
      { $limit: BATCH_GROUPS },
    ]);
    rows = keys.length
      ? await ImportRow.find({ importJobId: job.id, status: { $in: ACTIVE }, groupKey: { $in: keys.map((k) => k._id) } })
          .sort({ rowNumber: 1 })
          .lean()
      : [];
  } else {
    rows = await ImportRow.find({ importJobId: job.id, status: { $in: ACTIVE } }).sort({ rowNumber: 1 }).limit(BATCH_ROWS).lean();
  }

  if (rows.length === 0) return finishJob(job);

  const { committedRows, skippedRows, stats } = await COMMITTERS[job.importType](job, rows);
  const markOps = [];
  for (const g of committedRows) {
    markOps.push({
      updateMany: {
        filter: { importJobId: job.id, rowNumber: { $in: g.rows } },
        update: { $set: { status: "committed", committedRef: g.ref ?? null } },
      },
    });
  }
  for (const g of skippedRows) {
    markOps.push({
      updateMany: {
        filter: { importJobId: job.id, rowNumber: { $in: g.rows } },
        update: {
          $set: { status: "duplicate" },
          $push: { issues: { field: null, message: "Already present; not imported again", level: "warning" } },
        },
      },
    });
  }
  // Any row the committer did not account for is marked skipped so the loop always advances.
  const handled = new Set([...committedRows, ...skippedRows].flatMap((g) => g.rows));
  const unhandled = rows.filter((r) => !handled.has(r.rowNumber)).map((r) => r.rowNumber);
  if (unhandled.length) {
    markOps.push({
      updateMany: {
        filter: { importJobId: job.id, rowNumber: { $in: unhandled } },
        update: {
          $set: { status: "skipped" },
          $push: { issues: { field: null, message: "Could not be matched at import time", level: "warning" } },
        },
      },
    });
  }
  if (markOps.length) await ImportRow.bulkWrite(markOps);

  const counts = await refreshCounts(job.id);
  const summary = addStats(job.summary, stats);
  await ImportJob.updateOne({ id: job.id }, { $set: { summary } });
  return { done: false, counts, summary };
}

async function finishJob(job) {
  const counts = await refreshCounts(job.id);
  const summary = { ...(job.summary || {}) };
  if (job.importType === "sales") {
    const [agg] = await Transaction.aggregate([
      { $match: { organizationId: job.organizationId, importJobId: job.id } },
      {
        $group: {
          _id: null,
          from: { $min: "$transactionDate" },
          to: { $max: "$transactionDate" },
          sales: { $sum: { $cond: [{ $eq: ["$type", "sale"] }, "$netAmount", 0] } },
          returns: { $sum: { $cond: [{ $eq: ["$type", "return"] }, "$netAmount", 0] } },
          lines: { $sum: { $size: "$items" } },
        },
      },
    ]);
    if (agg) {
      Object.assign(summary, {
        dateFrom: agg.from,
        dateTo: agg.to,
        salesAmount: round2(agg.sales),
        returnsAmount: round2(agg.returns),
        lines: agg.lines,
      });
    }
  }
  const status = counts.rejected > 0 ? "completed_with_errors" : "completed";
  const now = new Date();
  await ImportJob.updateOne({ id: job.id }, { $set: { status, summary, counts, completedAt: now } });
  await Organization.updateOne(
    { id: job.organizationId },
    { $set: { "dataStatus.lastSyncAt": now, "dataStatus.lastImportJobId": job.id } }
  );
  if (job.dataSourceId) {
    await DataSource.updateOne(
      { id: job.dataSourceId, organizationId: job.organizationId },
      { $set: { lastImportAt: now }, $inc: { importCount: 1 } }
    );
  }
  return { done: true, status, counts, summary };
}
