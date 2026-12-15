import { Link } from "react-router-dom";
import { CheckCircle2, Circle, CircleAlert } from "lucide-react";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";

const ACTION_LINKS = {
  sales: ["/dashboard/data-import/new?type=sales", "Import sales history"],
  products: ["/dashboard/data-import/new?type=products", "Import product catalogue"],
  opening_inventory: ["/dashboard/data-import/new?type=opening_inventory", "Import current stock"],
  customers: ["/dashboard/data-import/new?type=customers", "Import customers"],
  "products-review": ["/products?review=1", "Review products"],
  history: ["/dashboard/data-import/history", "Open import history"],
};

/** Per-feature readiness from GET /migration/readiness: what the data supports, and what is missing. */
export function ReadinessChecklist({ features = [], compact = false }) {
  return (
    <ul className="divide-y divide-[#E4E7EC]">
      {features.map((f) => {
        const pending = f.ready && f.status !== "Ready";
        const Icon = f.ready ? (pending ? Circle : CheckCircle2) : CircleAlert;
        const link = f.action && ACTION_LINKS[f.action];
        return (
          <li key={f.key} className={`flex items-center justify-between gap-3 ${compact ? "py-1.5" : "py-2.5"}`}>
            <span className="flex items-center gap-2 text-xs text-[#18221D]">
              <Icon className={`h-4 w-4 ${f.ready ? "text-[#174D36]" : "text-[#B54708]"}`} aria-hidden />
              {f.label}
            </span>
            <span className="flex items-center gap-3 text-[11px]">
              {!f.ready && link && !compact && (
                <Link to={link[0]} className="font-medium text-[#174D36] underline">{link[1]}</Link>
              )}
              <span className={`rounded px-1.5 py-0.5 font-medium ${f.ready ? (pending ? "bg-[#F5F6F8] text-[#344054]" : "bg-[#EAF2EC] text-[#174D36]") : "bg-amber-50 text-[#B54708]"}`}>
                {f.status}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Data coverage: the period and kinds of records the business has. Values come from real records only. */
export function DataCoverage({ readiness }) {
  const s = readiness?.sales;
  if (!s) return <p className="text-xs text-[#667085]">No sales records yet.</p>;
  const facts = [
    ["Sales period", `${formatDateShort(s.from)} – ${formatDateShort(s.to)}`],
    ["Transactions", formatNumber(s.transactions)],
    ["Revenue", formatINR(s.revenue)],
    ["Migrated / recorded here", `${formatNumber(s.historical)} / ${formatNumber(s.live)}`],
    ["Item-level invoices", `${s.itemLevelPct}%`],
    ["Linked to a customer", `${s.customerLinkedPct}%`],
    ["Lines with cost price", `${s.costCoveragePct}%`],
    ["Products", formatNumber(readiness.products.total)],
    ["Current stock", readiness.stockKnown ? "Imported" : "Not imported"],
    ["Last import", readiness.lastImport ? formatDateShort(readiness.lastImport.completedAt) : "—"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
      {facts.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[11px] text-[#667085]">{k}</dt>
          <dd className="font-semibold text-[#18221D]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DataNotices({ notices = [] }) {
  if (!notices.length) return null;
  return (
    <ul className="space-y-1.5">
      {notices.map((n) => {
        const link = n.action && ACTION_LINKS[n.action];
        return (
          <li key={n.text} className={`rounded-md border px-3 py-2 text-xs ${n.level === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-[#E4E7EC] bg-[#F5F6F8] text-[#344054]"}`}>
            {n.text} {link && <Link to={link[0]} className="font-medium underline">{link[1]}</Link>}
          </li>
        );
      })}
    </ul>
  );
}
