import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateShort, formatNumber } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, buttonPrimary, buttonSecondary, inputClass } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, SimpleTable, axisProps } from "../components/analytics/AnalyticsUI";

const METHOD_LABELS = {
  naive: "Last week",
  moving_average: "4-week moving average",
  exponential_smoothing: "Exponential smoothing",
  holt_damped: "Damped trend (Holt)",
  seasonal_naive: "Same week last year",
  croston: "Intermittent demand (Croston)",
};

function accuracyLabel(wape) {
  if (wape === null || wape === undefined) return "—";
  if (wape <= 20) return `Good (${wape}% error)`;
  if (wape <= 40) return `Fair (${wape}% error)`;
  return `Low (${wape}% error)`;
}

export default function DemandForecastingPage() {
  const [params, setParams] = useSearchParams();
  const { data: all, loading, error, reload } = useAsyncData(() => apiService.getDemandForecasts(), []);
  const [running, setRunning] = useState(null);
  const [runError, setRunError] = useState("");
  const [search, setSearch] = useState("");
  const stopRef = useRef(false);

  const forecasts = useMemo(() => (all || []).filter((f) => !f.isSimulated && f.status), [all]);
  const samples = (all || []).filter((f) => f.isSimulated).length;
  const ready = forecasts.filter((f) => f.status === "ready");
  const selectedSku = params.get("sku") || ready[0]?.sku;
  const selected = forecasts.find((f) => f.sku === selectedSku);

  const run = async () => {
    setRunError("");
    stopRef.current = false;
    let cursor = null;
    let processed = 0;
    setRunning({ processed: 0 });
    try {
      for (let i = 0; i < 2000 && !stopRef.current; i++) {
        const r = await apiService.runForecastBatch(cursor);
        processed += r.processed;
        cursor = r.nextCursor;
        setRunning({ processed });
        if (r.done) {
          if (!processed && r.reason) setRunError(r.reason);
          break;
        }
      }
      await reload();
    } catch (err) {
      setRunError(err.message);
    } finally {
      setRunning(null);
    }
  };

  if (loading && !all) return <LoadingState message="Loading forecasts..." />;

  const header = (
    <PageHeader
      title="Demand Forecasting"
      subtitle="Weekly demand per product. Several models are tested on your own past weeks and the most accurate one is used for each product."
      actions={
        <button type="button" className={buttonPrimary} disabled={Boolean(running)} onClick={() => void run()}>
          {running ? `Forecasting... ${formatNumber(running.processed)} products` : forecasts.length ? "Refresh forecasts" : "Generate forecasts"}
        </button>
      }
    />
  );

  const generatedAt = forecasts.reduce((m, f) => (f.generatedAt > m ? f.generatedAt : m), "");
  const dataThrough = forecasts[0]?.dataThrough;
  const wapes = ready.map((f) => f.accuracy?.wape).filter((v) => v !== null && v !== undefined);
  const medianWape = wapes.length ? [...wapes].sort((a, b) => a - b)[Math.floor(wapes.length / 2)] : null;

  const chartData = selected?.status === "ready"
    ? [
        ...(selected.history || []).slice(-26).map((h) => ({ week: h.week, actual: h.qty })),
        ...(selected.forecast || []).map((f) => ({ week: f.week, forecast: f.qty, band: [f.lower, f.upper] })),
      ]
    : [];

  const filtered = forecasts.filter((f) => !search || `${f.productName} ${f.sku}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-4">
      {header}
      {error && <Notice tone="error">{error}</Notice>}
      {runError && <Notice tone="error">{runError}</Notice>}
      {samples > 0 && !forecasts.length && (
        <Notice tone="warning">The {samples} forecasts shown before were sample data from RetailMiner 1.x. Generate forecasts to replace them with ones from your sales.</Notice>
      )}

      {!forecasts.length ? (
        <DataRequired title="No forecasts yet" action={null}>
          Forecasts are built from item-level sales history: at least 8 weeks, with sales in 4 or more of them. Import your sales history, then press Generate forecasts.
          <div className="mt-3"><Link to="/dashboard/business-migration" className="font-medium text-[#174D36] underline">Go to Business Migration</Link></div>
        </DataRequired>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Products forecast" value={formatNumber(ready.length)} hint={`${formatNumber(forecasts.length - ready.length)} with too little history`} />
            <Kpi label="Typical accuracy" value={medianWape === null ? "—" : `${medianWape}% error`} hint="Median WAPE in back-tests" />
            <Kpi label="Sales data through" value={dataThrough ? formatDateShort(dataThrough) : "—"} />
            <Kpi label="Last generated" value={generatedAt ? formatDateShort(generatedAt) : "—"} />
          </div>

          {selected && (
            <Card
              title={selected.productName}
              subtitle={selected.status === "ready" ? `${METHOD_LABELS[selected.method] || selected.method} • ${accuracyLabel(selected.accuracy?.wape)} over ${selected.accuracy?.folds} back-tests of ${selected.accuracy?.horizonWeeks} weeks` : selected.reason}
              actions={<Link className={buttonSecondary} to={`/inventory/planning`}>Inventory planning</Link>}
            >
              {selected.status === "ready" ? (
                <>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={chartData}>
                        <CartesianGrid vertical={false} stroke={CHART.grid} />
                        <XAxis dataKey="week" tickFormatter={(d) => formatDateShort(d)} minTickGap={30} {...axisProps} />
                        <YAxis width={50} {...axisProps} />
                        <Tooltip labelFormatter={(d) => `Week of ${formatDateShort(d)}`} formatter={(v, n) => [Array.isArray(v) ? `${v[0]} – ${v[1]}` : v, n]} />
                        <Area dataKey="band" name="80% range" stroke="none" fill={CHART.muted} fillOpacity={0.6} />
                        <Line dataKey="actual" name="Actual units" stroke={CHART.axis} strokeWidth={1.5} dot={false} />
                        <Line dataKey="forecast" name="Forecast units" stroke={CHART.primary} strokeWidth={2} dot={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                    <div><div className="text-[11px] text-[#667085]">Next 4 weeks</div><div className="font-semibold">{formatNumber(Math.round(selected.forecast.slice(0, 4).reduce((s, f) => s + f.qty, 0)))} {selected.unit || "units"}</div></div>
                    <div><div className="text-[11px] text-[#667085]">Per day</div><div className="font-semibold">{selected.avgDailyDemand}</div></div>
                    <div>
                      <div className="text-[11px] text-[#667085]">Monthly</div>
                      <div className="font-semibold">{(selected.monthlyForecast || []).slice(0, 3).map((m) => `${m.month.slice(5)}: ${Math.round(m.qty)}`).join(" • ")}</div>
                    </div>
                    <div><div className="text-[11px] text-[#667085]">Models compared</div><div className="font-semibold">{(selected.candidates || []).map((c) => `${METHOD_LABELS[c.method]?.split(" ")[0] || c.method} ${c.wape ?? "—"}%`).join(", ")}</div></div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#667085]">{selected.reason}</p>
              )}
            </Card>
          )}

          <Card
            title="All products"
            bodyClassName="p-0"
            actions={<input className={`${inputClass} w-56 py-1`} placeholder="Search product or SKU" value={search} onChange={(e) => setSearch(e.target.value)} />}
          >
            <SimpleTable
              rows={filtered.slice(0, 300)}
              columns={[
                {
                  key: "productName",
                  label: "Product",
                  render: (r) => (
                    <button type="button" className={`text-left font-medium hover:underline ${r.sku === selectedSku ? "text-[#174D36]" : "text-[#18221D]"}`} onClick={() => setParams({ sku: r.sku })}>
                      {r.productName}
                      <span className="block text-[11px] font-normal text-[#667085]">{r.sku}</span>
                    </button>
                  ),
                },
                { key: "historyWeeks", label: "History", right: true, render: (r) => `${r.historyWeeks} wk` },
                { key: "method", label: "Model", render: (r) => (r.status === "ready" ? METHOD_LABELS[r.method] || r.method : <span className="text-[#667085]">Not enough history</span>) },
                { key: "next4", label: "Next 4 weeks", right: true, render: (r) => (r.status === "ready" ? formatNumber(Math.round(r.forecast.slice(0, 4).reduce((s, f) => s + f.qty, 0))) : "—") },
                { key: "accuracy", label: "Accuracy", right: true, render: (r) => (r.status === "ready" ? accuracyLabel(r.accuracy?.wape) : "—") },
              ]}
            />
          </Card>
          <p className="text-[11px] text-[#667085]">
            Accuracy is WAPE: the total forecast error divided by total actual units, measured by forecasting past weeks the model had not seen.
          </p>
        </>
      )}
    </div>
  );
}
