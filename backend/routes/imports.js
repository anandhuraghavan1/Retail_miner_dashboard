// Data Import Centre API. Files are parsed in the browser; rows arrive here in JSON chunks,
// are validated and staged, then committed in short, resumable batches (fits Vercel limits).
import express from "express";
import { Branch } from "../models/tenancy.js";
import { ColumnMapping, DataSource, IMPORT_TYPES, ImportJob, ImportRow } from "../models/imports.js";
import { HttpError, requireAuth, requireOrg, requirePermission, scoped } from "../middleware/auth.js";
import { audit } from "../services/audit.js";
import { genId } from "../services/ids.js";
import { DEFINITIONS, publicDefinitions } from "../services/imports/definitions.js";
import { finalizeValidation, pendingMatchCount, processBatch, refreshCounts } from "../services/imports/engine.js";
import { rollbackBlockReason, rollbackImport } from "../services/imports/rollback.js";
import { headerSignature, normalizeHeader, suggestMapping } from "../services/imports/mapping.js";
import { toCsv } from "../services/imports/parsers.js";
import { validateRow } from "../services/imports/validate.js";
import { compact, oneOf, pageParams, str } from "../utils/validate.js";

const router = express.Router();
const tenant = [requireAuth, requireOrg];
const manage = requirePermission("imports.manage");

const MAX_ROWS_PER_JOB = 250_000;
const MAX_ROWS_PER_CHUNK = 1000;
const MAX_COLUMNS = 200;
const MAX_CELL = 1000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function readHeaders(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, "The file has no header row.", "VALIDATION");
  if (raw.length > MAX_COLUMNS) throw new HttpError(400, `The file has more than ${MAX_COLUMNS} columns.`, "VALIDATION");
  const headers = raw.map((h, i) => {
    const s = String(h ?? "").trim().slice(0, 120);
    return s || `Column ${i + 1}`;
  });
  if (new Set(headers).size !== headers.length) {
    throw new HttpError(400, "Column headers must be unique. Rename the repeated column and upload again.", "VALIDATION");
  }
  return headers;
}

function readMapping(importType, raw, headers) {
  if (!raw || typeof raw !== "object") return {};
  const fields = new Set(DEFINITIONS[importType].fields.map((f) => f.key));
  const headerSet = new Set(headers);
  const mapping = {};
  const used = new Set();
  for (const [field, header] of Object.entries(raw)) {
    if (!fields.has(field) || typeof header !== "string" || !header) continue;
    if (!headerSet.has(header)) throw new HttpError(400, `Column "${header}" is not in the file.`, "VALIDATION");
    if (used.has(header)) throw new HttpError(400, `Column "${header}" is mapped to two fields.`, "VALIDATION");
    used.add(header);
    mapping[field] = header;
  }
  return mapping;
}

function missingRequired(importType, mapping) {
  const def = DEFINITIONS[importType];
  const missing = def.fields.filter((f) => f.required && !mapping[f.key]).map((f) => f.label);
  return missing;
}

async function loadJob(req, { lean = true } = {}) {
  const q = ImportJob.findOne(scoped(req, { id: req.params.id }));
  const job = lean ? await q.lean() : await q;
  if (!job) throw new HttpError(404, "Import not found.", "NOT_FOUND");
  return job;
}

function jobView(job) {
  const j = job.toObject ? job.toObject() : job;
  return { ...j, mapping: j.mapping instanceof Map ? Object.fromEntries(j.mapping) : j.mapping };
}

// ---------------------------------------------------------------- Definitions & mapping
router.get("/imports/types", tenant, (req, res) => {
  res.json({ types: publicDefinitions(), limits: { maxRows: MAX_ROWS_PER_JOB, maxFileBytes: MAX_FILE_BYTES, chunkSize: MAX_ROWS_PER_CHUNK } });
});

