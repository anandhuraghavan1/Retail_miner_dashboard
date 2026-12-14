import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, CreditCard, Scale } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR, formatWeight } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { SimulationNotice } from "../components/ui/SimulationNotice";

export default function ShoppingSessionDetailsPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { data: session, loading, reload } = useAsyncData(
    () => apiService.getShoppingSessionById(sessionId),
    [sessionId]
  );

  const [overrideNote, setOverrideNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading) return <LoadingState message="Loading session details..." />;
  if (!session) {
    return (
      <EmptyState
        title="Shopping session not found"
        description={`No active or historical session found for ${sessionId}.`}
      />
    );
  }

  const weightDiff = session.actualMeasuredWeight - session.expectedTotalWeight;
  const unresolvedLog = session.weightLogs?.find((w) => !w.resolved);

  const handleOverride = async () => {
    if (!unresolvedLog) return;
    setBusy(true);
    setError("");
    try {
      await apiService.resolveWeightMismatch(
        unresolvedLog.id,
        overrideNote.trim() || "Manager verified physical items"
      );
      setOverrideNote("");
      await reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSimulateCheckout = async () => {
    setBusy(true);
    setError("");
    try {
      const txn = await apiService.completeSimulatedCheckout(
        session.sessionId,
        "UPI"
      );
      navigate(`/transactions/${txn.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Shopping Session ${session.sessionId}`}
        subtitle={`Customer ${session.customerName} (${session.customerId}) • Basket ${session.basketId}`}
        actions={
          <Link
            to="/sessions"
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Sessions
          </Link>
        }
      />

      <SimulationNotice
        source="Simulated Shopping Session & Checkout Flow"
        detail="Production checkout, UPI signature verification, and single-pass inventory deduction are executed by the Express.js backend."
      />

      {error && (
        <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Session Status</div>
          <div className="mt-1.5">
            <StatusBadge
              label={session.sessionStatus}
              tone={
                session.sessionStatus === "Completed"
                  ? "green"
                  : session.sessionStatus === "Verification required"
                    ? "red"
                    : "blue"
              }
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Started {formatDateTime(session.startTime)}
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Current Bill</div>
          <div className="mt-1 text-lg font-semibold text-slate-900">
            {formatINR(session.currentBillAmount)}
          </div>
          <p className="text-[11px] text-slate-500">
            Payment: {session.paymentStatus}
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Expected vs Actual Weight</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              session.verificationStatus !== "Verified"
                ? "text-rose-700"
                : "text-emerald-800"
            }`}
          >
            {weightDiff >= 0 ? `+${weightDiff} g` : `${weightDiff} g`}
          </div>
          <p className="text-[11px] text-slate-500">
            Exp {formatWeight(session.expectedTotalWeight)} • Act{" "}
            {formatWeight(session.actualMeasuredWeight)}
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Verification Gate</div>
          <div className="mt-1.5">
            <StatusBadge
              label={session.verificationStatus}
              tone={session.verificationStatus === "Verified" ? "green" : "amber"}
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {session.verificationStatus === "Verified"
              ? "Eligible for self-checkout"
              : "Checkout blocked until resolved"}
          </p>
        </div>
      </div>

      {unresolvedLog && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-xs">
          <div className="flex items-center gap-2 font-semibold text-amber-900">
            <Scale className="h-4 w-4 text-amber-700" />
            Weight Mismatch Review Required ({unresolvedLog.productName})
          </div>
          <p className="mt-1 text-amber-800">
            Expected {unresolvedLog.expectedWeightGrams}g (±{unresolvedLog.toleranceGrams}g), measured{" "}
            {unresolvedLog.measuredChangeGrams}g (+{unresolvedLog.weightDiffGrams}g variance).
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={overrideNote}
              onChange={(e) => setOverrideNote(e.target.value)}
              placeholder="Reason for manager override..."
              className="h-8 w-64 rounded border border-slate-300 bg-white px-2.5 text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleOverride}
              className="h-8 rounded bg-[#114325] px-3 font-medium text-white hover:bg-emerald-900"
            >
              Authorize &amp; Unblock Checkout
            </button>
          </div>
        </div>
      )}

      <div className="rounded-md border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Scanned Products in Session
          </h2>
          {session.sessionStatus !== "Completed" && (
            <button
              type="button"
              disabled={busy || session.verificationStatus !== "Verified"}
              onClick={handleSimulateCheckout}
              className="inline-flex items-center gap-1.5 rounded bg-[#114325] px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CreditCard className="h-3.5 w-3.5" />
              Simulate Verified UPI Checkout
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                <th className="pb-2">Product</th>
                <th className="pb-2">Qty</th>
                <th className="pb-2">Expected Unit Weight</th>
                <th className="pb-2">Unit Price</th>
                <th className="pb-2 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {session.items.map((it) => (
                <tr key={it.sku}>
                  <td className="py-2.5">
                    <div className="font-medium text-slate-900">{it.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {it.sku}
                    </div>
                  </td>
                  <td className="py-2.5 font-mono">{it.qty}</td>
                  <td className="py-2.5 font-mono text-[11px]">
                    {formatWeight(it.expectedWeightGrams * it.qty)}
                  </td>
                  <td className="py-2.5">{formatINR(it.price)}</td>
                  <td className="py-2.5 text-right font-semibold">
                    {formatINR(it.price * it.qty)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {session.weightLogs && session.weightLogs.length > 0 && (
        <div className="rounded-md border border-slate-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Weight Verification Audit Log
          </h2>
          <div className="space-y-2 text-xs">
            {session.weightLogs.map((w) => (
              <div
                key={w.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 p-2.5"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-800">
                    {w.id}
                  </span>{" "}
                  — {w.productName} (Diff: {w.weightDiffGrams}g)
                  {w.resolutionNote && (
                    <div className="text-[11px] text-slate-500">
                      Note: {w.resolutionNote} • By {w.resolvedBy}
                    </div>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {w.result}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
