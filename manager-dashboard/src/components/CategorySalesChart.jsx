import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatINR } from "../utils/formatters";

const CategorySalesChart = () => {
  const { data } = useAsyncData(() => apiService.getOverview(), []);
  const categories = data?.categorySales || [];

  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Category Sales Distribution
        </h2>
        <p className="text-[11px] text-slate-500">
          Monthly revenue contribution by department
        </p>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={categories}
            layout="vertical"
            margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
            <XAxis
              type="number"
              tick={{ fontSize: 10, fill: "#64748b" }}
              tickFormatter={(v) => `₹${Math.round(v / 100000)}L`}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={115}
              tick={{ fontSize: 11, fill: "#334155" }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              formatter={(value) => [formatINR(value), "Monthly Revenue"]}
              contentStyle={{
                fontSize: "12px",
                borderRadius: "4px",
                border: "1px solid #e2e8f0",
              }}
            />
            <Bar dataKey="monthlyRevenue" fill="#166534" radius={[0, 3, 3, 0]} barSize={18} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default CategorySalesChart;
