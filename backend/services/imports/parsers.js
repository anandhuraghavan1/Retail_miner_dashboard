// Parsers for values exported by Indian billing / ERP software. Each returns
// { value } on success, { value: null } for an empty cell, or { error } with a readable reason.

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function isEmpty(v) {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

export function text(v, max = 300) {
  if (isEmpty(v)) return { value: null };
  const s = String(v).replace(/\s+/g, " ").trim();
  if (s.length > max) return { error: `is longer than ${max} characters` };
  return { value: s };
}

// Offset of a time zone from UTC at an instant, in ms.
function zoneOffsetMs(date, timeZone) {
  try {
    const label = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(date)
      .find((p) => p.type === "timeZoneName").value;
    const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(label);
    if (!m) return 0;
    return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) * 60000;
  } catch {
    return 0;
  }
}

// Converts a wall-clock time in the business time zone into a UTC Date.
function zonedDate(y, mo, d, h, mi, s, timeZone) {
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null;
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return new Date(naive - zoneOffsetMs(new Date(naive), timeZone));
}

function fullYear(y) {
  const n = Number(y);
  if (String(y).length <= 2) return n < 70 ? 2000 + n : 1900 + n;
  return n;
}

function parseTime(rest) {
  if (!rest) return { h: 0, mi: 0, s: 0 };
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(am|pm)?$/i.exec(rest.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const ap = m[4]?.toLowerCase();
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === "pm" && h !== 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
  }
  return { h, mi: Number(m[2]), s: Number(m[3] || 0) };
}

/**
 * Dates: DD/MM/YYYY (default for India), DD-MM-YY, DD.MM.YYYY, 05-Jan-2024, 5 Jan 2024,
 * Jan 5, 2024, YYYY-MM-DD, ISO timestamps with a time zone, and Excel serial numbers.
 * format: auto | DMY | MDY | YMD. "auto" is day-first for slash/dash numeric dates.
 */
export function parseDate(v, { format = "auto", timeZone = "Asia/Kolkata", allowFuture = false } = {}) {
  if (isEmpty(v)) return { value: null };
  let date = null;
  const raw = String(v).trim();

  if (typeof v === "number" || /^\d{5}(\.\d+)?$/.test(raw)) {
    // Excel serial date (1900 system): days since 1899-12-30, fraction = time of day.
    const serial = Number(raw);
    if (serial < 20000 || serial > 80000) return { error: "is not a valid date" };
    const ms = Math.round((serial - 25569) * 86400000);
    const d = new Date(ms);
    date = zonedDate(
      d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(),
      d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), timeZone
    );
  } else if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const d = new Date(raw);
    date = Number.isNaN(d.getTime()) ? null : d;
  } else {
    let m;
    const [datePart, ...timeParts] = raw.replace("T", " ").split(/\s+(?=\d{1,2}:)/);
    const time = parseTime(timeParts.join(" "));
    if (!time) return { error: "has an unreadable time" };
    const { h, mi, s } = time;

    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(datePart))) {
      date = zonedDate(Number(m[1]), Number(m[2]), Number(m[3]), h, mi, s, timeZone);
    } else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(datePart))) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const y = fullYear(m[3]);
      if (format === "MDY") {
        date = zonedDate(y, a, b, h, mi, s, timeZone);
      } else {
        if (b > 12 && a <= 12) {
          return { error: "does not fit DD/MM/YYYY (month above 12). If the file uses MM/DD/YYYY, choose that date format" };
        }
        date = zonedDate(y, b, a, h, mi, s, timeZone);
      }
    } else if ((m = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{2}|\d{4})$/.exec(datePart))) {
      const mo = MONTHS[m[2].toLowerCase()];
      if (mo) date = zonedDate(fullYear(m[3]), mo, Number(m[1]), h, mi, s, timeZone);
    } else if ((m = /^([A-Za-z]{3,9})[-\s/](\d{1,2}),?[-\s/](\d{4})$/.exec(datePart))) {
      const mo = MONTHS[m[1].toLowerCase()];
      if (mo) date = zonedDate(Number(m[3]), mo, Number(m[2]), h, mi, s, timeZone);
    }
  }

  if (!date) return { error: "is not a valid date" };
  const year = date.getUTCFullYear();
  if (year < 1990) return { error: "is before 1990" };
  if (!allowFuture && date.getTime() > Date.now() + 36 * 3600 * 1000) return { error: "is in the future" };
  return { value: date };
}

