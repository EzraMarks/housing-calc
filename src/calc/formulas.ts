import type { FilingStatus, Person } from "../types";

// ============================================================
// CONSTANTS
// ============================================================

// 2024 federal standard deduction amounts
export const STANDARD_DEDUCTION: Record<FilingStatus, number> = { single: 14600, married: 29200 };

// SALT (state and local tax) deduction cap
export const SALT_CAP = 10000;

// ============================================================
// OWNERSHIP
// ============================================================

/**
 * Rescale ownership shares to sum to exactly 1 so per-person values always
 * reconcile to the aggregate. If shares already sum to 1 this is a no-op; if
 * they sum to 0 (or less) it's left untouched (no valid normalization exists).
 */
export function normalizePersons(persons: Person[]): Person[] {
  const total = persons.reduce((sum, p) => sum + p.ownershipShare, 0);
  if (total <= 0) return persons;
  return persons.map((p) => ({ ...p, ownershipShare: p.ownershipShare / total }));
}

// ============================================================
// CORE FINANCIAL MATH
// ============================================================

/** Monthly mortgage payment (standard amortization formula) */
export function pmtCalc(annualRate: number, years: number, principal: number): number {
  const n = years * 12;
  if (n <= 0) return 0; // degenerate term — no schedule
  const r = annualRate / 12;
  if (r === 0) return principal / n; // 0% loan: equal principal payments, no interest
  return (principal * r * (1 + r) ** n) / ((1 + r) ** n - 1);
}

/** Remaining loan balance after N months */
export function remainingBalance(annualRate: number, monthlyPmt: number, principal: number, months: number): number {
  if (months <= 0) return principal;
  const r = annualRate / 12;
  if (r === 0) return principal - monthlyPmt * months; // 0% loan: balance falls linearly
  return principal * (1 + r) ** months - monthlyPmt * ((1 + r) ** months - 1) / r;
}

/** Future value of a constant annual payment invested at a fixed rate */
export function fvConstantAnnuity(annualPmt: number, rate: number, years: number): number {
  if (rate === 0) return annualPmt * years;
  return annualPmt * ((1 + rate) ** years - 1) / rate;
}

/** Future value of an annual payment growing at rate g, invested at rate r.
 *  yr1Pmt is the first year's payment (paid at end of year 1). */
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
export function cumulativeInterest(annualRate: number, monthlyPmt: number, principal: number, months: number): number {
  if (months <= 0 || principal <= 0) return 0;
  const rem = remainingBalance(annualRate, monthlyPmt, principal, months);
  return monthlyPmt * months - principal + rem;
}

/**
 * Mortgage interest paid in a specific year (1-indexed).
 */
export function interestInYear(annualRate: number, monthlyPmt: number, principal: number, year: number, loanTermYears: number): number {
  if (year <= 0 || year > loanTermYears || principal <= 0) return 0;
  return cumulativeInterest(annualRate, monthlyPmt, principal, year * 12)
    - cumulativeInterest(annualRate, monthlyPmt, principal, (year - 1) * 12);
}

/**
 * Annual tax savings from mortgage interest deduction.
 * Compares itemized deductions (interest + capped property tax) vs standard deduction.
 * Only the excess above the standard deduction provides a benefit.
 */
export function calcAnnualTaxSavings(
  interestPaid: number,
  propertyTaxPaid: number,
  standardDeduction: number,
  saltCap: number,
  marginalTaxRate: number,
): number {
  const cappedPropertyTax = Math.min(propertyTaxPaid, saltCap);
  const itemized = interestPaid + cappedPropertyTax;
  const benefit = Math.max(0, itemized - standardDeduction);
  return benefit * marginalTaxRate;
}

/**
 * Capital-gains tax on a sale, split by occupancy.
 * - The Section 121 exclusion applies ONLY to the owner-occupied share of appreciation.
 * - The rented share of appreciation is taxed at the long-term capital-gains rate.
 * - Accumulated depreciation is recaptured (taxed at the ordinary rate, capped at 25%),
 *   bounded by the total gain.
 * All amounts are for one owner's share (caller pre-multiplies by ownership share).
 */
export function saleCapitalGainsTax(params: {
  apprecGain: number;              // (homeValue - purchasePrice) * share — may be negative
  accumulatedDepreciation: number; // depreciation taken on this owner's share
  ownerOccupiedFraction: number;   // 0–1
  exclusion: number;               // 250000 (single) or 500000 (married)
  capitalGainsRate: number;
  marginalRate: number;
}): number {
  const { apprecGain, accumulatedDepreciation, ownerOccupiedFraction, exclusion, capitalGainsRate, marginalRate } = params;
  const rentedFraction = 1 - ownerOccupiedFraction;
  const recapture = Math.min(accumulatedDepreciation, Math.max(0, apprecGain + accumulatedDepreciation));
  const recaptureTax = recapture * Math.min(marginalRate, 0.25);
  const ownerOccTax = Math.max(0, apprecGain * ownerOccupiedFraction - exclusion) * capitalGainsRate;
  const rentedTax = Math.max(0, apprecGain * rentedFraction) * capitalGainsRate;
  return recaptureTax + ownerOccTax + rentedTax;
}

/**
 * Month when PMI drops off (remaining balance reaches 80% of original home price).
 * Returns 0 if PMI never applies. Returns Infinity if it never drops off within the loan.
 */
export function pmiDropoffMonth(annualRate: number, monthlyPmt: number, loan: number, targetBalance: number): number {
  if (loan <= targetBalance) return 0;
  const r = annualRate / 12;
  if (r === 0) {
    // 0% loan: balance declines linearly, so PMI still drops off (do NOT return Infinity)
    return monthlyPmt > 0 ? Math.ceil((loan - targetBalance) / monthlyPmt) : Infinity;
  }
  const c = monthlyPmt / r;
  const n = Math.log((targetBalance - c) / (loan - c)) / Math.log(1 + r);
  return Math.ceil(Math.max(0, n));
}

/**
 * Sum of 1 + (1+g) + (1+g)^2 + ... + (1+g)^(n-1).
 * Total nominal contributions over n years where the base amount grows at rate g,
 * with year 1 contribution = base (no growth yet).
 * Used for computing cost basis of growing cash flow contributions.
 */
export function geometricSum(growthRate: number, years: number): number {
  if (years <= 0) return 0;
  if (Math.abs(growthRate) < 1e-10) return years;
  return ((1 + growthRate) ** years - 1) / growthRate;
}
