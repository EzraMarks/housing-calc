import { useState, useMemo, useEffect, useCallback } from "react";

// ============================================================
// TYPES
// ============================================================

interface Scenario {
  name: string;
  homePrice: number;
  downPayment: number;
  grossMonthlyRental: number;
  url?: string;
  formulas?: Record<string, string>;
}

interface Assumptions {
  interestRate: number;
  tenantRentGrowth: number;
  personalRentGrowth: number;
  costInflation: number;
  homeAppreciation: number;
  loanTermYears: number;
  repairRate: number;
  propertyTaxRate: number;
  insuranceRate: number;
  buyerClosingRate: number;
  sellerClosingRate: number;
  rentalIncomeFactor: number;
  currentMonthlyRent: number;
  investmentReturn: number;
  maxDownPayment: number;
  formulas?: Record<string, string>;
}

interface Snapshot {
  yr: number;
  months: number;
  buyerMonthly: number;
  renterMonthly: number;
  homeVal: number;
  saleProceeds: number;
  remLoan: number;
  equity: number;
  buyerWealth: number;
  renterWealth: number;
  buyAdvantage: number;
}

interface CostBreakdownItem {
  label: string;
  value: number;
  pct: number;
  color: string;
}

interface CalcResult {
  name: string;
  loan: number;
  closing: number;
  upfront: number;
  mortgage: number;
  tax: number;
  insurance: number;
  repairs: number;
  totalCosts: number;
  adjRental: number;
  netMonthly: number;
  varCosts: number;
  snapshotAtYear: (yr: number) => Snapshot;
  costBreakdown: CostBreakdownItem[];
}

// ============================================================
// CORE MATH
// ============================================================

function pmtCalc(annualRate: number, years: number, principal: number): number {
  const r = annualRate / 12;
  const n = years * 12;
  return (principal * r * (1 + r) ** n) / ((1 + r) ** n - 1);
}

function remainingBalance(annualRate: number, monthlyPmt: number, principal: number, months: number): number {
  const r = annualRate / 12;
  return principal * (1 + r) ** months - monthlyPmt * ((1 + r) ** months - 1) / r;
}

function fvConstantAnnuity(annualPmt: number, rate: number, years: number): number {
  if (rate === 0) return annualPmt * years;
  return annualPmt * ((1 + rate) ** years - 1) / rate;
}

function fvGrowingAnnuity(yr1Pmt: number, g: number, r: number, n: number): number {
  if (Math.abs(r - g) < 1e-10) return yr1Pmt * n * (1 + r) ** (n - 1);
  return yr1Pmt * ((1 + r) ** n - (1 + g) ** n) / (r - g);
}

