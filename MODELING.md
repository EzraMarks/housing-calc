# Modeling assumptions

How the rent-vs-buy engine (`src/calc/`) models the world. These are deliberate
choices — read them before trusting a number, and change them consciously.

## The comparison

Two paths starting from the **same cash** and consuming **equivalent housing**, compared by
**after-tax net worth** at a given year:

- **Buy** — home equity + invested leftover cash + reinvested mortgage-interest tax savings +
  reinvested after-tax rental income − capital-gains tax on sale − capital-gains tax on those
  investments.
- **Rent & invest the difference** — the down payment + closing + every monthly dollar that
  owning would have consumed (mortgage, taxes, insurance, repairs, PMI) is invested at
  `investmentReturn`; rent is paid; capital-gains tax is applied to the investment profit.

`buyAdvantage = buyerWealth − renterWealth`. Every term has a symmetric counterpart so the
comparison is apples-to-apples (verified by the per-person-sums and renter-simulation tests).

## Taxes

- **Co-owners file separate returns.** Each `Person` is one tax return with their own marginal
  rate, SALT cap, standard deduction, and §121 exclusion. `filingStatus: "married"` means that
  person files jointly with a spouse *outside* the group — **not** married to another co-owner.
- **Mortgage-interest deduction** = `(interest + min(propertyTax, SALT cap) − standardDeduction)⁺
  × marginalRate`, per person on their ownership share. Standard deduction and SALT cap are
  **inflation-indexed** (`costInflation`), matching IRS practice.
