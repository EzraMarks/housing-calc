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
  persons: Person[];
  formulas?: Record<string, string>;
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