function calcAll(s: Scenario, a: Assumptions): CalcResult {
  const loan = s.homePrice - s.downPayment;
  const closing = s.homePrice * a.buyerClosingRate;
  const upfront = s.downPayment + closing;
  const effectiveMax = Math.max(a.maxDownPayment, s.downPayment);
  const buyerLeftover = effectiveMax - s.downPayment;
  const mortgage = loan > 0 ? pmtCalc(a.interestRate, a.loanTermYears, loan) : 0;
  const tax = s.homePrice * a.propertyTaxRate / 12;
  const insurance = s.homePrice * a.insuranceRate / 12;
  const repairs = s.homePrice * a.repairRate / 12;
  const varCosts = tax + insurance + repairs;
  const totalCosts = mortgage + varCosts;
  const adjRental = s.grossMonthlyRental * a.rentalIncomeFactor;
  const netMonthly = totalCosts - adjRental;

  // Renter invests the max down payment + closing costs (normalized across scenarios)
  const renterLump = effectiveMax + closing;

  const snapshotAtYear = (yr: number): Snapshot => {
    const months = yr * 12;

    const buyerMonthly = mortgage + varCosts * (1 + a.costInflation) ** yr
      - adjRental * (1 + a.tenantRentGrowth) ** yr;

    const renterMonthly = a.currentMonthlyRent * (1 + a.personalRentGrowth) ** yr;

    const homeVal = s.homePrice * (1 + a.homeAppreciation) ** yr;
    const saleProceeds = homeVal * (1 - a.sellerClosingRate);
    const remLoan = yr >= a.loanTermYears ? 0
      : remainingBalance(a.interestRate, mortgage, loan, months);
    const equity = saleProceeds - remLoan;

    const inv = a.investmentReturn;

    // Buyer wealth: home equity + leftover cash invested
    const leftoverFV = buyerLeftover * (1 + inv) ** yr;
    const buyerWealth = equity + leftoverFV;

    // Renter wealth: max down payment + closing invested, plus monthly savings
    const lumpFV = renterLump * (1 + inv) ** yr;
    const mortSavFV = fvConstantAnnuity(mortgage * 12, inv, yr);
    const costSavFV = fvGrowingAnnuity(varCosts * 12, a.costInflation, inv, yr);
    const lostRentalFV = fvGrowingAnnuity(adjRental * 12, a.tenantRentGrowth, inv, yr);
    const rentPaidFV = fvGrowingAnnuity(a.currentMonthlyRent * 12, a.personalRentGrowth, inv, yr);
    const renterWealth = lumpFV + mortSavFV + costSavFV - lostRentalFV - rentPaidFV;

    const buyAdvantage = buyerWealth - renterWealth;

    return {
      yr, months,
      buyerMonthly, renterMonthly,
      homeVal, saleProceeds, remLoan, equity,
      buyerWealth, renterWealth, buyAdvantage,
    };
  };

  return {
    name: s.name, loan, closing, upfront, mortgage, tax, insurance, repairs,
    totalCosts, adjRental, netMonthly, varCosts,
    snapshotAtYear,
    costBreakdown: [
      { label: "Mortgage", value: mortgage, pct: totalCosts > 0 ? mortgage / totalCosts : 0, color: "#e74c3c" },
      { label: "Property Tax", value: tax, pct: totalCosts > 0 ? tax / totalCosts : 0, color: "#3498db" },
      { label: "Repairs", value: repairs, pct: totalCosts > 0 ? repairs / totalCosts : 0, color: "#f39c12" },
      { label: "Insurance", value: insurance, pct: totalCosts > 0 ? insurance / totalCosts : 0, color: "#2ecc71" },
    ],
  };
}

// ============================================================
// FORMATTING
// ============================================================

const $ = (n: number): string => {
  const neg = n < 0;
  return (neg ? "-" : "") + "$" + Math.abs(Math.round(n)).toLocaleString("en-US");
};
const pf = (n: number): string => (n * 100).toFixed(1) + "%";

// ============================================================
// COMPONENTS
// ============================================================

function InfoBubble({ tip }: { tip: string }) {
  const [show, setShow] = useState(false);
  return (
    <span style={{ position: "relative", display: "inline-block", marginLeft: 4 }}
      onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
      <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center",
        width: 14, height: 14, borderRadius: "50%", background: "#2a2a4a", color: "#666",
        fontSize: 9, fontWeight: 700, cursor: "help", userSelect: "none" }}>?</span>
      {show && (
        <div style={{ position: "absolute", bottom: "calc(100% + 6px)", left: "50%", transform: "translateX(-50%)",
          background: "#2a2a4a", color: "#ccc", fontSize: 11, lineHeight: 1.4, padding: "8px 10px",
          borderRadius: 6, width: 220, zIndex: 10, border: "1px solid #3a3a5a",
          pointerEvents: "none", whiteSpace: "normal" }}>
          {tip}
          <div style={{ position: "absolute", top: "100%", left: "50%", transform: "translateX(-50%)",
            width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent",
            borderTop: "5px solid #3a3a5a" }} />
        </div>
      )}
    </span>
  );
}

function LabelWithTip({ label, tip }: { label: string; tip?: string }) {
  return (
    <span style={{ color: "#888", display: "inline-flex", alignItems: "center" }}>
      {label}
      {tip && <InfoBubble tip={tip} />}
    </span>
  );
}

