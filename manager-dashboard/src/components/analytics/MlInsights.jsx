// Overview cards fed by /api/ml/dashboard-summary. Every number comes from stored model results;
// a card says what is missing instead of showing a figure when its model has not run.
import { Link } from "react-router-dom";
import { Activity, ArrowRight, BellRing, Brain, TrendingUp } from "lucide-react";
import { useAsyncData } from "../../hooks/useAsyncData";
import { apiService } from "../../services/api";
import { formatDateTime, formatINR, formatNumber } from "../../utils/formatters";

function Panel({ to, title, icon: Icon, link, children }) {
  return (
    <Link to={to} className="flex flex-col rounded-md border border-[#E4E7EC] bg-white p-4 transition-colors hover:border-[#174D36]">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[#18221D]">{title}</span>
        <Icon className="h-4 w-4 text-[#174D36]" />
      </div>
      <div className="mt-1.5 flex-1 text-xs text-[#667085]">{children}</div>
      <span className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#174D36]">
        {link} <ArrowRight className="h-3 w-3" />
      </span>
    </Link>
  );
}

function Big({ children }) {
  return <div className="text-lg font-semibold text-[#18221D]">{children}</div>;
}

function signed(pct) {
  if (pct === null || pct === undefined) return "";
  return `${pct > 0 ? "+" : ""}${Math.round(pct)}%`;
}

export default function MlInsights() {
  const { data, error } = useAsyncData(() => apiService.getMlDashboardSummary(), []);
  if (error) return null;
  if (!data) return <div className="h-36 animate-pulse rounded-md bg-[#F5F6F8]" />;
  const f = data.forecasting;
  const outlook = f?.revenue || f?.units;
  const r = data.reorder;
  const t = data.trends;
  const c = data.customers;

  return (
    <section aria-label="Machine learning insights" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#18221D]">Insights from your data</h2>
        <Link to="/analytics/ml" className="text-[11px] text-[#667085] hover:text-[#174D36]">
          {f?.trainedAt ? `Models trained ${formatDateTime(f.trainedAt)}` : "Models not trained yet"} • ML Management
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Panel to="/forecasting" title="Demand outlook" icon={TrendingUp} link="Open Demand Forecasting">
          {outlook ? (
            <>
              <Big>{f.revenue ? formatINR(f.revenue.next30) : `${formatNumber(Math.round(f.units.next30))} units`}</Big>
              <p>
                expected in the next 30 days{outlook.changePct !== null ? ` (${signed(outlook.changePct)} vs the last 30)` : ""}.
                {f.medianWape !== null && ` Typical product forecast error ${Math.round(f.medianWape)}%.`}
              </p>
            </>
          ) : f ? (
            <p>{formatNumber(f.products.ready)} of {formatNumber(f.products.total)} products have forecasts. The store total needs more history.</p>
          ) : (
            <p>No forecasts yet. Train the models once 8 weeks of sales are stored.</p>
          )}
        </Panel>

        <Panel to="/inventory/reorder-alerts" title="Reorder alerts" icon={BellRing} link="Open Reorder Alerts">
          {r.active ? (
            <>
              <Big>
                {formatNumber(r.critical + r.high)} <span className="text-xs font-normal text-[#667085]">urgent</span>
              </Big>
              <p>
                {formatNumber(r.critical)} critical, {formatNumber(r.high)} high, {formatNumber(r.medium + r.low)} lower.
                {r.top[0] && ` First: ${r.top[0].name}.`}
              </p>
            </>
          ) : (
            <p>{f ? "No product is below its reorder point." : "Alerts appear after forecasts exist, from forecast demand, lead time and stock."}</p>
          )}
        </Panel>

        <Panel to="/analytics/emerging-trends" title="Emerging trends" icon={Activity} link="Open Emerging Trends">
          {t ? (
            t.top.length ? (
              <>
                <Big>{formatNumber(t.counts.emerging + t.counts.new)} rising</Big>
                <p>
                  {t.top.map((i) => `${i.name}${i.changePct !== null ? ` ${signed(i.changePct)}` : " (new)"}`).join(", ")} in the last {t.windowDays} days.
                </p>
              </>
            ) : (
              <p>No product changed clearly in the last {t.windowDays} days compared with the {t.windowDays} before.</p>
            )
          ) : (
            <p>Trends need at least 4 weeks of sales.</p>
          )}
        </Panel>

        <Panel to={c?.clv ? "/analytics/clv" : "/analytics/customer-segments"} title="Customers" icon={Brain} link={c?.clv ? "Open Customer Lifetime Value" : "Open Customer Segmentation"}>
          {c?.clv ? (
            <>
              <Big>{formatINR(c.clv.next12m)}</Big>
              <p>
                expected {c.clv.valueBasis === "margin" ? "gross profit" : "revenue"} from {formatNumber(c.analysed)} known customers over 12 months.
                {c.clv.likelyLapsed !== null && ` ${formatNumber(c.clv.likelyLapsed)} have probably stopped buying.`}
              </p>
            </>
          ) : c?.segments ? (
            <>
              <Big>{c.segments.length} segments</Big>
              <p>{c.segments[0].name}: {c.segments[0].revenueShare}% of customer revenue.</p>
            </>
          ) : (
            <p>Customer models need sales linked to at least 20 customers.</p>
          )}
        </Panel>
      </div>
    </section>
  );
}
