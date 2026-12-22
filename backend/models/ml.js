import mongoose from "mongoose";

export const ML_JOB_STATUSES = ["queued", "running", "ingesting", "done", "failed"];
export const ML_LEVELS = ["product", "category", "store"];

// One training run sent to the Python ML service. The service keeps the heavy work;
// this record tracks it so any dashboard request can report progress and collect results.
const MlJobSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true },
    type: { type: String, enum: ["forecast", "customers"], default: "forecast" },
    meta: { type: mongoose.Schema.Types.Mixed, default: undefined },
    remoteJobId: { type: String, default: null },
    status: { type: String, enum: ML_JOB_STATUSES, default: "queued" },
    progress: { done: { type: Number, default: 0 }, total: { type: Number, default: 0 } },
    summary: { type: mongoose.Schema.Types.Mixed, default: null },
    error: { type: String, default: null },
    models: [String],
    seriesCount: { type: Number, default: 0 },
    dataFrom: Date,
    dataThrough: Date,
    trigger: { type: String, enum: ["manual", "scheduled", "import"], default: "manual" },
    requestedBy: { type: String, default: null },
    startedAt: Date,
    finishedAt: Date,
  },
  { timestamps: true }
);
MlJobSchema.index({ organizationId: 1, createdAt: -1 });

// One unit of work in a training run (a series to forecast, or the customer analysis). Training runs
// inside the API in short batches: each request claims pending items, works until its time budget is
// spent and stores the results, so no request runs longer than the host allows.
const MlJobItemSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true },
    organizationId: { type: String, required: true },
    idx: { type: Number, required: true },
    status: { type: String, enum: ["pending", "running", "done"], default: "pending" },
    attempts: { type: Number, default: 0 },
    leaseUntil: { type: Date, default: null },
    input: { type: mongoose.Schema.Types.Mixed, default: null },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);
MlJobItemSchema.index({ jobId: 1, status: 1, idx: 1 });
MlJobItemSchema.index({ jobId: 1, idx: 1 }, { unique: true });

const ForecastValues = { _id: false, mean: [Number], lower: [Number], upper: [Number] };
const Metric = { _id: false, mae: Number, rmse: Number, wape: Number, mape: Number };

// Latest forecast per series (product, category or the whole store). Replaced on each training run,
// so pages read stored results instead of retraining.
const MlForecastSchema = new mongoose.Schema(
  {
    organizationId: { type: String, required: true },
    jobId: { type: String, required: true },
    level: { type: String, enum: ML_LEVELS, required: true },
    key: { type: String, required: true },
    name: String,
    category: String,
    unit: String,
    status: { type: String, enum: ["ready", "insufficient", "failed"], required: true },
    reason: String,
    bestModel: String,
    metrics: { arima: Metric, holt_winters: Metric, prophet: Metric, seasonal_naive: Metric },
    backtest: { _id: false, foldDays: Number, folds: Number },
    modelErrors: { type: mongoose.Schema.Types.Mixed, default: undefined },
    forecastStart: String,
    forecasts: { _id: false, arima: ForecastValues, holt_winters: ForecastValues, prophet: ForecastValues },
    history: { _id: false, start: String, values: [Number] },
    seasonality: { type: mongoose.Schema.Types.Mixed, default: null },
    growthPct: Number,
    last30Actual: Number,
    next30Forecast: Number,
    historyDays: Number,
    saleDays: Number,
    dataThrough: String,
    interval: Number,
    generatedAt: Date,
  },
  { timestamps: true }
);
MlForecastSchema.index({ organizationId: 1, level: 1, key: 1 }, { unique: true });
MlForecastSchema.index({ organizationId: 1, level: 1, status: 1, next30Forecast: -1 });

export const REORDER_SEVERITIES = ["critical", "high", "medium", "low"];
export const REORDER_STATUSES = ["open", "acknowledged", "ordered", "dismissed", "resolved"];

