import { Download } from "lucide-react";
import { apiService } from "../services/api";
import { PageHeader } from "../components/ui/PageHeader";

const REPORT_CARDS = [
  {
    id: "inventory",
    title: "Inventory Valuation & Reorder Report",
    description: "Current SKU stock, cost valuation, and reorder thresholds.",
    fetcher: () => apiService.getProducts(),
  },
  {
    id: "transactions",
    title: "Daily Sales & GST Settlement Report",
    description: "Itemized transactions across UPI, card, and Smart Baskets.",
    fetcher: () => apiService.getTransactions(),
  },
  {
    id: "baskets",
    title: "ESP32 Smart Basket Telemetry Audit",
    description: "Device health, battery status, and HX711 weight variance.",
    fetcher: () => apiService.getSmartBaskets(),
  },
  {
    id: "clv",
    title: "Customer RFM & CLV Export",
    description: "Clustered customer directory with predicted lifetime value.",
    fetcher: () => apiService.getCustomers(),
  },
];

export default function ReportsPage() {
  const handleExportJson = async (report) => {
    const data = await report.fetcher();
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `retailminer-${report.id}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        subtitle="Export operational, financial, IoT audit, and ML intelligence reports"
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {REPORT_CARDS.map((rep) => (
          <div
            key={rep.id}
            className="flex flex-col justify-between rounded-md border border-slate-200 bg-white p-4"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {rep.title}
              </h3>
              <p className="mt-1 text-xs text-slate-500">{rep.description}</p>
            </div>
            <div className="mt-4">
              <button
                type="button"
                onClick={() => handleExportJson(rep)}
                className="inline-flex items-center gap-1.5 rounded border border-emerald-800 bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
