// Dedicated Shared Backend Service Layer for RetailMiner Manager Dashboard
// Connects to Node.js / Express.js / MongoDB / Python ML / ESP32 MQTT when VITE_API_BASE_URL is configured.
// Currently backed by a unified relational mock store so all pages (Products, Categories,
// Smart Baskets, Shopping Sessions, Weight Verification, Transactions, Inventory, Customers,
// Offers, and Analytics) stay synchronized without duplicating business logic.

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
} from "../mock/indianSupermarketData";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "";

let productsStore = PRODUCTS.map((p) => ({ ...p }));
let categoriesStore = CATEGORIES.map((c) => ({ ...c }));
let customersStore = CUSTOMERS.map((c) => ({ ...c }));
let basketsStore = SMART_BASKETS.map((b) => ({ ...b, logs: [...b.logs] }));
let sessionsStore = SHOPPING_SESSIONS.map((s) => ({
  ...s,
  items: s.items.map((i) => ({ ...i })),
}));
let weightLogsStore = WEIGHT_VERIFICATION_LOGS.map((w) => ({ ...w }));
let transactionsStore = TRANSACTIONS.map((t) => ({ ...t }));
let movementsStore = STOCK_MOVEMENTS.map((m) => ({ ...m }));
let offersStore = OFFERS.map((o) => ({ ...o }));
let rulesStore = RECOMMENDATION_RULES.map((r) => ({ ...r }));
let alertsStore = ALERTS.map((a) => ({ ...a }));

const delay = (ms = 90) => new Promise((resolve) => setTimeout(resolve, ms));

function computeProductStatus(product) {
  if (product.stock <= 0) return "Out of Stock";
  if (product.stock <= Math.floor(product.reorderPoint * 0.5)) return "Critical";
  if (product.stock <= product.reorderPoint) return "Low Stock";
  return "Healthy";
}

