import type { Scenario, Assumptions, CalcResult } from "../types";
import { calcAll } from "./snapshot";

// ============================================================
// SENSITIVITY RANGE BANDS
// ============================================================

/**
 * For each assumption, does a HIGHER value help or hurt the buying case?
 * "buying" = higher value helps buying (pessimistic uses low end)
 * "renting" = higher value helps renting (pessimistic uses high end)
 */
const BUYING_DIRECTION: Record<string, "buying" | "renting"> = {
  homeAppreciation: "buying",     // more appreciation → more equity
  tenantRentGrowth: "buying",     // tenants pay more → more rental income offset
  personalRentGrowth: "buying",   // your rent rising faster → renting looks worse
  investmentReturn: "renting",    // better stock returns → renting more attractive
  costInflation: "renting",       // faster cost growth → owning more expensive
};

export interface RangedResult {
  base: CalcResult;
  low: CalcResult | null;   // pessimistic for buying
  high: CalcResult | null;  // optimistic for buying
}

/**
 * Compute base, pessimistic, and optimistic scenarios.
 *
 * For each assumption with a ± range:
 * - Pessimistic (worst for buying): assumptions that help buying use their LOW end,
 *   assumptions that help renting use their HIGH end.
 * - Optimistic (best for buying): the reverse.
 *
 * Returns null for low/high when no ranges are set.
 */
export function calcWithRanges(s: Scenario, a: Assumptions): RangedResult {
  const base = calcAll(s, a);
  const ranges = a.ranges;

  if (!ranges || Object.keys(ranges).length === 0) {
    return { base, low: null, high: null };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pessimistic: any = { ...a, ranges: undefined };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const optimistic: any = { ...a, ranges: undefined };

  // Keep perturbed growth rates within a plausible band so a large ± can't
  // produce an absurd scenario (e.g. -100%/yr or +1000%/yr) the user reads as a projection.
  const clampRate = (v: number) => Math.max(-0.5, Math.min(0.5, v));

  for (const [key, delta] of Object.entries(ranges)) {
    if (!delta || !(key in a)) continue;
    const dir = BUYING_DIRECTION[key];
    if (!dir) continue; // skip assumptions we don't have direction info for

    const baseVal = pessimistic[key] as number;
    if (dir === "buying") {
      // Higher helps buying → pessimistic = low, optimistic = high
      pessimistic[key] = clampRate(baseVal - delta);
      optimistic[key] = clampRate(baseVal + delta);
    } else {
      // Higher helps renting → pessimistic = high, optimistic = low
      pessimistic[key] = clampRate(baseVal + delta);
      optimistic[key] = clampRate(baseVal - delta);
    }
  }

  return {
    base,
    low: calcAll(s, pessimistic),
    high: calcAll(s, optimistic),
  };
}
