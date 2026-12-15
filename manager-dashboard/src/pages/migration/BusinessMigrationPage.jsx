import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, Download, Upload } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { LoadingState, PageHeader } from "../../components/ui/PageHeader";
import { Card, Notice, buttonPrimary, buttonSecondary } from "../../components/ui/Form";
import { DataCoverage, DataNotices, ReadinessChecklist } from "../../components/ReadinessChecklist";
import { downloadTemplate } from "../../utils/importFile";
import { formatDateShort, formatINR, formatNumber } from "../../utils/formatters";
import { JobsTable, useImportTypes } from "../data-import/shared";

// Recommended order: products first (clean names and SKUs), then history, then today's stock.
const MIGRATION_STEPS = [
  { type: "products", why: "Your product list with SKUs, categories and prices. Optional, but it keeps names consistent." },
  { type: "sales", why: "Past invoices. This is what analytics, trends, forecasts and recommendations are built from.", primary: true },
  { type: "opening_inventory", why: "Current stock on hand. Needed for reorder advice and stock-out dates. Past sales never change it." },
  { type: "purchases", why: "Past purchase bills. Used for supplier history and cost; they do not add to current stock." },
  { type: "customers", why: "Customer list, so sales can be linked for lifetime value and segments." },
  { type: "suppliers", why: "Supplier list with lead times for purchase planning." },
  { type: "categories", why: "Category structure, if you keep one separately." },
];

