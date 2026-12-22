import mongoose from "mongoose";

// Every business record carries organizationId (tenant) and, where it applies, branchId.
// Global `id` fields stay globally unique (generated with services/ids.js); natural keys
// such as SKU, barcode and offer code are unique per organization.
const tenantFields = {
  organizationId: { type: String, index: true },
  branchId: { type: String, default: null },
};

const nonEmptyString = (field) => ({ [field]: { $type: "string", $gt: "" } });

const CategorySchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    slug: { type: String, required: true },
    image: String,
    subcategories: [String],
    displayOrder: Number,
    visible: { type: Boolean, default: true },
    status: { type: String, default: "Active" },
    source: { type: String, default: "manual" },
    importJobId: { type: String, default: null },
  },
  { timestamps: true }
);
CategorySchema.index({ organizationId: 1, name: 1 }, { unique: true });

const ProductSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    sku: { type: String, required: true },
    // Barcode and expected weight are only required by the Smart Shopping module.
    barcode: { type: String, default: null },
    name: { type: String, required: true },
    brand: String,
    category: { type: String, required: true },
    subcategory: String,
    description: String,
    unit: { type: String, default: "pcs" },
    mrp: Number,
    price: { type: Number, required: true },
    // Latest known purchase cost and weighted average inventory cost (Phase 4).
    costPrice: { type: Number, default: null },
    avgCost: { type: Number, default: null },
    taxRate: { type: Number, default: null },
    hsnCode: String,
    supplierId: { type: String, default: null },
    expectedWeightGrams: { type: Number, default: null },
    weightToleranceGrams: { type: Number, default: 15 },
    stock: { type: Number, default: 0 },
    reservedStock: { type: Number, default: 0 },
    reorderPoint: { type: Number, default: 25 },
    visible: { type: Boolean, default: true },
    status: { type: String, default: "Active" },
    image: String,
    source: { type: String, default: "manual" },
    importJobId: { type: String, default: null },
    lastImportJobId: { type: String, default: null },
    // Created from imported data with missing details (no category, no price...).
    needsReview: { type: Boolean, default: false },
    reviewReasons: { type: [String], default: undefined },
    // Batches from the opening stock snapshot (batch number and expiry).
    batches: {
      type: [{ _id: false, batchNo: String, expiryDate: Date, qty: Number, asOf: Date }],
      default: undefined,
    },
    nearestExpiry: { type: Date, default: null },
  },
  { timestamps: true }
);
ProductSchema.index({ organizationId: 1, sku: 1 }, { unique: true });
ProductSchema.index({ organizationId: 1, needsReview: 1 });
ProductSchema.index(
  { organizationId: 1, barcode: 1 },
  { unique: true, partialFilterExpression: nonEmptyString("barcode") }
);
ProductSchema.index({ organizationId: 1, name: 1 });

const CustomerSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    // Natural key used to de-duplicate imports (customer code, or phone/email derived).
    customerCode: { type: String, default: null },
    name: { type: String, required: true },
    phone: String,
    email: String,
    address: String,
    city: String,
    gender: String,
    dateOfBirth: String,
    registeredAt: String,
    segment: String,
    predictedClv: Number,
    recencyDays: Number,
    frequencyScore: Number,
    monetaryScore: Number,
    source: { type: String, default: "manual" },
    importJobId: { type: String, default: null },
  },
  { timestamps: true }
);
CustomerSchema.index(
  { organizationId: 1, customerCode: 1 },
  { unique: true, partialFilterExpression: nonEmptyString("customerCode") }
);
CustomerSchema.index({ organizationId: 1, phone: 1 });

const SupplierSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    code: { type: String, required: true },
    name: { type: String, required: true },
    contactPerson: String,
    phone: String,
    email: String,
    address: String,
    city: String,
    gstin: String,
    paymentTerms: String,
    leadTimeDays: { type: Number, default: null },
    minimumOrderValue: { type: Number, default: null },
    status: { type: String, default: "Active" },
    source: { type: String, default: "manual" },
    importJobId: { type: String, default: null },
  },
  { timestamps: true }
);
SupplierSchema.index({ organizationId: 1, code: 1 }, { unique: true });

