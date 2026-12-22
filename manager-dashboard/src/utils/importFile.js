import * as XLSX from "xlsx";

// Files are parsed in the browser; only the rows are sent to the server, in small chunks.
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const ALLOWED = { csv: "csv", txt: "csv", xlsx: "xlsx", xls: "xls" };

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Billing software exports CSV as UTF-8 (with or without BOM), UTF-16, or Windows-1252.
function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8-bom" };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}

function cellToString(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function sheetRows(sheet) {
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "", blankrows: true });
  return rows.map((r) => r.map(cellToString));
}

// Exports often start with a title or address block; the header is the first row with 2+ filled cells.
function splitHeader(rows) {
  const limit = Math.min(rows.length, 15);
  let headerIndex = 0;
  for (let i = 0; i < limit; i++) {
    if (rows[i].filter((c) => c.trim() !== "").length >= 2) {
      headerIndex = i;
      break;
    }
  }
  const headerRow = rows[headerIndex] || [];
  let width = headerRow.length;
  while (width > 0 && headerRow[width - 1].trim() === "") width--;
  const headers = headerRow.slice(0, width).map((h, i) => h.trim() || `Column ${i + 1}`);
  // Make repeated header names unique ("Amount", "Amount (2)").
  const seen = new Map();
  const unique = headers.map((h) => {
    const n = (seen.get(h) || 0) + 1;
    seen.set(h, n);
    return n === 1 ? h : `${h} (${n})`;
  });
  const data = rows.slice(headerIndex + 1).map((r) => r.slice(0, width));
  while (data.length && data[data.length - 1].every((c) => c.trim() === "")) data.pop();
  return { headers: unique, rows: data, headerRowIndex: headerIndex };
}

export async function readImportFile(file, { sheetName } = {}) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const fileType = ALLOWED[ext];
  if (!fileType) throw new Error("Only CSV and Excel files (.csv, .xlsx, .xls) can be imported.");
  if (file.size === 0) throw new Error("The file is empty.");
  if (file.size > MAX_FILE_BYTES) throw new Error("Files larger than 50 MB are not supported. Split the export by date range.");

  const buffer = await file.arrayBuffer();
  const fileHash = await sha256Hex(buffer);
  let workbook;
  let encoding = null;
  try {
    if (fileType === "csv") {
      const decoded = decodeText(buffer);
      encoding = decoded.encoding;
      // raw: keep every value as typed (no date or number guessing by the parser).
      workbook = XLSX.read(decoded.text, { type: "string", raw: true });
    } else {
      // Excel files are zip (xlsx) or OLE (xls) containers; anything else is refused.
      const sig = new Uint8Array(buffer.slice(0, 4));
      const isZip = sig[0] === 0x50 && sig[1] === 0x4b;
      const isOle = sig[0] === 0xd0 && sig[1] === 0xcf;
      if ((fileType === "xlsx" && !isZip) || (fileType === "xls" && !isOle && !isZip)) {
        throw new Error("This does not look like a valid Excel file.");
      }
      workbook = XLSX.read(buffer, { type: "array", cellDates: false, cellFormula: false, cellHTML: false, bookVBA: false });
    }
  } catch (err) {
    throw new Error(err.message?.startsWith("This does not") ? err.message : "The file could not be read. Save it again as CSV or .xlsx and retry.");
  }

  const sheetNames = workbook.SheetNames || [];
  const chosen = sheetName && sheetNames.includes(sheetName) ? sheetName : sheetNames.find((n) => workbook.Sheets[n]?.["!ref"]) || sheetNames[0];
  if (!chosen) throw new Error("The file has no sheets.");
  const { headers, rows, headerRowIndex } = splitHeader(sheetRows(workbook.Sheets[chosen]));
  if (headers.length < 2) throw new Error("Could not find a header row with column names.");
  if (rows.length === 0) throw new Error("The file has a header row but no data rows.");

  return {
    file,
    fileName: file.name,
    fileType,
    fileSize: file.size,
    fileHash,
    encoding,
    sheetNames,
    sheetName: chosen,
    headers,
    rows,
    headerRowIndex,
  };
}

/** Sends rows in chunks; resumable from any chunk. onProgress(sentRows). */
export async function uploadRowsInChunks(api, jobId, rows, { chunkSize = 500, startAt = 0, onProgress, isCancelled } = {}) {
  for (let i = startAt; i < rows.length; i += chunkSize) {
    if (isCancelled?.()) return false;
    let attempt = 0;
    for (;;) {
      try {
        await api.uploadImportRows(jobId, i + 1, rows.slice(i, i + chunkSize));
        break;
      } catch (err) {
        // Re-sending a chunk is safe on the server, so transient failures are retried.
        if (++attempt >= 3 || (err.status && err.status < 500 && err.status !== 429)) throw err;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    onProgress?.(Math.min(rows.length, i + chunkSize));
  }
  return true;
}

// Same formula-injection guard as the server: cells starting with = + - @ are prefixed with '.
function csvCell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function downloadCsv(fileName, rows) {
  const text = `﻿${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadTemplate(definition) {
  downloadCsv(`retailminer-${definition.type}-template.csv`, definition.sample);
}

export const STATUS_LABELS = {
  uploading: ["Uploading", "blue"],
  validated: ["Ready to import", "blue"],
  processing: ["Importing", "blue"],
  completed: ["Completed", "green"],
  completed_with_errors: ["Completed with errors", "amber"],
  failed: ["Failed", "red"],
  cancelled: ["Cancelled", "slate"],
};

export const ROW_STATUS = {
  valid: ["Valid", "green"],
  warning: ["Warning", "amber"],
  rejected: ["Rejected", "red"],
  duplicate: ["Duplicate", "slate"],
  committed: ["Imported", "green"],
  skipped: ["Skipped", "slate"],
};
