// Customer intelligence from real invoices linked to customers: RFM scores, segments,
// k-means clusters, repeat purchase and historical / projected lifetime value.
import { Customer, Transaction } from "../../models/schemas.js";
import { AMOUNT_EXPR, DATE_EXPR, round2, saleMatch } from "../sales.js";

const DAY = 86400000;
export const MIN_CUSTOMERS = 10;

/** Score 1..5 by quintile; `higherIsBetter` false for recency (days since last purchase). */
function quintileScores(values, higherIsBetter = true) {
  const sorted = [...values].sort((a, b) => a - b);
  const cut = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const edges = [cut(0.2), cut(0.4), cut(0.6), cut(0.8)];
  return values.map((v) => {
    let s = 1 + edges.filter((e) => v > e).length;
    if (!higherIsBetter) s = 6 - s;
    return s;
  });
}

export function segmentFor(r, f, m) {
  if (r >= 4 && f >= 4 && m >= 4) return "Champions";
  if (r >= 3 && f >= 4) return "Loyal";
  if (r >= 4 && f <= 2) return "New / Promising";
  if (r >= 3 && f >= 2) return "Potential Loyalist";
  if (r <= 2 && f >= 4) return "At Risk";
  if (r <= 2 && f >= 2) return "Needs Attention";
  if (r <= 1) return "Lost";
  return "Hibernating";
}

