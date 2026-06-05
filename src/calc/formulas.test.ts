import { describe, it, expect } from "vitest";
import { pmtCalc, remainingBalance, cumulativeInterest, interestInYear, pmiDropoffMonth, calcAnnualTaxSavings } from "./formulas";

// Foundational golden-value tests. These pin textbook results that do not
// depend on any modeling choice — they are pure financial math.
// (The full suite is expanded from the audit's test priorities.)

describe("pmtCalc — standard amortization", () => {
  it("matches the textbook payment for $300k @ 6% / 30yr", () => {
    // Standard reference value: ~$1,798.65/mo
    expect(pmtCalc(0.06, 30, 300000)).toBeCloseTo(1798.65, 1);
  });

  it("fully amortizes the loan to ~0 at the end of the term", () => {
    const loan = 300000;
    const pmt = pmtCalc(0.06, 30, loan);
    expect(remainingBalance(0.06, pmt, loan, 360)).toBeCloseTo(0, 4);
  });

  it("cumulativeInterest + principal paid equals total payments", () => {
    const loan = 300000;
    const pmt = pmtCalc(0.06, 30, loan);
    const months = 120; // 10 years in
    const interest = cumulativeInterest(0.06, pmt, loan, months);
    const principalPaid = loan - remainingBalance(0.06, pmt, loan, months);
    expect(interest + principalPaid).toBeCloseTo(pmt * months, 4);
  });
});

describe("edge rates and degenerate terms (no NaN/Infinity)", () => {
  it("pmtCalc at 0% is equal principal payments", () => {
    expect(pmtCalc(0, 30, 300000)).toBeCloseTo(300000 / 360, 6);
  });

  it("pmtCalc returns 0 for a non-positive term instead of Infinity", () => {
    expect(pmtCalc(0.06, 0, 300000)).toBe(0);
    expect(pmtCalc(0.06, -5, 300000)).toBe(0);
  });

  it("remainingBalance at 0% declines linearly and hits 0 at term end", () => {
    const pmt = pmtCalc(0, 30, 300000);
    expect(remainingBalance(0, pmt, 300000, 120)).toBeCloseTo(200000, 6);
    expect(remainingBalance(0, pmt, 300000, 360)).toBeCloseTo(0, 6);
  });

  it("remainingBalance before any payment is the full principal", () => {
    expect(remainingBalance(0.06, 1798.65, 300000, 0)).toBe(300000);
  });

  it("interest is exactly 0 across a 0% loan", () => {
    const pmt = pmtCalc(0, 30, 300000);
    expect(cumulativeInterest(0, pmt, 300000, 120)).toBeCloseTo(0, 6);
    expect(interestInYear(0, pmt, 300000, 3, 30)).toBeCloseTo(0, 6);
  });

  it("PMI still drops off at 0% (linear paydown), never Infinity for a real payment", () => {
    const pmt = pmtCalc(0, 30, 900000); // 2500/mo
    expect(pmiDropoffMonth(0, pmt, 900000, 800000)).toBe(Math.ceil(100000 / pmt));
    expect(pmiDropoffMonth(0, 0, 900000, 800000)).toBe(Infinity);
  });
});

describe("calcAnnualTaxSavings — itemized vs standard, SALT cap", () => {
  it("benefits only from itemized deductions above the standard deduction", () => {
    // 40k interest + 8k property tax (under cap) = 48k itemized; std 14.6k
    expect(calcAnnualTaxSavings(40000, 8000, 14600, 10000, 0.24)).toBeCloseTo((48000 - 14600) * 0.24, 6);
  });

  it("caps the property-tax component at the SALT cap argument", () => {
    // property tax 15k capped to 10k -> itemized 30k
    expect(calcAnnualTaxSavings(20000, 15000, 14600, 10000, 0.24)).toBeCloseTo((20000 + 10000 - 14600) * 0.24, 6);
  });

  it("returns 0 when itemized is below the standard deduction", () => {
    expect(calcAnnualTaxSavings(5000, 3000, 14600, 10000, 0.24)).toBe(0);
  });

  it("honors an inflated standard deduction / SALT cap (passed by the caller)", () => {
    const factor = 1.03;
    expect(calcAnnualTaxSavings(40000, 8000, 14600 * factor, 10000 * factor, 0.24))
      .toBeCloseTo((40000 + 8000 - 14600 * factor) * 0.24, 6);
  });
});
