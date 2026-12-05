import type { Traced } from "./calc/traced";

export type FilingStatus = "single" | "married";

export interface Person {
  name: string;
  filingStatus: FilingStatus;
  marginalTaxRate: number;
  capitalGainsTaxRate: number;
  ownershipShare: number; // 0–1, all persons must sum to 1
}

export interface Scenario {
  name: string;
  homePrice: number;
  downPayment: number;
  grossMonthlyRental: number;
  /** Fraction (0–1) of the property you occupy. Drives the Section 121 sale exclusion
   *  (applies to your share of the gain) and depreciation (applies to the rented share).
   *  Defaults to 1.0 (pure primary residence). */
  ownerOccupiedFraction?: number;
  /** Fraction (0–1) of the price that is non-depreciable land. Overrides the global
   *  default in Assumptions. */
  landFraction?: number;
  /** Per-scenario property tax rate (overrides the global default) — e.g. different
   *  cities. */
  propertyTaxRate?: number;
  /** Per-scenario owner-occupant assessed-value reduction (MA residential exemption),
   *  overriding the global default. */
  residentialExemption?: number;
  /** Upfront cash spent renovating (fixer-uppers). Paid in cash, NOT financed into the loan;
   *  added to the cash needed at closing and to the capital-gains cost basis. Default 0. */
  renovationCost?: number;
  /** The home's market value once the renovation is done — this is what then appreciates.
   *  Defaults to homePrice + renovationCost (the work adds exactly its cost, value-neutral).
   *  Set higher to model buying below market (instant equity), lower for an over-improvement. */
  valueAfterRenovation?: number;
  url?: string;
  formulas?: Record<string, string>;
}

export interface Assumptions {
  interestRate: number;
  tenantRentGrowth: number;
  personalRentGrowth: number;
  costInflation: number;
  homeAppreciation: number;
  loanTermYears: number;
  /** How many years the analysis runs (default 30). Can extend past the loan term to
   *  show the post-payoff picture. */
  horizonYears: number;
  repairRate: number;
  propertyTaxRate: number;
  insuranceRate: number;
  buyerClosingRate: number;
  sellerClosingRate: number;
  rentalIncomeFactor: number;
  currentMonthlyRent: number;
  investmentReturn: number;
  maxDownPayment: number;
  pmiRate: number;
  /** Global default fraction (0–1) of a property's price attributable to (non-depreciable)
   *  land. Used for rental depreciation unless a scenario overrides it. */
  landFraction: number;
  /** Global default owner-occupant assessed-value reduction (MA residential exemption).
   *  Applied only when the owner occupies the property (ownerOccupiedFraction > 0).
   *  0 = none. e.g. FY2026 Somerville ~$417k, Cambridge ~$510k. */
  residentialExemption: number;
  persons: Person[];
  formulas?: Record<string, string>;
  ranges?: Partial<Record<string, number>>; // key → ± delta for sensitivity bands
}

export interface PersonSnapshot {
  name: string;
  ownershipShare: number;
  monthlyContribution: number;
  annualTaxSavings: number;
  capitalGainsTaxOnSale: number;
  investmentCapGainsTax: number;
  buyerWealth: number;
  renterWealth: number;
  buyAdvantage: number;
  investedSavingsFV: number; // leftover cash + reinvested tax savings FV
  // Traced breakdowns (for UI math display)
  buyerWealthTraced: Traced;
  renterWealthTraced: Traced;
}

export interface Snapshot {
  yr: number;
  months: number;
  buyerMonthly: number;
  renterMonthly: number;
  homeVal: number;
  saleProceeds: number;
  remLoan: number;
  equity: number;
  // Tax details (for display)
  annualInterestPaid: number;
  annualTaxSavings: number;
  pmiMonthly: number;
  capitalGainsTaxOnSale: number;
  investmentCapGainsTax: number;
  // Year-adjusted cost breakdown for display
  costBreakdown: CostBreakdownItem[];
  adjRental: number;
  // After-tax wealth comparison
  buyerWealth: number;
  renterWealth: number;
  buyAdvantage: number;
  // Traced breakdowns (for UI math display)
  buyerWealthTraced: Traced;
  renterWealthTraced: Traced;
  equityTraced: Traced;
  // Per-person breakdowns
  persons: PersonSnapshot[];
}

export interface CostBreakdownItem {
  label: string;
  value: number;
  pct: number;
  color: string;
}

export interface CalcResult {
  name: string;
  loan: number;
  closing: number;
  upfront: number;
  mortgage: number;
  pmi: number;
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
// EXIT SCENARIO TYPES
// ============================================================

export type BuyoutFunding = "cash" | "refinance";

export interface ExitConfig {
  scenarioIndex: number;
  exitYear: number;
  departingPersonIndex: number;
  mechanism: "buyout" | "replacement-tenant";
  funding: BuyoutFunding;
  replacementRent: number;
  refiRate: number;
  refiTermYears: number;
}

export interface ExitPersonSnapshot {
  name: string;
  ownershipShare: number;
  monthlyContribution: number;
  wealth: number;
}

export interface ExitSnapshot {
  yr: number;
  remainingMonthly: number;
  remainingWealth: number;
  remainingPersons: ExitPersonSnapshot[];
  departingWealth: number;
  departingMonthly: number;
  homeVal: number;
  remLoan: number;
  equity: number;
  neverBoughtWealth: number;  // renter wealth if they'd never participated
  vsNeverBought: number;      // departingWealth - neverBoughtWealth (positive = deal was worth it)
}

export interface ExitCalcResult {
  buyoutPrice: number;
  capitalGainsTaxOnExit: number;
  netBuyoutCash: number;
  newLoan: number;
  newMortgage: number;
  remainingOwners: Person[];
  /** false when the exit is structurally impossible (e.g. the departing owner holds ~100%). */
  feasible: boolean;
  /** human-readable warnings (infeasible exit, cash buyout exceeds savings, etc.). */
  warnings: string[];
  snapshotAtYear: (yr: number) => ExitSnapshot | null;
}

// ============================================================
// PERSISTENCE
// ============================================================

export interface SaveData {
  assumptions: Assumptions;
  scenarios: Scenario[];
  exitConfig?: ExitConfig;
}
