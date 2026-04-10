export type FilingStatus = "single" | "married";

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
  // Tax
  marginalTaxRate: number;
  filingStatus: FilingStatus;
  capitalGainsTaxRate: number;
  pmiRate: number;
  formulas?: Record<string, string>;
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

export interface SaveData {
  assumptions: Assumptions;
  scenarios: Scenario[];
}
