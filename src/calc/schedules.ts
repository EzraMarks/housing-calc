import type { Person } from "../types";
import { STANDARD_DEDUCTION, interestInYear, calcAnnualTaxSavings } from "./formulas";

// ============================================================
// PRECOMPUTED SCHEDULES
// ============================================================
// Year-by-year precomputation for irregular cash flows that can't be
// captured by a closed-form annuity formula. These are computed once
// per calcAll/calcExit call and shared across all snapshot evaluations.

export interface PerPersonTaxSchedule {
  /** Tax savings amount in each year (1-indexed) */
  schedule: number[];
  /** Cumulative FV of reinvested tax savings through each year */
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

  for (let y = 1; y <= maxYears; y++) {
    const interest = interestOverride
      ? interestOverride(y)
      : interestInYear(interestRate, mortgage, loan, y, loanTermYears);
    // Property tax: base rate in year 1, grows from year 2 onward
    // propTaxYearOffset shifts the exponent for post-exit schedules
    const propTaxYear = y + propTaxYearOffset;
    const propTax = annualPropTaxBase * (1 + costInflation) ** (propTaxYear - 1);

    let yearTotal = 0;
    let yearTotalFV = 0;
    for (let p = 0; p < persons.length; p++) {
      const pr = persons[p];
      const savings = calcAnnualTaxSavings(
        interest * pr.ownershipShare,
        propTax * pr.ownershipShare,
        STANDARD_DEDUCTION[pr.filingStatus],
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
  }

  return {
    maxYears,
    taxSavings: { perPerson, totalSchedule, totalFV },
    pmiSavings: { fv: pmiFV, costBasis: pmiCostBasis },
  };
}
