import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function TransactionDetailsPage() {
  const { id } = useParams();
  const { data: txn, loading } = useAsyncData(
    () => apiService.getTransactionById(id),
    [id]
  );

  if (loading) return <LoadingState message="Loading digital receipt..." />;
  if (!txn) {
    return (
      <EmptyState
        title="Transaction not found"
        description={`No transaction record found for ${id}.`}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Digital Receipt — ${txn.id}`}
        subtitle={`${formatDateTime(txn.timestamp)} • Session ${txn.sessionId} • Basket ${txn.basketId}`}
        actions={
          <Link
            to="/transactions"
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Transactions
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-md border border-slate-200 bg-white p-4 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Purchased Products
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                  <th className="pb-2">Product</th>
                  <th className="pb-2">Qty</th>
                  <th className="pb-2">Unit Price</th>
                  <th className="pb-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {txn.items.map((item) => (
                  <tr key={item.sku}>
                    <td className="py-2.5">
                      <div className="font-medium text-slate-900">{item.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {item.sku}
                      </div>
                    </td>
                    <td className="py-2.5">{item.qty}</td>
                    <td className="py-2.5">{formatINR(item.price)}</td>
                    <td className="py-2.5 text-right font-semibold">
                      {formatINR(item.price * item.qty)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Payment &amp; Receipt Summary
          </h2>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Customer</span>
              <Link
                to={`/customers/${txn.customerId}`}
                className="font-medium text-emerald-800 hover:underline"
              >
                {txn.customerName}
              </Link>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Session</span>
              <Link
                to={`/sessions/${txn.sessionId}`}
                className="font-mono font-medium text-emerald-800 hover:underline"
              >
                {txn.sessionId}
              </Link>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Payment Method</span>
              <span className="font-medium text-slate-900">
                {txn.paymentMethod}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Gateway Ref</span>
              <span className="font-mono text-[11px] text-slate-700">
                {txn.gatewayRef}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Status</span>
              <StatusBadge
                label={txn.paymentStatus}
                tone={txn.paymentStatus === "Completed" ? "green" : "red"}
              />
            </div>
            <div className="my-2 border-t border-slate-100 pt-2" />
            <div className="flex justify-between">
              <span className="text-slate-500">Subtotal</span>
              <span>{formatINR(txn.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Discounts</span>
              <span className="text-emerald-700">-{formatINR(txn.discount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Applicable Tax (GST)</span>
              <span>{formatINR(txn.tax)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-900">
              <span>Final Amount</span>
              <span>{formatINR(txn.finalAmount)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
