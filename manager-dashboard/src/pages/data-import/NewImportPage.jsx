import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, Download, FileSpreadsheet, UploadCloud } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { LoadingState, PageHeader, PaginationBar } from "../../components/ui/PageHeader";
import { Card, Field, Notice, buttonDanger, buttonPrimary, buttonSecondary, inputClass } from "../../components/ui/Form";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { downloadTemplate, readImportFile, uploadRowsInChunks } from "../../utils/importFile";
import { formatDateShort, formatINR, formatNumber } from "../../utils/formatters";
import { CountsGrid, RowStatus, runProcessing, useImportTypes } from "./shared";

const STEPS = [
  ["file", "Upload"],
  ["map", "Map columns"],
  ["review", "Validate & preview"],
  ["import", "Import"],
  ["init", "Initialize features"],
];

const EFFECTS = {
  sales: "Sales are saved with their original dates. Current stock is not changed: these are past sales.",
  products: "New products are created by SKU. Stock quantities are not changed. Existing products keep their prices unless you chose to update them.",
  opening_inventory: "Each product's current stock is set to the total quantity in the file (batch rows are added up), and the unit cost becomes its inventory cost. Existing selling prices are not changed.",
  purchases: "Purchases are stored as received historical purchases. Current stock is not changed.",
  customers: "Customers are created or updated, matched by customer ID, phone or email.",
  suppliers: "Suppliers are created or updated, matched by code or name.",
  categories: "Categories are created, and new subcategories are added to existing ones.",
  stock_movements: "Movements are added to the stock history for analysis. Current stock is not changed.",
};

