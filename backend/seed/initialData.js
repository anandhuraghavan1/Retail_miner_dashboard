import {
  ALERTS,
  CATEGORIES,
  CUSTOMERS,
  FORECAST_SERIES_BY_SKU,
  OFFERS,
  PRODUCTS,
  RECOMMENDATION_RULES,
  SHOPPING_SESSIONS,
  SMART_BASKETS,
  STOCK_MOVEMENTS,
  TRANSACTIONS,
  WEIGHT_VERIFICATION_LOGS,
} from "../../manager-dashboard/src/mock/indianSupermarketData.js";
import {
  Alert,
  Category,
  Customer,
  DemandForecast,
  Offer,
  Product,
  RecommendationRule,
  ShoppingSession,
  SmartBasket,
  StockMovement,
  StoreSettings,
  Transaction,
  WeightVerificationLog,
} from "../models/schemas.js";

export async function seedDatabaseIfEmpty() {
  const checks = [
    [Customer, CUSTOMERS],
    [SmartBasket, SMART_BASKETS],
    [ShoppingSession, SHOPPING_SESSIONS],
    [WeightVerificationLog, WEIGHT_VERIFICATION_LOGS],
    [Transaction, TRANSACTIONS],
    [StockMovement, STOCK_MOVEMENTS],
    [Offer, OFFERS],
    [RecommendationRule, RECOMMENDATION_RULES],
    [Alert, ALERTS],
    [DemandForecast, Object.values(FORECAST_SERIES_BY_SKU)],
    [
      StoreSettings,
      [
        {
          id: "STORE-DEFAULT",
          storeName: "RetailMiner Flagship — Indiranagar, Bengaluru",
          gstin: "29AABCR1234F1Z5",
          defaultWeightToleranceGrams: 15,
          mqttBrokerUrl: "wss://mqtt.retailminer.internal:8883",
          mlServiceUrl: "http://localhost:8000/api/ml",
          nodeApiUrl: "http://localhost:5000/api",
        },
      ],
    ],
  ];

  for (const [Model, records] of checks) {
    const count = await Model.countDocuments();
    if (count === 0 && records.length > 0) {
      await Model.insertMany(records);
    }
  }
}
