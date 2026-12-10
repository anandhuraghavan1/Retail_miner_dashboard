import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Save } from "lucide-react";
import { apiService } from "../services/api";
import { PageHeader } from "../components/ui/PageHeader";

export default function OfferFormPage() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();

  const [form, setForm] = useState({
    title: "",
    code: "",
    discountType: "Flat INR",
    discountValue: "50",
    minBasketValue: "499",
    applicableCategory: "All Categories",
    validFrom: "2026-12-10",
    validTo: "2026-12-31",
    status: "Active",
  });
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isEdit) return;
    apiService.getOfferById(id).then((o) => {
      if (o) {
        setForm({
          ...o,
          discountValue: String(o.discountValue),
          minBasketValue: String(o.minBasketValue),
        });
      }
    });
  }, [id, isEdit]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.code.trim()) {
      setError("Offer title and promo code are required.");
      return;
    }
    await apiService.saveOffer({
      ...(isEdit ? { id } : {}),
      ...form,
      code: form.code.trim().toUpperCase(),
      discountValue: Number(form.discountValue),
      minBasketValue: Number(form.minBasketValue),
    });
    navigate("/offers");
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={isEdit ? "Edit Offer" : "Create Offer"}
        subtitle="Configure promotional discount rules for POS and Smart Basket checkout"
        actions={
          <Link
            to="/offers"
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Offers
          </Link>
        }
      />

      <form
        onSubmit={handleSubmit}
        className="rounded-md border border-slate-200 bg-white p-5"
      >
        {error && (
          <div className="mb-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Offer Title *
            </label>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs focus:border-emerald-800 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Promo Code *
            </label>
            <input
              type="text"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 px-3 font-mono text-xs uppercase focus:border-emerald-800 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Discount Type
            </label>
            <select
              value={form.discountType}
              onChange={(e) =>
                setForm({ ...form, discountType: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 bg-white px-3 text-xs"
            >
              <option value="Flat INR">Flat INR (₹)</option>
              <option value="Percentage">Percentage (%)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Discount Value
            </label>
            <input
              type="number"
              value={form.discountValue}
              onChange={(e) =>
                setForm({ ...form, discountValue: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Minimum Basket Value (INR ₹)
            </label>
            <input
              type="number"
              value={form.minBasketValue}
              onChange={(e) =>
                setForm({ ...form, minBasketValue: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Status
            </label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="h-9 w-full rounded border border-slate-300 bg-white px-3 text-xs"
            >
              <option value="Active">Active</option>
              <option value="Expired">Expired</option>
            </select>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded bg-emerald-800 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            <Save className="h-3.5 w-3.5" />
            {isEdit ? "Update Offer" : "Save Offer"}
          </button>
        </div>
      </form>
    </div>
  );
}
