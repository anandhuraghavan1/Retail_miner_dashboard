import { useState } from "react";
import { Plus } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function CategoryManagementPage() {
  const { data: categories, loading, reload } = useAsyncData(
    () => apiService.getCategories(),
    []
  );
  const [name, setName] = useState("");
  const [subcategories, setSubcategories] = useState("");
  const [error, setError] = useState("");

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Category name is required.");
      return;
    }
    setError("");
    await apiService.saveCategory({
      name: name.trim(),
      slug: name.trim().toLowerCase().replace(/\s+/g, "-"),
      subcategories: subcategories
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      status: "Active",
    });
    setName("");
    setSubcategories("");
    await reload();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Category & Subcategory Management"
        subtitle="Organize store departments, aisle taxonomy, and revenue attribution"
      />

      <form
        onSubmit={handleAdd}
        className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-white p-4 md:grid-cols-3"
      >
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Category Name
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Fresh Produce"
            className="h-8 w-full rounded border border-slate-300 px-2.5 text-xs focus:border-emerald-800 focus:outline-none"
          />
          {error && <p className="mt-1 text-[11px] text-rose-600">{error}</p>}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Subcategories (comma-separated)
          </label>
          <input
            type="text"
            value={subcategories}
            onChange={(e) => setSubcategories(e.target.value)}
            placeholder="Fruits, Vegetables, Organic Herbs"
            className="h-8 w-full rounded border border-slate-300 px-2.5 text-xs focus:border-emerald-800 focus:outline-none"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1.5 rounded bg-emerald-800 px-3.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Category
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(categories || []).map((cat) => (
            <div
              key={cat.id}
              className="rounded-md border border-slate-200 bg-white p-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {cat.name}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {cat.id} • {cat.productCount} SKUs •{" "}
                    {formatINR(cat.monthlyRevenue)} / mo
                  </p>
                </div>
                <StatusBadge label={cat.status} tone="green" />
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {cat.subcategories.map((sub) => (
                  <span
                    key={sub}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700"
                  >
                    {sub}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
