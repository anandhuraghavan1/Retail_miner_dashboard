// RetailMiner 1.x business routes, now authenticated and scoped to the caller's organization.
// Paths and response shapes are unchanged so existing pages keep working.
import express from "express";
import {
  Alert,
  Category,
  Customer,
  DemandForecast,
  Offer,
  Product,
  PurchaseOrder,
  RecommendationRule,
  ShoppingSession,
  SmartBasket,
  StockMovement,
  StoreSettings,
  Transaction,
  WeightVerificationLog,
} from "../models/schemas.js";
import {
  HttpError,
  branchScoped,
  requireAuth,
  requireModule,
  requireOrg,
  requireOrgOrDevice,
  requirePermission,
  scoped,
} from "../middleware/auth.js";
import { audit } from "../services/audit.js";
import { genId } from "../services/ids.js";
import {
  AMOUNT_EXPR,
  DATE_EXPR,
  ORIGINS,
  originFilter,
  pctChange,
  revenueBuckets,
  round2,
  saleMatch,
  startOfDayInZone,
  totals,
} from "../services/sales.js";
import { bool, compact, num, oneOf, str } from "../utils/validate.js";

const router = express.Router();
const tenant = [requireAuth, requireOrg];
const device = [requireOrgOrDevice];
const smart = requireModule("smartShopping");
const can = requirePermission;

const DAY = 24 * 60 * 60 * 1000;

function computeProductStatus(product) {
  const rp = product.reorderPoint ?? 25;
  if (product.stock <= 0) return "Out of Stock";
  if (product.stock <= Math.floor(rp * 0.5)) return "Critical";
  if (product.stock <= rp) return "Low Stock";
  return "Healthy";
}

function listLimit(query, fallback = 500, max = 5000) {
  return Math.min(max, Math.max(1, Number.parseInt(query.limit, 10) || fallback));
}

function nowIso() {
  return new Date().toISOString();
}

