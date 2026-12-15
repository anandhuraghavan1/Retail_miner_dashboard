import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, inputClass } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, OriginFilter, SimpleTable, axisProps, pct } from "../components/analytics/AnalyticsUI";

const monthLabel = (m) => {
  const [y, mo] = m.split("-");
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(mo) - 1]} ${y.slice(2)}`;
};

export default function SalesAnalyticsPage() {
  const [origin, setOrigin] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { data, loading, error } = useAsyncData(() => apiService.getSalesAnalytics({ origin, from, to }), [origin, from, to]);

  const header = (
    <PageHeader
      title="Sales Analytics"
      subtitle="From your invoices: migrated history and sales recorded in RetailMiner. Cancelled sales and failed payments are excluded."
      actions={
        <>
          <OriginFilter value={origin} onChange={setOrigin} />
          <input type="date" className={`${inputClass} w-36 py-1`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <input type="date" className={`${inputClass} w-36 py-1`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </>
      }
    />
  );

  if (loading && !data) return <LoadingState message="Analysing sales..." />;
  if (error) return <div className="space-y-4">{header}<Notice tone="error">{error}</Notice></div>;
  if (!data?.hasData) {
    return (
      <div className="space-y-4">
        {header}
        <DataRequired title="No sales in this view">
          {origin === "all" && !from && !to
            ? "Import your sales history from your previous billing software to see revenue, category and product performance."
            : "Change the filters, or import sales for this period."}
        </DataRequired>
      </div>
    );
  }

  const t = data.totals;
  const p = data.profit;
  return (
    <div className="space-y-4">
      {header}
      <p className="text-[11px] text-[#667085]">
        {formatDateShort(data.period.from)} – {formatDateShort(data.period.to)}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Revenue" value={formatINR(t.revenue)} />
        <Kpi label="Transactions" value={formatNumber(t.transactions)} />
        <Kpi label="Average transaction" value={formatINR(t.avgTransactionValue)} />
        <Kpi label="Returns" value={formatINR(t.returns)} hint={`${formatNumber(t.returnsCount)} returns`} />
        <Kpi label="Units sold" value={formatNumber(t.unitsSold)} hint={`${formatNumber(t.productsSold)} products`} />
        <Kpi
          label="Gross profit"
          value={p.available ? formatINR(p.grossProfit) : "—"}
          hint={p.available ? `${p.marginPct}% margin on ${p.costCoveragePct}% of sales with cost` : `Cost known for ${p.costCoveragePct}% of sales`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card title="Monthly revenue">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthly.slice(-24)}>
                <CartesianGrid vertical={false} stroke={CHART.grid} />
                <XAxis dataKey="month" tickFormatter={monthLabel} {...axisProps} />
                <YAxis tickFormatter={(v) => formatINR(v)} width={80} {...axisProps} />
                <Tooltip formatter={(v) => formatINR(v)} labelFormatter={monthLabel} />
                <Bar dataKey="revenue" name="Revenue" fill={CHART.primary} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Yearly performance" bodyClassName="p-0">
          <SimpleTable
            rows={data.yearly}
            columns={[
              { key: "year", label: "Year", render: (r) => `${r.year}${r.months < 12 ? ` (${r.months} mo)` : ""}` },
              { key: "revenue", label: "Revenue", right: true, render: (r) => formatINR(r.revenue) },
              { key: "transactions", label: "Bills", right: true, render: (r) => formatNumber(r.transactions) },
              { key: "growthPct", label: "Growth", right: true, render: (r) => pct(r.growthPct) },
            ]}
          />
          <p className="px-3 py-2 text-[11px] text-[#667085]">Growth is shown only between complete years.</p>
        </Card>
      </div>

      <Card title="Average transaction value by month">
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.monthly.slice(-24)}>
              <CartesianGrid vertical={false} stroke={CHART.grid} />
              <XAxis dataKey="month" tickFormatter={monthLabel} {...axisProps} />
              <YAxis tickFormatter={(v) => formatINR(v)} width={70} {...axisProps} />
              <Tooltip formatter={(v) => formatINR(v)} labelFormatter={monthLabel} />
              <Line dataKey="avgTransactionValue" name="Average transaction" stroke={CHART.primary} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Categories" bodyClassName="p-0">
          <SimpleTable
            rows={data.byCategory}
            columns={[
              { key: "category", label: "Category" },
              { key: "revenue", label: "Revenue", right: true, render: (r) => formatINR(r.revenue) },
              { key: "sharePct", label: "Share", right: true, render: (r) => `${r.sharePct}%` },
              { key: "margin", label: "Margin", right: true, render: (r) => (r.margin === null ? "—" : `${r.margin}%`) },
            ]}
          />
        </Card>
        <Card title="Top products" bodyClassName="p-0">
          <SimpleTable
            rows={data.topProducts.slice(0, 15)}
            columns={[
              { key: "name", label: "Product", render: (r) => <span title={r.sku}>{r.name}</span> },
              { key: "qty", label: "Qty", right: true, render: (r) => formatNumber(r.qty) },
              { key: "revenue", label: "Revenue", right: true, render: (r) => formatINR(r.revenue) },
              { key: "margin", label: "Margin", right: true, render: (r) => (r.margin === null ? "—" : `${r.margin}%`) },
            ]}
          />
        </Card>
      </div>

      <Card title="Month by month" bodyClassName="p-0">
        <SimpleTable
          rows={[...data.monthly].reverse().slice(0, 24)}
          columns={[
            { key: "month", label: "Month", render: (r) => monthLabel(r.month) },
            { key: "revenue", label: "Revenue", right: true, render: (r) => formatINR(r.revenue) },
            { key: "transactions", label: "Transactions", right: true, render: (r) => formatNumber(r.transactions) },
            { key: "avgTransactionValue", label: "Avg transaction", right: true, render: (r) => formatINR(r.avgTransactionValue) },
            { key: "momGrowthPct", label: "vs previous month", right: true, render: (r) => pct(r.momGrowthPct) },
            { key: "yoyGrowthPct", label: "vs same month last year", right: true, render: (r) => pct(r.yoyGrowthPct) },
          ]}
        />
      </Card>
    </div>
  );
}
