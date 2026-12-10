import { useState } from "react";
import { Save } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { PageHeader } from "../components/ui/PageHeader";

export default function ManagerProfilePage() {
  const { user, updateProfile } = useAuth();
  const [form, setForm] = useState({
    name: user?.name || "",
    email: user?.email || "",
    phone: user?.phone || "",
    role: user?.role || "",
    shift: user?.shift || "",
  });
  const [saved, setSaved] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    updateProfile(form);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Manager Profile"
        subtitle="Manage your store operator credentials and shift details"
      />

      <form
        onSubmit={handleSubmit}
        className="max-w-2xl rounded-md border border-slate-200 bg-white p-5"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Full Name
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Role
            </label>
            <input
              type="text"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Email
            </label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Phone
            </label>
            <input
              type="text"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Assigned Shift
            </label>
            <input
              type="text"
              value={form.shift}
              onChange={(e) => setForm({ ...form, shift: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4">
          <span className="text-xs text-emerald-800">
            {saved ? "Profile updated." : ""}
          </span>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded bg-emerald-800 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            <Save className="h-3.5 w-3.5" />
            Save Profile
          </button>
        </div>
      </form>
    </div>
  );
}
