import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Download } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { LoadingState, PageHeader, PaginationBar } from "../../components/ui/PageHeader";
import { Card, Notice, buttonDanger, buttonPrimary, buttonSecondary } from "../../components/ui/Form";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { formatDateTime, formatNumber } from "../../utils/formatters";
import { CountsGrid, JobStatus, RowStatus, runProcessing, useImportTypes } from "./shared";
import { ImportSummary, ProductMatchReview } from "./NewImportPage";

export default function ImportJobDetailsPage() {
  const { id } = useParams();
  const { can, workspace } = useAuth();
  const { data: typeData } = useImportTypes();
  const { data: job, setData: setJob, loading, error } = useAsyncData(() => apiService.getImportJob(id), [id]);
  const [filter, setFilter] = useState("issues");
  const [page, setPage] = useState(1);
  const { data: rows } = useAsyncData(
    () => apiService.getImportRows(id, { status: filter === "all" ? undefined : filter, page, limit: 50 }),
    [id, filter, page, job?.status]
  );
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const stopRef = useRef(false);
  useEffect(() => () => { stopRef.current = true; }, []);

  if (loading) return <LoadingState message="Loading import..." />;
  if (error || !job) return <Notice tone="error">{error || "Import not found."}</Notice>;

  const def = typeData?.types?.[job.importType];
  const canManage = can("imports.manage");
  const branch = workspace?.branches?.find((b) => b.id === job.branchId);
  const ready = (job.counts?.valid || 0) + (job.counts?.warning || 0);

  const resume = async () => {
    setBusy(true);
    setActionError("");
    stopRef.current = false;
    try {
      await runProcessing(job.id, {
        isCancelled: () => stopRef.current,
        onUpdate: (r) => setJob((j) => ({ ...j, counts: r.counts, status: r.done ? r.status : "processing" })),
      });
      setJob(await apiService.getImportJob(job.id));
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setConfirmCancel(false);
    stopRef.current = true;
    try {
      setJob(await apiService.cancelImportJob(job.id));
    } catch (err) {
      setActionError(err.message);
    }
  };

  const rollback = async () => {
    setConfirmRollback(false);
    setBusy(true);
    setActionError("");
    try {
      setJob(await apiService.rollbackImportJob(job.id));
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const finished = ["completed", "completed_with_errors", "cancelled"].includes(job.status);
  const canRollback = canManage && finished && !job.rolledBackAt && job.importType !== "opening_inventory";
  const rb = job.rollbackSummary || {};
  const mappingEntries = Object.entries(job.mapping || {});

  return (
    <div className="space-y-4">
      <PageHeader
        title={job.fileName}
        subtitle={`${def?.label || job.importType} • ${branch?.name || "Branch"} • started ${formatDateTime(job.createdAt)} by ${job.createdByName || "—"}`}
        actions={
          <>
            <JobStatus status={job.status} />
            <Link to="/dashboard/data-import/history" className={buttonSecondary}>All imports</Link>
          </>
        }
      />

      {actionError && <Notice tone="error">{actionError}</Notice>}
      {job.error && job.status === "processing" && <Notice tone="warning">Last batch failed: {job.error}. Resuming is safe: nothing is imported twice.</Notice>}
      {job.duplicateOfJobId && (
        <Notice>
          This file was imported before (<Link className="underline" to={`/dashboard/data-import/${job.duplicateOfJobId}`}>earlier import</Link>). Records that already existed were skipped.
        </Notice>
      )}

      {job.rolledBackAt && (
        <Notice tone="warning">
          Rolled back on {formatDateTime(job.rolledBackAt)}.
          {rb.transactionsRemoved !== undefined && ` ${formatNumber(rb.transactionsRemoved)} invoices removed.`}
          {rb.purchasesRemoved !== undefined && ` ${formatNumber(rb.purchasesRemoved)} purchases removed.`}
          {rb.movementsRemoved !== undefined && ` ${formatNumber(rb.movementsRemoved)} movements removed.`}
          {rb.products?.removed ? ` ${formatNumber(rb.products.removed)} products it created were removed.` : ""}
          {rb.products?.kept ? ` ${formatNumber(rb.products.kept)} products it created are still used elsewhere and were kept.` : ""}
          {rb.customers?.removed ? ` ${formatNumber(rb.customers.removed)} customers removed.` : ""}
          {rb.note ? ` ${rb.note}` : ""}
        </Notice>
      )}

      <CountsGrid counts={job.counts} expected={job.expectedRows} />
      {canManage && job.status === "validated" && job.productMatches?.length > 0 && <ProductMatchReview job={job} onChange={setJob} />}

      {canManage && job.status === "uploading" && (
        <Notice tone="warning">
          The upload stopped before all rows arrived ({formatNumber(job.counts?.received || 0)} of {formatNumber(job.expectedRows)}). Nothing has been imported.
          Cancel this one and <Link className="underline" to={`/dashboard/data-import/new?type=${job.importType}`}>upload the file again</Link>.
        </Notice>
      )}
      {canManage && (job.status === "validated" || job.status === "processing") && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#344054]">
              {job.status === "validated"
                ? `${formatNumber(ready)} rows are validated and waiting for confirmation.`
                : `Paused with ${formatNumber(ready)} rows still to import. Resuming continues where it stopped.`}
            </p>
            <div className="flex gap-2">
              <button type="button" className={buttonDanger} onClick={() => setConfirmCancel(true)} disabled={busy}>Cancel import</button>
              <button type="button" className={buttonPrimary} onClick={() => void resume()} disabled={busy || ready === 0}>
                {busy ? "Importing..." : job.status === "validated" ? `Import ${formatNumber(ready)} rows` : "Resume import"}
              </button>
            </div>
          </div>
        </Card>
      )}
      {canManage && job.status === "uploading" && (
        <div className="flex justify-end"><button type="button" className={buttonDanger} onClick={() => setConfirmCancel(true)}>Cancel import</button></div>
      )}

      {(job.status === "completed" || job.status === "completed_with_errors") && !job.rolledBackAt && (
        <Card><ImportSummary job={job} typeLabel={def?.label} /></Card>
      )}
      {canRollback && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#344054]">
              Imported the wrong file? Rolling back removes the records this import added. Records that existed before, and changes made since, are kept.
            </p>
            <button type="button" className={buttonDanger} disabled={busy} onClick={() => setConfirmRollback(true)}>Roll back this import</button>
          </div>
        </Card>
      )}

      <Card
        title="Rows"
        bodyClassName="p-0"
        actions={
          <>
            <div className="inline-flex rounded-md border border-[#E4E7EC] bg-[#F5F6F8] p-0.5 text-[11px]">
              {[["issues", "With issues"], ["rejected", "Rejected"], ["committed", "Imported"], ["all", "All"]].map(([k, l]) => (
                <button key={k} type="button" onClick={() => { setFilter(k); setPage(1); }} className={`rounded px-2 py-0.5 font-medium ${filter === k ? "bg-white text-[#174D36] shadow-xs" : "text-[#667085]"}`}>{l}</button>
              ))}
            </div>
            <button type="button" className={buttonSecondary} onClick={() => void apiService.downloadImportErrorReport(job.id)} disabled={!job.counts?.rejected}>
              <Download className="h-3.5 w-3.5" /> Rejected rows
            </button>
            <button type="button" className={buttonSecondary} onClick={() => void apiService.downloadImportErrorReport(job.id, "all")}>
              <Download className="h-3.5 w-3.5" /> All issues
            </button>
          </>
        }
      >
        {!rows ? (
          <div className="p-4"><LoadingState message="Loading rows..." /></div>
        ) : rows.items.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-[#667085]">No rows in this view.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium text-[#667085]">
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Values</th>
                    <th className="px-3 py-2">Problems</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC]">
                  {rows.items.map((r) => (
                    <tr key={r.rowNumber} className="align-top">
                      <td className="px-3 py-2 text-[#667085]">{r.rowNumber + 1}</td>
                      <td className="px-3 py-2"><RowStatus status={r.status} /></td>
                      <td className="max-w-[380px] truncate px-3 py-2 text-[11px] text-[#344054]" title={r.raw.join(" | ")}>{r.raw.filter(Boolean).join(" | ")}</td>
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
            {rows.total > rows.limit && (
              <PaginationBar page={page} totalPages={Math.ceil(rows.total / rows.limit)} totalItems={rows.total} onPageChange={setPage} />
            )}
          </>
        )}
      </Card>

      <Card title="Column mapping used">
        {mappingEntries.length ? (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {mappingEntries.map(([field, header]) => (
              <div key={field} className="flex justify-between gap-2 border-b border-[#F0F1F3] py-1">
                <dt className="text-[#667085]">{def?.fields.find((f) => f.key === field)?.label || field}</dt>
                <dd className="truncate font-medium text-[#18221D]">{header}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-xs text-[#667085]">No mapping recorded.</p>
        )}
        <p className="mt-3 text-[11px] text-[#667085]">
          File fingerprint (SHA-256): <span className="font-mono">{job.fileHash?.slice(0, 16)}…</span> • Date format: {job.options?.dateFormat || "auto"}
        </p>
      </Card>

      <ConfirmDialog
        open={confirmRollback}
        title="Roll back this import?"
        description="Invoices, purchases or records added by this import are deleted. Products and customers it created are deleted only if nothing else uses them. This cannot be undone, but you can import the file again."
        confirmLabel="Roll back"
        danger
        onConfirm={() => void rollback()}
        onCancel={() => setConfirmRollback(false)}
      />
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this import?"
        description="Rows not yet imported are discarded. Records already imported stay in your workspace."
        confirmLabel="Cancel import"
        danger
        onConfirm={() => void cancel()}
        onCancel={() => setConfirmCancel(false)}
      />
    </div>
  );
}
