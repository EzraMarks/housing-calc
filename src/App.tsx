import { useState, useMemo, useEffect, useCallback } from "react";
import type { Scenario, Assumptions, Person, ExitConfig, FilingStatus, CalcResult, SaveData } from "./types";
import { calcAll, calcExit } from "./calc/index";
import { TracedValue } from "./components/TracedValue";
import { InfoBubble, LabelWithTip } from "./components/InfoBubble";
import { CostBar } from "./components/CostBar";
import { ComparisonCard } from "./components/ComparisonCard";
import { EditableValue } from "./components/EditableValue";
import { EditableName, EditableUrl } from "./components/EditableName";
import { AssumptionRow } from "./components/AssumptionRow";
import { FilingStatusToggle } from "./components/FilingStatusToggle";
import { $, pf } from "./format";
import { loadFromStorage, saveToStorage, exportJson } from "./storage";

// ============================================================
// MAIN APP
// ============================================================

const defaultPerson: Person = {
  name: "Owner 1", filingStatus: "single", marginalTaxRate: 0.24, capitalGainsTaxRate: 0.15, ownershipShare: 1,
};

const defaultA: Assumptions = {
  interestRate: 0.062, tenantRentGrowth: 0.03, personalRentGrowth: 0.04,
  costInflation: 0.03, homeAppreciation: 0.03, loanTermYears: 30,
  repairRate: 0.009, propertyTaxRate: 0.01, insuranceRate: 0.002,
  buyerClosingRate: 0.03, sellerClosingRate: 0.05, rentalIncomeFactor: 0.80,
  currentMonthlyRent: 4800, investmentReturn: 0.08,
  maxDownPayment: 300000, pmiRate: 0.007,
  persons: [defaultPerson],
};

declare const __SEED_DATA__: SaveData | null;

const blankScenario: Scenario = { name: "New Scenario", homePrice: 1000000, downPayment: 200000, grossMonthlyRental: 0 };

// Merge defaults into saved data so old localStorage missing new fields doesn't break
function migrateAssumptions(a: Partial<Assumptions>): Assumptions {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = a as any;
  const base = { ...defaultA, ...a };
  // Migrate old single-person tax fields to persons array
  if (!a.persons && raw.filingStatus) {
    base.persons = [{
      name: "Owner 1",
      filingStatus: raw.filingStatus as FilingStatus,
      marginalTaxRate: raw.marginalTaxRate ?? defaultPerson.marginalTaxRate,
      capitalGainsTaxRate: raw.capitalGainsTaxRate ?? defaultPerson.capitalGainsTaxRate,
      ownershipShare: 1,
    }];
  }
  return base;
}

function getInitialState(): { assumptions: Assumptions; scenarios: Scenario[] } {
  if (__SEED_DATA__) return { assumptions: migrateAssumptions(__SEED_DATA__.assumptions ?? {}), scenarios: __SEED_DATA__.scenarios };
  const saved = loadFromStorage();
  if (saved) return { assumptions: migrateAssumptions(saved.assumptions), scenarios: saved.scenarios };
  return { assumptions: defaultA, scenarios: [blankScenario] };
}

const initialState = getInitialState();

