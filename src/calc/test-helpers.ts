import type { Assumptions, Scenario, Person } from "../types";

// Shared fixture factories for the calc test suite. Not a *.test file, so vitest
// does not collect it. Every field has a deterministic default; pass overrides.

export function person(o: Partial<Person> = {}): Person {
  return {
    name: "P",
    filingStatus: "single",
    marginalTaxRate: 0.24,
    capitalGainsTaxRate: 0.15,
    ownershipShare: 1,
    ...o,
  };
}

export function assumptions(o: Partial<Assumptions> = {}): Assumptions {
  return {
    interestRate: 0.06,
    tenantRentGrowth: 0.03,
    personalRentGrowth: 0.03,
    costInflation: 0.03,
    homeAppreciation: 0.03,
    loanTermYears: 30,
    horizonYears: 30,
    repairRate: 0.009,
    propertyTaxRate: 0.01,
    insuranceRate: 0.002,
    buyerClosingRate: 0.03,
    sellerClosingRate: 0.05,
    rentalIncomeFactor: 0.8,
    currentMonthlyRent: 4000,
    investmentReturn: 0.08,
    maxDownPayment: 300000,
    pmiRate: 0.007,
    landFraction: 0.5,
    residentialExemption: 0,
    incomeGrowth: 0.03,
    persons: [person()],
    ...o,
  };
}

export function scenario(o: Partial<Scenario> = {}): Scenario {
  return { name: "S", homePrice: 1000000, downPayment: 200000, grossMonthlyRental: 0, ...o };
}
