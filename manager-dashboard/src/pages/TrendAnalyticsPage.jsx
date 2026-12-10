import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader } from "../components/ui/PageHeader";

const HOURLY_TRENDS = [
  { hour: "09:00", footfall: 42, smartBaskets: 24 },
  { hour: "11:00", footfall: 78, smartBaskets: 51 },
  { hour: "13:00", footfall: 65, smartBaskets: 43 },
  { hour: "15:00", footfall: 58, smartBaskets: 39 },
  { hour: "17:00", footfall: 112, smartBaskets: 84 },
  { hour: "19:00", footfall: 148, smartBaskets: 116 },
  { hour: "21:00", footfall: 94, smartBaskets: 72 },
];

export default function TrendAnalyticsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Trend Analytics"
        subtitle="Hourly store footfall, Smart Basket adoption curve & category momentum"
      />

      <div className="rounded-md border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Hourly Footfall vs Active Smart Baskets
        </h2>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={HOURLY_TRENDS}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="hour" tick={{ fontSize: 11, fill: "#64748b" }} />
              <YAxis tick={{ fontSize: 11, fill: "#64748b" }} />
              <Tooltip />
              <Area
                type="monotone"
                dataKey="footfall"
                name="Total Shoppers"
                stroke="#64748b"
                fill="#e2e8f0"
              />
              <Area
                type="monotone"
                dataKey="smartBaskets"
                name="Smart Basket Sessions"
                stroke="#166534"
                fill="#dcfce7"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
