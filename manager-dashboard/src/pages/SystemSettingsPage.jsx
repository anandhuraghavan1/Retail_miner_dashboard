import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";

export default function SystemSettingsPage() {
  const { data: initial, loading } = useAsyncData(
    () => apiService.getSettings(),
    []
  );
  const [settings, setSettings] = useState({
    storeName: "",
    gstin: "",
    defaultWeightToleranceGrams: 15,
    mqttBrokerUrl: "",
    mlServiceUrl: "",
    nodeApiUrl: "",
  });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (initial) {
      setSettings(initial);
    }
  }, [initial]);

  const handleSave = async (e) => {
    e.preventDefault();
    await apiService.saveSettings({
      ...settings,
      defaultWeightToleranceGrams: Number(settings.defaultWeightToleranceGrams),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="System Settings"
        subtitle="MongoDB-persisted store configuration, GSTIN, HX711 weight tolerance & service endpoints"
      />

      {loading ? (
        <LoadingState />
      ) : (
        <form
          onSubmit={handleSave}
          className="rounded-md border border-[#E4E7EC] bg-white p-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#18221D]">
                Store Name
              </label>
              <input
                type="text"
                value={settings.storeName || ""}
                onChange={(e) =>
                  setSettings({ ...settings, storeName: e.target.value })
                }
                className="h-9 w-full rounded border border-[#E4E7EC] px-3 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#18221D]">
                GSTIN
              </label>
              <input
                type="text"
                value={settings.gstin || ""}
                onChange={(e) =>
                  setSettings({ ...settings, gstin: e.target.value })
                }
                className="h-9 w-full rounded border border-[#E4E7EC] px-3 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#18221D]">
                Default HX711 Weight Tolerance (±g)
              </label>
              <input
                type="number"
                value={settings.defaultWeightToleranceGrams || 15}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultWeightToleranceGrams: e.target.value,
                  })
                }
                className="h-9 w-full rounded border border-[#E4E7EC] px-3 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#18221D]">
                ESP32 MQTT Broker
              </label>
              <input
                type="text"
                value={settings.mqttBrokerUrl || ""}
                onChange={(e) =>
                  setSettings({ ...settings, mqttBrokerUrl: e.target.value })
                }
                className="h-9 w-full rounded border border-[#E4E7EC] px-3 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#18221D]">
                Node.js / Express API Base
              </label>
              <input
                type="text"
                value={settings.nodeApiUrl || ""}
                onChange={(e) =>
                  setSettings({ ...settings, nodeApiUrl: e.target.value })
                }
                className="h-9 w-full rounded border border-[#E4E7EC] px-3 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#18221D]">
                Python ML Service Endpoint
              </label>
              <input
                type="text"
                value={settings.mlServiceUrl || ""}
                onChange={(e) =>
                  setSettings({ ...settings, mlServiceUrl: e.target.value })
                }
                className="h-9 w-full rounded border border-[#E4E7EC] px-3 font-mono text-xs"
              />
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-[#E4E7EC] pt-4">
            <span className="text-xs font-medium text-[#174D36]">
              {saved ? "Settings saved to MongoDB." : ""}
            </span>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded bg-[#174D36] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#103B29]"
            >
              <Save className="h-3.5 w-3.5" />
              Save Settings
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
