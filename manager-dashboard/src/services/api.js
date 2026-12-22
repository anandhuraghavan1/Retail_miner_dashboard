// Shared backend service layer for the RetailMiner dashboard. Every request carries the
// signed-in user's token and active workspace; the server verifies both.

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

// In production, never call a localhost API (e.g. a dev VITE_API_BASE_URL leaking
// into the Vercel build); use the same-origin /api rewrite instead.
const ENV_API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
export const API_BASE_URL =
  import.meta.env.PROD
    ? ENV_API_BASE_URL && !/localhost|127\.0\.0\.1/.test(ENV_API_BASE_URL)
      ? ENV_API_BASE_URL
      : "/api"
    : ENV_API_BASE_URL || "http://localhost:5000/api";

// Offline demo build only (VITE_DEMO_MODE=true). Otherwise API errors are shown as errors and
// sample data is never substituted for a business's real records.
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

const SESSION_KEY = "rm_manager_session";

// ---------------------------------------------------------------- Session store
// RetailMiner 1.x kept an offline login: accounts with plain-text passwords under "rm_demo_managers"
// and a fake "demo-local-token" session. The server never accepts those, so they are removed.
const LEGACY_LOCAL_USERS_KEY = "rm_demo_managers";
const LEGACY_LOCAL_TOKEN = "demo-local-token";

