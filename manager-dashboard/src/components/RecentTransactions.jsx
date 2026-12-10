import { Link } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatINR } from "../utils/formatters";
import { StatusBadge } from "./ui/StatusBadge";

const RecentTransactions = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const txns = data?.recentTransactions || [];

  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Recent Transactions &amp; Self-Checkouts
          </h2>
          <p className="text-[11px] text-slate-500">
            Latest UPI, card, and smart basket settlements
          </p>
        </div>
        <Link
          to="/transactions"
          className="text-xs font-medium text-emerald-800 hover:underline"
        >
          All transactions
        </Link>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              <th className="pb-2 pr-4">Txn ID</th>
              <th className="pb-2 pr-4">Customer</th>
              <th className="pb-2 pr-4">Terminal / Basket</th>
              <th className="pb-2 pr-4">Method</th>
              <th className="pb-2 pr-4">Time</th>
              <th className="pb-2 pr-4">Status</th>
              <th className="pb-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {txns.map((txn) => (
              <tr key={txn.id} className="hover:bg-slate-50">
                <td className="py-2.5 pr-4 font-mono font-semibold text-emerald-800">
                  <Link to={`/transactions/${txn.id}`} className="hover:underline">
                    {txn.id}
                  </Link>
                </td>
                <td className="py-2.5 pr-4 text-slate-800">{txn.customerName}</td>
                <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-600">
                  {txn.basketId}
                </td>
                <td className="py-2.5 pr-4 text-slate-600">{txn.paymentMethod}</td>
                <td className="py-2.5 pr-4 text-[11px] text-slate-500">
                  {formatDateTime(txn.timestamp)}
                </td>
                <td className="py-2.5 pr-4">
                  <StatusBadge
                    label={txn.paymentStatus}
                    tone={
                      txn.paymentStatus === "Paid"
                        ? "green"
                        : txn.paymentStatus === "Pending Verification"
                          ? "amber"
                          : "red"
                    }
                  />
                </td>
                <td className="py-2.5 text-right font-semibold text-slate-900">
                  {formatINR(txn.totalAmount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default RecentTransactions;
