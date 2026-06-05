import { describe, it, expect } from "vitest";
import { calcAll } from "./snapshot";
import { assumptions, scenario, person } from "./test-helpers";
import type { Snapshot } from "../types";

// Walk every numeric leaf of a snapshot and assert it is finite. Catches NaN/Infinity
// leaking out of any term (the 0%-interest contamination, divide-by-zero, etc.).
function expectAllFinite(snap: Snapshot, label: string) {
  const visit = (v: unknown, path: string) => {
    if (typeof v === "number") {
      expect(Number.isFinite(v), `${label} ${path} = ${v}`).toBe(true);
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => visit(x, `${path}[${i}]`));
    } else if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v)) visit(val, `${path}.${k}`);
    }
  };
  visit(snap, "");
}

describe("calcAll robustness — no non-finite leaks", () => {
  const years = [1, 5, 10, 30];

  it("produces only finite values at 0% interest", () => {
    const r = calcAll(scenario(), assumptions({ interestRate: 0 }));
    expect(Number.isFinite(r.mortgage)).toBe(true);
    for (const yr of years) expectAllFinite(r.snapshotAtYear(yr), `0% yr${yr}`);
  });

  it("produces only finite values at 0% investment return", () => {
    const r = calcAll(scenario(), assumptions({ investmentReturn: 0 }));
    for (const yr of years) expectAllFinite(r.snapshotAtYear(yr), `0%inv yr${yr}`);
  });

  it("produces only finite values when investmentReturn equals a growth rate", () => {
    // exercises the r==g limit branch of the growing-annuity formulas
    const r = calcAll(scenario({ grossMonthlyRental: 5000 }), assumptions({ investmentReturn: 0.03, tenantRentGrowth: 0.03, costInflation: 0.03, personalRentGrowth: 0.03 }));
    for (const yr of years) expectAllFinite(r.snapshotAtYear(yr), `r==g yr${yr}`);
  });

  it("stays finite for a multi-owner rental scenario", () => {
    const a = assumptions({
      persons: [person({ ownershipShare: 0.5 }), person({ ownershipShare: 0.5 })],
    });
    const r = calcAll(scenario({ grossMonthlyRental: 6000 }), a);
    for (const yr of years) expectAllFinite(r.snapshotAtYear(yr), `rental yr${yr}`);
  });
});

describe("per-person decomposition reconciles to the aggregate", () => {
  const a = assumptions({
    persons: [
      person({ name: "A", ownershipShare: 0.5, marginalTaxRate: 0.32 }),
      person({ name: "B", ownershipShare: 0.3, marginalTaxRate: 0.24 }),
      person({ name: "C", ownershipShare: 0.2, marginalTaxRate: 0.12 }),
    ],
  });
  const r = calcAll(scenario({ grossMonthlyRental: 4000 }), a);

  for (const yr of [1, 10, 30]) {
    it(`sum of per-person wealth equals the totals at year ${yr}`, () => {
      const snap = r.snapshotAtYear(yr);
      const sum = (f: (p: (typeof snap.persons)[number]) => number) => snap.persons.reduce((s, p) => s + f(p), 0);
      expect(sum((p) => p.buyerWealth)).toBeCloseTo(snap.buyerWealth, 2);
      expect(sum((p) => p.renterWealth)).toBeCloseTo(snap.renterWealth, 2);
      expect(sum((p) => p.buyAdvantage)).toBeCloseTo(snap.buyAdvantage, 2);
    });
  }

  it("normalizes shares that don't sum to 1 (no 1.2x inflation of per-person totals)", () => {
    const bad = assumptions({
      persons: [person({ ownershipShare: 0.6 }), person({ ownershipShare: 0.6 })], // sums to 1.2
    });
    const snap = calcAll(scenario(), bad).snapshotAtYear(10);
    const sumBuyer = snap.persons.reduce((s, p) => s + p.buyerWealth, 0);
    expect(sumBuyer).toBeCloseTo(snap.buyerWealth, 2);
    expect(snap.persons[0].ownershipShare).toBeCloseTo(0.5, 9);
  });
});

