import { useState, useMemo, useEffect, useCallback } from "react";
import type { Scenario, Assumptions, Person, ExitConfig, FilingStatus, CalcResult, SaveData } from "./types";
import { calcAll, calcExit, calcWithRanges } from "./calc/index";
import type { RangedResult } from "./calc/index";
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
  costInflation: 0.03, homeAppreciation: 0.03, loanTermYears: 30, horizonYears: 30,
  repairRate: 0.009, propertyTaxRate: 0.01, insuranceRate: 0.002,
  buyerClosingRate: 0.03, sellerClosingRate: 0.05, rentalIncomeFactor: 0.80,
  currentMonthlyRent: 4800, investmentReturn: 0.08,
  maxDownPayment: 300000, pmiRate: 0.007, landFraction: 0.5,
  residentialExemption: 0, incomeGrowth: 0.03,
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

  const rangedResults = useMemo(() => scenarios.map((s) => calcWithRanges(s, a)), [scenarios, a]);
  const results = useMemo(() => rangedResults.map((rr) => rr.base), [rangedResults]);
  const rr = rangedResults[selected];
  const r = rr.base;
  const s = scenarios[selected];

  const exitResult = useMemo(() => {
    if (viewMode !== "exit" || a.persons.length < 2) return null;
    const ec = {
      ...exitConfig,
      scenarioIndex: Math.min(exitConfig.scenarioIndex, scenarios.length - 1),
      departingPersonIndex: Math.min(exitConfig.departingPersonIndex, a.persons.length - 1),
      exitYear: Math.min(exitConfig.exitYear, a.horizonYears - 1),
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
  const rangeFor = (k: string) => a.ranges?.[k];
  const setRange = (k: string) => (r: number | undefined) => {
    setA((prev) => {
      const ranges = { ...prev.ranges };
      if (r) ranges[k] = r; else delete ranges[k];
      return { ...prev, ranges };
    });
  };
  const hasRanges = !!(a.ranges && Object.values(a.ranges).some((v) => v && v > 0));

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

  const horizon = a.horizonYears;
  // Milestone years to show in the timeline, generated up to the (configurable) horizon.
  const years = (() => {
    const ys = [1];
    for (let y = 5; y <= horizon; y += 5) ys.push(y);
    if (ys[ys.length - 1] !== horizon) ys.push(horizon);
    return ys;
  })();
  const vy = Math.min(viewYear, horizon); // clamp the slider/view year to the horizon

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
              formula={aFormulaFor("interestRate")} onFormulaChange={setAFormula("interestRate")} min={0} />
            <AssumptionRow label="Loan Term" value={a.loanTermYears} onChange={upd("loanTermYears")} format="number"
              tip="Length of the mortgage in years. Affects monthly payment size and how fast you build equity."
              formula={aFormulaFor("loanTermYears")} onFormulaChange={setAFormula("loanTermYears")} min={1} />
            <AssumptionRow label="Analysis Horizon" value={a.horizonYears} onChange={upd("horizonYears")} format="number"
              tip="How many years the analysis runs. Extend past the loan term (e.g. to 40) to see the picture after the mortgage is paid off, when the owner's monthly cost drops sharply."
              formula={aFormulaFor("horizonYears")} onFormulaChange={setAFormula("horizonYears")} min={1} />
            <AssumptionRow label="Closing (Buy)" value={a.buyerClosingRate} onChange={upd("buyerClosingRate")} format="percent"
              tip="One-time costs when purchasing (title, escrow, origination fees, etc.) as a % of home price. Added to your upfront cash outlay."
              formula={aFormulaFor("buyerClosingRate")} onFormulaChange={setAFormula("buyerClosingRate")} min={0} />
            <AssumptionRow label="Closing (Sell)" value={a.sellerClosingRate} onChange={upd("sellerClosingRate")} format="percent"
              tip="Costs when you eventually sell (agent commissions, transfer taxes, etc.) as a % of sale price. Deducted from your home equity."
              formula={aFormulaFor("sellerClosingRate")} onFormulaChange={setAFormula("sellerClosingRate")} min={0} />
            <AssumptionRow label="PMI Rate" value={a.pmiRate} onChange={upd("pmiRate")} format="percent"
              tip="Annual PMI (private mortgage insurance) as a % of the original loan. Required when down payment is less than 20%. Drops off when loan balance reaches 80% of home price."
              formula={aFormulaFor("pmiRate")} onFormulaChange={setAFormula("pmiRate")} min={0} />
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>Growth Rates</div>
            <AssumptionRow label="Rental Income Growth" value={a.tenantRentGrowth} onChange={upd("tenantRentGrowth")} format="percent"
              tip="Annual increase in rent you collect from tenants living in your property. Only matters if you have rental income."
              formula={aFormulaFor("tenantRentGrowth")} onFormulaChange={setAFormula("tenantRentGrowth")}
              range={rangeFor("tenantRentGrowth")} onRangeChange={setRange("tenantRentGrowth")} />
            <AssumptionRow label="Your Rent Growth" value={a.personalRentGrowth} onChange={upd("personalRentGrowth")} format="percent"
              tip="Annual increase in rent you'd pay if you don't buy. Used to calculate the renter cost over time."
              formula={aFormulaFor("personalRentGrowth")} onFormulaChange={setAFormula("personalRentGrowth")}
              range={rangeFor("personalRentGrowth")} onRangeChange={setRange("personalRentGrowth")} />
            <AssumptionRow label="Cost Inflation" value={a.costInflation} onChange={upd("costInflation")} format="percent"
              tip="Annual increase in property tax, insurance, and repair costs. Mortgage payment stays fixed."
              formula={aFormulaFor("costInflation")} onFormulaChange={setAFormula("costInflation")}
              range={rangeFor("costInflation")} onRangeChange={setRange("costInflation")} />
            <AssumptionRow label="Home Appreciation" value={a.homeAppreciation} onChange={upd("homeAppreciation")} format="percent"
              tip="Annual increase in the home's market value. Drives your equity growth over time."
              formula={aFormulaFor("homeAppreciation")} onFormulaChange={setAFormula("homeAppreciation")}
              range={rangeFor("homeAppreciation")} onRangeChange={setRange("homeAppreciation")} />
            <AssumptionRow label="Alt. Investment Return" value={a.investmentReturn} onChange={upd("investmentReturn")} format="percent"
              tip="Annual return you'd earn investing the down payment and monthly savings elsewhere (stocks, bonds, etc.) instead of buying a house. This is the counterfactual that 'Renter Wealth' is based on."
              formula={aFormulaFor("investmentReturn")} onFormulaChange={setAFormula("investmentReturn")}
              range={rangeFor("investmentReturn")} onRangeChange={setRange("investmentReturn")} />
            <AssumptionRow label="Income Growth" value={a.incomeGrowth} onChange={upd("incomeGrowth")} format="percent"
              tip="Annual growth of take-home pay. Used only to put housing cost and the buy-vs-rent advantage in perspective of income — it does not change the core calc. Often ~inflation."
              formula={aFormulaFor("incomeGrowth")} onFormulaChange={setAFormula("incomeGrowth")} />
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>Other</div>
            <AssumptionRow label="Property Tax" value={a.propertyTaxRate} onChange={upd("propertyTaxRate")} format="percent"
              tip="Annual property tax as a % of home price."
              formula={aFormulaFor("propertyTaxRate")} onFormulaChange={setAFormula("propertyTaxRate")} min={0} />
            <AssumptionRow label="Insurance" value={a.insuranceRate} onChange={upd("insuranceRate")} format="percent"
              tip="Annual homeowners insurance as a % of home price."
              formula={aFormulaFor("insuranceRate")} onFormulaChange={setAFormula("insuranceRate")} min={0} />
            <AssumptionRow label="Repairs" value={a.repairRate} onChange={upd("repairRate")} format="percent"
              tip="Annual maintenance and repair budget as a % of home price. Common rule of thumb is 1%."
              formula={aFormulaFor("repairRate")} onFormulaChange={setAFormula("repairRate")} min={0} />
            <AssumptionRow label="Net Rental Factor" value={a.rentalIncomeFactor} onChange={upd("rentalIncomeFactor")} format="percent"
              tip="% of gross rental income you actually keep after vacancy, management fees, and tenant turnover costs. At 80%, a $5,000 gross rent counts as $4,000."
              formula={aFormulaFor("rentalIncomeFactor")} onFormulaChange={setAFormula("rentalIncomeFactor")} min={0} max={1} />
            <AssumptionRow label="Your Current Rent" value={a.currentMonthlyRent} onChange={upd("currentMonthlyRent")}
              tip="Total monthly rent you currently pay (or would pay if not buying). Used to calculate the renter side of the comparison."
              formula={aFormulaFor("currentMonthlyRent")} onFormulaChange={setAFormula("currentMonthlyRent")} min={0} />
            <AssumptionRow label="Max Down Payment" value={a.maxDownPayment} onChange={upd("maxDownPayment")}
              tip="The most cash you could put down across any scenario. Normalizes the comparison: if a scenario uses less than this, the remainder is invested. The renter path invests this full amount."
              formula={aFormulaFor("maxDownPayment")} onFormulaChange={setAFormula("maxDownPayment")} min={0} />
            <AssumptionRow label="Land Value (default)" value={a.landFraction} onChange={upd("landFraction")} format="percent"
              tip="Default share of a property's price that is land. Land doesn't depreciate, so only the building portion shelters rental income. High-cost areas are often 50%+ land. Override per property below."
              formula={aFormulaFor("landFraction")} onFormulaChange={setAFormula("landFraction")} min={0} max={1} />
            <AssumptionRow label="Residential Exemption" value={a.residentialExemption} onChange={upd("residentialExemption")}
              tip="Owner-occupant assessed-value reduction (MA residential exemption), subtracted from a home's value before property tax. Applies only to properties you live in. FY2026: Somerville ≈ $417,000, Cambridge ≈ $510,208. Set 0 if not applicable. Override per property below."
              formula={aFormulaFor("residentialExemption")} onFormulaChange={setAFormula("residentialExemption")} min={0} />
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#555", marginBottom: 4, textTransform: "uppercase" }}>
              Co-Owners
              <InfoBubble tip="Each co-owner is a separate tax return. 'Married' means that person files jointly with a spouse OUTSIDE this group (giving them the higher standard deduction and $500k gains exclusion) — not married to another co-owner. Deductions, ownership share, and capital-gains exclusions are computed per person." />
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
                    format="percent" min={0} max={1} />
                  <span style={{ color: "#666" }}>Cap Gains</span>
                  <EditableValue value={person.capitalGainsTaxRate}
                    onChange={(v) => setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, capitalGainsTaxRate: v } : pr) }))}
                    format="percent" min={0} max={1} />
                  <span style={{ color: "#666" }}>Share</span>
                  <EditableValue value={person.ownershipShare}
                    onChange={(v) => setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, ownershipShare: v } : pr) }))}
                    format="percent" min={0} max={1} />
                  <span style={{ color: "#666" }}>Take-Home/mo</span>
                  <EditableValue value={person.takeHomeMonthly ?? 0}
                    onChange={(v) => setA((p) => ({ ...p, persons: p.persons.map((pr, i) => i === pi ? { ...pr, takeHomeMonthly: v } : pr) }))}
                    min={0} />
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
        {rangedResults.map((rres, i) => (
          <ComparisonCard key={i} result={rres.base} lowResult={rres.low} highResult={rres.high}
            isSelected={i === selected}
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
            <span style={{ textAlign: "right" }}><EditableValue value={s.homePrice} onChange={updS("homePrice")} formula={formulaFor("homePrice")} onFormulaChange={setFormula("homePrice")} min={0} /></span>
            <LabelWithTip label="Down Payment" />
            <span style={{ textAlign: "right" }}><EditableValue value={s.downPayment} onChange={updS("downPayment")} formula={formulaFor("downPayment")} onFormulaChange={setFormula("downPayment")} min={0} /></span>
            <LabelWithTip label="Closing Costs" tip="Upfront buyer closing costs, calculated from the Closing (Buy) rate in Assumptions." />
            <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13, color: "#ccc" }}>{$(r.closing)}</span>
            <LabelWithTip label="Loan" />
            <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13, color: "#ccc" }}>{$(r.loan)}</span>
            <LabelWithTip label="Gross Rental Income" tip="Monthly rent you'd collect from tenants before vacancy and management costs. Adjusted by the Net Rental Factor in Assumptions." />
            <span style={{ textAlign: "right" }}><EditableValue value={s.grossMonthlyRental} onChange={updS("grossMonthlyRental")} formula={formulaFor("grossMonthlyRental")} onFormulaChange={setFormula("grossMonthlyRental")} min={0} /></span>
            <LabelWithTip label="Owner-Occupied" tip="Share of this property you live in. This only changes TAXES — not the rent you collect or the rent you avoid: the capital-gains exclusion applies to your portion of the gain, while the rented portion is taxed but can be depreciated. Because depreciation is so valuable, renting out more (a lower %) often shows a higher buying advantage. 100% = pure primary residence; 0% = pure investment." />
            <span style={{ textAlign: "right" }}><EditableValue value={s.ownerOccupiedFraction ?? 1} onChange={updS("ownerOccupiedFraction")} format="percent" min={0} max={1} /></span>
            <LabelWithTip label="Land Value" tip="Share of the price that is non-depreciable land. Defaults to the global value in Assumptions. Only the building portion of the rented share depreciates." />
            <span style={{ textAlign: "right" }}><EditableValue value={s.landFraction ?? a.landFraction} onChange={updS("landFraction")} format="percent" min={0} max={1} /></span>
            <LabelWithTip label="Property Tax" tip="This property's tax rate (defaults to the global rate). Set per city — e.g. Somerville ≈ 1.10%, Cambridge ≈ 0.67%." />
            <span style={{ textAlign: "right" }}><EditableValue value={s.propertyTaxRate ?? a.propertyTaxRate} onChange={updS("propertyTaxRate")} format="percent" min={0} /></span>
            <LabelWithTip label="Residential Exemption" tip="Owner-occupant assessed-value reduction for this property (defaults to global). Somerville ≈ $417k, Cambridge ≈ $510k; only applies if you live here (Owner-Occupied > 0)." />
            <span style={{ textAlign: "right" }}><EditableValue value={s.residentialExemption ?? a.residentialExemption} onChange={updS("residentialExemption")} min={0} /></span>
          </div>

          {/* Year slider — everything below updates with it */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "#fff", whiteSpace: "nowrap" }}>Year {vy}</span>
            <input type="range" min={1} max={horizon} value={vy} onChange={(e) => setViewYear(Number(e.target.value))}
              style={{ flex: 1, accentColor: "#82b1ff" }} />
          </div>

          {(() => {
            const snap = r.snapshotAtYear(vy);
            const lowSnap = rr.low?.snapshotAtYear(vy);
            const highSnap = rr.high?.snapshotAtYear(vy);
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
                <span style={{ textAlign: "right", paddingTop: 4, borderTop: "1px solid #2a2a3e" }}>
                  <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700,
                    color: snap.buyAdvantage > 0 ? "#2ecc71" : "#e74c3c" }}>{$(snap.buyAdvantage)}</span>
                  {lowSnap && highSnap && (() => {
                    const lo = lowSnap.buyAdvantage, hi = highSnap.buyAdvantage;
                    const c = lo > 0 && hi > 0 ? "#2ecc71" : lo < 0 && hi < 0 ? "#e74c3c" : "#d4a017";
                    return <div style={{ fontSize: 9, fontFamily: "'IBM Plex Mono', monospace", color: c }}>{$(lo)} to {$(hi)}</div>;
                  })()}
                </span>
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

              {(() => {
                const incomes = a.persons.map((p) => (p.takeHomeMonthly ?? 0) * (1 + a.incomeGrowth) ** (vy - 1));
                const totalIncome = incomes.reduce((sum, x) => sum + x, 0);
                if (totalIncome <= 0) return null;
                const fmtPct = (cost: number) => {
                  const v = (cost / totalIncome) * 100;
                  return (v < 0 ? "−" : "") + Math.abs(v).toFixed(0) + "%";
                };
                const advYears = snap.buyAdvantage / (totalIncome * 12);
                const stretchColor = (cost: number) => (cost / totalIncome > 0.36 ? "#e74c3c" : "#ccc");
                return (
                  <div style={{ borderTop: "1px solid #2a2a3e", paddingTop: 8, marginTop: 8 }}>
                    <div style={{ fontSize: 9, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 6 }}>
                      vs. Take-Home Income (Year {vy})
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "3px 10px", fontSize: 12 }}>
                      <span style={{ color: "#888" }}>Buy cost / income</span>
                      <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: stretchColor(snap.buyerMonthly) }}>{fmtPct(snap.buyerMonthly)}</span>
                      <span style={{ color: "#888" }}>Rent cost / income</span>
                      <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", color: stretchColor(snap.renterMonthly) }}>{fmtPct(snap.renterMonthly)}</span>
                      <span style={{ color: "#aaa", fontWeight: 600 }}>Buying advantage</span>
                      <span style={{ textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, color: advYears >= 0 ? "#2ecc71" : "#e74c3c" }}>
                        {(advYears < 0 ? "−" : "") + Math.abs(advYears).toFixed(1)} yrs of income
                      </span>
                    </div>
                    {a.persons.length > 1 && (
                      <div style={{ marginTop: 6, fontSize: 10, color: "#777" }}>
                        {a.persons.map((p, pi) => {
                          const inc = incomes[pi];
                          const ps = snap.persons[pi];
                          return (
                            <div key={pi} style={{ display: "flex", justifyContent: "space-between", padding: "1px 0" }}>
                              <span>{p.name}</span>
                              <span style={{ fontFamily: "'IBM Plex Mono', monospace" }}>
                                {inc > 0
                                  ? `housing ${((ps.monthlyContribution / inc) * 100).toFixed(0)}% · adv ${(ps.buyAdvantage / (inc * 12)).toFixed(1)} yrs`
                                  : "set income"}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div style={{ fontSize: 9, color: "#555", marginTop: 4 }}>
                      Housing as a share of take-home (~28&ndash;36% is the usual comfort zone). Advantage = net-worth gain &divide; annual take-home.
                    </div>
                  </div>
                );
              })()}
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
            const lowSnap = rr.low?.snapshotAtYear(yr);
            const highSnap = rr.high?.snapshotAtYear(yr);
            const lowAdv = lowSnap?.buyAdvantage;
            const highAdv = highSnap?.buyAdvantage;
            const rangeColor = lowAdv != null && highAdv != null
              ? (lowAdv > 0 && highAdv > 0 ? "#27ae60" : lowAdv < 0 && highAdv < 0 ? "#c0392b" : "#d4a017")
              : undefined;
            return (
              <div key={yr} style={{ display: "grid", gridTemplateColumns: "50px 1fr 1fr 1fr 1fr 1fr", gap: 6,
                padding: "8px 0", borderBottom: "1px solid #1a1a2e", alignItems: "center", fontSize: 12 }}>
                <span style={{ fontWeight: 700, color: "#777", fontSize: 11 }}>Yr {yr}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.buyerMonthly)}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.renterMonthly)}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.buyerWealth)}</span>
                <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#ccc" }}>{$(snap.renterWealth)}</span>
                <span>
                  <span style={{
                    fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, fontSize: 11,
                    padding: "2px 6px", borderRadius: 4,
                    color: "#fff", background: snap.buyAdvantage > 0 ? "#27ae60" : "#c0392b",
                    display: "inline-block", width: "fit-content",
                  }}>{$(snap.buyAdvantage)}</span>
                  {lowAdv != null && highAdv != null && (
                    <div style={{ fontSize: 9, fontFamily: "'IBM Plex Mono', monospace", color: rangeColor, marginTop: 2, whiteSpace: "nowrap" }}>
                      {$(lowAdv)} to {$(highAdv)}
                    </div>
                  )}
                </span>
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
          exitYear: Math.min(exitConfig.exitYear, horizon - 1),
        };
        const er = exitResult;
        const updEC = (patch: Partial<ExitConfig>) => setExitConfig((p) => ({ ...p, ...patch }));
        const exitYears: number[] = [];
        const exitCandidates = [1, 3, 5, ec.exitYear, ec.exitYear + 1, ec.exitYear + 5, ec.exitYear + 10, horizon];
        for (let y = 10; y <= horizon; y += 5) exitCandidates.push(y);
        for (const yr of exitCandidates) {
          if (yr >= 1 && yr <= horizon && !exitYears.includes(yr)) exitYears.push(yr);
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
              <input type="range" min={1} max={horizon - 1} value={ec.exitYear} onChange={(e) => updEC({ exitYear: Number(e.target.value) })}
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
                <EditableValue value={ec.replacementRent} onChange={(v) => updEC({ replacementRent: v })} min={0} />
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
                <EditableValue value={ec.refiRate} onChange={(v) => updEC({ refiRate: v })} format="percent" min={0} />
                <LabelWithTip label="Refi Term" tip="New loan term in years." />
                <EditableValue value={ec.refiTermYears} onChange={(v) => updEC({ refiTermYears: v })} format="number" min={1} />
              </div>
            )}

            {/* Exit warnings (infeasible exit, cash buyout exceeds savings, etc.) */}
            {er && er.warnings.length > 0 && (
              <div style={{ marginTop: 10, padding: "6px 8px", background: "#3a1a1a", borderRadius: 4, fontSize: 11, color: "#e74c3c" }}>
                {er.warnings.map((w, i) => <div key={i} style={{ marginBottom: i < er.warnings.length - 1 ? 4 : 0 }}>{w}</div>)}
              </div>
            )}

            {/* Exit summary */}
            {er && er.feasible && (<>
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

            </>)}
          </div>

          {/* RIGHT: Exit Timeline */}
          <div style={{ background: "#16162a", borderRadius: 8, padding: "16px 18px" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: "#555", textTransform: "uppercase", marginBottom: 10 }}>
              Exit Timeline: {a.persons[ec.departingPersonIndex]?.name} leaves at Year {ec.exitYear}
            </div>

            {er && er.feasible && (() => {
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
