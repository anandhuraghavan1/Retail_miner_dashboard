import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Edit2, Plus, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function OffersPage() {
  const { data: offers, loading } = useAsyncData(
    () => apiService.getOffers(),
    []
  );
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (offers || []).filter(
      (o) =>
        !q ||
        o.title.toLowerCase().includes(q) ||
        o.code.toLowerCase().includes(q)
    );
  }, [offers, search]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Offers & Promotions"
        subtitle="Manage storewide coupon codes, Smart Basket discounts, and category promotions"
        actions={
          <Link
            to="/offers/new"
            className="inline-flex items-center gap-1.5 rounded bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Offer
          </Link>
        }
      />

      <div className="rounded-md border border-slate-200 bg-white p-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search offer title or code..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase text-slate-500">
                  <th className="px-4 py-2.5">Offer</th>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Discount</th>
                  <th className="px-4 py-2.5">Min Basket</th>
                  <th className="px-4 py-2.5">Validity</th>
                  <th className="px-4 py-2.5">Redemptions</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{o.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {o.applicableCategory}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-emerald-800">
                      {o.code}
                    </td>
                    <td className="px-4 py-2.5 font-semibold">
                      {o.discountType === "Percentage"
                        ? `${o.discountValue}%`
                        : formatINR(o.discountValue)}
                    </td>
                    <td className="px-4 py-2.5">
                      {formatINR(o.minBasketValue)}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {o.validFrom} → {o.validTo}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{o.redemptions}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={o.status}
                        tone={o.status === "Active" ? "green" : "slate"}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/offers/${o.id}/edit`}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                      >
                        <Edit2 className="h-3 w-3" />
                        Edit
                      </Link>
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
