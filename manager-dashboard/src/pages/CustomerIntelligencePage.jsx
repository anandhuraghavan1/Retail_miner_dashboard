import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { SimulationNotice } from "../components/ui/SimulationNotice";

const SEGMENT_COLORS = {
  Champions: "#174D36",
  "Loyal Regulars": "#15803d",
  "Promising Growth": "#22c55e",
  "At-Risk High Value": "#D97706",
  Dormant: "#94a3b8",
};

export default function CustomerIntelligencePage() {
  const { data: customers, loading } = useAsyncData(
    () => apiService.getCustomers(),
    []
  );

  const segments = useMemo(() => {
    const list = customers || [];
    if (list.length === 0) return [];
    const grouped = {};
    list.forEach((c) => {
      const seg = c.segment || "Other";
      if (!grouped[seg]) grouped[seg] = { count: 0, totalClv: 0 };
      grouped[seg].count += 1;
      grouped[seg].totalClv += c.predictedClv || 0;
    });
    return Object.entries(grouped).map(([name, info]) => ({
      name,
      count: info.count,
      avgClv: Math.round(info.totalClv / info.count),
      sharePct: Math.round((info.count / list.length) * 100),
      color: SEGMENT_COLORS[name] || "#64748b",
    }));
  }, [customers]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Intelligence & CLV Prediction"
        subtitle="K-Means customer clustering, RFM segmentation, purchase behaviour & predicted Customer Lifetime Value"
      />

      <SimulationNotice
        source="Simulated ML Clustering & CLV"
        detail="RFM scores, K-Means cluster assignments, and BG/NBD + Gamma-Gamma CLV predictions are simulated via apiService."
      />

      {loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-md border border-slate-200 bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Segment Distribution (Customer Share %)
              </h2>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={segments || []}
                      dataKey="sharePct"
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {(segments || []).map((seg) => (
                        <Cell key={seg.name} fill={seg.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => `${v}%`} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                {(segments || []).map((s) => (
                  <div key={s.name} className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-slate-700">
                      <span
                        className="h-2.5 w-2.5 rounded-xs"
                        style={{ backgroundColor: s.color }}
                      />
                      {s.name}
                    </span>
                    <span className="font-semibold">{s.sharePct}%</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-md border border-slate-200 bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Average Predicted CLV by Segment (INR)
              </h2>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={segments || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: "#64748b" }}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "#64748b" }}
                      tickFormatter={(v) => `₹${Math.round(v / 1000)}k`}
                    />
                    <Tooltip formatter={(v) => formatINR(v)} />
                    <Bar dataKey="avgClv" fill="#166534" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                RFM Analysis &amp; Predicted CLV Leaderboard
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase text-slate-500">
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Segment</th>
                    <th className="px-4 py-2.5">Recency (Days)</th>
                    <th className="px-4 py-2.5">Freq Score</th>
                    <th className="px-4 py-2.5">Monetary Score</th>
                    <th className="px-4 py-2.5 text-right">Avg Basket</th>
                    <th className="px-4 py-2.5 text-right">Predicted CLV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(customers || []).map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {c.name}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{c.segment}</td>
                      <td className="px-4 py-2.5 font-mono">{c.recencyDays}d</td>
                      <td className="px-4 py-2.5 font-mono">
                        {c.frequencyScore}/5
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {c.monetaryScore}/5
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {formatINR(c.avgBasketValue)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-emerald-800">
                        {formatINR(c.predictedClv)}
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
