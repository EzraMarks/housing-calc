import type { Scenario, Assumptions, ExitConfig, ExitCalcResult, ExitSnapshot, ExitPersonSnapshot, Person } from "../types";
import { pmtCalc, remainingBalance, fvGrowingAnnuity, interestInYear, pmiDropoffMonth, geometricSum, normalizePersons, saleCapitalGainsTax } from "./formulas";
import { computeSchedules, scheduleAt } from "./schedules";
import { calcAll } from "./snapshot";

// ============================================================
// EXIT SCENARIO CALCULATION
// ============================================================

export function calcExit(s: Scenario, a: Assumptions, ec: ExitConfig): ExitCalcResult {
  const base = calcAll(s, a);
  const exitSnap = base.snapshotAtYear(ec.exitYear);
  const persons = normalizePersons(a.persons);
  const departing = persons[ec.departingPersonIndex];
  const dShare = departing.ownershipShare;
  const warnings: string[] = [];

  // A departing owner holding ~100% leaves no remaining stake to rescale onto;
  // guard the division so shares never blow up to Infinity.
  const remainingShareTotal = 1 - dShare;
  const feasible = remainingShareTotal > 1e-9;
  if (!feasible) warnings.push("Cannot model the exit of an owner holding ~100% of the property.");
  const rescaleDenom = feasible ? remainingShareTotal : 1;

  // --- Occupancy & depreciation (same property characteristics as the base calc) ---
  const ownerOccupiedFraction = Math.max(0, Math.min(1, s.ownerOccupiedFraction ?? 1));
  const rentedFraction = 1 - ownerOccupiedFraction;
  const landFraction = Math.max(0, Math.min(1, s.landFraction ?? a.landFraction));
  const depreciableBase = s.homePrice * (1 - landFraction) * rentedFraction;
  // Renovation: home appreciates from the after-renovation value; cost basis = price + reno
  // (mirrors snapshot.ts). The loan is unchanged — renovation is paid in cash, not financed.
  const reno = Math.max(0, s.renovationCost ?? 0);
  // No renovation ⇒ no value bump, even if a stale valueAfterRenovation lingers in the data.
  const arv = reno > 0 ? (s.valueAfterRenovation ?? (s.homePrice + reno)) : s.homePrice;
  const costBasis = s.homePrice + reno;
  const annualDepreciation = depreciableBase / 27.5;
  const cumDepAt = (yr: number) => Math.min(depreciableBase, annualDepreciation * yr);
  // Property tax: per-scenario rate override + owner-occupant residential exemption
  const propTaxRate = s.propertyTaxRate ?? a.propertyTaxRate;
  const exemption = ownerOccupiedFraction > 0 ? (s.residentialExemption ?? a.residentialExemption) : 0;
  const annualPropTax = Math.max(0, s.homePrice - exemption) * propTaxRate;

  // --- Buyout ---
  const homeValAtExit = exitSnap.homeVal;
  const remLoanAtExit = exitSnap.remLoan;
  const buyoutPrice = (homeValAtExit - remLoanAtExit) * dShare;

  // Capital gains tax on the departing person's share: Section 121 exclusion on their
  // owner-occupied portion, capital gains on the rented portion, plus depreciation recapture.
  const homeGainAtExit = homeValAtExit - costBasis;
  const capitalGainsTaxOnExit = saleCapitalGainsTax({
    apprecGain: homeGainAtExit * dShare,
    accumulatedDepreciation: cumDepAt(ec.exitYear) * dShare,
    ownerOccupiedFraction,
    exclusion: departing.filingStatus === "married" ? 500000 : 250000,
    capitalGainsRate: departing.capitalGainsTaxRate,
    marginalRate: departing.marginalTaxRate,
  });
  const netBuyoutCash = buyoutPrice - capitalGainsTaxOnExit;

  // --- Remaining owners ---
  const remainingOwners: Person[] = persons
    .filter((_, i) => i !== ec.departingPersonIndex)
    .map((p) => ({ ...p, ownershipShare: p.ownershipShare / rescaleDenom }));

  // --- Post-exit loan ---
  const inv = a.investmentReturn;
  let postExitLoan: number;
  let postExitMortgage: number;
  let postExitRate: number;
  let postExitTermYears: number;
  let postExitHasPMI: boolean;

  if (ec.funding === "refinance") {
    postExitLoan = remLoanAtExit + buyoutPrice;
    postExitRate = ec.refiRate;
    postExitTermYears = ec.refiTermYears;
    postExitMortgage = postExitLoan > 0 && postExitTermYears > 0 ? pmtCalc(postExitRate, postExitTermYears, postExitLoan) : 0;
    postExitHasPMI = postExitLoan > 0.8 * homeValAtExit;
  } else {
    postExitLoan = remLoanAtExit;
    postExitRate = a.interestRate;
    const origTermRemaining = a.loanTermYears - ec.exitYear;
    postExitTermYears = origTermRemaining;
    postExitMortgage = origTermRemaining > 0 ? base.mortgage : 0;
    postExitHasPMI = false;
  }

  const postExitPmiMonthly = postExitHasPMI ? (a.pmiRate * postExitLoan / 12) : 0;
  const pmiTarget = 0.8 * homeValAtExit;
  const postExitPmiDropMonth = postExitHasPMI && postExitMortgage > 0
    ? pmiDropoffMonth(postExitRate, postExitMortgage, postExitLoan, pmiTarget) : 0;

  // --- Remaining owners' initial savings (post-buyout) ---
  const remainingSavings: number[] = [];
  let ri = 0;
  for (let i = 0; i < persons.length; i++) {
    if (i === ec.departingPersonIndex) continue;
    const pSnap = exitSnap.persons[i];
    let savings = pSnap.investedSavingsFV;
    if (ec.funding === "cash") {
      savings -= buyoutPrice * remainingOwners[ri].ownershipShare;
    }
    remainingSavings.push(savings);
    ri++;
  }

  // A cash buyout that exceeds a remaining owner's accumulated savings means they
  // can't actually fund their share without borrowing — flag it.
  if (ec.funding === "cash" && remainingSavings.some((v) => v < 0)) {
    warnings.push("Cash buyout exceeds some remaining owners' savings at exit — they would need to borrow.");
  }

  // --- Post-exit rental income (the remaining owners collect all of it) ---
  // Levels are taken at the exit year; the schedule grows them and applies depreciation
  // (continuing from the exit year) and ordinary income tax, like the base calc.
  const baseRentalAtExit = s.grossMonthlyRental * a.rentalIncomeFactor * (1 + a.tenantRentGrowth) ** (ec.exitYear - 1);
  const replacementRentAtExit = ec.mechanism === "replacement-tenant"
    ? ec.replacementRent * a.rentalIncomeFactor : 0;
  const totalRentalAtExit = baseRentalAtExit + replacementRentAtExit;

  // --- Precompute post-exit tax savings & after-tax rental income ---
  // Cover the FULL post-exit term (a refinance can run past year 30), not just the
  // 30-year display window, so later-year interest deductions aren't silently dropped.
  const maxPostYears = Math.max(postExitTermYears, a.horizonYears - ec.exitYear + 1);
  const origLoan = s.homePrice - s.downPayment;

  const postExitSchedules = computeSchedules({
    loan: postExitLoan,
    mortgage: postExitMortgage,
    interestRate: postExitRate,
    loanTermYears: postExitTermYears,
    annualPropTaxBase: annualPropTax,
    costInflation: a.costInflation,
    investmentReturn: inv,
    persons: remainingOwners,
    pmiMonthlyBase: postExitPmiMonthly,
    pmiDropMonth: postExitPmiDropMonth,
    maxYears: maxPostYears,
    propTaxYearOffset: ec.exitYear,
    // Grow from the exit-year level by one year at dy=1 so the schedule is continuous with
    // the base calc's rental at the handoff (the schedule's exponent is dy-1).
    rentalAnnualBase: totalRentalAtExit * (1 + a.tenantRentGrowth) * 12,
    tenantRentGrowth: a.tenantRentGrowth,
    depreciableBase,
    depreciationYearOffset: ec.exitYear,
    interestOverride: ec.funding === "cash"
      ? (dy) => {
          const absYr = ec.exitYear + dy;
          return absYr <= a.loanTermYears
            ? interestInYear(a.interestRate, base.mortgage, origLoan, absYr, a.loanTermYears) : 0;
        }
      : undefined,
  });
  const postExitTax = postExitSchedules.taxSavings;
  const postExitRental = postExitSchedules.rentalIncome;

  // --- Departing person's rent ---
  const departingRentAtExit = a.currentMonthlyRent * dShare * (1 + a.personalRentGrowth) ** (ec.exitYear - 1);

  // --- Snapshot closure ---
  const snapshotAtYear = (yr: number): ExitSnapshot | null => {
    if (!feasible || yr < ec.exitYear) return null;
    const dy = yr - ec.exitYear;

    const homeVal = Math.max(0, arv * (1 + a.homeAppreciation) ** yr); // appreciates from after-reno value; floor like snapshot.ts
    const saleProceeds = homeVal * (1 - a.sellerClosingRate);

    let remLoan: number;
    if (ec.funding === "refinance") {
      remLoan = dy === 0 ? postExitLoan
        : dy >= postExitTermYears ? 0
        : remainingBalance(postExitRate, postExitMortgage, postExitLoan, dy * 12);
    } else {
      remLoan = yr >= a.loanTermYears ? 0
        : remainingBalance(a.interestRate, base.mortgage, origLoan, yr * 12);
    }
    const equity = saleProceeds - remLoan;

    const pmiActive = postExitHasPMI && dy * 12 < postExitPmiDropMonth;
    const pmiMonthly = pmiActive ? postExitPmiMonthly : 0;

    // Monthly costs (yr-1 convention for growth)
    const inflationFactor = (1 + a.costInflation) ** (yr - 1);
    const taxAtYr = (annualPropTax / 12) * inflationFactor;
    const insAtYr = (s.homePrice * a.insuranceRate / 12) * inflationFactor;
    const repAtYr = (s.homePrice * a.repairRate / 12) * inflationFactor;
    // Monthly rental income at this year. Both tenants' rent levels are taken at the exit
    // year and grown by dy, which keeps the base tenant continuous with the pre-exit calc
    // and matches the per-person after-tax rental schedule (same exit-level base grown by dy).
    const adjRental = totalRentalAtExit * (1 + a.tenantRentGrowth) ** dy;
    // Mortgage payment stops once the post-exit loan is paid off
    const mortgagePaidOff = ec.funding === "refinance" ? dy >= postExitTermYears : yr >= a.loanTermYears;
    const postExitMortgageAtYr = mortgagePaidOff ? 0 : postExitMortgage;
    const remainingMonthly = postExitMortgageAtYr + pmiMonthly + taxAtYr + insAtYr + repAtYr - adjRental;

    // Capital gains on sale
    const homeGain = homeVal - costBasis;

    // Per remaining owner wealth. Post-exit rental income (after tax & depreciation) and
    // tax savings come from the per-person schedules; the eventual sale applies the
    // occupancy-split exclusion + depreciation recapture via the shared helper.
    const remainingPersons: ExitPersonSnapshot[] = remainingOwners.map((pr, p) => {
      const share = pr.ownershipShare;
      const savingsGrown = remainingSavings[p] * (1 + inv) ** dy;
      const taxSavFV = scheduleAt(postExitTax.perPerson[p].fv, dy);
      const rentalFV = scheduleAt(postExitRental.perPerson[p].fv, dy);        // after-tax, share-weighted
      const pHomeCapGainsTax = saleCapitalGainsTax({
        apprecGain: homeGain * share,
        accumulatedDepreciation: cumDepAt(yr) * share,
        ownerOccupiedFraction,
        exclusion: pr.filingStatus === "married" ? 500000 : 250000,
        capitalGainsRate: pr.capitalGainsTaxRate,
        marginalRate: pr.marginalTaxRate,
      });
      const pTaxContrib = scheduleAt(postExitTax.perPerson[p].contrib, dy);
      const pRentalContrib = scheduleAt(postExitRental.perPerson[p].contrib, dy);
      const pInvFV = savingsGrown + taxSavFV + rentalFV;
      const pInvCostBasis = remainingSavings[p] + pTaxContrib + pRentalContrib;
      const pInvGains = Math.max(0, pInvFV - pInvCostBasis);
      const pInvCapGainsTax = pInvGains * pr.capitalGainsTaxRate;
      const wealth = equity * share + pInvFV - pHomeCapGainsTax - pInvCapGainsTax;
      return { name: pr.name, ownershipShare: share, monthlyContribution: remainingMonthly * share, wealth };
    });
    const remainingWealth = remainingPersons.reduce((s, p) => s + p.wealth, 0);

    // --- Departing person's wealth ---
    const dExitSavings = exitSnap.persons[ec.departingPersonIndex].investedSavingsFV;
    const dTotalCashAtExit = netBuyoutCash + dExitSavings;
    const dRentAtYr = departingRentAtExit * (1 + a.personalRentGrowth) ** (dy > 0 ? dy - 1 : 0);

    const neverBoughtAtExit = base.snapshotAtYear(ec.exitYear).persons[ec.departingPersonIndex].renterWealth;

    const projectPostExit = (startCash: number, postYears: number): number => {
      if (postYears === 0) return startCash;
      const cashGrown = startCash * (1 + inv) ** postYears;
      const rentPaidFV = fvGrowingAnnuity(departingRentAtExit * 12, a.personalRentGrowth, inv, postYears);
      const wealthPreTax = cashGrown - rentPaidFV;
      const rentContrib = departingRentAtExit * 12 * geometricSum(a.personalRentGrowth, postYears);
      const costBasis = startCash - rentContrib;
      const gains = Math.max(0, wealthPreTax - costBasis);
      const tax = gains * departing.capitalGainsTaxRate;
      return wealthPreTax - tax;
    };

    const departingWealth = projectPostExit(dTotalCashAtExit, dy);
    const neverBoughtWealth = dy === 0 ? neverBoughtAtExit : projectPostExit(neverBoughtAtExit, dy);
    const vsNeverBought = departingWealth - neverBoughtWealth;

    return {
      yr,
      remainingMonthly, remainingWealth, remainingPersons,
      departingWealth, departingMonthly: dRentAtYr,
      homeVal, remLoan, equity,
      neverBoughtWealth, vsNeverBought,
    };
  };

  return {
    buyoutPrice, capitalGainsTaxOnExit, netBuyoutCash,
    newLoan: postExitLoan, newMortgage: postExitMortgage,
    remainingOwners, feasible, warnings, snapshotAtYear,
  };
}
