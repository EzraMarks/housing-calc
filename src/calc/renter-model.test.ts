import { describe, it, expect } from "vitest";
import { calcAll } from "./snapshot";
import { assumptions, scenario, person } from "./test-helpers";

// PIN: the renter side models rent as a WITHDRAWAL from the invested portfolio —
// rent is subtracted from both the pre-tax wealth AND the nominal cost basis.
// The audit verified this is internally consistent; an independent year-by-year
// simulation must reproduce it to the penny. Do NOT "fix" this by removing rent
// from the cost basis — that would overstate capital-gains tax. (See audit notes.)

describe("renter portfolio model — rent paid out of the portfolio", () => {
  // 20% down -> no PMI, single owner -> clean simulation
  const a = assumptions({ persons: [person({ capitalGainsTaxRate: 0.15 })] });
  const s = scenario({ homePrice: 1_000_000, downPayment: 200_000, grossMonthlyRental: 0 });
  const r = calcAll(s, a);

  const effectiveMax = Math.max(a.maxDownPayment, s.downPayment);
  const renterLump = effectiveMax + r.closing;
  const mortgageAnnual = r.mortgage * 12;
  const costAnnual0 = r.varCosts * 12;
  const rentAnnual0 = a.currentMonthlyRent * 12;

  for (const yr of [1, 5, 10, 30]) {
    it(`pre-tax wealth and cost basis match a year-by-year simulation at year ${yr}`, () => {
      let portfolio = renterLump; // grows from year 0
      let basis = renterLump;     // nominal contributions
      for (let y = 1; y <= yr; y++) {
        const cost = costAnnual0 * (1 + a.costInflation) ** (y - 1);
        const rent = rentAnnual0 * (1 + a.personalRentGrowth) ** (y - 1);
        const net = mortgageAnnual + cost - rent; // no PMI in this scenario
        portfolio = portfolio * (1 + a.investmentReturn) + net;
        basis = basis + net;
      }
      const snap = r.snapshotAtYear(yr);
      // pre-tax wealth = after-tax renter wealth + the investment cap-gains tax that was deducted
      const preTax = snap.renterWealth + snap.investmentCapGainsTax;
      expect(portfolio).toBeCloseTo(preTax, 1);

      // And the cap-gains tax is consistent with the simulated (rent-reduced) cost basis.
      const gains = Math.max(0, portfolio - basis);
      expect(snap.investmentCapGainsTax).toBeCloseTo(gains * 0.15, 1);
    });
  }
});

// PIN: post-payoff symmetry. When the analysis horizon runs past the loan term, the
// renter STOPS investing the mortgage-equivalent at payoff (there is no longer a mortgage
// payment to "save") and the accumulated pot simply compounds. This is the regime where a
// post-payoff bug would hide (e.g. investing a phantom mortgage forever, or mis-compounding
// the pot). The closed-form engine must still match a year-by-year simulation past payoff.
describe("renter portfolio model — past the loan term (mortgage stops)", () => {
  const a = assumptions({ horizonYears: 45, persons: [person({ capitalGainsTaxRate: 0.15 })] });
  const s = scenario({ homePrice: 1_000_000, downPayment: 200_000, grossMonthlyRental: 0 });
  const r = calcAll(s, a);

  const effectiveMax = Math.max(a.maxDownPayment, s.downPayment);
  const renterLump = effectiveMax + r.closing;
  const mortgageAnnual = r.mortgage * 12;
  const costAnnual0 = r.varCosts * 12;
  const rentAnnual0 = a.currentMonthlyRent * 12;

  for (const yr of [35, 40, 45]) {
    it(`pre-tax wealth and cost basis match a simulation at year ${yr} (post-payoff)`, () => {
      let portfolio = renterLump;
      let basis = renterLump;
      for (let y = 1; y <= yr; y++) {
        const mort = y <= a.loanTermYears ? mortgageAnnual : 0; // mortgage stops at payoff
        const cost = costAnnual0 * (1 + a.costInflation) ** (y - 1);
        const rent = rentAnnual0 * (1 + a.personalRentGrowth) ** (y - 1);
        const net = mort + cost - rent;
        portfolio = portfolio * (1 + a.investmentReturn) + net;
        basis = basis + net;
      }
      const snap = r.snapshotAtYear(yr);
      const preTax = snap.renterWealth + snap.investmentCapGainsTax;
      expect(portfolio).toBeCloseTo(preTax, 1);
      const gains = Math.max(0, portfolio - basis);
      expect(snap.investmentCapGainsTax).toBeCloseTo(gains * 0.15, 1);
    });
  }
});
