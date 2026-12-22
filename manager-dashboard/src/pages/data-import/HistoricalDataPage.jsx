import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Download, Plus } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { EmptyState, PageHeader, PaginationBar } from "../../components/ui/PageHeader";
import { Card, Notice, Skeleton, buttonPrimary, buttonSecondary } from "../../components/ui/Form";
import { CHART, Kpi, Segmented, axisProps } from "../../components/analytics/AnalyticsUI";
import { downloadTemplate } from "../../utils/importFile";
import { formatDateTime, formatINR, formatNumber } from "../../utils/formatters";
import { JobsTable, useImportTypes } from "./shared";

const ORDER = ["sales", "products", "opening_inventory", "customers", "categories", "suppliers", "purchases", "stock_movements"];
const MODEL_LABELS = {
  forecasting: ["Demand forecasting", "/forecasting"],
  trends: ["Emerging trends", "/analytics/emerging-trends"],
  segmentation: ["Customer segmentation", "/analytics/customer-segments"],
  clv: ["Customer lifetime value", "/analytics/clv"],
  validation: ["CLV accuracy check", "/analytics/clv"],
};
const TYPE_FILTERS = [
  ["", "All imports"],
  ["sales", "Sales"],
  ["products", "Products"],
  ["customers", "Customers"],
];

const dateWithYear = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Every month between the first and last, so gaps in the history show as empty bars. */
function fillMonths(months) {
  if (!months.length) return [];
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const [y0, m0] = months[0].month.split("-").map(Number);
  const [y1, m1] = months[months.length - 1].month.split("-").map(Number);
  const out = [];
  for (let i = y0 * 12 + m0 - 1; i <= y1 * 12 + m1 - 1; i++) {
    const key = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
    out.push(byMonth.get(key) || { month: key, transactions: 0, historical: 0, live: 0, revenue: 0, saleDays: 0 });
  }
  return out;
}

