import { Link } from "react-router-dom";
import { useAsyncData } from "../../hooks/useAsyncData";
import { apiService } from "../../services/api";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { ROW_STATUS, STATUS_LABELS } from "../../utils/importFile";
import { formatDateTime, formatNumber } from "../../utils/formatters";

export function useImportTypes() {
  return useAsyncData(() => apiService.getImportTypes(), []);
}

export function JobStatus({ status }) {
  const [label, tone] = STATUS_LABELS[status] || [status, "slate"];
  return <StatusBadge label={label} tone={tone} />;
}

export function RowStatus({ status }) {
  const [label, tone] = ROW_STATUS[status] || [status, "slate"];
  return <StatusBadge label={label} tone={tone} />;
}

/** Commits batches until the server reports done. Safe to stop and call again later. */
export async function runProcessing(jobId, { onUpdate, isCancelled }) {
  for (;;) {
    if (isCancelled?.()) return null;
    const res = await apiService.processImportJob(jobId);
    onUpdate?.(res);
    if (res.done) return res;
  }
}

export function CountsGrid({ counts = {}, expected }) {
  const items = [
    ["Rows in file", expected ?? counts.received],
    ["Ready", (counts.valid || 0) + (counts.warning || 0)],
    ["With warnings", counts.warning],
    ["Rejected", counts.rejected],
    ["Duplicates skipped", counts.duplicate],
    ["Imported", counts.committed],
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#E4E7EC] bg-[#E4E7EC] sm:grid-cols-3 lg:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label} className="bg-white px-3 py-2.5">
          <dt className="text-[11px] text-[#667085]">{label}</dt>
          <dd className="mt-0.5 text-base font-semibold text-[#18221D]">{formatNumber(value || 0)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function JobsTable({ jobs, types, compact = false }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-xs">
        <thead>
          <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
            <th className="px-4 py-2">File</th>
            <th className="px-4 py-2">Type</th>
            <th className="px-4 py-2">Status</th>
            <th className="px-4 py-2 text-right">Rows</th>
            <th className="px-4 py-2 text-right">Imported</th>
            <th className="px-4 py-2 text-right">Rejected</th>
            {!compact && <th className="px-4 py-2">By</th>}
            <th className="px-4 py-2">Started</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E4E7EC]">
          {jobs.map((j) => (
            <tr key={j.id} className="hover:bg-[#F5F6F8]">
              <td className="max-w-[240px] px-4 py-2.5">
                <Link to={`/dashboard/data-import/${j.id}`} className="block truncate font-medium text-[#174D36] hover:underline">
                  {j.fileName}
                </Link>
              </td>
              <td className="px-4 py-2.5 text-[#344054]">{types?.[j.importType]?.label || j.importType}</td>
              <td className="px-4 py-2.5"><JobStatus status={j.status} /></td>
              <td className="px-4 py-2.5 text-right">{formatNumber(j.expectedRows)}</td>
              <td className="px-4 py-2.5 text-right">{formatNumber(j.counts?.committed || 0)}</td>
              <td className="px-4 py-2.5 text-right">{formatNumber(j.counts?.rejected || 0)}</td>
              {!compact && <td className="px-4 py-2.5 text-[#667085]">{j.createdByName}</td>}
              <td className="px-4 py-2.5 text-[11px] text-[#667085]">{formatDateTime(j.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