const SmartBasketSchema = new mongoose.Schema(
  {
    ...tenantFields,
    deviceId: { type: String, required: true, unique: true },
    qrCodePayload: String,
    connectionStatus: { type: String, default: "Online" },
    availability: { type: String, default: "Available" },
    currentSessionId: { type: String, default: null },
    lastCommunication: String,
    barcodeActivity: String,
    weightSensorGrams: { type: Number, default: 0 },
    batterySupported: { type: Boolean, default: true },
    batteryLevel: { type: Number, default: null },
    isSimulatedIoT: { type: Boolean, default: true },
    logs: [
      {
        time: String,
        level: String,
        message: String,
      },
    ],
  },
  { timestamps: true }
);

const ShoppingSessionSchema = new mongoose.Schema(
  {
    ...tenantFields,
    sessionId: { type: String, required: true, unique: true },
    customerId: { type: String, required: true },
    basketId: { type: String, required: true },
    startTime: String,
    durationMinutes: Number,
    items: [
      {
        productId: String,
        sku: String,
        name: String,
        qty: Number,
        price: Number,
        expectedWeightGrams: Number,
      },
    ],
    expectedTotalWeight: Number,
    actualMeasuredWeight: Number,
    verificationStatus: String,
    paymentStatus: String,
    sessionStatus: String,
  },
  { timestamps: true }
);

const WeightVerificationLogSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    sessionId: String,
    basketId: String,
    productId: String,
    productName: String,
    expectedWeightGrams: Number,
    measuredChangeGrams: Number,
    toleranceGrams: Number,
    weightDiffGrams: Number,
    result: String,
    timestamp: String,
    resolved: { type: Boolean, default: false },
    resolutionNote: { type: String, default: null },
    resolvedBy: { type: String, default: null },
  },
  { timestamps: true }
);

export const TRANSACTION_SOURCES = [
  "csv_import",
  "excel_import",
  "manual_billing",
  "external_pos",
  "smart_basket",
  "api_integration",
];

const TransactionSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    // Where the record came from and the invoice number in that system.
    source: { type: String, enum: TRANSACTION_SOURCES, default: "smart_basket" },
    type: { type: String, enum: ["sale", "return"], default: "sale" },
    externalInvoiceId: { type: String, default: null },
    // Return transactions may point at the original sale invoice.
    originalInvoiceId: { type: String, default: null },
    // Original business date (preserved for imports). `timestamp` is kept for 1.x pages.
    transactionDate: { type: Date, default: null },
    sessionId: String,
    customerId: String,
    basketId: String,
    items: [
      {
        productId: String,
        sku: String,
        name: String,
        qty: Number,
        unit: String,
        price: Number,
        // Historical unit cost at the time of sale; null when unknown (never assumed).
        costPrice: { type: Number, default: null },
        discount: { type: Number, default: 0 },
        tax: { type: Number, default: 0 },
        lineTotal: Number,
      },
    ],
    subtotal: Number,
    discount: Number,
    tax: Number,
    finalAmount: Number,
    netAmount: Number,
    paymentMethod: { type: String, default: null },
    gatewayRef: String,
    // Null when the source did not provide it (imports never assume payment details).
    paymentStatus: { type: String, default: null },
    // Business status of the sale itself, independent of payment information.
    saleStatus: { type: String, enum: ["completed", "cancelled"], default: "completed" },
    timestamp: String,
    importJobId: { type: String, default: null },
    // "none": historical record that must not change current stock; "applied": stock deducted once.
    inventoryImpact: { type: String, enum: ["none", "applied", "pending"], default: "applied" },
  },
  { timestamps: true }
);
TransactionSchema.index({ organizationId: 1, transactionDate: -1 });
TransactionSchema.index({ organizationId: 1, timestamp: -1 });
TransactionSchema.index({ organizationId: 1, customerId: 1 });
TransactionSchema.index(
  { organizationId: 1, branchId: 1, type: 1, externalInvoiceId: 1 },
  { unique: true, partialFilterExpression: nonEmptyString("externalInvoiceId") }
);

const StockMovementSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    timestamp: String,
    productId: String,
    sku: String,
    productName: String,
    type: String,
    qtyChange: Number,
    balanceAfter: Number,
    unitCost: { type: Number, default: null },
    reference: String,
    actor: String,
    source: { type: String, default: "manual" },
    // False for imported historical movements that only document the past.
    affectsStock: { type: Boolean, default: true },
    importJobId: { type: String, default: null },
    importKey: { type: String, default: null },
  },
  { timestamps: true }
);
StockMovementSchema.index({ organizationId: 1, timestamp: -1 });
StockMovementSchema.index(
  { organizationId: 1, importKey: 1 },
  { unique: true, partialFilterExpression: nonEmptyString("importKey") }
);

const OfferSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    title: String,
    code: { type: String, required: true },
    offerType: String,
    targetName: String,
    discountType: String,
    discountValue: Number,
    minBasketValue: Number,
    targetSegment: String,
    validFrom: String,
    validTo: String,
    redemptions: { type: Number, default: 0 },
    status: { type: String, default: "Active" },
  },
  { timestamps: true }
);
OfferSchema.index({ organizationId: 1, code: 1 }, { unique: true });

const RecommendationRuleSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    triggerType: String,
    antecedentProductId: String,
    antecedent: String,
    consequentProductId: String,
    consequent: String,
    reason: String,
    support: Number,
    confidence: Number,
    lift: Number,
    conversionRate: Number,
    status: { type: String, default: "Active" },
    // "mined" rules come from invoice data (Apriori); "seeded" are 1.x samples.
    origin: { type: String, default: "seeded" },
    antecedentSkus: { type: [String], default: undefined },
    consequentSku: String,
    invoiceCount: Number,
    generatedAt: Date,
  },
  { timestamps: true }
);

const AlertSchema = new mongoose.Schema(
  {
    ...tenantFields,
    id: { type: String, required: true, unique: true },
    severity: String,
    category: String,
    title: String,
    detail: String,
    timestamp: String,
    resolved: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const ManagerUserSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, default: "Store Operations Manager" },
    storeName: { type: String, default: "" },
    phone: { type: String, default: "" },
    shift: { type: String, default: "" },
    lastActiveOrganizationId: { type: String, default: null },
    lastActiveBranchId: { type: String, default: null },
  },
  { timestamps: true }
);

const DemandForecastSchema = new mongoose.Schema(
  {
    ...tenantFields,
    sku: { type: String, required: true },
    productName: String,
    category: String,
    currentStock: Number,
    predictedDepletionDays: Number,
    recommendedOrderQty: Number,
    // True for the seeded sample forecasts from 1.x (not computed from real sales).
    isSimulated: { type: Boolean, default: false },
    // Computed forecasts (services/analytics/forecast.js).
    status: { type: String, enum: ["ready", "insufficient", null], default: null },
    method: String,
    unit: String,
    accuracy: { wape: Number, mae: Number, folds: Number, horizonWeeks: Number, baselineWape: Number },
    candidates: [{ _id: false, method: String, wape: Number }],
    history: [{ _id: false, week: String, qty: Number }],
    forecast: [{ _id: false, week: String, qty: Number, lower: Number, upper: Number }],
    monthlyForecast: [{ _id: false, month: String, qty: Number }],
    avgDailyDemand: Number,
    dailyDemandStd: Number,
    historyWeeks: Number,
    seasonal: Boolean,
    dataThrough: Date,
    generatedAt: Date,
    reason: String,
    metrics: {
      Prophet: { mae: Number, rmse: Number, mape: Number },
      ARIMA: { mae: Number, rmse: Number, mape: Number },
    },
    series: [
      {
        date: String,
        actual: Number,
        prophet: Number,
        arima: Number,
        lower: Number,
        upper: Number,
      },
    ],
  },
  { timestamps: true }
);
DemandForecastSchema.index({ organizationId: 1, sku: 1 }, { unique: true });

