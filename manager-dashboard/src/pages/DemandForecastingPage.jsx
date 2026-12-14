import { useEffect, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { SimulationNotice } from "../components/ui/SimulationNotice";

export default function DemandForecastingPage() {
  const { data: forecasts, loading } = useAsyncData(
    () => apiService.getDemandForecasts(),
    []
  );
  const [selectedSku, setSelectedSku] = useState("");
  const [model, setModel] = useState("Prophet");
  const [horizonDays, setHorizonDays] = useState("10");

  useEffect(() => {
    if (forecasts?.length && !selectedSku) {
      setSelectedSku(forecasts[0].sku);
    }
  }, [forecasts, selectedSku]);

  const forecast =
    (forecasts || []).find((f) => f.sku === selectedSku) || forecasts?.[0];

  const metrics = forecast?.metrics?.[model] || { mae: "—", rmse: "—" };
  const expectedDemand = (forecast?.series || [])
    .filter((pt) => pt.actual === null)
    .reduce(
      (sum, pt) => sum + (model === "Prophet" ? pt.prophet : pt.arima),
      0
    );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Demand Forecasting (ARIMA & Prophet)"
        subtitle="MongoDB-backed demand prediction, stock depletion ETA, and reorder recommendations"
      />

      <SimulationNotice
        source="MongoDB Forecast Records (Demo ML)"
        detail="Forecast series and MAE/RMSE metrics are stored in MongoDB (demandforecasts) and will be refreshed by the Python ARIMA / Prophet service."
      />

      <div className="flex flex-wrap items-center gap-3 rounded-md border border-[#E4E7EC] bg-white p-3 text-xs">
        <div className="flex min-w-0 max-w-full items-center">
          <label className="mr-2 shrink-0 font-medium text-[#667085]">Product:</label>
          <select
            value={selectedSku}
            onChange={(e) => setSelectedSku(e.target.value)}
            className="h-8 min-w-0 max-w-full flex-1 rounded border border-[#E4E7EC] bg-white px-2.5 text-xs"
          >
            {(forecasts || []).map((opt) => (
              <option key={opt.sku} value={opt.sku}>
                {opt.productName} ({opt.category})
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 max-w-full items-center">
          <label className="mr-2 shrink-0 font-medium text-[#667085]">Model:</label>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="h-8 min-w-0 max-w-full flex-1 rounded border border-[#E4E7EC] bg-white px-2.5 text-xs"
          >
            <option value="Prophet">Prophet</option>
            <option value="ARIMA">ARIMA</option>
          </select>
        </div>

        <div className="flex min-w-0 max-w-full items-center">
          <label className="mr-2 shrink-0 font-medium text-[#667085]">
            Forecast Period:
          </label>
          <select
            value={horizonDays}
            onChange={(e) => setHorizonDays(e.target.value)}
            className="h-8 min-w-0 max-w-full flex-1 rounded border border-[#E4E7EC] bg-white px-2.5 text-xs"
          >
            <option value="7">Next 7 Days</option>
            <option value="10">Next 10 Days</option>
            <option value="14">Next 14 Days</option>
          </select>
        </div>
      </div>

      {loading || !forecast ? (
        <LoadingState />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
              <div className="text-xs text-[#667085]">
                Predicted Demand ({horizonDays}d)
              </div>
              <div className="mt-1 text-xl font-semibold text-[#18221D]">
                {expectedDemand} units
              </div>
              <div className="text-[11px] text-[#667085]">Model: {model}</div>
            </div>

            <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
              <div className="text-xs text-[#667085]">
                Expected Stock Depletion
              </div>
              <div className="mt-1 text-xl font-semibold text-[#D97706]">
                {forecast.predictedDepletionDays} days
              </div>
              <div className="text-[11px] text-[#667085]">
                Current stock: {forecast.currentStock} units
              </div>
            </div>

            <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
              <div className="text-xs text-[#667085]">
                Suggested Reorder Qty
              </div>
              <div className="mt-1 text-xl font-semibold text-[#174D36]">
                +{forecast.recommendedOrderQty} units
              </div>
              <div className="text-[11px] text-[#667085]">
                Prevents projected stockout
              </div>
            </div>

            <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
              <div className="text-xs text-[#667085]">
                Evaluation Metrics ({model})
              </div>
              <div className="mt-1 text-sm font-semibold text-[#18221D]">
                MAE {metrics.mae} • RMSE {metrics.rmse}
              </div>
              <div className="text-[11px] text-[#667085]">
                Backtest error (units/day)
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-[#18221D]">
              Historical vs {model} Forecast — {forecast.productName}
            </h2>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={forecast.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#667085" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#667085" }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    name="Historical Actual"
                    stroke="#18221D"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey={model === "Prophet" ? "prophet" : "arima"}
                    name={`${model} Forecast`}
                    stroke="#174D36"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                  />
                  <Line
                    type="monotone"
                    dataKey="upper"
                    name="Upper Interval"
                    stroke="#86efac"
                    strokeWidth={1}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="lower"
                    name="Lower Interval"
                    stroke="#86efac"
                    strokeWidth={1}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
            <div className="border-b border-[#E4E7EC] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#18221D]">
                Product-Wise Forecast Summary
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase text-[#667085]">
                    <th className="px-4 py-2.5">SKU</th>
                    <th className="px-4 py-2.5">Product</th>
                    <th className="px-4 py-2.5">Current Stock</th>
                    <th className="px-4 py-2.5">Depletion ETA</th>
                    <th className="px-4 py-2.5">Suggested Reorder</th>
                    <th className="px-4 py-2.5">Prophet MAE / RMSE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC]">
                  {(forecasts || []).map((item) => (
                    <tr key={item.sku} className="hover:bg-[#F5F6F8]">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#174D36]">
                        {item.sku}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[#18221D]">
                        {item.productName}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{item.currentStock}</td>
                      <td className="px-4 py-2.5 font-semibold text-[#D97706]">
                        {item.predictedDepletionDays} days
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-[#174D36]">
                        +{item.recommendedOrderQty} units
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#667085]">
                        {item.metrics?.Prophet?.mae} / {item.metrics?.Prophet?.rmse}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
