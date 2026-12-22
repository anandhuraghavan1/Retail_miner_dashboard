import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { formatDateShort, formatDateTime, formatINR, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Notice, Skeleton, buttonPrimary, buttonSecondary, inputClass } from "../components/ui/Form";
import { StatusBadge } from "../components/ui/StatusBadge";
import { DataRequired, Kpi, Segmented } from "../components/analytics/AnalyticsUI";

const SEVERITY_TONE = { critical: "red", high: "amber", medium: "blue", low: "slate" };
const STATUS_LABEL = { open: "Open", acknowledged: "Acknowledged", ordered: "Draft PO created", dismissed: "Dismissed", resolved: "Resolved" };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const qty = (v, unit) => `${formatNumber(Math.round(v * 10) / 10)}${unit ? ` ${unit}` : ""}`;

export default function ReorderAlertsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const canAct = can("inventory.manage");
  const [status, setStatus] = useState("active");
  const [severity, setSeverity] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState({}); // id -> qty
  const [expanded, setExpanded] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const { data, loading, error, reload } = useAsyncData(
    () => apiService.getReorderAlerts({ status, severity, q, page, limit: 25 }),
    [status, severity, q, page]
  );
  const s = data?.summary;

  const run = async (fn, ok) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await fn();
      if (ok) setMessage({ tone: "success", text: typeof ok === "function" ? ok(r) : ok });
      await reload();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (a) =>
    setSelected((prev) => {
      const next = { ...prev };
      if (a.id in next) delete next[a.id];
      else next[a.id] = a.recommendedQty;
      return next;
    });
  const chosen = Object.entries(selected).map(([id, v]) => ({ id, qty: Number(v) }));

  const createDrafts = () =>
    run(
      async () => {
        const r = await apiService.draftOrdersFromAlerts(chosen);
        setSelected({});
        return r;
      },
      (r) => `${r.orders.length} draft purchase order${r.orders.length === 1 ? "" : "s"} created (${r.orders.map((o) => o.poNumber).join(", ")}). They need approval before they count as incoming stock.`
    );

  const noForecasts = data && data.forecastProducts === 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Intelligent Reorder Alerts"
        subtitle="Products that will run short before a new delivery could arrive, based on each product's ML demand forecast, stock, incoming orders and supplier lead time."
        actions={
          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => run(() => apiService.evaluateReorderAlerts(), (r) => `Checked ${r.evaluated} products: ${r.created} new, ${r.resolved} resolved.`)}>
            Check now
          </button>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {loading && !data && <Skeleton className="h-40 w-full" />}

      {noForecasts && (
        <DataRequired title="No product forecasts yet" action="/forecasting" actionLabel="Open Demand Forecasting">
          Reorder alerts are calculated from each product's demand forecast. Train the models first; alerts are then checked automatically after every training run, daily, and whenever this page is opened.
        </DataRequired>
      )}

      {data && !noForecasts && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi label="Critical" value={<span className="text-[#B42318]">{s.critical}</span>} hint="Out of stock or will be soon" />
            <Kpi label="High" value={<span className="text-[#B54708]">{s.high}</span>} hint="Runs out before delivery" />
            <Kpi label="Medium" value={s.medium} hint="Below the reorder point" />
            <Kpi label="Low" value={s.low} hint="Reorder point within 7 days" />
            <Kpi label="Suggested purchases" value={formatINR(s.estimatedCost)} hint="At cost, alerts without an order" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Status"
              options={[["active", "Active"], ["dismissed", "Dismissed"], ["resolved", "Resolved"]]}
              value={status}
              onChange={(v) => { setStatus(v); setPage(1); setSelected({}); }}
            />
            <select className={`${inputClass} !w-auto py-1`} value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1); }} aria-label="Severity">
              <option value="">All severities</option>
              {["critical", "high", "medium", "low"].map((v) => <option key={v} value={v}>{cap(v)}</option>)}
            </select>
            <input className={`${inputClass} w-56 py-1`} placeholder="Search product, SKU or category" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
            {canAct && chosen.length > 0 && (
              <button type="button" className={`${buttonPrimary} ml-auto`} disabled={busy} onClick={createDrafts}>
                Create draft purchase order{chosen.length === 1 ? "" : "s"} ({chosen.length})
              </button>
            )}
          </div>

          <Card bodyClassName="p-0">
            {data.items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-[#667085]">
                {status === "active" ? "No products need reordering right now." : `No ${status} alerts.`}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] text-left text-xs">
                  <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
                    <tr>
                      {canAct && status === "active" && <th className="w-8 px-3 py-2" />}
                      <th className="px-3 py-2 font-medium">Product</th>
                      <th className="px-3 py-2 font-medium">Severity</th>
                      <th className="px-3 py-2 text-right font-medium">Stock position</th>
                      <th className="px-3 py-2 text-right font-medium">Reorder point</th>
                      <th className="px-3 py-2 text-right font-medium">Runs out</th>
                      <th className="px-3 py-2 text-right font-medium">Suggested order</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {data.items.map((a) => {
                      const selectable = canAct && status === "active" && a.status !== "ordered";
                      return [
                        <tr key={a.id} className={a.id in selected ? "bg-[#EAF2EC]" : ""}>
                          {canAct && status === "active" && (
                            <td className="px-3 py-2">
                              {selectable && <input type="checkbox" checked={a.id in selected} onChange={() => toggle(a)} aria-label={`Select ${a.name}`} />}
                            </td>
                          )}
                          <td className="px-3 py-2">
                            <button type="button" className="text-left font-medium text-[#18221D] hover:underline" onClick={() => setExpanded(expanded === a.id ? null : a.id)} aria-expanded={expanded === a.id}>
                              {a.name}
                            </button>
                            <div className="text-[11px] text-[#667085]">{a.sku}{a.supplierName ? ` • ${a.supplierName}` : ""}</div>
                          </td>
                          <td className="px-3 py-2"><StatusBadge label={cap(a.severity)} tone={SEVERITY_TONE[a.severity]} /></td>
                          <td className="px-3 py-2 text-right font-semibold">{qty(a.inventoryPosition, a.unit)}</td>
                          <td className="px-3 py-2 text-right">{qty(a.reorderPoint)}</td>
                          <td className="px-3 py-2 text-right">
                            {a.available - a.reserved <= 0 ? <span className="font-medium text-[#B42318]">Out of stock</span> : a.stockoutDate ? formatDateShort(a.stockoutDate) : "—"}
                            {a.coverageDays !== null && a.available - a.reserved > 0 && <div className="text-[11px] text-[#667085]">{Math.round(a.coverageDays) === 1 ? "1 day" : `${formatNumber(Math.round(a.coverageDays))} days`}</div>}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {a.id in selected ? (
                              <input
                                type="number"
                                min="1"
                                className={`${inputClass} !w-24 py-1 text-right`}
                                value={selected[a.id]}
                                onChange={(e) => setSelected((p) => ({ ...p, [a.id]: e.target.value }))}
                                aria-label={`Order quantity for ${a.name}`}
                              />
                            ) : (
                              <>
                                {qty(a.recommendedQty, a.unit)}
                                {a.estimatedCost !== null && <div className="text-[11px] text-[#667085]">{formatINR(a.estimatedCost)}</div>}
                              </>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {a.status === "ordered" ? (
                              <Link to={`/inventory/purchase-orders?po=${a.poNumber}`} className="text-[#174D36] hover:underline">{a.poNumber}</Link>
                            ) : (
                              <span className="text-[#344054]">{STATUS_LABEL[a.status]}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {canAct && a.status === "open" && (
                              <button type="button" className="mr-2 text-[#174D36] hover:underline disabled:opacity-50" disabled={busy} onClick={() => run(() => apiService.acknowledgeReorderAlert(a.id))}>
                                Acknowledge
                              </button>
                            )}
                            {canAct && ["open", "acknowledged"].includes(a.status) && (
                              <button type="button" className="text-[#667085] hover:underline disabled:opacity-50" disabled={busy} onClick={() => run(() => apiService.dismissReorderAlert(a.id), `${a.name} dismissed for 7 days. It comes back sooner only if it gets more severe.`)}>
                                Dismiss
                              </button>
                            )}
                          </td>
                        </tr>,
                        expanded === a.id && (
                          <tr key={`${a.id}-detail`} className="bg-[#FAFBFC]">
                            <td colSpan={9} className="px-4 py-3">
                              <AlertDetail a={a} onForecast={() => navigate(`/forecasting?level=product&key=${encodeURIComponent(a.sku)}`)} />
                            </td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {data.total > data.limit && <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />}
          </Card>

          <p className="text-[11px] text-[#667085]">
            Stock position = available + incoming (approved orders) − reserved. Reorder point = forecast demand during the supplier lead time + safety stock for a {data.settings.serviceLevelPct}% service level.
            Suggested order covers the reorder point plus {data.settings.reviewDays} more days of demand. Lead time is {data.settings.defaultLeadTimeDays} days where the supplier has none.
            {data.checkedAt && ` Last checked ${formatDateTime(data.checkedAt)}.`} Nothing is purchased automatically: draft orders need approval on the Purchase Orders page.
          </p>
        </>
      )}
    </div>
  );
}

function AlertDetail({ a, onForecast }) {
  const row = (label, value, hint) => (
    <div className="flex justify-between gap-4 border-b border-[#EEF0F3] py-1 last:border-0">
      <span className="text-[#667085]">{label}{hint && <span className="block text-[10px]">{hint}</span>}</span>
      <span className="text-right font-medium text-[#18221D]">{value}</span>
    </div>
  );
  return (
    <div className="grid gap-4 text-xs md:grid-cols-3">
      <div>
        <h4 className="mb-1 text-[11px] font-semibold text-[#344054]">Stock position</h4>
        {row("Available", qty(a.available, a.unit))}
        {row("+ Incoming", qty(a.incoming), "Approved, not yet received")}
        {row("− Reserved", qty(a.reserved))}
        {row("= Position", qty(a.inventoryPosition, a.unit))}
      </div>
      <div>
        <h4 className="mb-1 text-[11px] font-semibold text-[#344054]">Reorder point</h4>
        {row("Forecast demand", `${qty(a.dailyDemand)} / day`, `${{ arima: "ARIMA", holt_winters: "Holt-Winters", prophet: "Prophet" }[a.model] || a.model}, backtest error ${a.forecastWape === null || a.forecastWape === undefined ? "—" : Math.round(a.forecastWape)}%`)}
        {row("Lead time", `${a.leadTimeDays} days`, a.leadTimeAssumed ? "Default: set the supplier's lead time" : a.supplierName)}
        {row("Demand in lead time", qty(a.leadTimeDemand))}
        {row("+ Safety stock", qty(a.safetyStock), "Covers forecast error")}
        {row("= Reorder point", qty(a.reorderPoint, a.unit))}
      </div>
      <div className="space-y-2">
        <h4 className="mb-1 text-[11px] font-semibold text-[#344054]">History</h4>
        {row("First detected", formatDateTime(a.firstDetectedAt))}
        {a.acknowledgedAt && row("Acknowledged", `${a.acknowledgedBy}, ${formatDateTime(a.acknowledgedAt)}`)}
        {a.dismissedAt && row("Dismissed", `${a.dismissedBy}${a.dismissReason ? ` — ${a.dismissReason}` : ""}`)}
        {a.resolvedAt && row("Resolved", `${formatDateTime(a.resolvedAt)}: ${a.resolution}`)}
        <button type="button" className="text-[#174D36] hover:underline" onClick={onForecast}>View demand forecast</button>
      </div>
    </div>
  );
}
