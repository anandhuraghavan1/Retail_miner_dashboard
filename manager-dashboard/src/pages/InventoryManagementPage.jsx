import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { History, PlusCircle, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function InventoryManagementPage() {
  const { data: products, loading, reload } = useAsyncData(
    () => apiService.getProducts(),
    []
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [adjustSku, setAdjustSku] = useState(null);
  const [delta, setDelta] = useState("25");
  const [reason, setReason] = useState("Restock GRN");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (products || []).filter((p) => {
      const matchStatus = statusFilter === "All" || p.status === statusFilter;
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q);
      return matchStatus && matchQ;
    });
  }, [products, search, statusFilter]);

  const handleAdjust = async (e) => {
    e.preventDefault();
    if (!adjustSku) return;
    await apiService.adjustStock(adjustSku, Number(delta), reason);
    setAdjustSku(null);
    await reload();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory Management"
        subtitle="Monitor SKU stock levels, safety thresholds, and record inbound/audit adjustments"
        actions={
          <Link
            to="/stock-history"
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <History className="h-3.5 w-3.5" />
            Stock Movement History
          </Link>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU or product..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-800 focus:outline-none"
        >
          <option value="All">All Stock States</option>
          <option value="Critical">Critical</option>
          <option value="Low Stock">Low Stock</option>
          <option value="Active">Healthy</option>
        </select>
      </div>

      {adjustSku && (
        <form
          onSubmit={handleAdjust}
          className="flex flex-wrap items-end gap-3 rounded-md border border-emerald-200 bg-emerald-50/50 p-3 text-xs"
        >
          <div>
            <span className="block font-semibold text-slate-800">
              Adjusting SKU: {adjustSku}
            </span>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-600">
              Quantity Delta (+/-)
            </label>
            <input
              type="number"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              className="h-8 w-28 rounded border border-slate-300 bg-white px-2 text-xs"
            />
          </div>
          <div className="flex-1">
            <label className="mb-1 block text-[11px] text-slate-600">
              Reference / Reason
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs"
            />
          </div>
          <button
            type="submit"
            className="h-8 rounded bg-emerald-800 px-3 font-medium text-white hover:bg-emerald-900"
          >
            Apply Adjustment
          </button>
          <button
            type="button"
            onClick={() => setAdjustSku(null)}
            className="h-8 rounded border border-slate-300 bg-white px-3 text-slate-700"
          >
            Cancel
          </button>
        </form>
      )}

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5">SKU</th>
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">On Hand</th>
                  <th className="px-4 py-2.5">Reorder Point</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                      {p.sku}
                    </td>
                    <td className="px-4 py-2.5 text-slate-900">{p.name}</td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                      {p.stock}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">
                      {p.reorderPoint}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={p.status}
                        tone={
                          p.status === "Critical"
                            ? "red"
                            : p.status === "Low Stock"
                              ? "amber"
                              : "green"
                        }
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setAdjustSku(p.sku)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <PlusCircle className="h-3 w-3 text-emerald-800" />
                        Adjust Stock
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
