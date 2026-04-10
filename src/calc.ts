import type { Scenario, Assumptions, Snapshot, CalcResult } from "./types";

// ============================================================
// CONSTANTS
// ============================================================

// 2024 federal standard deduction amounts
const STANDARD_DEDUCTION = { single: 14600, married: 29200 } as const;

// SALT (state and local tax) deduction cap
const SALT_CAP = 10000;

// ============================================================
// CORE FINANCIAL MATH
// ============================================================

/** Monthly mortgage payment (standard amortization formula) */
export function pmtCalc(annualRate: number, years: number, principal: number): number {
  const r = annualRate / 12;
  const n = years * 12;
  return (principal * r * (1 + r) ** n) / ((1 + r) ** n - 1);
}

/** Remaining loan balance after N months */
export function remainingBalance(annualRate: number, monthlyPmt: number, principal: number, months: number): number {
  const r = annualRate / 12;
  return principal * (1 + r) ** months - monthlyPmt * ((1 + r) ** months - 1) / r;
}

/** Future value of a constant annual payment invested at a fixed rate */
export function fvConstantAnnuity(annualPmt: number, rate: number, years: number): number {
  if (rate === 0) return annualPmt * years;
  return annualPmt * ((1 + rate) ** years - 1) / rate;
}

/** Future value of an annual payment growing at rate g, invested at rate r */
export function fvGrowingAnnuity(yr1Pmt: number, g: number, r: number, n: number): number {
  if (Math.abs(r - g) < 1e-10) return yr1Pmt * n * (1 + r) ** (n - 1);
  return yr1Pmt * ((1 + r) ** n - (1 + g) ** n) / (r - g);
}

// ============================================================
// TAX & PMI HELPERS
// ============================================================

/**
 * Total mortgage interest paid through month M.
 * Derived analytically: totalPaid - principalPaid = interestPaid
 */
function cumulativeInterest(annualRate: number, monthlyPmt: number, principal: number, months: number): number {
  if (months <= 0 || principal <= 0) return 0;
  const rem = remainingBalance(annualRate, monthlyPmt, principal, months);
  return monthlyPmt * months - principal + rem;
}

/**
 * Mortgage interest paid in a specific year (1-indexed).
 */
function interestInYear(annualRate: number, monthlyPmt: number, principal: number, year: number, loanTermYears: number): number {
  if (year <= 0 || year > loanTermYears || principal <= 0) return 0;
  return cumulativeInterest(annualRate, monthlyPmt, principal, year * 12)
    - cumulativeInterest(annualRate, monthlyPmt, principal, (year - 1) * 12);
}

/**
 * Annual tax savings from mortgage interest deduction.
 * Compares itemized deductions (interest + capped property tax) vs standard deduction.
 * Only the excess above the standard deduction provides a benefit.
 */
function calcAnnualTaxSavings(
  interestPaid: number,
  propertyTaxPaid: number,
  standardDeduction: number,
  marginalTaxRate: number,
): number {
  const cappedPropertyTax = Math.min(propertyTaxPaid, SALT_CAP);
  const itemized = interestPaid + cappedPropertyTax;
  const benefit = Math.max(0, itemized - standardDeduction);
  return benefit * marginalTaxRate;
}

/**
 * Month when PMI drops off (remaining balance reaches 80% of original home price).
 * Returns 0 if PMI never applies. Returns Infinity if it never drops off within the loan.
 */
function pmiDropoffMonth(annualRate: number, monthlyPmt: number, loan: number, targetBalance: number): number {
  if (loan <= targetBalance) return 0;
  const r = annualRate / 12;
  const c = monthlyPmt / r;
  const n = Math.log((targetBalance - c) / (loan - c)) / Math.log(1 + r);
  return Math.ceil(Math.max(0, n));
}

/**
 * Sum of (1+g)^1 + (1+g)^2 + ... + (1+g)^n  (no investment compounding).
 * Used for computing cost basis of renter contributions.
 */
function geometricSum(growthRate: number, years: number): number {
  if (years <= 0) return 0;
  if (Math.abs(growthRate) < 1e-10) return years;
  const g1 = 1 + growthRate;
  return g1 * (g1 ** years - 1) / growthRate;
}

// ============================================================
// MAIN CALCULATION
// ============================================================

