import { useCallback, useEffect, useRef, useState } from "react";
import { apiService } from "../../services/api";
import { useAuth } from "../../hooks/useAuth";
import { formatDateTime, formatNumber } from "../../utils/formatters";
import { Notice, buttonPrimary } from "../ui/Form";

/**
 * Training status for the ML service: last run, live progress while training, and a Train button
 * for members allowed to retrain. Polls only while a run is in progress.
 */
export function useMlTraining({ type = "forecast", onFinished } = {}) {
  const [status, setStatus] = useState(null);
  const [health, setHealth] = useState(null);
  const [error, setError] = useState("");
  const timer = useRef(null);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  const active = ["queued", "running", "ingesting"].includes(status?.job?.status);

  const refresh = useCallback(async () => {
    try {
      const s = await apiService.getMlTrainingStatus(type);
      setStatus((prev) => {
        const wasActive = ["queued", "running", "ingesting"].includes(prev?.job?.status);
        if (wasActive && s.job?.status === "done") finishedRef.current?.();
        return s;
      });
    } catch (err) {
      setError(err.message);
    }
  }, [type]);

  useEffect(() => {
    void refresh();
    apiService.getMlHealth().then(setHealth).catch(() => setHealth({ configured: true, online: false }));
  }, [refresh]);

  useEffect(() => {
    if (!active) return undefined;
    timer.current = setTimeout(() => void refresh(), 4000);
    return () => clearTimeout(timer.current);
  }, [active, status, refresh]);

  const train = async () => {
    setError("");
    try {
      await apiService.startMlTraining(type);
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  };

  // What has been trained so far, whichever job type this is.
  const trained = type === "customers" ? status?.customers : status?.forecasts;
  return { type, status, trained, health, error, active, train, refresh };
}

export function MlTrainButton({ training }) {
  const { can } = useAuth();
  if (!can("ml.manage")) return null;
  const { active, status, health, trained } = training;
  const p = status?.job?.progress;
  const label = active
    ? status.job.status === "ingesting"
      ? "Saving results..."
      : training.type === "customers"
        ? "Training..."
        : `Training... ${p?.total ? Math.round((p.done / p.total) * 100) : 0}%`
    : trained?.total
      ? "Retrain models"
      : "Train models";
  return (
    <button type="button" className={buttonPrimary} disabled={active || health?.online === false} onClick={() => void training.train()}>
      {label}
    </button>
  );
}

export function MlStatusLine({ training }) {
  const { status, health, error, active, trained, type } = training;
  const job = status?.job;
  return (
    <div className="space-y-2">
      {health && !health.configured && (
        <Notice tone="warning">The ML service is not set up yet. Ask your administrator to deploy it and set ML_SERVICE_URL and ML_SERVICE_KEY on the backend.</Notice>
      )}
      {health?.configured && health.online === false && (
        <Notice tone="error">The ML service is offline. Saved forecasts are still shown; training is unavailable until it is back.</Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {job?.status === "failed" && <Notice tone="error">Last training run failed: {job.error}</Notice>}
      {active && (
        <div className="rounded-md border border-[#E4E7EC] bg-white px-3 py-2">
          <div className="flex justify-between text-[11px] text-[#667085]">
            <span>
              {job.status === "queued"
                ? "Waiting for the ML service..."
                : job.status === "ingesting"
                  ? "Saving results"
                  : type === "customers"
                    ? `Fitting segmentation and CLV models for ${formatNumber(job.seriesCount || 0)} customers`
                    : "Training ARIMA and Prophet on your sales history"}
            </span>
            {type !== "customers" && (
              <span>
                {formatNumber(job.progress?.done || 0)} / {formatNumber(job.progress?.total || 0)} series
              </span>
            )}
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#EEF0F3]">
            {type === "customers" ? (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-[#174D36]" />
            ) : (
              <div className="h-full rounded-full bg-[#174D36] transition-all" style={{ width: `${job.progress?.total ? (job.progress.done / job.progress.total) * 100 : 3}%` }} />
            )}
          </div>
        </div>
      )}
      {!active && trained?.generatedAt && (
        <p className="text-[11px] text-[#667085]">
          Last trained {formatDateTime(trained.generatedAt)} •{" "}
          {type === "customers" ? `${formatNumber(trained.total)} customers analysed` : `${formatNumber(trained.ready)} of ${formatNumber(trained.total)} series forecast`}
          {job?.dataThrough ? ` • sales data through ${formatDateTime(job.dataThrough).split(",")[0]}` : ""}
        </p>
      )}
    </div>
  );
}
