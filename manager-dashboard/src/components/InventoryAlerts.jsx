import { Link } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { StatusBadge } from "./ui/StatusBadge";

const InventoryAlerts = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const alerts = data?.inventoryAlerts || [];

  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Low-Stock Inventory Alerts
          </h2>
          <p className="text-[11px] text-slate-500">
            SKUs at or below configured safety reorder point
          </p>
        </div>
        <Link
          to="/inventory"
          className="text-xs font-medium text-emerald-800 hover:underline"
        >
          Manage stock
        </Link>
      </div>

      <div className="divide-y divide-slate-100">
        {alerts.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between py-2.5 text-xs"
          >
            <div className="min-w-0 pr-3">
              <p className="truncate font-medium text-slate-900">{item.name}</p>
              <p className="text-[11px] text-slate-500">
                {item.sku} • Reorder Point: {item.reorderPoint}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-mono font-semibold text-slate-900">
                {item.stock} left
              </span>
              <StatusBadge
                label={item.status}
                tone={item.status === "Critical" ? "red" : "amber"}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default InventoryAlerts;
