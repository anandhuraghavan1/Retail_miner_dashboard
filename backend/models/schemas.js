import mongoose from "mongoose";

const CategorySchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    slug: { type: String, required: true },
    image: String,
    subcategories: [String],
    displayOrder: Number,
    visible: { type: Boolean, default: true },
    status: { type: String, default: "Active" },
  },
  { timestamps: true }
);

const ProductSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    sku: { type: String, required: true, unique: true },
    barcode: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    brand: String,
    category: { type: String, required: true },
    subcategory: String,
    description: String,
    mrp: Number,
    price: { type: Number, required: true },
    expectedWeightGrams: { type: Number, required: true },
    weightToleranceGrams: { type: Number, default: 15 },
    stock: { type: Number, default: 0 },
    reservedStock: { type: Number, default: 0 },
    reorderPoint: { type: Number, default: 25 },
    visible: { type: Boolean, default: true },
    status: { type: String, default: "Active" },
    image: String,
  },
  { timestamps: true }
);

const CustomerSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    phone: String,
    email: String,
    registeredAt: String,
    segment: String,
    predictedClv: Number,
    recencyDays: Number,
    frequencyScore: Number,
    monetaryScore: Number,
  },
  { timestamps: true }
);

const SmartBasketSchema = new mongoose.Schema(
  {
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

const TransactionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    sessionId: String,
    customerId: String,
    basketId: String,
    items: [
      {
        productId: String,
        sku: String,
        name: String,
        qty: Number,
        price: Number,
      },
    ],
    subtotal: Number,
    discount: Number,
    tax: Number,
    finalAmount: Number,
    paymentMethod: String,
    gatewayRef: String,
    paymentStatus: String,
    timestamp: String,
  },
  { timestamps: true }
);

const StockMovementSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    timestamp: String,
    productId: String,
    sku: String,
    productName: String,
    type: String,
    qtyChange: Number,
    balanceAfter: Number,
    reference: String,
    actor: String,
  },
  { timestamps: true }
);

const OfferSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    title: String,
    code: { type: String, required: true, unique: true },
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

const RecommendationRuleSchema = new mongoose.Schema(
  {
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
  },
  { timestamps: true }
);

const AlertSchema = new mongoose.Schema(
  {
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
    storeName: { type: String, default: "RetailMiner Flagship — Indiranagar, Bengaluru" },
    phone: { type: String, default: "" },
    shift: { type: String, default: "09:00 AM – 07:00 PM IST" },
  },
  { timestamps: true }
);

export const Category = mongoose.model("Category", CategorySchema);
export const Product = mongoose.model("Product", ProductSchema);
export const Customer = mongoose.model("Customer", CustomerSchema);
export const SmartBasket = mongoose.model("SmartBasket", SmartBasketSchema);
export const ShoppingSession = mongoose.model("ShoppingSession", ShoppingSessionSchema);
export const WeightVerificationLog = mongoose.model("WeightVerificationLog", WeightVerificationLogSchema);
export const Transaction = mongoose.model("Transaction", TransactionSchema);
export const StockMovement = mongoose.model("StockMovement", StockMovementSchema);
export const Offer = mongoose.model("Offer", OfferSchema);
export const RecommendationRule = mongoose.model("RecommendationRule", RecommendationRuleSchema);
const DemandForecastSchema = new mongoose.Schema(
  {
    sku: { type: String, required: true, unique: true },
    productName: String,
    category: String,
    currentStock: Number,
    predictedDepletionDays: Number,
    recommendedOrderQty: Number,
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

const StoreSettingsSchema = new mongoose.Schema(
  {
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
    poNumber: { type: String, required: true, unique: true },
    productId: { type: String, required: true },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    orderQty: { type: Number, required: true },
    status: { type: String, default: "Dispatched" },
  },
  { timestamps: true }
);

export const Alert = mongoose.model("Alert", AlertSchema);
export const ManagerUser = mongoose.model("ManagerUser", ManagerUserSchema);
export const DemandForecast = mongoose.model("DemandForecast", DemandForecastSchema);
export const StoreSettings = mongoose.model("StoreSettings", StoreSettingsSchema);
export const PurchaseOrder = mongoose.model("PurchaseOrder", PurchaseOrderSchema);
