import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Sparkles } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { SimulationNotice } from "../components/ui/SimulationNotice";

const DEMO_BASKET_PREVIEWS = [
  {
    trigger: "Britannia 100% Whole Wheat Bread (400 g)",
    suggestions: [
      { name: "Amul Pasteurised Butter (500 g)", reason: "Breakfast pairing (Lift 2.61x)" },
      { name: "Kissan Mixed Fruit Jam (500 g)", reason: "Frequently bought together" },
    ],
  },
  {
    trigger: "Tata Tea Gold Leaf Tea (500 g)",
    suggestions: [
      { name: "Britannia Marie Gold Biscuits", reason: "Tea-time combo affinity" },
      { name: "Amul Taaza Toned Milk (1 L)", reason: "Daily beverage pairing" },
    ],
  },
  {
    trigger: "India Gate Classic Basmati Rice (5 kg)",
    suggestions: [
      { name: "Fortune Sunlite Cooking Oil (1 L)", reason: "Monthly staples bundle" },
      { name: "Tata Sampann Unpolished Toor Dal (1 kg)", reason: "Staple co-occurrence (Lift 2.34x)" },
    ],
  },
];

export default function RecommendationEnginePage() {
  const { data: rules, loading, reload } = useAsyncData(
    () => apiService.getRecommendationRules(),
    []
  );
  const [selectedTrigger, setSelectedTrigger] = useState(
    DEMO_BASKET_PREVIEWS[0].trigger
  );

  const activePreview =
    DEMO_BASKET_PREVIEWS.find((p) => p.trigger === selectedTrigger) ||
    DEMO_BASKET_PREVIEWS[0];

  const handleToggle = async (id) => {
    await apiService.toggleRecommendationRule(id);
    await reload();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Recommendation Engine"
        subtitle="Manage frequently bought together associations, basket-based suggestions, and purchase history rules"
      />

      <SimulationNotice
        source="Demonstration ML Recommendations"
        detail="Example supermarket associations and conversion metrics are demonstration data until the Python Apriori/Collaborative Filtering service is connected."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Interactive Recommendation Preview */}
        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#174D36]" />
            <h2 className="text-sm font-semibold text-[#18221D]">
              Recommendation Preview (Smart Basket Simulator)
            </h2>
          </div>
          <label className="mb-1.5 block text-xs text-[#667085]">
            Select scanned basket product:
          </label>
          <select
            value={selectedTrigger}
            onChange={(e) => setSelectedTrigger(e.target.value)}
            className="h-9 w-full rounded-md border border-[#E4E7EC] bg-[#F5F6F8] px-3 text-xs text-[#18221D]"
          >
            {DEMO_BASKET_PREVIEWS.map((p) => (
              <option key={p.trigger} value={p.trigger}>
                {p.trigger}
              </option>
            ))}
          </select>

          <div className="mt-4 space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
              Suggested to Customer Website &amp; Smart Basket
            </div>
            {activePreview.suggestions.map((s) => (
              <div
                key={s.name}
                className="flex items-center justify-between rounded border border-[#E4E7EC] bg-[#EAF2EC]/50 px-3 py-2 text-xs"
              >
                <span className="font-medium text-[#18221D]">{s.name}</span>
                <span className="text-[11px] text-[#174D36]">{s.reason}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Rule Conversion Chart */}
        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#18221D]">
            Recommendation Conversion Rate (%)
          </h2>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rules || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
                <XAxis dataKey="id" tick={{ fontSize: 11, fill: "#667085" }} />
                <YAxis
                  tick={{ fontSize: 11, fill: "#667085" }}
                  tickFormatter={(v) => `${v}%`}
                />
                <Tooltip formatter={(v) => `${v}%`} />
                <Bar
                  dataKey="conversionRate"
                  name="Conversion %"
                  fill="#174D36"
                  radius={[3, 3, 0, 0]}
                  barSize={34}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase text-[#667085]">
                  <th className="px-4 py-2.5">Rule</th>
                  <th className="px-4 py-2.5">Trigger &amp; Recommendation</th>
                  <th className="px-4 py-2.5">Reason</th>
                  <th className="px-4 py-2.5">Support / Lift</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {(rules || []).map((r) => (
                  <tr key={r.id} className="hover:bg-[#F5F6F8]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#18221D]">
                      {r.id}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-medium text-[#18221D]">
                        {r.antecedent}
                      </span>{" "}
                      <span className="text-[#667085]">→</span>{" "}
                      <span className="font-medium text-[#174D36]">
                        {r.consequent}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-[#667085]">
                      {r.reason}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">
                      {r.support} / <strong>{r.lift}x</strong>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={r.status}
                        tone={r.status === "Active" ? "green" : "slate"}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggle(r.id)}
                        className="rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18221D] hover:bg-[#EAF2EC]"
                      >
                        {r.status === "Active" ? "Pause" : "Activate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
