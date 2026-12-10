import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function AlertsPage() {
  const { data: alerts, loading, reload } = useAsyncData(
    () => apiService.getAlerts(),
    []
  );
  const [severityFilter, setSeverityFilter] = useState("All");

  const filtered = (alerts || []).filter(
    (a) => severityFilter === "All" || a.severity === severityFilter
  );

  const handleResolve = async (id) => {
    await apiService.resolveAlert(id);
    await reload();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Alerts & Notifications"
        subtitle="Inventory threshold warnings, Smart Basket weight mismatches, and ML anomalies"
      />

      <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white p-3 text-xs">
        <span className="text-slate-500">Severity:</span>
        {["All", "Critical", "Warning", "Info"].map((sev) => (
          <button
            key={sev}
            type="button"
            onClick={() => setSeverityFilter(sev)}
            className={`rounded px-2.5 py-1 font-medium ${
              severityFilter === sev
                ? "bg-emerald-800 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {sev}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((al) => (
            <div
              key={al.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-4 text-xs"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusBadge
                    label={al.severity}
                    tone={
                      al.severity === "Critical"
                        ? "red"
                        : al.severity === "Warning"
                          ? "amber"
                          : "blue"
                    }
                  />
                  <span className="font-medium text-slate-500">
                    {al.category}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {formatDateTime(al.timestamp)}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900">
                  {al.title}
                </p>
                <p className="text-slate-600">{al.detail}</p>
              </div>

              <div>
                {al.resolved ? (
                  <span className="inline-flex items-center gap-1 text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" />
                    Resolved
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleResolve(al.id)}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Mark Resolved
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
