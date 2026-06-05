import type { Person } from "../types";
import { STANDARD_DEDUCTION, SALT_CAP, interestInYear, calcAnnualTaxSavings } from "./formulas";

// ============================================================
// PRECOMPUTED SCHEDULES
// ============================================================
// Year-by-year precomputation for irregular cash flows that can't be
// captured by a closed-form annuity formula. These are computed once
// per calcAll/calcExit call and shared across all snapshot evaluations.

/**
 * Clamped schedule lookup. Schedule arrays are indexed 0..maxYears, with index 0
 * holding the initialized base (0 — nothing has accumulated yet). This returns
 * arr[0] for year/dy 0 and clamps to the last computed value beyond the horizon,
 * avoiding the year-0 / exit-instant off-by-one where `i > 0 ? arr[i] : arr[max]`
 * wrongly returned the FULL accumulation at i=0.
 */
export function scheduleAt(arr: number[], i: number): number {
  if (arr.length === 0) return 0;
  return arr[Math.min(Math.max(i, 0), arr.length - 1)];
}

export interface PerPersonTaxSchedule {
  /** Tax savings amount in each year (1-indexed) */
  schedule: number[];
  /** Cumulative FV of reinvested tax savings through each year */
  fv: number[];
  /** Cumulative nominal contributions (for cost basis) */
  contrib: number[];
}

/** A reinvested cash-flow tracked as cumulative future value and cumulative nominal cost basis. */
export interface PerPersonFlowSchedule {
  /** Cumulative FV of the reinvested (after-tax) flow through each year */
  fv: number[];
  /** Cumulative nominal contributions (for cost basis) */
  contrib: number[];
}

export interface PrecomputedSchedules {
  maxYears: number;
  taxSavings: {
    perPerson: PerPersonTaxSchedule[];
    totalSchedule: number[];
    totalFV: number[];
  };
  pmiSavings: {
    fv: number[];
    costBasis: number[];
  };
  /** After-tax rental income (net of ordinary income tax, sheltered by depreciation), reinvested. */
  rentalIncome: {
    perPerson: PerPersonFlowSchedule[];
    totalFV: number[];
    totalContrib: number[];
  };
}

export interface ScheduleParams {
  /** The loan parameters for interest calculation */
  loan: number;
  mortgage: number;
  interestRate: number;
  loanTermYears: number;
  /** Property tax base (annual, at purchase) */
  annualPropTaxBase: number;
  costInflation: number;
  investmentReturn: number;
  /** The co-owners for per-person tax savings */
  persons: Person[];
  /** PMI parameters */
  pmiMonthlyBase: number;
  pmiDropMonth: number;
  /** How many years to compute */
  maxYears: number;
  /** Net annual rental income (gross × rental factor × 12) in relative year 1; 0 if none. */
  rentalAnnualBase?: number;
  /** Annual growth rate of rental income. */
  tenantRentGrowth?: number;
  /** Depreciable basis = building value × rented fraction; straight-lined over 27.5 years. */
  depreciableBase?: number;
  /** Offset so post-exit schedules continue depreciation from the right absolute year
   *  (relative year dy maps to absolute year dy + offset). Default 0. */
  depreciationYearOffset?: number;
  /**
   * Optional: offset for property tax year calculation.
   * When computing post-exit schedules, property tax at relative year dy
   * should use absolute year (exitYear + dy) for the inflation exponent.
   * Default: 0 (relative year = absolute year).
   */
  propTaxYearOffset?: number;
  /**
   * Optional: custom interest lookup for cases where the loan used for interest
   * differs from the loan used for the schedule (e.g., cash buyout where the
   * original loan continues but owners have changed).
   */
  interestOverride?: (relativeYear: number) => number;
}

/**
 * Precompute year-by-year tax savings and PMI savings schedules.
 *
 * Tax savings vary each year because:
 * - Mortgage interest declines as principal is paid down
 * - Property tax grows with inflation
 * - Each person's tax benefit depends on their bracket and filing status
 *
 * PMI savings are irregular because PMI drops off partway through the loan.
 *
 * Both are accumulated with investment compounding to track their future value.
 */