export default function HistoricalDataPage() {
  const { can } = useAuth();
  const [importType, setImportType] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const { data: typeData } = useImportTypes();
  const { data: coverageData, loading, error } = useAsyncData(() => apiService.getMlHistory({ limit: 1 }), []);
  const { data: jobs } = useAsyncData(() => apiService.getMlHistory({ coverage: 0, importType, page, limit: 10 }), [importType, page]);
  const types = typeData?.types || {};
  const canImport = can("imports.manage");
  const coverage = coverageData?.coverage;
  const sales = coverage?.sales;
  const fresh = coverageData?.freshness;
  const months = useMemo(() => fillMonths(coverage?.months || []), [coverage]);
  const gaps = months.filter((m) => !m.transactions).length;
  const newSales = Math.max(fresh?.forecast?.newSales || 0, fresh?.customers?.newSales || 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Historical Data Management"
        subtitle="The sales history your forecasts, trends and customer models learn from: what is stored, where it came from, and what is missing."
        actions={
          canImport && (
            <Link to="/analytics/history/new?type=sales" className={buttonPrimary}>
              <Plus className="h-3.5 w-3.5" /> Import sales history
            </Link>
          )
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {!canImport && <Notice>You can view the history. Ask an owner or manager for the “Import data” permission to upload files.</Notice>}
      {newSales > 0 && (
        <Notice>
          {formatNumber(newSales)} sale{newSales === 1 ? " was" : "s were"} added since the models were last trained.{" "}
          <Link to="/analytics/ml" className="font-medium text-[#174D36] underline">Retrain on ML Management</Link>
        </Notice>
      )}
      {loading && !coverageData && <Skeleton className="h-28 w-full" />}

      {coverageData && !sales && (
        <Card>
          <EmptyState title="No sales history yet" description="Import past sales from your billing or POS software (CSV or Excel). Two years of daily sales gives the best forecasts; 8 weeks is the minimum." />
        </Card>
      )}

      {sales && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="History covered" value={`${formatNumber(sales.spanDays)} days`} hint={`${dateWithYear(sales.from)} to ${dateWithYear(sales.to)}`} />
            <Kpi label="Days with sales" value={formatNumber(sales.saleDays)} hint={`${Math.round((sales.saleDays / sales.spanDays) * 100)}% of days in that span`} />
            <Kpi label="Sales stored" value={formatNumber(sales.transactions)} hint={`${formatNumber(sales.historical)} imported • ${formatNumber(sales.live)} recorded here`} />
            <Kpi label="Linked to customers" value={`${sales.customerLinkedPct}%`} hint={`${formatNumber(sales.customers)} customers, ${formatNumber(sales.repeatCustomers)} returning`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card title="Sales per month" subtitle={gaps ? `${gaps} month${gaps === 1 ? "" : "s"} with no sales: import those months if you have them` : "Every month in the history has sales"}>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={months}>
                    <CartesianGrid vertical={false} stroke={CHART.grid} />
                    <XAxis dataKey="month" {...axisProps} minTickGap={16} />
                    <YAxis width={44} {...axisProps} />
                    <Tooltip formatter={(v, n) => [formatNumber(v), n]} labelFormatter={(m) => {
                      const row = months.find((x) => x.month === m);
                      return `${m} • ${formatINR(row?.revenue || 0)} • ${row?.saleDays || 0} sale days`;
                    }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="historical" name="Imported" stackId="s" fill={CHART.secondary} isAnimationActive={false} />
                    <Bar dataKey="live" name="Recorded here" stackId="s" fill={CHART.primary} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Is there enough data?" subtitle="Checked against the minimums each model needs" bodyClassName="divide-y divide-[#E4E7EC]">
              {Object.entries(coverage.models).map(([key, m]) => (
                <div key={key} className="flex items-start gap-2 px-4 py-2.5">
                  {m.ready ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#174D36]" /> : <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-[#B54708]" />}
                  <div className="min-w-0 text-xs">
                    <Link to={MODEL_LABELS[key][1]} className="font-medium text-[#18221D] hover:underline">{MODEL_LABELS[key][0]}</Link>
                    <p className="text-[11px] text-[#667085]">
                      {m.text}
                      {key === "forecasting" && ` • ${formatNumber(sales.forecastableProducts)} of ${formatNumber(sales.products)} products qualify`}
                      {key !== "forecasting" && !m.ready && ` • have ${formatNumber(m.have)}, need ${formatNumber(m.need)}`}
                    </p>
                  </div>
                </div>
              ))}
            </Card>
          </div>
        </>
      )}

      <Card title="What you can import" subtitle="Download a template, fill it from your old software, then import it. Column names do not have to match." bodyClassName="divide-y divide-[#E4E7EC]">
        {ORDER.filter((k) => types[k]).map((key) => {
          const t = types[key];
          const expanded = open === key;
          return (
            <div key={key} className="px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <button type="button" onClick={() => setOpen(expanded ? null : key)} aria-expanded={expanded} className="flex min-w-0 flex-1 items-start gap-2 text-left">
                  {expanded ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#667085]" /> : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#667085]" />}
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-[#18221D]">{t.label}</span>
                    <span className="block text-[11px] text-[#667085]">{t.description}</span>
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" className={buttonSecondary} onClick={() => downloadTemplate(t)}>
                    <Download className="h-3.5 w-3.5" /> Template
                  </button>
                  {canImport && <Link to={`/analytics/history/new?type=${key}`} className={buttonSecondary}>Import</Link>}
                </div>
              </div>
              {expanded && (
                <div className="mt-3 overflow-x-auto pl-5">
                  <table className="rm-no-stack w-full min-w-[520px] text-left text-[11px]">
                    <thead>
                      <tr className="text-[#667085]">
                        <th className="py-1 pr-3 font-medium">Field</th>
                        <th className="py-1 pr-3 font-medium">Needed</th>
                        <th className="py-1 font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0F1F3]">
                      {t.fields.map((f) => {
                        const either = t.eitherRequired.find((g) => g.includes(f.key));
                        return (
                          <tr key={f.key}>
                            <td className="py-1 pr-3 font-medium text-[#18221D]">{f.label}</td>
                            <td className="py-1 pr-3">{f.required ? "Required" : either ? "One of " + either.map((k) => t.fields.find((x) => x.key === k)?.label).join(" / ") : "Optional"}</td>
                            <td className="py-1 text-[#667085]">{f.description || ""}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </Card>

      <Card
        title="Imports"
        subtitle={fresh?.lastSalesImport ? `Last sales import ${formatDateTime(fresh.lastSalesImport.completedAt)}: ${fresh.lastSalesImport.fileName}` : "Every file imported into this business"}
        bodyClassName="p-0"
        actions={<Segmented label="Import type" options={TYPE_FILTERS} value={importType} onChange={(t) => { setImportType(t); setPage(1); }} />}
      >
        {jobs?.items?.length ? (
          <>
            <JobsTable jobs={jobs.items} types={types} />
            {jobs.total > jobs.limit && <PaginationBar page={page} totalPages={Math.ceil(jobs.total / jobs.limit)} totalItems={jobs.total} onPageChange={setPage} />}
          </>
        ) : (
          <div className="p-4">
            <EmptyState title="No imports yet" description="Start with your product catalogue, then your sales history." />
          </div>
        )}
      </Card>
    </div>
  );
}
