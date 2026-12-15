import { useState } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { EmptyState, LoadingState, PageHeader, PaginationBar } from "../../components/ui/PageHeader";
import { Card, Notice, buttonPrimary } from "../../components/ui/Form";
import { STATUS_LABELS } from "../../utils/importFile";
import { JobsTable, useImportTypes } from "./shared";

export default function ImportHistoryPage() {
  const { can } = useAuth();
  const { data: typeData } = useImportTypes();
  const [page, setPage] = useState(1);
  const [importType, setImportType] = useState("");
  const [status, setStatus] = useState("");
  const { data, loading, error } = useAsyncData(
    () => apiService.getImportJobs({ page, limit: 20, importType, status }),
    [page, importType, status]
  );
  const types = typeData?.types || {};

  return (
    <div className="space-y-4">
      <PageHeader
        title="Import History"
        subtitle="Every file imported into this business, with its results and error reports."
        actions={can("imports.manage") && (
          <Link to="/dashboard/data-import/new" className={buttonPrimary}><Plus className="h-3.5 w-3.5" /> New import</Link>
        )}
      />
      <div className="flex flex-wrap gap-2 rounded-md border border-[#E4E7EC] bg-white p-3">
        <select aria-label="Import type" className="h-8 rounded border border-[#E4E7EC] bg-white px-2.5 text-xs" value={importType} onChange={(e) => { setImportType(e.target.value); setPage(1); }}>
          <option value="">All types</option>
          {Object.values(types).map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
        </select>
        <select aria-label="Status" className="h-8 rounded border border-[#E4E7EC] bg-white px-2.5 text-xs" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {loading ? (
        <LoadingState message="Loading imports..." />
      ) : !data?.items?.length ? (
        <EmptyState title="No imports found" description={importType || status ? "Try other filters." : "Imported files will be listed here."} />
      ) : (
        <Card bodyClassName="p-0">
          <JobsTable jobs={data.items} types={types} />
          <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />
        </Card>
      )}
    </div>
  );
}