function CostBar({ breakdown, rental }: { breakdown: CostBreakdownItem[]; rental: number }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", borderRadius: 6, overflow: "hidden", height: 28, marginBottom: 8 }}>
        {breakdown.map((item, i) => (
          <div key={i} title={`${item.label}: ${$(item.value)}/mo (${(item.pct * 100).toFixed(0)}%)`}
            style={{ flex: item.pct, background: item.color, display: "flex", alignItems: "center",
              justifyContent: "center", fontSize: 10, fontWeight: 600, color: "#fff",
              minWidth: item.pct > 0.08 ? 50 : 0, overflow: "hidden", cursor: "default" }}>
            {item.pct > 0.08 && item.label}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "3px 14px", fontSize: 12 }}>
        {breakdown.map((item, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: item.color }} />
            <span style={{ color: "#999" }}>{item.label}</span>
            <span style={{ color: "#ddd", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: 12 }}>{$(item.value)}</span>
          </div>
        ))}
        {rental > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: "#9b59b6" }} />
            <span style={{ color: "#999" }}>Rental Income</span>
            <span style={{ color: "#2ecc71", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: 12 }}>-{$(rental)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, accent }: { label: string; value: number; sub?: string; accent?: "good" | "bad" }) {
  const color = accent === "good" ? "#2ecc71" : accent === "bad" ? "#e74c3c" : "#fff";
  return (
    <div style={{ background: "#1e1e36", borderRadius: 8, padding: "12px 16px", flex: 1, minWidth: 120 }}>
      <div style={{ fontSize: 10, color: "#777", textTransform: "uppercase", fontWeight: 600, marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color, fontFamily: "'IBM Plex Mono', monospace" }}>{$(value)}</div>
      {sub && <div style={{ fontSize: 10, color: "#555", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function ComparisonCard({ result, isSelected, onClick, onRemove, canRemove }: {
  result: CalcResult; isSelected: boolean; onClick: () => void; onRemove: () => void; canRemove: boolean;
}) {
  const snap10 = result.snapshotAtYear(10);
  return (
    <div onClick={onClick} style={{
      background: isSelected ? "#2a2a4a" : "#16162a", borderRadius: 8, padding: "10px 14px",
      cursor: "pointer", border: isSelected ? "2px solid #82b1ff" : "2px solid transparent",
      transition: "all 0.15s", position: "relative", flex: "1 1 180px", maxWidth: 280, minWidth: 150,
    }}>
      {canRemove && (
        <button onClick={(e) => { e.stopPropagation(); onRemove(); }}
          style={{ position: "absolute", top: 4, right: 6, background: "none", border: "none",
            color: "#555", cursor: "pointer", fontSize: 14, lineHeight: 1, padding: "2px 4px" }}
          title="Remove scenario">x</button>
      )}
      <div style={{ fontSize: 12, fontWeight: 600, color: isSelected ? "#fff" : "#aaa", marginBottom: 4 }}>
        {result.name}
      </div>
      <div style={{ display: "flex", gap: 10, fontSize: 11 }}>
        <span><span style={{ color: "#666" }}>Net </span><span style={{ color: "#ccc", fontFamily: "'IBM Plex Mono', monospace" }}>{$(result.netMonthly)}/mo</span></span>
        <span>
          <span style={{ color: "#666" }}>10yr </span>
          <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600,
            color: snap10.buyAdvantage > 0 ? "#2ecc71" : "#e74c3c" }}>{$(snap10.buyAdvantage)}</span>
        </span>
      </div>
    </div>
  );
}

function EditableValue({ value, onChange, format = "dollar", formula, onFormulaChange }: {
  value: number; onChange: (v: number) => void; format?: "dollar" | "percent" | "number";
  formula?: string; onFormulaChange?: (f: string | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState("");
  const display = format === "percent" ? pf(value) : format === "number" ? String(value) : $(value);

  const commit = () => {
    setEditing(false);
    let expr = raw.replace(/[$,%]/g, "").replace(/,/g, "").replace(/x/gi, "*").trim();
    if (!expr) return;
    let v: number;
    try {
      if (/[^0-9+\-*/().  ]/.test(expr)) return;
      v = new Function("return (" + expr + ")")() as number;
    } catch { return; }
    if (!isFinite(v)) return;
    if (format === "percent") v /= 100;
    onChange(v);
    // Persist formula if it contains an operator, otherwise clear it
    if (onFormulaChange) {
      const isFormula = /[+\-*/]/.test(expr) && !/^-?\d+\.?\d*$/.test(expr);
      onFormulaChange(isFormula ? raw.trim() : undefined);
    }
  };

  const startEdit = () => {
    setEditing(true);
    setRaw(formula ?? (format === "percent" ? (value * 100).toFixed(1) : String(Math.round(value))));
  };

  if (editing) return (
    <input autoFocus value={raw}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: formula ? 140 : 110, textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13,
        background: "#2a2a3e", color: "#82b1ff", border: "1px solid #555",
        borderRadius: 4, padding: "2px 6px", outline: "none" }} />
  );

  if (formula) return (
    <span onClick={startEdit} style={{ cursor: "text", borderBottom: "1px dashed #555", display: "inline-flex", alignItems: "baseline", gap: 6 }}>
      <span style={{ color: "#82b1ff", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, fontWeight: 400 }}>{formula}</span>
      <span style={{ color: "#666", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11 }}>{display}</span>
    </span>
  );

  return (
    <span onClick={startEdit}
      style={{ cursor: "text", color: "#82b1ff", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13,
        fontWeight: 600, borderBottom: "1px dashed #555" }}>
      {display}
    </span>
  );
}

function EditableName({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState(value);

  const commit = () => {
    setEditing(false);
    if (raw.trim()) onChange(raw.trim());
  };

  if (editing) return (
    <input autoFocus value={raw}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: "100%", fontWeight: 700, fontSize: 13, background: "#2a2a3e", color: "#fff",
        border: "1px solid #555", borderRadius: 4, padding: "2px 6px", outline: "none", marginBottom: 10 }} />
  );

  return (
    <div onClick={() => { setEditing(true); setRaw(value); }}
      style={{ fontSize: 13, fontWeight: 700, color: "#fff", cursor: "text",
        borderBottom: "1px dashed #555", marginBottom: 10, paddingBottom: 2, display: "inline-block" }}>
      {value}
    </div>
  );
}

function EditableUrl({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState(value ?? "");

  const commit = () => {
    setEditing(false);
    onChange(raw.trim());
  };

  if (editing) return (
    <input autoFocus value={raw} placeholder="https://zillow.com/..."
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: "100%", fontSize: 11, background: "#2a2a3e", color: "#82b1ff",
        border: "1px solid #555", borderRadius: 4, padding: "2px 6px", outline: "none", marginBottom: 10 }} />
  );

  if (!value) return (
    <div onClick={() => { setEditing(true); setRaw(""); }}
      style={{ fontSize: 11, color: "#555", cursor: "pointer", marginBottom: 10 }}>
      + Add listing link
    </div>
  );

  const hostname = (() => { try { return new URL(value).hostname.replace("www.", ""); } catch { return "link"; } })();

  return (
    <div style={{ fontSize: 11, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
      <a href={value} target="_blank" rel="noopener noreferrer"
        style={{ color: "#82b1ff", textDecoration: "none" }}>
        {hostname}
      </a>
      <span onClick={() => { setEditing(true); setRaw(value); }}
        style={{ color: "#555", cursor: "pointer", fontSize: 10 }}>edit</span>
    </div>
  );
}

function AssumptionRow({ label, value, onChange, format, tip, formula, onFormulaChange }: {
  label: string; value: number; onChange: (v: number) => void; format?: "dollar" | "percent" | "number";
  tip?: string; formula?: string; onFormulaChange?: (f: string | undefined) => void;
}) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "3px 0", fontSize: 12 }}>
      <LabelWithTip label={label} tip={tip} />
      <EditableValue value={value} onChange={onChange} format={format} formula={formula} onFormulaChange={onFormulaChange} />
    </div>
  );
}