const StoreSettingsSchema = new mongoose.Schema(
  {
    organizationId: { type: String, index: true },
    id: { type: String, required: true, unique: true },
    storeName: String,
    gstin: String,
    defaultWeightToleranceGrams: Number,
    mqttBrokerUrl: String,
    mlServiceUrl: String,
    nodeApiUrl: String,
  },
  { timestamps: true }
);

const PurchaseOrderSchema = new mongoose.Schema(
  {
    ...tenantFields,
    poNumber: { type: String, required: true, unique: true },
    // Single-product fields used by the 1.x one-click reorder.
    productId: String,
    sku: String,
    productName: String,
    orderQty: Number,
    status: { type: String, default: "Dispatched" },
    // Multi-line purchases (imported purchase history; full PO lifecycle in Phase 4).
    supplierId: { type: String, default: null },
    supplierName: String,
    orderDate: { type: Date, default: null },
    receivedDate: { type: Date, default: null },
    lines: [
      {
        productId: String,
        sku: String,
        productName: String,
        qty: Number,
        unit: String,
        unitCost: Number,
        tax: { type: Number, default: 0 },
        discount: { type: Number, default: 0 },
        lineTotal: Number,
      },
    ],
    totalAmount: Number,
    // Approval workflow (Draft -> Approved -> Received, or Cancelled). Stock changes only on receipt.
    approvedBy: { type: String, default: null },
    approvedAt: { type: Date, default: null },
    receivedBy: { type: String, default: null },
    cancelledBy: { type: String, default: null },
    cancelledAt: { type: Date, default: null },
    createdBy: { type: String, default: null },
    alertIds: { type: [String], default: undefined },
    isHistorical: { type: Boolean, default: false },
    externalRef: { type: String, default: null },
    source: { type: String, default: "manual" },
    importJobId: { type: String, default: null },
  },
  { timestamps: true }
);
PurchaseOrderSchema.index(
  { organizationId: 1, branchId: 1, externalRef: 1 },
  { unique: true, partialFilterExpression: nonEmptyString("externalRef") }
);

export const Category = mongoose.model("Category", CategorySchema);
export const Product = mongoose.model("Product", ProductSchema);
export const Customer = mongoose.model("Customer", CustomerSchema);
export const Supplier = mongoose.model("Supplier", SupplierSchema);
export const SmartBasket = mongoose.model("SmartBasket", SmartBasketSchema);
export const ShoppingSession = mongoose.model("ShoppingSession", ShoppingSessionSchema);
export const WeightVerificationLog = mongoose.model("WeightVerificationLog", WeightVerificationLogSchema);
export const Transaction = mongoose.model("Transaction", TransactionSchema);
export const StockMovement = mongoose.model("StockMovement", StockMovementSchema);
export const Offer = mongoose.model("Offer", OfferSchema);
export const RecommendationRule = mongoose.model("RecommendationRule", RecommendationRuleSchema);
export const Alert = mongoose.model("Alert", AlertSchema);
export const ManagerUser = mongoose.model("ManagerUser", ManagerUserSchema);
export const DemandForecast = mongoose.model("DemandForecast", DemandForecastSchema);
export const StoreSettings = mongoose.model("StoreSettings", StoreSettingsSchema);
export const PurchaseOrder = mongoose.model("PurchaseOrder", PurchaseOrderSchema);

// Models whose records belong to a tenant; used by the migration and isolation tests.
export const TENANT_MODELS = {
  Category,
  Product,
  Customer,
  Supplier,
  SmartBasket,
  ShoppingSession,
  WeightVerificationLog,
  Transaction,
  StockMovement,
  Offer,
  RecommendationRule,
  Alert,
  DemandForecast,
  StoreSettings,
  PurchaseOrder,
};
