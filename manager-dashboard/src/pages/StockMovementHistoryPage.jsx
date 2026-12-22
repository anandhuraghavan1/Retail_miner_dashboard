import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

const TYPE_LABEL = {
  STOCK_IN: "Stock received",
  CHECKOUT_DEDUCTION: "Sale",
  ADJUSTMENT: "Adjustment",
  OPENING_BALANCE: "Opening balance",
};

export default function StockMovementHistoryPage() {
  const { data: movements, loading, error } = useAsyncData(
    () => apiService.getStockMovements(),
    []
  );
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (movements || []).filter((m) => {
      const matchType = typeFilter === "All" || m.type === typeFilter;
      const matchQ =
        !q ||
        (m.productName || "").toLowerCase().includes(q) ||
        (m.sku || "").toLowerCase().includes(q) ||
        (m.reference || "").toLowerCase().includes(q);
      return matchType && matchQ;
    });
  }, [movements, search, typeFilter]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock Movement History"
        subtitle="Every stock change: opening balances, received purchase orders, sales deductions and manual adjustments"
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, product or reference..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="All">All movement types</option>
          {Object.entries(TYPE_LABEL).map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
      </div>

      {error && <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-[#B42318]">{error}</p>}
      {loading ? (
        <LoadingState />
      ) : filtered.length === 0 ? (
        <EmptyState title="No stock movements" description={search || typeFilter !== "All" ? "Nothing matches these filters." : "Stock changes appear here once stock is received, sold or adjusted."} />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5">Movement ID</th>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Qty Delta</th>
                  <th className="px-4 py-2.5">Balance After</th>
                  <th className="px-4 py-2.5">Reference / Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                      {m.id}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {formatDateTime(m.timestamp)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">
                        {m.productName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {m.sku}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={TYPE_LABEL[m.type] || m.type}
                        tone={m.type === "STOCK_IN" ? "green" : m.type === "ADJUSTMENT" ? "amber" : m.type === "OPENING_BALANCE" ? "blue" : "slate"}
                      />
                    </td>
                    <td
                      className={`px-4 py-2.5 font-mono font-semibold ${
                        m.qtyChange >= 0 ? "text-emerald-800" : "text-rose-700"
                      }`}
                    >
                      {m.qtyChange >= 0 ? `+${m.qtyChange}` : m.qtyChange}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-800">
                      {m.balanceAfter ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-600">
                      <div>{m.reference}</div>
                      {m.actor && <div className="text-slate-400">By {m.actor}</div>}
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
