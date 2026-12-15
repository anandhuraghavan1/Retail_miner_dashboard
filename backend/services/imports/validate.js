import { sha256 } from "../ids.js";
import { DEFINITIONS, EITHER_REQUIRED } from "./definitions.js";
import * as P from "./parsers.js";

function parseKind(kind, raw, ctx) {
  switch (kind) {
    case "text":
      return P.text(raw);
    case "date":
      return P.parseDate(raw, ctx);
    case "dateAny":
      return P.parseDate(raw, { ...ctx, allowFuture: false });
    case "futureDate":
      // Expiry dates are expected to be in the future.
      return P.parseDate(raw, { ...ctx, allowFuture: true });
    case "money":
      return P.parseMoney(raw, { allowNegative: ctx.allowNegativeMoney });
    case "quantity":
      return P.parseQuantity(raw, { allowNegative: ctx.allowNegativeQty });
    case "quantity0":
      return P.parseQuantity(raw, { allowZero: true });
    case "unit":
      return P.normalizeUnit(raw);
    case "percent":
      return P.parsePercent(raw);
    case "integer":
      return P.parseInteger(raw);
    case "phone":
      return P.parsePhone(raw);
    case "email":
      return P.parseEmail(raw);
    case "paymentMethod":
      return P.parsePaymentMethod(raw);
    case "paymentStatus":
      return P.parsePaymentStatus(raw);
    case "transactionType":
      return P.parseTransactionType(raw);
    case "movementType":
      return P.parseMovementType(raw);
    default:
      return P.text(raw);
  }
}

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Validates one row on its own (no database access). Cross-row and database checks
 * (duplicates, unknown products, invoice consistency) run later in finalizeValidation.
 */
export function validateRow(importType, { headers, mapping, raw, options = {}, timeZone }) {
  const def = DEFINITIONS[importType];
  const issues = [];
  const data = {};
  const colIndex = new Map(headers.map((h, i) => [h, i]));
  const ctx = {
    format: options.dateFormat || "auto",
    timeZone,
    allowNegativeQty: importType === "sales" || importType === "stock_movements",
    allowNegativeMoney: importType === "sales",
  };

  const nonEmpty = raw.some((v) => !P.isEmpty(v));
  if (!nonEmpty) return { status: "skipped", data, issues: [{ field: null, message: "Empty row", level: "warning" }] };

  for (const field of def.fields) {
    const header = mapping[field.key];
    if (!header) continue;
    const idx = colIndex.get(header);
    const cell = idx === undefined ? undefined : raw[idx];
    const res = parseKind(field.kind, cell, ctx);
    if (res.error) {
      issues.push({ field: field.key, message: `${field.label} "${String(cell).slice(0, 60)}" ${res.error}`, level: "error" });
      continue;
    }
    if (res.value !== null && res.value !== undefined) data[field.key] = res.value;
    if (res.unit && !data.unit) data._unitFromQty = res.unit;
  }

  for (const field of def.fields) {
    if (field.required && (data[field.key] === undefined || data[field.key] === null)) {
      if (!issues.some((i) => i.field === field.key)) {
        issues.push({ field: field.key, message: `${field.label} is required`, level: "error" });
      }
    }
  }
  for (const group of EITHER_REQUIRED[importType] || []) {
    if (group.every((k) => data[k] === undefined || data[k] === null)) {
      const labels = group.map((k) => def.fields.find((x) => x.key === k)?.label || k);
      if (!group.some((k) => issues.some((i) => i.field === k))) {
        issues.push({ field: group[0], message: `${labels.join(" or ")} is required`, level: "error" });
      }
    }
  }

  if (data._unitFromQty) {
    data.unit = data._unitFromQty;
  }
  delete data._unitFromQty;

  typeSpecific(importType, data, issues);

  const errors = issues.filter((i) => i.level === "error");
  const status = errors.length ? "rejected" : issues.length ? "warning" : "valid";
  return {
    status,
    data,
    issues,
    groupKey: groupKeyFor(importType, data),
    // Identical rows in the same file are flagged as duplicates.
    rowHash: sha256(JSON.stringify(raw.map((v) => String(v ?? "").trim()))),
  };
}

