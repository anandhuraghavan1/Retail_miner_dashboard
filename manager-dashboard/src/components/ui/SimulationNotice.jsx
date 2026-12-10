import { Cpu } from "lucide-react";

export function SimulationNotice({
  source = "Simulated IoT / ML Stream",
  detail,
}) {
  return (
    <div className="flex items-start gap-2.5 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
      <Cpu className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-800" />
      <div>
        <span className="font-semibold text-slate-800">{source}:</span>{" "}
        <span>
          {detail ||
            "Displaying simulated frontend data via apiService. Connect VITE_API_BASE_URL for live Node.js / Python ML / ESP32 MQTT feeds."}
        </span>
      </div>
    </div>
  );
}