export default function App() {
  const [a, setA] = useState(initialState.assumptions);
  const [scenarios, setScenarios] = useState(initialState.scenarios);
  const [selected, setSelected] = useState(0);
  const [showAssumptions, setShowAssumptions] = useState(false);
  const [viewYear, setViewYear] = useState(1);
  const [viewMode, setViewMode] = useState<"compare" | "exit">("compare");
  const [exitConfig, setExitConfig] = useState<ExitConfig>({
    scenarioIndex: 0, exitYear: 5, departingPersonIndex: 0,
    mechanism: "buyout", funding: "cash",
    replacementRent: 0, refiRate: 0.065, refiTermYears: 30,
  });

  useEffect(() => {
    saveToStorage({ assumptions: a, scenarios, exitConfig });
  }, [a, scenarios, exitConfig]);

  const results = useMemo(() => scenarios.map((s) => calcAll(s, a)), [scenarios, a]);
  const r = results[selected];
  const s = scenarios[selected];

  const exitResult = useMemo(() => {
    if (viewMode !== "exit" || a.persons.length < 2) return null;
    const ec = {
      ...exitConfig,
      scenarioIndex: Math.min(exitConfig.scenarioIndex, scenarios.length - 1),
      departingPersonIndex: Math.min(exitConfig.departingPersonIndex, a.persons.length - 1),
    };
    return calcExit(scenarios[ec.scenarioIndex], a, ec);
  }, [viewMode, scenarios, a, exitConfig]);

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
        if (data.assumptions) setA(migrateAssumptions(data.assumptions));
        if (data.scenarios) {
          setScenarios(data.scenarios);
          setSelected(0);
        }
        if (data.exitConfig) setExitConfig(data.exitConfig);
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
          <button onClick={() => exportJson({ assumptions: a, scenarios, exitConfig })}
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

      {a.persons.length >= 2 && (
        <div style={{ display: "flex", gap: 2, marginBottom: 14 }}>
          {(["compare", "exit"] as const).map((mode) => (
            <button key={mode} onClick={() => setViewMode(mode)}
              style={{
                background: viewMode === mode ? "#82b1ff" : "#1e1e36",
                color: viewMode === mode ? "#0f0f1a" : "#666",
                border: "none", borderRadius: 6, padding: "6px 16px",
                fontSize: 12, fontWeight: 600, cursor: "pointer",
              }}>
              {mode === "compare" ? "Compare Scenarios" : "What If: Exit"}
            </button>
          ))}
        </div>
      )}

      {showAssumptions && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: "0 20px",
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
            <AssumptionRow label="PMI Rate" value={a.pmiRate} onChange={upd("pmiRate")} format="percent"
              tip="Annual PMI (private mortgage insurance) as a % of the original loan. Required when down payment is less than 20%. Drops off when loan balance reaches 80% of home price."
              formula={aFormulaFor("pmiRate")} onFormulaChange={setAFormula("pmiRate")} />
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
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>
              Co-Owners
              <InfoBubble tip="Each co-owner has their own tax bracket, filing status, and ownership share. Tax deductions and capital gains exclusions are computed per person." />
            </div>
            {a.persons.map((person, pi) => (
              <div key={pi} style={{ background: "#1a1a30", borderRadius: 6, padding: "6px 8px", marginBottom: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                  <input value={person.name}
                    onChange={(e) => {
                      const v = e.target.value;
                      setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, name: v } : pr) }));
                    }}
                    style={{ background: "transparent", border: "none", color: "#ccc", fontSize: 12, fontWeight: 600,
                      padding: 0, outline: "none", width: 100 }} />
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <FilingStatusToggle value={person.filingStatus} onChange={(v) =>
                      setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, filingStatus: v } : pr) }))} />
                    {a.persons.length > 1 && (
                      <button onClick={() => setA((p) => ({ ...p, persons: p.persons.filter((_, i) => i !== pi) }))}
                        style={{ background: "none", border: "none", color: "#555", cursor: "pointer", fontSize: 12, padding: "0 2px" }}>x</button>
                    )}
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "1px 8px", fontSize: 11 }}>
                  <span style={{ color: "#666" }}>Tax Rate</span>
                  <EditableValue value={person.marginalTaxRate}
                    onChange={(v) => setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, marginalTaxRate: v } : pr) }))}
                    format="percent" />
                  <span style={{ color: "#666" }}>Cap Gains</span>
                  <EditableValue value={person.capitalGainsTaxRate}
                    onChange={(v) => setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, capitalGainsTaxRate: v } : pr) }))}
                    format="percent" />
                  <span style={{ color: "#666" }}>Share</span>
                  <EditableValue value={person.ownershipShare}
                    onChange={(v) => setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, ownershipShare: v } : pr) }))}
                    format="percent" />
                </div>
              </div>
            ))}
            {(() => {
              const totalShare = a.persons.reduce((s, p) => s + p.ownershipShare, 0);
              return totalShare > 0 && Math.abs(totalShare - 1) > 0.001 ? (
                <div style={{ fontSize: 10, color: "#e74c3c", marginBottom: 4 }}>
                  Shares total {pf(totalShare)} (should be 100%)
                </div>
              ) : null;
            })()}
            <button onClick={() => {
              const n = a.persons.length + 1;
              const share = +(1 / n).toFixed(4);
              setA((p) => ({
                ...p,
                persons: [
                  ...p.persons.map((pr) => ({ ...pr, ownershipShare: share })),
                  { ...defaultPerson, name: `Owner ${n}`, ownershipShare: +(1 - share * (n - 1)).toFixed(4) },
                ],
              }));
            }}
              style={{ background: "none", border: "1px dashed #333", color: "#555", borderRadius: 4,
                padding: "3px 8px", fontSize: 11, cursor: "pointer", width: "100%" }}>
              + Add Co-Owner
            </button>
          </div>
        </div>
      )}

      {viewMode === "compare" && (<>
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

          {/* Year slider — everything below updates with it */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "#fff", whiteSpace: "nowrap" }}>Year {viewYear}</span>
            <input type="range" min={1} max={30} value={viewYear} onChange={(e) => setViewYear(Number(e.target.value))}
              style={{ flex: 1, accentColor: "#82b1ff" }} />
          </div>

          {(() => {
            const snap = r.snapshotAtYear(viewYear);
            const diff = snap.buyerMonthly - snap.renterMonthly;
            return (<>
              <CostBar breakdown={snap.costBreakdown} rental={snap.adjRental} total={snap.buyerMonthly} />

              <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", fontSize: 12, marginBottom: 8 }}>
                <span style={{ color: "#888" }}>Rent Cost/mo</span>
                <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.renterMonthly)}</span>
                <span style={{ color: "#888" }}>Difference</span>
                <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: diff > 0 ? "#e74c3c" : "#2ecc71" }}>
                  {$(Math.abs(diff))}/mo {diff > 0 ? "more" : "less"}
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", fontSize: 12,
                borderTop: "1px solid #2a2a3e", paddingTop: 8, marginBottom: 8 }}>
                {snap.pmiMonthly === 0 && r.pmi > 0 && <>
                  <span style={{ color: "#888" }}>PMI</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#555" }}>dropped off</span>
                </>}
                {snap.annualInterestPaid > 0 && <>
                  <span style={{ color: "#888" }}>Interest Paid</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#999" }}>{$(snap.annualInterestPaid)}/yr</span>
                </>}
                {snap.annualTaxSavings > 0 && <>
                  <span style={{ color: "#888" }}>Tax Savings</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#2ecc71" }}>{$(snap.annualTaxSavings)}/yr</span>
                </>}
                {snap.capitalGainsTaxOnSale > 0 && <>
                  <span style={{ color: "#888" }}>Cap Gains Tax (Sale)</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#e74c3c" }}>{$(snap.capitalGainsTaxOnSale)}</span>
                </>}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", fontSize: 12,
                borderTop: "1px solid #2a2a3e", paddingTop: 8 }}>
                <LabelWithTip label="Net Worth if Buying" tip="Click [+] to see the formula breakdown." />
                <span style={{ textAlign: "right" }}><TracedValue traced={snap.buyerWealthTraced} /></span>
                <LabelWithTip label="Net Worth if Renting" tip="Click [+] to see the formula breakdown." />
                <span style={{ textAlign: "right" }}><TracedValue traced={snap.renterWealthTraced} /></span>
                <span style={{ color: "#aaa", fontWeight: 700, paddingTop: 4, borderTop: "1px solid #2a2a3e" }}>Buying Advantage</span>
                <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, paddingTop: 4,
                  borderTop: "1px solid #2a2a3e", color: snap.buyAdvantage > 0 ? "#2ecc71" : "#e74c3c" }}>{$(snap.buyAdvantage)}</span>
              </div>

              {snap.persons.length > 1 && (
                <div style={{ borderTop: "1px solid #2a2a3e", paddingTop: 8, marginTop: 8 }}>
                  <div style={{ fontSize: 9, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 6 }}>Per Owner</div>
                  <div style={{ display: "grid", gridTemplateColumns: `70px repeat(4, 1fr)`, gap: 4, fontSize: 10, color: "#555", fontWeight: 600, marginBottom: 4 }}>
                    <span></span><span>Monthly</span><span>Tax Sav/yr</span><span>Net Worth</span><span>Advantage</span>
                  </div>
                  {snap.persons.map((ps, pi) => (
                    <div key={pi} style={{ display: "grid", gridTemplateColumns: `70px repeat(4, 1fr)`, gap: 4,
                      fontSize: 11, padding: "3px 0", borderBottom: "1px solid #1a1a2e" }}>
                      <span style={{ color: "#888", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ps.name}</span>
                      <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(ps.monthlyContribution)}</span>
                      <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: ps.annualTaxSavings > 0 ? "#2ecc71" : "#ccc" }}>{$(ps.annualTaxSavings)}</span>
                      <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(ps.buyerWealth)}</span>
                      <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600,
                        color: ps.buyAdvantage > 0 ? "#2ecc71" : "#e74c3c" }}>{$(ps.buyAdvantage)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>);
          })()}
        </div>

        {/* RIGHT: Timeline */}
        <div style={{ background: "#16162a", borderRadius: 8, padding: "16px 18px" }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 10 }}>
            Buy vs Rent Over Time
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "50px 1fr 1fr 1fr 1fr 1fr", gap: 6,
            padding: "6px 0", borderBottom: "2px solid #2a2a3e", fontSize: 10, color: "#666", fontWeight: 600 }}>
            <span></span>
            <LabelWithTip label="Buy Cost/mo" tip="Monthly cost of owning: mortgage (fixed) + PMI (if applicable) + tax/insurance/repairs (inflating) minus rental income." />
            <LabelWithTip label="Rent Cost/mo" tip="What you'd pay in rent at this point, growing at Your Rent Growth rate each year." />
            <LabelWithTip label="Net Worth if Buying" tip="After tax. Home equity + leftover cash invested + reinvested mortgage interest deduction savings, minus capital gains tax on home sale (each owner gets a $250k/$500k exclusion)." />
            <LabelWithTip label="Net Worth if Renting" tip="After tax. Max Down Payment + closing costs invested, plus monthly savings invested, minus rent paid, minus capital gains tax on investment profits." />
            <LabelWithTip label="Buying Advantage" tip="Net Worth if Buying minus Net Worth if Renting, both after tax. Green = buying puts you ahead. Red = renting and investing the difference puts you ahead." />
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
        All values after tax · Buyer side includes mortgage interest deduction and capital gains tax on sale · Renter side includes capital gains tax on investments · Green = buying wins · Red = renting wins
      </p>
      </>)}

      {viewMode === "exit" && (<>
      {a.persons.length < 2 ? (
        <div style={{ background: "#16162a", borderRadius: 8, padding: 24, textAlign: "center", color: "#666" }}>
          Exit scenarios require at least 2 co-owners. Add co-owners in Assumptions.
        </div>
      ) : (() => {
        const ec = {
          ...exitConfig,
          scenarioIndex: Math.min(exitConfig.scenarioIndex, scenarios.length - 1),
          departingPersonIndex: Math.min(exitConfig.departingPersonIndex, a.persons.length - 1),
        };
        const er = exitResult;
        const updEC = (patch: Partial<ExitConfig>) => setExitConfig((p) => ({ ...p, ...patch }));
        const exitYears: number[] = [];
        for (const yr of [1, 3, 5, ...(ec.exitYear > 5 ? [ec.exitYear] : []), ec.exitYear + 1, ec.exitYear + 5, ec.exitYear + 10, 15, 20, 25, 30]) {
          if (yr >= 1 && yr <= 30 && !exitYears.includes(yr)) exitYears.push(yr);
        }
        exitYears.sort((a, b) => a - b);
        const baseResult = results[ec.scenarioIndex];
        return (
        <div style={{ display: "grid", gridTemplateColumns: "340px 1fr", gap: 14 }}>
          {/* LEFT: Exit Config */}
          <div style={{ background: "#16162a", borderRadius: 8, padding: "16px 18px" }}>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 8 }}>Exit Configuration</div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "5px 10px", fontSize: 12, marginBottom: 14 }}>
              <span style={{ color: "#888" }}>Scenario</span>
              <select value={ec.scenarioIndex} onChange={(e) => updEC({ scenarioIndex: Number(e.target.value) })}
                style={{ background: "#2a2a3e", color: "#82b1ff", border: "1px solid #333", borderRadius: 4, padding: "2px 6px", fontSize: 12 }}>
                {scenarios.map((sc, i) => <option key={i} value={i}>{sc.name}</option>)}
              </select>

              <span style={{ color: "#888" }}>Who leaves?</span>
              <select value={ec.departingPersonIndex} onChange={(e) => updEC({ departingPersonIndex: Number(e.target.value) })}
                style={{ background: "#2a2a3e", color: "#82b1ff", border: "1px solid #333", borderRadius: 4, padding: "2px 6px", fontSize: 12 }}>
                {a.persons.map((p, i) => <option key={i} value={i}>{p.name}</option>)}
              </select>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: "#fff", whiteSpace: "nowrap" }}>Year {ec.exitYear}</span>
              <input type="range" min={1} max={29} value={ec.exitYear} onChange={(e) => updEC({ exitYear: Number(e.target.value) })}
                style={{ flex: 1, accentColor: "#82b1ff" }} />
            </div>

            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 10, color: "#666", marginBottom: 4 }}>Exit mechanism</div>
              <span style={{ display: "inline-flex", gap: 2 }}>
                {(["buyout", "replacement-tenant"] as const).map((opt) => (
                  <button key={opt} onClick={() => updEC({ mechanism: opt })}
                    style={{ background: ec.mechanism === opt ? "#82b1ff" : "#2a2a3e", color: ec.mechanism === opt ? "#0f0f1a" : "#666",
                      border: "none", borderRadius: 4, padding: "2px 8px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
                    {opt === "buyout" ? "Buyout" : "Replacement Tenant"}
                  </button>
                ))}
              </span>
            </div>

            {ec.mechanism === "replacement-tenant" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "3px 10px", fontSize: 12, marginBottom: 10 }}>
                <LabelWithTip label="Replacement Rent" tip="Monthly rent from a new tenant occupying the departing person's space." />
                <EditableValue value={ec.replacementRent} onChange={(v) => updEC({ replacementRent: v })} />
              </div>
            )}

            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 10, color: "#666", marginBottom: 4 }}>Buyout funding</div>
              <span style={{ display: "inline-flex", gap: 2 }}>
                {(["cash", "refinance"] as const).map((opt) => (
                  <button key={opt} onClick={() => updEC({ funding: opt })}
                    style={{ background: ec.funding === opt ? "#82b1ff" : "#2a2a3e", color: ec.funding === opt ? "#0f0f1a" : "#666",
                      border: "none", borderRadius: 4, padding: "2px 8px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
                    {opt === "cash" ? "Cash" : "Refinance"}
                  </button>
                ))}
              </span>
            </div>

            {ec.funding === "refinance" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "3px 10px", fontSize: 12, marginBottom: 10 }}>
                <LabelWithTip label="Refi Rate" tip="Interest rate on the new refinanced mortgage." />
                <EditableValue value={ec.refiRate} onChange={(v) => updEC({ refiRate: v })} format="percent" />
                <LabelWithTip label="Refi Term" tip="New loan term in years." />
                <EditableValue value={ec.refiTermYears} onChange={(v) => updEC({ refiTermYears: v })} format="number" />
              </div>
            )}

            {/* Exit summary */}
            {er && (<>
              <div style={{ borderTop: "1px solid #2a2a3e", paddingTop: 10, marginTop: 10 }}>
                <div style={{ fontSize: 9, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 6 }}>Exit Summary</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", fontSize: 12 }}>
                  <span style={{ color: "#888" }}>Home Value (Yr {ec.exitYear})</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>
                    {$(er.snapshotAtYear(ec.exitYear)!.homeVal)}
                  </span>
                  <span style={{ color: "#888" }}>Buyout Price</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(er.buyoutPrice)}</span>
                  <span style={{ color: "#888" }}>Cap Gains Tax</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: er.capitalGainsTaxOnExit > 0 ? "#e74c3c" : "#ccc" }}>
                    {$(er.capitalGainsTaxOnExit)}
                  </span>
                  <span style={{ color: "#aaa", fontWeight: 600 }}>Net Cash Out</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, color: "#2ecc71" }}>{$(er.netBuyoutCash)}</span>
                </div>
              </div>

              {ec.funding === "refinance" && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", fontSize: 12, marginTop: 8 }}>
                  <span style={{ color: "#888" }}>New Loan</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(er.newLoan)}</span>
                  <span style={{ color: "#888" }}>New Mortgage/mo</span>
                  <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(er.newMortgage)}</span>
                </div>
              )}

              <div style={{ marginTop: 8, fontSize: 11 }}>
                <div style={{ color: "#666", marginBottom: 4 }}>New ownership:</div>
                {er.remainingOwners.map((p, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", color: "#999", fontSize: 11 }}>
                    <span>{p.name}</span>
                    <span style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{pf(p.ownershipShare)}</span>
                  </div>
                ))}
              </div>

              {ec.funding === "cash" && (() => {
                const exitSnap = er.snapshotAtYear(ec.exitYear)!;
                const anyNeg = exitSnap.remainingPersons.some((p) => p.wealth < 0);
                return anyNeg ? (
                  <div style={{ marginTop: 8, padding: "6px 8px", background: "#3a1a1a", borderRadius: 4, fontSize: 11, color: "#e74c3c" }}>
                    Warning: cash buyout exceeds some owners' savings at year {ec.exitYear}
                  </div>
                ) : null;
              })()}
            </>)}
          </div>

          {/* RIGHT: Exit Timeline */}
          <div style={{ background: "#16162a", borderRadius: 8, padding: "16px 18px" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 10 }}>
              Exit Timeline: {a.persons[ec.departingPersonIndex]?.name} leaves at Year {ec.exitYear}
            </div>

            {er && (() => {
              const dIdx = ec.departingPersonIndex;
              // Map remaining person indices back to original person indices
              const remainingOrigIdx: number[] = [];
              for (let i = 0; i < a.persons.length; i++) {
                if (i !== dIdx) remainingOrigIdx.push(i);
              }
              const gridCols = `50px ${a.persons.map(() => "1fr").join(" ")}`;
              return (<>
              <div style={{ fontSize: 10, color: "#666", marginBottom: 6 }}>
                Each column shows buying advantage vs. renting for that person. Before exit: everyone is in the deal. After exit: {a.persons[dIdx]?.name} leaves with buyout cash.
              </div>
              <div style={{ display: "grid", gridTemplateColumns: gridCols, gap: 6,
                padding: "6px 0", borderBottom: "2px solid #2a2a3e", fontSize: 10, color: "#666", fontWeight: 600 }}>
                <span></span>
                {a.persons.map((p, i) => (
                  <span key={i} style={{ color: i === dIdx ? "#82b1ff" : "#666" }}>
                    {p.name}{i === dIdx ? " *" : ""}
                  </span>
                ))}
              </div>
              {exitYears.map((yr) => {
                const isPreExit = yr < ec.exitYear;
                const isExit = yr === ec.exitYear;
                const exitSnap = er.snapshotAtYear(yr);
                const baseSnap = baseResult.snapshotAtYear(yr);

                // Per-person buying advantage
                const advantages: number[] = a.persons.map((_, i) => {
                  if (i === dIdx) {
                    // Departing person
                    return isPreExit
                      ? baseSnap.persons[i].buyAdvantage
                      : exitSnap!.vsNeverBought;
                  } else {
                    // Remaining owner
                    const renterWealth = baseSnap.persons[i].renterWealth;
                    if (isPreExit) {
                      return baseSnap.persons[i].buyAdvantage;
                    } else {
                      const ri = remainingOrigIdx.indexOf(i);
                      return exitSnap!.remainingPersons[ri].wealth - renterWealth;
                    }
                  }
                });

                return (
                  <div key={yr} style={{ display: "grid", gridTemplateColumns: gridCols, gap: 6,
                    padding: "8px 0", borderBottom: "1px solid #1a1a2e", alignItems: "center", fontSize: 12,
                    ...(isExit ? { borderTop: "2px solid #82b1ff", borderBottom: "2px solid #82b1ff", background: "#1a1a30" } : {}) }}>
                    <span style={{ fontWeight: 700, color: isExit ? "#82b1ff" : "#777", fontSize: 11 }}>
                      {isExit ? `Yr ${yr} ←` : `Yr ${yr}`}
                    </span>
                    {advantages.map((adv, i) => (
                      <span key={i} style={{
                        fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: 11,
                        padding: "2px 6px", borderRadius: 4,
                        color: "#fff", background: adv > 0 ? "#27ae60" : "#c0392b",
                        display: "inline-block", width: "fit-content",
                      }}>{$(adv)}</span>
                    ))}
                  </div>
                );
              })}
              </>);
            })()}
          </div>
        </div>
        );
      })()}
      </>)}

    </div>
  );
}
