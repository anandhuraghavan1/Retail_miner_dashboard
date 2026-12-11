import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpDown, Edit2, Eye, Package, Plus, Search, Trash2 } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR, formatWeight } from "../utils/formatters";
import {
  EmptyState,
  LoadingState,
  PageHeader,
  PaginationBar,
} from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import BulkProductUpload from "../components/BulkProductUpload";

const PAGE_SIZE = 50;

export default function ProductManagementPage() {
  const { data: products, loading, error, reload } = useAsyncData(
    () => apiService.getProducts(),
    []
  );
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [sortBy, setSortBy] = useState("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const categories = useMemo(() => {
    const set = new Set((products || []).map((p) => p.category));
    return ["All", ...Array.from(set)];
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (products || [])
      .filter((p) => {
        const matchesCat =
          categoryFilter === "All" || p.category === categoryFilter;
        const matchesQuery =
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.includes(q);
        return matchesCat && matchesQuery;
      })
      .sort((a, b) => {
        const valA = a[sortBy];
        const valB = b[sortBy];
        if (typeof valA === "number" && typeof valB === "number") {
          return sortAsc ? valA - valB : valB - valA;
        }
        return sortAsc
          ? String(valA).localeCompare(String(valB))
          : String(valB).localeCompare(String(valA));
      });
  }, [products, search, categoryFilter, sortBy, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleSort = (field) => {
    if (sortBy === field) {
      setSortAsc((a) => !a);
    } else {
      setSortBy(field);
      setSortAsc(true);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    await apiService.deleteProduct(deleteTarget.id);
    setDeleteTarget(null);
    await reload();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Product Management"
        subtitle="Manage SKU catalog, barcodes, INR pricing, expected product weight & HX711 tolerances"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <BulkProductUpload onUploaded={reload} />
            <Link
              to="/products/new"
              className="inline-flex items-center gap-1.5 rounded bg-[#174D36] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#103B29]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Product
            </Link>
          </div>
        }
      />

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, SKU or EAN barcode..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-500">Category:</label>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-800 focus:outline-none"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-[#DC2626]">
          {error} — Ensure the backend API (`npm run dev`) is running and connected to MongoDB.
        </div>
      )}

      {loading ? (
        <LoadingState message="Loading product catalog..." />
      ) : paginated.length === 0 ? (
        <EmptyState
          title="No matching products"
          description="Try clearing your search or category filter."
        />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => handleSort("name")}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Product <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-2.5">SKU / Barcode</th>
                  <th className="px-4 py-2.5">Category</th>
                  <th className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => handleSort("price")}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Price (INR) <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => handleSort("stock")}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Stock <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-2.5">Expected Weight (±Tol)</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        {p.image ? (
                          <img
                            src={p.image}
                            alt={p.name}
                            className="h-8 w-8 rounded border border-slate-200 object-cover"
                          />
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded border border-slate-200 bg-[#EAF2EC] text-[#174D36]">
                            <Package className="h-4 w-4" />
                          </div>
                        )}
                        <div>
                          <div className="font-medium text-slate-900">
                            {p.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {p.subcategory}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">
                      <div className="font-semibold text-slate-800">{p.sku}</div>
                      <div className="text-slate-500">{p.barcode}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{p.category}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-slate-900">
                        {formatINR(p.price)}
                      </span>
                      <span className="ml-1.5 text-[11px] text-slate-400 line-through">
                        {formatINR(p.mrp)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-800">
                      {p.stock}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">
                      {formatWeight(p.expectedWeightGrams)} (±
                      {p.weightToleranceGrams}g)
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
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/products/${p.id}`}
                          className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-emerald-800"
                          title="View product"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Link>
                        <Link
                          to={`/products/${p.id}/edit`}
                          className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-emerald-800"
                          title="Edit product"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(p)}
                          className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                          title="Delete product"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={filtered.length}
            onPageChange={setPage}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Product"
        description={`Are you sure you want to remove "${deleteTarget?.name}" (${deleteTarget?.sku}) from the catalog?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