/**
 * Money: ₹1,23,456.50, Rs. 1,234, INR 500, 1234.5, (250.00) for negatives, 1,200 Dr / Cr.
 * Commas are always thousands separators (Indian or western grouping).
 */
export function parseMoney(v, { allowNegative = false } = {}) {
  if (isEmpty(v)) return { value: null };
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { error: "is not a valid amount" };
    if (v < 0 && !allowNegative) return { error: "must not be negative" };
    return { value: Math.round(v * 10000) / 10000 };
  }
  let s = String(v).trim();
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/\s*cr\.?$/i.test(s)) s = s.replace(/\s*cr\.?$/i, "");
  s = s.replace(/^(₹|rs\.?|inr|\$)\s*/i, "").replace(/\s*(₹|rs\.?|inr)$/i, "");
  s = s.replace(/[,\s]/g, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return { error: "is not a valid amount" };
  const n = Number(s) * (negative ? -1 : 1);
  if (n < 0 && !allowNegative) return { error: "must not be negative" };
  return { value: Math.round(n * 10000) / 10000 };
}

const UNIT_ALIASES = {
  kg: ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms"],
  g: ["g", "gm", "gms", "gr", "gram", "grams", "grm"],
  l: ["l", "lt", "ltr", "ltrs", "litre", "litres", "liter", "liters"],
  ml: ["ml", "mls", "millilitre", "milliliter"],
  pcs: ["pcs", "pc", "piece", "pieces", "nos", "no", "number", "unit", "units", "ea", "each", "qty", "u"],
  dozen: ["dozen", "dz", "doz"],
  pack: ["pack", "packs", "pkt", "pkts", "packet", "packets"],
  box: ["box", "boxes", "bx", "case", "cases", "ctn", "carton"],
  bag: ["bag", "bags"],
  bottle: ["bottle", "bottles", "btl"],
};
const UNIT_LOOKUP = Object.fromEntries(
  Object.entries(UNIT_ALIASES).flatMap(([unit, list]) => list.map((a) => [a, unit]))
);

export function normalizeUnit(v) {
  if (isEmpty(v)) return { value: null };
  const key = String(v).trim().toLowerCase().replace(/\.$/, "");
  const unit = UNIT_LOOKUP[key];
  if (!unit) return { error: `has an unknown unit "${String(v).trim()}"` };
  return { value: unit };
}

// How many of `to` one `from` is. null when the units cannot be converted.
const FACTORS = { kg: { g: 1000 }, g: { kg: 0.001 }, l: { ml: 1000 }, ml: { l: 0.001 }, dozen: { pcs: 12 } };
export function unitFactor(from, to) {
  if (!from || !to || from === to) return 1;
  return FACTORS[from]?.[to] ?? null;
}

/** Quantities: decimals allowed ("1.5", "0.250"), with an optional unit suffix ("2 kg", "500g"). */
export function parseQuantity(v, { allowNegative = false, allowZero = false } = {}) {
  if (isEmpty(v)) return { value: null };
  let unit = null;
  let n;
  if (typeof v === "number") {
    n = v;
  } else {
    const s = String(v).trim().replace(/,/g, "");
    const m = /^(-?\d*\.?\d+)\s*([A-Za-z.]+)?$/.exec(s);
    if (!m) return { error: "is not a valid quantity" };
    n = Number(m[1]);
    if (m[2]) {
      const u = normalizeUnit(m[2]);
      if (u.error) return u;
      unit = u.value;
    }
  }
  if (!Number.isFinite(n)) return { error: "is not a valid quantity" };
  if (n < 0 && !allowNegative) return { error: "must not be negative" };
  if (n === 0 && !allowZero) return { error: "must be greater than zero" };
  if (Math.abs(n) > 1e7) return { error: "is unrealistically large" };
  return { value: Math.round(n * 1000) / 1000, unit };
}

export function parseInteger(v, { min = 0, max = 1e9 } = {}) {
  if (isEmpty(v)) return { value: null };
  const n = Number(String(v).replace(/,/g, "").trim());
  if (!Number.isInteger(n) || n < min || n > max) return { error: "is not a valid whole number" };
  return { value: n };
}

export function parsePercent(v) {
  if (isEmpty(v)) return { value: null };
  const n = Number(String(v).replace(/%/g, "").trim());
  if (!Number.isFinite(n) || n < 0 || n > 100) return { error: "is not a valid percentage" };
  return { value: n };
}