// ---------------------------------------------------------------- Overview
router.get("/overview", tenant, can("sales.view"), async (req, res, next) => {
  try {
    const org = req.org;
    const tz = org.timezone || "Asia/Kolkata";
    const orgFilter = branchScoped(req);
    const smartOn = Boolean(org.modules?.smartShopping);
    const now = new Date();
    const todayStart = startOfDayInZone(now, tz);
    const yesterdayStart = new Date(todayStart.getTime() - DAY);

    const [products, baskets, activeSessions, unresolvedWeightAlerts, forecast, recentPurchases, salesCount] =
      await Promise.all([
        Product.find(scoped(req)).lean(),
        smartOn ? SmartBasket.find(orgFilter).lean() : [],
        smartOn
          ? ShoppingSession.find({ ...orgFilter, sessionStatus: { $nin: ["Completed", "Cancelled"] } }).lean()
          : [],
        smartOn ? WeightVerificationLog.find({ ...orgFilter, result: "Mismatch", resolved: false }).lean() : [],
        DemandForecast.findOne(scoped(req)).lean(),
        Transaction.find(saleMatch(orgFilter)).sort({ transactionDate: -1, timestamp: -1 }).limit(5).lean(),
        Transaction.countDocuments(orgFilter),
      ]);

    const [today, yesterday] = await Promise.all([
      totals(Transaction, orgFilter, { from: todayStart, to: now }),
      // Same time-of-day window yesterday, so the comparison is like for like.
      totals(Transaction, orgFilter, { from: yesterdayStart, to: new Date(now.getTime() - DAY) }),
    ]);

    // Latest business date with sales (imported history may end before today).
    const [latest] = await Transaction.aggregate([
      { $match: saleMatch(orgFilter) },
      { $addFields: { _date: DATE_EXPR } },
      { $sort: { _date: -1 } },
      { $limit: 1 },
      { $project: { _date: 1 } },
    ]);
    const anchor = latest?._date ? new Date(Math.min(now.getTime(), latest._date.getTime() + 1)) : now;
    const anchorDay = startOfDayInZone(anchor, tz);

    const fmtHour = new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "2-digit", hour12: false });
    const fmtDay = new Intl.DateTimeFormat("en-IN", { timeZone: tz, weekday: "short", day: "2-digit" });
    const fmtWeek = new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "2-digit", month: "short" });

    async function series(unit, from, to, prevFrom, label, shiftMs) {
      if (!latest) return []; // no sales at all: nothing to chart
      const [cur, prev] = await Promise.all([
        revenueBuckets(Transaction, orgFilter, { from, to, unit, timeZone: tz }),
        revenueBuckets(Transaction, orgFilter, { from: prevFrom, to: from, unit, timeZone: tz }),
      ]);
      const prevByKey = new Map(prev.map((p) => [new Date(p.bucket).getTime() + shiftMs, p]));
      const curByKey = new Map(cur.map((c) => [new Date(c.bucket).getTime(), c]));
      const hasPrev = prev.length > 0;
      // Every hour/day/week of the window is listed, so periods without sales show as zero.
      return bucketStarts(unit, from, to).map((start) => {
        const key = start.getTime();
        const c = curByKey.get(key);
        return {
          label: label.format(start) + (unit === "hour" ? ":00" : ""),
          current: c?.revenue ?? 0,
          previous: hasPrev ? prevByKey.get(key)?.revenue ?? 0 : null,
          txns: c?.txns ?? 0,
        };
      });
    }

    function bucketStarts(unit, from, to) {
      const HOUR = 3600000;
      if (unit === "hour") {
        const out = [];
        for (let t = from.getTime(); t < to.getTime(); t += HOUR) out.push(new Date(t));
        return out;
      }
      // Day starts in the business time zone (noon offset keeps this correct across DST changes).
      const days = [];
      for (let d = startOfDayInZone(from, tz); d < to; d = startOfDayInZone(new Date(d.getTime() + DAY + 12 * HOUR), tz)) {
        days.push(d);
      }
      if (unit === "day") return days;
      const weekday = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" });
      const ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      const weeks = new Map();
      for (const d of days) {
        const back = ORDER.indexOf(weekday.format(d));
        const monday = startOfDayInZone(new Date(d.getTime() - back * DAY + 12 * HOUR), tz);
        weeks.set(monday.getTime(), monday);
      }
      return [...weeks.values()];
    }

    const dayEnd = new Date(anchorDay.getTime() + DAY);
    const [daily, weekly, monthly] = await Promise.all([
      series("hour", anchorDay, dayEnd, new Date(anchorDay.getTime() - DAY), fmtHour, DAY),
      series("day", new Date(dayEnd.getTime() - 7 * DAY), dayEnd, new Date(dayEnd.getTime() - 14 * DAY), fmtDay, 7 * DAY),
      series("week", new Date(dayEnd.getTime() - 28 * DAY), dayEnd, new Date(dayEnd.getTime() - 56 * DAY), fmtWeek, 28 * DAY),
    ]);

    const topRows = await Transaction.aggregate([
      { $match: saleMatch(orgFilter) },
      { $addFields: { _date: DATE_EXPR } },
      { $match: { _date: { $gte: new Date(dayEnd.getTime() - 30 * DAY), $lt: dayEnd } } },
      { $unwind: "$items" },
      {
        $group: {
          _id: "$items.sku",
          soldQty: { $sum: "$items.qty" },
          revenue: { $sum: { $ifNull: ["$items.lineTotal", { $multiply: [{ $ifNull: ["$items.qty", 0] }, { $ifNull: ["$items.price", 0] }] }] } },
        },
      },
      { $sort: { soldQty: -1 } },
      { $limit: 5 },
    ]);
    const productBySku = new Map(products.map((p) => [p.sku, p]));
    const topProducts = topRows
      .filter((r) => productBySku.has(r._id))
      .map((r) => {
        const p = productBySku.get(r._id);
        return { ...p, soldQty: r.soldQty, revenue: Math.round(r.revenue * 100) / 100, stockStatus: computeProductStatus(p) };
      });

    const lowStockProducts = products
      .filter((p) => p.stock <= (p.reorderPoint ?? 25))
      .map((p) => ({ ...p, stockStatus: computeProductStatus(p) }));

    res.json({
      organization: {
        id: org.id,
        name: org.name,
        modules: org.modules,
        containsSampleData: org.containsSampleData,
        isDemo: org.isDemo,
        lastSyncAt: org.dataStatus?.lastSyncAt || null,
      },
      hasSalesData: salesCount > 0,
      hasProducts: products.length > 0,
      latestSaleDate: latest?._date || null,
      kpis: {
        todaysRevenue: today.netSales,
        revenueChangePct: pctChange(today.netSales, yesterday.netSales),
        completedPurchases: today.txns,
        purchasesChange: yesterday.txns || today.txns ? today.txns - yesterday.txns : null,
        activeSessionsCount: activeSessions.length,
        registeredBaskets: baskets.length,
        availableBaskets: baskets.filter((b) => b.connectionStatus === "Online" && b.availability === "Available").length,
        offlineBaskets: baskets.filter((b) => b.connectionStatus === "Offline").length,
        lowStockCount: lowStockProducts.length,
        weightAlertsCount: unresolvedWeightAlerts.length,
      },
      baskets,
      activeSessions,
      recentPurchases,
      lowStockProducts,
      topProducts,
      forecastPreview: forecast || null,
      unresolvedWeightAlerts,
      salesSeriesByRange: { Daily: daily, Weekly: weekly, Monthly: monthly },
      seriesAnchorDate: anchorDay,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Products
const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;

function readProduct(body, { partial = false } = {}) {
  const required = !partial;
  const data = compact({
    name: str(body.name, { max: 200, required, field: "Product name" }),
    brand: str(body.brand, { max: 120, field: "Brand" }),
    sku: str(body.sku, { max: 64, required, field: "SKU" }),
    barcode: str(body.barcode, { max: 32, field: "Barcode" }),
    category: str(body.category, { max: 120, required, field: "Category" }),
    subcategory: str(body.subcategory, { max: 120, field: "Subcategory" }),
    description: str(body.description, { max: 2000, field: "Description" }),
    unit: str(body.unit, { max: 16, field: "Unit" }),
    mrp: num(body.mrp, { min: 0, max: 1e9, field: "MRP" }),
    price: num(body.price, { min: 0, max: 1e9, field: "Price" }),
    costPrice: num(body.costPrice, { min: 0, max: 1e9, field: "Cost price" }),
    taxRate: num(body.taxRate, { min: 0, max: 100, field: "Tax rate" }),
    hsnCode: str(body.hsnCode, { max: 12, field: "HSN code" }),
    expectedWeightGrams: num(body.expectedWeightGrams, { min: 0, max: 1e7, field: "Expected weight" }),
    weightToleranceGrams: num(body.weightToleranceGrams, { min: 0, max: 1e5, field: "Weight tolerance" }),
    stock: num(body.stock, { min: 0, max: 1e9, field: "Stock" }),
    reorderPoint: num(body.reorderPoint, { min: 0, max: 1e9, field: "Reorder point" }),
    visible: bool(body.visible),
    status: oneOf(body.status, ["Active", "Inactive"], { field: "Status" }),
    image: str(body.image, { max: 2048, field: "Image URL" }),
  });
  if (!partial && data.price === undefined) throw new HttpError(400, "Price is required.", "VALIDATION");
  if (data.barcode && !BARCODE_RE.test(data.barcode)) {
    throw new HttpError(400, "Barcode may only contain letters, digits and dashes.", "VALIDATION");
  }
  if (data.image && !/^https?:\/\//i.test(data.image) && !data.image.startsWith("/")) {
    throw new HttpError(400, "Image must be an http(s) URL.", "VALIDATION");
  }
  return data;
}

router.get("/products", tenant, async (req, res, next) => {
  try {
    const products = await Product.find(scoped(req)).sort({ name: 1 }).lean();
    res.json(
      products.map((p) => ({
        ...p,
        availableStock: Math.max(0, p.stock - (p.reservedStock || 0)),
        stockStatus: computeProductStatus(p),
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.get("/products/:id", tenant, async (req, res, next) => {
  try {
    const product = await Product.findOne(scoped(req, { id: req.params.id })).lean();
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json(product);
  } catch (err) {
    next(err);
  }
});

router.post("/products", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const data = readProduct(req.body);
    const created = await Product.create({
      ...data,
      organizationId: req.org.id,
      id: genId("PRD"),
      reservedStock: 0,
      stock: data.stock || 0,
    });
    if (created.stock > 0) {
      await StockMovement.create({
        organizationId: req.org.id,
        branchId: req.branchId,
        id: genId("MOV"),
        timestamp: nowIso(),
        productId: created.id,
        sku: created.sku,
        productName: created.name,
        type: "OPENING_BALANCE",
        qtyChange: created.stock,
        balanceAfter: created.stock,
        reference: "Product created",
        actor: req.user.name,
      });
    }
    await audit(req, "product.created", { entityType: "product", entityId: created.id });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.post("/products/bulk", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body?.products) ? req.body.products.slice(0, 5000) : [];
    if (rows.length === 0) return res.status(400).json({ error: "No product rows provided." });

    const existing = await Product.find(scoped(req), { id: 1, sku: 1 }).lean();
    const idBySku = new Map(existing.map((e) => [e.sku, e.id]));
    const needsSmartFields = Boolean(req.org.modules?.smartShopping);
    const ops = [];
    const skipped = [];

    rows.forEach((row, idx) => {
      let p;
      try {
        p = readProduct({ ...row, category: row.category || "Uncategorised" });
      } catch (e) {
        skipped.push({ row: idx + 1, sku: row?.sku, reason: e.message });
        return;
      }
      if (!(p.price > 0) || (needsSmartFields && (!p.barcode || !(p.expectedWeightGrams > 0)))) {
        skipped.push({ row: idx + 1, sku: p.sku, reason: "Invalid fields" });
        return;
      }
      const { stock, ...rest } = p;
      ops.push({
        updateOne: {
          filter: scoped(req, { sku: p.sku }),
          update: {
            $set: { ...rest, mrp: p.mrp > 0 ? p.mrp : p.price, brand: p.brand || "Generic" },
            $setOnInsert: {
              id: idBySku.get(p.sku) || genId("PRD"),
              organizationId: req.org.id,
              reservedStock: 0,
              stock: stock || 0,
              source: "bulk_upload",
            },
          },
          upsert: true,
        },
      });
    });

    let insertedCount = 0;
    let updatedCount = 0;
    if (ops.length > 0) {
      const bulkRes = await Product.bulkWrite(ops, { ordered: false });
      insertedCount = bulkRes.upsertedCount || 0;
      updatedCount = bulkRes.modifiedCount || 0;
    }
    await audit(req, "product.bulk_upload", { details: { insertedCount, updatedCount, skipped: skipped.length } });
    res.json({ savedCount: ops.length, insertedCount, updatedCount, skippedCount: skipped.length, skipped });
  } catch (err) {
    next(err);
  }
});

router.put("/products/:id", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const data = readProduct(req.body, { partial: true });
    const product = await Product.findOne(scoped(req, { id: req.params.id }));
    if (!product) return res.status(404).json({ error: "Product not found" });
    const { stock, ...rest } = data;
    Object.assign(product, rest);
    const delta = stock !== undefined ? stock - product.stock : 0;
    if (delta !== 0) product.stock = stock;
    await product.save();
    if (delta !== 0) {
      // Stock edits from the product form go through the ledger like any other adjustment.
      await StockMovement.create({
        organizationId: req.org.id,
        branchId: req.branchId,
        id: genId("MOV"),
        timestamp: nowIso(),
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        type: "ADJUSTMENT",
        qtyChange: delta,
        balanceAfter: product.stock,
        reference: "Product edit",
        actor: req.user.name,
      });
    }
    await audit(req, "product.updated", { entityType: "product", entityId: product.id });
    res.json(product.toObject());
  } catch (err) {
    next(err);
  }
});

router.delete("/products/:id", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const result = await Product.deleteOne(scoped(req, { id: req.params.id }));
    if (!result.deletedCount) return res.status(404).json({ error: "Product not found" });
    await audit(req, "product.deleted", { entityType: "product", entityId: req.params.id });
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Categories
router.get("/categories", tenant, async (req, res, next) => {
  try {
    const [categories, counts] = await Promise.all([
      Category.find(scoped(req)).sort({ displayOrder: 1, name: 1 }).lean(),
      Product.aggregate([{ $match: scoped(req) }, { $group: { _id: "$category", n: { $sum: 1 } } }]),
    ]);
    const countBy = new Map(counts.map((c) => [c._id, c.n]));
    res.json(categories.map((c) => ({ ...c, productCount: countBy.get(c.name) || 0 })));
  } catch (err) {
    next(err);
  }
});

router.post("/categories", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const name = str(req.body.name, { max: 120, required: true, field: "Category name" });
    const count = await Category.countDocuments(scoped(req));
    const created = await Category.create({
      organizationId: req.org.id,
      id: genId("CAT"),
      name,
      slug:
        str(req.body.slug, { max: 120 }) ||
        name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      image: str(req.body.image, { max: 2048 }),
      subcategories: Array.isArray(req.body.subcategories)
        ? req.body.subcategories.map((s) => str(s, { max: 120 })).filter(Boolean).slice(0, 100)
        : [],
      displayOrder: num(req.body.displayOrder, { min: 0, max: 10000, integer: true }) || count + 1,
      visible: bool(req.body.visible) ?? true,
      status: oneOf(req.body.status, ["Active", "Inactive"]) || "Active",
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Inventory
router.post("/inventory/adjust", tenant, can("inventory.manage"), async (req, res, next) => {
  try {
    const sku = str(req.body.sku, { max: 64, required: true, field: "SKU" });
    const delta = num(req.body.delta, { min: -1e9, max: 1e9, field: "Quantity change" });
    if (!delta) throw new HttpError(400, "Quantity change must not be zero.", "VALIDATION");
    // Atomic update; stock never goes below zero.
    const product = await Product.findOneAndUpdate(
      scoped(req, { sku }),
      [{ $set: { stock: { $max: [0, { $add: ["$stock", delta] }] } } }],
      { new: true }
    ).lean();
    if (!product) return res.status(404).json({ error: "SKU not found" });

    const movement = await StockMovement.create({
      organizationId: req.org.id,
      branchId: req.branchId,
      id: genId("MOV"),
      timestamp: nowIso(),
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      type: delta >= 0 ? "STOCK_IN" : "ADJUSTMENT",
      qtyChange: delta,
      balanceAfter: product.stock,
      reference: str(req.body.reason, { max: 300 }) || "Manager Stock Adjustment",
      actor: req.user.name,
    });
    await audit(req, "inventory.adjusted", { entityType: "product", entityId: product.id, details: { delta } });
    res.json({ product, movement });
  } catch (err) {
    next(err);
  }
});

router.get("/stock-movements", tenant, async (req, res, next) => {
  try {
    const movements = await StockMovement.find(branchScoped(req))
      .sort({ timestamp: -1 })
      .limit(listLimit(req.query))
      .lean();
    res.json(movements);
  } catch (err) {
    next(err);
  }
});

router.get("/purchase-orders", tenant, async (req, res, next) => {
  try {
    res.json(await PurchaseOrder.find(branchScoped(req)).sort({ createdAt: -1 }).limit(listLimit(req.query)).lean());
  } catch (err) {
    next(err);
  }
});

router.post("/inventory/reorder", tenant, can("inventory.manage"), async (req, res, next) => {
  try {
    const qty = num(req.body.orderQty, { min: 0, max: 1e7, field: "Order quantity" });
    if (!(qty > 0)) return res.status(400).json({ error: "orderQty must be greater than 0." });
    const productId = str(req.body.productId, { max: 64 });
    const sku = str(req.body.sku, { max: 64 });
    if (!productId && !sku) throw new HttpError(400, "productId or sku is required.", "VALIDATION");
    const product = await Product.findOneAndUpdate(
      scoped(req, productId ? { id: productId } : { sku }),
      { $inc: { stock: qty } },
      { new: true }
    ).lean();
    if (!product) return res.status(404).json({ error: "Product not found." });

    const poNumber = genId("PO");
    const purchaseOrder = await PurchaseOrder.create({
      organizationId: req.org.id,
      branchId: req.branchId,
      poNumber,
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      orderQty: qty,
      status: "Dispatched",
    });
    await StockMovement.create({
      organizationId: req.org.id,
      branchId: req.branchId,
      id: genId("MOV"),
      timestamp: nowIso(),
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      type: "STOCK_IN",
      qtyChange: qty,
      balanceAfter: product.stock,
      reference: `Purchase Order ${poNumber}`,
      actor: `${req.user.name} (Reorder PO)`,
    });
    await audit(req, "purchase_order.created", { entityType: "purchase_order", entityId: poNumber, details: { qty } });
    res.status(201).json({ purchaseOrder, product });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Smart baskets (module)
router.get("/smart-baskets", tenant, smart, async (req, res, next) => {
  try {
    const [baskets, activeSessions] = await Promise.all([
      SmartBasket.find(branchScoped(req)).lean(),
      ShoppingSession.find(branchScoped(req, { sessionStatus: { $nin: ["Completed", "Cancelled"] } })).lean(),
    ]);
    const sessionByBasket = new Map(activeSessions.map((s) => [s.basketId, s]));
    res.json(
      baskets.map((b) => {
        const active = sessionByBasket.get(b.deviceId);
        return active
          ? { ...b, availability: "Occupied", currentSessionId: active.sessionId }
          : { ...b, availability: "Available", currentSessionId: null };
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get("/smart-baskets/:deviceId", tenant, smart, async (req, res, next) => {
  try {
    const basket = await SmartBasket.findOne(scoped(req, { deviceId: req.params.deviceId })).lean();
    if (!basket) return res.status(404).json({ error: "Basket not found" });
    res.json(basket);
  } catch (err) {
    next(err);
  }
});

router.post("/smart-baskets", tenant, smart, can("smartshopping.operate"), async (req, res, next) => {
  try {
    const deviceId = str(req.body.deviceId, { max: 40, required: true, field: "Device ID" }).toUpperCase();
    if (!/^[A-Z0-9-]{3,40}$/.test(deviceId)) {
      throw new HttpError(400, "Device ID may only contain letters, digits and dashes.", "VALIDATION");
    }
    if (await SmartBasket.exists({ deviceId })) {
      // Do not reveal which business owns the device.
      throw new HttpError(409, "This device is already registered.", "DUPLICATE");
    }
    const created = await SmartBasket.create({
      organizationId: req.org.id,
      branchId: req.branchId,
      deviceId,
      qrCodePayload: str(req.body.qrCodePayload, { max: 200 }) || `RETAILMINER:BSK:${deviceId}`,
      connectionStatus: "Online",
      availability: "Available",
      currentSessionId: null,
      lastCommunication: nowIso(),
      barcodeActivity: "Registered & Ready",
      weightSensorGrams: 0,
      batterySupported: true,
      batteryLevel: 100,
      isSimulatedIoT: true,
      logs: [
        { time: new Date().toLocaleTimeString("en-IN", { hour12: false }), level: "INFO", message: "Device registered" },
      ],
    });
    await audit(req, "smart_basket.registered", { entityType: "smart_basket", entityId: deviceId });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.post("/smart-baskets/:deviceId/release", device, smart, can("smartshopping.operate"), async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const basket = await SmartBasket.findOne(scoped(req, { deviceId })).lean();
    if (!basket) return res.status(404).json({ error: "Basket not found" });
    await ShoppingSession.updateMany(
      scoped(req, { basketId: deviceId, sessionStatus: { $nin: ["Completed", "Cancelled"] } }),
      { $set: { sessionStatus: "Cancelled" } }
    );
    const updated = await SmartBasket.findOneAndUpdate(
      scoped(req, { deviceId }),
      { $set: { availability: "Available", currentSessionId: null, weightSensorGrams: 0, lastCommunication: nowIso() } },
      { new: true }
    ).lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.post("/sessions/start", device, smart, can("smartshopping.operate"), async (req, res, next) => {
  try {
    const customerId = str(req.body.customerId, { max: 64 });
    const basketId = str(req.body.basketId, { max: 40 });
    if (!customerId || !basketId) {
      return res.status(400).json({ error: "customerId and basketId are required." });
    }
    const [basket, customer] = await Promise.all([
      SmartBasket.findOne(scoped(req, { deviceId: basketId })),
      Customer.exists(scoped(req, { id: customerId })),
    ]);
    if (!basket) return res.status(404).json({ error: "Basket not found" });
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const sessionId = genId("SES");
    const session = await ShoppingSession.create({
      organizationId: req.org.id,
      branchId: basket.branchId,
      sessionId,
      customerId,
      basketId,
      startTime: nowIso(),
      durationMinutes: 0,
      items: [],
      expectedTotalWeight: 0,
      actualMeasuredWeight: 0,
      verificationStatus: "Verified",
      paymentStatus: "Unpaid",
      sessionStatus: "Shopping",
    });
    basket.availability = "Occupied";
    basket.currentSessionId = sessionId;
    basket.connectionStatus = "Online";
    basket.lastCommunication = nowIso();
    await basket.save();
    res.status(201).json({ session, basket });
  } catch (err) {
    next(err);
  }
});

router.get("/sessions", tenant, smart, async (req, res, next) => {
  try {
    const sessions = await ShoppingSession.find(branchScoped(req)).sort({ startTime: -1 }).limit(listLimit(req.query)).lean();
    const customers = await Customer.find(scoped(req, { id: { $in: sessions.map((s) => s.customerId) } }))
      .select("id name")
      .lean();
    const nameById = new Map(customers.map((c) => [c.id, c.name]));
    res.json(
      sessions.map((s) => ({
        ...s,
        customerName: nameById.get(s.customerId) || s.customerId,
        currentBillAmount: s.items.reduce((sum, it) => sum + it.price * it.qty, 0),
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.get("/sessions/:sessionId", tenant, smart, async (req, res, next) => {
  try {
    const s = await ShoppingSession.findOne(scoped(req, { sessionId: req.params.sessionId })).lean();
    if (!s) return res.status(404).json({ error: "Session not found" });
    const [cust, weightLogs] = await Promise.all([
      Customer.findOne(scoped(req, { id: s.customerId })).select("id name").lean(),
      WeightVerificationLog.find(scoped(req, { sessionId: s.sessionId })).lean(),
    ]);
    res.json({
      ...s,
      customerName: cust?.name || s.customerId,
      currentBillAmount: s.items.reduce((sum, it) => sum + it.price * it.qty, 0),
      weightLogs,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/weight-logs", tenant, smart, async (req, res, next) => {
  try {
    res.json(await WeightVerificationLog.find(branchScoped(req)).limit(listLimit(req.query)).lean());
  } catch (err) {
    next(err);
  }
});

router.post("/weight-logs/:id/resolve", tenant, smart, can("smartshopping.operate"), async (req, res, next) => {
  try {
    const log = await WeightVerificationLog.findOne(scoped(req, { id: req.params.id }));
    if (!log) return res.status(404).json({ error: "Weight log not found" });
    log.resolved = true;
    log.result = "Manager Override";
    log.resolutionNote = str(req.body.note, { max: 500 }) || "Verified physical items";
    log.resolvedBy = req.user.name;
    await log.save();
    await ShoppingSession.updateOne(scoped(req, { sessionId: log.sessionId }), {
      $set: { verificationStatus: "Verified", sessionStatus: "Ready for checkout" },
    });
    await audit(req, "weight_mismatch.resolved", { entityType: "weight_log", entityId: log.id });
    res.json(log);
  } catch (err) {
    next(err);
  }
});

router.post("/sessions/:sessionId/checkout", device, smart, can("smartshopping.operate"), async (req, res, next) => {
  try {
    const existing = await ShoppingSession.findOne(scoped(req, { sessionId: req.params.sessionId })).lean();
    if (!existing) return res.status(404).json({ error: "Session not found" });
    if (existing.verificationStatus !== "Verified") {
      return res.status(400).json({ error: "Checkout blocked: unresolved weight mismatch." });
    }
    // Claim the session atomically so a double submit cannot deduct stock twice.
    const session = await ShoppingSession.findOneAndUpdate(
      scoped(req, {
        sessionId: req.params.sessionId,
        verificationStatus: "Verified",
        sessionStatus: { $nin: ["Completed", "Cancelled", "Checking out"] },
      }),
      { $set: { sessionStatus: "Checking out" } },
      { new: true }
    );
    if (!session) return res.status(409).json({ error: "This session is already checked out or cancelled." });

    try {
      const paymentMethod =
        oneOf(req.body.paymentMethod, ["UPI", "Card", "Cash", "Wallet", "NetBanking"], { field: "Payment method" }) ||
        "UPI";
      const subtotal = round2(session.items.reduce((sum, it) => sum + it.price * it.qty, 0));
      const tax = Math.round(subtotal * 0.05);
      const finalAmount = subtotal + tax;
      const now = new Date();
      const txn = await Transaction.create({
        organizationId: req.org.id,
        branchId: session.branchId,
        id: genId("TXN"),
        source: "smart_basket",
        type: "sale",
        transactionDate: now,
        sessionId: session.sessionId,
        customerId: session.customerId,
        basketId: session.basketId,
        items: session.items.map((it) => ({
          productId: it.productId,
          sku: it.sku,
          name: it.name,
          qty: it.qty,
          price: it.price,
          lineTotal: round2(it.price * it.qty),
        })),
        subtotal,
        discount: 0,
        tax,
        finalAmount,
        netAmount: finalAmount,
        paymentMethod,
        gatewayRef: `${paymentMethod}-${Date.now().toString().slice(-6)}`,
        paymentStatus: "Completed",
        saleStatus: "completed",
        timestamp: now.toISOString(),
        inventoryImpact: "applied",
      });

      for (const it of session.items) {
        const prod = await Product.findOneAndUpdate(
          scoped(req, { sku: it.sku }),
          [
            {
              $set: {
                stock: { $max: [0, { $subtract: ["$stock", it.qty] }] },
                reservedStock: { $max: [0, { $subtract: [{ $ifNull: ["$reservedStock", 0] }, it.qty] }] },
              },
            },
          ],
          { new: true }
        ).lean();
        if (prod) {
          await StockMovement.create({
            organizationId: req.org.id,
            branchId: session.branchId,
            id: genId("MOV"),
            timestamp: txn.timestamp,
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            type: "CHECKOUT_DEDUCTION",
            qtyChange: -it.qty,
            balanceAfter: prod.stock,
            reference: `${txn.id} (${session.sessionId})`,
            actor: "Self-Checkout API",
            source: "smart_basket",
          });
        }
      }

      session.paymentStatus = "Paid";
      session.sessionStatus = "Completed";
      await session.save();
      await SmartBasket.updateOne(scoped(req, { deviceId: session.basketId }), {
        $set: { availability: "Available", currentSessionId: null, weightSensorGrams: 0 },
      });
      res.status(201).json(txn);
    } catch (err) {
      await ShoppingSession.updateOne(
        { sessionId: session.sessionId, sessionStatus: "Checking out" },
        { $set: { sessionStatus: "Ready for checkout" } }
      );
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Transactions & customers
async function attachCustomerNames(req, txns) {
  const ids = [...new Set(txns.map((t) => t.customerId).filter(Boolean))];
  const customers = await Customer.find(scoped(req, { id: { $in: ids } })).select("id name").lean();
  const nameById = new Map(customers.map((c) => [c.id, c.name]));
  return txns.map((t) => ({
    ...t,
    customerName: t.customerId ? nameById.get(t.customerId) || t.customerId : "Walk-in",
  }));
}

router.get("/transactions", tenant, can("sales.view"), async (req, res, next) => {
  try {
    const filter = branchScoped(req);
    const source = str(req.query.source, { max: 40 });
    if (source) filter.source = source;
    Object.assign(filter, originFilter(oneOf(req.query.origin, ORIGINS)));
    const importJobId = str(req.query.importJobId, { max: 64 });
    if (importJobId) filter.importJobId = importJobId;
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
      filter.transactionDate = {};
      if (from && !Number.isNaN(from.getTime())) filter.transactionDate.$gte = from;
      // "to" is a calendar date: include the whole day.
      if (to && !Number.isNaN(to.getTime())) filter.transactionDate.$lt = new Date(to.getTime() + DAY);
    }
    const q = str(req.query.q, { max: 60 });
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ id: rx }, { externalInvoiceId: rx }, { sessionId: rx }, { basketId: rx }];
    }
    const limit = listLimit(req.query, 1000);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const [txns, total] = await Promise.all([
      Transaction.find(filter).sort({ transactionDate: -1, timestamp: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Transaction.countDocuments(filter),
    ]);
    res.setHeader("X-Total-Count", String(total));
    res.json(await attachCustomerNames(req, txns));
  } catch (err) {
    next(err);
  }
});

router.get("/transactions/:id", tenant, can("sales.view"), async (req, res, next) => {
  try {
    const t = await Transaction.findOne(scoped(req, { id: req.params.id })).lean();
    if (!t) return res.status(404).json({ error: "Transaction not found" });
    const [withName] = await attachCustomerNames(req, [t]);
    res.json(withName);
  } catch (err) {
    next(err);
  }
});

async function customerStats(req, customerIds) {
  const rows = await Transaction.aggregate([
    { $match: saleMatch(scoped(req), { customerId: { $in: customerIds } }) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    {
      $group: {
        _id: "$customerId",
        totalSpend: { $sum: "$_amount" },
        totalPurchases: { $sum: 1 },
        lastPurchaseDate: { $max: "$_date" },
      },
    },
  ]);
  return new Map(rows.map((r) => [r._id, r]));
}

router.get("/customers", tenant, can("customers.view"), async (req, res, next) => {
  try {
    const customers = await Customer.find(scoped(req)).limit(listLimit(req.query, 2000, 20000)).lean();
    const stats = await customerStats(req, customers.map((c) => c.id));
    res.json(
      customers.map((c) => {
        const s = stats.get(c.id);
        const totalSpend = round2(s?.totalSpend || 0);
        const totalPurchases = s?.totalPurchases || 0;
        return {
          ...c,
          totalPurchases,
          totalSpend,
          avgBasketValue: totalPurchases > 0 ? Math.round(totalSpend / totalPurchases) : 0,
          lastPurchaseDate: s?.lastPurchaseDate || null,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get("/customers/:id", tenant, can("customers.view"), async (req, res, next) => {
  try {
    const cust = await Customer.findOne(scoped(req, { id: req.params.id })).lean();
    if (!cust) return res.status(404).json({ error: "Customer not found" });
    const [history, stats] = await Promise.all([
      Transaction.find(scoped(req, { customerId: cust.id })).sort({ transactionDate: -1 }).limit(500).lean(),
      customerStats(req, [cust.id]),
    ]);
    const s = stats.get(cust.id);
    const totalSpend = round2(s?.totalSpend || 0);
    res.json({
      ...cust,
      totalPurchases: s?.totalPurchases || 0,
      totalSpend,
      avgBasketValue: s?.totalPurchases ? Math.round(totalSpend / s.totalPurchases) : 0,
      lastPurchaseDate: s?.lastPurchaseDate || null,
      purchaseHistory: history,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Offers, recommendations, alerts
function readOffer(body, { partial = false } = {}) {
  return compact({
    title: str(body.title, { max: 200, required: !partial, field: "Title" }),
    code: str(body.code, { max: 40, required: !partial, field: "Offer code" })?.toUpperCase(),
    offerType: str(body.offerType, { max: 60 }),
    targetName: str(body.targetName, { max: 200 }),
    discountType: oneOf(body.discountType, ["Percentage", "Flat INR", "Flat", "BOGO", "Fixed"], { field: "Discount type" }),
    discountValue: num(body.discountValue, { min: 0, max: 1e7, field: "Discount value" }),
    minBasketValue: num(body.minBasketValue, { min: 0, max: 1e9, field: "Minimum basket value" }),
    targetSegment: str(body.targetSegment, { max: 80 }),
    validFrom: str(body.validFrom, { max: 40 }),
    validTo: str(body.validTo, { max: 40 }),
    status: oneOf(body.status, ["Active", "Scheduled", "Paused", "Expired", "Draft"], { field: "Status" }),
  });
}

router.get("/offers", tenant, async (req, res, next) => {
  try {
    res.json(await Offer.find(scoped(req)).lean());
  } catch (err) {
    next(err);
  }
});

router.get("/offers/:id", tenant, async (req, res, next) => {
  try {
    const offer = await Offer.findOne(scoped(req, { id: req.params.id })).lean();
    if (!offer) return res.status(404).json({ error: "Offer not found" });
    res.json(offer);
  } catch (err) {
    next(err);
  }
});

router.post("/offers", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const created = await Offer.create({ ...readOffer(req.body), organizationId: req.org.id, id: genId("OFR") });
    await audit(req, "offer.created", { entityType: "offer", entityId: created.id });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.put("/offers/:id", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const updated = await Offer.findOneAndUpdate(
      scoped(req, { id: req.params.id }),
      { $set: readOffer(req.body, { partial: true }) },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: "Offer not found" });
    await audit(req, "offer.updated", { entityType: "offer", entityId: updated.id });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.get("/recommendations", tenant, can("analytics.view"), async (req, res, next) => {
  try {
    res.json(await RecommendationRule.find(scoped(req)).lean());
  } catch (err) {
    next(err);
  }
});

router.post("/recommendations/:id/toggle", tenant, can("catalog.manage"), async (req, res, next) => {
  try {
    const rule = await RecommendationRule.findOne(scoped(req, { id: req.params.id }));
    if (!rule) return res.status(404).json({ error: "Rule not found" });
    rule.status = rule.status === "Active" ? "Paused" : "Active";
    await rule.save();
    res.json(rule);
  } catch (err) {
    next(err);
  }
});

router.get("/alerts", tenant, async (req, res, next) => {
  try {
    res.json(await Alert.find(scoped(req)).sort({ timestamp: -1 }).limit(500).lean());
  } catch (err) {
    next(err);
  }
});

router.post("/alerts/:id/resolve", tenant, async (req, res, next) => {
  try {
    const updated = await Alert.findOneAndUpdate(
      scoped(req, { id: req.params.id }),
      { $set: { resolved: true } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: "Alert not found" });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Forecasting & trends
router.get("/forecasting", tenant, can("analytics.view"), async (req, res, next) => {
  try {
    res.json(await DemandForecast.find(scoped(req)).lean());
  } catch (err) {
    next(err);
  }
});

router.get("/forecasting/:sku", tenant, can("analytics.view"), async (req, res, next) => {
  try {
    // No silent substitution of another product's forecast.
    res.json((await DemandForecast.findOne(scoped(req, { sku: req.params.sku })).lean()) || null);
  } catch (err) {
    next(err);
  }
});

router.get("/analytics/trends", tenant, can("analytics.view"), async (req, res, next) => {
  try {
    const orgFilter = branchScoped(req);
    const tz = req.org.timezone || "Asia/Kolkata";
    const [hourly, sold, products, sessionsCount] = await Promise.all([
      Transaction.aggregate([
        { $match: saleMatch(orgFilter) },
        { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
        { $match: { _date: { $ne: null } } },
        {
          $group: {
            _id: { $hour: { date: "$_date", timezone: tz } },
            revenue: { $sum: "$_amount" },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Transaction.aggregate([
        { $match: saleMatch(orgFilter) },
        { $unwind: "$items" },
        {
        $group: {
          _id: "$items.sku",
          soldQty: { $sum: "$items.qty" },
          revenue: { $sum: { $ifNull: ["$items.lineTotal", { $multiply: [{ $ifNull: ["$items.qty", 0] }, { $ifNull: ["$items.price", 0] }] }] } },
        },
      },
      ]),
      Product.find(scoped(req)).select("id sku name category stock").lean(),
      req.org.modules?.smartShopping ? ShoppingSession.countDocuments(orgFilter) : 0,
    ]);
    const soldBySku = new Map(sold.map((s) => [s._id, s.soldQty]));
    const velocity = products
      .map((p) => ({ ...p, soldQty: soldBySku.get(p.sku) || 0 }))
      .sort((a, b) => b.soldQty - a.soldQty);
    res.json({
      hourlyTrends: hourly.map((h) => ({
        hour: `${String(h._id).padStart(2, "0")}:00`,
        revenue: round2(h.revenue),
        // Field name kept for the 1.x page; it is the number of transactions in that hour.
        smartBaskets: h.count,
        transactions: h.count,
      })),
      fastMoving: velocity.slice(0, 5),
      slowMoving: [...velocity].reverse().slice(0, 5),
      activeSessionsCount: sessionsCount,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- Store settings
async function orgSettings(req) {
  let settings = await StoreSettings.findOne(scoped(req)).lean();
  if (!settings) {
    settings = (
      await StoreSettings.create({
        id: `SET-${req.org.id}`,
        organizationId: req.org.id,
        storeName: req.org.name,
        gstin: req.org.gstin,
        defaultWeightToleranceGrams: 15,
      })
    ).toObject();
  }
  return settings;
}

router.get("/settings", tenant, async (req, res, next) => {
  try {
    res.json(await orgSettings(req));
  } catch (err) {
    next(err);
  }
});

router.put("/settings", tenant, can("settings.manage"), async (req, res, next) => {
  try {
    await orgSettings(req);
    const set = compact({
      storeName: str(req.body.storeName, { max: 200, field: "Store name" }),
      gstin: str(req.body.gstin, { max: 15, field: "GSTIN" }),
      defaultWeightToleranceGrams: num(req.body.defaultWeightToleranceGrams, { min: 0, max: 10000 }),
      mqttBrokerUrl: str(req.body.mqttBrokerUrl, { max: 300 }),
      mlServiceUrl: str(req.body.mlServiceUrl, { max: 300 }),
      nodeApiUrl: str(req.body.nodeApiUrl, { max: 300 }),
    });
    const updated = await StoreSettings.findOneAndUpdate(scoped(req), { $set: set }, { new: true }).lean();
    await audit(req, "settings.updated", { details: { fields: Object.keys(set) } });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
