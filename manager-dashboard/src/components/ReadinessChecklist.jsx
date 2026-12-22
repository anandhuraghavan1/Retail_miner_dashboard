import { Link } from "react-router-dom";
import { formatDateShort, formatINR, formatNumber } from "../utils/formatters";

const ACTION_LINKS = {
  "products-review": ["/products?review=1", "Review products"],
};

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
