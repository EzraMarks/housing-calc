import { describe, it, expect } from "vitest";
import { calcAll } from "./snapshot";
import { calcExit } from "./exit";
import { assumptions, scenario, person } from "./test-helpers";
import type { ExitConfig } from "../types";

// Regression for the critical exit-instant index bug: at the moment of exit
// (dy = 0) the post-exit tax-savings / PMI-savings schedules have accumulated
// NOTHING, so a remaining owner's wealth must reduce to:
//   equity * newShare + their pre-exit invested savings - home cap-gains tax
// The bug returned the FULL ~25-year accumulated FV at dy=0, inflating this by
// hundreds of thousands of dollars.

describe("exit continuity at the moment of exit (dy = 0)", () => {
  const a = assumptions({
    persons: [
      person({ name: "A", ownershipShare: 0.5 }),
      person({ name: "B", ownershipShare: 0.5 }),
    ],
  });
  const s = scenario({ homePrice: 1_000_000, downPayment: 200_000, grossMonthlyRental: 0 });
  const ec: ExitConfig = {
    scenarioIndex: 0,
    exitYear: 5,
    departingPersonIndex: 0,
    mechanism: "buyout",
    funding: "refinance",
    replacementRent: 0,
    refiRate: 0.06,
    refiTermYears: 25,
  };

  const base = calcAll(s, a);
  const exit = calcExit(s, a, ec);
  const exitSnap = exit.snapshotAtYear(ec.exitYear)!;

  it("remaining owner's wealth excludes any post-exit accumulation at the exit instant", () => {
    // Remaining owner is original index 1; new share = 0.5 / (1 - 0.5) = 1.0
    const newShare = exit.remainingOwners[0].ownershipShare;
    expect(newShare).toBeCloseTo(1.0, 9);

    const baseSavings = base.snapshotAtYear(ec.exitYear).persons[1].investedSavingsFV;

    // home gain (159k for this scenario) is under the $250k exclusion -> no tax
    const homeGain = exitSnap.homeVal - s.homePrice;
    expect(homeGain * newShare).toBeLessThan(250_000);

    const expected = exitSnap.equity * newShare + baseSavings; // home cap-gains tax = 0
    expect(exitSnap.remainingPersons[0].wealth).toBeCloseTo(expected, 2);
  });

  it("does not inject a spurious six-figure future value at the exit instant", () => {
    // Sanity backstop independent of the exact formula: the remaining owner cannot
    // be worth dramatically more than the entire home plus their savings at exit.
    const ceiling = exitSnap.homeVal + base.snapshotAtYear(ec.exitYear).persons[1].investedSavingsFV;
    expect(exitSnap.remainingPersons[0].wealth).toBeLessThan(ceiling);
  });
});

