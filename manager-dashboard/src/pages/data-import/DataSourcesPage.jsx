import { useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { EmptyState, LoadingState, PageHeader } from "../../components/ui/PageHeader";
import { Card, Field, Notice, buttonPrimary, buttonSecondary, inputClass } from "../../components/ui/Form";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { formatDateTime, formatNumber } from "../../utils/formatters";
import { useImportTypes } from "./shared";

const TYPES = {
  billing_software: "Billing software",
  pos: "POS system",
  erp: "ERP",
  accounting: "Accounting software",
  spreadsheet: "Spreadsheet",
  other: "Other",
};

const EMPTY = { name: "", type: "billing_software", software: "", branchId: "", notes: "" };

export default function DataSourcesPage() {
  const { can, workspace } = useAuth();
  const canManage = can("imports.manage");
  const { data: sources, loading, error, reload } = useAsyncData(() => apiService.getDataSources(), []);
  const { data: templates, reload: reloadTemplates } = useAsyncData(() => apiService.getMappingTemplates(), []);
  const { data: typeData } = useImportTypes();
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      await apiService.saveDataSource({ ...form, branchId: form.branchId || null });
      setNotice(form.id ? "Data source updated." : "Data source added.");
      setForm(null);
      await reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const deleteTemplate = async () => {
    try {
      await apiService.deleteMappingTemplate(deleting.id);
      setNotice(`Template “${deleting.name}” deleted.`);
      await reloadTemplates();
    } catch (err) {
      setNotice(err.message);
    } finally {
      setDeleting(null);
    }
  };

  const branchName = (id) => workspace?.branches?.find((b) => b.id === id)?.name || "All branches";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Data Sources"
        subtitle="The systems your records come from, and the column mappings saved for each export."
        actions={canManage && !form && (
          <button type="button" className={buttonPrimary} onClick={() => setForm(EMPTY)}><Plus className="h-3.5 w-3.5" /> Add data source</button>
        )}
      />
      {notice && <Notice tone="success">{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {form && (
        <Card title={form.id ? "Edit data source" : "Add data source"}>
          <form onSubmit={save} className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {formError && <Notice tone="error" className="md:col-span-2">{formError}</Notice>}
            <Field label="Name" required>
              <input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Counter 1 billing" required />
            </Field>
            <Field label="Type">
              <select className={inputClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Software" hint="e.g. Tally, Marg, GoFrugal, Busy, Vyapar">
              <input className={inputClass} value={form.software || ""} onChange={(e) => setForm({ ...form, software: e.target.value })} />
            </Field>
            <Field label="Branch">
              <select className={inputClass} value={form.branchId || ""} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                <option value="">All branches</option>
                {(workspace?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="Notes" className="md:col-span-2">
              <input className={inputClass} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2 md:col-span-2">
              <button type="button" className={buttonSecondary} onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className={buttonPrimary} disabled={saving}>{saving ? "Saving..." : "Save"}</button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <LoadingState message="Loading data sources..." />
      ) : !sources?.length ? (
        <EmptyState title="No data sources yet" description="Add the billing or ERP software you export from, so imports and saved mappings stay organised." />
      ) : (
        <Card bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                  <th className="px-4 py-2">Name</th>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Branch</th>
                  <th className="px-4 py-2 text-right">Imports</th>
                  <th className="px-4 py-2 text-right">Rows imported</th>
                  <th className="px-4 py-2">Last import</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {sources.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#18221D]">{s.name}</div>
                      {s.software && <div className="text-[11px] text-[#667085]">{s.software}</div>}
                    </td>
                    <td className="px-4 py-2.5">{TYPES[s.type] || s.type}</td>
                    <td className="px-4 py-2.5">{branchName(s.branchId)}</td>
                    <td className="px-4 py-2.5 text-right">{formatNumber(s.jobCount)}</td>
                    <td className="px-4 py-2.5 text-right">{formatNumber(s.rowsImported)}</td>
                    <td className="px-4 py-2.5 text-[11px] text-[#667085]">{s.lastImportAt ? formatDateTime(s.lastImportAt) : "Never"}</td>
                    <td className="px-4 py-2.5"><StatusBadge label={s.status === "active" ? "Active" : "Archived"} tone={s.status === "active" ? "green" : "slate"} /></td>
                    <td className="px-4 py-2.5 text-right">
                      {canManage && (
                        <div className="flex justify-end gap-1.5">
                          <Link to={`/dashboard/data-import/new?source=${s.id}`} className={buttonSecondary}>Import</Link>
                          <button type="button" className={buttonSecondary} onClick={() => setForm({ ...EMPTY, ...s, branchId: s.branchId || "" })}>Edit</button>
                          <button
                            type="button"
                            className={buttonSecondary}
                            onClick={async () => {
                              await apiService.saveDataSource({ id: s.id, status: s.status === "active" ? "archived" : "active" });
                              await reload();
                            }}
                          >
                            {s.status === "active" ? "Archive" : "Restore"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title="Saved column mappings" subtitle="Applied automatically when you upload a file with the same columns." bodyClassName="p-0">
        {!templates?.length ? (
          <p className="px-4 py-5 text-xs text-[#667085]">No saved mappings. Tick “Save this mapping” while importing to create one.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                  <th className="px-4 py-2">Name</th>
                  <th className="px-4 py-2">Import type</th>
                  <th className="px-4 py-2">Source</th>
                  <th className="px-4 py-2 text-right">Columns</th>
                  <th className="px-4 py-2 text-right">Times used</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {templates.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-medium text-[#18221D]">{t.name}</td>
                    <td className="px-4 py-2.5">{typeData?.types?.[t.importType]?.label || t.importType}</td>
                    <td className="px-4 py-2.5">{sources?.find((s) => s.id === t.dataSourceId)?.name || "—"}</td>
                    <td className="px-4 py-2.5 text-right">{t.headers?.length || 0}</td>
                    <td className="px-4 py-2.5 text-right">{formatNumber(t.useCount)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {canManage && (
                        <button type="button" className="rounded p-1 text-[#667085] hover:bg-rose-50 hover:text-[#DC2626]" aria-label={`Delete ${t.name}`} onClick={() => setDeleting(t)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete saved mapping?"
        description={`“${deleting?.name}” will no longer be suggested for new uploads. Past imports are not affected.`}
        confirmLabel="Delete"
        danger
        onConfirm={() => void deleteTemplate()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