router.post("/imports/suggest-mapping", tenant, manage, async (req, res, next) => {
  try {
    const importType = oneOf(req.body.importType, IMPORT_TYPES, { field: "Import type", required: true });
    const headers = readHeaders(req.body.headers);
    const signature = headerSignature(headers);
    const template = await ColumnMapping.findOne(
      scoped(req, { importType, headerSignature: signature })
    )
      .sort({ lastUsedAt: -1 })
      .lean();
    const suggestion = suggestMapping(importType, headers);
    if (template) {
      // Same layout, possibly different column order or letter case: map by normalised header.
      const byNorm = new Map(headers.map((h) => [normalizeHeader(h), h]));
      const tmpl = Object.fromEntries(
        Object.entries(template.mapping || {})
          .map(([field, h]) => [field, byNorm.get(normalizeHeader(h))])
          .filter(([, h]) => h)
      );
      return res.json({
        mapping: tmpl,
        confidence: Object.fromEntries(Object.keys(tmpl).map((k) => [k, 1])),
        template: { id: template.id, name: template.name, options: template.options },
        signature,
      });
    }
    res.json({ ...suggestion, template: null, signature });
  } catch (err) {
    next(err);
  }
});

router.get("/imports/mappings", tenant, async (req, res, next) => {
  try {
    const filter = scoped(req);
    if (req.query.importType) filter.importType = oneOf(req.query.importType, IMPORT_TYPES);
    res.json(await ColumnMapping.find(filter).sort({ lastUsedAt: -1, createdAt: -1 }).lean());
  } catch (err) {
    next(err);
  }
});

router.post("/imports/mappings", tenant, manage, async (req, res, next) => {
  try {
    const importType = oneOf(req.body.importType, IMPORT_TYPES, { field: "Import type", required: true });
    const headers = readHeaders(req.body.headers);
    const mapping = readMapping(importType, req.body.mapping, headers);
    const name = str(req.body.name, { max: 80, required: true, field: "Template name" });
    const dataSourceId = str(req.body.dataSourceId, { max: 60 }) || null;
    if (dataSourceId && !(await DataSource.exists(scoped(req, { id: dataSourceId })))) {
      throw new HttpError(400, "Unknown data source.", "VALIDATION");
    }
    const doc = await ColumnMapping.findOneAndUpdate(
      scoped(req, { importType, name }),
      {
        $set: {
          headers,
          headerSignature: headerSignature(headers),
          mapping,
          dataSourceId,
          "options.dateFormat": oneOf(req.body.dateFormat, ["auto", "DMY", "MDY", "YMD"]) || "auto",
        },
        $setOnInsert: { id: genId("MAP"), organizationId: req.org.id, createdBy: req.user.id },
      },
      { upsert: true, new: true }
    ).lean();
    await audit(req, "mapping_template.saved", { entityType: "column_mapping", entityId: doc.id });
    res.status(201).json(doc);
  } catch (err) {
    next(err);
  }
});