function readSession() {
  try {
    localStorage.removeItem(LEGACY_LOCAL_USERS_KEY);
    const raw = localStorage.getItem(SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || !parsed.token || parsed.token === LEGACY_LOCAL_TOKEN) {
      if (raw) localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

let currentSession = readSession();
const listeners = new Set();

export const sessionStore = {
  get: () => currentSession,
  set(next) {
    currentSession = next ? { ...(currentSession || {}), ...next } : null;
    try {
      if (currentSession) localStorage.setItem(SESSION_KEY, JSON.stringify(currentSession));
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore storage errors
    }
    listeners.forEach((fn) => fn(currentSession, null));
  },
  emit(event) {
    listeners.forEach((fn) => fn(currentSession, event));
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export class ApiError extends Error {
  constructor(message, status, code, data) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

function authHeaders() {
  const s = currentSession;
  const headers = {};
  if (s?.token) headers.Authorization = `Bearer ${s.token}`;
  if (s?.activeOrgId) headers["X-Organization-Id"] = s.activeOrgId;
  if (s?.activeBranchId) headers["X-Branch-Id"] = s.activeBranchId;
  return headers;
}

async function rawRequest(path, options = {}) {
  const { body, headers, ...rest } = options;
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers: { "Content-Type": "application/json", ...authHeaders(), ...(headers || {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  if (res.status === 401 && currentSession?.token) sessionStore.emit("unauthorized");
  return res;
}

async function requestJson(path, options = {}) {
  const res = await rawRequest(path, options);
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(`API request failed (${res.status})`, res.status);
  }
  if (!res.ok) {
    if (data?.code === "ONBOARDING_REQUIRED") sessionStore.emit("onboarding_required");
    if (data?.code === "FORBIDDEN_ORG") sessionStore.emit("forbidden_org");
    throw new ApiError(data?.error || `API request failed (${res.status})`, res.status, data?.code, data);
  }
  return data;
}

async function withApiFallback(apiFn, fallbackFn) {
  try {
    return await apiFn();
  } catch (err) {
    // Only a network failure in an explicit demo build falls back to sample data.
    if (DEMO_MODE && err instanceof TypeError) return fallbackFn();
    throw err;
  }
}

function qs(params = {}) {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : "";
}

// Fallback relational in-memory state when backend is not running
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

const delay = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

function computeProductStatus(product) {
  if (product.stock <= 0) return "Out of Stock";
  if (product.stock <= Math.floor(product.reorderPoint * 0.5)) return "Critical";
  if (product.stock <= product.reorderPoint) return "Low Stock";
  return "Healthy";
}

export const apiService = {
  isMockMode: DEMO_MODE,

  async getOverview() {
    return withApiFallback(
      () => requestJson("/overview"),
      async () => {
        await delay();
        const completedTxns = transactionsStore.filter((t) => t.paymentStatus === "Completed");
        const todaysRevenue = completedTxns.reduce((sum, t) => sum + t.finalAmount, 0);
        const activeSessions = sessionsStore.filter(
          (s) => s.sessionStatus !== "Completed" && s.sessionStatus !== "Cancelled"
        );
        const availableBaskets = basketsStore.filter(
          (b) => b.connectionStatus === "Online" && b.availability === "Available"
        ).length;
        const offlineBaskets = basketsStore.filter((b) => b.connectionStatus === "Offline").length;
        const lowStockProducts = productsStore
          .filter((p) => p.stock <= p.reorderPoint)
          .map((p) => ({ ...p, stockStatus: computeProductStatus(p) }));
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
          lowStockProducts,
          topProducts,
          forecastPreview: FORECAST_SERIES_BY_SKU["RM-GRN-001"],
          unresolvedWeightAlerts,
        };
      }
    );
  },

  async getProducts() {
    return withApiFallback(
      () => requestJson("/products"),
      async () => productsStore.map((p) => ({ ...p, stockStatus: computeProductStatus(p) }))
    );
  },

  async getProductById(id) {
    return requestJson(`/products/${id}`);
  },

  async saveProduct(productData) {
    return productData.id
      ? requestJson(`/products/${productData.id}`, { method: "PUT", body: productData })
      : requestJson("/products", { method: "POST", body: productData });
  },

  async deleteProduct(id) {
    return requestJson(`/products/${id}`, { method: "DELETE" });
  },

  async bulkUploadProducts(products) {
    return requestJson("/products/bulk", { method: "POST", body: { products } });
  },

  async getCategories() {
    return withApiFallback(
      () => requestJson("/categories"),
      async () =>
        categoriesStore.map((cat) => ({
          ...cat,
          productCount: productsStore.filter((p) => p.category === cat.name).length,
        }))
    );
  },

  async saveCategory(cat) {
    return withApiFallback(
      () =>
        requestJson("/categories", {
          method: "POST",
          body: JSON.stringify(cat),
        }),
      async () => {
        const created = { ...cat, id: `CAT-0${categoriesStore.length + 1}`, displayOrder: categoriesStore.length + 1 };
        categoriesStore = [...categoriesStore, created];
        return created;
      }
    );
  },

  async adjustStock(sku, delta, reason) {
    return withApiFallback(
      () =>
        requestJson("/inventory/adjust", {
          method: "POST",
          body: JSON.stringify({ sku, delta, reason }),
        }),
      async () => {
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
      }
    );
  },

  async getStockMovements() {
    return withApiFallback(
      () => requestJson("/stock-movements"),
      async () => [...movementsStore]
    );
  },

  async getPurchaseOrders() {
    return requestJson("/purchase-orders");
  },

  async dispatchPurchaseOrder({ productId, sku, orderQty }) {
    return requestJson("/inventory/reorder", {
      method: "POST",
      body: JSON.stringify({ productId, sku, orderQty }),
    });
  },

  async getSmartBaskets() {
    return withApiFallback(
      () => requestJson("/smart-baskets"),
      async () => basketsStore.map((b) => ({ ...b }))
    );
  },

  async getSmartBasketById(deviceId) {
    return withApiFallback(
      () => requestJson(`/smart-baskets/${deviceId}`),
      async () => basketsStore.find((b) => b.deviceId === deviceId) || null
    );
  },

  async registerSmartBasket(deviceId, qrCodePayload) {
    return withApiFallback(
      () =>
        requestJson("/smart-baskets", {
          method: "POST",
          body: JSON.stringify({ deviceId, qrCodePayload }),
        }),
      async () => {
        const newBasket = {
          deviceId: deviceId.trim().toUpperCase(),
          qrCodePayload: qrCodePayload || `RETAILMINER:BSK:${deviceId.trim().toUpperCase()}`,
          connectionStatus: "Online",
          availability: "Available",
          currentSessionId: null,
          lastCommunication: new Date().toISOString(),
          barcodeActivity: "Registered & Ready",
          weightSensorGrams: 0,
          batterySupported: true,
          batteryLevel: 100,
          isSimulatedIoT: true,
          logs: [],
        };
        basketsStore = [newBasket, ...basketsStore];
        return newBasket;
      }
    );
  },

  async releaseSmartBasket(deviceId) {
    return requestJson(`/smart-baskets/${deviceId}/release`, {
      method: "POST",
    });
  },

  async getShoppingSessions() {
    return withApiFallback(
      () => requestJson("/sessions"),
      async () =>
        sessionsStore.map((s) => {
          const customer = customersStore.find((c) => c.id === s.customerId);
          const currentBillAmount = s.items.reduce((sum, it) => sum + it.price * it.qty, 0);
          return { ...s, customerName: customer?.name || s.customerId, currentBillAmount };
        })
    );
  },

  async getShoppingSessionById(sessionId) {
    return withApiFallback(
      () => requestJson(`/sessions/${sessionId}`),
      async () => {
        const s = sessionsStore.find((sess) => sess.sessionId === sessionId);
        if (!s) return null;
        const customer = customersStore.find((c) => c.id === s.customerId);
        const currentBillAmount = s.items.reduce((sum, it) => sum + it.price * it.qty, 0);
        const weightLogs = weightLogsStore.filter((w) => w.sessionId === sessionId);
        return { ...s, customerName: customer?.name || s.customerId, currentBillAmount, weightLogs };
      }
    );
  },

  async getWeightVerificationLogs() {
    return withApiFallback(
      () => requestJson("/weight-logs"),
      async () => [...weightLogsStore]
    );
  },

  async resolveWeightMismatch(logId, note) {
    return withApiFallback(
      () =>
        requestJson(`/weight-logs/${logId}/resolve`, {
          method: "POST",
          body: JSON.stringify({ note }),
        }),
      async () => {
        const log = weightLogsStore.find((w) => w.id === logId);
        if (!log) throw new Error("Weight log not found");
        log.resolved = true;
        log.result = "Manager Override";
        log.resolutionNote = note || "Verified physical items";
        log.resolvedBy = "Store Manager";
        return log;
      }
    );
  },

  async completeSimulatedCheckout(sessionId, paymentMethod = "UPI") {
    return withApiFallback(
      () =>
        requestJson(`/sessions/${sessionId}/checkout`, {
          method: "POST",
          body: JSON.stringify({ paymentMethod }),
        }),
      async () => {
        const session = sessionsStore.find((s) => s.sessionId === sessionId);
        if (!session) throw new Error("Session not found");
        const subtotal = session.items.reduce((sum, it) => sum + it.price * it.qty, 0);
        const tax = Math.round(subtotal * 0.05);
        const txn = {
          id: `TXN-${Math.floor(90419 + Math.random() * 500)}`,
          sessionId: session.sessionId,
          customerId: session.customerId,
          basketId: session.basketId,
          items: session.items,
          subtotal,
          discount: 0,
          tax,
          finalAmount: subtotal + tax,
          paymentMethod,
          gatewayRef: `${paymentMethod}-DEMO`,
          paymentStatus: "Completed",
          timestamp: new Date().toISOString(),
        };
        transactionsStore = [txn, ...transactionsStore];
        session.paymentStatus = "Paid";
        session.sessionStatus = "Completed";
        return txn;
      }
    );
  },

  async getTransactions() {
    return withApiFallback(
      () => requestJson("/transactions"),
      async () =>
        transactionsStore.map((t) => ({
          ...t,
          customerName: customersStore.find((c) => c.id === t.customerId)?.name || t.customerId,
        }))
    );
  },

  async getTransactionById(id) {
    return withApiFallback(
      () => requestJson(`/transactions/${id}`),
      async () => {
        const t = transactionsStore.find((tx) => tx.id === id);
        if (!t) return null;
        return {
          ...t,
          customerName: customersStore.find((c) => c.id === t.customerId)?.name || t.customerId,
        };
      }
    );
  },

  async getCustomers() {
    return withApiFallback(
      () => requestJson("/customers"),
      async () =>
        customersStore.map((c) => {
          const custTxns = transactionsStore.filter(
            (t) => t.customerId === c.id && t.paymentStatus === "Completed"
          );
          const totalSpend = custTxns.reduce((sum, t) => sum + t.finalAmount, 0);
          return {
            ...c,
            totalPurchases: custTxns.length,
            totalSpend,
            avgBasketValue: custTxns.length > 0 ? Math.round(totalSpend / custTxns.length) : 0,
            lastPurchaseDate: custTxns[0]?.timestamp || null,
          };
        })
    );
  },

  async getCustomerById(id) {
    return withApiFallback(
      () => requestJson(`/customers/${id}`),
      async () => {
        const customers = await this.getCustomers();
        const customer = customers.find((c) => c.id === id);
        if (!customer) return null;
        return { ...customer, purchaseHistory: transactionsStore.filter((t) => t.customerId === id) };
      }
    );
  },

  async getDemandForecasts() {
    return requestJson("/forecasting");
  },

  // ---------------------------------------------------------------- machine learning (built into the backend)
  getMlHealth() {
    return requestJson("/ml/health");
  },
  getMlModels() {
    return requestJson("/ml/models");
  },
  getMlSettings() {
    return requestJson("/ml/settings");
  },
  updateMlSettings(body) {
    return requestJson("/ml/settings", { method: "PUT", body });
  },
  getMlTrainingJobs(params) {
    return requestJson(`/ml/training/jobs${qs(params)}`);
  },
  getMlHistory(params) {
    return requestJson(`/ml/history/imports${qs(params)}`);
  },
  getMlDashboardSummary() {
    return requestJson("/ml/dashboard-summary");
  },
  getSalesHeatmap(params) {
    return requestJson(`/analytics/sales-heatmap${qs(params)}`);
  },
  getCohorts(params) {
    return requestJson(`/analytics/cohorts${qs(params)}`);
  },
  startMlTraining(type = "forecast") {
    return requestJson("/ml/train", { method: "POST", body: { type } });
  },
  getMlTrainingStatus(type = "forecast") {
    return requestJson(`/ml/training/status${qs({ type })}`);
  },
  getCustomerSegments(params) {
    return requestJson(`/ml/customer-segments${qs(params)}`);
  },
  getCustomerClv(params) {
    return requestJson(`/ml/customer-clv${qs(params)}`);
  },
  getMlForecast(params) {
    return requestJson(`/ml/forecast${qs(params)}`);
  },
  getMlForecastAccuracy() {
    return requestJson("/ml/forecast/accuracy");
  },
  getMlTrends(params) {
    return requestJson(`/ml/trends${qs(params)}`);
  },
  getReorderAlerts(params) {
    return requestJson(`/ml/reorder-alerts${qs(params)}`);
  },
  evaluateReorderAlerts() {
    return requestJson("/ml/reorder-alerts/evaluate", { method: "POST" });
  },
  acknowledgeReorderAlert(id) {
    return requestJson(`/ml/reorder-alerts/${encodeURIComponent(id)}/acknowledge`, { method: "POST" });
  },
  dismissReorderAlert(id, body = {}) {
    return requestJson(`/ml/reorder-alerts/${encodeURIComponent(id)}/dismiss`, { method: "POST", body });
  },
  draftOrdersFromAlerts(alerts) {
    return requestJson("/ml/reorder-alerts/purchase-orders", { method: "POST", body: { alerts } });
  },

  // ---------------------------------------------------------------- purchase orders (approval workflow)
  listPurchaseOrders(params) {
    return requestJson(`/purchase-orders/list${qs(params)}`);
  },
  getPurchaseOrder(poNumber) {
    return requestJson(`/purchase-orders/${encodeURIComponent(poNumber)}`);
  },
  updatePurchaseOrderLines(poNumber, lines) {
    return requestJson(`/purchase-orders/${encodeURIComponent(poNumber)}/lines`, { method: "PUT", body: { lines } });
  },
  purchaseOrderAction(poNumber, action) {
    return requestJson(`/purchase-orders/${encodeURIComponent(poNumber)}/${action}`, { method: "POST" });
  },

  async getDemandForecast(sku) {
    return requestJson(`/forecasting/${sku}`);
  },

  async getTrendAnalytics() {
    return requestJson("/analytics/trends");
  },

  async getSettings() {
    return requestJson("/settings");
  },

  async saveSettings(settings) {
    return requestJson("/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    });
  },

  async getRecommendationRules() {
    return withApiFallback(
      () => requestJson("/recommendations"),
      async () => [...rulesStore]
    );
  },

  async toggleRecommendationRule(id) {
    return withApiFallback(
      () => requestJson(`/recommendations/${id}/toggle`, { method: "POST" }),
      async () => {
        rulesStore = rulesStore.map((r) =>
          r.id === id ? { ...r, status: r.status === "Active" ? "Paused" : "Active" } : r
        );
        return rulesStore.find((r) => r.id === id);
      }
    );
  },

  async getOffers() {
    return withApiFallback(
      () => requestJson("/offers"),
      async () => [...offersStore]
    );
  },

  async getOfferById(id) {
    return withApiFallback(
      () => requestJson(`/offers/${id}`),
      async () => offersStore.find((o) => o.id === id) || null
    );
  },

  async saveOffer(offerData) {
    return withApiFallback(
      () =>
        offerData.id
          ? requestJson(`/offers/${offerData.id}`, {
              method: "PUT",
              body: JSON.stringify(offerData),
            })
          : requestJson("/offers", {
              method: "POST",
              body: JSON.stringify(offerData),
            }),
      async () => {
        if (offerData.id) {
          offersStore = offersStore.map((o) =>
            o.id === offerData.id ? { ...o, ...offerData } : o
          );
          return offersStore.find((o) => o.id === offerData.id);
        }
        const created = { ...offerData, id: `OFR-${300 + offersStore.length + 1}`, redemptions: 0 };
        offersStore = [created, ...offersStore];
        return created;
      }
    );
  },

  async getAlerts() {
    return withApiFallback(
      () => requestJson("/alerts"),
      async () => [...alertsStore]
    );
  },

  async resolveAlert(id) {
    return withApiFallback(
      () => requestJson(`/alerts/${id}/resolve`, { method: "POST" }),
      async () => {
        alertsStore = alertsStore.map((a) => (a.id === id ? { ...a, resolved: true } : a));
        return alertsStore.find((a) => a.id === id);
      }
    );
  },

  // ------------------------------------------------------------ Auth & workspaces
  login(email, password) {
    return requestJson("/auth/login", { method: "POST", body: { email, password } });
  },
  register(payload) {
    return requestJson("/auth/register", { method: "POST", body: payload });
  },
  getSession() {
    return requestJson("/auth/me");
  },
  updateProfile(updates) {
    return requestJson("/auth/profile", { method: "PUT", body: updates });
  },
  createOrganization(payload) {
    return requestJson("/organizations", { method: "POST", body: payload });
  },
  switchWorkspace(organizationId, branchId) {
    return requestJson("/organizations/switch", { method: "POST", body: { organizationId, branchId } });
  },
  getPermissionCatalog() {
    return requestJson("/organizations/permissions");
  },
  getCurrentOrganization() {
    return requestJson("/organizations/current");
  },
  updateOrganization(payload) {
    return requestJson("/organizations/current", { method: "PUT", body: payload });
  },
  getBranches() {
    return requestJson("/organizations/current/branches");
  },
  saveBranch(branch) {
    return branch.id
      ? requestJson(`/organizations/current/branches/${branch.id}`, { method: "PUT", body: branch })
      : requestJson("/organizations/current/branches", { method: "POST", body: branch });
  },
  getMembers() {
    return requestJson("/organizations/current/members");
  },
  addMember(member) {
    return requestJson("/organizations/current/members", { method: "POST", body: member });
  },
  updateMember(id, updates) {
    return requestJson(`/organizations/current/members/${id}`, { method: "PUT", body: updates });
  },
  removeMember(id) {
    return requestJson(`/organizations/current/members/${id}`, { method: "DELETE" });
  },
  rotateDeviceKey() {
    return requestJson("/organizations/current/device-key", { method: "POST" });
  },
  getAuditLogs(params) {
    return requestJson(`/organizations/current/audit-logs${qs(params)}`);
  },

  // ------------------------------------------------------------ Data Import Centre
  getImportTypes() {
    return requestJson("/imports/types");
  },
  suggestMapping(importType, headers) {
    return requestJson("/imports/suggest-mapping", { method: "POST", body: { importType, headers } });
  },
  getMappingTemplates(importType) {
    return requestJson(`/imports/mappings${qs({ importType })}`);
  },
  saveMappingTemplate(payload) {
    return requestJson("/imports/mappings", { method: "POST", body: payload });
  },
  deleteMappingTemplate(id) {
    return requestJson(`/imports/mappings/${id}`, { method: "DELETE" });
  },
  getDataSources() {
    return requestJson("/data-sources");
  },
  saveDataSource(source) {
    return source.id
      ? requestJson(`/data-sources/${source.id}`, { method: "PUT", body: source })
      : requestJson("/data-sources", { method: "POST", body: source });
  },
  getImportJobs(params) {
    return requestJson(`/import-jobs${qs(params)}`);
  },
  getImportJob(id) {
    return requestJson(`/import-jobs/${id}`);
  },
  createImportJob(payload) {
    return requestJson("/import-jobs", { method: "POST", body: payload });
  },
  uploadImportRows(id, startRow, rows) {
    return requestJson(`/import-jobs/${id}/rows`, { method: "POST", body: { startRow, rows } });
  },
  validateImportJob(id) {
    return requestJson(`/import-jobs/${id}/validate`, { method: "POST" });
  },
  getImportRows(id, params) {
    return requestJson(`/import-jobs/${id}/rows${qs(params)}`);
  },
  processImportJob(id) {
    return requestJson(`/import-jobs/${id}/process`, { method: "POST" });
  },
  cancelImportJob(id) {
    return requestJson(`/import-jobs/${id}/cancel`, { method: "POST" });
  },
  rollbackImportJob(id) {
    return requestJson(`/import-jobs/${id}/rollback`, { method: "POST" });
  },
  reviewProductMatches(id, payload) {
    return requestJson(`/import-jobs/${id}/product-matches`, { method: "PUT", body: JSON.stringify(payload) });
  },

  // ---------------------------------------------------------------- Migration and analytics (real data)
  getReadiness() {
    return requestJson("/migration/readiness");
  },
  getSalesAnalytics(params) {
    return requestJson(`/analytics/sales${qs(params)}`);
  },
  getTrendInsights(params) {
    return requestJson(`/analytics/trend-insights${qs(params)}`);
  },
  getCustomerAnalytics() {
    return requestJson("/analytics/customers");
  },
  refreshCustomerAnalytics() {
    return requestJson("/analytics/customers/refresh", { method: "POST" });
  },
  runForecastBatch(cursor) {
    return requestJson("/forecasting/run", { method: "POST", body: JSON.stringify({ cursor }) });
  },
  mineRecommendations() {
    return requestJson("/recommendations/mine", { method: "POST" });
  },
  getInventoryPlanning() {
    return requestJson("/inventory/planning");
  },
  createDraftPurchaseOrders(lines) {
    return requestJson("/purchase-orders/drafts", { method: "POST", body: JSON.stringify({ lines }) });
  },
  async getTransactionsPage(params) {
    const res = await rawRequest(`/transactions${qs(params)}`);
    const text = await res.text();
    let data = [];
    try {
      data = text ? JSON.parse(text) : [];
    } catch {
      data = [];
    }
    if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code, data);
    return { rows: data, total: Number(res.headers.get("X-Total-Count") || data.length) };
  },
  async downloadImportErrorReport(id, include) {
    const res = await rawRequest(`/import-jobs/${id}/error-report${qs({ include })}`);
    if (!res.ok) throw new ApiError(`Download failed (${res.status})`, res.status);
    const blob = await res.blob();
    const name =
      /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || `import-${id}-errors.csv`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  },
};
