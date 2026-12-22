import "./utils/env.js";
import cors from "cors";
import express from "express";
import mongoose from "mongoose";
import { TENANT_MODELS } from "./models/schemas.js";
import * as importModels from "./models/imports.js";
import { Branch, Organization, OrganizationMember } from "./models/tenancy.js";
import { HttpError } from "./middleware/auth.js";
import { rateLimit } from "./middleware/rateLimit.js";
import authRoutes from "./routes/auth.js";
import analyticsRoutes from "./routes/analytics.js";
import importRoutes from "./routes/imports.js";
import mlRoutes from "./routes/ml.js";
import organizationRoutes from "./routes/organizations.js";
import purchasingRoutes from "./routes/purchasing.js";
import storeRoutes from "./routes/store.js";
import { runTenancyMigration } from "./services/migration.js";
import { seedDemoOrganizationIfEnabled } from "./seed/initialData.js";

const app = express();
const PORT = process.env.PORT || 5000;
const IS_PRODUCTION = Boolean(process.env.VERCEL) || process.env.NODE_ENV === "production";

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(cors({ origin: true, exposedHeaders: ["X-Total-Count"] }));
// Import chunks are sent as JSON; Vercel caps request bodies at 4.5 MB.
app.use(express.json({ limit: "4mb" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

let dbConnectPromise = null;
export async function ensureDbConnected() {
  if (mongoose.connection.readyState === 1 && dbConnectPromise) return dbConnectPromise;
  if (!dbConnectPromise) {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing in environment variables");
    }
    if (!/^mongodb(\+srv)?:\/\//.test(process.env.MONGODB_URI)) {
      throw new Error(
        `MONGODB_URI is set but invalid (length ${process.env.MONGODB_URI.length}); it must start with mongodb:// or mongodb+srv://`
      );
    }
    dbConnectPromise = (async () => {
      if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
      const migration = await runTenancyMigration();
      if (migration.migrated) console.log("Tenancy migration:", migration.log.join("; "));
      // Build the per-organization indexes (after the migration dropped the 1.x global ones).
      const models = [
        ...Object.values(TENANT_MODELS),
        ...Object.values(importModels),
        Organization,
        Branch,
        OrganizationMember,
      ].filter((m) => m?.createIndexes);
      await Promise.all(models.map((m) => m.createIndexes().catch((e) => console.error(m.modelName, e.message))));
      await seedDemoOrganizationIfEnabled();
    })().catch((err) => {
      dbConnectPromise = null;
      throw err;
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

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    dbState: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
  });
});

app.use("/api", rateLimit({ windowMs: 60_000, max: 600, keyPrefix: "api" }));
app.use("/api/auth", authRoutes);
app.use("/api/organizations", organizationRoutes);
app.use("/api", importRoutes);
app.use("/api", mlRoutes);
app.use("/api", purchasingRoutes);
app.use("/api", analyticsRoutes);
app.use("/api", storeRoutes);

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request is too large.", code: "PAYLOAD_TOO_LARGE" });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body is not valid JSON.", code: "VALIDATION" });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ error: "A record with the same identifier already exists.", code: "DUPLICATE" });
  }
  if (err?.name === "ValidationError" || err?.name === "CastError") {
    return res.status(400).json({ error: err.message, code: "VALIDATION" });
  }
  console.error(err);
  res.status(500).json({ error: IS_PRODUCTION ? "Internal server error" : err.message || "Internal server error" });
});

if (!process.env.VERCEL && process.env.NODE_ENV !== "test") {
  ensureDbConnected()
    .then(() => {
      console.log(`Connected to MongoDB database: ${mongoose.connection.name}`);
      app.listen(PORT, () => {
        console.log(`RetailMiner API listening on http://localhost:${PORT}`);
      });
      // Hosts without a platform scheduler (Docker, a VM): run the daily ML maintenance in-process.
      if (Number(process.env.ML_SCHEDULER_HOURS) > 0) {
        import("./services/ml/schedule.js").then(({ startInProcessScheduler }) => startInProcessScheduler(process.env.ML_SCHEDULER_HOURS));
      }
    })
    .catch((err) => {
      console.error("Failed to start RetailMiner backend:", err.message);
      process.exit(1);
    });
}

export default app;