router.delete("/imports/mappings/:id", tenant, manage, async (req, res, next) => {
  try {
    const r = await ColumnMapping.deleteOne(scoped(req, { id: req.params.id }));
    if (!r.deletedCount) throw new HttpError(404, "Template not found.", "NOT_FOUND");
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Data sources
function readDataSource(body, { partial = false } = {}) {
  return compact({
    name: str(body.name, { max: 80, required: !partial, field: "Name" }),
    type: oneOf(body.type, ["billing_software", "erp", "pos", "spreadsheet", "accounting", "other"], { field: "Type" }),
    software: str(body.software, { max: 80, field: "Software" }),
    notes: str(body.notes, { max: 500, field: "Notes" }),
    status: oneOf(body.status, ["active", "archived"], { field: "Status" }),
    branchId: body.branchId === null ? null : str(body.branchId, { max: 60 }),
  });
}

router.get("/data-sources", tenant, async (req, res, next) => {
  try {
    const sources = await DataSource.find(scoped(req)).sort({ createdAt: -1 }).lean();
    const [templates, jobs] = await Promise.all([
      ColumnMapping.aggregate([{ $match: scoped(req) }, { $group: { _id: "$dataSourceId", n: { $sum: 1 } } }]),
      ImportJob.aggregate([
        { $match: scoped(req) },
        { $group: { _id: "$dataSourceId", n: { $sum: 1 }, rows: { $sum: "$counts.committed" } } },
      ]),
    ]);
    const t = new Map(templates.map((x) => [x._id, x.n]));
    const j = new Map(jobs.map((x) => [x._id, x]));
    res.json(
      sources.map((s) => ({ ...s, templateCount: t.get(s.id) || 0, jobCount: j.get(s.id)?.n || 0, rowsImported: j.get(s.id)?.rows || 0 }))
    );
  } catch (err) {
    next(err);
  }
});

router.post("/data-sources", tenant, manage, async (req, res, next) => {
  try {
    const data = readDataSource(req.body);
    if (data.branchId && !(await Branch.exists({ id: data.branchId, organizationId: req.org.id }))) {
      throw new HttpError(400, "Unknown branch.", "VALIDATION");
    }
    const created = await DataSource.create({ ...data, id: genId("SRC"), organizationId: req.org.id, createdBy: req.user.id });
    await audit(req, "data_source.created", { entityType: "data_source", entityId: created.id });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.put("/data-sources/:id", tenant, manage, async (req, res, next) => {
  try {
    const data = readDataSource(req.body, { partial: true });
    if (data.branchId && !(await Branch.exists({ id: data.branchId, organizationId: req.org.id }))) {
      throw new HttpError(400, "Unknown branch.", "VALIDATION");
    }
    const updated = await DataSource.findOneAndUpdate(scoped(req, { id: req.params.id }), { $set: data }, { new: true }).lean();
    if (!updated) throw new HttpError(404, "Data source not found.", "NOT_FOUND");
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Import jobs
router.get("/import-jobs", tenant, async (req, res, next) => {
  try {
    const { page, limit, skip } = pageParams(req.query, { defaultLimit: 20, maxLimit: 100 });
    const filter = scoped(req);
    if (req.query.importType) filter.importType = oneOf(req.query.importType, IMPORT_TYPES);
    if (req.query.status) filter.status = str(req.query.status, { max: 30 });
    if (req.query.dataSourceId) filter.dataSourceId = str(req.query.dataSourceId, { max: 60 });
    const [items, total] = await Promise.all([
      ImportJob.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ImportJob.countDocuments(filter),
    ]);
    res.json({ items: items.map(jobView), total, page, limit });
  } catch (err) {
    next(err);
  }
});

/** Creates an import job (step 1 of an import). Shared with POST /api/ml/history/import. */
export async function createImportJob(req, res) {
  const importType = oneOf(req.body.importType, IMPORT_TYPES, { field: "Import type", required: true });
  const fileType = oneOf(req.body.fileType, ["csv", "xlsx", "xls"], { field: "File type", required: true });
  const fileHash = str(req.body.fileHash, { max: 64, required: true, field: "File hash" });
  if (!/^[a-f0-9]{64}$/.test(fileHash)) throw new HttpError(400, "File hash is not valid.", "VALIDATION");
  const fileSize = Number(req.body.fileSize) || 0;
  if (fileSize > MAX_FILE_BYTES) throw new HttpError(413, "Files larger than 50 MB are not supported.", "FILE_TOO_LARGE");
  const expectedRows = Number.parseInt(req.body.expectedRows, 10) || 0;
  if (expectedRows < 1) throw new HttpError(400, "The file has no data rows.", "VALIDATION");
  if (expectedRows > MAX_ROWS_PER_JOB) {
    throw new HttpError(413, `Split files above ${MAX_ROWS_PER_JOB.toLocaleString("en-IN")} rows into smaller files.`, "TOO_MANY_ROWS");
  }
  const headers = readHeaders(req.body.headers);
  const mapping = readMapping(importType, req.body.mapping, headers);
  const missing = missingRequired(importType, mapping);
  if (missing.length) throw new HttpError(400, `Map these required fields: ${missing.join(", ")}.`, "VALIDATION");

  // Branch: the one chosen for the import (verified), else the active/primary branch.
  let branchId = str(req.body.branchId, { max: 60 }) || req.branchId;
  if (branchId) {
    const ok = await Branch.exists({ id: branchId, organizationId: req.org.id });
    const allowed = !req.member.branchIds?.length || req.member.branchIds.includes(branchId);
    if (!ok || !allowed) throw new HttpError(403, "You cannot import into this branch.", "FORBIDDEN_BRANCH");
  } else {
    branchId = (await Branch.findOne({ organizationId: req.org.id, isPrimary: true }).lean())?.id;
  }
  if (!branchId) throw new HttpError(400, "Create a branch before importing.", "VALIDATION");

  const dataSourceId = str(req.body.dataSourceId, { max: 60 }) || null;
  if (dataSourceId && !(await DataSource.exists(scoped(req, { id: dataSourceId })))) {
    throw new HttpError(400, "Unknown data source.", "VALIDATION");
  }
  const previous = await ImportJob.findOne(
    scoped(req, { fileHash, importType, status: { $in: ["completed", "completed_with_errors", "processing"] } })
  )
    .sort({ createdAt: -1 })
    .lean();
  if (previous && req.body.allowDuplicateFile !== true) {
    return res.status(409).json({
      error: "This file was already imported. Re-importing will skip records that already exist.",
      code: "DUPLICATE_FILE",
      previousJobId: previous.id,
    });
  }

  const mappingTemplateId = str(req.body.mappingTemplateId, { max: 60 }) || null;
  const job = await ImportJob.create({
    id: genId("IMP"),
    organizationId: req.org.id,
    branchId,
    importType,
    dataSourceId,
    mappingTemplateId,
    fileName: str(req.body.fileName, { max: 200 }) || "upload",
    fileType,
    fileSize,
    fileHash,
    sheetName: str(req.body.sheetName, { max: 100 }),
    encoding: str(req.body.encoding, { max: 30 }),
    headers,
    mapping,
    options: compact({
      dateFormat: oneOf(req.body.options?.dateFormat, ["auto", "DMY", "MDY", "YMD"]) || "auto",
      unknownProducts: oneOf(req.body.options?.unknownProducts, ["create", "reject"]) || "create",
      existingProducts: oneOf(req.body.options?.existingProducts, ["keep", "update"]) || "keep",
    }),
    expectedRows,
    duplicateOfJobId: previous?.id || null,
    createdBy: req.user.id,
    createdByName: req.user.name,
  });
  if (mappingTemplateId) {
    await ColumnMapping.updateOne(scoped(req, { id: mappingTemplateId }), { $inc: { useCount: 1 }, $set: { lastUsedAt: new Date() } });
  }
  await audit(req, "import.created", {
    entityType: "import_job",
    entityId: job.id,
    details: { importType, fileName: job.fileName, rows: expectedRows },
  });
  res.status(201).json(jobView(job));
}

router.post("/import-jobs", tenant, manage, async (req, res, next) => {
  try {
    await createImportJob(req, res);
  } catch (err) {
    next(err);
  }
});

router.get("/import-jobs/:id", tenant, async (req, res, next) => {
  try {
    res.json(jobView(await loadJob(req)));
  } catch (err) {
    next(err);
  }
});

// Upload one chunk of rows. Re-sending a chunk is safe (rows are keyed by row number).
router.post("/import-jobs/:id/rows", tenant, manage, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    if (job.status !== "uploading") throw new HttpError(409, "Rows can no longer be added to this import.", "INVALID_STATE");
    const rows = req.body.rows;
    const startRow = Number.parseInt(req.body.startRow, 10);
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS_PER_CHUNK) {
      throw new HttpError(400, `Send between 1 and ${MAX_ROWS_PER_CHUNK} rows per request.`, "VALIDATION");
    }
    if (!(startRow >= 1) || startRow + rows.length - 1 > job.expectedRows) {
      throw new HttpError(400, "Row numbers are out of range.", "VALIDATION");
    }
    const mapping = job.mapping instanceof Map ? Object.fromEntries(job.mapping) : job.mapping;
    const ops = rows.map((cells, i) => {
      if (!Array.isArray(cells)) throw new HttpError(400, "Each row must be a list of cells.", "VALIDATION");
      // Cell values are data only: coerced to bounded strings, never interpreted as instructions or queries.
      const raw = job.headers.map((_, c) => {
        const v = cells[c];
        return v === null || v === undefined ? "" : String(v).slice(0, MAX_CELL);
      });
      const result = validateRow(job.importType, { headers: job.headers, mapping, raw, options: job.options, timeZone: req.org.timezone || "Asia/Kolkata" });
      const rowNumber = startRow + i;
      return {
        updateOne: {
          filter: { importJobId: job.id, rowNumber },
          update: {
            $set: {
              organizationId: req.org.id,
              importJobId: job.id,
              rowNumber,
              raw,
              data: result.data,
              status: result.status,
              issues: result.issues,
              groupKey: result.groupKey ?? null,
              rowHash: result.rowHash ?? null,
            },
          },
          upsert: true,
        },
      };
    });
    await ImportRow.bulkWrite(ops, { ordered: false });
    const received = await ImportRow.countDocuments({ importJobId: job.id });
    await ImportJob.updateOne({ id: job.id }, { $set: { "counts.received": received } });
    res.json({ received, expected: job.expectedRows });
  } catch (err) {
    next(err);
  }
});

// All chunks are in: run cross-row and database checks, then wait for confirmation.
router.post("/import-jobs/:id/validate", tenant, manage, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    if (job.status !== "uploading") throw new HttpError(409, "This import has already been validated.", "INVALID_STATE");
    const received = await ImportRow.countDocuments({ importJobId: job.id });
    if (received !== job.expectedRows) {
      throw new HttpError(409, `Only ${received} of ${job.expectedRows} rows have been received. Resume the upload.`, "INCOMPLETE");
    }
    const counts = await finalizeValidation(job);
    const updated = await ImportJob.findOneAndUpdate(
      { id: job.id, status: "uploading" },
      { $set: { status: "validated", validatedAt: new Date(), counts } },
      { new: true }
    ).lean();
    res.json(jobView(updated || (await loadJob(req))));
  } catch (err) {
    next(err);
  }
});

router.get("/import-jobs/:id/rows", tenant, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    const { page, limit, skip } = pageParams(req.query, { defaultLimit: 50, maxLimit: 200 });
    const filter = { importJobId: job.id };
    const status = str(req.query.status, { max: 40 });
    if (status === "issues") filter.status = { $in: ["rejected", "warning", "duplicate", "skipped"] };
    else if (status) filter.status = { $in: status.split(",").slice(0, 6) };
    const [items, total] = await Promise.all([
      ImportRow.find(filter).sort({ rowNumber: 1 }).skip(skip).limit(limit).select("-organizationId -__v").lean(),
      ImportRow.countDocuments(filter),
    ]);
    res.json({ items, total, page, limit, headers: job.headers });
  } catch (err) {
    next(err);
  }
});

// Commit the next batch. The client calls this until done=true; it can stop and resume any time.
// Product review: confirm whether unknown products in the file are existing catalogue products.
router.put("/import-jobs/:id/product-matches", tenant, manage, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    if (job.status !== "validated") throw new HttpError(409, "Matches can only be changed before the import starts.", "INVALID_STATE");
    const decisions = req.body.decisions && typeof req.body.decisions === "object" ? req.body.decisions : {};
    const all = oneOf(req.body.all, ["use_existing", "create_new"]);
    const matches = (job.productMatches || []).map((m) => {
      const d = all || oneOf(decisions[m.key], ["use_existing", "create_new"]);
      return d ? { ...m, decision: d } : m;
    });
    await ImportJob.updateOne({ id: job.id }, { $set: { productMatches: matches } });
    await audit(req, "import.matches_reviewed", {
      entityType: "import_job",
      entityId: job.id,
      details: { useExisting: matches.filter((m) => m.decision === "use_existing").length, createNew: matches.filter((m) => m.decision === "create_new").length },
    });
    res.json(jobView(await loadJob(req)));
  } catch (err) {
    next(err);
  }
});