// ============================================================
// PERSISTENCE
// ============================================================

interface SaveData {
  assumptions: Assumptions;
  scenarios: Scenario[];
}

const STORAGE_KEY = "housing-calc";

function loadFromStorage(): SaveData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SaveData;
  } catch {
    return null;
  }
}

function saveToStorage(data: SaveData) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function exportJson(data: SaveData) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "housing-calc.json";
  link.click();
  URL.revokeObjectURL(url);
}

// ============================================================
// MAIN APP
// ============================================================

const defaultA: Assumptions = {
  interestRate: 0.062, tenantRentGrowth: 0.03, personalRentGrowth: 0.04,
  costInflation: 0.03, homeAppreciation: 0.03, loanTermYears: 30,
  repairRate: 0.009, propertyTaxRate: 0.01, insuranceRate: 0.002,
  buyerClosingRate: 0.03, sellerClosingRate: 0.05, rentalIncomeFactor: 0.80,
  currentMonthlyRent: 4800, investmentReturn: 0.08,
  maxDownPayment: 300000,
};

declare const __SEED_DATA__: SaveData | null;

const blankScenario: Scenario = { name: "New Scenario", homePrice: 1000000, downPayment: 200000, grossMonthlyRental: 0 };

function getInitialState(): { assumptions: Assumptions; scenarios: Scenario[] } {
  if (__SEED_DATA__) return { assumptions: __SEED_DATA__.assumptions ?? defaultA, scenarios: __SEED_DATA__.scenarios };
  const saved = loadFromStorage();
  if (saved) return { assumptions: saved.assumptions, scenarios: saved.scenarios };
  return { assumptions: defaultA, scenarios: [blankScenario] };
}

