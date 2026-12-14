import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Battery, Eye, Plus, QrCode, RefreshCw, Search } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatWeight } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { SimulationNotice } from "../components/ui/SimulationNotice";

export default function SmartBasketMonitoringPage() {
  const { data: baskets, loading, reload } = useAsyncData(
    () => apiService.getSmartBaskets(),
    []
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [newDeviceId, setNewDeviceId] = useState("");
  const [showRegister, setShowRegister] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      void reload();
    }, 5000);
    return () => clearInterval(timer);
  }, [reload]);

  const handleRelease = async (deviceId) => {
    await apiService.releaseSmartBasket(deviceId);
    await reload();
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (baskets || []).filter((b) => {
      const matchStatus =
        statusFilter === "All" ||
        b.connectionStatus === statusFilter ||
        b.availability === statusFilter;
      const matchQ =
        !q ||
        b.deviceId.toLowerCase().includes(q) ||
        (b.currentSessionId || "").toLowerCase().includes(q) ||
        b.qrCodePayload.toLowerCase().includes(q);
      return matchStatus && matchQ;
    });
  }, [baskets, search, statusFilter]);

  const handleRegister = async (e) => {
    e.preventDefault();
    if (!newDeviceId.trim()) return;
    await apiService.registerSmartBasket(newDeviceId);
    setNewDeviceId("");
    setShowRegister(false);
    await reload();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Smart Basket Management"
        subtitle="Physical ESP32 shopping baskets, QR pairing codes, availability, HX711 sensor readings & device logs"
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRegister((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded bg-[#114325] px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
            >
              <Plus className="h-3.5 w-3.5" />
              Register Basket
            </button>
            <button
              type="button"
              onClick={() => void reload()}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        }
      />

      <SimulationNotice
        source="Simulated ESP32 Hardware Telemetry"
        detail="Hardware weight readings, barcode activity, and battery levels are demonstration records until connected to physical ESP32 devices over MQTT/Socket.IO."
      />

      {showRegister && (
        <form
          onSubmit={handleRegister}
          className="flex flex-wrap items-end gap-3 rounded-md border border-emerald-200 bg-emerald-50/40 p-3 text-xs"
        >
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              New ESP32 Basket ID
            </label>
            <input
              type="text"
              value={newDeviceId}
              onChange={(e) => setNewDeviceId(e.target.value)}
              placeholder="e.g., ESP32-BSK-18"
              className="h-8 w-52 rounded border border-slate-300 bg-white px-2.5 font-mono text-xs"
            />
          </div>
          <button
            type="submit"
            className="h-8 rounded bg-[#114325] px-3 font-medium text-white"
          >
            Save Device
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Basket ID, QR or Session..."
            className="h-8 w-full rounded border border-slate-300 bg-slate-50 pr-3 pl-8 text-xs focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="All">All Baskets</option>
          <option value="Online">Online</option>
          <option value="Offline">Offline</option>
          <option value="Available">Available</option>
          <option value="Occupied">Occupied</option>
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase text-slate-500">
                  <th className="px-4 py-2.5">Basket ID / QR Pairing</th>
                  <th className="px-4 py-2.5">Connection</th>
                  <th className="px-4 py-2.5">Availability</th>
                  <th className="px-4 py-2.5">Current Session</th>
                  <th className="px-4 py-2.5">Scanner / Weight</th>
                  <th className="px-4 py-2.5">Battery</th>
                  <th className="px-4 py-2.5">Last Comm</th>
                  <th className="px-4 py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((b) => (
                  <tr key={b.deviceId} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-semibold text-slate-900">
                        {b.deviceId}
                      </div>
                      <div className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                        <QrCode className="h-3 w-3" />
                        {b.qrCodePayload}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={b.connectionStatus}
                        tone={b.connectionStatus === "Online" ? "green" : "red"}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={b.availability}
                        tone={b.availability === "Available" ? "green" : "blue"}
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">
                      {b.currentSessionId ? (
                        <Link
                          to={`/sessions/${b.currentSessionId}`}
                          className="font-semibold text-emerald-800 hover:underline"
                        >
                          {b.currentSessionId}
                        </Link>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div className="text-slate-800">{b.barcodeActivity}</div>
                      <div className="font-mono text-slate-500">
                        Load cell: {formatWeight(b.weightSensorGrams)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-[11px]">
                      {b.batterySupported ? (
                        <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                          <Battery className="h-3.5 w-3.5 text-emerald-800" />
                          {b.batteryLevel}%
                        </span>
                      ) : (
                        <span className="text-slate-400">Not supported</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {formatDateTime(b.lastCommunication)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {b.availability === "Occupied" && (
                          <button
                            type="button"
                            onClick={() => handleRelease(b.deviceId)}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                          >
                            Release
                          </button>
                        )}
                        <Link
                          to={`/smart-baskets/${b.deviceId}`}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3 w-3 text-emerald-800" />
                          Inspect
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