export function parsePhone(v) {
  if (isEmpty(v)) return { value: null };
  const digits = String(v).replace(/[^\d+]/g, "");
  const bare = digits.replace(/^\+?91(?=\d{10}$)/, "").replace(/^0(?=\d{10}$)/, "");
  if (!/^\+?\d{6,15}$/.test(bare)) return { error: "is not a valid phone number" };
  return { value: bare };
}

export function parseEmail(v) {
  if (isEmpty(v)) return { value: null };
  const s = String(v).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) || s.length > 254) return { error: "is not a valid email" };
  return { value: s };
}

const PAYMENT_METHODS = {
  cash: "Cash",
  upi: "UPI", gpay: "UPI", phonepe: "UPI", paytm: "UPI", "google pay": "UPI", bhim: "UPI",
  card: "Card", "credit card": "Card", "debit card": "Card", cc: "Card", dc: "Card", visa: "Card", mastercard: "Card", rupay: "Card",
  "net banking": "NetBanking", netbanking: "NetBanking", neft: "NetBanking", rtgs: "NetBanking", imps: "NetBanking", bank: "NetBanking",
  wallet: "Wallet",
  credit: "Credit", "on credit": "Credit", "on account": "Credit", khata: "Credit",
  cheque: "Cheque", check: "Cheque",
  mixed: "Mixed", split: "Mixed", multiple: "Mixed",
};
export function parsePaymentMethod(v) {
  if (isEmpty(v)) return { value: null };
  const key = String(v).trim().toLowerCase();
  return { value: PAYMENT_METHODS[key] || String(v).trim().slice(0, 40) };
}

const PAYMENT_STATUSES = {
  paid: "Completed", completed: "Completed", success: "Completed", successful: "Completed", settled: "Completed", received: "Completed",
  pending: "Pending", due: "Pending", unpaid: "Pending", credit: "Pending", partial: "Partially Paid", "partially paid": "Partially Paid",
  failed: "Failed", declined: "Failed",
  refunded: "Refunded", cancelled: "Cancelled", canceled: "Cancelled", void: "Cancelled",
};
export function parsePaymentStatus(v) {
  if (isEmpty(v)) return { value: null };
  const s = PAYMENT_STATUSES[String(v).trim().toLowerCase()];
  if (!s) return { error: `has an unknown payment status "${String(v).trim()}"` };
  return { value: s };
}

const TXN_TYPES = {
  sale: "sale", sales: "sale", invoice: "sale", s: "sale", "tax invoice": "sale", bill: "sale",
  return: "return", returns: "return", "sales return": "return", refund: "return", "credit note": "return", r: "return", cn: "return",
};
export function parseTransactionType(v) {
  if (isEmpty(v)) return { value: null };
  const t = TXN_TYPES[String(v).trim().toLowerCase()];
  if (!t) return { error: `has an unknown transaction type "${String(v).trim()}"` };
  return { value: t };
}

const MOVEMENT_TYPES = {
  in: "STOCK_IN", "stock in": "STOCK_IN", inward: "STOCK_IN", receipt: "STOCK_IN", grn: "STOCK_IN", purchase: "STOCK_IN",
  out: "STOCK_OUT", "stock out": "STOCK_OUT", outward: "STOCK_OUT", issue: "STOCK_OUT", sale: "STOCK_OUT",
  adjustment: "ADJUSTMENT", adjust: "ADJUSTMENT", correction: "ADJUSTMENT",
  damage: "DAMAGED", damaged: "DAMAGED", breakage: "DAMAGED",
  expired: "EXPIRED", expiry: "EXPIRED",
  return: "RETURN", "customer return": "RETURN", "sales return": "RETURN",
  "purchase return": "SUPPLIER_RETURN", "supplier return": "SUPPLIER_RETURN",
  transfer: "TRANSFER", "transfer in": "TRANSFER_IN", "transfer out": "TRANSFER_OUT",
  opening: "OPENING_BALANCE", "opening balance": "OPENING_BALANCE",
};
export function parseMovementType(v) {
  if (isEmpty(v)) return { value: null };
  const t = MOVEMENT_TYPES[String(v).trim().toLowerCase()];
  if (!t) return { error: `has an unknown movement type "${String(v).trim()}"` };
  return { value: t };
}

// Cells that start with = + - @ (or a tab/CR) can run as formulas in Excel/Sheets.
// Numbers such as -12.5 are left alone.
export function csvCell(v) {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(rows) {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
