import type { Scenario, Assumptions, ExitConfig, ExitCalcResult, ExitSnapshot, ExitPersonSnapshot, Person } from "../types";
import { pmtCalc, remainingBalance, fvGrowingAnnuity, interestInYear, pmiDropoffMonth, geometricSum } from "./formulas";
import { computeSchedules } from "./schedules";
import { calcAll } from "./snapshot";

// ============================================================
// EXIT SCENARIO CALCULATION
// ============================================================

export function calcExit(s: Scenario, a: Assumptions, ec: ExitConfig): ExitCalcResult {
  const base = calcAll(s, a);
  const exitSnap = base.snapshotAtYear(ec.exitYear);
  const departing = a.persons[ec.departingPersonIndex];
  const dShare = departing.ownershipShare;

  // --- Buyout ---
  const homeValAtExit = exitSnap.homeVal;
  const remLoanAtExit = exitSnap.remLoan;
  const buyoutPrice = (homeValAtExit - remLoanAtExit) * dShare;

  // Capital gains tax on the departing person's share of appreciation
  const homeGainAtExit = homeValAtExit - s.homePrice;
  const dExclusion = departing.filingStatus === "married" ? 500000 : 250000;
  const capitalGainsTaxOnExit = Math.max(0, homeGainAtExit * dShare - dExclusion) * departing.capitalGainsTaxRate;
  const netBuyoutCash = buyoutPrice - capitalGainsTaxOnExit;

  // --- Remaining owners ---
  const remainingOwners: Person[] = a.persons
    .filter((_, i) => i !== ec.departingPersonIndex)
    .map((p) => ({ ...p, ownershipShare: p.ownershipShare / (1 - dShare) }));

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
    postExitMortgage = postExitLoan > 0 ? pmtCalc(postExitRate, postExitTermYears, postExitLoan) : 0;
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
  for (let i = 0; i < a.persons.length; i++) {
    if (i === ec.departingPersonIndex) continue;
    const pSnap = exitSnap.persons[i];
    let savings = pSnap.investedSavingsFV;
    if (ec.funding === "cash") {
      savings -= buyoutPrice * remainingOwners[ri].ownershipShare;
    }
    remainingSavings.push(savings);
    ri++;
  }

  // --- Precompute post-exit tax savings ---
  const maxPostYears = 30 - ec.exitYear + 1;
  const origLoan = s.homePrice - s.downPayment;

  const postExitSchedules = computeSchedules({
    loan: postExitLoan,
    mortgage: postExitMortgage,
    interestRate: postExitRate,
    loanTermYears: postExitTermYears,
    annualPropTaxBase: s.homePrice * a.propertyTaxRate,
    costInflation: a.costInflation,
    investmentReturn: inv,
    persons: remainingOwners,
    pmiMonthlyBase: postExitPmiMonthly,
    pmiDropMonth: postExitPmiDropMonth,
    maxYears: maxPostYears,
    propTaxYearOffset: ec.exitYear,
    interestOverride: ec.funding === "cash"
      ? (dy) => {
          const absYr = ec.exitYear + dy;
          return absYr <= a.loanTermYears
            ? interestInYear(a.interestRate, base.mortgage, origLoan, absYr, a.loanTermYears) : 0;
        }
      : undefined,
  });
  const postExitTax = postExitSchedules.taxSavings;

  // --- Rental income at exit year ---
  const baseRentalAtExit = s.grossMonthlyRental * a.rentalIncomeFactor * (1 + a.tenantRentGrowth) ** (ec.exitYear - 1);
  const replacementRentAtExit = ec.mechanism === "replacement-tenant"
    ? ec.replacementRent * a.rentalIncomeFactor : 0;

  // --- Departing person's rent ---
  const departingRentAtExit = a.currentMonthlyRent * dShare * (1 + a.personalRentGrowth) ** (ec.exitYear - 1);

  // --- Snapshot closure ---
  const snapshotAtYear = (yr: number): ExitSnapshot | null => {
    if (yr < ec.exitYear) return null;
    const dy = yr - ec.exitYear;

    const homeVal = s.homePrice * (1 + a.homeAppreciation) ** yr;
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
    const taxAtYr = (s.homePrice * a.propertyTaxRate / 12) * inflationFactor;
    const insAtYr = (s.homePrice * a.insuranceRate / 12) * inflationFactor;
    const repAtYr = (s.homePrice * a.repairRate / 12) * inflationFactor;
    const rentalGrowth = (1 + a.tenantRentGrowth) ** (yr - 1);
    const adjRental = (s.grossMonthlyRental * a.rentalIncomeFactor) * rentalGrowth
      + replacementRentAtExit * (1 + a.tenantRentGrowth) ** (dy > 0 ? dy - 1 : 0);
    const remainingMonthly = postExitMortgage + pmiMonthly + taxAtYr + insAtYr + repAtYr - adjRental;

    // Capital gains on sale
    const homeGain = homeVal - s.homePrice;

    // Post-exit rental income invested
    const totalRentalAtExit = baseRentalAtExit + replacementRentAtExit;
    const postExitRentalFV = dy > 0 && totalRentalAtExit > 0
      ? fvGrowingAnnuity(totalRentalAtExit * 12, a.tenantRentGrowth, inv, dy)
      : 0;
    const postExitRentalContrib = totalRentalAtExit * 12 * geometricSum(a.tenantRentGrowth, dy);

    // Per remaining owner wealth
    const remainingPersons: ExitPersonSnapshot[] = remainingOwners.map((pr, p) => {
      const share = pr.ownershipShare;
      const savingsGrown = remainingSavings[p] * (1 + inv) ** dy;
      const taxSavFV = dy > 0 && dy <= maxPostYears ? postExitTax.perPerson[p].fv[dy] : postExitTax.perPerson[p].fv[maxPostYears] || 0;
      const rentalFV = postExitRentalFV * share;
      const pGain = homeGain * share;
      const pExclusion = pr.filingStatus === "married" ? 500000 : 250000;
      const pHomeCapGainsTax = Math.max(0, pGain - pExclusion) * pr.capitalGainsTaxRate;
      const pTaxContrib = dy > 0 && dy <= maxPostYears ? postExitTax.perPerson[p]?.contrib[dy] ?? 0 : postExitTax.perPerson[p]?.contrib[maxPostYears] ?? 0;
      const pInvFV = savingsGrown + taxSavFV + rentalFV;
      const pInvCostBasis = remainingSavings[p] + pTaxContrib + postExitRentalContrib * share;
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
    remainingOwners, snapshotAtYear,
  };
}