- **Rental income** is taxed as ordinary income at each owner's marginal rate, **sheltered by
  depreciation**: straight-line over 27.5 years on the *building* value of the *rented* share
  (`homePrice × (1 − landFraction) × (1 − ownerOccupiedFraction) / 27.5`). Taxable rent is
  floored at $0 — **excess depreciation / passive losses are NOT carried forward** (a
  simplification; high earners' passive losses are usually suspended anyway).
- **Capital-gains on sale**, split by occupancy:
  - §121 exclusion ($250k single / $500k married) applies only to the **owner-occupied** share
    of appreciation.
  - The **rented** share of appreciation is taxed at the long-term capital-gains rate.
  - **Depreciation is recaptured** at the ordinary rate **capped at 25%**, bounded by the gain.
    (Recapture is mandatory once depreciation is modeled — otherwise depreciation would be a
    free lunch that biases toward buying.)

## Property & timing

- `ownerOccupiedFraction` (per scenario, default 1.0) and `landFraction` (global default,
  per-scenario override) drive depreciation and the sale exclusion. **Occupancy is a tax-only
  knob:** it changes the depreciation base and the §121 exclusion split, but NOT the rent you
  collect (`grossMonthlyRental`) or the rent you avoid (`currentMonthlyRent`) — set those per
  scenario yourself. Because annual depreciation compounds and the §121 exclusion is one-time
  and capped, **renting out more (a lower owner-occupied %) usually shows a higher buying
  advantage.** That's a real tax dynamic; the model measures dollars, not the comfort value of
  occupying more space.
- Home value appreciates from purchase: `homePrice × (1 + homeAppreciation)^yr`. Remaining loan
  is end-of-year-`yr` too, so **equity is self-consistent**. Operating costs and rent use the
  `(yr − 1)` convention (year 1 = today's level, inflating thereafter) — a home bought today is
  worth more in a year, while your first-year tax bill is at today's rates.
- The **mortgage payment stops at the end of the loan term**; after payoff the owner pays only
  taxes/insurance/repairs, and the renter no longer invests a mortgage-equivalent (the
  accumulated pot just compounds).
  - **Counterintuitive but correct: the buying advantage usually *erodes* after payoff.** Once
    the mortgage is gone, so is the leverage that made buying competitive — the owner is now
    holding a large chunk of net worth in a home appreciating at `homeAppreciation` (~3%) while
    the renter holds the equivalent wealth in investments earning `investmentReturn` (~7%). That
    return spread, compounded on millions, pulls the renter back ahead. The reinvested rental
    income and the renter's ever-rising rent offset most of it, so the decline is gradual. Proof
    it's the return gap and not a tax/payoff bug: set `homeAppreciation = investmentReturn` and
    the buying advantage grows monotonically instead. (A secondary, smaller effect: depreciation
    is exhausted at 27.5 years, so right around payoff the rented share's income loses its
    shelter and is taxed in full.) The model measures pure net worth assuming you *hold the home
    forever* — it doesn't credit selling-and-reinvesting, a cash-out refi to re-lever, or the
    security of living mortgage-free.
- The analysis runs to a configurable **`horizonYears`** (default 30), which can extend past the
  loan term to show the post-payoff picture.
- PMI applies when down payment < 20%, dropping off when the balance reaches 80% of the
  original price (by scheduled amortization, ignoring appreciation).
- **Renovation (fixer-uppers)** is upfront **cash**, not financed into the loan (set `Scenario.
  renovationCost`). It is added to the **cash needed at closing** (down + closing + renovation)
  and — symmetrically — to the renter's invested lump, so the comparison stays apples-to-apples.
  The home appreciates from its **after-renovation value** (`Scenario.valueAfterRenovation`,
  default `homePrice + renovationCost`: the work adds exactly its cost). The capital-gains **cost
  basis is `homePrice + renovationCost`** (your actual dollars in), so a `valueAfterRenovation`
  above that is taxable instant equity at sale, and value below it is a loss of basis. Note that
  spending cash on renovation at the 1:1 default still tilts *slightly* toward renting on net
  worth, because that cash now grows at `homeAppreciation` (in the house) instead of
  `investmentReturn` (in the market) — the same low-return-asset drag as a paid-off home.
  *Simplifications:* property tax stays based on the purchase price (assessments lag the reno),
  and the renovation is **not** added to the rental depreciation basis.
- **Property tax** uses a per-scenario rate override (`Scenario.propertyTaxRate ?? Assumptions.propertyTaxRate`)
  so different cities can be compared. For **owner-occupants** (ownerOccupiedFraction > 0) a
  **residential exemption** (MA-style assessed-value reduction, `Scenario.residentialExemption ??
  Assumptions.residentialExemption`) is subtracted before applying the rate. FY2026 examples:
  Somerville ≈ $417k (rate ≈ 1.10%), Cambridge ≈ $510k (rate ≈ 0.67%). This is another reason
  occupancy helps the owner — it partly offsets the depreciation-favors-renting effect above.

## Not modeled / known simplifications (MA context)

- Property tax grows at `costInflation`; MA assessments track market value, and the residential
  exemption is reset yearly — both approximated by inflating the post-exemption base.
- MA gives no state mortgage-interest deduction (the modeled deduction is federal — set the "Tax
  Rate" to your federal marginal rate); MA taxes long-term gains at a flat 5% on top of federal
  (fold into the "Cap Gains" rate). MA state income tax is otherwise flat 5% (+4% over ~$1M).

## Exit (one owner leaves)

- Buyout at the departing owner's share of gross equity; remaining owners' shares re-normalize
  pro-rata. Cash funding draws from their savings (flagged if it goes negative); refinance rolls
  the buyout into a new loan.
- The same occupancy-split exclusion + depreciation recapture and rental-income tax apply
  post-exit. **Simplification:** the buyout does not step up the acquired share's depreciation
  basis — accumulated depreciation is allocated by current share over the whole holding period.

## Known simplifications / not yet modeled

- **CA Prop 13** is not modeled — property tax grows at `costInflation`, but California caps
  assessed-value growth at ~2%/yr. Relevant for CA properties (slightly favors buying here).
- Selling costs reduce proceeds but are not added to the cost basis for the gain calculation.
- Capital-gains rate is treated as long-term for all holding periods.
- No HOA line item (fold into the repair/maintenance rate).
- Liquidity (cash on hand vs. illiquid equity) is not modeled.
