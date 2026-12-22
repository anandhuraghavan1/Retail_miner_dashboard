import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { formatDateTime, formatINR, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton, buttonPrimary, buttonSecondary, inputClass } from "../components/ui/Form";
import { StatusBadge } from "../components/ui/StatusBadge";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { Segmented } from "../components/analytics/AnalyticsUI";

const STATUS_TONE = { Draft: "amber", Approved: "blue", Received: "green", Cancelled: "slate", Dispatched: "slate" };
const SOURCE_LABEL = { reorder_alert: "Reorder alert", forecast: "Inventory planning", manual: "Manual", import: "Imported" };

export default function PurchaseOrdersPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") || "";
  const openPo = params.get("po");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsyncData(() => apiService.listPurchaseOrders({ status, page, limit: 20 }), [status, page]);
  const counts = data?.counts || {};

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchase Orders"
        subtitle="Draft orders from reorder alerts and the stock pages. A draft is only placed after approval, and stock increases only when the goods are received."
      />
      {error && <Notice tone="error">{error}</Notice>}
      <Segmented
        label="Status"
        options={[["", `All (${Object.values(counts).reduce((a, b) => a + b, 0)})`], ...["Draft", "Approved", "Received", "Cancelled"].map((s) => [s, `${s} (${counts[s] || 0})`])]}
        value={status}
        onChange={(v) => { setPage(1); setParams(v ? { status: v } : {}, { replace: true }); }}
      />
      {loading && !data ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Card bodyClassName="p-0">
          {data?.items.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-[#667085]">
              No purchase orders{status ? ` with status ${status.toLowerCase()}` : ""}. Create drafts from <Link to="/inventory/reorder-alerts" className="text-[#174D36] hover:underline">Reorder Alerts</Link>.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Order</th>
                    <th className="px-3 py-2 font-medium">Supplier</th>
                    <th className="px-3 py-2 font-medium">Products</th>
                    <th className="px-3 py-2 text-right font-medium">Value</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC]">
                  {data?.items.map((po) => (
                    <tr key={po.poNumber} className={`cursor-pointer hover:bg-[#F5F6F8] ${openPo === po.poNumber ? "bg-[#EAF2EC]" : ""}`} onClick={() => setParams({ ...(status ? { status } : {}), po: po.poNumber }, { replace: true })}>
                      <td className="px-3 py-2 font-mono font-semibold text-[#174D36]">{po.poNumber}</td>
                      <td className="px-3 py-2">{po.supplierName || <span className="text-[#667085]">No supplier</span>}</td>
                      <td className="px-3 py-2">{po.lines?.length ? (po.lines.length === 1 ? `${po.lines[0].productName} × ${formatNumber(po.lines[0].qty)}` : `${po.lines.length} products`) : `${po.productName} × ${formatNumber(po.orderQty)}`}</td>
                      <td className="px-3 py-2 text-right">{po.totalAmount === null || po.totalAmount === undefined ? "—" : formatINR(po.totalAmount)}</td>
                      <td className="px-3 py-2"><StatusBadge label={po.status === "Dispatched" ? "Received (1.x)" : po.status} tone={STATUS_TONE[po.status]} /></td>
                      <td className="px-3 py-2 text-[11px] text-[#667085]">{formatDateTime(po.createdAt)}<div>{SOURCE_LABEL[po.source] || po.source}{po.createdBy ? ` • ${po.createdBy}` : ""}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data?.total > data?.limit && <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />}
        </Card>
      )}
      {openPo && <OrderPanel poNumber={openPo} onClose={() => setParams(status ? { status } : {}, { replace: true })} onChanged={reload} />}
    </div>
  );
}

