import { Link } from "react-router-dom";
import {
  AlertTriangle,
  IndianRupee,
  Plus,
  ShoppingBasket,
  TrendingUp,
} from "lucide-react";

const QuickActions = () => {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-4 py-3">
      <div>
        <h1 className="text-base font-semibold text-slate-900">
          Store Operations Overview
        </h1>
        <p className="text-xs text-slate-500">
          RetailMiner Flagship — Indiranagar, Bengaluru • Real-time POS, ESP32
          Baskets &amp; ML Intelligence
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/products/new"
          className="inline-flex items-center gap-1.5 rounded border border-emerald-800 bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Product
        </Link>
        <Link
          to="/smart-baskets"
          className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ShoppingBasket className="h-3.5 w-3.5 text-emerald-800" />
          Live Baskets
        </Link>
        <Link
          to="/forecasting"
          className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <TrendingUp className="h-3.5 w-3.5 text-emerald-800" />
          Demand Forecast
        </Link>
        <Link
          to="/alerts"
          className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
          Alerts
        </Link>
        <Link
          to="/transactions"
          className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <IndianRupee className="h-3.5 w-3.5 text-slate-600" />
          Billing
        </Link>
      </div>
    </div>
  );
};

export default QuickActions;