function typeSpecific(importType, data, issues) {
  if (importType === "sales") {
    if (data.quantity < 0) {
      // A negative quantity is a return line.
      if (data.transactionType === "sale") {
        issues.push({ field: "quantity", message: "Negative quantity on a line marked as a sale", level: "error" });
        return;
      }
      data.transactionType = "return";
      data.quantity = Math.abs(data.quantity);
      for (const k of ["lineTotal", "discount", "tax"]) if (data[k] !== undefined) data[k] = Math.abs(data[k]);
    }
    data.transactionType = data.transactionType || "sale";
    for (const k of ["lineTotal", "unitPrice", "discount", "tax", "costPrice"]) {
      if (data[k] < 0) {
        if (data.transactionType === "return") data[k] = Math.abs(data[k]);
        else issues.push({ field: k, message: `${k} must not be negative on a sale`, level: "error" });
      }
    }
    if (data.quantity > 0 && data.unitPrice === undefined && data.lineTotal !== undefined) {
      const net = data.lineTotal + (data.discount || 0) - (data.tax || 0);
      data.unitPrice = round2(net / data.quantity);
      data._unitPriceDerived = true;
    }
    if (data.quantity > 0 && data.unitPrice !== undefined && data.lineTotal === undefined) {
      data.lineTotal = round2(data.quantity * data.unitPrice - (data.discount || 0) + (data.tax || 0));
    }
    if (data.quantity > 0 && data.unitPrice !== undefined && data.lineTotal !== undefined && !data._unitPriceDerived) {
      const expected = data.quantity * data.unitPrice - (data.discount || 0) + (data.tax || 0);
      const expectedNoTax = data.quantity * data.unitPrice - (data.discount || 0);
      const tolerance = Math.max(1, Math.abs(expected) * 0.01);
      if (Math.abs(expected - data.lineTotal) > tolerance && Math.abs(expectedNoTax - data.lineTotal) > tolerance) {
        issues.push({
          field: "lineTotal",
          message: `Line total ${data.lineTotal} differs from qty × rate − discount (+ tax) = ${round2(expected)}; the line total is kept`,
          level: "warning",
        });
      }
    }
    delete data._unitPriceDerived;
  }
  if (importType === "purchases" && data.quantity > 0 && data.unitCost !== undefined && data.lineTotal === undefined) {
    data.lineTotal = round2(data.quantity * data.unitCost - (data.discount || 0) + (data.tax || 0));
  }
  if (importType === "stock_movements" && data.quantity !== undefined) {
    const outbound = ["STOCK_OUT", "DAMAGED", "EXPIRED", "SUPPLIER_RETURN", "TRANSFER_OUT"];
    const inbound = ["STOCK_IN", "RETURN", "TRANSFER_IN", "OPENING_BALANCE"];
    if (outbound.includes(data.movementType)) data.qtyChange = -Math.abs(data.quantity);
    else if (inbound.includes(data.movementType)) data.qtyChange = Math.abs(data.quantity);
    else data.qtyChange = data.quantity;
  }
  if (importType === "products" && data.mrp !== undefined && data.price !== undefined && data.price > data.mrp) {
    issues.push({ field: "price", message: "Selling price is above MRP", level: "warning" });
  }
  if (importType === "customers" && !data.customerCode && !data.phone && !data.email) {
    issues.push({
      field: "customerCode",
      message: "A customer ID, phone or email is required so the customer can be matched later",
      level: "error",
    });
  }
}

export function customerKey(data) {
  if (data.customerCode) return String(data.customerCode).trim().toUpperCase();
  if (data.phone || data.customerPhone) return `PH:${data.phone || data.customerPhone}`;
  if (data.email) return `EM:${data.email}`;
  return null;
}

export function supplierKey(data) {
  if (data.supplierCode) return String(data.supplierCode).trim().toUpperCase();
  if (data.supplierName || data.name) return `N:${String(data.supplierName || data.name).trim().toLowerCase()}`;
  return null;
}

function groupKeyFor(importType, data) {
  switch (importType) {
    case "sales":
      return data.transactionId ? `${data.transactionType || "sale"}|${String(data.transactionId).trim()}` : null;
    case "purchases":
      return data.purchaseInvoiceNo ? `${supplierKey(data)}|${String(data.purchaseInvoiceNo).trim()}` : null;
    case "products":
      return data.sku ? String(data.sku).trim() : null;
    case "opening_inventory":
      // Several batch rows of one product are committed together.
      return data.sku ? `sku|${String(data.sku).trim()}` : data.productName ? `name|${String(data.productName).trim().toLowerCase()}` : null;
    case "customers":
      return customerKey(data);
    case "suppliers":
      return supplierKey(data);
    case "categories":
      return data.name ? data.name.toLowerCase() : null;
    default:
      return null;
  }
}