describe("depreciation, rental income tax, and the occupancy-split sale exclusion", () => {
  const a = assumptions();

  it("a pure rental pays far more capital-gains tax on sale than a primary residence", () => {
    const big = { homePrice: 2_000_000, downPayment: 400_000, grossMonthlyRental: 5000 };
    const residence = calcAll(scenario({ ...big, ownerOccupiedFraction: 1 }), a).snapshotAtYear(30);
    const rental = calcAll(scenario({ ...big, ownerOccupiedFraction: 0 }), a).snapshotAtYear(30);
    expect(rental.capitalGainsTaxOnSale).toBeGreaterThan(residence.capitalGainsTaxOnSale);
  });

  it("land fraction is irrelevant when there is no rented portion", () => {
    const lowLand = calcAll(scenario({ grossMonthlyRental: 0 }), assumptions({ landFraction: 0.2 }));
    const highLand = calcAll(scenario({ grossMonthlyRental: 0 }), assumptions({ landFraction: 0.9 }));
    expect(lowLand.snapshotAtYear(15).buyerWealth).toBeCloseTo(highLand.snapshotAtYear(15).buyerWealth, 6);
  });

  it("collecting rent raises buyer wealth even net of the new rental income tax", () => {
    const noRent = calcAll(scenario({ grossMonthlyRental: 0, ownerOccupiedFraction: 0 }), a).snapshotAtYear(10);
    const withRent = calcAll(scenario({ grossMonthlyRental: 5000, ownerOccupiedFraction: 0 }), a).snapshotAtYear(10);
    expect(withRent.buyerWealth).toBeGreaterThan(noRent.buyerWealth);
  });

  it("more depreciable building (less land) shelters rental income, lowering rental tax drag", () => {
    // Compare the after-tax reinvested rental directly via the buyer trace term, isolating
    // the depreciation shelter from the sale/recapture effects.
    const s = scenario({ grossMonthlyRental: 6000, ownerOccupiedFraction: 0 });
    const rentalTerm = (landFraction: number) => {
      const snap = calcAll(s, assumptions({ landFraction })).snapshotAtYear(10);
      return snap.buyerWealthTraced.terms.find((t) => t.label.startsWith("Rental Income"))!.value;
    };
    expect(rentalTerm(0.2)).toBeGreaterThan(rentalTerm(0.8)); // more building -> more shelter -> more kept
  });

  it("end-to-end sale capital-gains tax matches a hand calculation (mixed-use)", () => {
    // homePrice 1M, 3%/yr, yr10 -> homeVal 1,343,916.38, gain 343,916.38; single, 24% marginal, 15% cap-gains
    // landFraction 0.4 -> building 600k; ownerOcc 0.5 -> rented 0.5 -> depreciableBase 300k; cumDep(10)=109,090.91
    // recapture 109,090.91*0.24 + ownerOcc max(0, 171,958.19-250,000)=0 + rented 171,958.19*0.15
    const a = assumptions({ homeAppreciation: 0.03, landFraction: 0.4, persons: [person({ marginalTaxRate: 0.24, capitalGainsTaxRate: 0.15 })] });
    const s = scenario({ homePrice: 1_000_000, grossMonthlyRental: 0, ownerOccupiedFraction: 0.5 });
    const tax = calcAll(s, a).snapshotAtYear(10).capitalGainsTaxOnSale;
    expect(tax).toBeCloseTo(109090.91 * 0.24 + 171958.19 * 0.15, 0);
  });

  it("end-to-end sale capital-gains tax matches a hand calculation (pure rental)", () => {
    // ownerOcc 0 -> rented 1 -> depreciableBase 600k; cumDep(10)=218,181.82; no exclusion
    // recapture 218,181.82*0.24 + rented 343,916.38*0.15
    const a = assumptions({ homeAppreciation: 0.03, landFraction: 0.4, persons: [person({ marginalTaxRate: 0.24, capitalGainsTaxRate: 0.15 })] });
    const s = scenario({ homePrice: 1_000_000, grossMonthlyRental: 0, ownerOccupiedFraction: 0 });
    const tax = calcAll(s, a).snapshotAtYear(10).capitalGainsTaxOnSale;
    expect(tax).toBeCloseTo(218181.82 * 0.24 + 343916.38 * 0.15, 0);
  });
});

describe("timing conventions (home/loan vs costs)", () => {
  const a = assumptions({ homeAppreciation: 0.03, costInflation: 0.03 });
  const s = scenario();
  const r = calcAll(s, a);

  it("home appreciates from purchase (^yr) while costs start at base (^(yr-1))", () => {
    const s1 = r.snapshotAtYear(1);
    expect(s1.homeVal).toBeCloseTo(1_000_000 * 1.03, 2); // a full year of appreciation
    const propTax1 = s1.costBreakdown.find((c) => c.label === "Property Tax")!.value;
    expect(propTax1).toBeCloseTo((1_000_000 * 0.01) / 12, 2); // base, no inflation in year 1

    const s2 = r.snapshotAtYear(2);
    expect(s2.homeVal).toBeCloseTo(1_000_000 * 1.03 ** 2, 2);
    const propTax2 = s2.costBreakdown.find((c) => c.label === "Property Tax")!.value;
    expect(propTax2).toBeCloseTo(((1_000_000 * 0.01) / 12) * 1.03, 2); // inflates from year 2
  });

  it("home value and remaining loan are both end-of-year, so equity is self-consistent", () => {
    for (const yr of [1, 5, 10, 30]) {
      const snap = r.snapshotAtYear(yr);
      const expectedHome = s.homePrice * (1 + a.homeAppreciation) ** yr;
      expect(snap.homeVal).toBeCloseTo(expectedHome, 2);
      expect(snap.equity).toBeCloseTo(expectedHome * (1 - a.sellerClosingRate) - snap.remLoan, 2);
    }
    expect(r.snapshotAtYear(30).remLoan).toBeCloseTo(0, 2); // fully amortized at term
  });
});

