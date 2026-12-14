import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Eye, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import {
  LoadingState,
  PageHeader,
  PaginationBar,
} from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

const PAGE_SIZE = 5;

export default function CustomerManagementPage() {
  const { data: customers, loading } = useAsyncData(
    () => apiService.getCustomers(),
    []
  );
  const [search, setSearch] = useState("");
  const [segmentFilter, setSegmentFilter] = useState("All");
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (customers || []).filter((c) => {
      const matchSeg =
        segmentFilter === "All" || c.segment === segmentFilter;
      const matchQ =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.phone.includes(q);
      return matchSeg && matchQ;
    });
  }, [customers, search, segmentFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Management"
        subtitle="Omnichannel shopper directory, order frequency, and predicted CLV tiers"
        actions={
          <Link
            to="/intelligence/clv"
            className="rounded border border-emerald-800 bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            Open CLV &amp; Clustering
          </Link>
        }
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
            placeholder="Search name, ID, or phone..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>

        <select
          value={segmentFilter}
          onChange={(e) => {
            setSegmentFilter(e.target.value);
            setPage(1);
          }}
          className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="All">All Segments</option>
          <option value="Champions">Champions</option>
          <option value="Loyal Regulars">Loyal Regulars</option>
          <option value="Promising Growth">Promising Growth</option>
          <option value="At-Risk High Value">At-Risk High Value</option>
          <option value="Dormant">Dormant</option>
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Segment</th>
                  <th className="px-4 py-2.5">Orders</th>
                  <th className="px-4 py-2.5">Total Spend</th>
                  <th className="px-4 py-2.5">Predicted CLV</th>
                  <th className="px-4 py-2.5">Last Visit</th>
                  <th className="px-4 py-2.5 text-right">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{c.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.id} • {c.phone}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={c.segment}
                        tone={
                          c.segment === "Champions"
                            ? "green"
                            : c.segment === "At-Risk High Value"
                              ? "amber"
                              : c.segment === "Dormant"
                                ? "slate"
                                : "blue"
                        }
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono">{c.totalOrders ?? c.totalPurchases ?? 0}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      {formatINR(c.totalSpend)}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-emerald-800">
                      {formatINR(c.predictedClv)}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {c.lastVisit} ({c.recencyDays}d ago)
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/customers/${c.id}`}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3 w-3 text-emerald-800" />
                        Details
                      </Link>
                      <Link
                        to={`/customers/${c.id}/lifetime`}
                        className="ml-1.5 inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        Lifetime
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
