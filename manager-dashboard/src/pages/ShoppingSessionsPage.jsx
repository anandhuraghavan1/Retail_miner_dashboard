import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Eye, RefreshCw, Scale, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR, formatWeight } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { SimulationNotice } from "../components/ui/SimulationNotice";

const TABS = [
  { id: "All", label: "All Sessions" },
  { id: "Active", label: "Active" },
  { id: "Verification required", label: "Verification Required" },
  { id: "Payment pending", label: "Payment Pending" },
  { id: "Completed", label: "Completed" },
  { id: "Cancelled", label: "Cancelled" },
];

export default function ShoppingSessionsPage() {
  const { data: sessions, loading, reload } = useAsyncData(
    () => apiService.getShoppingSessions(),
    []
  );
  const { data: weightLogs, reload: reloadLogs } = useAsyncData(
    () => apiService.getWeightVerificationLogs(),
    []
  );

  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState("All");
  const [overrideNote, setOverrideNote] = useState("");
  const [resolvingId, setResolvingId] = useState(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (sessions || []).filter((s) => {
      const matchTab =
        activeTab === "All"
          ? true
          : activeTab === "Active"
            ? s.sessionStatus === "Shopping" || s.sessionStatus === "Ready for checkout"
            : s.sessionStatus === activeTab;
      const matchQ =
        !q ||
        s.sessionId.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.basketId.toLowerCase().includes(q);
      return matchTab && matchQ;
    });
  }, [sessions, search, activeTab]);

  const unresolvedWeights = (weightLogs || []).filter((w) => !w.resolved);

  const handleResolveMismatch = async (logId) => {
    setResolvingId(logId);
    try {
      await apiService.resolveWeightMismatch(
        logId,
        overrideNote.trim() || "Verified physical basket contents; authorized override"
      );
      setOverrideNote("");
      await Promise.all([reload(), reloadLogs()]);
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shopping Sessions"
        subtitle="Monitor the complete customer shopping lifecycle from Smart Basket pairing to weight verification and checkout"
        actions={
          <button
            type="button"
            onClick={() => void Promise.all([reload(), reloadLogs()])}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync Sessions
          </button>
        }
      />

      <SimulationNotice
        source="Simulated Socket.IO & ESP32 Session Stream"
        detail="Session states, scanned items, and HX711 weight deltas are synchronized in apiService until connected to the live Express + Socket.IO server."
      />

      {unresolvedWeights.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <Scale className="h-4 w-4 text-amber-700" />
            Unresolved Weight Verification Alerts ({unresolvedWeights.length})
          </div>
          <p className="mt-0.5 text-[11px] text-amber-800">
            Checkout is blocked while unresolved weight mismatches exist.
          </p>
          <div className="mt-3 space-y-2">
            {unresolvedWeights.map((w) => (
              <div
                key={w.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-200 bg-white p-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-[#18221D]">
                    {w.basketId} ({w.sessionId}) — {w.productName}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#667085]">
                    Expected: {w.expectedWeightGrams}g • Measured: {w.measuredChangeGrams}g •
                    Tolerance: ±{w.toleranceGrams}g • Diff:{" "}
                    <span className="font-semibold text-[#DC2626]">
                      +{w.weightDiffGrams}g
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={overrideNote}
                    onChange={(e) => setOverrideNote(e.target.value)}
                    placeholder="Audit note (e.g., sensor tare)"
                    className="h-7 rounded border border-[#E4E7EC] px-2 text-[11px]"
                  />
                  <button
                    type="button"
                    disabled={resolvingId === w.id}
                    onClick={() => handleResolveMismatch(w.id)}
                    className="h-7 rounded bg-[#174D36] px-3 text-[11px] font-medium text-white hover:bg-[#103B29] disabled:opacity-60"
                  >
                    {resolvingId === w.id ? "Authorizing..." : "Authorize Override"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E4E7EC] bg-white p-3">
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-xs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                activeTab === t.id
                  ? "bg-white text-[#174D36] shadow-xs"
                  : "text-[#667085] hover:text-[#18221D]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Session, Customer, Basket..."
            className="h-8 w-full rounded-md border border-[#E4E7EC] bg-[#F5F6F8] pr-3 pl-8 text-xs focus:border-[#174D36] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState message="Loading shopping sessions..." />
      ) : (
        <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                  <th className="px-4 py-2.5">Session / Basket</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Start Time</th>
                  <th className="px-4 py-2.5">Scanned / Bill</th>
                  <th className="px-4 py-2.5">Expected vs Measured</th>
                  <th className="px-4 py-2.5">Verification</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {filtered.map((s) => (
                  <tr key={s.sessionId} className="hover:bg-[#F5F6F8]">
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-semibold text-[#174D36]">
                        {s.sessionId}
                      </div>
                      <div className="font-mono text-[11px] text-[#667085]">
                        {s.basketId}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#18221D]">{s.customerName}</div>
                      <div className="font-mono text-[11px] text-[#667085]">
                        {s.customerId}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-[#667085]">
                      <div>{formatDateTime(s.startTime)}</div>
                      <div>{s.durationMinutes} min</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[#18221D]">
                        {formatINR(s.currentBillAmount)}
                      </div>
                      <div className="text-[11px] text-[#667085]">
                        {s.items.reduce((acc, i) => acc + i.qty, 0)} items
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">
                      <div>Exp: {formatWeight(s.expectedTotalWeight)}</div>
                      <div
                        className={
                          s.verificationStatus !== "Verified"
                            ? "font-semibold text-[#DC2626]"
                            : "text-[#667085]"
                        }
                      >
                        Act: {formatWeight(s.actualMeasuredWeight)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={s.verificationStatus}
                        tone={s.verificationStatus === "Verified" ? "green" : "amber"}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={s.sessionStatus}
                        tone={
                          s.sessionStatus === "Completed"
                            ? "green"
                            : s.sessionStatus === "Verification required"
                              ? "red"
                              : s.sessionStatus === "Ready for checkout"
                                ? "blue"
                                : "slate"
                        }
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/sessions/${s.sessionId}`}
                        className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18221D] hover:bg-[#EAF2EC]"
                      >
                        <Eye className="h-3 w-3 text-[#174D36]" />
                        View
                      </Link>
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
