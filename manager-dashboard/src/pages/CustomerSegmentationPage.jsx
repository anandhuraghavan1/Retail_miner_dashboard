import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { formatINR, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, axisProps } from "../components/analytics/AnalyticsUI";
import { MlStatusLine, MlTrainButton, useMlTraining } from "../components/analytics/MlStatus";

function silhouetteText(s) {
  if (s >= 0.5) return "clearly separated";
  if (s >= 0.25) return "reasonably separated";
  return "overlapping";
}

export default function CustomerSegmentationPage() {
  const { can } = useAuth();
  const [cluster, setCluster] = useState("");
  const [rfmSegment, setRfmSegment] = useState("");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsyncData(
    () => apiService.getCustomerSegments({ cluster, rfmSegment, page, limit: 20 }),
    [cluster, rfmSegment, page]
  );
  const training = useMlTraining({ type: "customers", onFinished: () => void reload() });
  const seg = data?.segmentation;
  const notTrained = error && /not been trained/i.test(error);
  const pick = (c, r) => {
    setCluster(c);
    setRfmSegment(r);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Segmentation"
        subtitle="Customers grouped by how recently, how often and how much they buy (RFM), using K-Means clustering on your own sales."
        actions={<MlTrainButton training={training} />}
      />
      <MlStatusLine training={training} />
      {error && !notTrained && <Notice tone="error">{error}</Notice>}
      {loading && !data && !error && <Skeleton className="h-40 w-full" />}

      {notTrained && !training.active && (
        <DataRequired title="No segments yet">
          Segments need sales linked to at least 20 customers (a customer phone or code on each bill or imported sale). Press Train models; it runs in the background.
        </DataRequired>
      )}

      {data && seg?.status !== "ready" && (
        <DataRequired title="Not enough customer data">{seg?.reason || "Segmentation could not be run on this data."}</DataRequired>
      )}

      {data && seg?.status === "ready" && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Customers analysed" value={formatNumber(data.customers)} hint={`Sales up to ${data.asOf}`} />
            <Kpi label="Segments found" value={seg.k} hint="Best of 2–8 groups tried" />
            <Kpi label="Separation (silhouette)" value={seg.silhouette} hint={`Groups are ${silhouetteText(seg.silhouette)}`} />
            <Kpi label="Typical customer" value={`${formatNumber(Math.round(seg.overallMedians.orders))} visits`} hint={`${formatINR(seg.overallMedians.revenue)} spent, last seen ${formatNumber(Math.round(seg.overallMedians.recencyDays))} days before the latest sale`} />
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {seg.clusters.map((c) => (
              <button
                key={c.cluster}
                type="button"
                onClick={() => pick(cluster === c.name ? "" : c.name, "")}
                aria-pressed={cluster === c.name}
                className={`rounded-md border bg-white p-3 text-left transition hover:border-[#174D36] ${cluster === c.name ? "border-[#174D36] ring-1 ring-[#174D36]" : "border-[#E4E7EC]"}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#18221D]">{c.name}</h3>
                  <span className="text-[11px] text-[#667085]">{formatNumber(c.customers)} customers</span>
                </div>
                <p className="mt-1 text-[11px] text-[#667085]">{c.advice}</p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <div><dt className="text-[10px] text-[#667085]">Last visit</dt><dd className="font-medium">{formatNumber(Math.round(c.medians.recencyDays))} days ago</dd></div>
                  <div><dt className="text-[10px] text-[#667085]">Visits</dt><dd className="font-medium">{formatNumber(c.medians.orders)}</dd></div>
                  <div><dt className="text-[10px] text-[#667085]">Spent</dt><dd className="font-medium">{formatINR(c.medians.revenue)}</dd></div>
                </dl>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#EEF0F3]" title={`${c.revenueShare}% of revenue`}>
                  <div className="h-full rounded-full bg-[#174D36]" style={{ width: `${c.revenueShare}%` }} />
                </div>
                <p className="mt-1 text-[10px] text-[#667085]">{c.revenueShare}% of customer revenue • medians shown</p>
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card title="RFM segments" subtitle="Rule-based groups from 1–5 scores for recency, frequency and spend">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.rfmSegments} layout="vertical" margin={{ left: 24 }}>
                    <CartesianGrid horizontal={false} stroke={CHART.grid} />
                    <XAxis type="number" {...axisProps} />
                    <YAxis type="category" dataKey="segment" width={110} {...axisProps} />
                    <Tooltip formatter={(v, n) => [n === "customers" ? formatNumber(v) : formatINR(v), n === "customers" ? "Customers" : "Revenue"]} />
                    <Bar dataKey="customers" fill={CHART.primary} radius={[0, 2, 2, 0]} isAnimationActive={false} onClick={(d) => pick("", d.segment)} cursor="pointer" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="How the number of segments was chosen" subtitle="Silhouette score for each number of groups: higher means more distinct groups">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={Object.entries(seg.silhouetteByK).map(([k, v]) => ({ k: `${k} groups`, v, best: Number(k) === seg.k }))}>
                    <CartesianGrid vertical={false} stroke={CHART.grid} />
                    <XAxis dataKey="k" {...axisProps} />
                    <YAxis domain={[0, 1]} width={32} {...axisProps} />
                    <Tooltip formatter={(v) => [v, "Silhouette"]} />
                    <Bar dataKey="v" isAnimationActive={false} radius={[2, 2, 0, 0]} fill={CHART.muted} shape={(p) => <rect x={p.x} y={p.y} width={p.width} height={p.height} fill={p.payload.best ? CHART.primary : CHART.muted} rx={2} />} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card
            title={cluster || rfmSegment || "All customers"}
            subtitle="Highest spending first"
            bodyClassName="p-0"
            actions={(cluster || rfmSegment) && <button type="button" className="text-xs text-[#174D36] hover:underline" onClick={() => pick("", "")}>Show all</button>}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium">Segment</th>
                    <th className="px-3 py-2 font-medium">RFM</th>
                    <th className="px-3 py-2 text-right font-medium">Last visit</th>
                    <th className="px-3 py-2 text-right font-medium">Visits</th>
                    <th className="px-3 py-2 text-right font-medium">Spent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC]">
                  {data.items.map((c) => (
                    <tr key={c.customerId}>
                      <td className="px-3 py-2">
                        {can("customers.view") ? (
                          <Link to={`/customers/${c.customerId}`} className="font-medium text-[#18221D] hover:underline">{c.name || c.customerId}</Link>
                        ) : (
                          <span className="font-mono text-[11px]">{c.customerId}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{c.clusterName}</td>
                      <td className="px-3 py-2"><span className="font-mono">{c.r}{c.f}{c.m}</span> <span className="text-[#667085]">{c.rfmSegment}</span></td>
                      <td className="px-3 py-2 text-right">{formatNumber(c.recencyDays)} days ago</td>
                      <td className="px-3 py-2 text-right">{formatNumber(c.orders)}</td>
                      <td className="px-3 py-2 text-right">{formatINR(c.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.total > data.limit && <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />}
          </Card>
          <p className="text-[11px] text-[#667085]">
            Features: days since last visit, number of visit days and total spent, log-scaled and standardised before K-Means. Visits on the same day count once. &quot;Last visit&quot; is counted back from the last day with customer-linked sales ({data.asOf}).
          </p>
        </>
      )}
    </div>
  );
}
