const TONE_CLASSES = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-800",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  red: "border-rose-200 bg-rose-50 text-rose-800",
  slate: "border-slate-200 bg-slate-100 text-slate-700",
  blue: "border-sky-200 bg-sky-50 text-sky-800",
};

export function StatusBadge({ label, tone = "slate" }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${
        TONE_CLASSES[tone] || TONE_CLASSES.slate
      }`}
    >
      {label}
    </span>
  );
}
