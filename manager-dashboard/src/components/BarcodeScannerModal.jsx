import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { Camera, ScanBarcode, X } from "lucide-react";

export default function BarcodeScannerModal({ open, onDetected, onClose }) {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [error, setError] = useState("");
  const [manualCode, setManualCode] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function loadDevices() {
      setError("");
      try {
        const list = await BrowserMultiFormatReader.listVideoInputDevices();
        if (cancelled) return;
        setDevices(list);
        if (list.length > 0) {
          setSelectedDeviceId((prev) => prev || list[0].deviceId);
        } else {
          setError("No webcam detected. Allow camera permission or enter barcode manually.");
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `Webcam error: ${err.message}`
              : "Unable to access webcam."
          );
        }
      }
    }

    void loadDevices();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !videoRef.current) return;

    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    async function startScanning() {
      try {
        controlsRef.current?.stop();
        const controls = await reader.decodeFromVideoDevice(
          selectedDeviceId || undefined,
          videoRef.current,
          (result) => {
            if (cancelled) return;
            if (result) {
              const code = result.getText();
              if (code) {
                controlsRef.current?.stop();
                onDetected(code);
                onClose();
              }
            }
          }
        );
        if (cancelled) {
          controls.stop();
        } else {
          controlsRef.current = controls;
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `Scanner error: ${err.message}`
              : "Unable to start webcam scanner."
          );
        }
      }
    }

    void startScanning();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [open, selectedDeviceId, onDetected, onClose]);

  if (!open) return null;

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    onDetected(manualCode.trim());
    setManualCode("");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="w-full max-w-md rounded-md border border-[#E4E7EC] bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-[#E4E7EC] px-4 py-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-[#174D36]" />
            <h3 className="text-sm font-semibold text-[#18221D]">
              Webcam Barcode Scanner
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#667085] hover:bg-[#F5F6F8]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4">
          {devices.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="h-8 w-full rounded border border-[#E4E7EC] bg-white px-2.5 text-xs text-[#18221D]"
            >
              {devices.map((d, idx) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Webcam ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          <div className="relative overflow-hidden rounded-md border border-[#E4E7EC] bg-black">
            <video
              ref={videoRef}
              muted
              playsInline
              className="h-56 w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 -translate-y-1/2 bg-emerald-400/80" />
          </div>

          <p className="text-center text-[11px] text-[#667085]">
            Hold the product barcode steady in front of your webcam.
          </p>

          {error && (
            <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              {error}
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <ScanBarcode className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Or enter barcode manually..."
                className="h-8 w-full rounded border border-[#E4E7EC] pr-2.5 pl-8 font-mono text-xs focus:border-[#174D36] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="h-8 rounded bg-[#174D36] px-3 text-xs font-medium text-white hover:bg-[#103B29]"
            >
              Use Code
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
