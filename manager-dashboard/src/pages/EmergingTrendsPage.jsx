import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateShort, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton, inputClass } from "../components/ui/Form";
import { StatusBadge } from "../components/ui/StatusBadge";
import { CHART, DataRequired, Kpi, Segmented } from "../components/analytics/AnalyticsUI";

const TREND_LABEL = { emerging: "Emerging", new: "New demand", declining: "Declining", stable: "Stable" };
const TREND_TONE = { emerging: "green", new: "blue", declining: "red", stable: "slate" };

function Spark({ values, trend }) {
  const data = values.map((v, i) => ({ i, v }));
  return (
    <div className="h-8 w-24" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <Line dataKey="v" stroke={trend === "declining" ? CHART.danger : CHART.primary} strokeWidth={1.5} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Change({ value }) {
  if (value === null || value === undefined) return <span className="text-[#667085]">new</span>;
  return <span className={`font-semibold ${value > 0 ? "text-[#067647]" : value < 0 ? "text-[#B42318]" : "text-[#667085]"}`}>{value > 0 ? "+" : ""}{formatNumber(value)}%</span>;
}

export default function EmergingTrendsPage() {
  const [params, setParams] = useSearchParams();
  const windowDays = Number(params.get("window")) || 28;
  const level = params.get("level") || "product";
  const trend = params.get("trend") || "";
  const [page, setPage] = useState(1);
  const set = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    setParams(next, { replace: true });
    setPage(1);
  };

  const { data, loading, error } = useAsyncData(() => apiService.getMlTrends({ window: windowDays, level, trend, page, limit: 25 }), [windowDays, level, trend, page]);
  const s = data?.summary;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Emerging Trends"
        subtitle="Products and categories whose demand changed clearly between the last two periods of your sales. Small or random-looking changes are left out."
      />
      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data && <Skeleton className="h-40 w-full" />}
      {data?.status === "no_data" && (
        <DataRequired title="No sales yet" action="/products" actionLabel="Go to products">
          Trends are found by comparing recent sales with the period before. Record or import sales to see them.
        </DataRequired>
      )}
      {data?.status === "ready" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label="Level" options={[["product", "Products"], ["category", "Categories"]]} value={level} onChange={(v) => set({ level: v === "product" ? null : v })} />
            <Segmented label="Comparison window" options={[["14", "2 weeks"], ["28", "4 weeks"], ["56", "8 weeks"]]} value={String(windowDays)} onChange={(v) => set({ window: v === "28" ? null : v })} />
            <select className={`${inputClass} !w-auto py-1`} value={trend} onChange={(e) => set({ trend: e.target.value })} aria-label="Trend type">
              <option value="">All changes</option>
              <option value="emerging">Emerging</option>
              <option value="new">New demand</option>
              <option value="declining">Declining</option>
              <option value="stable">Stable</option>
            </select>
          </div>
          <p className="text-[11px] text-[#667085]">
            Last {windowDays} days ({formatDateShort(data.recentFrom)} – {formatDateShort(data.anchorDate)}) compared with the {windowDays} days before. Counted back from the last day with sales.
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Emerging" value={formatNumber(s.emerging)} hint={`Up ${data.rules.minChangePct}% or more`} />
            <Kpi label="New demand" value={formatNumber(s.new)} hint="No sales in the earlier period" />
            <Kpi label="Declining" value={formatNumber(s.declining)} hint={`Down ${data.rules.minChangePct}% or more`} />
            <Kpi label="Stable" value={formatNumber(s.stable)} hint={`of ${formatNumber(s.analysed)} ${level === "product" ? "products" : "categories"} analysed`} />
          </div>

          <Card title={level === "product" ? "Products" : "Categories"} bodyClassName="p-0">
            {data.items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-[#667085]">
                {trend ? "Nothing in this group." : "No clear changes in this period: demand is steady."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
                    <tr>
                      <th className="px-3 py-2 font-medium">{level === "product" ? "Product" : "Category"}</th>
                      <th className="px-3 py-2 font-medium">Trend</th>
                      <th className="px-3 py-2 text-right font-medium">Previous</th>
                      <th className="px-3 py-2 text-right font-medium">Recent</th>
                      <th className="px-3 py-2 text-right font-medium">Change</th>
                      <th className="px-3 py-2 font-medium">Weekly units</th>
                      <th className="px-3 py-2 font-medium">ML forecast, next 30 days</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {data.items.map((i) => (
                      <tr key={i.key}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-[#18221D]">{i.name}</div>
                          {i.category && <div className="text-[11px] text-[#667085]">{i.category}</div>}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge label={TREND_LABEL[i.trend]} tone={TREND_TONE[i.trend]} />
                        </td>
                        <td className="px-3 py-2 text-right">{formatNumber(i.previousUnits)}</td>
                        <td className="px-3 py-2 text-right">{formatNumber(i.recentUnits)} <span className="text-[#667085]">{i.unit}</span></td>
                        <td className="px-3 py-2 text-right"><Change value={i.changePct} /></td>
                        <td className="px-3 py-2"><Spark values={i.weekly} trend={i.trend} /></td>
                        <td className="px-3 py-2">
                          {i.forecastGrowthPct === null ? (
                            <span className="text-[#667085]">Not forecast</span>
                          ) : (
                            <Link to={`/forecasting?level=${level}&key=${encodeURIComponent(i.key)}`} className="hover:underline">
                              <Change value={i.forecastGrowthPct} />
                              {i.forecastAgrees === true && <span className="ml-1 text-[11px] text-[#667085]">continues</span>}
                              {i.forecastAgrees === false && <span className="ml-1 text-[11px] text-[#B54708]">expected to reverse</span>}
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.total > data.limit && <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />}
          </Card>
          <p className="text-[11px] text-[#667085]">
            A change is shown only when it is at least {data.rules.minChangePct}%, comes from at least {data.rules.minLines} sales, and is too large to be chance (z ≥ {data.rules.minZ} on the number of sales).
            {!data.forecastsAvailable && " Train the models on Demand Forecasting to see whether each trend is expected to continue."}
          </p>
        </>
      )}
    </div>
  );
}
