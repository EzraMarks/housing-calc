// Public API — re-exports everything the app needs from the calc engine
export { calcAll } from "./snapshot";
export { calcExit } from "./exit";
export { calcWithRanges } from "./ranges";
export type { RangedResult } from "./ranges";
export { STANDARD_DEDUCTION, pmtCalc, remainingBalance, fvConstantAnnuity, fvGrowingAnnuity, calcAnnualTaxSavings } from "./formulas";
export type { Traced, TracedTerm } from "./traced";