export function calcAll(s: Scenario, a: Assumptions): CalcResult {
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
  const adjRental = s.grossMonthlyRental * a.rentalIncomeFactor;

  // --- PMI ---
  const hasPMI = loan > 0 && s.downPayment < 0.20 * s.homePrice;
  const pmiMonthlyBase = hasPMI ? (a.pmiRate * loan / 12) : 0;
  const pmiDropMonth = hasPMI
    ? pmiDropoffMonth(a.interestRate, mortgage, loan, 0.80 * s.homePrice)
    : 0;

  const totalCosts = mortgage + varCosts + pmiMonthlyBase;
  const netMonthly = totalCosts - adjRental;

  // Renter invests the max down payment + closing costs (normalized across scenarios)
  const renterLump = effectiveMax + closing;

  // --- Precompute year-by-year tax savings & PMI savings ---
  // Tax savings vary by year because the interest portion of mortgage payments declines.
  // PMI may drop off partway through the loan. Both are irregular cash flows that
  // need year-by-year accumulation to compute their future value when reinvested.
  const maxYears = Math.max(a.loanTermYears, 30);
  const stdDeduction = STANDARD_DEDUCTION[a.filingStatus];
  const annualPropTaxBase = s.homePrice * a.propertyTaxRate;

  const taxSavingsSchedule: number[] = [0]; // index 0 unused (years are 1-indexed)
  const taxSavingsFV: number[] = [0];
  const pmiSavingsFV: number[] = [0];

  for (let y = 1; y <= maxYears; y++) {
    // Interest paid in this year
    const interest = interestInYear(a.interestRate, mortgage, loan, y, a.loanTermYears);
    // Property tax in this year (inflates with costInflation)
    const propTax = annualPropTaxBase * (1 + a.costInflation) ** y;
    // Tax savings from itemizing
    const savings = calcAnnualTaxSavings(interest, propTax, stdDeduction, a.marginalTaxRate);
    taxSavingsSchedule[y] = savings;
    // FV of all tax savings reinvested: roll forward last year's FV + this year's savings
    taxSavingsFV[y] = taxSavingsFV[y - 1] * (1 + a.investmentReturn) + savings;

    // PMI savings for the renter (they don't pay PMI, so they invest it)
    const pmiMonths = y * 12 <= pmiDropMonth ? 12
      : (y - 1) * 12 < pmiDropMonth ? pmiDropMonth - (y - 1) * 12
      : 0;
    const pmiSavedThisYear = pmiMonthlyBase * pmiMonths;
    pmiSavingsFV[y] = pmiSavingsFV[y - 1] * (1 + a.investmentReturn) + pmiSavedThisYear;
  }

  // --- Snapshot at any year ---
  const snapshotAtYear = (yr: number): Snapshot => {
    const months = yr * 12;

    // PMI: check if it has dropped off by this year
    const pmiActive = hasPMI && months < pmiDropMonth;
    const pmiMonthly = pmiActive ? pmiMonthlyBase : 0;

    // Year-adjusted individual costs
    const inflationFactor = (1 + a.costInflation) ** yr;
    const taxAtYr = tax * inflationFactor;
    const insuranceAtYr = insurance * inflationFactor;
    const repairsAtYr = repairs * inflationFactor;
    const adjRentalAtYr = adjRental * (1 + a.tenantRentGrowth) ** yr;
    const ownerCostsAtYr = mortgage + pmiMonthly + taxAtYr + insuranceAtYr + repairsAtYr;

    // Buyer monthly cost (PMI included when active)
    const buyerMonthly = ownerCostsAtYr - adjRentalAtYr;

    const renterMonthly = a.currentMonthlyRent * (1 + a.personalRentGrowth) ** yr;

    // Home value and equity
    const homeVal = s.homePrice * (1 + a.homeAppreciation) ** yr;
    const saleProceeds = homeVal * (1 - a.sellerClosingRate);
    const remLoan = yr >= a.loanTermYears ? 0
      : remainingBalance(a.interestRate, mortgage, loan, months);
    const equity = saleProceeds - remLoan;

    // Tax detail for this year
    const annualInterestPaid = yr > 0 && yr <= maxYears
      ? interestInYear(a.interestRate, mortgage, loan, yr, a.loanTermYears) : 0;
    const annualTaxSavings = yr > 0 && yr <= maxYears ? taxSavingsSchedule[yr] : 0;

    // Capital gains tax on home sale
    const homeGain = homeVal - s.homePrice;
    const exclusion = a.filingStatus === "married" ? 500000 : 250000;
    const taxableHomeGain = Math.max(0, homeGain - exclusion);
    const capitalGainsTaxOnSale = taxableHomeGain * a.capitalGainsTaxRate;

    const inv = a.investmentReturn;

    // Buyer wealth: equity + leftover invested + FV of reinvested tax savings - cap gains tax
    const leftoverFV = buyerLeftover * (1 + inv) ** yr;
    const cumTaxSavFV = yr > 0 && yr <= maxYears ? taxSavingsFV[yr] : taxSavingsFV[maxYears];
    const buyerWealth = equity + leftoverFV + cumTaxSavFV - capitalGainsTaxOnSale;

    // Renter wealth: lump sum + mortgage savings + cost savings + PMI savings - lost rental - rent paid
    const lumpFV = renterLump * (1 + inv) ** yr;
    const mortSavFV = fvConstantAnnuity(mortgage * 12, inv, yr);
    const costSavFV = fvGrowingAnnuity(varCosts * 12, a.costInflation, inv, yr);
    const lostRentalFV = fvGrowingAnnuity(adjRental * 12, a.tenantRentGrowth, inv, yr);
    const rentPaidFV = fvGrowingAnnuity(a.currentMonthlyRent * 12, a.personalRentGrowth, inv, yr);
    const cumPmiSavFV = yr > 0 && yr <= maxYears ? pmiSavingsFV[yr] : pmiSavingsFV[maxYears];
    const renterWealthPreTax = lumpFV + mortSavFV + costSavFV + cumPmiSavFV - lostRentalFV - rentPaidFV;

    // Capital gains tax on renter's investments
    // Cost basis = total contributions without compounding
    const mortContrib = mortgage * 12 * yr;
    const costContrib = varCosts * 12 * geometricSum(a.costInflation, yr);
    const pmiContrib = yr <= maxYears
      ? pmiSavingsFV[yr] - (yr > 1 ? pmiSavingsFV[yr - 1] : 0) * a.investmentReturn
        // Simplified: use actual PMI saved per year summed
        : 0;
    // For PMI cost basis, sum actual PMI saved each year (no compounding)
    let pmiCostBasis = 0;
    for (let y = 1; y <= Math.min(yr, maxYears); y++) {
      const m = y * 12 <= pmiDropMonth ? 12
        : (y - 1) * 12 < pmiDropMonth ? pmiDropMonth - (y - 1) * 12
        : 0;
      pmiCostBasis += pmiMonthlyBase * m;
    }
    const rentalLost = adjRental * 12 * geometricSum(a.tenantRentGrowth, yr);
    const rentPaid = a.currentMonthlyRent * 12 * geometricSum(a.personalRentGrowth, yr);
    const costBasis = renterLump + mortContrib + costContrib + pmiCostBasis - rentalLost - rentPaid;
    const investmentGains = Math.max(0, renterWealthPreTax - costBasis);
    const investmentCapGainsTax = investmentGains * a.capitalGainsTaxRate;
    const renterWealth = renterWealthPreTax - investmentCapGainsTax;

    const buyAdvantage = buyerWealth - renterWealth;

    // Year-adjusted cost breakdown
    const breakdownItems = [
      { label: "Mortgage", value: mortgage, color: "#e74c3c" },
      { label: "Property Tax", value: taxAtYr, color: "#3498db" },
      { label: "Repairs", value: repairsAtYr, color: "#f39c12" },
      { label: "Insurance", value: insuranceAtYr, color: "#2ecc71" },
      ...(pmiMonthly > 0 ? [{ label: "PMI", value: pmiMonthly, color: "#e67e22" }] : []),
    ];
    const breakdownTotal = breakdownItems.reduce((sum, item) => sum + item.value, 0);
    const costBreakdown = breakdownItems.map((item) => ({
      ...item, pct: breakdownTotal > 0 ? item.value / breakdownTotal : 0,
    }));

    return {
      yr, months,
      buyerMonthly, renterMonthly,
      homeVal, saleProceeds, remLoan, equity,
      annualInterestPaid, annualTaxSavings, pmiMonthly,
      capitalGainsTaxOnSale, investmentCapGainsTax,
      costBreakdown, adjRental: adjRentalAtYr,
      buyerWealth, renterWealth, buyAdvantage,
    };
  };

  return {
    name: s.name, loan, closing, upfront, mortgage, pmi: pmiMonthlyBase,
    tax, insurance, repairs,
    totalCosts, adjRental, netMonthly, varCosts,
    snapshotAtYear,
    costBreakdown: [
      { label: "Mortgage", value: mortgage, pct: totalCosts > 0 ? mortgage / totalCosts : 0, color: "#e74c3c" },
      { label: "Property Tax", value: tax, pct: totalCosts > 0 ? tax / totalCosts : 0, color: "#3498db" },
      { label: "Repairs", value: repairs, pct: totalCosts > 0 ? repairs / totalCosts : 0, color: "#f39c12" },
      { label: "Insurance", value: insurance, pct: totalCosts > 0 ? insurance / totalCosts : 0, color: "#2ecc71" },
      ...(pmiMonthlyBase > 0 ? [{
        label: "PMI", value: pmiMonthlyBase,
        pct: totalCosts > 0 ? pmiMonthlyBase / totalCosts : 0, color: "#e67e22",
      }] : []),
    ],
  };
}
