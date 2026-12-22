import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR, formatNumber } from "../utils/formatters";
import { PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, Segmented, axisProps } from "../components/analytics/AnalyticsUI";

const RANGES = [
  ["6", "6 months"],
  ["12", "12 months"],
  ["24", "24 months"],
];
const VIEWS = [
  ["retention", "% returning"],
  ["revenue", "Revenue"],
];

function shade(pct) {
  if (pct === undefined || pct === null) return "transparent";
  const t = Math.min(1, pct / 100);
  const mix = (a, b) => Math.round(a + (b - a) * Math.sqrt(t));
  return `rgb(${mix(245, 23)}, ${mix(246, 77)}, ${mix(248, 54)})`;
}

function monthName(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

export default function CohortAnalysisPage() {
  const [months, setMonths] = useState("12");
  const [view, setView] = useState("retention");
  const { data, loading, error } = useAsyncData(() => apiService.getCohorts({ months }), [months]);
  const ready = data?.status === "ready";
  const rows = ready ? data.cohorts.filter((c) => c.customers) : [];
  const second = data?.average?.[1];
  const third = data?.average?.[3];
  const maxRevenue = ready ? Math.max(1, ...rows.flatMap((r) => r.revenue)) : 1;

  return (
    <div className="space-y-4">
      <PageHeader title="Cohort Analysis" subtitle="Customers grouped by the month they first bought, and how many came back in each month after." />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Range" options={RANGES} value={months} onChange={setMonths} />
        <Segmented label="Show" options={VIEWS} value={view} onChange={setView} />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data && <Skeleton className="h-64 w-full" />}
      {data && !ready && (
        <DataRequired title="No customer-linked sales" action="/analytics/history" actionLabel="Import sales history">
          {data.reason}
        </DataRequired>
      )}

      {ready && (
        <>
          {data.linkedPct < 50 && (
            <Notice tone="warning">
              Only {data.linkedPct}% of sales are linked to a customer. Cohorts describe those customers only; walk-in sales without a phone or customer code are not included.
            </Notice>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="New customers" value={formatNumber(data.newCustomers)} hint={`First purchase in the ${data.months} months to ${monthName(data.lastMonth)}`} />
            <Kpi label="Came back next month" value={second ? `${second.retentionPct}%` : "—"} hint={second ? `Across ${formatNumber(second.customers)} customers` : "Needs two months of data"} />
            <Kpi label="Buying in month 3" value={third ? `${third.retentionPct}%` : "—"} hint={third ? `Three months after their first purchase (${formatNumber(third.customers)} customers)` : "Needs four months of data"} />
            <Kpi label="Sales linked to customers" value={`${data.linkedPct}%`} hint="Only these sales can be followed over time" />
          </div>

          <Card
            title={view === "retention" ? "Share of each cohort buying in each month" : "Revenue from each cohort by month"}
            subtitle="Month 0 is the month of the first purchase, so it is always 100%. Blank cells are months that have not happened yet."
            bodyClassName="p-0"
          >
            <div className="overflow-x-auto">
              <table className="rm-no-stack w-full min-w-[760px] text-center text-[11px]">
                <thead className="bg-[#F5F6F8] text-[#667085]">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">First bought</th>
                    <th className="px-2 py-2 text-right font-medium">Customers</th>
                    {Array.from({ length: Number(months) }, (_, k) => (
                      <th key={k} className="px-1 py-2 font-medium">M{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.cohort} className="border-t border-[#F0F1F3]">
                      <td className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-[#18221D]">{monthName(r.cohort)}</td>
                      <td className="px-2 py-1.5 text-right">{formatNumber(r.customers)}</td>
                      {Array.from({ length: Number(months) }, (_, k) => {
                        const pct = r.retention[k];
                        const rev = r.revenue[k];
                        const v = view === "retention" ? pct : rev === undefined ? undefined : (rev / maxRevenue) * 100;
                        return (
                          <td
                            key={k}
                            className={`px-1 py-1.5 ${v !== undefined && v > 55 ? "text-white" : "text-[#18221D]"}`}
                            style={{ background: shade(v) }}
                            title={pct === undefined ? "Not reached yet" : `${r.active[k]} of ${r.customers} customers bought, ${formatINR(rev)}`}
                          >
                            {pct === undefined ? "" : view === "retention" ? `${Math.round(pct)}%` : formatINR(rev)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Average retention curve" subtitle="Weighted by cohort size, using only cohorts that have reached each month">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.average.map((a) => ({ ...a, label: `M${a.month}` }))}>
                  <CartesianGrid vertical={false} stroke={CHART.grid} />
                  <XAxis dataKey="label" {...axisProps} />
                  <YAxis unit="%" width={40} domain={[0, 100]} {...axisProps} />
                  <Tooltip formatter={(v, n, p) => [`${v}% of ${formatNumber(p.payload.customers)} customers (${p.payload.cohorts} cohorts)`, "Bought that month"]} />
                  <Line type="monotone" dataKey="retentionPct" stroke={CHART.primary} strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
