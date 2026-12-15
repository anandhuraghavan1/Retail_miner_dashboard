// Small form primitives in the RetailMiner style (compact, subtle borders, forest-green focus).
export const inputClass =
  "h-9 w-full rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs text-[#18221D] placeholder:text-[#98A2B3] focus:border-[#174D36] focus:outline-none disabled:bg-[#F5F6F8]";

export const buttonPrimary =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[#174D36] px-3 text-xs font-medium text-white hover:bg-[#103B29] disabled:opacity-60";
export const buttonSecondary =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8] disabled:opacity-60";
export const buttonDanger =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-medium text-[#DC2626] hover:bg-rose-50 disabled:opacity-60";

export function Field({ label, required, hint, error, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-[#18221D]">
        {label}
        {required && <span className="text-[#DC2626]"> *</span>}
      </span>
      {children}
      {hint && !error && <span className="mt-1 block text-[11px] text-[#667085]">{hint}</span>}
      {error && <span className="mt-1 block text-[11px] text-[#DC2626]">{error}</span>}
    </label>
  );
}

export function Notice({ tone = "info", children, className = "" }) {
  const tones = {
    info: "border-[#E4E7EC] bg-[#F5F6F8] text-[#344054]",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    error: "border-rose-200 bg-rose-50 text-[#B42318]",
  };
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-md border px-3 py-2 text-xs ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className = "", bodyClassName = "p-4" }) {
  return (
    <section className={`rounded-md border border-[#E4E7EC] bg-white ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] px-4 py-3">
          <div>
            {title && <h2 className="text-sm font-semibold text-[#18221D]">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[11px] text-[#667085]">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Skeleton({ className = "h-4 w-full" }) {
  return <div className={`animate-pulse rounded bg-[#EEF0F3] ${className}`} />;
}
