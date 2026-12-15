import { useState } from "react";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../hooks/useAuth";
import { apiService } from "../services/api";
import { formatDateShort, formatNumber } from "../utils/formatters";
import { LoadingState, PageHeader } from "../components/ui/PageHeader";
import { Card, Notice, buttonPrimary, inputClass } from "../components/ui/Form";
import { DataRequired, Kpi, SimpleTable } from "../components/analytics/AnalyticsUI";

export default function RecommendationEnginePage() {
  const { can } = useAuth();
  const { data: rules, loading, error, reload } = useAsyncData(() => apiService.getRecommendationRules(), []);
  const [mining, setMining] = useState(false);
  const [result, setResult] = useState(null);
  const [search, setSearch] = useState("");
  const [toggleError, setToggleError] = useState("");

  const mined = (rules || []).filter((r) => r.origin === "mined");
  const samples = (rules || []).length - mined.length;

  const mine = async () => {
    setMining(true);
    setResult(null);
    try {
      const r = await apiService.mineRecommendations();
      setResult(r);
      await reload();
    } catch (err) {
      setResult({ status: "error", reason: err.message });
    } finally {
      setMining(false);
    }
  };

  const toggle = async (id) => {
    setToggleError("");
    try {
      await apiService.toggleRecommendationRule(id);
      await reload();
    } catch (err) {
      setToggleError(err.message);
    }
  };

  if (loading && !rules) return <LoadingState message="Loading rules..." />;
  const generatedAt = mined[0]?.generatedAt;
  const filtered = mined.filter((r) => !search || `${r.antecedent} ${r.consequent}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Recommendation Engine"
        subtitle="Products your customers buy together, found in your invoices with association-rule mining (Apriori)."
        actions={
          <button type="button" className={buttonPrimary} disabled={mining} onClick={() => void mine()}>
            {mining ? "Analysing invoices..." : mined.length ? "Refresh rules" : "Find rules in my invoices"}
          </button>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {toggleError && <Notice tone="error">{toggleError}</Notice>}
      {result?.status === "insufficient" && <Notice tone="warning">{result.reason}</Notice>}
      {result?.status === "error" && <Notice tone="error">{result.reason}</Notice>}
      {result?.status === "ready" && (
        <Notice tone="success">
          Found {formatNumber(result.rules)} rules in {formatNumber(result.multiItemInvoices)} invoices with two or more products (minimum {result.minSupportCount} invoices per rule).
        </Notice>
      )}
      {samples > 0 && !mined.length && <Notice tone="warning">{samples} sample rules from RetailMiner 1.x are stored. They are replaced when rules are found in your invoices.</Notice>}

      {!mined.length ? (
        <DataRequired title="No rules from your invoices yet" action={null}>
          Rules need item-wise invoices: at least 30 bills with two or more products. Import sales with one row per item and the same bill number on each row, then press “Find rules in my invoices”.
        </DataRequired>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Rules" value={formatNumber(mined.length)} />
            <Kpi label="Active" value={formatNumber(mined.filter((r) => r.status === "Active").length)} />
            <Kpi label="Strongest lift" value={`${Math.max(...mined.map((r) => r.lift)).toFixed(2)}×`} />
            <Kpi label="Generated" value={generatedAt ? formatDateShort(generatedAt) : "—"} />
          </div>
          <Card
            title="Frequently bought together"
            subtitle="Confidence: share of bills with the first product(s) that also had the suggestion. Lift above 1 means more often than chance."
            bodyClassName="p-0"
            actions={<input className={`${inputClass} w-56 py-1`} placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />}
          >
            <SimpleTable
              rows={filtered.slice(0, 300)}
              columns={[
                { key: "antecedent", label: "When the bill has", render: (r) => <span className="font-medium text-[#18221D]">{r.antecedent}</span> },
                { key: "consequent", label: "Suggest" },
                { key: "invoiceCount", label: "Bills together", right: true, render: (r) => formatNumber(r.invoiceCount) },
                { key: "confidence", label: "Confidence", right: true, render: (r) => `${r.confidence}%` },
                { key: "lift", label: "Lift", right: true, render: (r) => `${Number(r.lift).toFixed(2)}×` },
                {
                  key: "status",
                  label: "Status",
                  right: true,
                  render: (r) =>
                    can("catalog.manage") ? (
                      <button
                        type="button"
                        onClick={() => void toggle(r.id)}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${r.status === "Active" ? "bg-[#EAF2EC] text-[#174D36]" : "bg-[#F5F6F8] text-[#667085]"}`}
                      >
                        {r.status}
                      </button>
                    ) : (
                      r.status
                    ),
                },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}
