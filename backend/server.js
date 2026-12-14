import "./utils/env.js";
import cors from "cors";
import express from "express";
import mongoose from "mongoose";
import {
  Alert,
  Category,
  Customer,
  DemandForecast,
  ManagerUser,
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
} from "./models/schemas.js";
import { seedDatabaseIfEmpty } from "./seed/initialData.js";
import { hashPassword, signToken, verifyPassword, verifyToken } from "./utils/auth.js";

const app = express();
const PORT = process.env.PORT || 5000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || "http://localhost:5173";

app.use(cors({ origin: true }));
app.use(express.json());

let dbConnectPromise = null;
async function ensureDbConnected() {
  if (mongoose.connection.readyState === 1) return;
  if (!dbConnectPromise) {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing in environment variables");
    }
    if (!/^mongodb(\+srv)?:\/\//.test(process.env.MONGODB_URI)) {
      throw new Error(
        `MONGODB_URI is set but invalid (length ${process.env.MONGODB_URI.length}); it must start with mongodb:// or mongodb+srv://`
      );
    }
    dbConnectPromise = mongoose.connect(process.env.MONGODB_URI).then(async () => {
      await seedDatabaseIfEmpty();
    });
  }
  await dbConnectPromise;
}

app.use("/api", async (req, res, next) => {
  try {
    await ensureDbConnected();
    next();
  } catch (err) {
    next(err);
  }
});

function computeProductStatus(product) {
  if (product.stock <= 0) return "Out of Stock";
  if (product.stock <= Math.floor((product.reorderPoint || 25) * 0.5)) return "Critical";
  if (product.stock <= (product.reorderPoint || 25)) return "Low Stock";
  return "Healthy";
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    dbState: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    dbName: mongoose.connection.name,
  });
});

// Manager Authentication (Email + Password Login & Registration)
app.post("/api/auth/register", async (req, res, next) => {
  try {
    const { name, email, password, phone, role } = req.body;
    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({ error: "Name, email, and password are required." });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters." });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await ManagerUser.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }
    const count = await ManagerUser.countDocuments();
    const user = await ManagerUser.create({
      id: `MGR-${100 + count + 1}`,
      name: String(name).trim(),
      email: normalizedEmail,
      passwordHash: hashPassword(String(password)),
      phone: phone ? String(phone).trim() : "",
      role: role ? String(role).trim() : "Store Operations Manager",
    });
    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      storeName: user.storeName,
      phone: user.phone,
      shift: user.shift,
    };
    const token = signToken({ id: user.id, email: user.email, role: user.role });
    res.status(201).json({ token, user: safeUser });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email?.trim() || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await ManagerUser.findOne({ email: normalizedEmail });
    if (!user || !verifyPassword(String(password), user.passwordHash)) {
      return res.status(401).json({ error: "Invalid email or password." });
    }
    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      storeName: user.storeName,
      phone: user.phone,
      shift: user.shift,
    };
    const token = signToken({ id: user.id, email: user.email, role: user.role });
    res.json({ token, user: safeUser });
  } catch (err) {
    next(err);
  }
});

