import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save, ScanBarcode } from "lucide-react";
import { apiService } from "../services/api";
import { useAuth } from "../hooks/useAuth";
import { PageHeader } from "../components/ui/PageHeader";
import BulkProductUpload from "../components/BulkProductUpload";
import BarcodeScannerModal from "../components/BarcodeScannerModal";

const EMPTY_FORM = {
  name: "",
  brand: "",
  sku: "",
  barcode: "",
  category: "",
  subcategory: "",
  description: "",
  price: "",
  mrp: "",
  stock: "",
  reorderPoint: "25",
  expectedWeightGrams: "",
  weightToleranceGrams: "15",
  visible: true,
  status: "Active",
  image: "",
};

export default function ProductFormPage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const isEdit = Boolean(id);
  const mode = !isEdit && searchParams.get("mode") === "bulk" ? "bulk" : "single";
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [existingMatch, setExistingMatch] = useState(null);
  const [categories, setCategories] = useState([]);
  const [saveError, setSaveError] = useState("");
  const { hasModule } = useAuth();
  // Barcode and weight are only needed when smart baskets verify items on the scale.
  const smart = hasModule("smartShopping");

  useEffect(() => {
    apiService.getCategories().then((c) => setCategories(Array.isArray(c) ? c : [])).catch(() => setCategories([]));
  }, []);

  const checkExistingBarcode = async (code) => {
    const clean = String(code || "").trim();
    if (!clean) {
      setExistingMatch(null);
      return;
    }
    try {
      const products = await apiService.getProducts();
      const found = products.find((p) => p.barcode === clean && p.id !== id);
      setExistingMatch(found || null);
    } catch {
      setExistingMatch(null);
    }
  };

  const handleBarcodeDetected = (code) => {
    setForm((prev) => ({ ...prev, barcode: code }));
    void checkExistingBarcode(code);
  };

  useEffect(() => {
    if (!isEdit) return;
    apiService.getProductById(id).then((prod) => {
      if (prod) {
        setForm({
          ...EMPTY_FORM,
          ...prod,
          barcode: prod.barcode || "",
          brand: prod.brand || "",
          description: prod.description || "",
          subcategory: prod.subcategory || "",
          image: prod.image || "",
          price: String(prod.price ?? ""),
          mrp: String(prod.mrp ?? ""),
          stock: String(prod.stock ?? 0),
          reorderPoint: String(prod.reorderPoint ?? 25),
          expectedWeightGrams: prod.expectedWeightGrams ? String(prod.expectedWeightGrams) : "",
          weightToleranceGrams: String(prod.weightToleranceGrams ?? 15),
        });
      }
    });
  }, [id, isEdit]);

  const currentCatObj = categories.find((c) => c.name === form.category);

  const validate = () => {
    const e = {};
    if (!form.name.trim()) e.name = "Product name is required";
    if (!form.sku.trim()) e.sku = "SKU is required";
    if (!form.category.trim()) e.category = "Category is required";
    if (smart && !/^\d{8,14}$/.test(form.barcode.trim()))
      e.barcode = "Barcode (8–14 digits) is required for Smart Basket scanning";
    if (!smart && form.barcode.trim() && !/^[0-9A-Za-z-]{4,32}$/.test(form.barcode.trim()))
      e.barcode = "Barcode can contain only letters, digits and hyphens";
    if (!(Number(form.price) > 0)) e.price = "Selling price must be > 0";
    if (smart && !(Number(form.expectedWeightGrams) > 0))
      e.expectedWeightGrams = "Expected weight (g) is required for Smart Basket weight verification";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    setSaveError("");
    try {
      await apiService.saveProduct({
        ...(isEdit ? { id } : {}),
        name: form.name.trim(),
        brand: form.brand.trim(),
        sku: form.sku.trim(),
        barcode: form.barcode.trim() || undefined,
        category: form.category.trim(),
        subcategory: form.subcategory,
        description: form.description.trim(),
        price: Number(form.price),
        mrp: Number(form.mrp || form.price),
        stock: Number(form.stock || 0),
        reorderPoint: Number(form.reorderPoint || 25),
        expectedWeightGrams: form.expectedWeightGrams ? Number(form.expectedWeightGrams) : undefined,
        weightToleranceGrams: Number(form.weightToleranceGrams || 15),
        visible: Boolean(form.visible),
        status: form.status,
        image: form.image.trim(),
      });
      navigate("/products");
    } catch (err) {
      setSaveError(err.message || "Could not save the product.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={isEdit ? "Edit Product" : mode === "bulk" ? "Bulk Upload Products" : "Add Product"}
        subtitle={smart ? "Products saved here are used by billing, analytics and the Smart Basket weight table" : "Products saved here are used by billing, inventory and analytics"}
        actions={
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Products
          </Link>
        }
      />

      {!isEdit && (
        <div className="inline-flex rounded-md border border-[#E4E7EC] bg-white p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className={`rounded px-3 py-1.5 font-medium ${
              mode === "single"
                ? "bg-[#174D36] text-white"
                : "text-[#667085] hover:text-[#18221D]"
            }`}
          >
            Single Product
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ mode: "bulk" })}
            className={`rounded px-3 py-1.5 font-medium ${
              mode === "bulk"
                ? "bg-[#174D36] text-white"
                : "text-[#667085] hover:text-[#18221D]"
            }`}
          >
            Bulk Upload (CSV)
          </button>
        </div>
      )}

      {mode === "bulk" ? (
        <BulkProductUpload />
      ) : (
      <form
        onSubmit={handleSubmit}
        className="rounded-md border border-slate-200 bg-white p-5"
      >
        {saveError && (
          <div role="alert" className="mb-4 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {saveError}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Product Name *
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs focus:border-emerald-800 focus:outline-none"
            />
            {errors.name && <p className="mt-1 text-[11px] text-rose-600">{errors.name}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Brand
            </label>
            <input
              type="text"
              value={form.brand}
              onChange={(e) => setForm({ ...form, brand: e.target.value })}
              placeholder="e.g., Amul, Tata Sampann"
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs focus:border-emerald-800 focus:outline-none"
            />
            {errors.brand && <p className="mt-1 text-[11px] text-rose-600">{errors.brand}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              SKU *
            </label>
            <input
              type="text"
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 font-mono text-xs focus:border-emerald-800 focus:outline-none"
            />
            {errors.sku && <p className="mt-1 text-[11px] text-rose-600">{errors.sku}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {smart ? "Unique Barcode (EAN) *" : "Barcode (optional)"}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={form.barcode}
                onChange={(e) => {
                  setForm({ ...form, barcode: e.target.value });
                  if (existingMatch) setExistingMatch(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void checkExistingBarcode(form.barcode);
                  }
                }}
                placeholder="Scan or enter EAN barcode"
                className="h-9 flex-1 rounded border border-slate-300 px-3 font-mono text-xs focus:border-emerald-800 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded border border-[#174D36] bg-[#EAF2EC] px-3 text-xs font-medium text-[#174D36] hover:bg-[#dcebe0]"
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Scan
              </button>
            </div>
            {existingMatch && (
              <p className="mt-1 text-[11px] text-amber-700">
                Barcode already exists on{" "}
                <Link
                  to={`/products/${existingMatch.id}/edit`}
                  className="font-semibold underline"
                >
                  {existingMatch.name}
                </Link>
                .
              </p>
            )}
            {errors.barcode && <p className="mt-1 text-[11px] text-rose-600">{errors.barcode}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Category
            </label>
            <input
              list="rm-category-options"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              placeholder="e.g. Staples"
              className="h-9 w-full rounded border border-slate-300 bg-white px-3 text-xs"
            />
            <datalist id="rm-category-options">
              {categories.map((c) => (
                <option key={c.id || c.name} value={c.name} />
              ))}
            </datalist>
            {errors.category && <p className="mt-1 text-[11px] text-rose-600">{errors.category}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Subcategory
            </label>
            <input
              list="rm-subcategory-options"
              value={form.subcategory}
              onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 bg-white px-3 text-xs"
            />
            <datalist id="rm-subcategory-options">
              {(currentCatObj?.subcategories || []).map((sub) => (
                <option key={sub} value={sub} />
              ))}
            </datalist>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Product Description
            </label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded border border-slate-300 p-2.5 text-xs focus:border-emerald-800 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              MRP (INR ₹)
            </label>
            <input
              type="number"
              value={form.mrp}
              onChange={(e) => setForm({ ...form, mrp: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Selling Price (INR ₹) *
            </label>
            <input
              type="number"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
            {errors.price && <p className="mt-1 text-[11px] text-rose-600">{errors.price}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {smart ? "Expected Physical Weight (grams) *" : "Weight (grams, optional)"}
            </label>
            <input
              type="number"
              value={form.expectedWeightGrams}
              onChange={(e) =>
                setForm({ ...form, expectedWeightGrams: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
            {errors.expectedWeightGrams && (
              <p className="mt-1 text-[11px] text-rose-600">
                {errors.expectedWeightGrams}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Weight Tolerance (±grams)
            </label>
            <input
              type="number"
              value={form.weightToleranceGrams}
              onChange={(e) =>
                setForm({ ...form, weightToleranceGrams: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Available Stock
            </label>
            <input
              type="number"
              value={form.stock}
              onChange={(e) => setForm({ ...form, stock: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Status &amp; Visibility
            </label>
            <div className="flex h-9 items-center gap-4">
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.visible}
                  onChange={(e) => setForm({ ...form, visible: e.target.checked })}
                />
                Visible on customer website
              </label>
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Product Image URL
            </label>
            <div className="flex items-center gap-3">
              <input
                type="url"
                value={form.image}
                onChange={(e) => setForm({ ...form, image: e.target.value })}
                placeholder="https://example.com/product-image.jpg"
                className="h-9 flex-1 rounded border border-slate-300 px-3 text-xs focus:border-emerald-800 focus:outline-none"
              />
              {form.image && (
                <img
                  src={form.image}
                  alt={form.name || "Product preview"}
                  className="h-9 w-9 shrink-0 rounded border border-slate-200 object-cover"
                />
              )}
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4">
          <Link
            to="/products"
            className="rounded border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded bg-[#114325] px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : isEdit ? "Update Product" : "Save Product"}
          </button>
        </div>
      </form>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onDetected={handleBarcodeDetected}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
