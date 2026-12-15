import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, KeyRound, Plus } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { EmptyState, LoadingState, PageHeader, PaginationBar } from "../../components/ui/PageHeader";
import { Card, Field, Notice, buttonDanger, buttonPrimary, buttonSecondary, inputClass } from "../../components/ui/Form";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { formatDateTime } from "../../utils/formatters";

const MODULE_LABELS = {
  retailIntelligence: ["Retail Intelligence", "Sales analysis, trends, forecasting and customer insights"],
  retailOperations: ["Retail Operations", "Inventory, stock movements, suppliers and purchase orders"],
  smartShopping: ["Smart Shopping", "IoT smart baskets, shopping sessions and automated checkout"],
};

export default function OrganizationSettingsPage() {
  const { can, workspace } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabs = [
    ["business", "Business", true],
    ["branches", "Branches", true],
    ["members", "Permissions & Logins", can("members.manage")],
    ["audit", "Activity log", can("audit.view")],
  ].filter(([, , ok]) => ok);
  const requestedTab = searchParams.get("tab");
  const [tab, setTab] = useState(
    tabs.some(([k]) => k === requestedTab) ? requestedTab : "business"
  );

  useEffect(() => {
    if (requestedTab && tabs.some(([k]) => k === requestedTab)) {
      setTab(requestedTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedTab]);

  return (
    <div className="space-y-4">
      <PageHeader title="Business & Team" subtitle={workspace?.name} />
      <div className="flex gap-1 border-b border-[#E4E7EC]" role="tablist">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            type="button"
            onClick={() => {
              setTab(key);
              setSearchParams(key === "business" ? {} : { tab: key });
            }}
            className={`-mb-px border-b-2 px-3 py-2 text-xs font-medium ${tab === key ? "border-[#174D36] text-[#174D36]" : "border-transparent text-[#667085] hover:text-[#18221D]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "business" && <BusinessTab />}
      {tab === "branches" && <BranchesTab />}
      {tab === "members" && <MembersTab />}
      {tab === "audit" && <AuditTab />}
    </div>
  );
}

function BusinessTab() {
  const { can, refresh } = useAuth();
  const editable = can("org.manage");
  const { data, loading, error, reload } = useAsyncData(() => apiService.getCurrentOrganization(), []);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [newKey, setNewKey] = useState(null);
  const [confirmKey, setConfirmKey] = useState(false);

  if (loading) return <LoadingState message="Loading business details..." />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const org = data.organization;
  const f = form || {
    name: org.name,
    phone: org.phone || "",
    email: org.email || "",
    gstin: org.gstin || "",
    timezone: org.timezone,
    modules: { ...org.modules },
  };

  const save = async () => {
    if (!Object.values(f.modules).some(Boolean)) {
      setMsg({ tone: "error", text: "Keep at least one module on." });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      await apiService.updateOrganization(f);
      await refresh();
      await reload();
      setForm(null);
      setMsg({ tone: "success", text: "Business details saved." });
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const rotate = async () => {
    setConfirmKey(false);
    try {
      const res = await apiService.rotateDeviceKey();
      setNewKey(res.deviceKey);
      await reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    }
  };

  const set = (k) => (e) => setForm({ ...f, [k]: e.target.value });

  return (
    <div className="space-y-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title="Business profile" subtitle={`Workspace ID ${org.id} • ${org.businessType || ""} • ${org.currency}`}>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field label="Business name"><input className={inputClass} value={f.name} onChange={set("name")} disabled={!editable} /></Field>
          <Field label="Business email"><input className={inputClass} value={f.email} onChange={set("email")} disabled={!editable} /></Field>
          <Field label="Phone"><input className={inputClass} value={f.phone} onChange={set("phone")} disabled={!editable} /></Field>
          <Field label="GSTIN"><input className={inputClass} value={f.gstin} onChange={set("gstin")} disabled={!editable} maxLength={15} /></Field>
          <Field label="Time zone" hint="Changing it changes how daily sales are grouped"><input className={inputClass} value={f.timezone} onChange={set("timezone")} disabled={!editable} /></Field>
        </div>
      </Card>

      <Card title="Modules" subtitle="Turning a module off hides its pages. No data is deleted.">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          {Object.entries(MODULE_LABELS).map(([key, [label, text]]) => (
            <label key={key} className={`flex gap-2 rounded-md border p-3 ${f.modules[key] ? "border-[#174D36] bg-[#F3F8F4]" : "border-[#E4E7EC]"}`}>
              <input
                type="checkbox"
                className="mt-0.5 accent-[#174D36]"
                checked={Boolean(f.modules[key])}
                disabled={!editable}
                onChange={(e) => setForm({ ...f, modules: { ...f.modules, [key]: e.target.checked } })}
              />
              <span>
                <span className="block text-xs font-semibold text-[#18221D]">{label}</span>
                <span className="block text-[11px] text-[#667085]">{text}</span>
              </span>
            </label>
          ))}
        </div>
        {editable && (
          <div className="mt-4 flex justify-end gap-2">
            {form && <button type="button" className={buttonSecondary} onClick={() => setForm(null)}>Discard</button>}
            <button type="button" className={buttonPrimary} disabled={!form || saving} onClick={() => void save()}>{saving ? "Saving..." : "Save changes"}</button>
          </div>
        )}
      </Card>

      {org.modules?.smartShopping && editable && (
        <Card title="Smart basket device key" subtitle="Baskets and checkout counters use this key to talk to RetailMiner. It is shown once.">
          {newKey ? (
            <div className="space-y-2">
              <Notice tone="warning">Copy this key now and configure your devices with it. It will not be shown again; the previous key stopped working.</Notice>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded border border-[#E4E7EC] bg-[#F5F6F8] px-2.5 py-1.5 font-mono text-xs">{newKey}</code>
                <button type="button" className={buttonSecondary} onClick={() => void navigator.clipboard?.writeText(newKey)}><Copy className="h-3.5 w-3.5" /> Copy</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#344054]">
                {org.deviceKeyPrefix ? <>Current key starts with <code className="font-mono">{org.deviceKeyPrefix}…</code></> : "No device key yet. Devices cannot connect until you create one."}
              </p>
              <button type="button" className={buttonSecondary} onClick={() => (org.deviceKeyPrefix ? setConfirmKey(true) : void rotate())}>
                <KeyRound className="h-3.5 w-3.5" /> {org.deviceKeyPrefix ? "Replace key" : "Create key"}
              </button>
            </div>
          )}
        </Card>
      )}
      <ConfirmDialog
        open={confirmKey}
        title="Replace the device key?"
        description="Devices using the current key are disconnected until you configure them with the new one."
        confirmLabel="Replace key"
        danger
        onConfirm={() => void rotate()}
        onCancel={() => setConfirmKey(false)}
      />
    </div>
  );
}

const EMPTY_BRANCH = { name: "", code: "", city: "", address: "", phone: "" };

function BranchesTab() {
  const { can, refresh } = useAuth();
  const editable = can("org.manage");
  const { data: branches, loading, error, reload } = useAsyncData(() => apiService.getBranches(), []);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);

  const save = async (payload, done) => {
    setSaving(true);
    setMsg(null);
    try {
      await apiService.saveBranch(payload);
      await reload();
      await refresh();
      setForm(null);
      setMsg({ tone: "success", text: done });
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState message="Loading branches..." />;
  if (error) return <Notice tone="error">{error}</Notice>;

  return (
    <div className="space-y-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {form && (
        <Card title={form.id ? "Edit branch" : "Add branch"}>
          <form
            className="grid grid-cols-1 gap-3 md:grid-cols-3"
            onSubmit={(e) => { e.preventDefault(); void save(form, form.id ? "Branch updated." : "Branch added."); }}
          >
            <Field label="Name" required><input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
            <Field label="Code"><input className={inputClass} value={form.code || ""} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
            <Field label="City"><input className={inputClass} value={form.city || ""} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
            <Field label="Address" className="md:col-span-2"><input className={inputClass} value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
            <Field label="Phone"><input className={inputClass} value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <div className="flex justify-end gap-2 md:col-span-3">
              <button type="button" className={buttonSecondary} onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className={buttonPrimary} disabled={saving}>{saving ? "Saving..." : "Save branch"}</button>
            </div>
          </form>
        </Card>
      )}
      <Card
        title="Branches"
        bodyClassName="p-0"
        actions={editable && !form && <button type="button" className={buttonPrimary} onClick={() => setForm(EMPTY_BRANCH)}><Plus className="h-3.5 w-3.5" /> Add branch</button>}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                <th className="px-4 py-2">Name</th><th className="px-4 py-2">Code</th><th className="px-4 py-2">City</th><th className="px-4 py-2">Status</th><th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {branches.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5 font-medium text-[#18221D]">{b.name}{b.isPrimary && <span className="ml-2 text-[10px] font-normal text-[#667085]">Primary</span>}</td>
                  <td className="px-4 py-2.5">{b.code}</td>
                  <td className="px-4 py-2.5">{b.city || "—"}</td>
                  <td className="px-4 py-2.5"><StatusBadge label={b.status === "inactive" ? "Inactive" : "Active"} tone={b.status === "inactive" ? "slate" : "green"} /></td>
                  <td className="px-4 py-2.5 text-right">
                    {editable && (
                      <div className="flex justify-end gap-1.5">
                        <button type="button" className={buttonSecondary} onClick={() => setForm({ ...EMPTY_BRANCH, ...b })}>Edit</button>
                        {!b.isPrimary && (
                          <button
                            type="button"
                            className={buttonSecondary}
                            onClick={() => void save({ id: b.id, status: b.status === "inactive" ? "active" : "inactive" }, "Branch updated.")}
                          >
                            {b.status === "inactive" ? "Reactivate" : "Deactivate"}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function MembersTab() {
  const { user, workspace } = useAuth();
  const { data: members, loading, error, reload } = useAsyncData(() => apiService.getMembers(), []);
  const { data: catalog } = useAsyncData(() => apiService.getPermissionCatalog(), []);
  const [invite, setInvite] = useState(null);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [msg, setMsg] = useState(null);
  const isOwner = workspace?.role === "owner";
  const branches = workspace?.branches || [];

  const run = async (fn, done) => {
    setMsg(null);
    try {
      await fn();
      await reload();
      setMsg({ tone: "success", text: done });
      return true;
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
      return false;
    }
  };

  if (loading) return <LoadingState message="Loading team..." />;
  if (error) return <Notice tone="error">{error}</Notice>;

  const roleOptions = isOwner ? ["owner", "manager", "staff"] : ["manager", "staff"];

  return (
    <div className="space-y-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {invite && catalog && (
        <Card
          title="Add Authorized Login"
          subtitle="Create a staff/manager login with a password and choose which dashboard sections they can access."
        >
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => apiService.addMember(invite), `Authorized login created for ${invite.email}.`)) {
                setInvite(null);
              }
            }}
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field label="Full Name" required>
                <input
                  type="text"
                  className={inputClass}
                  value={invite.name}
                  onChange={(e) => setInvite({ ...invite, name: e.target.value })}
                  placeholder="e.g., Arjun Nair"
                  required
                />
              </Field>
              <Field label="Login Email" required>
                <input
                  type="email"
                  className={inputClass}
                  value={invite.email}
                  onChange={(e) => setInvite({ ...invite, email: e.target.value })}
                  placeholder="staff@retailminer.in"
                  required
                />
              </Field>
              <Field label="Password (min 8 chars)" required>
                <input
                  type="password"
                  minLength={8}
                  className={inputClass}
                  value={invite.password}
                  onChange={(e) => setInvite({ ...invite, password: e.target.value })}
                  placeholder="Set initial password"
                  required
                />
              </Field>
              <Field label="Role" required>
                <select
                  className={inputClass}
                  value={invite.role}
                  onChange={(e) =>
                    setInvite({
                      ...invite,
                      role: e.target.value,
                      grantedPermissions: [],
                      revokedPermissions: [],
                    })
                  }
                >
                  {roleOptions.map((r) => (
                    <option key={r} value={r}>
                      {r[0].toUpperCase() + r.slice(1)}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="md:col-span-2">
                <BranchPicker
                  branches={branches}
                  value={invite.branchIds}
                  onChange={(branchIds) => setInvite({ ...invite, branchIds })}
                />
              </div>
            </div>

            {invite.role !== "owner" && (
              <div>
                <div className="mb-1.5 text-xs font-medium text-[#18221D]">
                  Allowed Dashboard Sections
                </div>
                <div className="grid grid-cols-1 gap-1.5 rounded border border-[#E4E7EC] bg-[#F5F6F8] p-3 md:grid-cols-2">
                  {Object.entries(catalog.permissions).map(([key, label]) => {
                    const byRole = (catalog.roles[invite.role] || []).includes(key);
                    const on =
                      (byRole && !invite.revokedPermissions.includes(key)) ||
                      invite.grantedPermissions.includes(key);
                    return (
                      <label key={key} className="flex items-start gap-2 text-[11px] text-[#344054]">
                        <input
                          type="checkbox"
                          className="mt-0.5 accent-[#174D36]"
                          checked={on}
                          onChange={(e) => {
                            const g = new Set(invite.grantedPermissions);
                            const r = new Set(invite.revokedPermissions);
                            if (e.target.checked) {
                              r.delete(key);
                              if (!byRole) g.add(key);
                            } else {
                              g.delete(key);
                              if (byRole) r.add(key);
                            }
                            setInvite({
                              ...invite,
                              grantedPermissions: [...g],
                              revokedPermissions: [...r],
                            });
                          }}
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" className={buttonSecondary} onClick={() => setInvite(null)}>
                Cancel
              </button>
              <button type="submit" className={buttonPrimary}>
                Create Authorized Login
              </button>
            </div>
          </form>
        </Card>
      )}

      {editing && catalog && (
        <Card title={`Access for ${editing.email}`}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="Role">
              <select className={inputClass} value={editing.role} onChange={(e) => setEditing({ ...editing, role: e.target.value, grantedPermissions: [], revokedPermissions: [] })} disabled={editing.role === "owner" && !isOwner}>
                {(editing.role === "owner" || isOwner ? ["owner", "manager", "staff"] : roleOptions).map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
              </select>
            </Field>
            <BranchPicker branches={branches} value={editing.branchIds} onChange={(branchIds) => setEditing({ ...editing, branchIds })} />
          </div>
          {editing.role !== "owner" && (
            <div className="mt-3">
              <div className="mb-1 text-xs font-medium text-[#18221D]">Permissions</div>
              <div className="grid grid-cols-1 gap-1 md:grid-cols-2">
                {Object.entries(catalog.permissions).map(([key, label]) => {
                  const byRole = (catalog.roles[editing.role] || []).includes(key);
                  const on = (byRole && !editing.revokedPermissions.includes(key)) || editing.grantedPermissions.includes(key);
                  return (
                    <label key={key} className="flex items-start gap-2 text-[11px] text-[#344054]">
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-[#174D36]"
                        checked={on}
                        onChange={(e) => {
                          const g = new Set(editing.grantedPermissions);
                          const r = new Set(editing.revokedPermissions);
                          if (e.target.checked) { r.delete(key); if (!byRole) g.add(key); } else { g.delete(key); if (byRole) r.add(key); }
                          setEditing({ ...editing, grantedPermissions: [...g], revokedPermissions: [...r] });
                        }}
                      />
                      <span>{label}{byRole ? "" : <span className="text-[#98A2B3]"> (extra)</span>}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className={buttonSecondary} onClick={() => setEditing(null)}>Cancel</button>
            <button
              type="button"
              className={buttonPrimary}
              onClick={async () => {
                const { role, branchIds, grantedPermissions, revokedPermissions } = editing;
                if (await run(() => apiService.updateMember(editing.id, { role, branchIds, grantedPermissions, revokedPermissions }), "Access updated.")) setEditing(null);
              }}
            >
              Save access
            </button>
          </div>
        </Card>
      )}

      <Card
        title="Authorized Logins & Section Permissions"
        bodyClassName="p-0"
        actions={
          !invite && (
            <button
              type="button"
              className={buttonPrimary}
              onClick={() =>
                setInvite({
                  name: "",
                  email: "",
                  password: "",
                  role: "staff",
                  branchIds: [],
                  grantedPermissions: [],
                  revokedPermissions: [],
                })
              }
            >
              <Plus className="h-3.5 w-3.5" /> Add Authorized Login
            </button>
          )
        }
      >
        {!members.length ? (
          <div className="p-4"><EmptyState title="No authorized logins" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                  <th className="px-4 py-2">Login User</th>
                  <th className="px-4 py-2">Role</th>
                  <th className="px-4 py-2">Allowed Sections</th>
                  <th className="px-4 py-2">Branches</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {members.map((m) => {
                  const self = m.userId === user?.id;
                  const isSuperAdmin = String(m.email || "").toLowerCase() === "admin@gmail.com";
                  const locked = isSuperAdmin || (m.role === "owner" && !isOwner);
                  const effective = new Set(catalog?.roles?.[m.role] || []);
                  if (m.role !== "owner") {
                    (m.grantedPermissions || []).forEach((p) => effective.add(p));
                    (m.revokedPermissions || []).forEach((p) => effective.delete(p));
                  }
                  return (
                    <tr key={m.id}>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5 font-medium text-[#18221D]">
                          <span>{m.name || m.email}</span>
                          {self && <span className="text-[10px] text-[#667085]">(you)</span>}
                          {isSuperAdmin && <StatusBadge label="Super Admin" tone="green" />}
                        </div>
                        {m.name && <div className="text-[11px] text-[#667085]">{m.email}</div>}
                      </td>
                      <td className="px-4 py-2.5 capitalize">{m.role}</td>
                      <td className="px-4 py-2.5 text-[11px] text-[#344054]">
                        {m.role === "owner"
                          ? "All sections"
                          : `${effective.size} section(s)`}
                      </td>
                      <td className="px-4 py-2.5 text-[#344054]">{m.branchIds?.length ? m.branchIds.map((id) => branches.find((b) => b.id === id)?.name || id).join(", ") : "All branches"}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge label={m.status === "invited" ? "Invited" : m.status === "disabled" ? "Disabled" : "Active"} tone={m.status === "active" ? "green" : m.status === "invited" ? "blue" : "slate"} />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isSuperAdmin ? (
                          <span className="text-[11px] font-medium text-[#667085]">Protected</span>
                        ) : (
                          !locked &&
                          !self && (
                            <div className="flex justify-end gap-1.5">
                              <button type="button" className={buttonSecondary} onClick={() => setEditing({ ...m, branchIds: m.branchIds || [], grantedPermissions: m.grantedPermissions || [], revokedPermissions: m.revokedPermissions || [] })}>Access</button>
                              {m.userId && (
                                <button
                                  type="button"
                                  className={buttonSecondary}
                                  onClick={() => void run(() => apiService.updateMember(m.id, { status: m.status === "disabled" ? "active" : "disabled" }), "Member updated.")}
                                >
                                  {m.status === "disabled" ? "Enable" : "Disable"}
                                </button>
                              )}
                              <button type="button" className={buttonDanger} onClick={() => setRemoving(m)}>Remove</button>
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={Boolean(removing)}
        title="Remove this member?"
        description={`${removing?.email} will lose access to this business. Records they created stay.`}
        confirmLabel="Remove"
        danger
        onConfirm={async () => { const m = removing; setRemoving(null); await run(() => apiService.removeMember(m.id), `${m.email} removed.`); }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

function BranchPicker({ branches, value = [], onChange }) {
  if (branches.length <= 1) return null;
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-medium text-[#18221D]">Branch access</legend>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" className="accent-[#174D36]" checked={value.length === 0} onChange={() => onChange([])} /> All branches
        </label>
        {branches.map((b) => (
          <label key={b.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              className="accent-[#174D36]"
              checked={value.includes(b.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, b.id] : value.filter((x) => x !== b.id))}
            />
            {b.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function AuditTab() {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useAsyncData(() => apiService.getAuditLogs({ page, limit: 30 }), [page]);
  if (loading) return <LoadingState message="Loading activity..." />;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data.items.length) return <EmptyState title="No activity recorded yet" />;
  return (
    <Card bodyClassName="p-0">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead>
            <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium uppercase tracking-wider text-[#667085]">
              <th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Record</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E7EC]">
            {data.items.map((a) => (
              <tr key={a._id || `${a.createdAt}${a.action}`}>
                <td className="px-4 py-2 text-[11px] text-[#667085]">{formatDateTime(a.createdAt)}</td>
                <td className="px-4 py-2">{a.actorEmail || "System"}</td>
                <td className="px-4 py-2 font-medium text-[#18221D]">{a.action}</td>
                <td className="px-4 py-2 text-[#667085]">{a.entityType ? `${a.entityType} ${a.entityId || ""}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PaginationBar page={page} totalPages={Math.ceil(data.total / data.limit)} totalItems={data.total} onPageChange={setPage} />
    </Card>
  );
}
