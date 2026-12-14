import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Brain,
  CheckCircle2,
  Download,
  Eye,
  IndianRupee,
  Plus,
  RefreshCw,
  ShoppingBasket,
  Tag,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR } from "../utils/formatters";
import { StatusBadge } from "../components/ui/StatusBadge";

const SALES_SERIES_BY_RANGE = {
  Daily: [
    { label: "09:00", current: 5400, previous: 4800, txns: 12 },
    { label: "11:00", current: 9800, previous: 8900, txns: 21 },
    { label: "13:00", current: 7600, previous: 7100, txns: 16 },
    { label: "15:00", current: 6400, previous: 6900, txns: 14 },
    { label: "17:00", current: 11200, previous: 9600, txns: 27 },
    { label: "19:00", current: 15800, previous: 13400, txns: 34 },
  ],
  Weekly: [
    { label: "Mon", current: 41200, previous: 38400, txns: 88 },
    { label: "Tue", current: 44800, previous: 40100, txns: 95 },
    { label: "Wed", current: 42600, previous: 41900, txns: 91 },
    { label: "Thu", current: 46500, previous: 43200, txns: 102 },
    { label: "Fri", current: 53900, previous: 48700, txns: 118 },
    { label: "Sat", current: 68400, previous: 61200, txns: 146 },
    { label: "Sun", current: 64200, previous: 59800, txns: 139 },
  ],
  Monthly: [
    { label: "Wk 1", current: 284000, previous: 261000, txns: 612 },
    { label: "Wk 2", current: 312000, previous: 288000, txns: 674 },
    { label: "Wk 3", current: 298000, previous: 291000, txns: 645 },
    { label: "Wk 4", current: 341000, previous: 309000, txns: 732 },
  ],
};

const SPARKLINE_DATA = [
  { v: 32 },
  { v: 38 },
  { v: 35 },
  { v: 44 },
  { v: 41 },
  { v: 48 },
];

