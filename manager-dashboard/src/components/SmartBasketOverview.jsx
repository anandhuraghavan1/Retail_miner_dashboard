import { Link } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR, formatWeight } from "../utils/formatters";
import { StatusBadge } from "./ui/StatusBadge";

const SmartBasketOverview = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const baskets = data?.smartBaskets || [];

  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Smart Basket Fleet (Simulated ESP32)
          </h2>
          <p className="text-[11px] text-slate-500">
            Live HX711 weight verification &amp; active shopping sessions
          </p>
        </div>
        <Link
          to="/smart-baskets"
          className="text-xs font-medium text-emerald-800 hover:underline"
        >
          Monitor fleet
        </Link>
      </div>

      <div className="divide-y divide-slate-100">
        {baskets.map((basket) => (
          <div
            key={basket.deviceId}
            className="flex items-center justify-between py-2.5 text-xs"
          >
            <div>
              <div className="flex items-center gap-2">
                <Link
                  to={`/smart-baskets/${basket.deviceId}`}
                  className="font-mono font-semibold text-slate-900 hover:text-emerald-800 hover:underline"
                >
                  {basket.deviceId}
                </Link>
                <StatusBadge
                  label={basket.connectionStatus}
                  tone={
                    basket.connectionStatus === "Online"
                      ? "green"
                      : basket.connectionStatus === "Idle"
                        ? "slate"
                        : "red"
                  }
                />
                {basket.weightMismatch && (
                  <StatusBadge label="Weight Mismatch" tone="amber" />
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {basket.customerName} • {basket.aisle}
              </p>
            </div>
            <div className="text-right">
              <p className="font-semibold text-slate-900">
                {formatINR(basket.currentBill)}
              </p>
              <p className="text-[11px] text-slate-500">
                {formatWeight(basket.actualWeightGrams)}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default SmartBasketOverview;
