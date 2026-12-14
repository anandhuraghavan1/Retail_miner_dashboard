import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Search } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR, formatNumber } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

const SORTS = {
  spend: { label: "Total spent", fn: (a, b) => b.totalSpent - a.totalSpent },
  qty: { label: "Quantity", fn: (a, b) => b.totalQty - a.totalQty },
  times: { label: "Times bought", fn: (a, b) => b.timesBought - a.timesBought },
  recent: { label: "Last bought", fn: (a, b) => (b.lastBought || "").localeCompare(a.lastBought || "") },
  name: { label: "Name", fn: (a, b) => a.name.localeCompare(b.name) },
};

function buildLifetime(customer, products) {
  const history = customer?.purchaseHistory || [];
  const orders = history
    .filter((t) => t.paymentStatus === "Completed")
    .sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));

  const productById = new Map((products || []).map((p) => [p.id, p]));
  const productKey = (item) => item.productId || item.sku || item.name;

  const byProduct = new Map();
  const byCategory = new Map();
  let totalItems = 0;

  orders.forEach((order) => {
    (order.items || []).forEach((item) => {
      const qty = Number(item.qty) || 0;
      const lineTotal = qty * (Number(item.price) || 0);
      const product = productById.get(item.productId);
      const category = product?.category || "Uncategorised";
      totalItems += qty;

      const key = productKey(item);
      const row = byProduct.get(key) || {
        key,
        productId: item.productId,
        sku: item.sku,
        name: item.name || product?.name || key,
        category,
        totalQty: 0,
        totalSpent: 0,
        timesBought: 0,
        firstBought: order.timestamp,
        lastBought: order.timestamp,
      };
      row.totalQty += qty;
      row.totalSpent += lineTotal;
      row.timesBought += 1;
      if (order.timestamp && (!row.firstBought || order.timestamp < row.firstBought)) {
        row.firstBought = order.timestamp;
      }
      if (order.timestamp && (!row.lastBought || order.timestamp > row.lastBought)) {
        row.lastBought = order.timestamp;
      }
      byProduct.set(key, row);

      const cat = byCategory.get(category) || { name: category, spent: 0, qty: 0 };
      cat.spent += lineTotal;
      cat.qty += qty;
      byCategory.set(category, cat);
    });
  });

  const totalSpend = orders.reduce((s, t) => s + (Number(t.finalAmount) || 0), 0);
  const totalDiscount = orders.reduce((s, t) => s + (Number(t.discount) || 0), 0);
  const firstOrder = orders[orders.length - 1]?.timestamp || null;
  const lastOrder = orders[0]?.timestamp || null;
  const tenureDays = firstOrder
    ? Math.max(0, Math.floor((Date.now() - new Date(firstOrder)) / 86400000))
    : 0;

  return {
    orders,
    products: [...byProduct.values()],
    categories: [...byCategory.values()].sort((a, b) => b.spent - a.spent),
    totalSpend,
    totalDiscount,
    totalItems,
    avgOrderValue: orders.length ? Math.round(totalSpend / orders.length) : 0,
    firstOrder,
    lastOrder,
    tenureDays,
  };
}

function Kpi({ label, value, hint, accent }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div
        className={`mt-1 text-lg font-semibold ${accent ? "text-emerald-800" : "text-slate-900"}`}
      >
        {value}
      </div>
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

function CustomerPicker({ customers, selectedId }) {
  const navigate = useNavigate();
  return (
    <select
      value={selectedId || ""}
      onChange={(e) => e.target.value && navigate(`/customers/${e.target.value}/lifetime`)}
      className="w-full min-w-0 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 sm:w-auto"
    >
      <option value="">Select a customer…</option>
      {(customers || [])
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} ({c.id})
          </option>
        ))}
    </select>
  );
}

