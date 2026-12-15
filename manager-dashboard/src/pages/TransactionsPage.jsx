import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Eye, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR } from "../utils/formatters";
import { LoadingState, PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Notice, inputClass } from "../components/ui/Form";
import { StatusBadge } from "../components/ui/StatusBadge";
import { OriginFilter } from "../components/analytics/AnalyticsUI";

const PAGE_SIZE = 25;

const SOURCE_LABELS = {
  csv_import: "Migrated (CSV)",
  excel_import: "Migrated (Excel)",
  smart_basket: "Smart basket",
  manual_billing: "Billing counter",
  external_pos: "External POS",
  api_integration: "Integration",
};

export default function TransactionsPage() {
  const [origin, setOrigin] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPage(1), [origin, from, to, query]);

  const { data, loading, error } = useAsyncData(
    () => apiService.getTransactionsPage({ origin, from, to, q: query, page, limit: PAGE_SIZE }),
    [origin, from, to, query, page]
  );
  const rows = data?.rows || [];
  const total = data?.total || 0;

  return (
    <div className="space-y-4">
      <PageHeader title="Transactions" subtitle="Invoices migrated from your previous software and sales recorded in RetailMiner, for the selected branch." />

      <div className="flex flex-wrap items-center gap-3 rounded-md border border-[#E4E7EC] bg-white p-3">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#98A2B3]" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Invoice no., transaction or session ID" className={`${inputClass} py-1 pl-8`} />
        </div>
        <OriginFilter value={origin} onChange={setOrigin} />
        <label className="flex items-center gap-1.5 text-[11px] text-[#667085]">
          From <input type="date" className={`${inputClass} w-36 py-1`} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-[#667085]">
          To <input type="date" className={`${inputClass} w-36 py-1`} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-[#E4E7EC] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F5F6F8] text-[11px] font-medium text-[#667085]">
                  <th className="px-4 py-2.5">Invoice</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5 text-right">Items</th>
                  <th className="px-4 py-2.5">Payment</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {!rows.length && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#667085]">
                      No transactions match these filters.
                    </td>
                  </tr>
                )}
                {rows.map((t) => {
                  const amount = t.netAmount ?? t.finalAmount;
                  const isReturn = t.type === "return";
                  return (
                    <tr key={t.id} className="hover:bg-[#F9FAFB]">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#18221D]">{t.externalInvoiceId || t.id}</div>
                        {(t.sessionId || t.externalInvoiceId) && <div className="text-[11px] text-[#667085]">{t.sessionId || t.id}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#344054]">{formatDateTime(t.transactionDate || t.timestamp)}</td>
                      <td className="px-4 py-2.5 text-[11px]">
                        {SOURCE_LABELS[t.source] || t.source}
                        {t.inventoryImpact === "none" && <div className="text-[#667085]">Stock not affected</div>}
                      </td>
                      <td className="px-4 py-2.5 text-[#18221D]">{t.customerName || "—"}</td>
                      <td className="px-4 py-2.5 text-right">{t.items?.length || 0}</td>
                      <td className="px-4 py-2.5 text-[11px]">
                        {t.saleStatus === "cancelled" ? (
                          <StatusBadge label="Cancelled" tone="red" />
                        ) : isReturn ? (
                          <StatusBadge label="Return" tone="slate" />
                        ) : t.paymentStatus ? (
                          <StatusBadge label={`${t.paymentMethod || ""} ${t.paymentStatus}`.trim()} tone={["Completed", "Paid", "Success", "Settled"].includes(t.paymentStatus) ? "green" : "red"} />
                        ) : (
                          <span className="text-[#667085]">{t.paymentMethod || "Not recorded"}</span>
                        )}
                      </td>
                      <td className={`px-4 py-2.5 text-right font-semibold ${isReturn ? "text-[#B42318]" : "text-[#18221D]"}`}>
                        {amount === null || amount === undefined ? "—" : `${isReturn ? "−" : ""}${formatINR(Math.abs(amount), 2)}`}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Link to={`/transactions/${t.id}`} className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F5F6F8]">
                          <Eye className="h-3 w-3 text-[#174D36]" /> View
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar page={page} totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))} totalItems={total} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
