import { Link } from "react-router-dom";
import { buttonPrimary } from "../ui/Form";

export const CHART = {
  primary: "#174D36",
  secondary: "#7FA68F",
  muted: "#C9D6CE",
  grid: "#EEF0F3",
  axis: "#667085",
  warn: "#B54708",
  danger: "#B42318",
};

export const axisProps = { tick: { fontSize: 11, fill: CHART.axis }, axisLine: false, tickLine: false };

export function Kpi({ label, value, hint }) {
  return (
    <div className="rounded-md border border-[#E4E7EC] bg-white px-3 py-2.5">
      <div className="text-[11px] text-[#667085]">{label}</div>
      <div className="mt-0.5 text-lg font-semibold text-[#18221D]">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-[#667085]">{hint}</div>}
    </div>
  );
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="inline-flex flex-wrap rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-xs" role="group" aria-label={label}>
      {options.map(([k, l]) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(k)}
          aria-pressed={value === k}
          className={`rounded px-2.5 py-1 font-medium ${value === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085] hover:text-[#18221D]"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export const ORIGIN_OPTIONS = [
  ["all", "All sales"],
  ["historical", "Migrated history"],
  ["live", "Recorded in RetailMiner"],
  ["smart_basket", "Smart baskets"],
];

export function OriginFilter({ value, onChange }) {
  return (
    <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]" role="group" aria-label="Data source">
      {ORIGIN_OPTIONS.map(([k, l]) => (
        <button key={k} type="button" onClick={() => onChange(k)} className={`rounded px-2 py-0.5 font-medium ${value === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085]"}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** Shown instead of charts when the data needed for a page does not exist yet. */
export function DataRequired({ title, children, action = null, actionLabel = "" }) {
  return (
    <div className="rounded-md border border-dashed border-[#D0D5DD] bg-white px-6 py-10 text-center">
      <h2 className="text-sm font-semibold text-[#18221D]">{title}</h2>
      <div className="mx-auto mt-1 max-w-lg text-xs text-[#667085]">{children}</div>
      {action && (
        <Link to={action} className={`${buttonPrimary} mt-4 inline-flex`}>
          {actionLabel}
        </Link>
      )}
    </div>
  );
}

export function SimpleTable({ columns, rows, empty = "No records." }) {
  if (!rows?.length) return <p className="px-4 py-6 text-center text-xs text-[#667085]">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium text-[#667085]">
            {columns.map((c) => (
              <th key={c.key} className={`px-3 py-2 ${c.right ? "text-right" : ""}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E4E7EC]">
          {rows.map((r, i) => (
            <tr key={r.key || r.sku || r.category || i}>
              {columns.map((c) => (
                <td key={c.key} className={`px-3 py-2 ${c.right ? "text-right" : ""}`}>{c.render ? c.render(r) : r[c.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function pct(v) {
  if (v === null || v === undefined) return "—";
  return `${v > 0 ? "+" : ""}${v}%`;
}
