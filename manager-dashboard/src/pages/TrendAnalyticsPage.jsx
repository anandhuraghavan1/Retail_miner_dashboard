import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { Card, Notice } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, OriginFilter, SimpleTable, axisProps, pct } from "../components/analytics/AnalyticsUI";

export default function TrendAnalyticsPage() {
  const [origin, setOrigin] = useState("all");
  const { data, loading, error } = useAsyncData(() => apiService.getTrendInsights({ origin }), [origin]);

  const header = (
    <PageHeader
      title="Trend Analytics"
      subtitle="Sales patterns, seasonality, peaks and unusual days, from your own history."
      actions={<OriginFilter value={origin} onChange={setOrigin} />}
    />
  );
  if (loading && !data) return <LoadingState message="Finding trends..." />;
  if (error) return <div className="space-y-4">{header}<Notice tone="error">{error}</Notice></div>;
  if (!data?.hasData) {
    return (
      <div className="space-y-4">
        {header}
        <DataRequired title="No sales history yet">Trends need dated sales. Import your sales history to see patterns from day one.</DataRequired>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="History analysed" value={`${formatNumber(data.period.days)} days`} hint={`${formatDateShort(data.period.from)} – ${formatDateShort(data.period.to)}`} />
        <Kpi label="Busiest weekday" value={data.peaks.weekday || "—"} />
        <Kpi label="Peak hours" value={data.hasTimeOfDay ? data.peaks.hours.join(", ") : "—"} hint={data.hasTimeOfDay ? null : "Your records have dates without times"} />
        <Kpi label="Days without sales" value={formatNumber(data.period.daysWithoutSales)} />
      </div>

      <Card title="Daily revenue" subtitle="Last 180 days of your history">
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.daily}>
              <CartesianGrid vertical={false} stroke={CHART.grid} />
              <XAxis dataKey="date" tickFormatter={(d) => formatDateShort(d)} minTickGap={40} {...axisProps} />
              <YAxis tickFormatter={(v) => formatINR(v)} width={80} {...axisProps} />
              <Tooltip formatter={(v) => formatINR(v)} labelFormatter={(d) => formatDateShort(d)} />
              <Line dataKey="revenue" name="Revenue" stroke={CHART.primary} strokeWidth={1.5} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Weekday pattern" subtitle="Average revenue per calendar day">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.weekday}>
                <CartesianGrid vertical={false} stroke={CHART.grid} />
                <XAxis dataKey="weekday" {...axisProps} />
                <YAxis tickFormatter={(v) => formatINR(v)} width={70} {...axisProps} />
                <Tooltip formatter={(v) => formatINR(v)} />
                <Bar dataKey="avgRevenue" name="Average revenue" fill={CHART.primary} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title={data.hasTimeOfDay ? "Time of day" : "Seasonality by month"}>
          {data.hasTimeOfDay ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.hourly}>
                  <CartesianGrid vertical={false} stroke={CHART.grid} />
                  <XAxis dataKey="hour" interval={2} {...axisProps} />
                  <YAxis tickFormatter={(v) => formatINR(v)} width={70} {...axisProps} />
                  <Tooltip formatter={(v) => formatINR(v)} />
                  <Bar dataKey="revenue" name="Revenue" fill={CHART.secondary} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : data.seasonality ? (
            <SeasonalityChart data={data.seasonality} />
          ) : (
            <p className="py-10 text-center text-xs text-[#667085]">Monthly seasonality needs at least a full year of history.</p>
          )}
        </Card>
      </div>

      {data.hasTimeOfDay && data.seasonality && (
        <Card title="Seasonality by month" subtitle="1.0 is an average month; 1.2 means 20% above average per day">
          <SeasonalityChart data={data.seasonality} />
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Rising products" subtitle="Units in the last 28 days vs the 28 days before" bodyClassName="p-0">
          <SimpleTable
            rows={data.rising.filter((r) => r.changePct > 0)}
            empty="Needs at least 8 weeks of history."
            columns={[
              { key: "name", label: "Product" },
              { key: "last28", label: "Last 28 d", right: true },
              { key: "previous28", label: "Before", right: true },
              { key: "changePct", label: "Change", right: true, render: (r) => <span className="text-[#174D36]">{pct(r.changePct)}</span> },
            ]}
          />
        </Card>
        <Card title="Declining products" bodyClassName="p-0">
          <SimpleTable
            rows={data.declining.filter((r) => r.changePct < 0)}
            empty="No declining products."
            columns={[
              { key: "name", label: "Product" },
              { key: "last28", label: "Last 28 d", right: true },
              { key: "previous28", label: "Before", right: true },
              { key: "changePct", label: "Change", right: true, render: (r) => <span className="text-[#B42318]">{pct(r.changePct)}</span> },
            ]}
          />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Category growth" subtitle="Last 90 days vs the 90 days before" bodyClassName="p-0">
          <SimpleTable
            rows={data.categoryGrowth}
            columns={[
              { key: "category", label: "Category" },
              { key: "last90", label: "Last 90 d", right: true, render: (r) => formatINR(r.last90) },
              { key: "previous90", label: "Before", right: true, render: (r) => formatINR(r.previous90) },
              { key: "growthPct", label: "Growth", right: true, render: (r) => pct(r.growthPct) },
            ]}
          />
        </Card>
        <Card title="Unusual days" subtitle="Revenue far from the usual level for the previous 4 weeks" bodyClassName="p-0">
          <SimpleTable
            rows={data.anomalies}
            empty="No unusual days found."
            columns={[
              { key: "date", label: "Date", render: (r) => formatDateShort(r.date) },
              { key: "kind", label: "Type", render: (r) => (r.kind === "spike" ? "Spike" : "Drop") },
              { key: "revenue", label: "Revenue", right: true, render: (r) => formatINR(r.revenue) },
              { key: "expected", label: "Usual", right: true, render: (r) => formatINR(r.expected) },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

function SeasonalityChart({ data }) {
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="month" {...axisProps} />
          <YAxis domain={[0, "auto"]} width={40} {...axisProps} />
          <Tooltip />
          <Bar dataKey="index" name="Seasonal index" fill={CHART.primary} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
