import mongoose from "mongoose";

export const IMPORT_TYPES = [
  "sales",
  "products",
  "opening_inventory",
  "purchases",
  "customers",
  "suppliers",
  "categories",
  "stock_movements",
];

export const IMPORT_STATUSES = [
  "uploading", // rows are being sent in chunks
  "validated", // all rows staged and checked; waiting for the user to confirm
  "processing", // committing in batches
  "completed",
  "completed_with_errors",
  "failed",
  "cancelled",
];

const DataSourceSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    branchId: { type: String, default: null },
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ["billing_software", "erp", "pos", "spreadsheet", "accounting", "other"],
      default: "billing_software",
    },
    software: String,
    notes: String,
    status: { type: String, enum: ["active", "archived"], default: "active" },
    lastImportAt: { type: Date, default: null },
    importCount: { type: Number, default: 0 },
    createdBy: String,
  },
  { timestamps: true }
);
DataSourceSchema.index({ organizationId: 1, name: 1 }, { unique: true });

const ImportJobSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true },
    branchId: { type: String, required: true },
    importType: { type: String, enum: IMPORT_TYPES, required: true },
    dataSourceId: { type: String, default: null },
    mappingTemplateId: { type: String, default: null },
    fileName: String,
    fileType: { type: String, enum: ["csv", "xlsx", "xls"], required: true },
    fileSize: Number,
    // SHA-256 of the uploaded file, used to warn about re-uploading the same file.
    fileHash: { type: String, required: true },
    sheetName: String,
    encoding: String,
    headers: [String],
    // importField -> column header in the file
    mapping: { type: Map, of: String, default: {} },
    options: {
      dateFormat: { type: String, enum: ["auto", "DMY", "MDY", "YMD"], default: "auto" },
      unknownProducts: { type: String, enum: ["create", "reject"], default: "create" },
      // Products import: "keep" never changes prices of products that already exist.
      existingProducts: { type: String, enum: ["keep", "update"], default: "keep" },
    },
    // Unknown products in the file that look like an existing product, for the manager to confirm.
    productMatches: [
      {
        _id: false,
        key: String, // sku in the file, or "name:<lowercased name>"
        fileSku: String,
        fileName: String,
        candidateId: String,
        candidateSku: String,
        candidateName: String,
        score: Number,
        decision: { type: String, enum: ["use_existing", "create_new", null], default: null },
      },
    ],
    rolledBackAt: { type: Date, default: null },
    rollbackSummary: { type: mongoose.Schema.Types.Mixed, default: null },
    status: { type: String, enum: IMPORT_STATUSES, default: "uploading" },
    expectedRows: { type: Number, default: 0 },
    counts: {
      received: { type: Number, default: 0 },
      valid: { type: Number, default: 0 },
      warning: { type: Number, default: 0 },
      rejected: { type: Number, default: 0 },
      duplicate: { type: Number, default: 0 },
      committed: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
    },
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
    duplicateOfJobId: { type: String, default: null },
    error: { type: String, default: null },
    createdBy: String,
    createdByName: String,
    validatedAt: Date,
    processingStartedAt: Date,
    completedAt: Date,
    cancelledAt: Date,
  },
  { timestamps: true }
);
ImportJobSchema.index({ organizationId: 1, createdAt: -1 });
ImportJobSchema.index({ organizationId: 1, fileHash: 1, importType: 1 });

// Staged rows. Valid rows are committed in batches; rejected rows form the error report.
const ImportRowSchema = new mongoose.Schema(
  {
    organizationId: { type: String, required: true },
    importJobId: { type: String, required: true },
    rowNumber: { type: Number, required: true },
    // Raw cell values in file column order (stored as an array so headers never become keys).
    raw: [String],
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ["valid", "warning", "rejected", "duplicate", "committed", "skipped"],
      required: true,
    },
    issues: [{ field: String, message: String, level: { type: String, enum: ["error", "warning"] } }],
    // Grouping key: invoice number for sales/purchases, natural key for master data.
    groupKey: { type: String, default: null },
    rowHash: String,
    committedRef: { type: String, default: null },
  },
  { timestamps: false }
);
ImportRowSchema.index({ importJobId: 1, rowNumber: 1 }, { unique: true });
ImportRowSchema.index({ importJobId: 1, status: 1, groupKey: 1 });
ImportRowSchema.index({ importJobId: 1, rowHash: 1 });

const ColumnMappingSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    importType: { type: String, enum: IMPORT_TYPES, required: true },
    dataSourceId: { type: String, default: null },
    // Hash of the normalised, sorted header list: finds the template for the same export layout.
    headerSignature: { type: String, required: true },
    headers: [String],
    mapping: { type: Map, of: String, default: {} },
    options: {
      dateFormat: { type: String, default: "auto" },
    },
    useCount: { type: Number, default: 0 },
    lastUsedAt: Date,
    createdBy: String,
  },
  { timestamps: true }
);
ColumnMappingSchema.index({ organizationId: 1, importType: 1, name: 1 }, { unique: true });
ColumnMappingSchema.index({ organizationId: 1, importType: 1, headerSignature: 1 });

export const DataSource = mongoose.model("DataSource", DataSourceSchema, "data_sources");
export const ImportJob = mongoose.model("ImportJob", ImportJobSchema, "import_jobs");
export const ImportRow = mongoose.model("ImportRow", ImportRowSchema, "import_rows");
export const ColumnMapping = mongoose.model("ColumnMapping", ColumnMappingSchema, "column_mappings");
