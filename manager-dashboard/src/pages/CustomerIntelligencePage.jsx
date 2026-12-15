import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, buttonSecondary } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, SimpleTable, axisProps } from "../components/analytics/AnalyticsUI";

export default function CustomerIntelligencePage() {
  const { data, loading, error, reload } = useAsyncData(() => apiService.getCustomerAnalytics(), []);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");

  const save = async () => {
    setSaving(true);
    setSaved("");
    try {
      const r = await apiService.refreshCustomerAnalytics();
      setSaved(r.status === "ready" ? `Segments saved on ${formatNumber(r.customers)} customer records.` : r.reason);
      await reload();
    } catch (err) {
      setSaved(err.message);
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <PageHeader
      title="Customer Intelligence"
      subtitle="Recency, frequency and spend (RFM), segments, clusters and lifetime value, from sales linked to customers."
      actions={data?.status === "ready" && <button type="button" className={buttonSecondary} disabled={saving} onClick={() => void save()}>{saving ? "Saving..." : "Save segments to customers"}</button>}
    />
  );
  if (loading && !data) return <LoadingState message="Profiling customers..." />;
  if (error) return <div className="space-y-4">{header}<Notice tone="error">{error}</Notice></div>;
  if (data?.status !== "ready") {
    return (
      <div className="space-y-4">
        {header}
        <DataRequired title="Customer data required" action="/dashboard/data-import/new?type=sales" actionLabel="Import sales with customers">
          {data?.reason} {data?.linkedInvoicePct !== undefined && `Currently ${data.linkedInvoicePct}% of invoices are linked to a customer.`}
        </DataRequired>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}
      {saved && <Notice>{saved}</Notice>}
      <p className="text-[11px] text-[#667085]">Measured as of the latest sale, {formatDateShort(data.asOf)}. {data.linkedInvoicePct}% of invoices are linked to a customer.</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Customers with purchases" value={formatNumber(data.customers)} />
        <Kpi label="Repeat customers" value={`${data.repeatRatePct}%`} />
        <Kpi label="Days between visits" value={data.avgDaysBetweenPurchases ?? "—"} hint="Average for repeat customers" />
        <Kpi label="Average lifetime spend" value={formatINR(data.avgHistoricalClv)} />
        <Kpi label="Expected next 12 months" value={formatINR(data.projected12mRevenue)} hint="From visit rate and recency" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Segments (RFM)">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.segments} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid horizontal={false} stroke={CHART.grid} />
                <XAxis type="number" {...axisProps} />
                <YAxis type="category" dataKey="segment" width={120} {...axisProps} />
                <Tooltip />
                <Bar dataKey="customers" name="Customers" fill={CHART.primary} radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Clusters" subtitle="k-means on recency, visits and spend" bodyClassName="p-0">
          <SimpleTable
            rows={data.clusters}
            columns={[
              { key: "label", label: "Cluster" },
              { key: "customers", label: "Customers", right: true, render: (r) => formatNumber(r.customers) },
              { key: "avgOrders", label: "Avg visits", right: true },
              { key: "avgRecencyDays", label: "Days since last", right: true },
              { key: "avgRevenue", label: "Avg spend", right: true, render: (r) => formatINR(r.avgRevenue) },
            ]}
          />
        </Card>
      </div>

      <Card title="Segment value" bodyClassName="p-0">
        <SimpleTable
          rows={data.segments}
          columns={[
            { key: "segment", label: "Segment" },
            { key: "customers", label: "Customers", right: true, render: (r) => formatNumber(r.customers) },
            { key: "revenue", label: "Revenue", right: true, render: (r) => formatINR(r.revenue) },
          ]}
        />
      </Card>

      <Card title="Top customers" bodyClassName="p-0">
        <SimpleTable
          rows={data.topCustomers.slice(0, 25)}
          columns={[
            { key: "name", label: "Customer", render: (r) => <Link className="font-medium text-[#18221D] hover:underline" to={`/customers/${r.customerId}`}>{r.name}</Link> },
            { key: "segment", label: "Segment" },
            { key: "rfm", label: "RFM", right: true },
            { key: "orders", label: "Visits", right: true },
            { key: "lastPurchase", label: "Last visit", render: (r) => formatDateShort(r.lastPurchase) },
            { key: "historicalClv", label: "Lifetime spend", right: true, render: (r) => formatINR(r.historicalClv) },
            { key: "projected12mValue", label: "Next 12 months", right: true, render: (r) => formatINR(r.projected12mValue) },
          ]}
        />
      </Card>
    </div>
  );
}