export default function OverviewPage() {
  const { data, reload } = useAsyncData(() => apiService.getOverview(), []);
  const [dateRange, setDateRange] = useState("Today");
  const [chartTab, setChartTab] = useState("revenue");
  const [chartPeriod, setChartPeriod] = useState("Daily");
  const [reorderingId, setReorderingId] = useState(null);

  const handleQuickReorder = async (p) => {
    const qty = Math.max(25, (p.reorderPoint || 25) * 2 - (p.stock || 0));
    setReorderingId(p.id);
    try {
      await apiService.dispatchPurchaseOrder({
        productId: p.id,
        sku: p.sku,
        orderQty: qty,
      });
      await reload();
    } finally {
      setReorderingId(null);
    }
  };

  const kpis = data?.kpis || {
    todaysRevenue: 0,
    completedPurchases: 0,
    activeSessionsCount: 0,
    registeredBaskets: 0,
    availableBaskets: 0,
    offlineBaskets: 0,
    lowStockCount: 0,
    weightAlertsCount: 0,
  };

  const baskets = data?.baskets || [];
  const activeBasketsCount = baskets.filter(
    (b) => b.connectionStatus === "Online" && b.availability === "Occupied"
  ).length;
  const utilizationPct =
    kpis.registeredBaskets > 0
      ? Math.round((activeBasketsCount / kpis.registeredBaskets) * 100)
      : 0;

  const criticalCount = (data?.lowStockProducts || []).filter(
    (p) => p.stockStatus === "Critical"
  ).length;
  const lowCount = Math.max(0, kpis.lowStockCount - criticalCount);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(data || {}, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "retailminer-store-overview.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E4E7EC] pb-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#18221D]">
            Store Overview
          </h1>
          <p className="mt-0.5 text-xs text-[#667085]">
            Manage your supermarket, monitor smart baskets and track business performance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="h-8 rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs text-[#18221D]"
          >
            <option value="Today">Today</option>
            <option value="Last 7 Days">Last 7 Days</option>
            <option value="This Month">This Month</option>
          </select>

          <button
            type="button"
            onClick={handleExport}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
          >
            <Download className="h-3.5 w-3.5" />
            Export report
          </button>

          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#174D36] bg-[#174D36] px-3 text-xs font-medium text-white hover:bg-[#103B29]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh data
          </button>
        </div>
      </div>

      {/* Compact Quick Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/products/new"
          className="inline-flex items-center gap-1.5 rounded-md border border-[#174D36] bg-[#EAF2EC] px-3 py-1.5 text-xs font-medium text-[#174D36] hover:bg-[#dcebe0]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Product
        </Link>
        <Link
          to="/smart-baskets"
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
        >
          <ShoppingBasket className="h-3.5 w-3.5 text-[#174D36]" />
          Register Basket
        </Link>
        <Link
          to="/offers/new"
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
        >
          <Tag className="h-3.5 w-3.5 text-[#174D36]" />
          Create Offer
        </Link>
        <Link
          to="/inventory"
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
        >
          <Boxes className="h-3.5 w-3.5 text-[#174D36]" />
          View Inventory
        </Link>
      </div>

      {/* 4 Compact Primary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#667085]">
            <span>Today&apos;s Revenue</span>
            <IndianRupee className="h-4 w-4 text-[#174D36]" />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <div className="text-xl font-semibold text-[#18221D]">
                {formatINR(kpis.todaysRevenue)}
              </div>
              <div className="mt-0.5 text-[11px] font-medium text-[#174D36]">
                +11.2% vs yesterday
              </div>
            </div>
            <div className="h-9 w-20">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={SPARKLINE_DATA}>
                  <Line
                    type="monotone"
                    dataKey="v"
                    stroke="#174D36"
                    strokeWidth={1.75}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#667085]">
            <span>Completed Purchases</span>
            <CheckCircle2 className="h-4 w-4 text-[#174D36]" />
          </div>
          <div className="mt-2 text-xl font-semibold text-[#18221D]">
            {kpis.completedPurchases} transactions
          </div>
          <div className="mt-0.5 text-[11px] text-[#667085]">
            +1 vs yesterday • Verified UPI &amp; Card
          </div>
        </div>

        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#667085]">
            <span>Active Smart Baskets</span>
            <ShoppingBasket className="h-4 w-4 text-[#174D36]" />
          </div>
          <div className="mt-2 text-xl font-semibold text-[#18221D]">
            {activeBasketsCount} of {kpis.registeredBaskets} in use
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#EAF2EC]">
            <div
              className="h-full bg-[#174D36]"
              style={{ width: `${utilizationPct}%` }}
            />
          </div>
        </div>

        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#667085]">
            <span>Inventory Alerts</span>
            <AlertTriangle className="h-4 w-4 text-[#D97706]" />
          </div>
          <div className="mt-2 text-xl font-semibold text-[#18221D]">
            {kpis.lowStockCount} products
          </div>
          <div className="mt-0.5 text-[11px] text-[#667085]">
            <span className="font-medium text-[#DC2626]">{criticalCount} critical</span>
            {" • "}
            <span className="font-medium text-[#D97706]">{lowCount} low-stock</span>
          </div>
        </div>
      </div>

      {/* Sales Overview (2/3) + Smart Basket Activity (1/3) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="rounded-md border border-[#E4E7EC] bg-white p-4 xl:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#18221D]">
                Sales Overview
              </h2>
              <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setChartTab("revenue")}
                  className={`rounded px-2 py-0.5 font-medium ${
                    chartTab === "revenue"
                      ? "bg-white text-[#18221D] shadow-xs"
                      : "text-[#667085]"
                  }`}
                >
                  Revenue
                </button>
                <button
                  type="button"
                  onClick={() => setChartTab("transactions")}
                  className={`rounded px-2 py-0.5 font-medium ${
                    chartTab === "transactions"
                      ? "bg-white text-[#18221D] shadow-xs"
                      : "text-[#667085]"
                  }`}
                >
                  Transactions
                </button>
              </div>
            </div>

            <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]">
              {["Daily", "Weekly", "Monthly"].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setChartPeriod(p)}
                  className={`rounded px-2 py-0.5 font-medium ${
                    chartPeriod === p
                      ? "bg-white text-[#174D36] shadow-xs"
                      : "text-[#667085]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={SALES_SERIES_BY_RANGE[chartPeriod]}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "#667085" }}
                  axisLine={{ stroke: "#E4E7EC" }}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#667085" }}
                  axisLine={false}
                  tickFormatter={(v) =>
                    chartTab === "revenue"
                      ? v >= 1000
                        ? `₹${Math.round(v / 1000)}k`
                        : `₹${v}`
                      : String(v)
                  }
                />
                <Tooltip
                  formatter={(val, name) => [
                    chartTab === "revenue" ? formatINR(val) : `${val} txns`,
                    name,
                  ]}
                />
                {chartTab === "revenue" ? (
                  <>
                    <Area
                      type="monotone"
                      dataKey="previous"
                      name="Previous Period"
                      stroke="#94a3b8"
                      fill="#f1f5f9"
                      strokeWidth={1.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="current"
                      name="Current Period"
                      stroke="#174D36"
                      fill="#EAF2EC"
                      strokeWidth={2}
                    />
                  </>
                ) : (
                  <Area
                    type="monotone"
                    dataKey="txns"
                    name="Completed Transactions"
                    stroke="#174D36"
                    fill="#EAF2EC"
                    strokeWidth={2}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Smart Basket Activity */}
        <div className="flex flex-col justify-between rounded-md border border-[#E4E7EC] bg-white p-4">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#18221D]">
                Smart Basket Activity
              </h2>
              <span className="rounded bg-[#EAF2EC] px-2 py-0.5 text-[10px] font-medium text-[#174D36]">
                Demo IoT
              </span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-[#E4E7EC] pb-2">
                <span className="text-[#667085]">Registered baskets</span>
                <span className="font-semibold text-[#18221D]">
                  {kpis.registeredBaskets}
                </span>
              </div>
              <div className="flex justify-between border-b border-[#E4E7EC] pb-2">
                <span className="text-[#667085]">Active baskets (Occupied)</span>
                <span className="font-semibold text-[#174D36]">
                  {activeBasketsCount}
                </span>
              </div>
              <div className="flex justify-between border-b border-[#E4E7EC] pb-2">
                <span className="text-[#667085]">Available baskets</span>
                <span className="font-semibold text-[#18221D]">
                  {kpis.availableBaskets}
                </span>
              </div>
              <div className="flex justify-between border-b border-[#E4E7EC] pb-2">
                <span className="text-[#667085]">Offline baskets</span>
                <span className="font-semibold text-[#DC2626]">
                  {kpis.offlineBaskets}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#667085]">Weight verification issues</span>
                <span className="font-semibold text-[#D97706]">
                  {kpis.weightAlertsCount}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 border-t border-[#E4E7EC] pt-3">
            <Link
              to="/smart-baskets"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F5F6F8] py-1.5 text-xs font-medium text-[#174D36] hover:bg-[#EAF2EC]"
            >
              View Smart Baskets
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* Prominent Full-Width Live Shopping Sessions Table */}
      <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
        <div className="flex items-center justify-between border-b border-[#E4E7EC] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[#18221D]">
              Live Shopping Sessions
            </h2>
            <p className="text-[11px] text-[#667085]">
              Customers currently shopping inside the supermarket with connected ESP32 Smart Baskets
            </p>
          </div>
          <Link
            to="/sessions"
            className="text-xs font-medium text-[#174D36] hover:underline"
          >
            All sessions
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                <th className="px-4 py-2.5">Session ID</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Basket ID</th>
                <th className="px-4 py-2.5">Scanned Items</th>
                <th className="px-4 py-2.5">Current Bill</th>
                <th className="px-4 py-2.5">Duration</th>
                <th className="px-4 py-2.5">Verification</th>
                <th className="px-4 py-2.5">Session Status</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {(data?.activeSessions || []).map((s) => {
                const bill = s.items.reduce((sum, i) => sum + i.price * i.qty, 0);
                const itemCount = s.items.reduce((sum, i) => sum + i.qty, 0);
                return (
                  <tr key={s.sessionId} className="hover:bg-[#F5F6F8]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#174D36]">
                      {s.sessionId}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[#18221D]">
                      {s.customerId}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#667085]">
                      {s.basketId}
                    </td>
                    <td className="px-4 py-2.5">{itemCount} items</td>
                    <td className="px-4 py-2.5 font-semibold text-[#18221D]">
                      {formatINR(bill)}
                    </td>
                    <td className="px-4 py-2.5 text-[#667085]">
                      {s.durationMinutes} min
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={s.verificationStatus}
                        tone={s.verificationStatus === "Verified" ? "green" : "amber"}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={s.sessionStatus}
                        tone={
                          s.sessionStatus === "Verification required"
                            ? "red"
                            : s.sessionStatus === "Ready for checkout"
                              ? "blue"
                              : "green"
                        }
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/sessions/${s.sessionId}`}
                        className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18221D] hover:bg-[#EAF2EC]"
                      >
                        <Eye className="h-3 w-3 text-[#174D36]" />
                        View
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inventory Attention + Top-Selling Products */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#18221D]">
              Inventory Attention
            </h2>
            <Link
              to="/inventory"
              className="text-xs font-medium text-[#174D36] hover:underline"
            >
              Manage inventory
            </Link>
          </div>
          <div className="divide-y divide-[#E4E7EC] text-xs">
            {(data?.lowStockProducts || []).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <img
                    src={p.image}
                    alt={p.name}
                    className="h-8 w-8 shrink-0 rounded border border-[#E4E7EC] object-cover"
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[#18221D]">
                      {p.name}
                    </div>
                    <div className="text-[11px] text-[#667085]">
                      Stock: {p.stock} / Min: {p.reorderPoint} • Suggest +
                      {Math.max(25, p.reorderPoint * 2 - p.stock)}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusBadge
                    label={p.stockStatus}
                    tone={p.stockStatus === "Critical" ? "red" : "amber"}
                  />
                  <button
                    type="button"
                    disabled={reorderingId === p.id}
                    onClick={() => handleQuickReorder(p)}
                    className="rounded bg-[#174D36] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#103B29] disabled:opacity-60"
                  >
                    {reorderingId === p.id ? "Ordering..." : "Reorder PO"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#18221D]">
              Top-Selling Products
            </h2>
            <Link
              to="/products"
              className="text-xs font-medium text-[#174D36] hover:underline"
            >
              All products
            </Link>
          </div>
          <div className="divide-y divide-[#E4E7EC] text-xs">
            {(data?.topProducts || []).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <img
                    src={p.image}
                    alt={p.name}
                    className="h-8 w-8 shrink-0 rounded border border-[#E4E7EC] object-cover"
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[#18221D]">
                      {p.name}
                    </div>
                    <div className="text-[11px] text-[#667085]">
                      {p.soldQty} units sold • {p.category}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-semibold text-[#18221D]">
                    {formatINR(p.soldQty * p.price)}
                  </div>
                  <div className="text-[11px] text-[#174D36]">
                    {formatINR(p.price)}/unit
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 3 Compact Retail Intelligence Preview Panels */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          to="/forecasting"
          className="rounded-md border border-[#E4E7EC] bg-white p-4 transition-colors hover:border-[#174D36]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#18221D]">
              Demand Forecasting
            </span>
            <TrendingUp className="h-4 w-4 text-[#174D36]" />
          </div>
          <p className="mt-1.5 text-xs text-[#667085]">
            Prophet &amp; ARIMA demonstration projections indicate Surf Excel (1.5 kg)
            depletes in ~1 day.
          </p>
          <span className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#174D36]">
            Open Forecasting <ArrowRight className="h-3 w-3" />
          </span>
        </Link>

        <Link
          to="/analytics/trends"
          className="rounded-md border border-[#E4E7EC] bg-white p-4 transition-colors hover:border-[#174D36]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#18221D]">
              Emerging Product Trends
            </span>
            <Activity className="h-4 w-4 text-[#174D36]" />
          </div>
          <p className="mt-1.5 text-xs text-[#667085]">
            Rice &amp; Grains and Dairy lead completed basket volume during 17:00–20:00
            IST peak hours.
          </p>
          <span className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#174D36]">
            Open Trend Analytics <ArrowRight className="h-3 w-3" />
          </span>
        </Link>

        <Link
          to="/intelligence/clv"
          className="rounded-md border border-[#E4E7EC] bg-white p-4 transition-colors hover:border-[#174D36]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#18221D]">
              Customer Intelligence
            </span>
            <Brain className="h-4 w-4 text-[#174D36]" />
          </div>
          <p className="mt-1.5 text-xs text-[#667085]">
            Champions &amp; Loyal Regulars drive 73% of repeat store revenue; 1
            At-Risk high-value shopper flagged.
          </p>
          <span className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#174D36]">
            Open CLV &amp; Clustering <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
      </div>

      {/* Recent Completed Transactions */}
      <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
        <div className="flex items-center justify-between border-b border-[#E4E7EC] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#18221D]">
            Recent Transactions
          </h2>
          <Link
            to="/transactions"
            className="text-xs font-medium text-[#174D36] hover:underline"
          >
            View all
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase text-[#667085]">
                <th className="px-4 py-2">Transaction ID</th>
                <th className="px-4 py-2">Basket ID</th>
                <th className="px-4 py-2">Payment Method</th>
                <th className="px-4 py-2">Timestamp</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {(data?.recentPurchases || []).map((t) => (
                <tr key={t.id} className="hover:bg-[#F5F6F8]">
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#174D36]">
                    <Link to={`/transactions/${t.id}`} className="hover:underline">
                      {t.id}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[#667085]">
                    {t.basketId}
                  </td>
                  <td className="px-4 py-2.5">{t.paymentMethod}</td>
                  <td className="px-4 py-2.5 text-[11px] text-[#667085]">
                    {formatDateTime(t.timestamp)}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge label={t.paymentStatus} tone="green" />
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-[#18221D]">
                    {formatINR(t.finalAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
