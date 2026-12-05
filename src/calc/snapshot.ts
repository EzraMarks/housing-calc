import type { Scenario, Assumptions, Snapshot, CalcResult, PersonSnapshot } from "../types";
import { pmtCalc, remainingBalance, fvConstantAnnuity, fvGrowingAnnuity, interestInYear, pmiDropoffMonth, geometricSum, normalizePersons, saleCapitalGainsTax } from "./formulas";
import { traced } from "./traced";
import { computeSchedules, scheduleAt } from "./schedules";

// ============================================================
// MAIN CALCULATION
// ============================================================

export function calcAll(s: Scenario, a: Assumptions): CalcResult {
  const loan = s.homePrice - s.downPayment;
  const closing = s.homePrice * a.buyerClosingRate;
  // Renovation (fixer-uppers): upfront cash, NOT financed into the loan. It bumps the home's
  // value to the after-renovation value (default = price + reno, i.e. the work adds exactly its
  // cost) and is added to the capital-gains cost basis (price + reno).
  const reno = Math.max(0, s.renovationCost ?? 0);
  // No renovation ⇒ no value bump, even if a stale valueAfterRenovation lingers in the data.
  const arv = reno > 0 ? (s.valueAfterRenovation ?? (s.homePrice + reno)) : s.homePrice;
  const costBasis = s.homePrice + reno;
  const upfront = s.downPayment + closing + reno;
  const effectiveMax = Math.max(a.maxDownPayment, s.downPayment);
  const buyerLeftover = effectiveMax - s.downPayment;
  const mortgage = loan > 0 && a.loanTermYears > 0 ? pmtCalc(a.interestRate, a.loanTermYears, loan) : 0;
  // Property tax: per-scenario rate override; owner-occupants get the residential exemption
  // (assessed-value reduction) applied to the taxable value.
  const ownerOccupied = (s.ownerOccupiedFraction ?? 1) > 0;
  const propTaxRate = s.propertyTaxRate ?? a.propertyTaxRate;
  const exemption = ownerOccupied ? (s.residentialExemption ?? a.residentialExemption) : 0;
  const annualPropTax = Math.max(0, s.homePrice - exemption) * propTaxRate;
  const tax = annualPropTax / 12;
  const insurance = s.homePrice * a.insuranceRate / 12;
  const repairs = s.homePrice * a.repairRate / 12;
  const varCosts = tax + insurance + repairs;
  const adjRental = s.grossMonthlyRental * a.rentalIncomeFactor;

  // --- Occupancy & depreciation (drive rental-income tax and the sale exclusion) ---
  const ownerOccupiedFraction = Math.max(0, Math.min(1, s.ownerOccupiedFraction ?? 1));
  const rentedFraction = 1 - ownerOccupiedFraction;
  const landFraction = Math.max(0, Math.min(1, s.landFraction ?? a.landFraction));
  // Only the building portion of the rented share is depreciable (land never depreciates).
  const depreciableBase = s.homePrice * (1 - landFraction) * rentedFraction;

  // --- PMI ---
  const hasPMI = loan > 0 && s.downPayment < 0.20 * s.homePrice;
  const pmiMonthlyBase = hasPMI ? (a.pmiRate * loan / 12) : 0;
  const pmiDropMonth = hasPMI
    ? pmiDropoffMonth(a.interestRate, mortgage, loan, 0.80 * s.homePrice)
    : 0;

  const totalCosts = mortgage + varCosts + pmiMonthlyBase;
  const netMonthly = totalCosts - adjRental;

  // Renter invests the max down payment + closing + renovation cash (the buyer spent all of it,
  // so the renter invests the same lump — keeps the comparison symmetric). Normalized across scenarios.
  const renterLump = effectiveMax + closing + reno;

  // --- Precompute year-by-year tax savings & PMI savings ---
  const maxYears = Math.max(a.loanTermYears, a.horizonYears, 30);
  const persons = normalizePersons(a.persons);

  const schedules = computeSchedules({
    loan, mortgage, interestRate: a.interestRate, loanTermYears: a.loanTermYears,
    annualPropTaxBase: annualPropTax,
    costInflation: a.costInflation, investmentReturn: a.investmentReturn,
    persons, pmiMonthlyBase, pmiDropMonth, maxYears,
    rentalAnnualBase: adjRental * 12, tenantRentGrowth: a.tenantRentGrowth, depreciableBase,
  });
  const { taxSavings, pmiSavings, rentalIncome } = schedules;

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
    // Mortgage payment stops once the loan is paid off (after the loan term)
    const mortgageAtYr = yr <= a.loanTermYears ? mortgage : 0;
    const ownerCostsAtYr = mortgageAtYr + pmiMonthly + taxAtYr + insuranceAtYr + repairsAtYr;

    // Buyer monthly cost (PMI included when active)
    const buyerMonthly = ownerCostsAtYr - adjRentalAtYr;

    const renterMonthly = a.currentMonthlyRent * (1 + a.personalRentGrowth) ** (yr - 1);

    // Home value and equity (floor at 0 so appreciation <= -100% can't go negative).
    // Appreciates from the after-renovation value (arv), not the raw purchase price.
    const homeVal = Math.max(0, arv * (1 + a.homeAppreciation) ** yr);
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
    const annualTaxSavings = scheduleAt(taxSavings.totalSchedule, yr);

    // --- Buyer wealth ---
    // Capital gains on sale, split by occupancy: the Section 121 exclusion applies only
    // to the owner-occupied share of appreciation; the rented share is taxed at the
    // capital-gains rate; and accumulated depreciation is recaptured (capped at 25%).
    // cumDep is straight-line depreciation taken through this year on the rented building.
    const homeGain = homeVal - costBasis;
    const cumDep = Math.min(depreciableBase, (depreciableBase / 27.5) * yr);
    let capitalGainsTaxOnSale = 0;
    const ppCapGainsTaxSale: number[] = [];
    for (const pr of persons) {
      const pTax = saleCapitalGainsTax({
        apprecGain: homeGain * pr.ownershipShare,
        accumulatedDepreciation: cumDep * pr.ownershipShare,
        ownerOccupiedFraction,
        exclusion: pr.filingStatus === "married" ? 500000 : 250000,
        capitalGainsRate: pr.capitalGainsTaxRate,
        marginalRate: pr.marginalTaxRate,
      });
      ppCapGainsTaxSale.push(pTax);
      capitalGainsTaxOnSale += pTax;
    }

    const inv = a.investmentReturn;
    const leftoverFV = buyerLeftover * (1 + inv) ** yr;
    const cumTaxSavFV = scheduleAt(taxSavings.totalFV, yr);
    const cumRentalFV = scheduleAt(rentalIncome.totalFV, yr); // after-tax rental income, reinvested

    let buyerInvCapGainsTax = 0;
    const ppBuyerInvCapGainsTax: number[] = [];
    const ppRentalFV: number[] = [];
    for (let p = 0; p < persons.length; p++) {
      const pr = persons[p];
      const share = pr.ownershipShare;
      const pTaxSavFV = scheduleAt(taxSavings.perPerson[p].fv, yr);
      const pTaxContrib = scheduleAt(taxSavings.perPerson[p].contrib, yr);
      const pRentalFV = scheduleAt(rentalIncome.perPerson[p].fv, yr);
      const pRentalContrib = scheduleAt(rentalIncome.perPerson[p].contrib, yr);
      ppRentalFV.push(pRentalFV);
      const pInvFV = leftoverFV * share + pTaxSavFV + pRentalFV;
      const pCostBasis = buyerLeftover * share + pTaxContrib + pRentalContrib;
      const pGains = Math.max(0, pInvFV - pCostBasis);
      const pTax = pGains * pr.capitalGainsTaxRate;
      ppBuyerInvCapGainsTax.push(pTax);
      buyerInvCapGainsTax += pTax;
    }

    const buyerWealthTraced = traced("Net Worth if Buying", [
      { label: "Home Equity", value: equity, sign: "+" },
      { label: "Invested Leftover Cash", value: leftoverFV, sign: "+" },
      { label: "Tax Savings (reinvested)", value: cumTaxSavFV, sign: "+" },
      { label: "Rental Income (reinvested, after tax)", value: cumRentalFV, sign: "+" },
      { label: "Capital Gains Tax (sale)", value: capitalGainsTaxOnSale, sign: "-" },
      { label: "Capital Gains Tax (investments)", value: buyerInvCapGainsTax, sign: "-" },
    ]);
    const buyerWealth = buyerWealthTraced.value;

    // --- Renter wealth ---
    // The renter invests the mortgage-equivalent only while the buyer is actually paying it
    // (years 1..loanTerm); after payoff there is no mortgage to "save", so the accumulated
    // pot simply compounds. Without this, extending past the loan term would invest a phantom
    // mortgage forever (also wrong today for any loan term shorter than the display horizon).
    const mortYears = Math.min(yr, a.loanTermYears);
    const postPayoffYears = Math.max(0, yr - a.loanTermYears);
    const lumpFV = renterLump * (1 + inv) ** yr;
    const mortSavFV = fvConstantAnnuity(mortgage * 12, inv, mortYears) * (1 + inv) ** postPayoffYears;
    const costSavFV = fvGrowingAnnuity(varCosts * 12, a.costInflation, inv, yr);
    const rentPaidFV = fvGrowingAnnuity(a.currentMonthlyRent * 12, a.personalRentGrowth, inv, yr);
    const cumPmiSavFV = scheduleAt(pmiSavings.fv, yr);
    const renterWealthPreTax = lumpFV + mortSavFV + costSavFV + cumPmiSavFV - rentPaidFV;

    const mortContrib = mortgage * 12 * mortYears;
    const costContrib = varCosts * 12 * geometricSum(a.costInflation, yr);
    const pmiCostBasis = scheduleAt(pmiSavings.costBasis, yr);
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
      const pTaxSavFV = scheduleAt(taxSavings.perPerson[p].fv, yr);
      const pBuyerWealthTraced = traced(`${pr.name} Net Worth if Buying`, [
        { label: "Home Equity (share)", value: equity * share, sign: "+" },
        { label: "Invested Leftover Cash", value: leftoverFV * share, sign: "+" },
        { label: "Tax Savings (reinvested)", value: pTaxSavFV, sign: "+" },
        { label: "Rental Income (reinvested, after tax)", value: ppRentalFV[p], sign: "+" },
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
        annualTaxSavings: scheduleAt(taxSavings.perPerson[p].schedule, yr),
        capitalGainsTaxOnSale: ppCapGainsTaxSale[p],
        investmentCapGainsTax: ppInvCapGainsTax[p],
        buyerWealth: pBuyerWealthTraced.value,
        renterWealth: pRenterWealthTraced.value,
        buyAdvantage: pBuyerWealthTraced.value - pRenterWealthTraced.value,
        investedSavingsFV: leftoverFV * share + pTaxSavFV + ppRentalFV[p],
        buyerWealthTraced: pBuyerWealthTraced,
        renterWealthTraced: pRenterWealthTraced,
      };
    });

    // --- Cost breakdown ---
    const breakdownItems = [
      { label: "Mortgage", value: mortgageAtYr, color: "#e74c3c" },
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
