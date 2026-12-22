import mongoose from "mongoose";

export const ML_JOB_STATUSES = ["queued", "running", "ingesting", "done", "failed"];
export const ML_LEVELS = ["product", "category", "store"];

// One training run sent to the Python ML service. The service keeps the heavy work;
// this record tracks it so any dashboard request can report progress and collect results.
const MlJobSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true },
    type: { type: String, enum: ["forecast"], default: "forecast" },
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
    metrics: { arima: Metric, prophet: Metric, seasonal_naive: Metric },
    backtest: { _id: false, foldDays: Number, folds: Number },
    modelErrors: { type: mongoose.Schema.Types.Mixed, default: undefined },
    forecastStart: String,
    forecasts: { _id: false, arima: ForecastValues, prophet: ForecastValues },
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

export const MlJob = mongoose.model("MlJob", MlJobSchema);
export const MlForecast = mongoose.model("MlForecast", MlForecastSchema);
