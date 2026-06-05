import { describe, it, expect } from "vitest";
import { scheduleAt, computeSchedules } from "./schedules";
import { person } from "./test-helpers";

describe("scheduleAt — clamped schedule lookup", () => {
  const arr = [0, 10, 30, 60]; // index 0 is the initialized base

  it("returns the base (index 0) at year 0 — NOT the final accumulation", () => {
    expect(scheduleAt(arr, 0)).toBe(0);
  });

  it("returns the exact value for an in-range index", () => {
    expect(scheduleAt(arr, 2)).toBe(30);
  });

  it("clamps a negative index to index 0", () => {
    expect(scheduleAt(arr, -3)).toBe(0);
  });

  it("clamps past the horizon to the last computed value", () => {
    expect(scheduleAt(arr, 99)).toBe(60);
  });

  it("is safe on an empty array", () => {
    expect(scheduleAt([], 5)).toBe(0);
  });
});

describe("computeSchedules — recurrences and index-0 base", () => {
  const schedules = computeSchedules({
    loan: 800000,
    mortgage: 4796.4,
    interestRate: 0.06,
    loanTermYears: 30,
    annualPropTaxBase: 10000,
    costInflation: 0.03,
    investmentReturn: 0.08,
    persons: [person({ ownershipShare: 0.5 }), person({ ownershipShare: 0.5 })],
    pmiMonthlyBase: 0,
    pmiDropMonth: 0,
    maxYears: 30,
  });

  it("initializes every schedule at index 0 to zero", () => {
    expect(schedules.taxSavings.totalFV[0]).toBe(0);
    expect(schedules.taxSavings.totalSchedule[0]).toBe(0);
    expect(schedules.pmiSavings.fv[0]).toBe(0);
    expect(schedules.pmiSavings.costBasis[0]).toBe(0);
    for (const pp of schedules.taxSavings.perPerson) {
      expect(pp.fv[0]).toBe(0);
      expect(pp.contrib[0]).toBe(0);
      expect(pp.schedule[0]).toBe(0);
    }
  });

  it("FV recurrence is prior*(1+return) + this-year savings", () => {
    const pp = schedules.taxSavings.perPerson[0];
    for (let y = 1; y <= 30; y++) {
      expect(pp.fv[y]).toBeCloseTo(pp.fv[y - 1] * 1.08 + pp.schedule[y], 6);
    }
  });

  it("contrib is the running nominal sum of the schedule", () => {
    const pp = schedules.taxSavings.perPerson[0];
    let running = 0;
    for (let y = 1; y <= 30; y++) {
      running += pp.schedule[y];
      expect(pp.contrib[y]).toBeCloseTo(running, 6);
    }
  });

  it("totalFV equals the sum of per-person FV at each year", () => {
    for (let y = 0; y <= 30; y++) {
      const summed = schedules.taxSavings.perPerson.reduce((s, pp) => s + pp.fv[y], 0);
      expect(schedules.taxSavings.totalFV[y]).toBeCloseTo(summed, 6);
    }
  });
});

describe("computeSchedules — inflation-indexed deduction thresholds", () => {
  // Hold interest constant via interestOverride so only property tax and the
  // standard-deduction/SALT thresholds move year over year.
  const sched = computeSchedules({
    loan: 0, mortgage: 0, interestRate: 0, loanTermYears: 30,
    annualPropTaxBase: 8000,
    costInflation: 0.03,
    investmentReturn: 0,
    persons: [person({ filingStatus: "single", marginalTaxRate: 0.24, ownershipShare: 1 })],
    pmiMonthlyBase: 0, pmiDropMonth: 0, maxYears: 2,
    interestOverride: () => 50000,
  });

  it("year 1 uses the un-inflated threshold", () => {
    // itemized = 50000 + min(8000,10000) = 58000; std 14600; benefit*0.24
    expect(sched.taxSavings.totalSchedule[1]).toBeCloseTo((58000 - 14600) * 0.24, 4);
  });

  it("year 2 grows the standard deduction + SALT cap by costInflation", () => {
    // propTax 8000*1.03=8240 (<10300 cap); threshold 14600*1.03=15038
    expect(sched.taxSavings.totalSchedule[2]).toBeCloseTo((50000 + 8240 - 14600 * 1.03) * 0.24, 4);
  });

  it("inflating the threshold lowers later savings vs a frozen threshold", () => {
    // With a frozen 14600 threshold year-2 would be (50000+8240-14600)*0.24, which is larger.
    const frozenYr2 = (50000 + 8240 - 14600) * 0.24;
    expect(sched.taxSavings.totalSchedule[2]).toBeLessThan(frozenYr2);
  });
});

