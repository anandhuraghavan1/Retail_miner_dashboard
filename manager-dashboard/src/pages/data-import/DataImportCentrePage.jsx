import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Download, Plus } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { EmptyState, LoadingState, PageHeader } from "../../components/ui/PageHeader";
import { Card, Notice, buttonPrimary, buttonSecondary } from "../../components/ui/Form";
import { downloadTemplate } from "../../utils/importFile";
import { formatDateTime } from "../../utils/formatters";
import { JobsTable, useImportTypes } from "./shared";

const ORDER = ["products", "categories", "opening_inventory", "sales", "customers", "suppliers", "purchases", "stock_movements"];

export default function DataImportCentrePage() {
  const { can, workspace } = useAuth();
  const { data: typeData, loading, error } = useImportTypes();
  const { data: recent } = useAsyncData(() => apiService.getImportJobs({ limit: 5 }), []);
  const [open, setOpen] = useState(null);
  const types = typeData?.types || {};
  const canImport = can("imports.manage");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Data Import Centre"
        subtitle="Bring in records from your billing, POS or ERP software as CSV or Excel files."
        actions={
          canImport && (
            <Link to="/dashboard/data-import/new" className={buttonPrimary}>
              <Plus className="h-3.5 w-3.5" /> New import
            </Link>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#667085]">
        <span>
          Last import: <strong className="text-[#18221D]">{workspace?.dataStatus?.lastSyncAt ? formatDateTime(workspace.dataStatus.lastSyncAt) : "never"}</strong>
        </span>
        <span>Order that works best: products → opening inventory → sales and the rest.</span>
      </div>

      {!canImport && <Notice>You can view imports. Ask an owner or manager for the “Import data” permission to upload files.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {loading ? (
        <LoadingState message="Loading import types..." />
      ) : (
        <Card title="What you can import" bodyClassName="divide-y divide-[#E4E7EC]">
          {ORDER.filter((k) => types[k]).map((key) => {
            const t = types[key];
            const required = t.fields.filter((f) => f.required);
            const expanded = open === key;
            return (
              <div key={key} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setOpen(expanded ? null : key)}
                    aria-expanded={expanded}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left"
                  >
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
                    {canImport && (
                      <Link to={`/dashboard/data-import/new?type=${key}`} className={buttonSecondary}>
                        Import
                      </Link>
                    )}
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
                    <p className="mt-2 text-[11px] text-[#667085]">
                      {required.length} required field{required.length === 1 ? "" : "s"}. Column names do not have to match: you map them after uploading.
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}

      <Card
        title="Recent imports"
        bodyClassName="p-0"
        actions={<Link to="/dashboard/data-import/history" className="text-xs font-medium text-[#174D36] hover:underline">View all</Link>}
      >
        {recent?.items?.length ? (
          <JobsTable jobs={recent.items} types={types} compact />
        ) : (
          <div className="p-4">
            <EmptyState title="No imports yet" description="Start with your product catalogue, then your sales history." />
          </div>
        )}
      </Card>
    </div>
  );
}
