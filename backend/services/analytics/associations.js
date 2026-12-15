// Frequently-bought-together rules mined from real multi-item invoices (Apriori, up to 3 items).
import { Product, RecommendationRule, Transaction } from "../../models/schemas.js";
import { genId } from "../ids.js";
import { DATE_EXPR, round2, saleMatch } from "../sales.js";

export const MAX_INVOICES = 50000;
export const MIN_INVOICES = 30;

/**
 * Apriori over baskets (arrays of distinct SKUs). Pure; exported for tests.
 * Returns rules A -> b and {A1,A2} -> b with support, confidence and lift.
 */
export function apriori(baskets, { minSupportCount = 3, minConfidence = 0.15, minLift = 1.1, maxRules = 300 } = {}) {
  const n = baskets.length;
  if (!n) return [];
  const count1 = new Map();
  for (const b of baskets) for (const s of b) count1.set(s, (count1.get(s) || 0) + 1);
  const frequent1 = new Set([...count1].filter(([, c]) => c >= minSupportCount).map(([s]) => s));

  const pairKey = (a, b) => (a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`);
  const count2 = new Map();
  for (const b of baskets) {
    const items = b.filter((s) => frequent1.has(s)).sort();
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const k = `${items[i]}\u0001${items[j]}`;
        count2.set(k, (count2.get(k) || 0) + 1);
      }
    }
  }
  const frequent2 = new Map([...count2].filter(([, c]) => c >= minSupportCount));

  // Triples only from baskets whose every pair is frequent (Apriori pruning).
  const count3 = new Map();
  if (frequent2.size) {
    for (const b of baskets) {
      const items = b.filter((s) => frequent1.has(s)).sort();
      if (items.length < 3 || items.length > 40) continue;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          if (!frequent2.has(`${items[i]}\u0001${items[j]}`)) continue;
          for (let k = j + 1; k < items.length; k++) {
            if (!frequent2.has(`${items[i]}\u0001${items[k]}`) || !frequent2.has(`${items[j]}\u0001${items[k]}`)) continue;
            const key = `${items[i]}\u0001${items[j]}\u0001${items[k]}`;
            count3.set(key, (count3.get(key) || 0) + 1);
          }
        }
      }
    }
  }

  const rules = [];
  const push = (antecedent, consequent, both, anteCount) => {
    const confidence = both / anteCount;
    const lift = confidence / (count1.get(consequent) / n);
    if (confidence >= minConfidence && lift >= minLift) {
      rules.push({ antecedent, consequent, count: both, support: both / n, confidence, lift });
    }
  };
  for (const [k, c] of frequent2) {
    const [a, b] = k.split("\u0001");
    push([a], b, c, count1.get(a));
    push([b], a, c, count1.get(b));
  }
  for (const [k, c] of count3) {
    if (c < minSupportCount) continue;
    const items = k.split("\u0001");
    for (let i = 0; i < 3; i++) {
      const consequent = items[i];
      const ante = items.filter((_, j) => j !== i);
      push(ante, consequent, c, frequent2.get(pairKey(ante[0], ante[1])));
    }
  }
  rules.sort((a, b) => b.lift * b.confidence - a.lift * a.confidence || b.count - a.count);
  return rules.slice(0, maxRules);
}

/** Mines the latest invoices and replaces previously mined rules (manager-edited statuses are kept). */
export async function mineAssociations({ filter, orgId }) {
  const invoices = await Transaction.aggregate([
    // Single-item invoices count too: they set how common each product is (needed for lift).
    { $match: saleMatch(filter, { "items.0": { $exists: true } }) },
    { $addFields: { _date: DATE_EXPR } },
    { $sort: { _date: -1 } },
    { $limit: MAX_INVOICES },
    { $project: { _id: 0, skus: { $setUnion: [{ $filter: { input: "$items.sku", cond: { $ne: ["$$this", null] } } }, []] } } },
  ]).allowDiskUse(true);
  const baskets = invoices.map((i) => i.skus).filter((s) => s.length >= 1);
  const multiItem = baskets.filter((s) => s.length >= 2).length;
  const totalInvoices = await Transaction.countDocuments(saleMatch(filter));
  if (multiItem < MIN_INVOICES) {
    return {
      status: "insufficient",
      reason: `Needs at least ${MIN_INVOICES} invoices with two or more products (found ${multiItem}). Item-wise invoice data is required.`,
      multiItemInvoices: multiItem,
      totalInvoices,
      rules: 0,
    };
  }
  // Support threshold scales with data size: at least 3 invoices, or 0.2% of baskets.
  const minSupportCount = Math.max(3, Math.ceil(multiItem * 0.002));
  const rules = apriori(baskets, { minSupportCount });
  const skus = [...new Set(rules.flatMap((r) => [...r.antecedent, r.consequent]))];
  const products = new Map((await Product.find({ organizationId: orgId, sku: { $in: skus } }).select("id sku name").lean()).map((p) => [p.sku, p]));
  const previous = await RecommendationRule.find({ organizationId: orgId, origin: "mined" }).select("antecedentSkus consequentSku status").lean();
  const statusOf = new Map(previous.map((r) => [`${(r.antecedentSkus || []).join("+")}>${r.consequentSku}`, r.status]));
  const now = new Date();
  const docs = rules.map((r) => {
    const names = r.antecedent.map((s) => products.get(s)?.name || s);
    const key = `${r.antecedent.join("+")}>${r.consequent}`;
    return {
      organizationId: orgId,
      id: genId("RULE"),
      triggerType: r.antecedent.length > 1 ? "Bundle" : "Cross-sell",
      antecedentProductId: r.antecedent.length === 1 ? products.get(r.antecedent[0])?.id || null : null,
      antecedent: names.join(" + "),
      antecedentSkus: r.antecedent,
      consequentProductId: products.get(r.consequent)?.id || null,
      consequent: products.get(r.consequent)?.name || r.consequent,
      consequentSku: r.consequent,
      reason: `Bought together in ${r.count} invoices; ${Math.round(r.confidence * 100)}% of baskets with ${names.join(" + ")} also had it.`,
      support: round2(r.support * 100),
      confidence: round2(r.confidence * 100),
      lift: round2(r.lift),
      invoiceCount: r.count,
      status: statusOf.get(key) || "Active",
      origin: "mined",
      generatedAt: now,
    };
  });
  await RecommendationRule.deleteMany({ organizationId: orgId, origin: { $in: ["mined", "seeded", null] } });
  if (docs.length) await RecommendationRule.insertMany(docs, { ordered: false });
  return { status: "ready", rules: docs.length, multiItemInvoices: multiItem, invoicesAnalysed: baskets.length, totalInvoices, minSupportCount, generatedAt: now };
}
