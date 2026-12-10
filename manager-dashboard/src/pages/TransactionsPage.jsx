import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Eye, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR } from "../utils/formatters";
import {
  LoadingState,
  PageHeader,
  PaginationBar,
} from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

const PAGE_SIZE = 6;

export default function TransactionsPage() {
  const { data: txns, loading } = useAsyncData(
    () => apiService.getTransactions(),
    []
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (txns || []).filter((t) => {
      const matchStatus =
        statusFilter === "All" || t.paymentStatus === statusFilter;
      const matchQ =
        !q ||
        t.id.toLowerCase().includes(q) ||
        t.sessionId.toLowerCase().includes(q) ||
        t.customerName.toLowerCase().includes(q) ||
        t.basketId.toLowerCase().includes(q);
      return matchStatus && matchQ;
    });
  }, [txns, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Transactions & Digital Receipts"
        subtitle="Self-checkout UPI & card settlements linked to Shopping Sessions and Smart Baskets"
      />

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
            placeholder="Search Txn ID, Session ID, Customer..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="All">All Statuses</option>
          <option value="Completed">Completed</option>
          <option value="Failed">Failed</option>
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5">Txn / Session</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Basket</th>
                  <th className="px-4 py-2.5">Method / Ref</th>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Final Amount</th>
                  <th className="px-4 py-2.5 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono">
                      <div className="font-semibold text-emerald-800">{t.id}</div>
                      <div className="text-[11px] text-slate-500">{t.sessionId}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-900">{t.customerName}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                      {t.basketId}
                    </td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div className="font-medium text-slate-800">{t.paymentMethod}</div>
                      <div className="font-mono text-slate-500">{t.gatewayRef}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {formatDateTime(t.timestamp)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={t.paymentStatus}
                        tone={t.paymentStatus === "Completed" ? "green" : "red"}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                      {formatINR(t.finalAmount)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/transactions/${t.id}`}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3 w-3 text-emerald-800" />
                        Receipt
                      </Link>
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
    </div>
  );
}