describe("engine robustness with adversarial inputs", () => {
  it("negative down payment (loan exceeds price) stays finite", () => {
    expectAllFinite(calcAll(scenario({ downPayment: -50_000 }), assumptions()).snapshotAtYear(10), "negDown");
  });

  it("zero loan term yields zero mortgage and no Infinity", () => {
    const r = calcAll(scenario(), assumptions({ loanTermYears: 0 }));
    expect(r.mortgage).toBe(0);
    expectAllFinite(r.snapshotAtYear(10), "zeroTerm");
  });

  it("home value is floored at 0 when appreciation <= -100%", () => {
    const r = calcAll(scenario(), assumptions({ homeAppreciation: -1 }));
    expect(r.snapshotAtYear(5).homeVal).toBe(0);
    expectAllFinite(r.snapshotAtYear(5), "wipeout");
  });

  it("down payment exceeding price (effective cash purchase) stays finite", () => {
    expectAllFinite(calcAll(scenario({ downPayment: 1_200_000 }), assumptions()).snapshotAtYear(10), "cash");
  });
});

describe("mortgage stops at loan payoff (loan term shorter than horizon)", () => {
  const a = assumptions({ loanTermYears: 15, investmentReturn: 0.08 });
  const s = scenario({ homePrice: 1_000_000, downPayment: 250_000 }); // 25% down -> no PMI
  const r = calcAll(s, a);
  const mortCost = (yr: number) => r.snapshotAtYear(yr).costBreakdown.find((c) => c.label === "Mortgage")!.value;
  const mortSav = (yr: number) =>
    r.snapshotAtYear(yr).renterWealthTraced.terms.find((t) => t.label.startsWith("Mortgage Savings"))!.value;

  it("charges the mortgage through the loan term, then drops it to 0", () => {
    expect(mortCost(15)).toBeGreaterThan(0);
    expect(mortCost(16)).toBe(0);
    expect(mortCost(30)).toBe(0);
  });

  it("buyer monthly cost falls the year after payoff", () => {
    expect(r.snapshotAtYear(16).buyerMonthly).toBeLessThan(r.snapshotAtYear(15).buyerMonthly);
  });

  it("renter stops investing the mortgage-equivalent after payoff (pot only compounds)", () => {
    // pre-payoff a new contribution is added each year, so the ratio exceeds (1+return)
    expect(mortSav(10) / mortSav(9)).toBeGreaterThan(1.08 + 1e-9);
    // post-payoff there is no mortgage to save, so the pot just grows at the return
    expect(mortSav(16) / mortSav(15)).toBeCloseTo(1.08, 6);
    expect(mortSav(20) / mortSav(19)).toBeCloseTo(1.08, 6);
  });
});

describe("MA residential exemption + per-scenario property tax rate", () => {
  const propTax = (s: Parameters<typeof scenario>[0], aOver: Parameters<typeof assumptions>[0] = {}) =>
    calcAll(scenario(s), assumptions(aOver)).snapshotAtYear(1).costBreakdown.find((c) => c.label === "Property Tax")!.value;

  it("reduces property tax for owner-occupants by the exemption", () => {
    expect(propTax({ homePrice: 1_000_000, ownerOccupiedFraction: 1 }, { residentialExemption: 0 }))
      .toBeCloseTo((1_000_000 * 0.01) / 12, 4);
    expect(propTax({ homePrice: 1_000_000, ownerOccupiedFraction: 1 }, { residentialExemption: 417_000 }))
      .toBeCloseTo(((1_000_000 - 417_000) * 0.01) / 12, 4);
  });

  it("does NOT apply the exemption to a pure investment property (occ=0)", () => {
    expect(propTax({ homePrice: 1_000_000, ownerOccupiedFraction: 0 }, { residentialExemption: 417_000 }))
      .toBeCloseTo((1_000_000 * 0.01) / 12, 4); // full tax, no exemption
  });

  it("honors a per-scenario property-tax rate override", () => {
    expect(propTax({ homePrice: 1_000_000, propertyTaxRate: 0.00667 }, { propertyTaxRate: 0.01 }))
      .toBeCloseTo((1_000_000 * 0.00667) / 12, 4);
  });

  it("the exemption raises the buying advantage (owning is cheaper)", () => {
    const adv = (e: number) =>
      calcAll(scenario({ ownerOccupiedFraction: 1 }), assumptions({ residentialExemption: e })).snapshotAtYear(10).buyAdvantage;
    expect(adv(417_000)).toBeGreaterThan(adv(0));
  });
});

describe("configurable horizon past the loan term", () => {
  it("produces finite, sensible snapshots beyond year 30", () => {
    const r = calcAll(scenario(), assumptions({ horizonYears: 40 }));
    expectAllFinite(r.snapshotAtYear(40), "yr40");
    // 30-year loan is paid off by year 40, so mortgage-interest tax savings have stopped
    expect(r.snapshotAtYear(40).annualTaxSavings).toBe(0);
    // the home keeps appreciating, so equity at 40 exceeds equity at 30
    expect(r.snapshotAtYear(40).equity).toBeGreaterThan(r.snapshotAtYear(30).equity);
  });
});
