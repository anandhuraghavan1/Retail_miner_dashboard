import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";

export default function SalesAnalyticsPage() {
  const { data: txns, loading } = useAsyncData(
    () => apiService.getTransactions(),
    []
  );

  // Strict rule: exclude failed or pending payments from completed revenue analytics
  const completedTxns = (txns || []).filter(
    (t) => t.paymentStatus === "Completed"
  );
  const totalRevenue = completedTxns.reduce((s, t) => s + t.finalAmount, 0);
  const avgBasket =
    completedTxns.length > 0
      ? Math.round(totalRevenue / completedTxns.length)
      : 0;

  const paymentCounts = completedTxns.reduce((acc, t) => {
    acc[t.paymentMethod] = (acc[t.paymentMethod] || 0) + t.finalAmount;
    return acc;
  }, {});
  const paymentSplit = Object.entries(paymentCounts).map(([name, value], i) => ({
    name,
    value,
    color: i === 0 ? "#166534" : "#22c55e",
  }));

  const productSalesMap = {};
  completedTxns.forEach((t) => {
    t.items.forEach((it) => {
      productSalesMap[it.name] =
        (productSalesMap[it.name] || 0) + it.price * it.qty;
    });
  });
  const topProductRevenue = Object.entries(productSalesMap)
    .map(([name, revenue]) => ({ name: name.slice(0, 22), revenue }))
    .sort((a, b) => b.revenue - a.revenue);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales Analytics"
        subtitle="Derived strictly from verified completed transactions (excludes failed/pending payments)"
      />

      {loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-md border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Completed Revenue</div>
              <div className="mt-1 text-xl font-semibold text-slate-900">
                {formatINR(totalRevenue)}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Completed Transactions</div>
              <div className="mt-1 text-xl font-semibold text-slate-900">
                {completedTxns.length}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Average Basket Value</div>
              <div className="mt-1 text-xl font-semibold text-emerald-800">
                {formatINR(avgBasket)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-md border border-slate-200 bg-white p-4 lg:col-span-2">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Product-Wise Revenue (INR)
              </h2>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topProductRevenue}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#64748b" }} />
                    <YAxis tick={{ fontSize: 10, fill: "#64748b" }} />
                    <Tooltip formatter={(v) => formatINR(v)} />
                    <Bar dataKey="revenue" fill="#166534" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-md border border-slate-200 bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Payment Method Split
              </h2>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={paymentSplit}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={42}
                      outerRadius={68}
                    >
                      {paymentSplit.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => formatINR(v)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-1.5 text-xs">
                {paymentSplit.map((p) => (
                  <div key={p.name} className="flex justify-between">
                    <span className="text-slate-700">{p.name}</span>
                    <span className="font-semibold">{formatINR(p.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
