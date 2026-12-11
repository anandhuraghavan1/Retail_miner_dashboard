import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";

export default function TrendAnalyticsPage() {
  const { data, loading } = useAsyncData(
    () => apiService.getTrendAnalytics(),
    []
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Trend Analytics"
        subtitle="Derived from MongoDB completed transactions, hourly checkout volume & SKU velocity"
      />

      {loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-[#18221D]">
              Hourly Completed Revenue (INR)
            </h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.hourlyTrends || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
                  <XAxis dataKey="hour" tick={{ fontSize: 11, fill: "#667085" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#667085" }} />
                  <Tooltip formatter={(v) => formatINR(v)} />
                  <Bar
                    dataKey="revenue"
                    name="Revenue"
                    fill="#174D36"
                    radius={[3, 3, 0, 0]}
                    barSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-[#18221D]">
                Fast-Moving Products
              </h2>
              <div className="divide-y divide-[#E4E7EC] text-xs">
                {(data?.fastMoving || []).map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-medium text-[#18221D]">{p.name}</div>
                      <div className="text-[11px] text-[#667085]">{p.category}</div>
                    </div>
                    <span className="font-semibold text-[#174D36]">
                      {p.soldQty} sold
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-[#18221D]">
                Slow-Moving Products
              </h2>
              <div className="divide-y divide-[#E4E7EC] text-xs">
                {(data?.slowMoving || []).map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-medium text-[#18221D]">{p.name}</div>
                      <div className="text-[11px] text-[#667085]">{p.category}</div>
                    </div>
                    <span className="font-mono text-[#667085]">
                      {p.stock} in stock
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