describe("exit edge cases", () => {
  it("marks the exit infeasible when the departing owner holds ~100%", () => {
    const a = assumptions({
      persons: [person({ name: "A", ownershipShare: 1.0 }), person({ name: "B", ownershipShare: 0.0 })],
    });
    const ec: ExitConfig = {
      scenarioIndex: 0, exitYear: 5, departingPersonIndex: 0,
      mechanism: "buyout", funding: "refinance", replacementRent: 0, refiRate: 0.06, refiTermYears: 25,
    };
    const exit = calcExit(scenario(), a, ec);
    expect(exit.feasible).toBe(false);
    expect(exit.warnings.length).toBeGreaterThan(0);
    expect(exit.snapshotAtYear(5)).toBeNull();
    // remaining owner shares must stay finite (no Infinity from /0)
    for (const o of exit.remainingOwners) expect(Number.isFinite(o.ownershipShare)).toBe(true);
  });

  it("warns when a cash buyout exceeds remaining owners' savings", () => {
    const a = assumptions({
      maxDownPayment: 200_000, // no leftover cash invested -> tiny savings at year 1
      persons: [person({ name: "A", ownershipShare: 0.5 }), person({ name: "B", ownershipShare: 0.5 })],
    });
    const ec: ExitConfig = {
      scenarioIndex: 0, exitYear: 1, departingPersonIndex: 0,
      mechanism: "buyout", funding: "cash", replacementRent: 0, refiRate: 0.06, refiTermYears: 29,
    };
    const exit = calcExit(scenario(), a, ec);
    expect(exit.feasible).toBe(true);
    expect(exit.warnings.some((w) => /cash buyout/i.test(w))).toBe(true);
  });

  it("covers the full refinance term in post-exit schedules (no silent truncation)", () => {
    const a = assumptions({
      persons: [person({ name: "A", ownershipShare: 0.5 }), person({ name: "B", ownershipShare: 0.5 })],
    });
    const ec: ExitConfig = {
      scenarioIndex: 0, exitYear: 5, departingPersonIndex: 0,
      mechanism: "buyout", funding: "refinance", replacementRent: 0, refiRate: 0.06, refiTermYears: 30,
    };
    const exit = calcExit(scenario(), a, ec);
    // dy = 30 (year 35) is past the old 30-year cap; must still produce a finite snapshot
    const deep = exit.snapshotAtYear(35);
    expect(deep).not.toBeNull();
    expect(Number.isFinite(deep!.remainingWealth)).toBe(true);
  });

  it("floors home value at 0 in exit scenarios when appreciation < -100%", () => {
    const a = assumptions({
      persons: [person({ ownershipShare: 0.5 }), person({ ownershipShare: 0.5 })],
      homeAppreciation: -1.5,
    });
    const ec: ExitConfig = {
      scenarioIndex: 0, exitYear: 3, departingPersonIndex: 0,
      mechanism: "buyout", funding: "refinance", replacementRent: 0, refiRate: 0.06, refiTermYears: 25,
    };
    const snap = calcExit(scenario(), a, ec).snapshotAtYear(5)!;
    expect(snap.homeVal).toBe(0);
    expect(Number.isFinite(snap.equity)).toBe(true);
  });

  it("post-exit rental income grows continuously (no one-year lag) for a replacement tenant", () => {
    // Zero operating costs + cash funding (no PMI) so monthly rental = newMortgage - remainingMonthly.
    const a = assumptions({
      costInflation: 0, propertyTaxRate: 0, insuranceRate: 0, repairRate: 0, tenantRentGrowth: 0.03,
      persons: [person({ ownershipShare: 0.5 }), person({ ownershipShare: 0.5 })],
    });
    const s = scenario({ homePrice: 1_000_000, downPayment: 250_000, grossMonthlyRental: 4000, ownerOccupiedFraction: 0.5 });
    const ec: ExitConfig = {
      scenarioIndex: 0, exitYear: 5, departingPersonIndex: 0,
      mechanism: "replacement-tenant", funding: "cash", replacementRent: 1000, refiRate: 0.06, refiTermYears: 25,
    };
    const er = calcExit(s, a, ec);
    const adj = (yr: number) => er.newMortgage - er.snapshotAtYear(yr)!.remainingMonthly;
    // consecutive years must grow at exactly (1 + tenantRentGrowth); the old code lagged the
    // replacement-rent portion, breaking this ratio.
    expect(adj(ec.exitYear + 1) / adj(ec.exitYear)).toBeCloseTo(1.03, 4);
    expect(adj(ec.exitYear + 2) / adj(ec.exitYear + 1)).toBeCloseTo(1.03, 4);
  });

  it("per-person remaining wealth sums to remainingWealth (unequal shares)", () => {
    const a = assumptions({
      persons: [
        person({ name: "A", ownershipShare: 0.3 }),
        person({ name: "B", ownershipShare: 0.5 }),
        person({ name: "C", ownershipShare: 0.2 }),
      ],
    });
    const ec: ExitConfig = {
      scenarioIndex: 0, exitYear: 5, departingPersonIndex: 1,
      mechanism: "buyout", funding: "refinance", replacementRent: 0, refiRate: 0.06, refiTermYears: 25,
    };
    const er = calcExit(scenario({ grossMonthlyRental: 3000 }), a, ec);
    for (const yr of [5, 10, 30]) {
      const snap = er.snapshotAtYear(yr)!;
      const sum = snap.remainingPersons.reduce((acc, p) => acc + p.wealth, 0);
      expect(sum).toBeCloseTo(snap.remainingWealth, 2);
    }
  });
});
