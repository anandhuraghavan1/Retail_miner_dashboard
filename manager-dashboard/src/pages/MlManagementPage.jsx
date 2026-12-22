import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { formatDateTime, formatNumber } from "../utils/formatters";
import { PageHeader, PaginationBar } from "../components/ui/PageHeader";
import { Card, Field, Notice, Skeleton, buttonPrimary, inputClass } from "../components/ui/Form";
import { StatusBadge } from "../components/ui/StatusBadge";
import { MlStatusLine, MlTrainButton, useMlTraining } from "../components/analytics/MlStatus";

const JOB_TONE = { done: "green", failed: "red", running: "blue", queued: "slate", ingesting: "blue" };
const JOB_LABEL = { forecast: "Demand forecasting", customers: "Customer models" };
const TRIGGER_LABEL = { manual: "Manual", scheduled: "Scheduled", import: "After import" };
const AUTO_LABEL = { off: "Off", daily: "Daily, when new sales exist", weekly: "Weekly, when new sales exist" };

function duration(job) {
  if (!job.startedAt || !job.finishedAt) return "—";
  const s = Math.round((new Date(job.finishedAt) - new Date(job.startedAt)) / 1000);
  return s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-xs">
      <dt className="text-[#667085]">{label}</dt>
      <dd className="text-right font-medium text-[#18221D]">{children}</dd>
    </div>
  );
}

function NewSales({ count }) {
  if (!count) return null;
  return <p className="mt-2 rounded bg-[#FFF6E5] px-2 py-1 text-[11px] text-[#93370D]">{formatNumber(count)} sales added since this was trained.</p>;
}

function SettingsForm({ settings, onSaved }) {
  const { can } = useAuth();
  const [form, setForm] = useState(settings);
  const [state, setState] = useState({ busy: false, error: "", saved: false });
  useEffect(() => setForm(settings), [settings]);
  const editable = can("ml.manage");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    setState({ busy: true, error: "", saved: false });
    try {
      const saved = await apiService.updateMlSettings({
        autoTrain: form.autoTrain,
        serviceLevelPct: Number(form.serviceLevelPct),
        defaultLeadTimeDays: Number(form.defaultLeadTimeDays),
        reviewDays: Number(form.reviewDays),
      });
      setState({ busy: false, error: "", saved: true });
      onSaved?.(saved);
    } catch (err) {
      setState({ busy: false, error: err.message, saved: false });
    }
  };
  return (
    <form onSubmit={save} className="space-y-3">
      <Field label="Automatic retraining" hint={settings.lastScheduledRunAt ? `Scheduler last ran ${formatDateTime(settings.lastScheduledRunAt)}` : "Runs with the daily maintenance job once the models have been trained by hand"}>
        <select className={inputClass} value={form.autoTrain} onChange={set("autoTrain")} disabled={!editable}>
          {settings.autoTrainOptions.map((o) => <option key={o} value={o}>{AUTO_LABEL[o]}</option>)}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Service level" hint="Chance of not running out during the lead time">
          <select className={inputClass} value={form.serviceLevelPct} onChange={set("serviceLevelPct")} disabled={!editable}>
            {settings.serviceLevels.map((l) => <option key={l} value={l}>{l}%</option>)}
          </select>
        </Field>
        <Field label="Default lead time (days)" hint="When the supplier has none">
          <input className={inputClass} type="number" min="1" max="180" value={form.defaultLeadTimeDays} onChange={set("defaultLeadTimeDays")} disabled={!editable} />
        </Field>
        <Field label="Order cover (days)" hint="Days of demand each order covers">
          <input className={inputClass} type="number" min="1" max="90" value={form.reviewDays} onChange={set("reviewDays")} disabled={!editable} />
        </Field>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.saved && <Notice tone="success">Saved. Reorder alerts were recalculated with these settings.</Notice>}
      {editable && (
        <button type="submit" className={buttonPrimary} disabled={state.busy}>
          {state.busy ? "Saving..." : "Save settings"}
        </button>
      )}
    </form>
  );
}

