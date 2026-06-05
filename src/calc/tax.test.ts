import { describe, it, expect } from "vitest";
import { saleCapitalGainsTax } from "./formulas";

describe("saleCapitalGainsTax — Section 121 exclusion, occupancy split, depreciation recapture", () => {
  const base = {
    ownerOccupiedFraction: 1,
    exclusion: 250000,
    capitalGainsRate: 0.15,
    marginalRate: 0.32,
  };

  it("pure primary residence with gain under the exclusion pays nothing", () => {
    expect(saleCapitalGainsTax({ ...base, apprecGain: 200000, accumulatedDepreciation: 0 })).toBe(0);
  });

  it("pure primary residence taxes only the gain above the exclusion", () => {
    expect(saleCapitalGainsTax({ ...base, apprecGain: 400000, accumulatedDepreciation: 0 }))
      .toBeCloseTo((400000 - 250000) * 0.15, 6);
  });

  it("pure rental gets no exclusion and recaptures depreciation at 25%", () => {
    // ownerOccupied 0 -> all appreciation is rented; 90,909 depreciation recaptured at min(32%,25%)
    const tax = saleCapitalGainsTax({
      ...base, ownerOccupiedFraction: 0, apprecGain: 344000, accumulatedDepreciation: 90909,
    });
    expect(tax).toBeCloseTo(90909 * 0.25 + 344000 * 0.15, 4);
  });

  it("mixed-use splits: owner-occupied half sheltered, rented half taxed + recapture", () => {
    const tax = saleCapitalGainsTax({
      ...base, ownerOccupiedFraction: 0.5, apprecGain: 344000, accumulatedDepreciation: 90909,
    });
    // recapture 90909*0.25 + ownerOcc max(0,172000-250000)=0 + rented 172000*0.15
    expect(tax).toBeCloseTo(90909 * 0.25 + 0 + 172000 * 0.15, 4);
  });

  it("recapture is bounded by the total gain (depreciation below a depressed price)", () => {
    // home fell: apprecGain -50k, but depreciation lowered basis by 90,909 -> total gain 40,909
    const tax = saleCapitalGainsTax({
      ...base, ownerOccupiedFraction: 0, apprecGain: -50000, accumulatedDepreciation: 90909,
    });
    // recapture = min(90909, max(0,-50000+90909)) = 40909; rented appreciation gain is negative -> 0
    expect(tax).toBeCloseTo(40909 * 0.25, 4);
  });

  it("caps the recapture rate at 25% even for high earners", () => {
    const tax = saleCapitalGainsTax({
      ...base, ownerOccupiedFraction: 0, marginalRate: 0.37, apprecGain: 0, accumulatedDepreciation: 100000,
    });
    expect(tax).toBeCloseTo(100000 * 0.25, 6);
  });
});
