import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
  const [params, setParams] = useSearchParams();
  const reviewOnly = params.get("review") === "1";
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
          String(p.barcode || "").includes(q);
        return matchesCat && matchesQuery && (!reviewOnly || p.needsReview);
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
  }, [products, search, categoryFilter, sortBy, sortAsc, reviewOnly]);
  const reviewCount = (products || []).filter((p) => p.needsReview).length;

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

        <div className="flex flex-wrap items-center gap-3">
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

          {(reviewCount > 0 || reviewOnly) && (
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                className="accent-[#174D36]"
                checked={reviewOnly}
                onChange={(e) => {
                  setParams(e.target.checked ? { review: "1" } : {});
                  setPage(1);
                }}
              />
              Needs review ({reviewCount})
            </label>
          )}

          <div className="flex items-center gap-1.5">
            <label className="text-xs text-slate-500">Sort:</label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-8 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700 focus:border-emerald-800 focus:outline-none"
            >
              <option value="name">Name</option>
              <option value="price">Price</option>
              <option value="stock">Stock</option>
            </select>
            <button
              type="button"
              onClick={() => setSortAsc((a) => !a)}
              className="inline-flex h-8 items-center rounded border border-slate-300 bg-white px-2 text-xs text-slate-600 hover:bg-slate-50"
              title={sortAsc ? "Ascending" : "Descending"}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-[#DC2626]">
          {error}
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
        <div className="space-y-4">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2.5">
            {paginated.map((p) => {
              const badgeLabel = p.stockStatus || p.status;
              return (
                <div
                  key={p.id}
                  className="group flex flex-col justify-between overflow-hidden rounded border border-[#E4E7EC] bg-white transition-colors hover:border-[#174D36]/50"
                >
                  <div>
                    <Link to={`/products/${p.id}`} className="relative block bg-[#F5F6F8]">
                      {p.image ? (
                        <img
                          src={p.image}
                          alt={p.name}
                          className="h-20 w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-20 w-full items-center justify-center bg-[#EAF2EC] text-[#174D36]">
                          <Package className="h-5 w-5" />
                        </div>
                      )}
                      <span
                        className={`absolute top-1 right-1 rounded px-1 py-0.5 text-[9px] font-medium ${
                          badgeLabel === "Critical" || badgeLabel === "Out of Stock"
                            ? "bg-rose-100 text-[#DC2626]"
                            : badgeLabel === "Low Stock"
                              ? "bg-amber-100 text-[#D97706]"
                              : "bg-[#EAF2EC] text-[#174D36]"
                        }`}
                      >
                        {p.stock}
                      </span>
                    </Link>

                    <div className="p-2">
                      <div className="truncate text-[9px] text-[#667085]">
                        {p.brand || p.category}
                      </div>
                      <Link
                        to={`/products/${p.id}`}
                        className="mt-0.5 line-clamp-2 block text-[11px] font-semibold leading-tight text-[#18221D] hover:text-[#174D36]"
                      >
                        {p.name}
                      </Link>
                      {p.needsReview && (
                        <div className="mt-0.5 text-[10px] font-medium text-[#B54708]" title={(p.reviewReasons || []).join("; ")}>
                          Needs review
                        </div>
                      )}
                      <div className="mt-1 flex items-baseline gap-1">
                        <span className="text-[11px] font-bold text-[#18221D]">
                          {formatINR(p.price)}
                        </span>
                        {p.mrp > p.price && (
                          <span className="text-[9px] text-[#667085] line-through">
                            {formatINR(p.mrp)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#E4E7EC] px-2 py-1">
                    <Link
                      to={`/products/${p.id}/edit`}
                      className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#174D36] hover:underline"
                    >
                      <Edit2 className="h-2.5 w-2.5" />
                      Edit
                    </Link>
                    <div className="flex items-center gap-0.5">
                      <Link
                        to={`/products/${p.id}`}
                        className="rounded p-0.5 text-[#667085] hover:bg-[#F5F6F8] hover:text-[#174D36]"
                        title="View details"
                      >
                        <Eye className="h-3 w-3" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(p)}
                        className="rounded p-0.5 text-[#667085] hover:bg-rose-50 hover:text-[#DC2626]"
                        title="Delete product"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
            <PaginationBar
              page={page}
              totalPages={totalPages}
              totalItems={filtered.length}
              onPageChange={setPage}
            />
          </div>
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
