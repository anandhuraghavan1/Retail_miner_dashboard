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
  Upload,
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
import { formatDateShort, formatDateTime, formatINR } from "../utils/formatters";
import { useAuth } from "../hooks/useAuth";
import { LoadingState } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { DataCoverage, DataNotices } from "../components/ReadinessChecklist";

function changeText(pct, label = "vs yesterday") {
  if (pct === null || pct === undefined) return { text: "No sales yesterday to compare", tone: "text-[#667085]" };
  const sign = pct > 0 ? "+" : "";
  return { text: `${sign}${pct.toFixed(1)}% ${label}`, tone: pct >= 0 ? "text-[#174D36]" : "text-[#DC2626]" };
}

export default function OverviewPage() {
  const { data, reload, loading, error } = useAsyncData(() => apiService.getOverview(), []);
  const { hasModule, can } = useAuth();
  const smart = hasModule("smartShopping");
  const intelligence = hasModule("retailIntelligence");
  const operations = hasModule("retailOperations");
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

  const series = data?.salesSeriesByRange?.[chartPeriod] || [];
  const sparkline = (data?.salesSeriesByRange?.Weekly || []).map((d) => ({ v: d.current }));
  const revenueChange = changeText(kpis.revenueChangePct);
  const latestSale = data?.latestSaleDate ? new Date(data.latestSaleDate) : null;
  const staleSales = latestSale && Date.now() - latestSale.getTime() > 2 * 86400000;
  const { data: readiness } = useAsyncData(() => apiService.getReadiness().catch(() => null), []);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(data || {}, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `retailminer-overview-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E4E7EC] pb-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#18221D]">
            Overview
          </h1>
          <p className="mt-0.5 text-xs text-[#667085]">
            {data?.organization?.lastSyncAt
              ? `Data last imported ${formatDateTime(data.organization.lastSyncAt)}`
              : "Sales, inventory and activity for this business."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
        {can("imports.manage") && (
          <Link
            to="/dashboard/data-import/new"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
          >
            <Upload className="h-3.5 w-3.5 text-[#174D36]" />
            Import Data
          </Link>
        )}
        {smart && (
          <Link
            to="/smart-baskets"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
          >
            <ShoppingBasket className="h-3.5 w-3.5 text-[#174D36]" />
            Register Basket
          </Link>
        )}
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

      {error && (
        <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-[#B42318]">
          {error}
        </div>
      )}
      {loading && !data && <LoadingState message="Loading overview..." />}

      {data && !data.hasSalesData && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E4E7EC] bg-white p-4">
          <div>
            <h2 className="text-sm font-semibold text-[#18221D]">No sales recorded yet</h2>
            <p className="mt-0.5 text-xs text-[#667085]">
              Import your sales history from your billing software to see revenue, trends and top products.
              {!data.hasProducts && " Start with your product catalogue so sales match the right products."}
            </p>
          </div>
          {can("imports.manage") && (
            <Link
              to="/dashboard/business-migration"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#174D36] px-3 text-xs font-medium text-white hover:bg-[#103B29]"
            >
              <Upload className="h-3.5 w-3.5" />
              Migrate existing records
            </Link>
          )}
        </div>
      )}
      {data?.hasSalesData && staleSales && (
        <div className="rounded-md border border-[#E4E7EC] bg-[#F5F6F8] px-3 py-2 text-xs text-[#344054]">
          The latest sale on record is from {formatDateShort(data.latestSaleDate)}. Today&apos;s figures stay at zero until newer sales are imported or recorded;
          the sales chart below shows the period ending on that date.
        </div>
      )}

      {data?.hasSalesData && readiness?.sales && (
        <details className="rounded-md border border-[#E4E7EC] bg-white" open={readiness.notices?.length > 0}>
          <summary className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-xs font-semibold text-[#18221D]">
            <span>Data coverage{readiness.notices?.length ? ` • ${readiness.notices.length} to review` : ""}</span>
            <Link to="/dashboard/business-migration" className="text-[11px] font-medium text-[#174D36] underline">Business Migration</Link>
          </summary>
          <div className="space-y-3 border-t border-[#E4E7EC] px-4 py-3">
            <DataCoverage readiness={readiness} />
            <DataNotices notices={readiness.notices} />
          </div>
        </details>
      )}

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
              <div className={`mt-0.5 text-[11px] font-medium ${revenueChange.tone}`}>
                {revenueChange.text}
              </div>
            </div>
            <div className="h-9 w-20">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={sparkline}>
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
            {kpis.purchasesChange === null || kpis.purchasesChange === undefined
              ? "Today, all sources"
              : `${kpis.purchasesChange > 0 ? "+" : ""}${kpis.purchasesChange} vs yesterday • all sources`}
          </div>
        </div>

        {smart ? (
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
        ) : (
          <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Last 7 days</span>
              <TrendingUp className="h-4 w-4 text-[#174D36]" />
            </div>
            <div className="mt-2 text-xl font-semibold text-[#18221D]">
              {formatINR((data?.salesSeriesByRange?.Weekly || []).reduce((t, d) => t + (d.current || 0), 0))}
            </div>
            <div className="mt-0.5 text-[11px] text-[#667085]">Sales up to the latest sale date, before returns</div>
          </div>
        )}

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

          {data?.seriesAnchorDate && (
            <p className="-mt-1 mb-2 text-[11px] text-[#667085]">
              {chartPeriod === "Daily" ? "By hour on" : chartPeriod === "Weekly" ? "Last 7 days to" : "Last 4 weeks to"}{" "}
              {formatDateShort(data.seriesAnchorDate)}, compared with the period before
            </p>
          )}
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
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
                {/* Recharts 2 ignores children wrapped in fragments, so each series is a direct child. */}
                {chartTab === "revenue" && (
                  <Area
                    type="monotone"
                    dataKey="previous"
                    name="Previous Period"
                    stroke="#94a3b8"
                    fill="#f1f5f9"
                    strokeWidth={1.5}
                  />
                )}
                {chartTab === "revenue" && (
                  <Area
                    type="monotone"
                    dataKey="current"
                    name="Current Period"
                    stroke="#174D36"
                    fill="#EAF2EC"
                    strokeWidth={2}
                  />
                )}
                {chartTab !== "revenue" && (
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
        {smart ? (
        <div className="flex flex-col justify-between rounded-md border border-[#E4E7EC] bg-white p-4">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#18221D]">
                Smart Basket Activity
              </h2>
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
        ) : (
          <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-[#18221D]">Data status</h2>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-[#E4E7EC] pb-2">
                <dt className="text-[#667085]">Last import</dt>
                <dd className="font-semibold text-[#18221D]">
                  {data?.organization?.lastSyncAt ? formatDateTime(data.organization.lastSyncAt) : "Never"}
                </dd>
              </div>
              <div className="flex justify-between border-b border-[#E4E7EC] pb-2">
                <dt className="text-[#667085]">Latest sale on record</dt>
                <dd className="font-semibold text-[#18221D]">{latestSale ? formatDateShort(data.latestSaleDate) : "None"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#667085]">Products in catalogue</dt>
                <dd className="font-semibold text-[#18221D]">{data?.hasProducts ? "Yes" : "None yet"}</dd>
              </div>
            </dl>
            <Link
              to="/dashboard/data-import"
              className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F5F6F8] py-1.5 text-xs font-medium text-[#174D36] hover:bg-[#EAF2EC]"
            >
              Data Import Centre
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </div>

      {/* Prominent Full-Width Live Shopping Sessions Table */}
      {smart && (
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
      )}

      {/* Inventory Attention + Top-Selling Products */}
      <div className={`grid grid-cols-1 gap-5 ${operations ? "lg:grid-cols-2" : ""}`}>
        {operations && (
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
            {!(data?.lowStockProducts || []).length && (
              <p className="py-4 text-center text-[11px] text-[#667085]">
                {data?.hasProducts ? "No products at or below their reorder level." : "No products yet."}
              </p>
            )}
            {(data?.lowStockProducts || []).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {p.image ? (
                    <img
                      src={p.image}
                      alt=""
                      className="h-8 w-8 shrink-0 rounded border border-[#E4E7EC] object-cover"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#E4E7EC] bg-[#F5F6F8] text-[10px] font-semibold text-[#667085]">
                      {p.name?.slice(0, 2).toUpperCase()}
                    </div>
                  )}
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
        )}

        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#18221D]">
              Top-Selling Products
              <span className="ml-1.5 text-[11px] font-normal text-[#667085]">last 30 days</span>
            </h2>
            <Link
              to="/products"
              className="text-xs font-medium text-[#174D36] hover:underline"
            >
              All products
            </Link>
          </div>
          <div className="divide-y divide-[#E4E7EC] text-xs">
            {!(data?.topProducts || []).length && (
              <p className="py-4 text-center text-[11px] text-[#667085]">No sales in the 30 days up to the latest sale.</p>
            )}
            {(data?.topProducts || []).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {p.image ? (
                    <img
                      src={p.image}
                      alt=""
                      className="h-8 w-8 shrink-0 rounded border border-[#E4E7EC] object-cover"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#E4E7EC] bg-[#F5F6F8] text-[10px] font-semibold text-[#667085]">
                      {p.name?.slice(0, 2).toUpperCase()}
                    </div>
                  )}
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
                    {formatINR(p.revenue ?? p.soldQty * p.price)}
                  </div>
                  <div className="text-[11px] text-[#667085]">net sales</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 3 Compact Retail Intelligence Preview Panels */}
      {intelligence && (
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
            {data?.forecastPreview?.isSimulated
              ? "Sample forecasts only. Real forecasts need several weeks of daily sales."
              : "Expected demand and stock-out risk per product, from your sales history."}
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
            Category and product movement over time, peak hours and seasonality.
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
            Customer segments, lifetime value and customers at risk of leaving.
          </p>
          <span className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#174D36]">
            Open CLV &amp; Clustering <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
      </div>
      )}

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
                <th className="px-4 py-2">Source</th>
                <th className="px-4 py-2">Payment Method</th>
                <th className="px-4 py-2">Timestamp</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {!(data?.recentPurchases || []).length && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[11px] text-[#667085]">No transactions yet.</td>
                </tr>
              )}
              {(data?.recentPurchases || []).map((t) => (
                <tr key={t.id} className="hover:bg-[#F5F6F8]">
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#174D36]">
                    <Link to={`/transactions/${t.id}`} className="hover:underline">
                      {t.id}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-[#667085]">
                    {t.basketId || (t.source || "").replace(/_/g, " ")}
                  </td>
                  <td className="px-4 py-2.5">{t.paymentMethod}</td>
                  <td className="px-4 py-2.5 text-[11px] text-[#667085]">
                    {formatDateTime(t.transactionDate || t.timestamp)}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge label={t.paymentStatus || t.saleStatus || "Recorded"} tone="green" />
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-[#18221D]">
                    {formatINR(t.netAmount ?? t.finalAmount)}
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
