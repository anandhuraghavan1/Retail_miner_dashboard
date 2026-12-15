import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, buttonPrimary, buttonSecondary, inputClass } from "../components/ui/Form";
import { downloadCsv } from "../utils/importFile";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";

const STATUS = {
  out_of_stock: ["Out of stock", "bg-rose-50 text-[#B42318]"],
  critical: ["Below safety stock", "bg-rose-50 text-[#B42318]"],
  reorder: ["Reorder now", "bg-amber-50 text-[#B54708]"],
  overstock: ["Overstock", "bg-[#F5F6F8] text-[#344054]"],
  slow_moving: ["No recent demand", "bg-[#F5F6F8] text-[#344054]"],
  healthy: ["Healthy", "bg-[#EAF2EC] text-[#174D36]"],
  no_demand: ["No demand", "bg-[#F5F6F8] text-[#667085]"],
  stock_unknown: ["Stock unknown", "bg-[#F5F6F8] text-[#667085]"],
  insufficient_history: ["Not enough history", "bg-[#F5F6F8] text-[#667085]"],
};

const FILTERS = [
  ["action", "Needs ordering"],
  ["overstock", "Overstock & slow"],
  ["all", "All products"],
];

export default function InventoryPlanningPage() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useAsyncData(() => apiService.getInventoryPlanning(), []);
  const [filter, setFilter] = useState("action");
  const [qty, setQty] = useState({});
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const rows = useMemo(() => {
    const all = data?.rows || [];
    if (filter === "action") return all.filter((r) => r.recommendedQty > 0);
    if (filter === "overstock") return all.filter((r) => r.status === "overstock" || r.status === "slow_moving");
    return all;
  }, [data, filter]);

  if (loading) return <LoadingState message="Calculating stock cover..." />;

  if (data?.status === "no_forecast") {
    return (
      <div className="space-y-4">
        <PageHeader title="Inventory Planning" subtitle="Reorder advice from your demand forecasts and current stock." />
        <EmptyState title="No forecasts yet" description="Generate demand forecasts from your sales history first." />
        <div className="flex justify-center"><Link to="/forecasting" className={buttonPrimary}>Go to Demand Forecasting</Link></div>
      </div>
    );
  }

  const s = data?.summary || {};
  const qtyFor = (r) => (qty[r.sku] !== undefined ? qty[r.sku] : r.recommendedQty);
  const toggle = (sku) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(sku)) next.delete(sku);
      else next.add(sku);
      return next;
    });

  const createDrafts = async () => {
    const lines = rows.filter((r) => selected.has(r.sku)).map((r) => ({ sku: r.sku, qty: Number(qtyFor(r)) })).filter((l) => l.qty > 0);
    if (!lines.length) return;
    setBusy(true);
    setMessage(null);
    try {
      const orders = await apiService.createDraftPurchaseOrders(lines);
      setMessage({ tone: "success", text: `Created ${orders.length} draft purchase order(s): ${orders.map((o) => o.poNumber).join(", ")}. Nothing has been sent to suppliers and stock is unchanged.` });
      setSelected(new Set());
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () =>
    downloadCsv("inventory-plan.csv", [
      ["SKU", "Product", "Status", "Stock", "Avg daily demand", "Cover (days)", "Stock-out date", "Safety stock", "Reorder point", "Suggested qty", "Unit cost", "Value"],
      ...rows.map((r) => [r.sku, r.name, STATUS[r.status]?.[0] || r.status, r.stock ?? "", r.avgDailyDemand ?? "", r.coverageDays ?? "", r.stockoutDate ? formatDateShort(r.stockoutDate) : "", r.safetyStock ?? "", r.reorderPoint ?? "", r.recommendedQty ?? "", r.unitCost ?? "", r.purchaseValue ?? ""]),
    ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory Planning"
        subtitle={`Reorder advice from demand forecasts, at a ${data?.serviceLevelPct || 95}% service level. Suggestions become draft purchase orders only when you choose.`}
        actions={
          <>
            <button type="button" className={buttonSecondary} onClick={exportCsv} disabled={!rows.length}>Export CSV</button>
            <button type="button" className={buttonSecondary} onClick={() => void reload()}>Recalculate</button>
          </>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {!data?.stockKnown && (
        <Notice tone="warning">
          Current stock has not been imported, so stock cover, stock-out dates and order quantities are not shown. Forecasts are still available.{" "}
          <Link className="font-medium underline" to="/dashboard/data-import/new?type=opening_inventory">Import current stock</Link>
        </Notice>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      {data?.stockKnown && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Out of stock", s.outOfStock],
            ["Below safety stock", s.critical],
            ["Reorder now", s.reorder],
            ["Overstock", s.overstock],
            ["No recent demand", s.slowMoving],
            ["Suggested purchases", s.purchaseValue ? `${formatINR(s.purchaseValue)}${s.purchaseValueComplete ? "" : "+"}` : "—"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-md border border-[#E4E7EC] bg-white px-3 py-2">
              <div className="text-[11px] text-[#667085]">{k}</div>
              <div className="text-base font-semibold text-[#18221D]">{typeof v === "number" ? formatNumber(v) : v}</div>
            </div>
          ))}
        </div>
      )}

      <Card
        bodyClassName="p-0"
        title="Products"
        subtitle={data?.stockKnown ? `Lead time is ${data.defaultLeadTimeDays} days where the supplier has none recorded.` : undefined}
        actions={
          <>
            <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]">
              {FILTERS.map(([k, l]) => (
                <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded px-2 py-0.5 font-medium ${filter === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085]"}`}>
                  {l}
                </button>
              ))}
            </div>
            {can("inventory.manage") && data?.stockKnown && (
              <button type="button" className={buttonPrimary} disabled={busy || selected.size === 0} onClick={() => void createDrafts()}>
                {busy ? "Creating..." : `Create draft PO (${selected.size})`}
              </button>
            )}
          </>
        }
      >
        {!rows.length ? (
          <p className="px-4 py-8 text-center text-xs text-[#667085]">{filter === "action" ? "Nothing needs ordering right now." : "No products in this view."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium text-[#667085]">
                  {data?.stockKnown && can("inventory.manage") && <th className="w-8 px-3 py-2" />}
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Stock</th>
                  <th className="px-3 py-2 text-right">Demand / day</th>
                  <th className="px-3 py-2 text-right">Cover</th>
                  <th className="px-3 py-2">Stock-out</th>
                  <th className="px-3 py-2 text-right">Safety stock</th>
                  <th className="px-3 py-2 text-right">Reorder at</th>
                  <th className="px-3 py-2 text-right">Order qty</th>
                  <th className="px-3 py-2 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {rows.slice(0, 500).map((r) => {
                  const [label, tone] = STATUS[r.status] || [r.status, ""];
                  return (
                    <tr key={r.sku}>
                      {data?.stockKnown && can("inventory.manage") && (
                        <td className="px-3 py-2">
                          {r.recommendedQty > 0 && (
                            <input type="checkbox" aria-label={`Select ${r.name}`} className="accent-[#174D36]" checked={selected.has(r.sku)} onChange={() => toggle(r.sku)} />
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2">
                        <Link to={`/forecasting?sku=${encodeURIComponent(r.sku)}`} className="font-medium text-[#18221D] hover:underline">{r.name}</Link>
                        <div className="text-[11px] text-[#667085]">{r.sku}{r.supplierName ? ` • ${r.supplierName}` : ""}</div>
                      </td>
                      <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${tone}`}>{label}</span></td>
                      <td className="px-3 py-2 text-right">{r.stock ?? "—"}</td>
                      <td className="px-3 py-2 text-right">{r.avgDailyDemand ?? "—"}</td>
                      <td className="px-3 py-2 text-right">{r.coverageDays !== undefined && r.coverageDays !== null ? `${Math.floor(r.coverageDays)} d` : "—"}</td>
                      <td className="px-3 py-2">{r.stockoutDate && r.coverageDays < 365 ? formatDateShort(r.stockoutDate) : "—"}</td>
                      <td className="px-3 py-2 text-right">{r.safetyStock ?? "—"}</td>
                      <td className="px-3 py-2 text-right">{r.reorderPoint ?? "—"}</td>
                      <td className="px-3 py-2 text-right">
                        {r.recommendedQty > 0 ? (
                          <input
                            type="number"
                            min="0"
                            className={`${inputClass} w-20 py-1 text-right`}
                            value={qtyFor(r)}
                            onChange={(e) => setQty((q) => ({ ...q, [r.sku]: e.target.value }))}
                            aria-label={`Order quantity for ${r.name}`}
                          />
                        ) : r.excessQty ? (
                          <span className="text-[11px] text-[#667085]">{formatNumber(r.excessQty)} excess</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">{r.purchaseValue ? formatINR(r.purchaseValue) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-[11px] text-[#667085]">
        Safety stock = 1.65 × daily demand variation × √lead time. Order quantity covers lead time plus 14 days. Forecast error is measured on your own history in Demand Forecasting.
      </p>
    </div>
  );
}
