import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR, formatNumber } from "../utils/formatters";
import { PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, OriginFilter, Segmented, axisProps } from "../components/analytics/AnalyticsUI";

const PERIODS = [
  ["30", "30 days"],
  ["90", "90 days"],
  ["180", "6 months"],
  ["365", "1 year"],
];
const METRICS = [
  ["revenue", "Revenue"],
  ["transactions", "Bills"],
];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function hourLabel(h) {
  const suffix = h < 12 ? "am" : "pm";
  const n = h % 12 === 0 ? 12 : h % 12;
  return `${n}${suffix}`;
}

/** Green scale from 0 (empty) to max. Empty cells stay light grey so gaps are visible. */
function shade(value, max) {
  if (!value || !max) return "#F5F6F8";
  const t = Math.sqrt(value / max); // square root keeps small values visible
  const mix = (a, b) => Math.round(a + (b - a) * t);
  return `rgb(${mix(234, 23)}, ${mix(242, 77)}, ${mix(236, 54)})`;
}

function HourGrid({ cells, metric }) {
  const hours = useMemo(() => {
    const used = cells.map((c) => c.hour);
    const lo = Math.min(...used);
    const hi = Math.max(...used);
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  }, [cells]);
  const byKey = new Map(cells.map((c) => [`${c.dow}-${c.hour}`, c]));
  const max = Math.max(...cells.map((c) => c[metric]));
  return (
    <div className="overflow-x-auto">
      <table className="rm-no-stack border-separate border-spacing-0.5 text-[10px]">
        <thead>
          <tr>
            <th />
            {hours.map((h) => (
              <th key={h} className="px-0.5 font-normal text-[#667085]">{hourLabel(h)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WEEKDAYS.map((d, i) => (
            <tr key={d}>
              <th className="pr-2 text-right font-normal text-[#667085]">{d}</th>
              {hours.map((h) => {
                const c = byKey.get(`${i + 1}-${h}`);
                const v = c?.[metric] || 0;
                return (
                  <td
                    key={h}
                    className="h-7 min-w-[34px] rounded-sm"
                    style={{ background: shade(v, max) }}
                    title={`${d} ${hourLabel(h)}: ${c ? `${formatINR(c.revenue)} from ${formatNumber(c.transactions)} bills` : "no sales"}`}
                  />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One square per day, weeks as columns (like a contribution calendar). */
function CalendarGrid({ calendar, from, to, metric }) {
  const byDay = new Map(calendar.map((d) => [d.date, d]));
  const max = Math.max(...calendar.map((d) => d[metric]));
  const start = new Date(`${from}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7)); // back to Monday
  const end = new Date(`${to}T00:00:00Z`);
  const weeks = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10)));
  }
  return (
    <div className="flex gap-1 overflow-x-auto">
      <div className="flex flex-col gap-0.5 pr-1 text-[10px] text-[#667085]">
        {WEEKDAYS.map((d) => <span key={d} className="h-3.5 leading-[14px]">{d}</span>)}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} className="flex flex-col gap-0.5">
          {week.map((day) => {
            const inRange = day >= from && day <= to;
            const row = byDay.get(day);
            return (
              <span
                key={day}
                className="h-3.5 w-3.5 rounded-sm"
                style={{ background: inRange ? shade(row?.[metric] || 0, max) : "transparent" }}
                title={inRange ? `${day}: ${row ? `${formatINR(row.revenue)} from ${formatNumber(row.transactions)} bills` : "no sales"}` : undefined}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default function SalesHeatmapPage() {
  const [days, setDays] = useState("90");
  const [metric, setMetric] = useState("revenue");
  const [origin, setOrigin] = useState("all");
  const { data, loading, error } = useAsyncData(() => apiService.getSalesHeatmap({ days, origin }), [days, origin]);
  const ready = data?.status === "ready";
  const avgKey = metric === "revenue" ? "avgRevenue" : "avgTransactions";

  return (
    <div className="space-y-4">
      <PageHeader title="Sales Heatmap" subtitle="When customers buy: by weekday and hour, and day by day. Use it to plan staff, deliveries and offers." />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Period" options={PERIODS} value={days} onChange={setDays} />
        <Segmented label="Measure" options={METRICS} value={metric} onChange={setMetric} />
        <OriginFilter value={origin} onChange={setOrigin} />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data && <Skeleton className="h-64 w-full" />}
      {data && !ready && <DataRequired title="No sales to show" action="/analytics/history" actionLabel="Import sales history">{data.reason}</DataRequired>}

      {ready && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Bills in period" value={formatNumber(data.transactions)} hint={`${data.from} to ${data.to}`} />
            <Kpi label="Busiest weekday" value={data.busiestDay.label} hint={`${formatINR(data.busiestDay.avgRevenue)} on an average ${data.busiestDay.label}`} />
            <Kpi label="Quietest weekday" value={data.quietestDay.label} hint={`${formatINR(data.quietestDay.avgRevenue)} on an average ${data.quietestDay.label}`} />
            <Kpi
              label="Peak hour"
              value={data.peak ? `${data.peak.label} ${hourLabel(data.peak.hour)}` : "Not available"}
              hint={data.peak ? `${formatINR(data.peak.revenue)} in the period` : "Sales were imported without times"}
            />
          </div>

          <Card title="By weekday and hour" subtitle={data.hasTimes ? "Darker means more sales. Hover a square for the numbers." : undefined}>
            {data.hasTimes ? (
              <HourGrid cells={data.cells} metric={metric} />
            ) : (
              <p className="text-xs text-[#667085]">
                Most sales in this period were imported with a date but no time, so hours cannot be shown. Sales recorded in RetailMiner, or imports with a time column, fill this in.
              </p>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card title={`Average ${metric === "revenue" ? "revenue" : "bills"} by weekday`} subtitle="Total divided by how many of that weekday the period had">
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.weekdays}>
                    <CartesianGrid vertical={false} stroke={CHART.grid} />
                    <XAxis dataKey="label" {...axisProps} />
                    <YAxis width={56} {...axisProps} tickFormatter={(v) => (metric === "revenue" ? formatINR(v) : formatNumber(v))} />
                    <Tooltip formatter={(v) => [metric === "revenue" ? formatINR(v) : formatNumber(v), "Average"]} />
                    <Bar dataKey={avgKey} fill={CHART.primary} radius={[2, 2, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Day by day" subtitle="Grey squares are days with no sales">
              <CalendarGrid calendar={data.calendar} from={data.from} to={data.to} metric={metric} />
            </Card>
          </div>
          <p className="text-[11px] text-[#667085]">The period ends on the last day with sales ({data.to}). Times are in the business&apos;s time zone. Cancelled sales and returns are excluded.</p>
        </>
      )}
    </div>
  );
}
