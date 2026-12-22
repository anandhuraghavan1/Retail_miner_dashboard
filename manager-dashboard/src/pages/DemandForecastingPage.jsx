import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton, inputClass } from "../components/ui/Form";
import { CHART, DataRequired, Kpi, axisProps } from "../components/analytics/AnalyticsUI";
import { MlStatusLine, MlTrainButton, useMlTraining } from "../components/analytics/MlStatus";

const HORIZONS = [7, 15, 30, 60, 90];
const MODELS = [
  ["auto", "Automatic best model"],
  ["arima", "ARIMA"],
  ["prophet", "Prophet"],
];
const MODEL_LABEL = { arima: "ARIMA", prophet: "Prophet", seasonal_naive: "Baseline: same day last week" };
const LEVELS = [
  ["store", "Whole store"],
  ["category", "By category"],
  ["product", "By product"],
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function Segmented({ options, value, onChange, label }) {
  return (
    <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-xs" role="group" aria-label={label}>
      {options.map(([k, l]) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(k)}
          aria-pressed={value === k}
          className={`rounded px-2.5 py-1 font-medium ${value === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085] hover:text-[#18221D]"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function fmtValue(v, unit) {
  if (v === null || v === undefined) return "—";
  return unit === "INR" ? formatINR(v) : `${formatNumber(Math.round(v))} ${unit || "units"}`;
}

function Growth({ value }) {
  if (value === null || value === undefined) return <span className="text-[#667085]">—</span>;
  const tone = value > 2 ? "text-[#067647]" : value < -2 ? "text-[#B42318]" : "text-[#667085]";
  return <span className={`font-medium ${tone}`}>{value > 0 ? "+" : ""}{value}%</span>;
}

function accuracyText(wape) {
  if (wape === null || wape === undefined) return "—";
  return `${Math.round(wape)}% error${wape <= 20 ? " (good)" : wape <= 40 ? " (fair)" : " (low)"}`;
}

export default function DemandForecastingPage() {
  const [params, setParams] = useSearchParams();
  const level = params.get("level") || "store";
  const horizon = Number(params.get("horizon")) || 30;
  const model = params.get("model") || "auto";
  const storeKey = params.get("measure") === "revenue" ? "__revenue__" : "__units__";
  const key = level === "store" ? storeKey : params.get("key") || "";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v === null || v === "" ? next.delete(k) : next.set(k, v));
    setParams(next, { replace: true });
  };

  const list = useAsyncData(
    () => (level === "store" ? Promise.resolve(null) : apiService.getMlForecast({ level, horizon, model, q: search, page, limit: 15 })),
    [level, horizon, model, search, page]
  );
  const selectedKey = key || list.data?.items?.find((i) => i.status === "ready")?.key || "";
  const detail = useAsyncData(
    () => (selectedKey ? apiService.getMlForecast({ level, key: selectedKey, horizon, model }) : Promise.resolve(null)),
    [level, selectedKey, horizon, model]
  );
  const training = useMlTraining({
    onFinished: () => {
      void list.reload();
      void detail.reload();
    },
  });

  const item = detail.data?.item;
  const noForecasts = training.status && !training.status.forecasts?.total;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Demand Forecasting"
        subtitle="Daily demand from ARIMA and Prophet, each tested on past days it had not seen. The more accurate model is recommended for every item."
        actions={<MlTrainButton training={training} />}
      />
      <MlStatusLine training={training} />

      {noForecasts && !training.active ? (
        <DataRequired title="No forecasts yet" action={null}>
          Forecasts need at least 8 weeks of daily sales with sales on 14 or more days. Once your sales history is in RetailMiner, press Train models. Training runs in the background; you can leave this page.
        </DataRequired>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label="Forecast level" options={LEVELS} value={level} onChange={(v) => { setPage(1); set({ level: v, key: null }); }} />
            {level === "store" && (
              <Segmented label="Measure" options={[["units", "Units"], ["revenue", "Revenue"]]} value={storeKey === "__revenue__" ? "revenue" : "units"} onChange={(v) => set({ measure: v === "units" ? null : v })} />
            )}
            <Segmented label="Forecast period" options={HORIZONS.map((h) => [String(h), `${h} days`])} value={String(horizon)} onChange={(v) => set({ horizon: v })} />
            <select className={`${inputClass} !w-auto py-1`} value={model} onChange={(e) => set({ model: e.target.value })} aria-label="Model">
              {MODELS.map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
          </div>

          <div className={level === "store" ? "" : "grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]"}>
            <div className="min-w-0 space-y-4">
              {detail.error && <Notice tone={detail.error.includes("Train") ? "info" : "error"}>{detail.error}</Notice>}
              {detail.loading && !item && <ForecastSkeleton />}
              {item && <ForecastDetail item={item} horizon={horizon} />}
              {!item && !detail.loading && !detail.error && level !== "store" && (
                <p className="rounded-md border border-dashed border-[#D0D5DD] bg-white px-4 py-8 text-center text-xs text-[#667085]">Choose an item from the list.</p>
              )}
            </div>

            {level !== "store" && (
              <Card
                title={level === "product" ? "Products" : "Categories"}
                subtitle={`Forecast for the next ${horizon} days`}
                bodyClassName="p-0"
                actions={<input className={`${inputClass} w-40 py-1`} placeholder="Search" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} />}
              >
                {list.error && <div className="p-3"><Notice tone="error">{list.error}</Notice></div>}
                {list.loading && !list.data ? (
                  <div className="space-y-2 p-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
                ) : (
                  <ul className="divide-y divide-[#E4E7EC]">
                    {(list.data?.items || []).map((r) => (
                      <li key={r.key}>
                        <button
                          type="button"
                          onClick={() => set({ key: r.key })}
                          className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-[#F5F6F8] ${r.key === selectedKey ? "bg-[#EAF2EC]" : ""}`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-[#18221D]">{r.name}</span>
                            <span className="text-[11px] text-[#667085]">{r.status === "ready" ? `${MODEL_LABEL[r.model]} • ${accuracyText(r.wape)}` : "Not enough history"}</span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block font-semibold text-[#18221D]">{r.status === "ready" ? formatNumber(Math.round(r.forecastTotal)) : "—"}</span>
                            <Growth value={r.growthPct} />
                          </span>
                        </button>
                      </li>
                    ))}
                    {list.data?.items?.length === 0 && <li className="px-3 py-6 text-center text-xs text-[#667085]">Nothing found.</li>}
                  </ul>
                )}
                {list.data?.total > list.data?.limit && (
                  <PaginationBar page={page} totalPages={Math.ceil(list.data.total / list.data.limit)} totalItems={list.data.total} onPageChange={setPage} />
                )}
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ForecastSkeleton() {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

function ForecastDetail({ item, horizon }) {
  if (item.status !== "ready") {
    return (
      <Card title={item.name} subtitle="Not enough history to forecast reliably">
        <p className="text-xs text-[#667085]">{item.reason}</p>
        {item.history?.length > 0 && (
          <p className="mt-2 text-[11px] text-[#667085]">History available: {item.historyDays} days, sales on {item.saleDays ?? "few"} of them.</p>
        )}
      </Card>
    );
  }

  const shownHistory = item.history.slice(-Math.max(60, horizon * 2));
  const data = [
    ...shownHistory.map((h) => ({ date: h.date, actual: h.value })),
    ...item.forecast.map((f) => ({ date: f.date, forecast: f.value, band: [f.lower, f.upper] })),
  ];
  // Join the lines at the boundary so the forecast visibly continues from the last actual day.
  if (shownHistory.length && data[shownHistory.length]) data[shownHistory.length - 1].forecast = shownHistory.at(-1).value;
  const unit = item.unit;
  const metricRows = ["arima", "prophet", "seasonal_naive"].filter((m) => item.metrics?.[m]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={`Forecast, next ${horizon} days`} value={fmtValue(item.forecastTotal, unit)} hint={`${unit === "INR" ? formatINR(item.forecastDaily) : formatNumber(Math.round(item.forecastDaily * 10) / 10)} per day on average`} />
        <Kpi
          label={`vs previous ${horizon} days`}
          value={<Growth value={item.periodGrowthPct} />}
          hint={item.previousPeriodTotal === null ? "Not enough recent history" : `Actual: ${fmtValue(item.previousPeriodTotal, unit)}`}
        />
        <Kpi label="Model used" value={MODEL_LABEL[item.model]} hint={item.model === item.recommendedModel ? "Recommended (most accurate)" : `Recommended: ${MODEL_LABEL[item.recommendedModel]}`} />
        <Kpi label="Backtest accuracy" value={accuracyText(item.wape)} hint={`${item.backtest?.folds} tests of ${item.backtest?.foldDays} days each`} />
      </div>

      <Card title={item.name} subtitle={`Actual sales and ${item.interval}% prediction range • data through ${formatDateShort(item.dataThrough)}`}>
        <div className="h-72" role="img" aria-label={`Actual and forecast ${unit === "INR" ? "revenue" : "demand"} for ${item.name}`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={CHART.grid} />
              <XAxis dataKey="date" tickFormatter={(d) => formatDateShort(d)} minTickGap={36} {...axisProps} />
              <YAxis width={56} tickFormatter={(v) => (unit === "INR" ? `₹${formatNumber(Math.round(v / 1000))}k` : formatNumber(v))} {...axisProps} />
              <Tooltip
                labelFormatter={(d) => formatDateShort(d)}
                formatter={(v, n) => [Array.isArray(v) ? `${fmtValue(v[0], unit)} – ${fmtValue(v[1], unit)}` : fmtValue(v, unit), n]}
              />
              <Area dataKey="band" name={`${item.interval}% range`} stroke="none" fill={CHART.muted} fillOpacity={0.55} isAnimationActive={false} />
              <Line dataKey="actual" name="Actual" stroke={CHART.axis} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              <Line dataKey="forecast" name="Forecast" stroke={CHART.primary} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              <ReferenceLine x={item.forecast[0]?.date} stroke={CHART.axis} strokeDasharray="2 3" label={{ value: "Forecast", position: "insideTopLeft", fontSize: 10, fill: CHART.axis }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-[#667085]">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#667085]" /> Actual (recorded sales)</span>
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed border-[#174D36]" /> Forecast</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-[#C9D6CE]" /> Likely range</span>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Model comparison" subtitle="Errors when forecasting past days the model had not seen" bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
                <tr>
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 text-right font-medium">MAE</th>
                  <th className="px-3 py-2 text-right font-medium">RMSE</th>
                  <th className="px-3 py-2 text-right font-medium">WAPE</th>
                  <th className="px-3 py-2 text-right font-medium">MAPE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {metricRows.map((m) => {
                  const r = item.metrics[m];
                  return (
                    <tr key={m} className={m === "seasonal_naive" ? "text-[#667085]" : ""}>
                      <td className="px-3 py-2">
                        {MODEL_LABEL[m]}
                        {m === item.recommendedModel && <span className="ml-1.5 rounded bg-[#EAF2EC] px-1.5 py-0.5 text-[10px] font-medium text-[#174D36]">Recommended</span>}
                      </td>
                      <td className="px-3 py-2 text-right">{r.mae ?? "—"}</td>
                      <td className="px-3 py-2 text-right">{r.rmse ?? "—"}</td>
                      <td className="px-3 py-2 text-right">{r.wape === null ? "—" : `${r.wape}%`}</td>
                      <td className="px-3 py-2 text-right">{r.mape === null || r.mape === undefined ? "—" : `${r.mape}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="border-t border-[#E4E7EC] px-3 py-2 text-[11px] text-[#667085]">
            WAPE is total error as a share of actual demand and is used to pick the model. MAPE is shown only when almost every day had sales.
            {item.modelErrors && ` Some models could not be fitted: ${Object.entries(item.modelErrors).map(([k, v]) => `${MODEL_LABEL[k] || k} (${v})`).join("; ")}.`}
          </p>
        </Card>

        <Seasonality s={item.seasonality} historyDays={item.historyDays} />
      </div>
    </div>
  );
}

function Seasonality({ s, historyDays }) {
  const weekly = s?.weekly;
  const yearly = s?.yearly;
  return (
    <Card title="Seasonal patterns" subtitle="Learned by Prophet from this item's history">
      {weekly ? (
        <>
          <p className="text-xs text-[#344054]">
            {weekly.strong
              ? `Demand follows a clear weekly pattern and peaks on ${DAYS[weekly.peakDay]}s.`
              : "Demand is fairly even across the week."}
          </p>
          <div className="mt-2 h-28">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekly.effectPct.map((v, i) => ({ day: DAYS[i], v }))}>
                <XAxis dataKey="day" {...axisProps} />
                <YAxis hide />
                <ReferenceLine y={0} stroke={CHART.grid} />
                <Tooltip formatter={(v) => [`${v > 0 ? "+" : ""}${v}% vs typical day`, "Effect"]} />
                <Bar dataKey="v" fill={CHART.secondary} radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <p className="text-xs text-[#667085]">Weekly patterns need at least 4 weeks of history.</p>
      )}
      <div className="mt-3 border-t border-[#E4E7EC] pt-2 text-xs text-[#344054]">
        {yearly ? (
          yearly.strong ? `Yearly season: demand is highest around ${MONTHS[yearly.peakMonth - 1]}.` : "No strong yearly season found."
        ) : (
          <span className="text-[#667085]">Yearly seasons and festival effects need a full year of history ({historyDays} days so far).</span>
        )}
        {s?.holidays?.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-[11px]">
            {s.holidays.map((h) => (
              <li key={h.name}>
                {h.name}: <Growth value={h.effectPct} /> on the day
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
