import type { Scenario, Assumptions, Snapshot, CalcResult, PersonSnapshot } from "../types";
import { pmtCalc, remainingBalance, fvConstantAnnuity, fvGrowingAnnuity, interestInYear, pmiDropoffMonth, geometricSum } from "./formulas";
import { traced } from "./traced";
import { computeSchedules } from "./schedules";

// ============================================================
// MAIN CALCULATION
// ============================================================

export function calcAll(s: Scenario, a: Assumptions): CalcResult {
  const loan = s.homePrice - s.downPayment;
  const closing = s.homePrice * a.buyerClosingRate;
  const upfront = s.downPayment + closing;
  const effectiveMax = Math.max(a.maxDownPayment, s.downPayment);
  const buyerLeftover = effectiveMax - s.downPayment;
  const mortgage = loan > 0 ? pmtCalc(a.interestRate, a.loanTermYears, loan) : 0;
  const tax = s.homePrice * a.propertyTaxRate / 12;
  const insurance = s.homePrice * a.insuranceRate / 12;
  const repairs = s.homePrice * a.repairRate / 12;
  const varCosts = tax + insurance + repairs;
  const adjRental = s.grossMonthlyRental * a.rentalIncomeFactor;

  // --- PMI ---
  const hasPMI = loan > 0 && s.downPayment < 0.20 * s.homePrice;
  const pmiMonthlyBase = hasPMI ? (a.pmiRate * loan / 12) : 0;
  const pmiDropMonth = hasPMI
    ? pmiDropoffMonth(a.interestRate, mortgage, loan, 0.80 * s.homePrice)
    : 0;

  const totalCosts = mortgage + varCosts + pmiMonthlyBase;
  const netMonthly = totalCosts - adjRental;

  // Renter invests the max down payment + closing costs (normalized across scenarios)
  const renterLump = effectiveMax + closing;

  // --- Precompute year-by-year tax savings & PMI savings ---
  const maxYears = Math.max(a.loanTermYears, 30);
  const persons = a.persons;

  const schedules = computeSchedules({
    loan, mortgage, interestRate: a.interestRate, loanTermYears: a.loanTermYears,
    annualPropTaxBase: s.homePrice * a.propertyTaxRate,
    costInflation: a.costInflation, investmentReturn: a.investmentReturn,
    persons, pmiMonthlyBase, pmiDropMonth, maxYears,
  });
  const { taxSavings, pmiSavings } = schedules;

  // --- Snapshot at any year ---
  const snapshotAtYear = (yr: number): Snapshot => {
    const months = yr * 12;

    // PMI: check if it has dropped off by this year
    const pmiActive = hasPMI && months < pmiDropMonth;
    const pmiMonthly = pmiActive ? pmiMonthlyBase : 0;

    // Year-adjusted individual costs: year 1 = base, inflation starts year 2
    const inflationFactor = (1 + a.costInflation) ** (yr - 1);
    const taxAtYr = tax * inflationFactor;
    const insuranceAtYr = insurance * inflationFactor;
    const repairsAtYr = repairs * inflationFactor;
    const adjRentalAtYr = adjRental * (1 + a.tenantRentGrowth) ** (yr - 1);
    const ownerCostsAtYr = mortgage + pmiMonthly + taxAtYr + insuranceAtYr + repairsAtYr;

    // Buyer monthly cost (PMI included when active)
    const buyerMonthly = ownerCostsAtYr - adjRentalAtYr;

    const renterMonthly = a.currentMonthlyRent * (1 + a.personalRentGrowth) ** (yr - 1);

    // Home value and equity
    const homeVal = s.homePrice * (1 + a.homeAppreciation) ** yr;
    const saleProceeds = homeVal * (1 - a.sellerClosingRate);
    const remLoan = yr >= a.loanTermYears ? 0
      : remainingBalance(a.interestRate, mortgage, loan, months);
    const equity = saleProceeds - remLoan;
    const equityTraced = traced("Home Equity", [
      { label: "Sale Proceeds", value: saleProceeds, sign: "+" },
      { label: "Remaining Loan", value: remLoan, sign: "-" },
    ]);

    // Tax detail for this year
    const annualInterestPaid = yr > 0 && yr <= maxYears
      ? interestInYear(a.interestRate, mortgage, loan, yr, a.loanTermYears) : 0;
    const annualTaxSavings = yr > 0 && yr <= maxYears ? taxSavings.totalSchedule[yr] : 0;

    // --- Buyer wealth ---
    const homeGain = homeVal - s.homePrice;
    let capitalGainsTaxOnSale = 0;
    const ppCapGainsTaxSale: number[] = [];
    for (const pr of persons) {
      const pGain = homeGain * pr.ownershipShare;
      const pExclusion = pr.filingStatus === "married" ? 500000 : 250000;
      const pTax = Math.max(0, pGain - pExclusion) * pr.capitalGainsTaxRate;
      ppCapGainsTaxSale.push(pTax);
      capitalGainsTaxOnSale += pTax;
    }

    const inv = a.investmentReturn;
    const leftoverFV = buyerLeftover * (1 + inv) ** yr;
    const cumTaxSavFV = yr > 0 && yr <= maxYears ? taxSavings.totalFV[yr] : taxSavings.totalFV[maxYears];
    const rentalIncomeFV = adjRental > 0 ? fvGrowingAnnuity(adjRental * 12, a.tenantRentGrowth, inv, yr) : 0;
    const cumRentalReceived = adjRental * 12 * geometricSum(a.tenantRentGrowth, yr);

    let buyerInvCapGainsTax = 0;
    const ppBuyerInvCapGainsTax: number[] = [];
    for (let p = 0; p < persons.length; p++) {
      const pr = persons[p];
      const share = pr.ownershipShare;
      const pTaxSavFV = yr > 0 && yr <= maxYears ? taxSavings.perPerson[p].fv[yr] : taxSavings.perPerson[p].fv[maxYears];
      const pTaxContrib = yr > 0 && yr <= maxYears ? taxSavings.perPerson[p].contrib[yr] : taxSavings.perPerson[p].contrib[maxYears];
      const pInvFV = leftoverFV * share + pTaxSavFV + rentalIncomeFV * share;
      const pCostBasis = buyerLeftover * share + pTaxContrib + cumRentalReceived * share;
      const pGains = Math.max(0, pInvFV - pCostBasis);
      const pTax = pGains * pr.capitalGainsTaxRate;
      ppBuyerInvCapGainsTax.push(pTax);
      buyerInvCapGainsTax += pTax;
    }

    const buyerWealthTraced = traced("Net Worth if Buying", [
      { label: "Home Equity", value: equity, sign: "+" },
      { label: "Invested Leftover Cash", value: leftoverFV, sign: "+" },
      { label: "Tax Savings (reinvested)", value: cumTaxSavFV, sign: "+" },
      { label: "Rental Income (reinvested)", value: rentalIncomeFV, sign: "+" },
      { label: "Capital Gains Tax (sale)", value: capitalGainsTaxOnSale, sign: "-" },
      { label: "Capital Gains Tax (investments)", value: buyerInvCapGainsTax, sign: "-" },
    ]);
    const buyerWealth = buyerWealthTraced.value;

    // --- Renter wealth ---
    const lumpFV = renterLump * (1 + inv) ** yr;
    const mortSavFV = fvConstantAnnuity(mortgage * 12, inv, yr);
    const costSavFV = fvGrowingAnnuity(varCosts * 12, a.costInflation, inv, yr);
    const rentPaidFV = fvGrowingAnnuity(a.currentMonthlyRent * 12, a.personalRentGrowth, inv, yr);
    const cumPmiSavFV = yr > 0 && yr <= maxYears ? pmiSavings.fv[yr] : pmiSavings.fv[maxYears];
    const renterWealthPreTax = lumpFV + mortSavFV + costSavFV + cumPmiSavFV - rentPaidFV;

    const mortContrib = mortgage * 12 * yr;
    const costContrib = varCosts * 12 * geometricSum(a.costInflation, yr);
    const pmiCostBasis = yr > 0 && yr <= maxYears ? pmiSavings.costBasis[yr] : pmiSavings.costBasis[maxYears];
    const rentPaid = a.currentMonthlyRent * 12 * geometricSum(a.personalRentGrowth, yr);
    const renterCostBasis = renterLump + mortContrib + costContrib + pmiCostBasis - rentPaid;
    const investmentGains = Math.max(0, renterWealthPreTax - renterCostBasis);

    let investmentCapGainsTax = 0;
    const ppInvCapGainsTax: number[] = [];
    for (const pr of persons) {
      const pTax = investmentGains * pr.ownershipShare * pr.capitalGainsTaxRate;
      ppInvCapGainsTax.push(pTax);
      investmentCapGainsTax += pTax;
    }
    const renterWealthTraced = traced("Net Worth if Renting", [
      { label: "Down Payment (invested)", value: lumpFV, sign: "+" },
      { label: "Mortgage Savings (invested)", value: mortSavFV, sign: "+" },
      { label: "Owner Cost Savings (invested)", value: costSavFV, sign: "+" },
      { label: "PMI Savings (invested)", value: cumPmiSavFV, sign: "+" },
      { label: "Rent Paid", value: rentPaidFV, sign: "-" },
      { label: "Capital Gains Tax (investments)", value: investmentCapGainsTax, sign: "-" },
    ]);
    const renterWealth = renterWealthTraced.value;

    const buyAdvantage = buyerWealth - renterWealth;

    // --- Per-person snapshots ---
    const personSnapshots: PersonSnapshot[] = persons.map((pr, p) => {
      const share = pr.ownershipShare;
      const pTaxSavFV = yr > 0 && yr <= maxYears ? taxSavings.perPerson[p].fv[yr] : taxSavings.perPerson[p].fv[maxYears];
      const pBuyerWealthTraced = traced(`${pr.name} Net Worth if Buying`, [
        { label: "Home Equity (share)", value: equity * share, sign: "+" },
        { label: "Invested Leftover Cash", value: leftoverFV * share, sign: "+" },
        { label: "Tax Savings (reinvested)", value: pTaxSavFV, sign: "+" },
        { label: "Rental Income (reinvested)", value: rentalIncomeFV * share, sign: "+" },
        { label: "Capital Gains Tax (sale)", value: ppCapGainsTaxSale[p], sign: "-" },
        { label: "Capital Gains Tax (investments)", value: ppBuyerInvCapGainsTax[p], sign: "-" },
      ]);
      const pRenterWealthTraced = traced(`${pr.name} Net Worth if Renting`, [
        { label: "Share of Renter Portfolio", value: renterWealthPreTax * share, sign: "+" },
        { label: "Capital Gains Tax (investments)", value: ppInvCapGainsTax[p], sign: "-" },
      ]);
      return {
        name: pr.name,
        ownershipShare: share,
        monthlyContribution: buyerMonthly * share,
        annualTaxSavings: yr > 0 && yr <= maxYears ? taxSavings.perPerson[p].schedule[yr] : 0,
        capitalGainsTaxOnSale: ppCapGainsTaxSale[p],
        investmentCapGainsTax: ppInvCapGainsTax[p],
        buyerWealth: pBuyerWealthTraced.value,
        renterWealth: pRenterWealthTraced.value,
        buyAdvantage: pBuyerWealthTraced.value - pRenterWealthTraced.value,
        investedSavingsFV: leftoverFV * share + pTaxSavFV + rentalIncomeFV * share,
        buyerWealthTraced: pBuyerWealthTraced,
        renterWealthTraced: pRenterWealthTraced,
      };
    });

    // --- Cost breakdown ---
    const breakdownItems = [
      { label: "Mortgage", value: mortgage, color: "#e74c3c" },
      { label: "Property Tax", value: taxAtYr, color: "#3498db" },
      { label: "Repairs", value: repairsAtYr, color: "#f39c12" },
      { label: "Insurance", value: insuranceAtYr, color: "#2ecc71" },
      ...(pmiMonthly > 0 ? [{ label: "PMI", value: pmiMonthly, color: "#e67e22" }] : []),
    ];
    const breakdownTotal = breakdownItems.reduce((sum, item) => sum + item.value, 0);
    const costBreakdown = breakdownItems.map((item) => ({
      ...item, pct: breakdownTotal > 0 ? item.value / breakdownTotal : 0,
    }));

    return {
      yr, months,
      buyerMonthly, renterMonthly,
      homeVal, saleProceeds, remLoan, equity,
      annualInterestPaid, annualTaxSavings, pmiMonthly,
      capitalGainsTaxOnSale, investmentCapGainsTax,
      costBreakdown, adjRental: adjRentalAtYr,
      buyerWealth, renterWealth, buyAdvantage,
      buyerWealthTraced, renterWealthTraced, equityTraced,
      persons: personSnapshots,
    };
  };

  return {
    name: s.name, loan, closing, upfront, mortgage, pmi: pmiMonthlyBase,
    tax, insurance, repairs,
    totalCosts, adjRental, netMonthly, varCosts,
    snapshotAtYear,
    costBreakdown: [
      { label: "Mortgage", value: mortgage, pct: totalCosts > 0 ? mortgage / totalCosts : 0, color: "#e74c3c" },
      { label: "Property Tax", value: tax, pct: totalCosts > 0 ? tax / totalCosts : 0, color: "#3498db" },
      { label: "Repairs", value: repairs, pct: totalCosts > 0 ? repairs / totalCosts : 0, color: "#f39c12" },
      { label: "Insurance", value: insurance, pct: totalCosts > 0 ? insurance / totalCosts : 0, color: "#2ecc71" },
      ...(pmiMonthlyBase > 0 ? [{
        label: "PMI", value: pmiMonthlyBase,
        pct: totalCosts > 0 ? pmiMonthlyBase / totalCosts : 0, color: "#e67e22",
      }] : []),
    ],
  };
}
