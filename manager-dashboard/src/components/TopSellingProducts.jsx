import { Link } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";
import { StatusBadge } from "./ui/StatusBadge";

const TopSellingProducts = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const products = data?.topProducts || [];

  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Top-Selling Products (30d)
          </h2>
          <p className="text-[11px] text-slate-500">
            Ranked by unit velocity across store &amp; smart baskets
          </p>
        </div>
        <Link
          to="/products"
          className="text-xs font-medium text-emerald-800 hover:underline"
        >
          View all
        </Link>
      </div>

      <div className="divide-y divide-slate-100">
        {products.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between py-2.5 text-xs"
          >
            <div className="min-w-0 pr-3">
              <p className="truncate font-medium text-slate-900">{item.name}</p>
              <p className="text-[11px] text-slate-500">
                {item.sku} • {item.unitsSold30d} units sold
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-semibold text-slate-900">
                {formatINR(item.price)}
              </span>
              <StatusBadge
                label={item.status}
                tone={
                  item.status === "Critical"
                    ? "red"
                    : item.status === "Low Stock"
                      ? "amber"
                      : "green"
                }
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default TopSellingProducts;
