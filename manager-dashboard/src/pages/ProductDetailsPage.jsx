import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Edit2, Package } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR, formatWeight } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function ProductDetailsPage() {
  const { id } = useParams();
  const { data: product, loading } = useAsyncData(
    () => apiService.getProductById(id),
    [id]
  );

  if (loading) return <LoadingState />;
  if (!product) {
    return (
      <EmptyState
        title="Product not found"
        description={`No product found for ${id}.`}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={product.name}
        subtitle={`${product.brand} • ${product.category} / ${product.subcategory}`}
        actions={
          <div className="flex items-center gap-2">
            <Link
              to={`/products/${product.id}/edit`}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#174D36] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#103B29]"
            >
              <Edit2 className="h-3.5 w-3.5" />
              Edit Product
            </Link>
            <Link
              to="/products"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Products
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-md border border-[#E4E7EC] bg-white p-4">
          {product.image ? (
            <img
              src={product.image}
              alt={product.name}
              className="h-24 w-24 rounded-md border border-[#E4E7EC] object-cover"
            />
          ) : (
            <div className="flex h-24 w-24 items-center justify-center rounded-md border border-[#E4E7EC] bg-[#EAF2EC] text-[#174D36]">
              <Package className="h-8 w-8" />
            </div>
          )}
          <p className="mt-3 text-xs text-[#667085]">{product.description}</p>
        </div>

        <div className="rounded-md border border-[#E4E7EC] bg-white p-4 md:col-span-2">
          <div className="grid grid-cols-2 gap-4 text-xs sm:grid-cols-3">
            <div>
              <div className="text-[#667085]">SKU</div>
              <div className="mt-0.5 font-mono font-semibold">{product.sku}</div>
            </div>
            <div>
              <div className="text-[#667085]">Barcode (EAN)</div>
              <div className="mt-0.5 font-mono font-semibold">{product.barcode}</div>
            </div>
            <div>
              <div className="text-[#667085]">Status</div>
              <div className="mt-0.5">
                <StatusBadge
                  label={product.status}
                  tone={product.status === "Active" ? "green" : "slate"}
                />
              </div>
            </div>
            <div>
              <div className="text-[#667085]">Selling Price / MRP</div>
              <div className="mt-0.5 font-semibold">
                {formatINR(product.price)}{" "}
                <span className="text-[#667085] line-through">
                  {formatINR(product.mrp)}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[#667085]">Expected Weight (±Tol)</div>
              <div className="mt-0.5 font-mono font-semibold">
                {formatWeight(product.expectedWeightGrams)} (±
                {product.weightToleranceGrams}g)
              </div>
            </div>
            <div>
              <div className="text-[#667085]">Stock / Reorder Point</div>
              <div className="mt-0.5 font-mono font-semibold">
                {product.stock} / ROP {product.reorderPoint}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