// One alert per product while it is active (open, acknowledged or ordered). Re-evaluation updates the
// active alert in place instead of creating duplicates.
const ReorderAlertSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    sku: { type: String, required: true },
    name: String,
    category: String,
    unit: String,
    severity: { type: String, enum: REORDER_SEVERITIES, required: true },
    status: { type: String, enum: REORDER_STATUSES, default: "open" },
    active: { type: Boolean, default: true },
    // Inventory position = available + incoming - reserved
    available: Number,
    incoming: Number,
    reserved: Number,
    inventoryPosition: Number,
    // ROP = demand during lead time + safety stock
    dailyDemand: Number,
    leadTimeDays: Number,
    leadTimeAssumed: Boolean,
    leadTimeDemand: Number,
    safetyStock: Number,
    reorderPoint: Number,
    reviewDays: Number,
    recommendedQty: Number,
    coverageDays: Number,
    stockoutDate: Date,
    unitCost: Number,
    estimatedCost: Number,
    model: String,
    forecastWape: Number,
    forecastDataThrough: String,
    supplierId: String,
    supplierName: String,
    poNumber: { type: String, default: null },
    firstDetectedAt: Date,
    lastEvaluatedAt: Date,
    acknowledgedBy: String,
    acknowledgedAt: Date,
    dismissedBy: String,
    dismissedAt: Date,
    dismissedUntil: Date,
    dismissReason: String,
    resolvedAt: Date,
    resolution: String,
  },
  { timestamps: true }
);
ReorderAlertSchema.index({ organizationId: 1, productId: 1 }, { unique: true, partialFilterExpression: { active: true } });
ReorderAlertSchema.index({ organizationId: 1, active: 1, severity: 1 });

// Per-business ML settings and bookkeeping.
const MlSettingsSchema = new mongoose.Schema(
  {
    organizationId: { type: String, required: true, unique: true },
    serviceLevelPct: { type: Number, default: 95 },
    defaultLeadTimeDays: { type: Number, default: 7 },
    reviewDays: { type: Number, default: 14 },
    reorderCheckedAt: { type: Date, default: null },
    // Automatic retraining by the daily scheduler; only for businesses that have trained once.
    autoTrain: { type: String, enum: ["off", "daily", "weekly"], default: "weekly" },
    lastScheduledRunAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Latest customer model run per business: segmentation and CLV summaries (no per-customer rows).
const MlCustomerModelSchema = new mongoose.Schema(
  {
    organizationId: { type: String, required: true, unique: true },
    jobId: String,
    status: String,
    asOf: String,
    customers: Number,
    segmentation: { type: mongoose.Schema.Types.Mixed, default: null },
    clv: { type: mongoose.Schema.Types.Mixed, default: null },
    // Gross margin from product cost prices, when enough sales have a known cost.
    marginPct: { type: Number, default: null },
    marginCoverage: { type: Number, default: null },
    generatedAt: Date,
  },
  { timestamps: true }
);

// Per-customer model output.
const MlCustomerScoreSchema = new mongoose.Schema(
  {
    organizationId: { type: String, required: true },
    customerId: { type: String, required: true },
    jobId: String,
    recencyDays: Number,
    orders: Number,
    revenue: Number,
    cluster: Number,
    clusterName: String,
    r: Number,
    f: Number,
    m: Number,
    rfmSegment: String,
    pAlive: Number,
    expectedSpend: Number,
    purchases3m: Number,
    purchases6m: Number,
    purchases12m: Number,
    value3m: Number,
    value6m: Number,
    value12m: Number,
  },
  { timestamps: true }
);
MlCustomerScoreSchema.index({ organizationId: 1, customerId: 1 }, { unique: true });
MlCustomerScoreSchema.index({ organizationId: 1, value12m: -1 });
MlCustomerScoreSchema.index({ organizationId: 1, clusterName: 1 });

export const MlJob = mongoose.model("MlJob", MlJobSchema);
export const MlJobItem = mongoose.model("MlJobItem", MlJobItemSchema);
export const MlCustomerModel = mongoose.model("MlCustomerModel", MlCustomerModelSchema);
export const MlCustomerScore = mongoose.model("MlCustomerScore", MlCustomerScoreSchema);
export const ReorderAlert = mongoose.model("ReorderAlert", ReorderAlertSchema);
export const MlSettings = mongoose.model("MlSettings", MlSettingsSchema);
export const MlForecast = mongoose.model("MlForecast", MlForecastSchema);