describe("computeSchedules — after-tax rental income (depreciation-sheltered)", () => {
  // inv=0 and no rent growth -> clean golden values
  const rented = computeSchedules({
    loan: 0, mortgage: 0, interestRate: 0, loanTermYears: 30,
    annualPropTaxBase: 0, costInflation: 0, investmentReturn: 0,
    persons: [person({ marginalTaxRate: 0.24, ownershipShare: 1 })],
    pmiMonthlyBase: 0, pmiDropMonth: 0, maxYears: 30,
    rentalAnnualBase: 24000, tenantRentGrowth: 0,
    depreciableBase: 275000, // annual depreciation = 10000
  });

  it("taxes net rent above depreciation at the marginal rate", () => {
    // taxable = 24000 - 10000 = 14000; after-tax = 24000 - 14000*0.24 = 20640
    expect(rented.rentalIncome.perPerson[0].fv[1]).toBeCloseTo(20640, 4);
    expect(rented.rentalIncome.perPerson[0].fv[2]).toBeCloseTo(41280, 4); // inv=0 -> doubles
    expect(rented.rentalIncome.totalFV[1]).toBeCloseTo(20640, 4);
  });

  it("index 0 is zero (no rental accrued yet)", () => {
    expect(rented.rentalIncome.perPerson[0].fv[0]).toBe(0);
    expect(rented.rentalIncome.totalContrib[0]).toBe(0);
  });

  it("depreciation runs out after ~27.5 years, raising later taxable rent", () => {
    // year 28: remaining basis = 275000 - 10000*27 = 5000 -> dep 5000; taxable 19000
    const afterTaxYr28 = rented.rentalIncome.perPerson[0].contrib[28] - rented.rentalIncome.perPerson[0].contrib[27];
    expect(afterTaxYr28).toBeCloseTo(24000 - 19000 * 0.24, 4);
  });

  it("with no depreciable base, all net rent is taxable", () => {
    const noDep = computeSchedules({
      loan: 0, mortgage: 0, interestRate: 0, loanTermYears: 30,
      annualPropTaxBase: 0, costInflation: 0, investmentReturn: 0,
      persons: [person({ marginalTaxRate: 0.24, ownershipShare: 1 })],
      pmiMonthlyBase: 0, pmiDropMonth: 0, maxYears: 2,
      rentalAnnualBase: 24000, tenantRentGrowth: 0, depreciableBase: 0,
    });
    expect(noDep.rentalIncome.perPerson[0].fv[1]).toBeCloseTo(24000 * (1 - 0.24), 4);
  });

  it("depreciationYearOffset continues depreciation from the right absolute year", () => {
    // offset 26 -> relative year 2 is absolute year 28, where dep is only 5000 of the 10000
    const offset = computeSchedules({
      loan: 0, mortgage: 0, interestRate: 0, loanTermYears: 30,
      annualPropTaxBase: 0, costInflation: 0, investmentReturn: 0,
      persons: [person({ marginalTaxRate: 0.24, ownershipShare: 1 })],
      pmiMonthlyBase: 0, pmiDropMonth: 0, maxYears: 3,
      rentalAnnualBase: 24000, tenantRentGrowth: 0, depreciableBase: 275000,
      depreciationYearOffset: 26,
    });
    // relative year 2 = absolute 28: dep = min(10000, 275000 - 10000*27) = 5000; taxable 19000
    const yr2 = offset.rentalIncome.perPerson[0].contrib[2] - offset.rentalIncome.perPerson[0].contrib[1];
    expect(yr2).toBeCloseTo(24000 - 19000 * 0.24, 4);
  });
});
