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

  const handleSubmit = async (e) => {
    e.preventDefault();
    await updateProfile(form);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Manager Profile"
        subtitle="Manage your store operator credentials in MongoDB"
      />

      <form
        onSubmit={handleSubmit}
        className="max-w-2xl rounded-md border border-[#E4E7EC] bg-white p-5"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Full Name
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="h-9 w-full rounded border border-[#E4E7EC] px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Role
            </label>
            <input
              type="text"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="h-9 w-full rounded border border-[#E4E7EC] px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Email
            </label>
            <input
              type="email"
              disabled
              value={form.email}
              className="h-9 w-full rounded border border-[#E4E7EC] bg-[#F5F6F8] px-3 text-xs text-[#667085]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Phone
            </label>
            <input
              type="text"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="h-9 w-full rounded border border-[#E4E7EC] px-3 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Assigned Shift
            </label>
            <input
              type="text"
              value={form.shift}
              onChange={(e) => setForm({ ...form, shift: e.target.value })}
              className="h-9 w-full rounded border border-[#E4E7EC] px-3 text-xs"
            />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-[#E4E7EC] pt-4">
          <span className="text-xs font-medium text-[#174D36]">
            {saved ? "Profile saved to MongoDB." : ""}
          </span>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded bg-[#174D36] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#103B29]"
          >
            <Save className="h-3.5 w-3.5" />
            Save Profile
          </button>
        </div>
      </form>
    </div>
  );
}