router.post("/import-jobs/:id/rollback", tenant, manage, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    const reason = rollbackBlockReason(job);
    if (reason) throw new HttpError(409, reason, "ROLLBACK_NOT_ALLOWED");
    const summary = await rollbackImport(job);
    await audit(req, "import.rolled_back", { entityType: "import_job", entityId: job.id, details: summary });
    res.json(jobView(await loadJob(req)));
  } catch (err) {
    next(err);
  }
});

router.post("/import-jobs/:id/process", tenant, manage, async (req, res, next) => {
  try {
    let job = await loadJob(req);
    if (job.status === "validated" && pendingMatchCount(job) > 0) {
      throw new HttpError(
        409,
        `Review ${pendingMatchCount(job)} possible product match(es) before importing.`,
        "MATCH_REVIEW_REQUIRED"
      );
    }
    if (job.status === "validated") {
      job = await ImportJob.findOneAndUpdate(
        { id: job.id, status: "validated" },
        { $set: { status: "processing", processingStartedAt: new Date() } },
        { new: true }
      ).lean();
      if (!job) job = await loadJob(req);
      await audit(req, "import.confirmed", { entityType: "import_job", entityId: req.params.id });
    }
    if (job.status === "cancelled") throw new HttpError(409, "This import was cancelled.", "CANCELLED");
    if (["completed", "completed_with_errors"].includes(job.status)) {
      return res.json({ done: true, status: job.status, counts: job.counts, summary: job.summary });
    }
    if (job.status !== "processing") throw new HttpError(409, "Validate the import before processing it.", "INVALID_STATE");
    try {
      const result = await processBatch(job);
      if (result.done) {
        await audit(req, "import.completed", { entityType: "import_job", entityId: job.id, details: result.counts });
      }
      res.json(result);
    } catch (err) {
      await ImportJob.updateOne({ id: job.id }, { $set: { error: err.message } });
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

router.post("/import-jobs/:id/cancel", tenant, manage, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    if (["completed", "completed_with_errors", "cancelled"].includes(job.status)) {
      throw new HttpError(409, "This import can no longer be cancelled.", "INVALID_STATE");
    }
    await ImportJob.updateOne({ id: job.id }, { $set: { status: "cancelled", cancelledAt: new Date() } });
    const counts = await refreshCounts(job.id);
    // Rows never committed are no longer needed; committed records stay (each is a complete invoice/record).
    await ImportRow.deleteMany({ importJobId: job.id, status: { $in: ["valid", "warning"] } });
    await audit(req, "import.cancelled", { entityType: "import_job", entityId: job.id, details: { committed: counts.committed } });
    res.json(jobView(await loadJob(req)));
  } catch (err) {
    next(err);
  }
});

router.get("/import-jobs/:id/error-report", tenant, async (req, res, next) => {
  try {
    const job = await loadJob(req);
    const includeWarnings = req.query.include === "all";
    const statuses = includeWarnings ? ["rejected", "warning", "duplicate", "skipped"] : ["rejected"];
    const rows = await ImportRow.find({ importJobId: job.id, status: { $in: statuses } })
      .sort({ rowNumber: 1 })
      .limit(MAX_ROWS_PER_JOB)
      .lean();
    const lines = [["Row", "Status", "Problems", ...job.headers]];
    for (const r of rows) {
      // +1: spreadsheet row number including the header row.
      lines.push([r.rowNumber + 1, r.status, (r.issues || []).map((i) => i.message).join("; "), ...r.raw]);
    }
    const name = `${job.importType}-${job.id}-${includeWarnings ? "issues" : "rejected"}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    // BOM so Excel opens UTF-8 (₹, regional names) correctly.
    res.send(`﻿${toCsv(lines)}`);
  } catch (err) {
    next(err);
  }
});

export default router;