export function computeSchedules(params: ScheduleParams): PrecomputedSchedules {
  const {
    loan, mortgage, interestRate, loanTermYears,
    annualPropTaxBase, costInflation, investmentReturn,
    persons, pmiMonthlyBase, pmiDropMonth, maxYears,
    propTaxYearOffset = 0, interestOverride,
    rentalAnnualBase = 0, tenantRentGrowth = 0, depreciableBase = 0,
    depreciationYearOffset = 0,
  } = params;

  // Per-person tax savings
  const perPerson: PerPersonTaxSchedule[] = persons.map(() => ({
    schedule: [0], fv: [0], contrib: [0],
  }));
  const totalSchedule: number[] = [0];
  const totalFV: number[] = [0];

  // PMI savings
  const pmiFV: number[] = [0];
  const pmiCostBasis: number[] = [0];

  // After-tax rental income (per person), reinvested
  const rentalPerPerson: PerPersonFlowSchedule[] = persons.map(() => ({ fv: [0], contrib: [0] }));
  const rentalTotalFV: number[] = [0];
  const rentalTotalContrib: number[] = [0];
  const annualDepreciation = depreciableBase / 27.5; // straight-line, residential

  for (let y = 1; y <= maxYears; y++) {
    const interest = interestOverride
      ? interestOverride(y)
      : interestInYear(interestRate, mortgage, loan, y, loanTermYears);
    // Property tax: base rate in year 1, grows from year 2 onward
    // propTaxYearOffset shifts the exponent for post-exit schedules
    const propTaxYear = y + propTaxYearOffset;
    const inflationFactor = (1 + costInflation) ** (propTaxYear - 1);
    const propTax = annualPropTaxBase * inflationFactor;
    // The standard deduction is inflation-indexed in reality; the $10k SALT cap is currently
    // frozen by law. We inflate BOTH with the same factor as property tax (a deliberate
    // nominal-calculator choice, see MODELING.md) so static thresholds don't let itemized
    // deductions creep over the bar in later years and overstate tax savings.

    let yearTotal = 0;
    let yearTotalFV = 0;
    for (let p = 0; p < persons.length; p++) {
      const pr = persons[p];
      const savings = calcAnnualTaxSavings(
        interest * pr.ownershipShare,
        propTax * pr.ownershipShare,
        STANDARD_DEDUCTION[pr.filingStatus] * inflationFactor,
        SALT_CAP * inflationFactor,
        pr.marginalTaxRate,
      );
      perPerson[p].schedule[y] = savings;
      perPerson[p].fv[y] = perPerson[p].fv[y - 1] * (1 + investmentReturn) + savings;
      perPerson[p].contrib[y] = perPerson[p].contrib[y - 1] + savings;
      yearTotal += savings;
      yearTotalFV += perPerson[p].fv[y];
    }
    totalSchedule[y] = yearTotal;
    totalFV[y] = yearTotalFV;

    // PMI savings for the renter (they don't pay PMI, so they invest it)
    const pmiMonths = y * 12 <= pmiDropMonth ? 12
      : (y - 1) * 12 < pmiDropMonth ? pmiDropMonth - (y - 1) * 12
      : 0;
    const pmiSavedThisYear = pmiMonthlyBase * pmiMonths;
    pmiFV[y] = pmiFV[y - 1] * (1 + investmentReturn) + pmiSavedThisYear;
    pmiCostBasis[y] = pmiCostBasis[y - 1] + pmiSavedThisYear;

    // Rental income, taxed as ordinary income but sheltered by depreciation.
    // Depreciation is straight-lined over 27.5 years on the rented building share;
    // taxable rent is floored at 0 (excess depreciation / passive losses are not
    // carried forward — a deliberate simplification). After-tax rent is reinvested.
    const netRent = rentalAnnualBase * (1 + tenantRentGrowth) ** (y - 1);
    const depYear = y + depreciationYearOffset; // absolute year for depreciation exhaustion
    const depUsed = Math.min(annualDepreciation, Math.max(0, depreciableBase - annualDepreciation * (depYear - 1)));
    const taxableRent = Math.max(0, netRent - depUsed);
    let rentYearFV = 0;
    let rentYearContrib = 0;
    for (let p = 0; p < persons.length; p++) {
      const pr = persons[p];
      const afterTax = netRent * pr.ownershipShare - taxableRent * pr.ownershipShare * pr.marginalTaxRate;
      rentalPerPerson[p].fv[y] = rentalPerPerson[p].fv[y - 1] * (1 + investmentReturn) + afterTax;
      rentalPerPerson[p].contrib[y] = rentalPerPerson[p].contrib[y - 1] + afterTax;
      rentYearFV += rentalPerPerson[p].fv[y];
      rentYearContrib += rentalPerPerson[p].contrib[y];
    }
    rentalTotalFV[y] = rentYearFV;
    rentalTotalContrib[y] = rentYearContrib;
  }

  return {
    maxYears,
    taxSavings: { perPerson, totalSchedule, totalFV },
    pmiSavings: { fv: pmiFV, costBasis: pmiCostBasis },
    rentalIncome: { perPerson: rentalPerPerson, totalFV: rentalTotalFV, totalContrib: rentalTotalContrib },
  };
}