export default function MlManagementPage() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useAsyncData(() => apiService.getMlModels(), []);
  const { data: jobs, reload: reloadJobs } = useAsyncData(() => apiService.getMlTrainingJobs({ page, limit: 10 }), [page]);
  const refresh = () => {
    void reload();
    void reloadJobs();
  };
  const forecast = useMlTraining({ type: "forecast", onFinished: refresh });
  const customers = useMlTraining({ type: "customers", onFinished: refresh });
  const health = forecast.health;
  const f = data?.forecast;
  const c = data?.customers;
  const product = f?.series?.product;

  return (
    <div className="space-y-4">
      <PageHeader title="ML Management" subtitle="The machine-learning service, the models trained on your data, and how often they are retrained." />
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Skeleton className="h-40 w-full" />}

      {data && (
        <>
          <Card title="ML service" subtitle="Runs privately next to the API; the browser never talks to it directly">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <StatusBadge label={health?.online ? "Online" : health?.configured === false ? "Not configured" : "Offline"} tone={health?.online ? "green" : "red"} />
              {health?.online && (
                <span className="text-[#667085]">
                  Version {health.version} • Python {health.python} • responded in {health.latencyMs} ms • {formatNumber(health.jobsRunning)} job(s) running
                </span>
              )}
              {!health?.online && <span className="text-[#667085]">{health?.message || data.offline}</span>}
            </div>
            {health?.libraries && (
              <p className="mt-2 text-[11px] text-[#667085]">
                {Object.entries(health.libraries).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(" • ")}
              </p>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Demand forecasting" subtitle="ARIMA and Prophet per product, category and store" actions={<MlTrainButton training={forecast} />}>
              <MlStatusLine training={forecast} />
              <dl className="mt-2 divide-y divide-[#F0F1F3]">
                <Row label="Last trained">{f.trainedAt ? formatDateTime(f.trainedAt) : "Never"}</Row>
                <Row label="Products forecast">{product ? `${formatNumber(product.ready)} of ${formatNumber(product.ready + product.insufficient + product.failed)}` : "—"}</Row>
                <Row label="Products without enough history">{product ? formatNumber(product.insufficient) : "—"}</Row>
                <Row label="Categories forecast">{f.series?.category ? formatNumber(f.series.category.ready) : "—"}</Row>
              </dl>
              <NewSales count={f.newSales} />
              <Link to="/forecasting" className="mt-2 inline-block text-xs font-medium text-[#174D36] hover:underline">Open Demand Forecasting</Link>
            </Card>
            <Card title="Customer models" subtitle="K-Means segmentation and BG/NBD + Gamma-Gamma lifetime value" actions={<MlTrainButton training={customers} />}>
              <MlStatusLine training={customers} />
              <dl className="mt-2 divide-y divide-[#F0F1F3]">
                <Row label="Last trained">{c.trainedAt ? formatDateTime(c.trainedAt) : "Never"}</Row>
                <Row label="Customers analysed">{formatNumber(c.customers)}</Row>
                <Row label="Segments">
                  {c.segmentation?.status === "ready" ? `${c.segmentation.k} (silhouette ${c.segmentation.silhouette})` : c.segmentation ? "Not enough customers" : "—"}
                </Row>
                <Row label="Lifetime value">
                  {c.clv?.status === "ready"
                    ? c.clv.validation?.totalErrorPct !== null && c.clv.validation?.totalErrorPct !== undefined
                      ? `Ready • ${c.clv.validation.totalErrorPct}% off on the last ${c.clv.validation.holdoutDays} days`
                      : "Ready"
                    : c.clv
                      ? "Not enough repeat customers"
                      : "—"}
                </Row>
              </dl>
              <NewSales count={c.newSales} />
              <div className="mt-2 flex gap-3 text-xs font-medium">
                <Link to="/analytics/customer-segments" className="text-[#174D36] hover:underline">Open Segmentation</Link>
                <Link to="/analytics/clv" className="text-[#174D36] hover:underline">Open CLV</Link>
              </div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card title="Schedule and reorder settings">
              <SettingsForm settings={data.settings} onSaved={() => void reload()} />
            </Card>
            <Card title="Models" subtitle="Free, open-source libraries; nothing is sent to outside AI services" bodyClassName="divide-y divide-[#E4E7EC]">
              {data.service?.models ? (
                Object.entries(data.service.models).map(([key, m]) => (
                  <div key={key} className="px-4 py-2.5 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-[#18221D]">{m.label}</span>
                      <span className="text-[11px] text-[#667085]">{m.library}</span>
                    </div>
                    <p className="text-[11px] text-[#667085]">{m.description}</p>
                  </div>
                ))
              ) : (
                <p className="px-4 py-6 text-center text-xs text-[#667085]">Model details appear when the ML service is online.</p>
              )}
            </Card>
          </div>
        </>
      )}

      <Card title="Training history" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="bg-[#F5F6F8] text-[11px] text-[#667085]">
              <tr>
                <th className="px-3 py-2 font-medium">Started</th>
                <th className="px-3 py-2 font-medium">Models</th>
                <th className="px-3 py-2 font-medium">Trigger</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Items</th>
                <th className="px-3 py-2 font-medium">Data through</th>
                <th className="px-3 py-2 text-right font-medium">Took</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {(jobs?.items || []).map((j) => (
                <tr key={j.id}>
                  <td className="px-3 py-2">{formatDateTime(j.createdAt)}</td>
                  <td className="px-3 py-2">{JOB_LABEL[j.type] || j.type}</td>
                  <td className="px-3 py-2 text-[#667085]">{TRIGGER_LABEL[j.trigger] || j.trigger}</td>
                  <td className="px-3 py-2">
                    <StatusBadge label={j.status} tone={JOB_TONE[j.status]} />
                    {j.error && <span className="ml-2 text-[11px] text-[#B42318]" title={j.error}>{j.error.slice(0, 60)}</span>}
                  </td>
                  <td className="px-3 py-2 text-right">{formatNumber(j.seriesCount)}</td>
                  <td className="px-3 py-2 text-[#667085]">{j.dataThrough ? String(j.dataThrough).slice(0, 10) : "—"}</td>
                  <td className="px-3 py-2 text-right text-[#667085]">{duration(j)}</td>
                </tr>
              ))}
              {jobs && !jobs.items.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-[#667085]">No training runs yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {jobs?.total > jobs?.limit && <PaginationBar page={page} totalPages={Math.ceil(jobs.total / jobs.limit)} totalItems={jobs.total} onPageChange={setPage} />}
      </Card>
    </div>
  );
}
