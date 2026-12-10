import { Sparkles } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";

const AIInsights = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const insights = data?.aiInsights || [];

  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-800" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Actionable AI &amp; Data Mining Insights
            </h2>
            <p className="text-[11px] text-slate-500">
              Simulated Prophet, Apriori &amp; RFM clustering recommendations
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        {insights.map((ins) => (
          <div
            key={ins.id}
            className="rounded border border-slate-200 bg-slate-50/70 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                {ins.tag}
              </span>
              <span className="text-[11px] font-semibold text-slate-700">
                {ins.impact}
              </span>
            </div>
            <p className="mt-1.5 text-xs font-semibold text-slate-900">
              {ins.title}
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
              {ins.description}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};

export default AIInsights;