const initialState = getInitialState();

export default function App() {
  const [a, setA] = useState(initialState.assumptions);
  const [scenarios, setScenarios] = useState(initialState.scenarios);
  const [selected, setSelected] = useState(0);
  const [showAssumptions, setShowAssumptions] = useState(false);

  useEffect(() => {
    saveToStorage({ assumptions: a, scenarios });
  }, [a, scenarios]);

  const results = useMemo(() => scenarios.map((s) => calcAll(s, a)), [scenarios, a]);
  const r = results[selected];
  const s = scenarios[selected];

  const upd = (k: keyof Assumptions) => (v: number) => setA((p) => ({ ...p, [k]: v }));
  const updS = (k: keyof Scenario) => (v: number) => {
    setScenarios((prev) => prev.map((p, i) => i === selected ? { ...p, [k]: v } : p));
  };
  const formulaFor = (k: string) => s.formulas?.[k];
  const setFormula = (k: string) => (f: string | undefined) => {
    setScenarios((prev) => prev.map((p, i) => {
      if (i !== selected) return p;
      const formulas = { ...p.formulas };
      if (f) formulas[k] = f; else delete formulas[k];
      return { ...p, formulas };
    }));
  };
  const aFormulaFor = (k: string) => a.formulas?.[k];
  const setAFormula = (k: string) => (f: string | undefined) => {
    setA((prev) => {
      const formulas = { ...prev.formulas };
      if (f) formulas[k] = f; else delete formulas[k];
      return { ...prev, formulas };
    });
  };

  const addScenario = () => {
    setScenarios((prev) => [...prev, { ...blankScenario }]);
    setSelected(scenarios.length);
  };

  const removeScenario = (i: number) => {
    if (scenarios.length <= 1) return;
    if (!confirm(`Remove "${scenarios[i].name}"?`)) return;
    setScenarios((prev) => prev.filter((_, j) => j !== i));
    setSelected((prev) => prev >= i ? Math.max(0, prev - 1) : prev);
  };

  const handleImport = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      file.text().then((text) => {
        const data = JSON.parse(text) as SaveData;
        if (data.assumptions) setA(data.assumptions);
        if (data.scenarios) {
          setScenarios(data.scenarios);
          setSelected(0);
        }
      });
    };
    input.click();
  }, []);

  const years = [1, 5, 10, 15, 20, 25, 30];

  return (
    <div style={{ minHeight: "100vh", background: "#0f0f1a", color: "#e0e0e0",
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", padding: "20px 24px" }}>
      <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600;700&display=swap" rel="stylesheet" />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: "#fff" }}>Should We Buy?</h1>
          <p style={{ fontSize: 11, color: "#555", margin: "4px 0 0" }}>Click blue values to edit · All values in future dollars</p>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={handleImport}
            style={{ background: "#1e1e36", color: "#82b1ff", border: "1px solid #333",
              borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer" }}>
            Import
          </button>
          <button onClick={() => exportJson({ assumptions: a, scenarios })}
            style={{ background: "#1e1e36", color: "#82b1ff", border: "1px solid #333",
              borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer" }}>
            Export
          </button>
          <button onClick={() => setShowAssumptions(!showAssumptions)}
            style={{ background: "#1e1e36", color: "#82b1ff", border: "1px solid #333",
              borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer" }}>
            {showAssumptions ? "Hide" : "Show"} Assumptions
          </button>
        </div>
      </div>

      {showAssumptions && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0 20px",
          background: "#16162a", borderRadius: 8, padding: "12px 16px", marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>Loan</div>
            <AssumptionRow label="Interest Rate" value={a.interestRate} onChange={upd("interestRate")} format="percent"
              formula={aFormulaFor("interestRate")} onFormulaChange={setAFormula("interestRate")} />
            <AssumptionRow label="Loan Term" value={a.loanTermYears} onChange={upd("loanTermYears")} format="number"
              tip="Length of the mortgage in years. Affects monthly payment size and how fast you build equity."
              formula={aFormulaFor("loanTermYears")} onFormulaChange={setAFormula("loanTermYears")} />
            <AssumptionRow label="Closing (Buy)" value={a.buyerClosingRate} onChange={upd("buyerClosingRate")} format="percent"
              tip="One-time costs when purchasing (title, escrow, origination fees, etc.) as a % of home price. Added to your upfront cash outlay."
              formula={aFormulaFor("buyerClosingRate")} onFormulaChange={setAFormula("buyerClosingRate")} />
            <AssumptionRow label="Closing (Sell)" value={a.sellerClosingRate} onChange={upd("sellerClosingRate")} format="percent"
              tip="Costs when you eventually sell (agent commissions, transfer taxes, etc.) as a % of sale price. Deducted from your home equity."
              formula={aFormulaFor("sellerClosingRate")} onFormulaChange={setAFormula("sellerClosingRate")} />
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>Growth Rates</div>
            <AssumptionRow label="Rental Income Growth" value={a.tenantRentGrowth} onChange={upd("tenantRentGrowth")} format="percent"
              tip="Annual increase in rent you collect from tenants living in your property. Only matters if you have rental income."
              formula={aFormulaFor("tenantRentGrowth")} onFormulaChange={setAFormula("tenantRentGrowth")} />
            <AssumptionRow label="Your Rent Growth" value={a.personalRentGrowth} onChange={upd("personalRentGrowth")} format="percent"
              tip="Annual increase in rent you'd pay if you don't buy. Used to calculate the renter cost over time."
              formula={aFormulaFor("personalRentGrowth")} onFormulaChange={setAFormula("personalRentGrowth")} />
            <AssumptionRow label="Cost Inflation" value={a.costInflation} onChange={upd("costInflation")} format="percent"
              tip="Annual increase in property tax, insurance, and repair costs. Mortgage payment stays fixed."
              formula={aFormulaFor("costInflation")} onFormulaChange={setAFormula("costInflation")} />
            <AssumptionRow label="Home Appreciation" value={a.homeAppreciation} onChange={upd("homeAppreciation")} format="percent"
              tip="Annual increase in the home's market value. Drives your equity growth over time."
              formula={aFormulaFor("homeAppreciation")} onFormulaChange={setAFormula("homeAppreciation")} />
            <AssumptionRow label="Alt. Investment Return" value={a.investmentReturn} onChange={upd("investmentReturn")} format="percent"
              tip="Annual return you'd earn investing the down payment and monthly savings elsewhere (stocks, bonds, etc.) instead of buying a house. This is the counterfactual that 'Renter Wealth' is based on."
              formula={aFormulaFor("investmentReturn")} onFormulaChange={setAFormula("investmentReturn")} />
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>Other</div>
            <AssumptionRow label="Property Tax" value={a.propertyTaxRate} onChange={upd("propertyTaxRate")} format="percent"
              tip="Annual property tax as a % of home price."
              formula={aFormulaFor("propertyTaxRate")} onFormulaChange={setAFormula("propertyTaxRate")} />
            <AssumptionRow label="Insurance" value={a.insuranceRate} onChange={upd("insuranceRate")} format="percent"
              tip="Annual homeowners insurance as a % of home price."
              formula={aFormulaFor("insuranceRate")} onFormulaChange={setAFormula("insuranceRate")} />
            <AssumptionRow label="Repairs" value={a.repairRate} onChange={upd("repairRate")} format="percent"
              tip="Annual maintenance and repair budget as a % of home price. Common rule of thumb is 1%."
              formula={aFormulaFor("repairRate")} onFormulaChange={setAFormula("repairRate")} />
            <AssumptionRow label="Net Rental Factor" value={a.rentalIncomeFactor} onChange={upd("rentalIncomeFactor")} format="percent"
              tip="% of gross rental income you actually keep after vacancy, management fees, and tenant turnover costs. At 80%, a $5,000 gross rent counts as $4,000."
              formula={aFormulaFor("rentalIncomeFactor")} onFormulaChange={setAFormula("rentalIncomeFactor")} />
            <AssumptionRow label="Your Current Rent" value={a.currentMonthlyRent} onChange={upd("currentMonthlyRent")}
              tip="Total monthly rent you currently pay (or would pay if not buying). Used to calculate the renter side of the comparison."
              formula={aFormulaFor("currentMonthlyRent")} onFormulaChange={setAFormula("currentMonthlyRent")} />
            <AssumptionRow label="Max Down Payment" value={a.maxDownPayment} onChange={upd("maxDownPayment")}
              tip="The most cash you could put down across any scenario. Normalizes the comparison: if a scenario uses less than this, the remainder is invested. The renter path invests this full amount."
              formula={aFormulaFor("maxDownPayment")} onFormulaChange={setAFormula("maxDownPayment")} />
          </div>
        </div>
      )}

      {/* SCENARIO CARDS */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
        {results.map((res, i) => (
          <ComparisonCard key={i} result={res} isSelected={i === selected}
            onClick={() => setSelected(i)} onRemove={() => removeScenario(i)} canRemove={scenarios.length > 1} />
        ))}
        <div onClick={addScenario} style={{
          background: "#16162a", borderRadius: 8, padding: "10px 14px", cursor: "pointer",
          border: "2px dashed #333", display: "flex", alignItems: "center", justifyContent: "center",
          color: "#555", fontSize: 20, transition: "all 0.15s", minWidth: 60,
        }}>+</div>
      </div>

      {/* MAIN DETAIL */}
      <div style={{ display: "grid", gridTemplateColumns: "340px 1fr", gap: 14 }}>
        {/* LEFT: Property & Costs */}
        <div style={{ background: "#16162a", borderRadius: 8, padding: "16px 18px" }}>
          <EditableName value={s.name} onChange={(v) => {
            setScenarios((prev) => prev.map((p, i) => i === selected ? { ...p, name: v } : p));
          }} />
          <EditableUrl value={s.url} onChange={(v) => {
            setScenarios((prev) => prev.map((p, i) => i === selected ? { ...p, url: v } : p));
          }} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "5px 10px", fontSize: 13, marginBottom: 14 }}>
            <LabelWithTip label="Home Price" />
            <span style={{ textAlign: "right" }}><EditableValue value={s.homePrice} onChange={updS("homePrice")} formula={formulaFor("homePrice")} onFormulaChange={setFormula("homePrice")} /></span>
            <LabelWithTip label="Down Payment" />
            <span style={{ textAlign: "right" }}><EditableValue value={s.downPayment} onChange={updS("downPayment")} formula={formulaFor("downPayment")} onFormulaChange={setFormula("downPayment")} /></span>
            <LabelWithTip label="Closing Costs" tip="Upfront buyer closing costs, calculated from the Closing (Buy) rate in Assumptions." />
            <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13, color: "#ccc" }}>{$(r.closing)}</span>
            <LabelWithTip label="Loan" />
            <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13, color: "#ccc" }}>{$(r.loan)}</span>
            <LabelWithTip label="Gross Rental Income" tip="Monthly rent you'd collect from tenants before vacancy and management costs. Adjusted by the Net Rental Factor in Assumptions." />
            <span style={{ textAlign: "right" }}><EditableValue value={s.grossMonthlyRental} onChange={updS("grossMonthlyRental")} formula={formulaFor("grossMonthlyRental")} onFormulaChange={setFormula("grossMonthlyRental")} /></span>
          </div>

          <div style={{ fontSize: 10, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 8 }}>
            Monthly Costs
          </div>
          <CostBar breakdown={r.costBreakdown} rental={r.adjRental} />

          <div style={{ borderTop: "1px solid #2a2a3e", paddingTop: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
              <span style={{ color: "#aaa" }}>Net Monthly</span>
              <span style={{ color: "#fff", fontFamily: "'IBM Plex Mono', monospace" }}>{$(r.netMonthly)}</span>
            </div>
            {(() => {
              const snap0 = r.snapshotAtYear(0);
              const diff = snap0.buyerMonthly - snap0.renterMonthly;
              return (
                <>
                  <div style={{ fontSize: 11, color: "#666" }}>
                    vs. {$(snap0.renterMonthly)}/mo renting · {$(Math.abs(diff))}/mo {diff > 0 ? "more" : "less"} to buy
                  </div>
                </>
              );
            })()}
          </div>
        </div>

        {/* RIGHT: Timeline */}
        <div style={{ background: "#16162a", borderRadius: 8, padding: "16px 18px" }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 10 }}>
            Buy vs Rent Over Time
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            {[5, 10, 30].map((yr) => {
              const snap = r.snapshotAtYear(yr);
              return (
                <StatCard key={yr} label={`Year ${yr}`} value={snap.buyAdvantage}
                  accent={snap.buyAdvantage > 0 ? "good" : "bad"}
                  sub={`If buying: ${$(snap.buyerWealth)} · If renting: ${$(snap.renterWealth)}`} />
              );
            })}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "50px 1fr 1fr 1fr 1fr 1fr", gap: 6,
            padding: "6px 0", borderBottom: "2px solid #2a2a3e", fontSize: 10, color: "#666", fontWeight: 600 }}>
            <span></span>
            <LabelWithTip label="Buy Cost/mo" tip="Monthly cost of owning: mortgage (fixed) + tax/insurance/repairs (inflating) minus rental income." />
            <LabelWithTip label="Rent Cost/mo" tip="What you'd pay in rent at this point, growing at Your Rent Growth rate each year." />
            <LabelWithTip label="Net Worth if Buying" tip="Home equity (appreciated value minus remaining loan and seller closing costs) plus any leftover cash from not using your full Max Down Payment, invested at the Alt. Investment Return rate." />
            <LabelWithTip label="Net Worth if Renting" tip="What you'd have if you never bought: the Max Down Payment + closing costs invested, plus monthly savings from not paying mortgage/tax/insurance/repairs, minus rent paid — all compounding at the Alt. Investment Return rate." />
            <LabelWithTip label="Buying Advantage" tip="Net Worth if Buying minus Net Worth if Renting. Green = buying puts you ahead. Red = renting and investing the difference puts you ahead." />
          </div>
          {years.map((yr) => {
            const snap = r.snapshotAtYear(yr);
            return (
              <div key={yr} style={{ display: "grid", gridTemplateColumns: "50px 1fr 1fr 1fr 1fr 1fr", gap: 6,
                padding: "8px 0", borderBottom: "1px solid #1a1a2e", alignItems: "center", fontSize: 12 }}>
                <span style={{ fontWeight: 700, color: "#777", fontSize: 11 }}>Yr {yr}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.buyerMonthly)}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.renterMonthly)}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.buyerWealth)}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.renterWealth)}</span>
                <span style={{
                  fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, fontSize: 11,
                  padding: "2px 6px", borderRadius: 4,
                  color: "#fff", background: snap.buyAdvantage > 0 ? "#27ae60" : "#c0392b",
                  display: "inline-block", width: "fit-content",
                }}>{$(snap.buyAdvantage)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <p style={{ fontSize: 10, color: "#444", textAlign: "center", marginTop: 12 }}>
        Buying Advantage = your net worth if you buy and later sell, minus what you'd have if you rented and invested the savings instead · Green = buying wins · Red = renting wins
      </p>
    </div>
  );
}
