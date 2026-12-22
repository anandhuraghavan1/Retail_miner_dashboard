import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { formatINR, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, Segmented, axisProps } from "../components/analytics/AnalyticsUI";
import { MlStatusLine, MlTrainButton, useMlTraining } from "../components/analytics/MlStatus";

const HORIZON_LABEL = { "3m": "3 months", "6m": "6 months", "12m": "12 months" };
const ACTIVITY_LABEL = { 0: "Probably lapsed (<25%)", 0.25: "Unlikely (25–50%)", 0.5: "Likely (50–75%)", 0.75: "Very likely (75%+)" };

export default function CustomerClvPage() {
  const { can } = useAuth();
  const [horizon, setHorizon] = useState("12m");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsyncData(() => apiService.getCustomerClv({ horizon, page, limit: 20 }), [horizon, page]);
  const training = useMlTraining({ type: "customers", onFinished: () => void reload() });
  const clv = data?.clv;
  const notTrained = error && /not been trained/i.test(error);
  const isProfit = data?.valueBasis === "margin";
  const valueWord = isProfit ? "expected gross profit" : "expected revenue";
  const v = clv?.validation;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Lifetime Value"
        subtitle="What each customer is expected to be worth over the coming months, from how often they buy, how much they spend and whether they still seem active."
        actions={<MlTrainButton training={training} />}
      />
      <MlStatusLine training={training} />
      {error && !notTrained && <Notice tone="error">{error}</Notice>}
      {loading && !data && !error && <Skeleton className="h-40 w-full" />}

      {notTrained && !training.active && (
        <DataRequired title="No customer value predictions yet">
          CLV needs sales linked to at least 50 customers, with at least 20 of them buying on more than one day. Press Train models; it runs in the background.
        </DataRequired>
      )}
      {data && clv?.status !== "ready" && (
        <DataRequired title="Not enough repeat purchase data">{clv?.reason || "The CLV models could not be fitted on this data."}</DataRequired>
      )}

      {data && clv?.status === "ready" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label="Horizon" options={Object.entries(HORIZON_LABEL)} value={horizon} onChange={(h) => { setHorizon(h); setPage(1); }} />
            <span className="text-[11px] text-[#667085]">
              {isProfit
                ? `Values are gross profit at your ${data.marginPct}% margin (cost prices known for ${Math.round(data.marginCoverage * 100)}% of sales).`
                : "Values are expected revenue: cost prices are missing for too many products to show profit."}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label={`Total, next ${HORIZON_LABEL[horizon]}`} value={formatINR(data.totalValue)} hint={`${valueWord} from ${formatNumber(data.customers)} customers`} />
            <Kpi label="Average per customer" value={formatINR(data.customers ? data.totalValue / data.customers : 0)} hint={valueWord} />
            <Kpi label="Still active (average)" value={`${Math.round(clv.avgPAlive * 100)}%`} hint="Probability a customer has not lapsed" />
            <Kpi
              label="Model check"
              value={v?.totalErrorPct === null || v?.totalErrorPct === undefined ? "Not available" : `${v.totalErrorPct}% off`}
              hint={v?.totalErrorPct !== undefined && v?.totalErrorPct !== null ? `Predicted ${formatNumber(v.predictedPurchases)} vs ${formatNumber(v.actualPurchases)} actual purchases in the last ${v.holdoutDays} days` : "Needs 6+ months of history"}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Where the value is" subtitle="Share of expected value by tenth of customers, most valuable first">
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.distribution.map((d) => ({ ...d, label: `Top ${d.decile * 10}%` }))}>
                    <CartesianGrid vertical={false} stroke={CHART.grid} />
                    <XAxis dataKey="label" {...axisProps} interval={0} angle={-30} textAnchor="end" height={44} />
                    <YAxis unit="%" width={40} {...axisProps} />
                    <Tooltip formatter={(val, n, p) => [`${val}% (${formatINR(p.payload.value)}, ${formatNumber(p.payload.customers)} customers)`, "Share of value"]} />
                    <Bar dataKey="sharePct" fill={CHART.primary} radius={[2, 2, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Are customers still active?" subtitle="Probability each customer will buy again, from the BG/NBD model">
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.activity.filter((a) => a.from !== "other").map((a) => ({ ...a, label: ACTIVITY_LABEL[a.from] }))} layout="vertical" margin={{ left: 40 }}>
                    <CartesianGrid horizontal={false} stroke={CHART.grid} />
                    <XAxis type="number" {...axisProps} />
                    <YAxis type="category" dataKey="label" width={140} {...axisProps} />
                    <Tooltip formatter={(val, n, p) => [`${formatNumber(val)} customers, ${formatINR(p.payload.value)} expected`, "Customers"]} />
                    <Bar dataKey="customers" fill={CHART.secondary} radius={[0, 2, 2, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card title="Most valuable customers" subtitle={`Ranked by ${valueWord} over the next ${HORIZON_LABEL[horizon]}`} bodyClassName="p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium">Segment</th>
                    <th className="px-3 py-2 text-right font-medium">Spent so far</th>
                    <th className="px-3 py-2 text-right font-medium">Still active</th>
                    <th className="px-3 py-2 text-right font-medium">Expected visits</th>
                    <th className="px-3 py-2 text-right font-medium">Spend per visit</th>
                    <th className="px-3 py-2 text-right font-medium">Expected value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC]">
                  {data.items.map((c) => (
                    <tr key={c.customerId}>
                      <td className="px-3 py-2">
                        {can("customers.view") ? (
                          <Link to={`/customers/${c.customerId}/lifetime`} className="font-medium text-[#18221D] hover:underline">{c.name || c.customerId}</Link>
                        ) : (
                          <span className="font-mono text-[11px]">{c.customerId}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[#344054]">{c.clusterName || "—"}</td>
                      <td className="px-3 py-2 text-right">{formatINR(c.revenue)}</td>
                      <td className="px-3 py-2 text-right">{c.pAlive === null ? "—" : `${Math.round(c.pAlive * 100)}%`}</td>
                      <td className="px-3 py-2 text-right">{c.purchases === null ? "—" : formatNumber(Math.round(c.purchases * 10) / 10)}</td>
                      <td className="px-3 py-2 text-right">{c.expectedSpend === null ? "—" : formatINR(c.expectedSpend)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{c.value === null ? "—" : formatINR(c.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.total > data.limit && <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />}
          </Card>

          <p className="text-[11px] text-[#667085]">
            Models: BG/NBD for how often each customer buys and whether they are still active, Gamma-Gamma for spend per visit (PyMC-Marketing, maximum a posteriori fit on {formatNumber(clv.repeatCustomers)} repeat customers).
            Expected value = expected visits × expected spend per visit{isProfit ? " × margin" : ""}, without discounting. Visits on the same day count once.
            {clv.frequencySpendCorrelation !== null && Math.abs(clv.frequencySpendCorrelation) > 0.3 && ` Note: visit frequency and spend are correlated (${clv.frequencySpendCorrelation}), so spend estimates are less reliable.`}
          </p>
        </>
      )}
    </div>
  );
}
