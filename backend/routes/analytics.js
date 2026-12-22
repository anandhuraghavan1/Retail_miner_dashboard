// Analytics computed from the business's real records (imported history and live sales).
// Long computations (forecasting) run in small resumable batches driven by the client,
// so each request stays well inside serverless time limits.
import express from "express";
import { HttpError, branchScoped, requireAuth, requireOrg, requirePermission, scoped } from "../middleware/auth.js";
import { audit } from "../services/audit.js";
import { mineAssociations } from "../services/analytics/associations.js";
import { customerAnalytics } from "../services/analytics/customers.js";
import { runForecastBatch } from "../services/analytics/forecast.js";
import { createDraftOrders, inventoryPlan } from "../services/analytics/planning.js";
import { dataReadiness } from "../services/analytics/readiness.js";
import { salesAnalytics, trendAnalytics } from "../services/analytics/salesAnalytics.js";
import { COHORT_MONTHS, HEATMAP_PERIODS, customerCohorts, salesHeatmap } from "../services/analytics/patterns.js";
import { ORIGINS, originFilter } from "../services/sales.js";
import { num, oneOf, str } from "../utils/validate.js";

const router = express.Router();
const tenant = [requireAuth, requireOrg];
const view = requirePermission("analytics.view");
const DAY = 86400000;

function tz(req) {
  return req.org.timezone || "Asia/Kolkata";
}

function parseDay(value) {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function salesFilter(req) {
  return { ...branchScoped(req), ...originFilter(oneOf(req.query.origin, ORIGINS)) };
}

router.get("/analytics/sales-heatmap", tenant, view, async (req, res, next) => {
  try {
    const days = Number(req.query.days || 90);
    if (!HEATMAP_PERIODS.includes(days)) throw new HttpError(400, `Period must be one of ${HEATMAP_PERIODS.join(", ")} days.`, "VALIDATION");
    res.json(await salesHeatmap({ filter: salesFilter(req), timeZone: tz(req), days }));
  } catch (err) {
    next(err);
  }
});

router.get("/analytics/cohorts", tenant, view, async (req, res, next) => {
  try {
    const months = Number(req.query.months || 12);
    if (!COHORT_MONTHS.includes(months)) throw new HttpError(400, `Months must be one of ${COHORT_MONTHS.join(", ")}.`, "VALIDATION");
    res.json(await customerCohorts({ filter: branchScoped(req), timeZone: tz(req), months }));
  } catch (err) {
    next(err);
  }
});

router.get("/migration/readiness", tenant, async (req, res, next) => {
  try {
    res.json(await dataReadiness({ orgId: req.org.id, filter: scoped(req), modules: req.org.modules || {} }));
  } catch (err) {
    next(err);
  }
});

router.get("/analytics/sales", tenant, view, async (req, res, next) => {
  try {
    const from = parseDay(req.query.from);
    const to = parseDay(req.query.to);
    res.json(
      await salesAnalytics({ filter: salesFilter(req), orgId: req.org.id, timeZone: tz(req), from, to: to ? new Date(to.getTime() + DAY) : null })
    );
  } catch (err) {
    next(err);
  }
});

router.get("/analytics/trend-insights", tenant, view, async (req, res, next) => {
  try {
    res.json(await trendAnalytics({ filter: salesFilter(req), orgId: req.org.id, timeZone: tz(req) }));
  } catch (err) {
    next(err);
  }
});

router.get("/analytics/customers", tenant, view, async (req, res, next) => {
  try {
    res.json(await customerAnalytics({ filter: scoped(req), orgId: req.org.id }));
  } catch (err) {
    next(err);
  }
});

// Saves segments and projected value onto customer records (used by the customer pages).
router.post("/analytics/customers/refresh", tenant, view, async (req, res, next) => {
  try {
    const result = await customerAnalytics({ filter: scoped(req), orgId: req.org.id, persist: true });
    res.json({ status: result.status, customers: result.customers, reason: result.reason || null });
  } catch (err) {
    next(err);
  }
});

// One batch of SKU forecasts. Call with the returned nextCursor until done.
router.post("/forecasting/run", tenant, view, async (req, res, next) => {
  try {
    const cursor = str(req.body.cursor, { max: 120 }) || null;
    const batchSize = num(req.body.batchSize, { min: 1, max: 200, integer: true, field: "Batch size" }) || 60;
    const result = await runForecastBatch({ filter: scoped(req), orgId: req.org.id, timeZone: tz(req), cursor, batchSize });
    if (!cursor) await audit(req, "forecast.started", { entityType: "forecast" });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/recommendations/mine", tenant, view, async (req, res, next) => {
  try {
    const result = await mineAssociations({ filter: scoped(req), orgId: req.org.id });
    await audit(req, "recommendations.mined", { entityType: "recommendation_rule", details: { status: result.status, rules: result.rules } });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/inventory/planning", tenant, view, async (req, res, next) => {
  try {
    res.json(await inventoryPlan({ orgId: req.org.id, timeZone: tz(req) }));
  } catch (err) {
    next(err);
  }
});

// Turns selected recommendations into DRAFT purchase orders. Nothing is ordered or received.
router.post("/purchase-orders/drafts", tenant, requirePermission("inventory.manage"), async (req, res, next) => {
  try {
    const lines = Array.isArray(req.body.lines) ? req.body.lines.slice(0, 500) : [];
    const clean = lines
      .map((l) => ({ sku: str(l?.sku, { max: 64 }), qty: Number(l?.qty) }))
      .filter((l) => l.sku && Number.isFinite(l.qty) && l.qty > 0 && l.qty < 1e7);
    if (!clean.length) throw new HttpError(400, "Choose at least one product with a quantity.", "VALIDATION");
    const orders = await createDraftOrders({ orgId: req.org.id, branchId: req.branchId, lines: clean });
    await audit(req, "purchase_order.drafted", { entityType: "purchase_order", details: { orders: orders.map((o) => o.poNumber), lines: clean.length } });
    res.status(201).json(orders);
  } catch (err) {
    next(err);
  }
});

export default router;