export default function BusinessMigrationPage() {
  const { can } = useAuth();
  const canImport = can("imports.manage");
  const { data: typeData, loading: typesLoading } = useImportTypes();
  const { data: readiness, loading, error } = useAsyncData(() => apiService.getReadiness(), []);
  const { data: jobs } = useAsyncData(() => apiService.getImportJobs({ limit: 100 }), []);
  const types = typeData?.types || {};

  if (loading || typesLoading) return <LoadingState message="Checking your data..." />;

  const doneByType = {};
  for (const j of jobs?.items || []) {
    if (["completed", "completed_with_errors"].includes(j.status) && !j.rolledBackAt) {
      doneByType[j.importType] = (doneByType[j.importType] || 0) + (j.counts?.committed || 0);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Business Migration"
        subtitle="Bring your existing records from your previous billing or ERP software, so the dashboard starts from your real history."
        actions={<Link to="/dashboard/data-import/history" className={buttonSecondary}>Import history</Link>}
      />
      {error && <Notice tone="error">{error}</Notice>}

      <Card title="Data coverage" subtitle="From your records only. Nothing is estimated or filled in.">
        <DataCoverage readiness={readiness} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card title="Migration steps" subtitle="CSV or Excel. Download a template if your export needs reshaping." bodyClassName="p-0">
          <ol className="divide-y divide-[#E4E7EC]">
            {MIGRATION_STEPS.filter((s) => types[s.type]).map((s, i) => {
              const done = doneByType[s.type];
              return (
                <li key={s.type} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#18221D]">
                      <span className="text-[#667085]">{i + 1}.</span>
                      {types[s.type].label}
                      {s.primary && <span className="rounded bg-[#EAF2EC] px-1.5 py-0.5 text-[10px] font-medium text-[#174D36]">Most important</span>}
                      {done ? (
                        <span className="flex items-center gap-1 text-[11px] font-normal text-[#174D36]">
                          <CheckCircle2 className="h-3.5 w-3.5" /> {formatNumber(done)} rows imported
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#667085]">{s.why}</p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className={buttonSecondary} onClick={() => downloadTemplate(types[s.type])}>
                      <Download className="h-3.5 w-3.5" /> Template
                    </button>
                    {canImport && (
                      <Link to={`/dashboard/data-import/new?type=${s.type}`} className={s.primary && !done ? buttonPrimary : buttonSecondary}>
                        <Upload className="h-3.5 w-3.5" /> {done ? "Import more" : "Upload"}
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
        <div className="space-y-4">
          <Card
            title="Feature readiness"
            actions={readiness?.sales && <Link to="/dashboard/business-migration/complete" className={buttonPrimary}>Initialize features</Link>}
          >
            <ReadinessChecklist features={readiness?.features} />
          </Card>
          <DataNotices notices={readiness?.notices} />
        </div>
      </div>

      {jobs?.items?.length > 0 && (
        <Card title="Recent imports" bodyClassName="p-0">
          <JobsTable jobs={jobs.items.slice(0, 10)} types={types} compact />
        </Card>
      )}
    </div>
  );
}

const INIT_TASKS = [
  ["forecast", "Demand forecasts per product"],
  ["rules", "Frequently-bought-together rules"],
  ["customers", "Customer segments and lifetime value"],
];

/** Completion screen: summary of what was migrated, then builds forecasts, rules and segments. */
export function MigrationCompletePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const jobId = params.get("job");
  const { data: job } = useAsyncData(() => (jobId ? apiService.getImportJob(jobId) : Promise.resolve(null)), [jobId]);
  const { data: readiness, reload, loading } = useAsyncData(() => apiService.getReadiness(), []);
  const [progress, setProgress] = useState({});
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);
  useEffect(() => () => {
    stopRef.current = true;
  }, []);

  const feature = (key) => readiness?.features?.find((f) => f.key === key);

  const initialize = async () => {
    setRunning(true);
    stopRef.current = false;
    const set = (k, v) => setProgress((p) => ({ ...p, [k]: v }));
    // Each step runs in short requests; a failure in one does not stop the others.
    if (feature("demandForecasting")?.ready) {
      try {
        let cursor = null;
        let done = 0;
        let ready = 0;
        set("forecast", { state: "running", text: "Starting..." });
        for (let i = 0; i < 2000 && !stopRef.current; i++) {
          const r = await apiService.runForecastBatch(cursor);
          done += r.processed;
          ready += r.ready;
          cursor = r.nextCursor;
          set("forecast", { state: "running", text: `${formatNumber(done)} products processed` });
          if (r.done) break;
        }
        set("forecast", { state: "done", text: `${formatNumber(ready)} of ${formatNumber(done)} products have enough history to forecast` });
      } catch (err) {
        set("forecast", { state: "error", text: err.message });
      }
    } else set("forecast", { state: "skipped", text: feature("demandForecasting")?.status || "Not available" });

    if (feature("recommendationEngine")?.ready) {
      try {
        set("rules", { state: "running", text: "Analysing invoices..." });
        const r = await apiService.mineRecommendations();
        set("rules", { state: r.status === "ready" ? "done" : "skipped", text: r.status === "ready" ? `${formatNumber(r.rules)} rules from ${formatNumber(r.multiItemInvoices)} multi-item invoices` : r.reason });
      } catch (err) {
        set("rules", { state: "error", text: err.message });
      }
    } else set("rules", { state: "skipped", text: feature("recommendationEngine")?.status || "Not available" });

    if (feature("customerIntelligence")?.ready) {
      try {
        set("customers", { state: "running", text: "Scoring customers..." });
        const r = await apiService.refreshCustomerAnalytics();
        set("customers", { state: r.status === "ready" ? "done" : "skipped", text: r.status === "ready" ? `${formatNumber(r.customers)} customers segmented` : r.reason });
      } catch (err) {
        set("customers", { state: "error", text: err.message });
      }
    } else set("customers", { state: "skipped", text: feature("customerIntelligence")?.status || "Not available" });

    setRunning(false);
    await reload();
  };

  if (loading && !readiness) return <LoadingState message="Checking your data..." />;
  const s = readiness?.sales;
  const summary = job?.summary || {};
  const c = job?.counts || {};
  const started = Object.keys(progress).length > 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Migration summary"
        subtitle={job ? `${job.fileName} • ${formatNumber(c.committed)} rows imported` : "Everything migrated so far"}
        actions={<Link to="/dashboard/business-migration" className={buttonSecondary}>Business Migration</Link>}
      />

      <Card title="What was migrated">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-4">
          {[
            ["Historical date range", s ? `${formatDateShort(s.from)} – ${formatDateShort(s.to)}` : "—"],
            ["Transactions", s ? formatNumber(s.transactions) : "0"],
            ["Revenue", s ? formatINR(s.revenue) : "—"],
            ["Products", formatNumber(readiness?.products?.total || 0)],
            ["Customers", formatNumber(readiness?.customers || 0)],
            ["Current stock", readiness?.stockKnown ? "Imported" : "Not imported"],
            job && ["Duplicates skipped (this file)", formatNumber(c.duplicate || 0)],
            job && ["Rejected rows (this file)", formatNumber(c.rejected || 0)],
            summary.productsCreated ? ["Products created (this file)", formatNumber(summary.productsCreated)] : null,
          ]
            .filter(Boolean)
            .map(([k, v]) => (
              <div key={k}>
                <dt className="text-[11px] text-[#667085]">{k}</dt>
                <dd className="font-semibold text-[#18221D]">{v}</dd>
              </div>
            ))}
        </dl>
        {job && c.rejected > 0 && (
          <button type="button" className={`${buttonSecondary} mt-3`} onClick={() => void apiService.downloadImportErrorReport(job.id)}>
            <Download className="h-3.5 w-3.5" /> Download rejected rows
          </button>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Initialize features"
          subtitle="Builds forecasts, product associations and customer segments from your records."
          actions={
            <button type="button" className={buttonPrimary} disabled={running || !s} onClick={() => void initialize()}>
              {running ? "Working..." : started ? "Run again" : "Initialize"}
            </button>
          }
        >
          {!s && <Notice>Import sales history first.</Notice>}
          <ul className="space-y-2 text-xs">
            {INIT_TASKS.map(([k, label]) => {
              const p = progress[k];
              return (
                <li key={k} className="flex items-start justify-between gap-3">
                  <span className="text-[#18221D]">{label}</span>
                  <span className={`text-right text-[11px] ${p?.state === "error" ? "text-[#B42318]" : p?.state === "done" ? "text-[#174D36]" : "text-[#667085]"}`}>
                    {p ? p.text : "Not started"}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title="Feature readiness">
          <ReadinessChecklist features={readiness?.features} />
        </Card>
      </div>

      <div className="flex justify-end">
        <button type="button" className={buttonPrimary} disabled={running} onClick={() => navigate("/dashboard")}>
          Continue to Dashboard
        </button>
      </div>
    </div>
  );
}