app.get("/api/auth/me", async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    const payload = verifyToken(token);
    if (!payload) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const user = await ManagerUser.findOne({ id: payload.id }).select("-passwordHash").lean();
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

app.put("/api/auth/profile", async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    const payload = verifyToken(token);
    if (!payload) return res.status(401).json({ error: "Unauthorized" });

    const { name, phone, role, shift } = req.body;
    const updated = await ManagerUser.findOneAndUpdate(
      { id: payload.id },
      { $set: { ...(name && { name }), ...(phone !== undefined && { phone }), ...(role && { role }), ...(shift && { shift }) } },
      { new: true }
    )
      .select("-passwordHash")
      .lean();
    if (!updated) return res.status(404).json({ error: "User not found" });
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

app.get("/api/overview", async (req, res, next) => {
  try {
    const [products, baskets, sessions, txns, weightLogs, forecasts] = await Promise.all([
      Product.find().lean(),
      SmartBasket.find().lean(),
      ShoppingSession.find().lean(),
      Transaction.find().sort({ timestamp: -1 }).lean(),
      WeightVerificationLog.find().lean(),
      DemandForecast.find().lean(),
    ]);

    const completedTxns = txns.filter((t) => t.paymentStatus === "Completed");
    const todaysRevenue = completedTxns.reduce((s, t) => s + t.finalAmount, 0);
    const activeSessions = sessions.filter(
      (s) => s.sessionStatus !== "Completed" && s.sessionStatus !== "Cancelled"
    );
    const availableBaskets = baskets.filter(
      (b) => b.connectionStatus === "Online" && b.availability === "Available"
    ).length;
    const offlineBaskets = baskets.filter(
      (b) => b.connectionStatus === "Offline"
    ).length;
    const lowStockProducts = products
      .filter((p) => p.stock <= p.reorderPoint)
      .map((p) => ({ ...p, stockStatus: computeProductStatus(p) }));
    const unresolvedWeightAlerts = weightLogs.filter(
      (w) => w.result === "Mismatch" && !w.resolved
    );

    const salesBySku = {};
    completedTxns.forEach((txn) => {
      txn.items.forEach((it) => {
        salesBySku[it.sku] = (salesBySku[it.sku] || 0) + it.qty;
      });
    });

    const topProducts = products
      .map((p) => ({
        ...p,
        soldQty: salesBySku[p.sku] || 0,
        stockStatus: computeProductStatus(p),
      }))
      .sort((a, b) => b.soldQty - a.soldQty)
      .slice(0, 5);

    res.json({
      kpis: {
        todaysRevenue,
        completedPurchases: completedTxns.length,
        activeSessionsCount: activeSessions.length,
        registeredBaskets: baskets.length,
        availableBaskets,
        offlineBaskets,
        lowStockCount: lowStockProducts.length,
        weightAlertsCount: unresolvedWeightAlerts.length,
      },
      baskets,
      activeSessions,
      recentPurchases: completedTxns.slice(0, 5),
      lowStockProducts,
      topProducts,
      forecastPreview: forecasts[0] || null,
      unresolvedWeightAlerts,
      salesSeries: completedTxns.map((t) => ({
        label: new Date(t.timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        current: t.finalAmount,
        txns: 1,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Products
app.get("/api/products", async (req, res, next) => {
  try {
    const products = await Product.find().lean();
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

app.get("/api/products/:id", async (req, res, next) => {
  try {
    const product = await Product.findOne({ id: req.params.id }).lean();
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json(product);
  } catch (err) {
    next(err);
  }
});

app.post("/api/products", async (req, res, next) => {
  try {
    const count = await Product.countDocuments();
    const created = await Product.create({
      ...req.body,
      id: req.body.id || `PRD-${1000 + count + 1}`,
      reservedStock: req.body.reservedStock || 0,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

app.post("/api/products/bulk", async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body?.products) ? req.body.products : [];
    if (rows.length === 0) {
      return res.status(400).json({ error: "No product rows provided." });
    }

    const baseCount = await Product.countDocuments();
    const existing = await Product.find({}, { id: 1, sku: 1 }).lean();
    const idBySku = new Map(existing.map((e) => [e.sku, e.id]));

    const ops = [];
    const skipped = [];
    let newIndex = 0;

    rows.forEach((row, idx) => {
      const sku = String(row.sku || "").trim();
      const barcode = String(row.barcode || "").trim();
      const name = String(row.name || "").trim();
      const price = Number(row.price);
      const expectedWeightGrams = Number(row.expectedWeightGrams);

      if (!name || !sku || !barcode || !(price > 0) || !(expectedWeightGrams > 0)) {
        skipped.push({ row: idx + 1, sku, reason: "Invalid fields" });
        return;
      }

      const existingId = idBySku.get(sku);
      const productId = existingId || `PRD-${1000 + baseCount + (++newIndex)}`;

      ops.push({
        updateOne: {
          filter: { sku },
          update: {
            $set: {
              id: productId,
              name,
              brand: String(row.brand || "Generic").trim(),
              sku,
              barcode,
              category: String(row.category || "Rice & Grains").trim(),
              subcategory: String(row.subcategory || "Daily Essentials").trim(),
              description: String(row.description || "").trim(),
              mrp: Number(row.mrp) > 0 ? Number(row.mrp) : price,
              price,
              expectedWeightGrams,
              weightToleranceGrams: Number(row.weightToleranceGrams) >= 0 ? Number(row.weightToleranceGrams) : 15,
              stock: Number(row.stock) >= 0 ? Number(row.stock) : 0,
              reorderPoint: Number(row.reorderPoint) > 0 ? Number(row.reorderPoint) : 25,
              visible: row.visible !== false,
              status: row.status === "Inactive" ? "Inactive" : "Active",
            },
            $setOnInsert: {
              reservedStock: 0,
              image: "",
            },
          },
          upsert: true,
        },
      });
    });

    let insertedCount = 0;
    let updatedCount = 0;
    if (ops.length > 0) {
      const bulkRes = await Product.bulkWrite(ops);
      insertedCount = bulkRes.upsertedCount || 0;
      updatedCount = bulkRes.modifiedCount || 0;
    }

    res.status(200).json({
      savedCount: ops.length,
      insertedCount,
      updatedCount,
      skippedCount: skipped.length,
    });
  } catch (err) {
    next(err);
  }
});

app.put("/api/products/:id", async (req, res, next) => {
  try {
    const updated = await Product.findOneAndUpdate(
      { id: req.params.id },
      req.body,
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: "Product not found" });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.delete("/api/products/:id", async (req, res, next) => {
  try {
    await Product.deleteOne({ id: req.params.id });
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    next(err);
  }
});

// Categories
app.get("/api/categories", async (req, res, next) => {
  try {
    const [categories, products] = await Promise.all([
      Category.find().sort({ displayOrder: 1 }).lean(),
      Product.find().lean(),
    ]);
    res.json(
      categories.map((c) => ({
        ...c,
        productCount: products.filter((p) => p.category === c.name).length,
      }))
    );
  } catch (err) {
    next(err);
  }
});

app.post("/api/categories", async (req, res, next) => {
  try {
    const count = await Category.countDocuments();
    const created = await Category.create({
      ...req.body,
      id: req.body.id || `CAT-0${count + 1}`,
      displayOrder: req.body.displayOrder || count + 1,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

// Inventory
app.post("/api/inventory/adjust", async (req, res, next) => {
  try {
    const { sku, delta, reason } = req.body;
    const product = await Product.findOne({ sku });
    if (!product) return res.status(404).json({ error: "SKU not found" });
    product.stock = Math.max(0, product.stock + Number(delta));
    await product.save();

    const movement = await StockMovement.create({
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
    });
    res.json({ product, movement });
  } catch (err) {
    next(err);
  }
});

app.get("/api/stock-movements", async (req, res, next) => {
  try {
    const movements = await StockMovement.find().sort({ timestamp: -1 }).lean();
    res.json(movements);
  } catch (err) {
    next(err);
  }
});

// Purchase Orders & One-Click Reorder PO Dispatch
app.get("/api/purchase-orders", async (req, res, next) => {
  try {
    const orders = await PurchaseOrder.find().sort({ createdAt: -1 }).lean();
    res.json(orders);
  } catch (err) {
    next(err);
  }
});

app.post("/api/inventory/reorder", async (req, res, next) => {
  try {
    const { productId, sku, orderQty } = req.body;
    const qty = Number(orderQty);
    if (!(qty > 0)) {
      return res.status(400).json({ error: "orderQty must be greater than 0." });
    }
    const query = productId ? { id: productId } : { sku };
    const product = await Product.findOne(query);
    if (!product) {
      return res.status(404).json({ error: "Product not found." });
    }

    product.stock += qty;
    await product.save();

    const poNumber = `PO-${Date.now().toString().slice(-6)}`;
    const purchaseOrder = await PurchaseOrder.create({
      poNumber,
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      orderQty: qty,
      status: "Dispatched",
    });

    await StockMovement.create({
      id: `MOV-${Math.floor(8822 + Math.random() * 900)}`,
      timestamp: new Date().toISOString(),
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      type: "STOCK_IN",
      qtyChange: qty,
      balanceAfter: product.stock,
      reference: `Purchase Order ${poNumber}`,
      actor: "Store Manager (Reorder PO)",
    });

    res.status(201).json({ purchaseOrder, product });
  } catch (err) {
    next(err);
  }
});

// Smart Baskets
app.get("/api/smart-baskets", async (req, res, next) => {
  try {
    const [baskets, activeSessions] = await Promise.all([
      SmartBasket.find().lean(),
      ShoppingSession.find({
        sessionStatus: { $nin: ["Completed", "Cancelled"] },
      }).lean(),
    ]);
    const sessionByBasket = new Map(activeSessions.map((s) => [s.basketId, s]));
    const synced = baskets.map((b) => {
      const active = sessionByBasket.get(b.deviceId);
      if (active) {
        return {
          ...b,
          availability: "Occupied",
          currentSessionId: active.sessionId,
        };
      }
      return {
        ...b,
        availability: "Available",
        currentSessionId: null,
      };
    });
    res.json(synced);
  } catch (err) {
    next(err);
  }
});

app.get("/api/smart-baskets/:deviceId", async (req, res, next) => {
  try {
    const basket = await SmartBasket.findOne({ deviceId: req.params.deviceId }).lean();
    if (!basket) return res.status(404).json({ error: "Basket not found" });
    res.json(basket);
  } catch (err) {
    next(err);
  }
});

app.post("/api/smart-baskets", async (req, res, next) => {
  try {
    const deviceId = String(req.body.deviceId || "").trim().toUpperCase();
    const created = await SmartBasket.create({
      deviceId,
      qrCodePayload: req.body.qrCodePayload || `RETAILMINER:BSK:${deviceId}`,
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
          message: "Device registered in MongoDB",
        },
      ],
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

app.post("/api/smart-baskets/:deviceId/release", async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    await ShoppingSession.updateMany(
      { basketId: deviceId, sessionStatus: { $nin: ["Completed", "Cancelled"] } },
      { $set: { sessionStatus: "Cancelled" } }
    );
    const updated = await SmartBasket.findOneAndUpdate(
      { deviceId },
      {
        $set: {
          availability: "Available",
          currentSessionId: null,
          weightSensorGrams: 0,
          lastCommunication: new Date().toISOString(),
        },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: "Basket not found" });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.post("/api/sessions/start", async (req, res, next) => {
  try {
    const { customerId, basketId } = req.body;
    if (!customerId || !basketId) {
      return res.status(400).json({ error: "customerId and basketId are required." });
    }
    const basket = await SmartBasket.findOne({ deviceId: basketId });
    if (!basket) return res.status(404).json({ error: "Basket not found" });

    const sessionId = `SES-${Math.floor(7750 + Math.random() * 2000)}`;
    const session = await ShoppingSession.create({
      sessionId,
      customerId,
      basketId,
      startTime: new Date().toISOString(),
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
    basket.lastCommunication = new Date().toISOString();
    await basket.save();

    res.status(201).json({ session, basket });
  } catch (err) {
    next(err);
  }
});

// Shopping Sessions & Weight Verification
app.get("/api/sessions", async (req, res, next) => {
  try {
    const [sessions, customers] = await Promise.all([
      ShoppingSession.find().lean(),
      Customer.find().lean(),
    ]);
    res.json(
      sessions.map((s) => {
        const cust = customers.find((c) => c.id === s.customerId);
        const currentBillAmount = s.items.reduce((sum, it) => sum + it.price * it.qty, 0);
        return { ...s, customerName: cust?.name || s.customerId, currentBillAmount };
      })
    );
  } catch (err) {
    next(err);
  }
});

app.get("/api/sessions/:sessionId", async (req, res, next) => {
  try {
    const s = await ShoppingSession.findOne({ sessionId: req.params.sessionId }).lean();
    if (!s) return res.status(404).json({ error: "Session not found" });
    const [cust, weightLogs] = await Promise.all([
      Customer.findOne({ id: s.customerId }).lean(),
      WeightVerificationLog.find({ sessionId: s.sessionId }).lean(),
    ]);
    const currentBillAmount = s.items.reduce((sum, it) => sum + it.price * it.qty, 0);
    res.json({
      ...s,
      customerName: cust?.name || s.customerId,
      currentBillAmount,
      weightLogs,
    });
  } catch (err) {
    next(err);
  }
});

app.get("/api/weight-logs", async (req, res, next) => {
  try {
    res.json(await WeightVerificationLog.find().lean());
  } catch (err) {
    next(err);
  }
});

app.post("/api/weight-logs/:id/resolve", async (req, res, next) => {
  try {
    const log = await WeightVerificationLog.findOne({ id: req.params.id });
    if (!log) return res.status(404).json({ error: "Weight log not found" });
    log.resolved = true;
    log.result = "Manager Override";
    log.resolutionNote = req.body.note || "Verified physical items";
    log.resolvedBy = "Store Manager";
    await log.save();

    await ShoppingSession.updateOne(
      { sessionId: log.sessionId },
      {
        $set: {
          verificationStatus: "Verified",
          sessionStatus: "Ready for checkout",
        },
      }
    );
    res.json(log);
  } catch (err) {
    next(err);
  }
});

app.post("/api/sessions/:sessionId/checkout", async (req, res, next) => {
  try {
    const session = await ShoppingSession.findOne({ sessionId: req.params.sessionId });
    if (!session) return res.status(404).json({ error: "Session not found" });
    if (session.verificationStatus !== "Verified") {
      return res.status(400).json({ error: "Checkout blocked: unresolved weight mismatch." });
    }

    const subtotal = session.items.reduce((sum, it) => sum + it.price * it.qty, 0);
    const tax = Math.round(subtotal * 0.05);
    const finalAmount = subtotal + tax;
    const txnId = `TXN-${Math.floor(90419 + Math.random() * 500)}`;

    const txn = await Transaction.create({
      id: txnId,
      sessionId: session.sessionId,
      customerId: session.customerId,
      basketId: session.basketId,
      items: session.items,
      subtotal,
      discount: 0,
      tax,
      finalAmount,
      paymentMethod: req.body.paymentMethod || "UPI",
      gatewayRef: `${req.body.paymentMethod || "UPI"}-${Date.now().toString().slice(-6)}`,
      paymentStatus: "Completed",
      timestamp: new Date().toISOString(),
    });

    for (const it of session.items) {
      const prod = await Product.findOne({ sku: it.sku });
      if (prod) {
        prod.stock = Math.max(0, prod.stock - it.qty);
        prod.reservedStock = Math.max(0, (prod.reservedStock || 0) - it.qty);
        await prod.save();
        await StockMovement.create({
          id: `MOV-${Math.floor(8822 + Math.random() * 900)}`,
          timestamp: txn.timestamp,
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          type: "CHECKOUT_DEDUCTION",
          qtyChange: -it.qty,
          balanceAfter: prod.stock,
          reference: `${txnId} (${session.sessionId})`,
          actor: "Self-Checkout API",
        });
      }
    }

    session.paymentStatus = "Paid";
    session.sessionStatus = "Completed";
    await session.save();

    await SmartBasket.updateOne(
      { deviceId: session.basketId },
      { $set: { availability: "Available", currentSessionId: null, weightSensorGrams: 0 } }
    );

    res.status(201).json(txn);
  } catch (err) {
    next(err);
  }
});

// Transactions
app.get("/api/transactions", async (req, res, next) => {
  try {
    const [txns, customers] = await Promise.all([
      Transaction.find().sort({ timestamp: -1 }).lean(),
      Customer.find().lean(),
    ]);
    res.json(
      txns.map((t) => ({
        ...t,
        customerName: customers.find((c) => c.id === t.customerId)?.name || t.customerId,
      }))
    );
  } catch (err) {
    next(err);
  }
});

app.get("/api/transactions/:id", async (req, res, next) => {
  try {
    const t = await Transaction.findOne({ id: req.params.id }).lean();
    if (!t) return res.status(404).json({ error: "Transaction not found" });
    const cust = await Customer.findOne({ id: t.customerId }).lean();
    res.json({ ...t, customerName: cust?.name || t.customerId });
  } catch (err) {
    next(err);
  }
});

// Customers
app.get("/api/customers", async (req, res, next) => {
  try {
    const [customers, txns] = await Promise.all([
      Customer.find().lean(),
      Transaction.find({ paymentStatus: "Completed" }).lean(),
    ]);
    res.json(
      customers.map((c) => {
        const custTxns = txns.filter((t) => t.customerId === c.id);
        const totalSpend = custTxns.reduce((s, t) => s + t.finalAmount, 0);
        const totalPurchases = custTxns.length;
        return {
          ...c,
          totalPurchases,
          totalSpend,
          avgBasketValue: totalPurchases > 0 ? Math.round(totalSpend / totalPurchases) : 0,
          lastPurchaseDate: custTxns[0]?.timestamp || null,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

app.get("/api/customers/:id", async (req, res, next) => {
  try {
    const cust = await Customer.findOne({ id: req.params.id }).lean();
    if (!cust) return res.status(404).json({ error: "Customer not found" });
    const history = await Transaction.find({ customerId: cust.id }).lean();
    const completed = history.filter((t) => t.paymentStatus === "Completed");
    const totalSpend = completed.reduce((s, t) => s + t.finalAmount, 0);
    res.json({
      ...cust,
      totalPurchases: completed.length,
      totalSpend,
      avgBasketValue: completed.length > 0 ? Math.round(totalSpend / completed.length) : 0,
      lastPurchaseDate: completed[0]?.timestamp || null,
      purchaseHistory: history,
    });
  } catch (err) {
    next(err);
  }
});

// Offers, Recommendations, Alerts
app.get("/api/offers", async (req, res, next) => {
  try {
    res.json(await Offer.find().lean());
  } catch (err) {
    next(err);
  }
});

app.get("/api/offers/:id", async (req, res, next) => {
  try {
    const offer = await Offer.findOne({ id: req.params.id }).lean();
    if (!offer) return res.status(404).json({ error: "Offer not found" });
    res.json(offer);
  } catch (err) {
    next(err);
  }
});

app.post("/api/offers", async (req, res, next) => {
  try {
    const count = await Offer.countDocuments();
    const created = await Offer.create({
      ...req.body,
      id: req.body.id || `OFR-${300 + count + 1}`,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

app.put("/api/offers/:id", async (req, res, next) => {
  try {
    const updated = await Offer.findOneAndUpdate({ id: req.params.id }, req.body, {
      new: true,
    }).lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.get("/api/recommendations", async (req, res, next) => {
  try {
    res.json(await RecommendationRule.find().lean());
  } catch (err) {
    next(err);
  }
});

app.post("/api/recommendations/:id/toggle", async (req, res, next) => {
  try {
    const rule = await RecommendationRule.findOne({ id: req.params.id });
    if (!rule) return res.status(404).json({ error: "Rule not found" });
    rule.status = rule.status === "Active" ? "Paused" : "Active";
    await rule.save();
    res.json(rule);
  } catch (err) {
    next(err);
  }
});

app.get("/api/alerts", async (req, res, next) => {
  try {
    res.json(await Alert.find().lean());
  } catch (err) {
    next(err);
  }
});

app.post("/api/alerts/:id/resolve", async (req, res, next) => {
  try {
    const updated = await Alert.findOneAndUpdate(
      { id: req.params.id },
      { resolved: true },
      { new: true }
    ).lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// Demand Forecasting (stored in MongoDB)
app.get("/api/forecasting", async (req, res, next) => {
  try {
    const all = await DemandForecast.find().lean();
    res.json(all);
  } catch (err) {
    next(err);
  }
});

app.get("/api/forecasting/:sku", async (req, res, next) => {
  try {
    const doc = await DemandForecast.findOne({ sku: req.params.sku }).lean();
    if (doc) return res.json(doc);
    const first = await DemandForecast.findOne().lean();
    res.json(first || null);
  } catch (err) {
    next(err);
  }
});

// Trend Analytics (derived from MongoDB completed transactions & products)
app.get("/api/analytics/trends", async (req, res, next) => {
  try {
    const [txns, products, sessions] = await Promise.all([
      Transaction.find({ paymentStatus: "Completed" }).lean(),
      Product.find().lean(),
      ShoppingSession.find().lean(),
    ]);
    const hourlyMap = {};
    txns.forEach((t) => {
      const hr = new Date(t.timestamp).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).slice(0, 2) + ":00";
      if (!hourlyMap[hr]) hourlyMap[hr] = { hour: hr, revenue: 0, smartBaskets: 0 };
      hourlyMap[hr].revenue += t.finalAmount;
      hourlyMap[hr].smartBaskets += 1;
    });
    const hourlyTrends = Object.values(hourlyMap).sort((a, b) => a.hour.localeCompare(b.hour));

    const soldBySku = {};
    txns.forEach((t) =>
      t.items.forEach((it) => {
        soldBySku[it.sku] = (soldBySku[it.sku] || 0) + it.qty;
      })
    );
    const productVelocity = products
      .map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        soldQty: soldBySku[p.sku] || 0,
        stock: p.stock,
      }))
      .sort((a, b) => b.soldQty - a.soldQty);

    res.json({
      hourlyTrends,
      fastMoving: productVelocity.slice(0, 5),
      slowMoving: [...productVelocity].reverse().slice(0, 5),
      activeSessionsCount: sessions.length,
    });
  } catch (err) {
    next(err);
  }
});

// Store Settings (stored in MongoDB)
app.get("/api/settings", async (req, res, next) => {
  try {
    let settings = await StoreSettings.findOne({ id: "STORE-DEFAULT" }).lean();
    if (!settings) {
      settings = await StoreSettings.create({
        id: "STORE-DEFAULT",
        storeName: "RetailMiner Flagship — Indiranagar, Bengaluru",
        gstin: "29AABCR1234F1Z5",
        defaultWeightToleranceGrams: 15,
        mqttBrokerUrl: "wss://mqtt.retailminer.internal:8883",
        mlServiceUrl: "http://localhost:8000/api/ml",
        nodeApiUrl: "http://localhost:5000/api",
      });
    }
    res.json(settings);
  } catch (err) {
    next(err);
  }
});

app.put("/api/settings", async (req, res, next) => {
  try {
    const updated = await StoreSettings.findOneAndUpdate(
      { id: "STORE-DEFAULT" },
      { $set: req.body },
      { new: true, upsert: true }
    ).lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || "Internal server error" });
});

if (!process.env.VERCEL) {
  ensureDbConnected()
    .then(() => {
      console.log(`Connected to MongoDB database: ${mongoose.connection.name}`);
      app.listen(PORT, () => {
        console.log(`RetailMiner API listening on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start RetailMiner backend:", err.message);
      process.exit(1);
    });
}

export default app;