function ProgressBar({ value, max, label }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px] text-[#667085]">
        <span>{label}</span>
        <span>{pct}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[#EAF2EC]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full bg-[#174D36] transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function NewImportPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { workspace, activeBranchId } = useAuth();
  const { data: typeData, loading: typesLoading } = useImportTypes();
  const { data: sources } = useAsyncData(() => apiService.getDataSources(), []);
  const types = typeData?.types || {};

  const [step, setStep] = useState("file");
  const [importType, setImportType] = useState(params.get("type") || "sales");
  const [branchId, setBranchId] = useState(activeBranchId || workspace?.branches?.find((b) => b.isPrimary)?.id || workspace?.branches?.[0]?.id || "");
  const [dataSourceId, setDataSourceId] = useState(params.get("source") || "");
  const [parsed, setParsed] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [mapping, setMapping] = useState({});
  const [confidence, setConfidence] = useState({});
  const [template, setTemplate] = useState(null);
  const [dateFormat, setDateFormat] = useState("auto");
  const [unknownProducts, setUnknownProducts] = useState("create");
  const [existingProducts, setExistingProducts] = useState("keep");
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [duplicate, setDuplicate] = useState(null);
  const [job, setJob] = useState(null);
  const [progress, setProgress] = useState({ label: "", value: 0, max: 0 });
  const [busy, setBusy] = useState(false);
  const [rowFilter, setRowFilter] = useState("issues");
  const [rowPage, setRowPage] = useState(1);
  const [rows, setRows] = useState(null);
  const [result, setResult] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const stopRef = useRef(false);
  const fileInput = useRef(null);

  const def = types[importType];

  useEffect(() => () => {
    stopRef.current = true;
  }, []);

  const loadRows = async (jobId, filter, page) => {
    const res = await apiService.getImportRows(jobId, { status: filter === "all" ? undefined : filter, page, limit: 25 });
    setRows(res);
  };

  useEffect(() => {
    if (job && step === "review") void loadRows(job.id, rowFilter, rowPage);
  }, [job, step, rowFilter, rowPage]);

  const handleFile = async (file, sheetName) => {
    if (!file) return;
    setError("");
    setParsing(true);
    try {
      const p = await readImportFile(file, { sheetName });
      setParsed(p);
      const suggestion = await apiService.suggestMapping(importType, p.headers);
      setMapping(suggestion.mapping || {});
      setConfidence(suggestion.confidence || {});
      setTemplate(suggestion.template);
      if (suggestion.template?.options?.dateFormat) setDateFormat(suggestion.template.options.dateFormat);
      setTemplateName(suggestion.template?.name || (sources || []).find((s) => s.id === dataSourceId)?.name || "");
      setStep("map");
    } catch (err) {
      setError(err.message);
    } finally {
      setParsing(false);
    }
  };

  const samples = useMemo(() => {
    if (!parsed) return {};
    const out = {};
    parsed.headers.forEach((h, i) => {
      out[h] = parsed.rows.map((r) => r[i]).filter((v) => v && v.trim()).slice(0, 3);
    });
    return out;
  }, [parsed]);

  const missingRequired = useMemo(() => {
    if (!def) return [];
    const missing = def.fields.filter((f) => f.required && !mapping[f.key]).map((f) => f.label);
    for (const group of def.eitherRequired) {
      if (group.every((k) => !mapping[k])) missing.push(group.map((k) => def.fields.find((f) => f.key === k)?.label).join(" or "));
    }
    return missing;
  }, [def, mapping]);

  const usedHeaders = new Set(Object.values(mapping));

  const startValidation = async (allowDuplicateFile = false) => {
    setBusy(true);
    setError("");
    setDuplicate(null);
    stopRef.current = false;
    try {
      const created = await apiService.createImportJob({
        importType,
        branchId,
        dataSourceId: dataSourceId || null,
        mappingTemplateId: template?.id || null,
        fileName: parsed.fileName,
        fileType: parsed.fileType,
        fileSize: parsed.fileSize,
        fileHash: parsed.fileHash,
        sheetName: parsed.sheetName,
        encoding: parsed.encoding,
        headers: parsed.headers,
        expectedRows: parsed.rows.length,
        mapping,
        options: { dateFormat, unknownProducts, existingProducts },
        allowDuplicateFile,
      });
      setJob(created);
      if (saveTemplate && templateName.trim()) {
        apiService
          .saveMappingTemplate({ importType, name: templateName.trim(), headers: parsed.headers, mapping, dataSourceId: dataSourceId || null, dateFormat })
          .catch(() => {});
      }
      setStep("review");
      setProgress({ label: "Uploading and checking rows", value: 0, max: parsed.rows.length });
      const finished = await uploadRowsInChunks(apiService, created.id, parsed.rows, {
        chunkSize: typeData?.limits?.chunkSize ? Math.min(500, typeData.limits.chunkSize) : 500,
        onProgress: (n) => setProgress({ label: "Uploading and checking rows", value: n, max: parsed.rows.length }),
        isCancelled: () => stopRef.current,
      });
      if (!finished) return;
      setProgress({ label: "Checking for duplicates and unknown products", value: parsed.rows.length, max: parsed.rows.length });
      const validated = await apiService.validateImportJob(created.id);
      setJob(validated);
      setRowPage(1);
      setRowFilter((validated.counts?.rejected || 0) + (validated.counts?.warning || 0) + (validated.counts?.duplicate || 0) > 0 ? "issues" : "all");
    } catch (err) {
      if (err.code === "DUPLICATE_FILE") {
        setDuplicate(err.data);
        setStep("map");
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmImport = async () => {
    setStep("import");
    setBusy(true);
    setError("");
    stopRef.current = false;
    const total = (job.counts?.valid || 0) + (job.counts?.warning || 0);
    setProgress({ label: "Importing", value: 0, max: total });
    try {
      const res = await runProcessing(job.id, {
        isCancelled: () => stopRef.current,
        onUpdate: (r) => setProgress({ label: "Importing", value: r.counts?.committed + (r.counts?.duplicate || 0) - (job.counts?.duplicate || 0), max: total }),
      });
      if (res) {
        setResult(res);
        setJob(await apiService.getImportJob(job.id));
      }
    } catch (err) {
      setError(`${err.message}. Already imported records are kept; you can resume from Import History.`);
    } finally {
      setBusy(false);
    }
  };

  const cancelJob = async () => {
    setConfirmCancel(false);
    stopRef.current = true;
    if (job) {
      try {
        await apiService.cancelImportJob(job.id);
      } catch {
        // already finished or cancelled
      }
      navigate(`/dashboard/data-import/${job.id}`);
    }
  };

  if (typesLoading) return <LoadingState message="Loading import types..." />;

  const stepIndex = STEPS.findIndex(([k]) => k === (step === "done" ? "import" : step));
  const ready = (job?.counts?.valid || 0) + (job?.counts?.warning || 0);
  const pendingMatches = (job?.productMatches || []).filter((m) => !m.decision).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="New import"
        subtitle={def ? `${def.label}: ${def.description}` : "Choose what to import"}
        actions={<Link to="/dashboard/data-import" className={buttonSecondary}>Back to Data Import Centre</Link>}
      />

      <ol className="flex flex-wrap gap-x-5 gap-y-1 text-xs" aria-label="Import steps">
        {STEPS.map(([key, label], i) => (
          <li key={key} className={i === stepIndex ? "font-semibold text-[#174D36]" : i < stepIndex ? "text-[#18221D]" : "text-[#98A2B3]"}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      {error && <Notice tone="error">{error}</Notice>}

      {step === "file" && (
        <Card>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="What are you importing?" required>
              <select className={inputClass} value={importType} onChange={(e) => setImportType(e.target.value)}>
                {Object.values(types).map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Branch" required hint="Records are saved against this branch">
              <select className={inputClass} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {(workspace?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="Data source" hint={<>Which software the file came from. <Link className="text-[#174D36] underline" to="/dashboard/data-sources">Manage sources</Link></>}>
              <select className={inputClass} value={dataSourceId} onChange={(e) => setDataSourceId(e.target.value)}>
                <option value="">Not specified</option>
                {(sources || []).filter((s) => s.status === "active").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          </div>

          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); void handleFile(e.dataTransfer.files?.[0]); }}
            className={`mt-4 flex flex-col items-center justify-center rounded-md border-2 border-dashed px-4 py-10 text-center ${dragOver ? "border-[#174D36] bg-[#F3F8F4]" : "border-[#D0D5DD]"}`}
          >
            <UploadCloud className="h-7 w-7 text-[#174D36]" />
            <p className="mt-2 text-sm font-medium text-[#18221D]">{parsing ? "Reading file..." : "Drag a CSV or Excel file here"}</p>
            <p className="mt-0.5 text-[11px] text-[#667085]">.csv, .xlsx or .xls, up to 50 MB. The file is read in your browser; only its rows are uploaded.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" className={buttonPrimary} disabled={parsing} onClick={() => fileInput.current?.click()}>
                Choose file
              </button>
              {def && (
                <button type="button" className={buttonSecondary} onClick={() => downloadTemplate(def)}>
                  <Download className="h-3.5 w-3.5" /> Sample template
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="hidden"
              onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ""; }}
            />
          </div>
        </Card>
      )}

      {step === "map" && parsed && def && (
        <>
          <Card
            title="Map your columns"
            subtitle={`${parsed.fileName} • ${formatNumber(parsed.rows.length)} rows • ${parsed.headers.length} columns${parsed.encoding ? ` • ${parsed.encoding}` : ""}${parsed.headerRowIndex ? ` • header found on row ${parsed.headerRowIndex + 1}` : ""}`}
            actions={
              <>
                {parsed.sheetNames.length > 1 && (
                  <select aria-label="Sheet" className="h-8 rounded-md border border-[#E4E7EC] px-2 text-xs" value={parsed.sheetName} onChange={(e) => void handleFile(parsed.file, e.target.value)}>
                    {parsed.sheetNames.map((n) => <option key={n}>{n}</option>)}
                  </select>
                )}
                <button type="button" className={buttonSecondary} onClick={() => { setParsed(null); setStep("file"); }}>Choose another file</button>
              </>
            }
            bodyClassName="p-0"
          >
            {template && (
              <Notice tone="success" className="m-4 mb-0">
                Using your saved mapping “{template.name}” for this file layout. Check it and continue.
              </Notice>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                    <th className="px-4 py-2">RetailMiner field</th>
                    <th className="px-4 py-2">Column in your file</th>
                    <th className="px-4 py-2">Sample values</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC]">
                  {def.fields.map((f) => {
                    const either = def.eitherRequired.find((g) => g.includes(f.key));
                    const header = mapping[f.key] || "";
                    return (
                      <tr key={f.key}>
                        <td className="px-4 py-2">
                          <div className="font-medium text-[#18221D]">
                            {f.label}
                            {f.required && <span className="text-[#DC2626]"> *</span>}
                            {!f.required && either && <span className="ml-1 text-[10px] font-normal text-[#667085]">(or {either.filter((k) => k !== f.key).map((k) => def.fields.find((x) => x.key === k)?.label).join(", ")})</span>}
                          </div>
                          {f.description && <div className="text-[11px] text-[#667085]">{f.description}</div>}
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Column for ${f.label}`}
                              className={`${inputClass} h-8 max-w-[240px]`}
                              value={header}
                              onChange={(e) => {
                                setMapping({ ...mapping, [f.key]: e.target.value || undefined });
                                setConfidence({ ...confidence, [f.key]: undefined });
                              }}
                            >
                              <option value="">— Not in file —</option>
                              {parsed.headers.map((h) => (
                                <option key={h} value={h} disabled={usedHeaders.has(h) && h !== header}>{h}</option>
                              ))}
                            </select>
                            {header && confidence[f.key] !== undefined && (
                              <StatusBadge label={confidence[f.key] >= 1 ? "Matched" : "Suggested"} tone={confidence[f.key] >= 1 ? "green" : "blue"} />
                            )}
                          </div>
                        </td>
                        <td className="max-w-[260px] truncate px-4 py-2 text-[11px] text-[#667085]">{header ? samples[header]?.join(" · ") || "(empty)" : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Options">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field label="Date format in this file" hint="Indian exports are usually DD/MM/YYYY">
                <select className={inputClass} value={dateFormat} onChange={(e) => setDateFormat(e.target.value)}>
                  <option value="auto">Detect (day first, DD/MM/YYYY)</option>
                  <option value="DMY">DD/MM/YYYY</option>
                  <option value="MDY">MM/DD/YYYY</option>
                  <option value="YMD">YYYY-MM-DD</option>
                </select>
              </Field>
              {importType === "products" && (
                <Field label="Products that already exist" hint="Matched by SKU">
                  <select className={inputClass} value={existingProducts} onChange={(e) => setExistingProducts(e.target.value)}>
                    <option value="keep">Keep their prices and details; only fill in empty fields</option>
                    <option value="update">Update prices and details from this file</option>
                  </select>
                </Field>
              )}
              {(importType === "sales" || importType === "purchases") && (
                <Field label="Products not in your catalogue">
                  <select className={inputClass} value={unknownProducts} onChange={(e) => setUnknownProducts(e.target.value)}>
                    <option value="create">Create them from the name in the file</option>
                    <option value="reject">Reject those rows</option>
                  </select>
                </Field>
              )}
              <div>
                <label className="flex items-center gap-2 text-xs text-[#18221D]">
                  <input type="checkbox" checked={saveTemplate} onChange={(e) => setSaveTemplate(e.target.checked)} className="accent-[#174D36]" />
                  Save this mapping for future uploads
                </label>
                {saveTemplate && (
                  <input className={`${inputClass} mt-2`} placeholder="Template name, e.g. Tally daily sales" value={templateName} onChange={(e) => setTemplateName(e.target.value)} />
                )}
              </div>
            </div>
          </Card>

          {duplicate && (
            <Notice tone="warning">
              {duplicate.error}{" "}
              <Link className="font-medium underline" to={`/dashboard/data-import/${duplicate.previousJobId}`}>See the earlier import</Link>.{" "}
              <button type="button" className="font-medium underline" onClick={() => void startValidation(true)}>Check it again anyway</button>
            </Notice>
          )}
          {missingRequired.length > 0 && <Notice tone="warning">Map these to continue: {missingRequired.join(", ")}.</Notice>}

          <div className="flex justify-end">
            <button type="button" className={buttonPrimary} disabled={busy || missingRequired.length > 0 || !branchId} onClick={() => void startValidation(false)}>
              {busy ? "Starting..." : `Validate ${formatNumber(parsed.rows.length)} rows`}
            </button>
          </div>
        </>
      )}

      {step === "review" && job && (
        <>
          {job.status === "uploading" ? (
            <Card>
              <ProgressBar {...progress} />
              <p className="mt-2 text-[11px] text-[#667085]">Nothing is saved to your records until you confirm.</p>
              <div className="mt-3 flex justify-end">
                <button type="button" className={buttonDanger} onClick={() => setConfirmCancel(true)}>Cancel</button>
              </div>
            </Card>
          ) : (
            <>
              <CountsGrid counts={job.counts} expected={job.expectedRows} />
              <Notice>{EFFECTS[importType]}</Notice>
              {importType === "products" && existingProducts === "update" && (
                <Notice tone="warning">You chose to update existing products: their prices and details will be replaced with the values in this file.</Notice>
              )}
              {job.productMatches?.length > 0 && <ProductMatchReview job={job} onChange={setJob} />}
              <Card
                title="Preview"
                bodyClassName="p-0"
                actions={
                  <>
                    <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]">
                      {[["issues", "Rows with issues"], ["rejected", "Rejected"], ["all", "All rows"]].map(([k, l]) => (
                        <button key={k} type="button" onClick={() => { setRowFilter(k); setRowPage(1); }} className={`rounded px-2 py-0.5 font-medium ${rowFilter === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085]"}`}>
                          {l}
                        </button>
                      ))}
                    </div>
                    {job.counts?.rejected > 0 && (
                      <button type="button" className={buttonSecondary} onClick={() => void apiService.downloadImportErrorReport(job.id)}>
                        <Download className="h-3.5 w-3.5" /> Rejected rows (CSV)
                      </button>
                    )}
                  </>
                }
              >
                <PreviewTable rows={rows} mapping={job.mapping} def={def} />
                {rows && rows.total > rows.limit && (
                  <PaginationBar page={rowPage} totalPages={Math.ceil(rows.total / rows.limit)} totalItems={rows.total} onPageChange={setRowPage} />
                )}
              </Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className={buttonDanger} onClick={() => setConfirmCancel(true)}>Cancel import</button>
                <div className="flex items-center gap-3">
                  {job.counts?.rejected > 0 && ready > 0 && (
                    <span className="text-[11px] text-[#667085]">Rejected rows are left out. Fix them and import the error file later.</span>
                  )}
                  {pendingMatches > 0 && <span className="text-[11px] text-[#B54708]">Confirm {pendingMatches} product match(es) first.</span>}
                  <button type="button" className={buttonPrimary} disabled={ready === 0 || busy || pendingMatches > 0} onClick={() => void confirmImport()}>
                    {ready === 0 ? "Nothing to import" : `Import ${formatNumber(ready)} rows`}
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}

      {step === "import" && job && (
        <Card>
          {!result ? (
            <>
              <ProgressBar {...progress} />
              <p className="mt-2 text-[11px] text-[#667085]">
                Importing in small batches. If you leave this page, the import pauses and can be resumed from Import History.
              </p>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" className={buttonSecondary} onClick={() => { stopRef.current = true; navigate(`/dashboard/data-import/${job.id}`); }} disabled={!busy}>
                  Pause
                </button>
              </div>
            </>
          ) : (
            <ImportSummary job={job} result={result} typeLabel={def?.label} />
          )}
        </Card>
      )}

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this import?"
        description="Rows that are not yet imported are discarded. Records already imported stay. You can upload the file again later."
        confirmLabel="Cancel import"
        danger
        onConfirm={() => void cancelJob()}
        onCancel={() => setConfirmCancel(false)}
      />
    </div>
  );
}

function PreviewTable({ rows, mapping, def }) {
  if (!rows) return <div className="p-4"><LoadingState message="Loading rows..." /></div>;
  if (!rows.items.length) return <p className="px-4 py-6 text-center text-xs text-[#667085]">No rows in this view.</p>;
  const mapped = def.fields.filter((f) => mapping?.[f.key]).slice(0, 6);
  const idx = new Map(rows.headers.map((h, i) => [h, i]));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-left text-xs">
        <thead>
          <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium text-[#667085]">
            <th className="px-3 py-2">Row</th>
            <th className="px-3 py-2">Status</th>
            {mapped.map((f) => <th key={f.key} className="px-3 py-2">{f.label}</th>)}
            <th className="px-3 py-2">Problems</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E4E7EC]">
          {rows.items.map((r) => (
            <tr key={r.rowNumber} className="align-top">
              <td className="px-3 py-2 text-[#667085]">{r.rowNumber + 1}</td>
              <td className="px-3 py-2"><RowStatus status={r.status} /></td>
              {mapped.map((f) => (
                <td key={f.key} className="max-w-[160px] truncate px-3 py-2">{r.raw[idx.get(mapping[f.key])]}</td>
              ))}
              <td className="px-3 py-2 text-[11px]">
                {(r.issues || []).map((i, k) => (
                  <div key={k} className={i.level === "error" ? "text-[#B42318]" : "text-[#B54708]"}>{i.message}</div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ImportSummary({ job, result, typeLabel }) {
  const s = result?.summary || job.summary || {};
  const c = result?.counts || job.counts || {};
  const facts = [
    ["Rows imported", formatNumber(c.committed)],
    s.invoices !== undefined && ["Invoices", formatNumber(s.invoices)],
    s.returns ? ["Returns", formatNumber(s.returns)] : null,
    s.dateFrom && ["Date range", `${formatDateShort(s.dateFrom)} – ${formatDateShort(s.dateTo)}`],
    s.salesAmount !== undefined && ["Sales value", formatINR(s.salesAmount, 2)],
    s.returnsAmount ? ["Returns value", formatINR(s.returnsAmount, 2)] : null,
    s.productsCreated ? ["New products created", formatNumber(s.productsCreated)] : null,
    s.customersCreated ? ["New customers", formatNumber(s.customersCreated)] : null,
    s.suppliersCreated ? ["New suppliers", formatNumber(s.suppliersCreated)] : null,
    s.created !== undefined && ["Created", formatNumber(s.created)],
    s.updated !== undefined && ["Updated", formatNumber(s.updated)],
    s.unchanged ? ["Existing, left unchanged", formatNumber(s.unchanged)] : null,
    s.products !== undefined && job.importType === "opening_inventory" ? ["Products with stock", formatNumber(s.products)] : null,
    s.batches ? ["Batches", formatNumber(s.batches)] : null,
    s.valueAtCost ? ["Stock value at cost", formatINR(s.valueAtCost, 2)] : null,
    ["Rejected rows", formatNumber(c.rejected)],
    ["Duplicates skipped", formatNumber(c.duplicate)],
  ].filter(Boolean);
  return (
    <div>
      <div className="flex items-center gap-2">
        <CheckCircle2 className="h-5 w-5 text-[#174D36]" />
        <h2 className="text-sm font-semibold text-[#18221D]">{typeLabel} import finished</h2>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-[11px] text-[#667085]">{k}</dt>
            <dd className="font-semibold text-[#18221D]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        {c.rejected > 0 && (
          <button type="button" className={buttonSecondary} onClick={() => void apiService.downloadImportErrorReport(job.id)}>
            <Download className="h-3.5 w-3.5" /> Download rejected rows
          </button>
        )}
        <Link to={`/dashboard/data-import/${job.id}`} className={buttonSecondary}>
          <FileSpreadsheet className="h-3.5 w-3.5" /> Import details
        </Link>
        <Link to="/dashboard/data-import/new" className={buttonSecondary}>Import another file</Link>
        <Link to={`/dashboard/business-migration/complete?job=${job.id}`} className={buttonPrimary}>Initialize dashboard features</Link>
      </div>
    </div>
  );
}

export function ProductMatchReview({ job, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const decide = async (payload) => {
    setBusy(true);
    setError("");
    try {
      onChange(await apiService.reviewProductMatches(job.id, payload));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const matches = job.productMatches;
  return (
    <Card
      title={`Review possible product matches (${matches.length})`}
      bodyClassName="p-0"
      actions={
        <>
          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void decide({ all: "use_existing" })}>Use existing for all</button>
          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void decide({ all: "create_new" })}>Create all as new</button>
        </>
      }
    >
      <p className="px-4 pt-3 text-[11px] text-[#667085]">
        These products in the file are not in your catalogue by SKU, but their names look like products you already have. Choose for each one, so the import does not create duplicates.
      </p>
      {error && <div className="px-4 pt-2"><Notice tone="error">{error}</Notice></div>}
      <div className="overflow-x-auto">
        <table className="mt-2 w-full min-w-[720px] text-left text-xs">
          <thead>
            <tr className="border-y border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium text-[#667085]">
              <th className="px-3 py-2">In the file</th>
              <th className="px-3 py-2">Existing product</th>
              <th className="px-3 py-2">Similarity</th>
              <th className="px-3 py-2">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E7EC]">
            {matches.slice(0, 200).map((m) => (
              <tr key={m.key}>
                <td className="px-3 py-2">
                  <div className="font-medium text-[#18221D]">{m.fileName || "—"}</div>
                  <div className="text-[11px] text-[#667085]">{m.fileSku || "No SKU"}</div>
                </td>
                <td className="px-3 py-2">
                  <div className="font-medium text-[#18221D]">{m.candidateName}</div>
                  <div className="text-[11px] text-[#667085]">{m.candidateSku}</div>
                </td>
                <td className="px-3 py-2">{Math.round((m.score || 0) * 100)}%</td>
                <td className="px-3 py-2">
                  <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]">
                    {[["use_existing", "Same product"], ["create_new", "Different product"]].map(([k, l]) => (
                      <button
                        key={k}
                        type="button"
                        disabled={busy}
                        onClick={() => void decide({ decisions: { [m.key]: k } })}
                        className={`rounded px-2 py-0.5 font-medium ${m.decision === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085]"}`}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {matches.length > 200 && <p className="px-4 py-2 text-[11px] text-[#667085]">Showing the first 200. Use the buttons above to decide the rest together.</p>}
    </Card>
  );
}
