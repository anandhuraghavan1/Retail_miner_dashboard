import { Category, Customer, Product, PurchaseOrder, StockMovement, Supplier, Transaction } from "../../models/schemas.js";
import { ImportJob } from "../../models/imports.js";

/**
 * Removes what an import added, where that can be done without touching anything else:
 * historical invoices, purchases and movements never changed stock, so deleting them is exact.
 * Products, customers, suppliers and categories are removed only if this import created them and
 * nothing else refers to them now. Updates to records that already existed are not reverted.
 * An opening stock snapshot is not rolled back: stock has moved since, and guessing would be wrong.
 */
export const ROLLBACK_SUPPORTED = new Set(["sales", "purchases", "stock_movements", "products", "customers", "suppliers", "categories"]);

export function rollbackBlockReason(job) {
  if (job.rolledBackAt) return "This import was already rolled back.";
  if (!ROLLBACK_SUPPORTED.has(job.importType)) {
    return "An opening stock snapshot cannot be rolled back automatically, because stock has changed since. Import a corrected snapshot or adjust stock instead.";
  }
  if (!["completed", "completed_with_errors", "cancelled"].includes(job.status)) {
    return "Only finished or cancelled imports can be rolled back.";
  }
  return null;
}

async function removeUnusedProducts(orgId, jobId) {
  const created = await Product.find({ organizationId: orgId, importJobId: jobId }).select("id sku stock reservedStock").lean();
  if (!created.length) return { removed: 0, kept: 0 };
  const skus = created.map((p) => p.sku);
  const [soldSkus, purchasedSkus, movedSkus] = await Promise.all([
    Transaction.distinct("items.sku", { organizationId: orgId, "items.sku": { $in: skus } }),
    PurchaseOrder.distinct("lines.sku", { organizationId: orgId, "lines.sku": { $in: skus } }),
    StockMovement.distinct("sku", { organizationId: orgId, sku: { $in: skus } }),
  ]);
  const used = new Set([...soldSkus, ...purchasedSkus, ...movedSkus]);
  const removable = created.filter((p) => !used.has(p.sku) && !p.stock && !p.reservedStock).map((p) => p.id);
  if (removable.length) await Product.deleteMany({ organizationId: orgId, id: { $in: removable } });
  return { removed: removable.length, kept: created.length - removable.length };
}

async function removeUnusedCustomers(orgId, jobId) {
  const created = await Customer.find({ organizationId: orgId, importJobId: jobId }).select("id").lean();
  if (!created.length) return { removed: 0, kept: 0 };
  const ids = created.map((c) => c.id);
  const used = new Set(await Transaction.distinct("customerId", { organizationId: orgId, customerId: { $in: ids } }));
  const removable = ids.filter((id) => !used.has(id));
  if (removable.length) await Customer.deleteMany({ organizationId: orgId, id: { $in: removable } });
  return { removed: removable.length, kept: ids.length - removable.length };
}

async function removeUnusedSuppliers(orgId, jobId) {
  const created = await Supplier.find({ organizationId: orgId, importJobId: jobId }).select("id").lean();
  if (!created.length) return { removed: 0, kept: 0 };
  const ids = created.map((s) => s.id);
  const [poUsed, productUsed] = await Promise.all([
    PurchaseOrder.distinct("supplierId", { organizationId: orgId, supplierId: { $in: ids } }),
    Product.distinct("supplierId", { organizationId: orgId, supplierId: { $in: ids } }),
  ]);
  const used = new Set([...poUsed, ...productUsed]);
  const removable = ids.filter((id) => !used.has(id));
  if (removable.length) await Supplier.deleteMany({ organizationId: orgId, id: { $in: removable } });
  return { removed: removable.length, kept: ids.length - removable.length };
}

export async function rollbackImport(job) {
  const orgId = job.organizationId;
  const summary = {};
  switch (job.importType) {
    case "sales": {
      // Imported sales never changed stock (inventoryImpact "none"), so deleting them is exact.
      const res = await Transaction.deleteMany({ organizationId: orgId, importJobId: job.id, inventoryImpact: "none" });
      summary.transactionsRemoved = res.deletedCount;
      summary.products = await removeUnusedProducts(orgId, job.id);
      summary.customers = await removeUnusedCustomers(orgId, job.id);
      break;
    }
    case "purchases": {
      const res = await PurchaseOrder.deleteMany({ organizationId: orgId, importJobId: job.id, isHistorical: true });
      summary.purchasesRemoved = res.deletedCount;
      summary.products = await removeUnusedProducts(orgId, job.id);
      summary.suppliers = await removeUnusedSuppliers(orgId, job.id);
      break;
    }
    case "stock_movements": {
      const res = await StockMovement.deleteMany({ organizationId: orgId, importJobId: job.id, affectsStock: { $ne: true } });
      summary.movementsRemoved = res.deletedCount;
      break;
    }
    case "products":
      summary.products = await removeUnusedProducts(orgId, job.id);
      summary.note = "Existing products updated by this import keep their new values.";
      break;
    case "customers":
      summary.customers = await removeUnusedCustomers(orgId, job.id);
      break;
    case "suppliers":
      summary.suppliers = await removeUnusedSuppliers(orgId, job.id);
      break;
    case "categories": {
      const res = await Category.deleteMany({
        organizationId: orgId,
        importJobId: job.id,
        name: { $nin: await Product.distinct("category", { organizationId: orgId }) },
      });
      summary.categoriesRemoved = res.deletedCount;
      break;
    }
    default:
      break;
  }
  summary.at = new Date();
  await ImportJob.updateOne({ id: job.id }, { $set: { rolledBackAt: summary.at, rollbackSummary: summary } });
  return summary;
}