export const apiService = {
  isMockMode: !API_BASE_URL,

  async getOverview() {
    await delay();
    const completedTxns = transactionsStore.filter(
      (t) => t.paymentStatus === "Completed"
    );
    const todaysRevenue = completedTxns.reduce(
      (sum, t) => sum + t.finalAmount,
      0
    );
    const activeSessions = sessionsStore.filter(
      (s) => s.sessionStatus !== "Completed" && s.sessionStatus !== "Cancelled"
    );
    const availableBaskets = basketsStore.filter(
      (b) => b.connectionStatus === "Online" && b.availability === "Available"
    ).length;
    const offlineBaskets = basketsStore.filter(
      (b) => b.connectionStatus === "Offline"
    ).length;
    const lowStockProducts = productsStore.filter(
      (p) => p.stock <= p.reorderPoint
    );
    const unresolvedWeightAlerts = weightLogsStore.filter(
      (w) => w.result === "Mismatch" && !w.resolved
    );

    const salesBySku = {};
    completedTxns.forEach((txn) => {
      txn.items.forEach((it) => {
        salesBySku[it.sku] = (salesBySku[it.sku] || 0) + it.qty;
      });
    });

    const topProducts = [...productsStore]
      .map((p) => ({
        ...p,
        soldQty: salesBySku[p.sku] || 0,
        stockStatus: computeProductStatus(p),
      }))
      .sort((a, b) => b.soldQty - a.soldQty)
      .slice(0, 5);

    return {
      kpis: {
        todaysRevenue,
        completedPurchases: completedTxns.length,
        activeSessionsCount: activeSessions.length,
        registeredBaskets: basketsStore.length,
        availableBaskets,
        offlineBaskets,
        lowStockCount: lowStockProducts.length,
        weightAlertsCount: unresolvedWeightAlerts.length,
      },
      baskets: basketsStore,
      activeSessions,
      recentPurchases: completedTxns.slice(0, 5),
      lowStockProducts: lowStockProducts.map((p) => ({
        ...p,
        stockStatus: computeProductStatus(p),
      })),
      topProducts,
      forecastPreview: FORECAST_SERIES_BY_SKU["RM-GRN-001"],
      unresolvedWeightAlerts,
    };
  },

  async getProducts() {
    await delay();
    return productsStore.map((p) => ({
      ...p,
      availableStock: Math.max(0, p.stock - (p.reservedStock || 0)),
      stockStatus: computeProductStatus(p),
    }));
  },

  async getProductById(id) {
    await delay(60);
    return productsStore.find((p) => p.id === id) || null;
  },

  async saveProduct(productData) {
    await delay(100);
    if (productData.id) {
      productsStore = productsStore.map((p) =>
        p.id === productData.id ? { ...p, ...productData } : p
      );
      return productsStore.find((p) => p.id === productData.id);
    }
    const created = {
      ...productData,
      id: `PRD-${1000 + productsStore.length + 1}`,
      reservedStock: 0,
    };
    productsStore = [created, ...productsStore];
    return created;
  },

  async deleteProduct(id) {
    await delay(80);
    productsStore = productsStore.filter((p) => p.id !== id);
    return { deleted: true, id };
  },

  async getCategories() {
    await delay();
    return categoriesStore.map((cat) => ({
      ...cat,
      productCount: productsStore.filter((p) => p.category === cat.name).length,
    }));
  },

  async saveCategory(cat) {
    await delay(100);
    if (cat.id) {
      categoriesStore = categoriesStore.map((c) =>
        c.id === cat.id ? { ...c, ...cat } : c
      );
      return cat;
    }
    const created = {
      ...cat,
      id: `CAT-0${categoriesStore.length + 1}`,
      displayOrder: categoriesStore.length + 1,
    };
    categoriesStore = [...categoriesStore, created];
    return created;
  },

  async adjustStock(sku, delta, reason) {
    await delay(100);
    const product = productsStore.find((p) => p.sku === sku);
    if (!product) throw new Error("SKU not found");
    product.stock = Math.max(0, product.stock + Number(delta));

    const movement = {
      id: `MOV-${Math.floor(8822 + Math.random() * 900)}`,
      timestamp: new Date().toISOString(),
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      type: Number(delta) >= 0 ? "STOCK_IN" : "ADJUSTMENT",
      qtyChange: Number(delta),
      balanceAfter: product.stock,
      reference: reason || "Manager Stock Adjustment",
      actor: "Store Manager",
    };
    movementsStore = [movement, ...movementsStore];
    return { product, movement };
  },

  async getStockMovements() {
    await delay();
    return [...movementsStore];
  },

  async getSmartBaskets() {
    await delay();
    return basketsStore.map((b) => ({ ...b }));
  },

  async getSmartBasketById(deviceId) {
    await delay(60);
    return basketsStore.find((b) => b.deviceId === deviceId) || null;
  },

  async registerSmartBasket(deviceId, qrCodePayload) {
    await delay(100);
    const newBasket = {
      deviceId: deviceId.trim().toUpperCase(),
      qrCodePayload:
        qrCodePayload || `RETAILMINER:BSK:${deviceId.trim().toUpperCase()}`,
      connectionStatus: "Online",
      availability: "Available",
      currentSessionId: null,
      lastCommunication: new Date().toISOString(),
      barcodeActivity: "Registered & Ready",
      weightSensorGrams: 0,
      batterySupported: true,
      batteryLevel: 100,
      isSimulatedIoT: true,
      logs: [
        {
          time: new Date().toLocaleTimeString("en-IN", { hour12: false }),
          level: "INFO",
          message: "Device registered in RetailMiner fleet",
        },
      ],
    };
    basketsStore = [newBasket, ...basketsStore];
    return newBasket;
  },

  async getShoppingSessions() {
    await delay();
    return sessionsStore.map((s) => {
      const customer = customersStore.find((c) => c.id === s.customerId);
      const currentBillAmount = s.items.reduce(
        (sum, it) => sum + it.price * it.qty,
        0
      );
      return {
        ...s,
        customerName: customer?.name || s.customerId,
        currentBillAmount,
      };
    });
  },

  async getShoppingSessionById(sessionId) {
    await delay(60);
    const s = sessionsStore.find((sess) => sess.sessionId === sessionId);
    if (!s) return null;
    const customer = customersStore.find((c) => c.id === s.customerId);
    const currentBillAmount = s.items.reduce(
      (sum, it) => sum + it.price * it.qty,
      0
    );
    const weightLogs = weightLogsStore.filter((w) => w.sessionId === sessionId);
    return {
      ...s,
      customerName: customer?.name || s.customerId,
      currentBillAmount,
      weightLogs,
    };
  },

  async getWeightVerificationLogs() {
    await delay();
    return [...weightLogsStore];
  },

  async resolveWeightMismatch(logId, note) {
    await delay(100);
    const log = weightLogsStore.find((w) => w.id === logId);
    if (!log) throw new Error("Weight verification log not found");
    log.resolved = true;
    log.result = "Manager Override";
    log.resolutionNote = note || "Verified sensor tare / legitimate item";
    log.resolvedBy = "Store Manager";

    const session = sessionsStore.find((s) => s.sessionId === log.sessionId);
    if (session) {
      session.verificationStatus = "Verified";
      if (session.sessionStatus === "Verification required") {
        session.sessionStatus = "Ready for checkout";
      }
    }
    alertsStore = alertsStore.map((a) =>
      a.category === "Weight Verification" && a.title.includes(log.sessionId)
        ? { ...a, resolved: true }
        : a
    );
    return log;
  },

  async completeSimulatedCheckout(sessionId, paymentMethod = "UPI") {
    await delay(140);
    const session = sessionsStore.find((s) => s.sessionId === sessionId);
    if (!session) throw new Error("Session not found");
    if (session.verificationStatus !== "Verified") {
      throw new Error(
        "Checkout blocked: resolve weight verification mismatch first."
      );
    }

    const subtotal = session.items.reduce((sum, it) => sum + it.price * it.qty, 0);
    const tax = Math.round(subtotal * 0.05);
    const finalAmount = subtotal + tax;
    const txnId = `TXN-${Math.floor(90419 + Math.random() * 500)}`;

    const txn = {
      id: txnId,
      sessionId: session.sessionId,
      customerId: session.customerId,
      basketId: session.basketId,
      items: session.items.map((it) => ({
        productId: it.productId,
        sku: it.sku,
        name: it.name,
        qty: it.qty,
        price: it.price,
      })),
      subtotal,
      discount: 0,
      tax,
      finalAmount,
      paymentMethod,
      gatewayRef: `${paymentMethod}-DEMO-${Date.now().toString().slice(-6)}`,
      paymentStatus: "Completed",
      timestamp: new Date().toISOString(),
    };
    transactionsStore = [txn, ...transactionsStore];

    session.items.forEach((it) => {
      const prod = productsStore.find((p) => p.sku === it.sku);
      if (prod) {
        prod.stock = Math.max(0, prod.stock - it.qty);
        prod.reservedStock = Math.max(0, (prod.reservedStock || 0) - it.qty);
        movementsStore = [
          {
            id: `MOV-${Math.floor(8822 + Math.random() * 900)}`,
            timestamp: txn.timestamp,
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            type: "CHECKOUT_DEDUCTION",
            qtyChange: -it.qty,
            balanceAfter: prod.stock,
            reference: `${txnId} (${session.sessionId})`,
            actor: "Self-Checkout API (Demo)",
          },
          ...movementsStore,
        ];
      }
    });

    session.paymentStatus = "Paid";
    session.sessionStatus = "Completed";

    const basket = basketsStore.find((b) => b.deviceId === session.basketId);
    if (basket) {
      basket.availability = "Available";
      basket.currentSessionId = null;
      basket.weightSensorGrams = 0;
    }

    return txn;
  },

  async getTransactions() {
    await delay();
    return transactionsStore.map((t) => {
      const customer = customersStore.find((c) => c.id === t.customerId);
      return { ...t, customerName: customer?.name || t.customerId };
    });
  },

  async getTransactionById(id) {
    await delay(60);
    const t = transactionsStore.find((tx) => tx.id === id);
    if (!t) return null;
    const customer = customersStore.find((c) => c.id === t.customerId);
    return { ...t, customerName: customer?.name || t.customerId };
  },

  async getCustomers() {
    await delay();
    return customersStore.map((c) => {
      const custTxns = transactionsStore.filter(
        (t) => t.customerId === c.id && t.paymentStatus === "Completed"
      );
      const totalSpend = custTxns.reduce((sum, t) => sum + t.finalAmount, 0);
      const totalPurchases = custTxns.length;
      return {
        ...c,
        totalPurchases,
        totalSpend,
        avgBasketValue:
          totalPurchases > 0 ? Math.round(totalSpend / totalPurchases) : 0,
        lastPurchaseDate: custTxns[0]?.timestamp || null,
      };
    });
  },

  async getCustomerById(id) {
    await delay(60);
    const customers = await this.getCustomers();
    const customer = customers.find((c) => c.id === id);
    if (!customer) return null;
    const history = transactionsStore.filter((t) => t.customerId === id);
    return { ...customer, purchaseHistory: history };
  },

  async getDemandForecast(sku = "RM-GRN-001") {
    await delay(100);
    return FORECAST_SERIES_BY_SKU[sku] || FORECAST_SERIES_BY_SKU["RM-GRN-001"];
  },

  async getRecommendationRules() {
    await delay();
    return [...rulesStore];
  },

  async toggleRecommendationRule(id) {
    await delay(80);
    rulesStore = rulesStore.map((r) =>
      r.id === id
        ? { ...r, status: r.status === "Active" ? "Paused" : "Active" }
        : r
    );
    return rulesStore.find((r) => r.id === id);
  },

  async getOffers() {
    await delay();
    return [...offersStore];
  },

  async getOfferById(id) {
    await delay(60);
    return offersStore.find((o) => o.id === id) || null;
  },

  async saveOffer(offerData) {
    await delay(100);
    if (offerData.id) {
      offersStore = offersStore.map((o) =>
        o.id === offerData.id ? { ...o, ...offerData } : o
      );
      return offersStore.find((o) => o.id === offerData.id);
    }
    const created = {
      ...offerData,
      id: `OFR-${300 + offersStore.length + 1}`,
      redemptions: 0,
    };
    offersStore = [created, ...offersStore];
    return created;
  },

  async getAlerts() {
    await delay();
    return [...alertsStore];
  },

  async resolveAlert(id) {
    await delay(80);
    alertsStore = alertsStore.map((a) =>
      a.id === id ? { ...a, resolved: true } : a
    );
    return alertsStore.find((a) => a.id === id);
  },
};