export default function CustomerLifetimeValuePage() {
  const { id } = useParams();
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState("spend");

  const { data: customers } = useAsyncData(() => apiService.getCustomers(), []);
  const { data: products } = useAsyncData(() => apiService.getProducts(), []);
  const { data: customer, loading } = useAsyncData(
    () => (id ? apiService.getCustomerById(id) : Promise.resolve(null)),
    [id]
  );

  const lifetime = useMemo(() => buildLifetime(customer, products), [customer, products]);

  const productRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lifetime.products
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.sku || "").toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .sort(SORTS[sortKey].fn);
  }, [lifetime.products, query, sortKey]);

  const header = (
    <PageHeader
      title={customer ? `${customer.name} — Lifetime Value` : "Customer Lifetime Value"}
      subtitle={
        customer
          ? `${customer.id}${customer.phone ? ` • ${customer.phone}` : ""} • Everything this customer has purchased`
          : "Pick a customer to see everything they have purchased over their lifetime"
      }
      actions={
        <>
          <CustomerPicker customers={customers} selectedId={id} />
          {id && (
            <Link
              to={`/customers/${id}`}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Customer Profile
            </Link>
          )}
        </>
      }
    />
  );

  if (!id) {
    return (
      <div className="space-y-4">
        {header}
        <EmptyState
          title="No customer selected"
          description="Choose a customer from the list above to view their lifetime purchases."
        />
      </div>
    );
  }

  if (loading) return <LoadingState />;

  if (!customer) {
    return (
      <div className="space-y-4">
        {header}
        <EmptyState title="Customer not found" description={`No customer profile found for ${id}.`} />
      </div>
    );
  }

  const topCategories = lifetime.categories.slice(0, 8);

  return (
    <div className="space-y-4">
      {header}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Lifetime Spend (actual)"
          value={formatINR(lifetime.totalSpend)}
          hint={`${lifetime.orders.length} completed orders • saved ${formatINR(lifetime.totalDiscount)}`}
        />
        <Kpi
          label="Predicted 24m CLV"
          value={formatINR(customer.predictedClv)}
          hint={customer.segment ? `Segment: ${customer.segment}` : undefined}
          accent
        />
        <Kpi
          label="Items Purchased"
          value={formatNumber(lifetime.totalItems)}
          hint={`${lifetime.products.length} different products`}
        />
        <Kpi
          label="Average Order Value"
          value={formatINR(lifetime.avgOrderValue)}
          hint={
            lifetime.firstOrder
              ? lifetime.tenureDays === 0
                ? "First purchase today"
                : `Customer since ${lifetime.tenureDays} day${lifetime.tenureDays === 1 ? "" : "s"} ago`
              : "No completed orders yet"
          }
        />
      </div>

      {lifetime.orders.length === 0 ? (
        <EmptyState
          title="No purchases yet"
          description="This customer has no completed orders, so there is nothing to show."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-md border border-slate-200 bg-white p-4 lg:col-span-2">
              <div className="mb-3 text-sm font-semibold text-slate-900">Spend by Category</div>
              <div style={{ height: Math.max(120, topCategories.length * 44 + 40) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topCategories} layout="vertical" margin={{ left: 8, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: "#64748b" }}
                      tickFormatter={(v) => formatINR(v)}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={130}
                      tick={{ fontSize: 11, fill: "#334155" }}
                    />
                    <Tooltip formatter={(v) => formatINR(v)} />
                    <Bar dataKey="spent" name="Spent" fill="#174D36" radius={[0, 3, 3, 0]} barSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-md border border-slate-200 bg-white p-4">
              <div className="mb-3 text-sm font-semibold text-slate-900">Purchase Timeline</div>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-slate-500">First purchase</dt>
                  <dd className="font-medium text-slate-900">{formatDateTime(lifetime.firstOrder)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Latest purchase</dt>
                  <dd className="font-medium text-slate-900">{formatDateTime(lifetime.lastOrder)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Favourite category</dt>
                  <dd className="font-medium text-slate-900">{lifetime.categories[0]?.name || "—"}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Most bought product</dt>
                  <dd className="max-w-[60%] truncate text-right font-medium text-slate-900">
                    {[...lifetime.products].sort(SORTS.qty.fn)[0]?.name || "—"}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="text-sm font-semibold text-slate-900">
                All Products Purchased ({productRows.length})
              </div>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <div className="relative min-w-0 flex-1 sm:flex-none">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search product, SKU, category"
                    className="w-full rounded border border-slate-300 py-1.5 pl-7 pr-2 text-xs sm:w-56"
                  />
                </div>
                <select
                  value={sortKey}
                  onChange={(e) => setSortKey(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700"
                >
                  {Object.entries(SORTS).map(([key, s]) => (
                    <option key={key} value={key}>
                      Sort: {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Product</th>
                    <th className="px-4 py-2">Category</th>
                    <th className="px-4 py-2 text-right">Total Qty</th>
                    <th className="px-4 py-2 text-right">Times Bought</th>
                    <th className="px-4 py-2 text-right">Total Spent</th>
                    <th className="px-4 py-2 text-right">Share</th>
                    <th className="px-4 py-2">Last Bought</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productRows.map((p) => {
                    const itemsTotal = lifetime.categories.reduce((s, c) => s + c.spent, 0);
                    return (
                      <tr key={p.key} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          {p.productId ? (
                            <Link
                              to={`/products/${p.productId}`}
                              className="font-medium text-slate-900 hover:text-emerald-800 hover:underline"
                            >
                              {p.name}
                            </Link>
                          ) : (
                            <span className="font-medium text-slate-900">{p.name}</span>
                          )}
                          {p.sku && <div className="font-mono text-[10px] text-slate-500">{p.sku}</div>}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{p.category}</td>
                        <td className="px-4 py-2.5 text-right font-medium">{formatNumber(p.totalQty)}</td>
                        <td className="px-4 py-2.5 text-right">{p.timesBought}</td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                          {formatINR(p.totalSpent)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-500">
                          {itemsTotal ? `${((p.totalSpent / itemsTotal) * 100).toFixed(1)}%` : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-500">
                          {formatDateTime(p.lastBought)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
              Order History ({lifetime.orders.length})
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Transaction</th>
                    <th className="px-4 py-2">Date</th>
                    <th className="px-4 py-2">Items</th>
                    <th className="px-4 py-2">Payment</th>
                    <th className="px-4 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lifetime.orders.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <Link
                          to={`/transactions/${t.id}`}
                          className="font-mono font-medium text-emerald-800 hover:underline"
                        >
                          {t.id}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{formatDateTime(t.timestamp)}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {(t.items || []).map((i) => `${i.name} × ${i.qty}`).join(", ")}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge label={t.paymentMethod || "—"} tone="slate" />
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                        {formatINR(t.finalAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
