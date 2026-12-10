import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  IndianRupee,
  PackageX,
  Scale,
  ShoppingBasket,
  WifiOff,
} from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";

const OverviewStats = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const kpis = data?.kpis || {
    todaysRevenue: 0,
    completedPurchases: 0,
    activeSessionsCount: 0,
    registeredBaskets: 0,
    availableBaskets: 0,
    offlineBaskets: 0,
    lowStockCount: 0,
    weightAlertsCount: 0,
  };

  const cards = [
    { label: "Today's Revenue", value: formatINR(kpis.todaysRevenue), icon: IndianRupee, tone: "text-emerald-800" },
    { label: "Completed Purchases", value: String(kpis.completedPurchases), icon: CheckCircle2, tone: "text-emerald-800" },
    { label: "Active Shopping Sessions", value: String(kpis.activeSessionsCount), icon: Activity, tone: "text-emerald-800" },
    { label: "Registered Smart Baskets", value: String(kpis.registeredBaskets), icon: ShoppingBasket, tone: "text-slate-700" },
    { label: "Available Smart Baskets", value: String(kpis.availableBaskets), icon: ShoppingBasket, tone: "text-emerald-800" },
    { label: "Offline Smart Baskets", value: String(kpis.offlineBaskets), icon: WifiOff, tone: kpis.offlineBaskets > 0 ? "text-rose-700" : "text-slate-500" },
    { label: "Low-Stock Products", value: String(kpis.lowStockCount), icon: PackageX, tone: kpis.lowStockCount > 0 ? "text-amber-700" : "text-slate-500" },
    { label: "Weight Verification Alerts", value: String(kpis.weightAlertsCount), icon: Scale, tone: kpis.weightAlertsCount > 0 ? "text-rose-700" : "text-slate-500" },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="rounded-md border border-slate-200 bg-white px-3.5 py-3"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span className="truncate pr-2">{card.label}</span>
              <Icon className={`h-3.5 w-3.5 shrink-0 ${card.tone}`} />
            </div>
            <div className="mt-1.5 text-lg font-semibold tracking-tight text-slate-900">
              {card.value}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default OverviewStats;