/** Deterministic k-means (k-means++ style seeding from a fixed order) on standardised features. */
export function kmeans(points, k, iterations = 30) {
  if (points.length < k) return { labels: points.map(() => 0), centroids: points.slice(0, 1) };
  const centroids = [points[0]];
  while (centroids.length < k) {
    let best = null;
    for (const p of points) {
      const d = Math.min(...centroids.map((c) => c.reduce((s, v, i) => s + (v - p[i]) ** 2, 0)));
      if (!best || d > best.d) best = { p, d };
    }
    centroids.push(best.p);
  }
  let labels = points.map(() => 0);
  for (let it = 0; it < iterations; it++) {
    labels = points.map((p) => {
      let bi = 0;
      let bd = Infinity;
      centroids.forEach((c, i) => {
        const d = c.reduce((s, v, j) => s + (v - p[j]) ** 2, 0);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      return bi;
    });
    for (let i = 0; i < k; i++) {
      const members = points.filter((_, j) => labels[j] === i);
      if (members.length) centroids[i] = members[0].map((_, d) => members.reduce((s, m) => s + m[d], 0) / members.length);
    }
  }
  return { labels, centroids };
}

export async function customerAnalytics({ filter, orgId, persist = false }) {
  const rows = await Transaction.aggregate([
    { $match: saleMatch(filter, { customerId: { $nin: [null, ""] } }) },
    { $addFields: { _date: DATE_EXPR, _amount: AMOUNT_EXPR } },
    { $match: { _date: { $ne: null } } },
    {
      $group: {
        _id: "$customerId",
        first: { $min: "$_date" },
        last: { $max: "$_date" },
        orders: { $sum: 1 },
        revenue: { $sum: "$_amount" },
      },
    },
  ]).allowDiskUse(true);
  const totalInvoices = await Transaction.countDocuments(saleMatch(filter));
  const linkedInvoices = rows.reduce((s, r) => s + r.orders, 0);
  if (rows.length < MIN_CUSTOMERS) {
    return {
      status: "insufficient",
      reason: `Needs sales linked to at least ${MIN_CUSTOMERS} customers (found ${rows.length}). Include a customer phone or code column in the sales import.`,
      customers: rows.length,
      linkedInvoicePct: totalInvoices ? round2((linkedInvoices / totalInvoices) * 100) : 0,
    };
  }

  // "Now" is the latest sale, so migrated history that ended months ago is not all "lost".
  const asOf = new Date(Math.max(...rows.map((r) => r.last.getTime())));
  const recency = rows.map((r) => Math.round((asOf - r.last) / DAY));
  const rS = quintileScores(recency, false);
  const fS = quintileScores(rows.map((r) => r.orders));
  const mS = quintileScores(rows.map((r) => r.revenue));

  const spanDays = Math.max(1, (asOf - new Date(Math.min(...rows.map((r) => r.first.getTime())))) / DAY);
  const repeat = rows.filter((r) => r.orders > 1);
  // Average days between purchases among repeat customers drives the churn horizon.
  const avgGap = repeat.length ? repeat.reduce((s, r) => s + (r.last - r.first) / DAY / (r.orders - 1), 0) / repeat.length : null;

  const customers = await Customer.find({ organizationId: orgId, id: { $in: rows.map((r) => r._id) } })
    .select("id name phone customerCode")
    .lean();
  const byId = new Map(customers.map((c) => [c.id, c]));

  const profiles = rows.map((r, i) => {
    const tenureDays = Math.max(1, (asOf - r.first) / DAY);
    const aov = r.revenue / r.orders;
    // Purchase rate per year; customers seen once use the store-wide repeat behaviour.
    const ratePerYear = r.orders > 1 ? ((r.orders - 1) / tenureDays) * 365 : avgGap ? 365 / avgGap / 2 : 0;
    // Probability still active decays with time since the last visit relative to the usual gap.
    const gap = r.orders > 1 ? tenureDays / (r.orders - 1) : avgGap || spanDays;
    const pActive = Math.exp(-recency[i] / Math.max(14, 2 * gap));
    const projected12m = aov * ratePerYear * pActive;
    return {
      customerId: r._id,
      name: byId.get(r._id)?.name || r._id,
      phone: byId.get(r._id)?.phone || null,
      firstPurchase: r.first,
      lastPurchase: r.last,
      orders: r.orders,
      revenue: round2(r.revenue),
      avgOrderValue: round2(aov),
      recencyDays: recency[i],
      r: rS[i],
      f: fS[i],
      m: mS[i],
      rfm: `${rS[i]}${fS[i]}${mS[i]}`,
      segment: segmentFor(rS[i], fS[i], mS[i]),
      historicalClv: round2(r.revenue),
      projected12mValue: round2(projected12m),
      activeProbability: round2(pActive),
    };
  });

  // Clusters on log-scaled, standardised recency / frequency / monetary.
  const feats = profiles.map((p) => [Math.log1p(p.recencyDays), Math.log1p(p.orders), Math.log1p(p.revenue)]);
  const means = [0, 1, 2].map((d) => feats.reduce((s, f) => s + f[d], 0) / feats.length);
  const sds = [0, 1, 2].map((d) => Math.sqrt(feats.reduce((s, f) => s + (f[d] - means[d]) ** 2, 0) / feats.length) || 1);
  const z = feats.map((f) => f.map((v, d) => (v - means[d]) / sds[d]));
  const k = Math.min(4, Math.max(2, Math.floor(profiles.length / 25) || 2));
  const { labels } = kmeans(z, k);
  const clusters = Array.from({ length: k }, (_, c) => {
    const m = profiles.filter((_, i) => labels[i] === c);
    return {
      cluster: c,
      customers: m.length,
      avgRecencyDays: round2(m.reduce((s, p) => s + p.recencyDays, 0) / (m.length || 1)),
      avgOrders: round2(m.reduce((s, p) => s + p.orders, 0) / (m.length || 1)),
      avgRevenue: round2(m.reduce((s, p) => s + p.revenue, 0) / (m.length || 1)),
    };
  })
    .filter((c) => c.customers)
    .sort((a, b) => b.avgRevenue - a.avgRevenue)
    .map((c, i, arr) => ({ ...c, label: i === 0 ? "High value" : i === arr.length - 1 ? "Low engagement" : `Mid value ${i}` }));
  const labelOf = new Map(clusters.map((c) => [c.cluster, c.label]));
  profiles.forEach((p, i) => (p.cluster = labelOf.get(labels[i])));

  const segments = new Map();
  for (const p of profiles) {
    const s = segments.get(p.segment) || { segment: p.segment, customers: 0, revenue: 0 };
    s.customers += 1;
    s.revenue += p.revenue;
    segments.set(p.segment, s);
  }

  if (persist) {
    await Customer.bulkWrite(
      profiles.map((p) => ({
        updateOne: {
          filter: { organizationId: orgId, id: p.customerId },
          update: { $set: { segment: p.segment, predictedClv: p.projected12mValue, recencyDays: p.recencyDays, frequencyScore: p.f, monetaryScore: p.m } },
        },
      })),
      { ordered: false }
    );
  }

  profiles.sort((a, b) => b.revenue - a.revenue);
  return {
    status: "ready",
    asOf,
    customers: profiles.length,
    linkedInvoicePct: totalInvoices ? round2((linkedInvoices / totalInvoices) * 100) : 0,
    repeatRatePct: round2((repeat.length / profiles.length) * 100),
    avgDaysBetweenPurchases: avgGap === null ? null : round2(avgGap),
    avgHistoricalClv: round2(profiles.reduce((s, p) => s + p.historicalClv, 0) / profiles.length),
    projected12mRevenue: round2(profiles.reduce((s, p) => s + p.projected12mValue, 0)),
    segments: [...segments.values()].map((s) => ({ ...s, revenue: round2(s.revenue) })).sort((a, b) => b.revenue - a.revenue),
    clusters,
    topCustomers: profiles.slice(0, 50),
  };
}
