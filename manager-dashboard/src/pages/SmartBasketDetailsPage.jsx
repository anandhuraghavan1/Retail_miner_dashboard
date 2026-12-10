import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Battery, Cpu, QrCode, Scale } from "lucide-react";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";
import { formatDateTime, formatWeight } from "../utils/formatters";
import { EmptyState, LoadingState, PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { SimulationNotice } from "../components/ui/SimulationNotice";

export default function SmartBasketDetailsPage() {
  const { deviceId } = useParams();
  const { data: basket, loading } = useAsyncData(
    () => apiService.getSmartBasketById(deviceId),
    [deviceId]
  );

  if (loading) return <LoadingState message="Loading basket telemetry..." />;
  if (!basket) {
    return (
      <EmptyState
        title="Smart Basket not found"
        description={`No ESP32 device found with ID ${deviceId}.`}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Smart Basket ${basket.deviceId}`}
        subtitle={`QR Payload: ${basket.qrCodePayload} • Last comm: ${formatDateTime(basket.lastCommunication)}`}
        actions={
          <Link
            to="/smart-baskets"
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Smart Baskets
          </Link>
        }
      />

      <SimulationNotice source="Simulated ESP32 + HX711 Telemetry" />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Connection &amp; Availability</span>
            <Cpu className="h-4 w-4 text-emerald-800" />
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <StatusBadge
              label={basket.connectionStatus}
              tone={basket.connectionStatus === "Online" ? "green" : "red"}
            />
            <StatusBadge
              label={basket.availability}
              tone={basket.availability === "Available" ? "green" : "blue"}
            />
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Battery Telemetry</span>
            <Battery className="h-4 w-4 text-emerald-800" />
          </div>
          <div className="mt-1.5 text-lg font-semibold text-slate-900">
            {basket.batterySupported ? `${basket.batteryLevel}%` : "Not supported"}
          </div>
          <p className="text-[11px] text-slate-500">
            {basket.barcodeActivity}
          </p>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Session</span>
            <QrCode className="h-4 w-4 text-emerald-800" />
          </div>
          <div className="mt-1.5 font-mono text-lg font-semibold text-slate-900">
            {basket.currentSessionId ? (
              <Link
                to={`/sessions/${basket.currentSessionId}`}
                className="text-emerald-800 hover:underline"
              >
                {basket.currentSessionId}
              </Link>
            ) : (
              "Available"
            )}
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>HX711 Load Cell</span>
            <Scale className="h-4 w-4 text-emerald-800" />
          </div>
          <div className="mt-1.5 font-mono text-lg font-semibold text-slate-900">
            {formatWeight(basket.weightSensorGrams)}
          </div>
          <p className="text-[11px] text-slate-500">Simulated sensor reading</p>
        </div>
      </div>

      <div className="rounded-md border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          ESP32 Device Error &amp; Telemetry Logs
        </h2>
        <div className="space-y-2">
          {basket.logs.map((log, idx) => (
            <div
              key={idx}
              className="rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px]"
            >
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{log.time}</span>
                <StatusBadge
                  label={log.level}
                  tone={
                    log.level === "ERROR"
                      ? "red"
                      : log.level === "WARN"
                        ? "amber"
                        : "green"
                  }
                />
              </div>
              <p className="mt-1 text-slate-800">{log.message}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
