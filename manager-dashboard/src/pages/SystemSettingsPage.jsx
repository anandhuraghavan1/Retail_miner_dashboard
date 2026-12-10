import { useState } from "react";
import { Save } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";

export default function SystemSettingsPage() {
  const [settings, setSettings] = useState({
    storeName: "RetailMiner Flagship — Indiranagar, Bengaluru",
    gstin: "29AABCR1234F1Z5",
    defaultWeightToleranceGrams: "15",
    mqttBrokerUrl: "wss://mqtt.retailminer.internal:8883",
    mlServiceUrl: "http://localhost:8000/api/ml",
    nodeApiUrl: import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api",
  });
  const [saved, setSaved] = useState(false);

  const handleSave = (e) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="System Settings"
        subtitle="Configure store GSTIN, ESP32 MQTT endpoints, HX711 tolerances, and backend integration URLs"
      />

      <form
        onSubmit={handleSave}
        className="rounded-md border border-slate-200 bg-white p-5"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Store Name
            </label>
            <input
              type="text"
              value={settings.storeName}
              onChange={(e) =>
                setSettings({ ...settings, storeName: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              GSTIN
            </label>
            <input
              type="text"
              value={settings.gstin}
              onChange={(e) =>
                setSettings({ ...settings, gstin: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Default HX711 Weight Tolerance (±g)
            </label>
            <input
              type="number"
              value={settings.defaultWeightToleranceGrams}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  defaultWeightToleranceGrams: e.target.value,
                })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              ESP32 MQTT Broker
            </label>
            <input
              type="text"
              value={settings.mqttBrokerUrl}
              onChange={(e) =>
                setSettings({ ...settings, mqttBrokerUrl: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Node.js / Express API Base
            </label>
            <input
              type="text"
              value={settings.nodeApiUrl}
              onChange={(e) =>
                setSettings({ ...settings, nodeApiUrl: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Python ML Service Endpoint
            </label>
            <input
              type="text"
              value={settings.mlServiceUrl}
              onChange={(e) =>
                setSettings({ ...settings, mlServiceUrl: e.target.value })
              }
              className="h-9 w-full rounded border border-slate-300 px-3 font-mono text-xs"
            />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4">
          <span className="text-xs text-emerald-800">
            {saved ? "Configuration saved locally." : ""}
          </span>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded bg-emerald-800 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
          >
            <Save className="h-3.5 w-3.5" />
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