function OrderPanel({ poNumber, onClose, onChanged }) {
  const { can } = useAuth();
  const { data: po, error, reload, setData } = useAsyncData(() => apiService.getPurchaseOrder(poNumber), [poNumber]);
  const [edits, setEdits] = useState({});
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  useEffect(() => setEdits({}), [poNumber]);

  const act = async (fn, ok) => {
    setBusy(true);
    setMessage(null);
    try {
      const updated = await fn();
      setData(updated);
      setEdits({});
      setMessage({ tone: "success", text: ok });
      onChanged();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
      await reload();
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const ACTIONS = {
    approve: { title: "Approve this purchase order?", text: "Approving places the order: its quantities count as incoming stock in reorder alerts. Stock itself changes only when you mark it received.", label: "Approve order", done: "Order approved." },
    receive: { title: "Mark goods as received?", text: "Every line is added to stock now and recorded in Stock Movement History. This cannot be undone here.", label: "Receive into stock", done: "Goods received and added to stock." },
    cancel: { title: "Cancel this purchase order?", text: "The order will not be placed. Linked reorder alerts open again if stock is still low.", label: "Cancel order", done: "Order cancelled.", danger: true },
  };
  const lines = po?.lines?.length ? po.lines : po ? [{ sku: po.sku, productName: po.productName, qty: po.orderQty }] : [];
  const editable = po?.status === "Draft" && can("inventory.manage") && po.lines?.length;

  return (
    <Card
      title={`Purchase order ${poNumber}`}
      subtitle={po ? `${po.supplierName || "No supplier"} • ${po.status}` : ""}
      actions={<button type="button" className={buttonSecondary} onClick={onClose}>Close</button>}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone={message.tone} className="mb-3">{message.text}</Notice>}
      {po && (
        <div className="space-y-3">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-[#667085]">
              <tr>
                <th className="py-1.5 font-medium">Product</th>
                <th className="py-1.5 text-right font-medium">Quantity</th>
                <th className="py-1.5 text-right font-medium">Unit cost</th>
                <th className="py-1.5 text-right font-medium">Line total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {lines.map((l) => (
                <tr key={l.sku}>
                  <td className="py-1.5">{l.productName}<div className="text-[11px] text-[#667085]">{l.sku}</div></td>
                  <td className="py-1.5 text-right">
                    {editable ? (
                      <input type="number" min="0" className={`${inputClass} !w-24 py-1 text-right`} value={edits[l.sku] ?? l.qty} onChange={(e) => setEdits((p) => ({ ...p, [l.sku]: e.target.value }))} aria-label={`Quantity for ${l.productName}`} />
                    ) : (
                      `${formatNumber(l.qty)} ${l.unit || ""}`
                    )}
                  </td>
                  <td className="py-1.5 text-right">{l.unitCost === null || l.unitCost === undefined ? "—" : formatINR(l.unitCost, 2)}</td>
                  <td className="py-1.5 text-right">{l.lineTotal === null || l.lineTotal === undefined ? "—" : formatINR(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {po.totalAmount === null && <p className="text-[11px] text-[#667085]">Some products have no cost price, so the order value is incomplete.</p>}
          <div className="grid gap-1 text-[11px] text-[#667085] sm:grid-cols-2">
            {po.createdBy && <span>Created by {po.createdBy}, {formatDateTime(po.createdAt)}</span>}
            {po.approvedAt && <span>Approved by {po.approvedBy}, {formatDateTime(po.approvedAt)}</span>}
            {po.receivedDate && <span>Received{po.receivedBy ? ` by ${po.receivedBy}` : ""}, {formatDateTime(po.receivedDate)}</span>}
            {po.cancelledAt && <span>Cancelled by {po.cancelledBy}, {formatDateTime(po.cancelledAt)}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {editable && Object.keys(edits).length > 0 && (
              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => act(() => apiService.updatePurchaseOrderLines(poNumber, Object.entries(edits).map(([sku, qty]) => ({ sku, qty: Number(qty) }))), "Quantities saved.")}>
                Save quantities
              </button>
            )}
            {po.status === "Draft" && can("purchasing.approve") && (
              <button type="button" className={buttonPrimary} disabled={busy || Object.keys(edits).length > 0} onClick={() => setConfirm("approve")}>Approve</button>
            )}
            {po.status === "Draft" && !can("purchasing.approve") && <span className="self-center text-[11px] text-[#667085]">Waiting for approval by a manager.</span>}
            {po.status === "Approved" && can("inventory.manage") && (
              <button type="button" className={buttonPrimary} disabled={busy} onClick={() => setConfirm("receive")}>Mark received</button>
            )}
            {["Draft", "Approved"].includes(po.status) && can("inventory.manage") && (
              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => setConfirm("cancel")}>Cancel order</button>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm ? ACTIONS[confirm].title : ""}
        description={confirm ? ACTIONS[confirm].text : ""}
        confirmLabel={confirm ? ACTIONS[confirm].label : ""}
        danger={confirm ? ACTIONS[confirm].danger : false}
        onCancel={() => setConfirm(null)}
        onConfirm={() => act(() => apiService.purchaseOrderAction(poNumber, confirm), ACTIONS[confirm].done)}
      />
    </Card>
  );
}
