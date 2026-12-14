import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";

export default function CustomerDetailsPage() {
  const { id } = useParams();
  const { data: customer, loading } = useAsyncData(
    () => apiService.getCustomerById(id),
    [id]
  );

  if (loading) return <LoadingState />;
  if (!customer) {
    return (
      <EmptyState
        title="Customer not found"
        description={`No customer profile found for ${id}.`}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={customer.name}
        subtitle={`${customer.id} • ${customer.city} • ${customer.phone}`}
        actions={
          <>
            <Link
              to={`/customers/${customer.id}/lifetime`}
              className="inline-flex items-center gap-1.5 rounded bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
            >
              View Lifetime Purchases
            </Link>
            <Link
              to="/customers"
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Customers
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Cluster Segment</div>
          <div className="mt-1.5">
            <StatusBadge label={customer.segment} tone="green" />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Prefers {customer.preferredPayment}
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Lifetime Spend</div>
          <div className="mt-1 text-lg font-semibold text-slate-900">
            {formatINR(customer.totalSpend)}
          </div>
          <p className="text-[11px] text-slate-500">
            {customer.totalOrders ?? customer.totalPurchases ?? 0} completed orders
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Predicted 24m CLV</div>
          <div className="mt-1 text-lg font-semibold text-emerald-800">
            {formatINR(customer.predictedClv)}
          </div>
          <p className="text-[11px] text-slate-500">
            Avg basket: {formatINR(customer.avgBasketValue)}
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">RFM Scores (R / F / M)</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
            {customer.recencyDays <= 7 ? 5 : customer.recencyDays <= 30 ? 3 : 1}{" "}
            / {customer.frequencyScore} / {customer.monetaryScore}
          </div>
          <p className="text-[11px] text-slate-500">
            Last visit: {customer.lastVisit}
          </p>
        </div>
      </div>
    </div>
  );
}
