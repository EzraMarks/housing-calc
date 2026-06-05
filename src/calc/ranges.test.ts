import { describe, it, expect } from "vitest";
import { calcWithRanges } from "./ranges";
import { assumptions, scenario } from "./test-helpers";

describe("sensitivity ranges — direction and clamping", () => {
  const s = scenario({ grossMonthlyRental: 3000 });

  it("returns null bands when no ranges are set", () => {
    const rr = calcWithRanges(s, assumptions());
    expect(rr.low).toBeNull();
    expect(rr.high).toBeNull();
  });

  it("higher home appreciation helps buying (low band < base < high band)", () => {
    const rr = calcWithRanges(s, assumptions({ homeAppreciation: 0.03, ranges: { homeAppreciation: 0.02 } }));
    const at = (r: typeof rr.base | null) => r!.snapshotAtYear(10).buyAdvantage;
    expect(at(rr.low)).toBeLessThan(at(rr.base));
    expect(at(rr.high)).toBeGreaterThan(at(rr.base));
  });

  it("higher investment return helps renting (pessimistic-for-buying uses the HIGH end)", () => {
    const rr = calcWithRanges(s, assumptions({ investmentReturn: 0.08, ranges: { investmentReturn: 0.03 } }));
    const at = (r: typeof rr.base | null) => r!.snapshotAtYear(10).buyAdvantage;
    expect(at(rr.low)).toBeLessThan(at(rr.base));
    expect(at(rr.high)).toBeGreaterThan(at(rr.base));
  });

  it("stays finite and ordered even with an absurd delta (clamped band)", () => {
    const rr = calcWithRanges(s, assumptions({ homeAppreciation: 0.03, ranges: { homeAppreciation: 5 } }));
    const lo = rr.low!.snapshotAtYear(30).buyAdvantage;
    const hi = rr.high!.snapshotAtYear(30).buyAdvantage;
    expect(Number.isFinite(lo)).toBe(true);
    expect(Number.isFinite(hi)).toBe(true);
    expect(hi).toBeGreaterThan(lo);
  });
});
