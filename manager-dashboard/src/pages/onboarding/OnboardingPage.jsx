import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ShoppingBasket } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { apiService } from "../../services/api";
import { Field, Notice, buttonPrimary, buttonSecondary, inputClass } from "../../components/ui/Form";

const STEPS = ["Business", "Modules", "Your data", "Dashboard"];

const BUSINESS_TYPES = [
  "Supermarket",
  "Hypermarket",
  "Grocery Store",
  "Convenience Store",
  "Department Store",
  "Pharmacy",
  "Specialty Retail",
  "Other",
];
const CURRENCIES = [
  ["INR", "Indian Rupee (₹)"],
  ["USD", "US Dollar ($)"],
  ["EUR", "Euro (€)"],
  ["GBP", "Pound Sterling (£)"],
  ["AED", "UAE Dirham"],
  ["SGD", "Singapore Dollar"],
  ["LKR", "Sri Lankan Rupee"],
  ["NPR", "Nepalese Rupee"],
  ["BDT", "Bangladeshi Taka"],
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const MODULES = [
  {
    key: "retailIntelligence",
    title: "Retail Intelligence",
    features: ["Historical sales analysis", "Sales trends", "Demand forecasting", "Customer intelligence", "Business insights"],
  },
  {
    key: "retailOperations",
    title: "Retail Operations",
    features: ["Product management", "Inventory management", "Supplier management", "Purchase orders", "Stock optimisation"],
  },
  {
    key: "smartShopping",
    title: "Smart Shopping",
    note: "Needs RetailMiner smart basket hardware",
    features: ["IoT smart baskets", "Shopping sessions", "Weight verification", "Automated checkout"],
  },
];

const IMPORT_CHOICES = [
  ["products", "Product catalogue"],
  ["opening_inventory", "Opening inventory"],
  ["sales", "Historical sales"],
  ["customers", "Customer records"],
  ["suppliers", "Supplier records"],
  ["purchases", "Purchase history"],
];

const COMMON_ZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Colombo", "Asia/Kathmandu", "Asia/Dhaka", "Europe/London", "America/New_York", "UTC"];

// Some browsers list India under its old name (Asia/Calcutta), so common zones are always offered first.
function timeZones() {
  let all = [];
  try {
    all = Intl.supportedValuesOf("timeZone");
  } catch {
    all = [];
  }
  return [...COMMON_ZONES, ...all.filter((z) => !COMMON_ZONES.includes(z) && z !== "Asia/Calcutta")];
}

export default function OnboardingPage() {
  const { user, user: me, workspace, createOrganization, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const existing = workspace && workspace.role === "owner" && workspace.onboarding?.status !== "completed" ? workspace : null;

  const [step, setStep] = useState(existing ? Math.max(3, existing.onboarding?.step || 3) : 1);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState({
    name: "",
    businessType: "Supermarket",
    ownerName: me?.name || "",
    email: me?.email || "",
    phone: me?.phone || "",
    address: { line1: "", line2: "", city: "", state: "", postalCode: "", country: "India" },
    gstin: "",
    currency: "INR",
    timezone: "Asia/Kolkata",
    financialYearStartMonth: 4,
    plannedBranchCount: 1,
  });
  const [branchNames, setBranchNames] = useState(["Main Branch"]);
  const [modules, setModules] = useState({ retailIntelligence: true, retailOperations: true, smartShopping: false });
  const [importChoice, setImportChoice] = useState(null);
  const [importTypes, setImportTypes] = useState(["sales", "products"]);
  const zones = useMemo(timeZones, []);

  useEffect(() => {
    const n = Math.min(20, Math.max(1, Number(info.plannedBranchCount) || 1));
    setBranchNames((prev) => Array.from({ length: n }, (_, i) => prev[i] ?? (i === 0 ? "Main Branch" : `Branch ${i + 1}`)));
  }, [info.plannedBranchCount]);

  const set = (k) => (e) => setInfo({ ...info, [k]: e.target.value });
  const setAddr = (k) => (e) => setInfo({ ...info, address: { ...info.address, [k]: e.target.value } });

  const validateStep1 = () => {
    const missing = [];
    if (!info.name.trim()) missing.push("business name");
    if (!info.ownerName.trim()) missing.push("owner name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email.trim())) missing.push("a valid email");
    if (!info.phone.trim()) missing.push("phone number");
    if (!info.address.line1.trim() || !info.address.city.trim()) missing.push("address and city");
    if (branchNames.some((b) => !b.trim())) missing.push("a name for every branch");
    if (new Set(branchNames.map((b) => b.trim().toLowerCase())).size !== branchNames.length) {
      setError("Branch names must be different from each other.");
      return false;
    }
    if (missing.length) {
      setError(`Please enter ${missing.join(", ")}.`);
      return false;
    }
    return true;
  };

  const submitBusiness = async () => {
    if (!Object.values(modules).some(Boolean)) {
      setError("Select at least one module.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createOrganization({
        ...info,
        plannedBranchCount: Number(info.plannedBranchCount) || 1,
        financialYearStartMonth: Number(info.financialYearStartMonth),
        modules,
        branches: branchNames.map((name) => ({ name: name.trim(), city: info.address.city })),
      });
      setStep(3);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveStep = async (payload) => {
    setSaving(true);
    setError("");
    try {
      await apiService.updateOrganization({ onboarding: payload });
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const finish = async () => {
    const ok = await saveStep({ status: "completed", step: 4, dataImportChoice: importChoice || "skip" });
    if (!ok) return;
    await refresh();
    if (importChoice === "import") {
      // Products first, so sales and stock rows match the catalogue.
      const first = IMPORT_CHOICES.map(([k]) => k).find((k) => importTypes.includes(k)) || "products";
      navigate(`/dashboard/data-import/new?type=${first}`);
    } else {
      navigate("/dashboard");
    }
  };

  const activeModules = existing?.modules || modules;

  return (
    <div className="min-h-screen bg-[#F5F6F8] px-4 py-8">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#174D36] text-white">
              <ShoppingBasket className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[#18221D]">Set up your business</div>
              <div className="text-[11px] text-[#667085]">Signed in as {user?.email}</div>
            </div>
          </div>
          <button type="button" onClick={() => { logout(); navigate("/login"); }} className="text-xs text-[#667085] hover:text-[#18221D]">
            Sign out
          </button>
        </div>

        <ol className="mb-5 grid grid-cols-4 gap-2" aria-label="Onboarding progress">
          {STEPS.map((label, i) => {
            const n = i + 1;
            const done = n < step;
            const current = n === step;
            return (
              <li key={label} className="flex items-center gap-2" aria-current={current ? "step" : undefined}>
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                    done ? "bg-[#174D36] text-white" : current ? "border-2 border-[#174D36] text-[#174D36]" : "border border-[#D0D5DD] text-[#667085]"
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5" /> : n}
                </span>
                <span className={`hidden text-xs sm:inline ${current ? "font-semibold text-[#18221D]" : "text-[#667085]"}`}>{label}</span>
              </li>
            );
          })}
        </ol>

        <div className="rounded-md border border-[#E4E7EC] bg-white">
          {error && <Notice tone="error" className="m-4 mb-0">{error}</Notice>}

          {step === 1 && (
            <div className="p-5">
              <h1 className="text-base font-semibold text-[#18221D]">Business information</h1>
              <p className="mt-0.5 text-xs text-[#667085]">This creates a private workspace. Only people you invite can see its data.</p>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Business name" required>
                  <input className={inputClass} value={info.name} onChange={set("name")} placeholder="e.g. Anand Fresh Mart" />
                </Field>
                <Field label="Business type" required>
                  <select className={inputClass} value={info.businessType} onChange={set("businessType")}>
                    {BUSINESS_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                </Field>
                <Field label="Owner name" required>
                  <input className={inputClass} value={info.ownerName} onChange={set("ownerName")} />
                </Field>
                <Field label="Business email" required>
                  <input type="email" className={inputClass} value={info.email} onChange={set("email")} />
                </Field>
                <Field label="Phone number" required>
                  <input type="tel" className={inputClass} value={info.phone} onChange={set("phone")} placeholder="+91 98450 11234" />
                </Field>
                <Field label="GSTIN" hint="Optional">
                  <input className={inputClass} value={info.gstin} onChange={set("gstin")} maxLength={15} />
                </Field>
                <Field label="Address" required className="sm:col-span-2">
                  <input className={inputClass} value={info.address.line1} onChange={setAddr("line1")} placeholder="Building, street" />
                </Field>
                <Field label="City" required>
                  <input className={inputClass} value={info.address.city} onChange={setAddr("city")} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="State">
                    <input className={inputClass} value={info.address.state} onChange={setAddr("state")} />
                  </Field>
                  <Field label="PIN code">
                    <input className={inputClass} value={info.address.postalCode} onChange={setAddr("postalCode")} inputMode="numeric" />
                  </Field>
                </div>
                <Field label="Currency" required>
                  <select className={inputClass} value={info.currency} onChange={set("currency")}>
                    {CURRENCIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Time zone" required hint="Used for daily sales and report dates">
                  <select className={inputClass} value={info.timezone} onChange={set("timezone")}>
                    {zones.map((z) => <option key={z}>{z}</option>)}
                  </select>
                </Field>
                <Field label="Financial year starts in" required>
                  <select className={inputClass} value={info.financialYearStartMonth} onChange={set("financialYearStartMonth")}>
                    {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                  </select>
                </Field>
                <Field label="Number of branches" required>
                  <input type="number" min={1} max={20} className={inputClass} value={info.plannedBranchCount} onChange={set("plannedBranchCount")} />
                </Field>
              </div>
              <div className="mt-4">
                <div className="mb-1 text-xs font-medium text-[#18221D]">Branch names</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {branchNames.map((b, i) => (
                    <input
                      key={i}
                      aria-label={`Branch ${i + 1} name`}
                      className={inputClass}
                      value={b}
                      onChange={(e) => setBranchNames(branchNames.map((x, j) => (j === i ? e.target.value : x)))}
                    />
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-[#667085]">You can add more branches later in Settings.</p>
              </div>
              <div className="mt-5 flex justify-end">
                <button type="button" className={buttonPrimary} onClick={() => { setError(""); if (validateStep1()) setStep(2); }}>
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="p-5">
              <h1 className="text-base font-semibold text-[#18221D]">What do you need RetailMiner for?</h1>
              <p className="mt-0.5 text-xs text-[#667085]">Pick one or more modules. You can turn modules on or off later.</p>
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                {MODULES.map((m) => {
                  const on = modules[m.key];
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => setModules({ ...modules, [m.key]: !on })}
                      className={`rounded-md border p-3 text-left transition-colors ${on ? "border-[#174D36] bg-[#F3F8F4]" : "border-[#E4E7EC] hover:border-[#98A2B3]"}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#18221D]">{m.title}</span>
                        <span className={`flex h-4 w-4 items-center justify-center rounded border ${on ? "border-[#174D36] bg-[#174D36] text-white" : "border-[#D0D5DD]"}`}>
                          {on && <Check className="h-3 w-3" />}
                        </span>
                      </div>
                      {m.note && <div className="mt-1 text-[11px] text-[#B54708]">{m.note}</div>}
                      <ul className="mt-2 space-y-0.5 text-[11px] text-[#667085]">
                        {m.features.map((f) => <li key={f}>{f}</li>)}
                      </ul>
                    </button>
                  );
                })}
              </div>
              <div className="mt-5 flex justify-between">
                <button type="button" className={buttonSecondary} onClick={() => setStep(1)}>Back</button>
                <button type="button" className={buttonPrimary} disabled={saving} onClick={submitBusiness}>
                  {saving ? "Creating workspace..." : "Create workspace"}
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="p-5">
              <h1 className="text-base font-semibold text-[#18221D]">Is this a new business or an existing one?</h1>
              <p className="mt-0.5 text-xs text-[#667085]">
                Import exports from your billing or ERP software (CSV or Excel). Your analytics are built from these records.
                Until you add data, the dashboard stays empty: RetailMiner never shows sample numbers in your workspace.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  ["import", "Migrate an Existing Business", "Bring sales history, products, current stock, purchases and customers from your previous billing or ERP software. Analytics start from your real history."],
                  ["skip", "Start a New Business", "Begin with an empty workspace and record sales as you go. You can migrate records later from Business Migration."],
                ].map(([value, title, text]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={importChoice === value}
                    onClick={() => setImportChoice(value)}
                    className={`rounded-md border p-3 text-left ${importChoice === value ? "border-[#174D36] bg-[#F3F8F4]" : "border-[#E4E7EC] hover:border-[#98A2B3]"}`}
                  >
                    <div className="text-xs font-semibold text-[#18221D]">{title}</div>
                    <div className="mt-1 text-[11px] text-[#667085]">{text}</div>
                  </button>
                ))}
              </div>
              {importChoice === "import" && (
                <div className="mt-4">
                  <div className="mb-1.5 text-xs font-medium text-[#18221D]">Which records do you have?</div>
                  <div className="flex flex-wrap gap-2">
                    {IMPORT_CHOICES.map(([key, label]) => {
                      const on = importTypes.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setImportTypes(on ? importTypes.filter((t) => t !== key) : [...importTypes, key])}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${on ? "border-[#174D36] bg-[#EAF2EC] text-[#174D36]" : "border-[#E4E7EC] text-[#344054]"}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[11px] text-[#667085]">
                    Historical sales are the most important file. Import the product catalogue first if you have one, so names match. Past sales never change your current stock.
                  </p>
                </div>
              )}
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  className={buttonPrimary}
                  disabled={!importChoice || saving}
                  onClick={async () => {
                    if (await saveStep({ step: 4, dataImportChoice: importChoice })) setStep(4);
                  }}
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="p-5">
              <h1 className="text-base font-semibold text-[#18221D]">Your dashboard</h1>
              <p className="mt-0.5 text-xs text-[#667085]">Based on your modules, the dashboard will show:</p>
              <ul className="mt-3 divide-y divide-[#E4E7EC] rounded-md border border-[#E4E7EC] text-xs">
                <li className="px-3 py-2">Sales and revenue from your imported and live transactions</li>
                {activeModules.retailOperations && <li className="px-3 py-2">Inventory health, low-stock products and purchase orders</li>}
                {activeModules.retailIntelligence && <li className="px-3 py-2">Trends, demand forecasts and customer insights (when enough history exists)</li>}
                {activeModules.smartShopping && <li className="px-3 py-2">Smart basket status, live sessions and weight verification</li>}
              </ul>
              <Notice className="mt-3">
                Sections with no data show what to import next instead of placeholder numbers. Forecasts appear once there are at least a few weeks of daily sales.
              </Notice>
              <div className="mt-5 flex justify-between">
                <button type="button" className={buttonSecondary} onClick={() => setStep(3)}>Back</button>
                <button type="button" className={buttonPrimary} disabled={saving} onClick={finish}>
                  {importChoice === "import" ? "Finish and start migration" : "Go to dashboard"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
