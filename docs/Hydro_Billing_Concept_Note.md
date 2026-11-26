# Hydro Billing — How It Works (Concept Note)

*A plain-language summary for non-technical readers. No system or IT detail.*

---

## 1. What is being billed?

SJVN runs hydro power stations (e.g. Nathpa Jhakri – NJHPS, Rampur – RHPS). The electricity they generate is shared among state utilities (the **beneficiaries**) such as Himachal, Delhi, Rajasthan, Punjab, Haryana, UP, J&K and others. Every month SJVN raises a bill on each beneficiary for its share.

A hydro bill has two main parts, plus pass-through items:

| Part | What it pays for |
|---|---|
| **Capacity charge** | The fixed cost of keeping the station available (return, interest, depreciation, O&M). Paid for being *ready*, whether or not power is drawn. |
| **Energy charge** | The cost of the actual units delivered, at an energy rate per unit. |
| **Pass-through** | Charges SJVN pays on the beneficiary's behalf (e.g. load-dispatch centre fees), billed on a separate sheet. |

---

## 2. Where do the numbers come from?

- **Annual Fixed Cost (AFC):** set by the regulator (CERC) in the tariff order for each station and each financial year. If CERC revises it mid-year, bills are revised for the whole year. *Example: NJHPS 2026-27 was first billed on ₹1,546.96 Cr and revised to ₹1,700.84 Cr by the CERC order of 25 Aug 2026.*
- **Energy and availability figures:** taken from the monthly **Regional Energy Account (REA)** issued by the regional power committee (NRPC). The bill follows the REA, not our own meters.
- **Beneficiary shares:** the REA tells how much each state is entitled to. Within a state, shares are split further (e.g. Delhi's share among its discoms; Rajasthan's as per its own letter). Himachal's share is split into the state government's free/equity power and the remainder to HPSEBL.

---

## 3. The billing logic, step by step

1. **Half the AFC is billed as capacity charge, half as energy charge.** This is the regulatory norm.
2. **Capacity charge** = half of the annual fixed cost, scaled to the days in the month, scaled by how well the station performed (**availability achieved vs. normative**, capped at 100% of normative for the fixed recovery), then multiplied by the beneficiary's share.
   - Availability is capped (at 110% for incentive purposes); a station is not paid for more than the norm allows.
3. **Energy charge** = units scheduled to the beneficiary × **Energy Charge Rate (ECR)**.
   - ECR = (half of AFC) ÷ (design energy, after deducting auxiliary consumption and free energy to the home state).
   - *Example: NJHPS 2026-27 gives ECR ≈ ₹1.479 per unit.*
4. **Secondary / excess energy** is billed at a flat rate fixed by the tariff order (₹1.300 per unit for both stations).
5. **Rounding:** amounts are in **whole rupees**. The tiny rounding leftover is placed on one fixed beneficiary (J&K) so that the shares always add up exactly to the total.
6. **Provisional bill first, final after REA revision.** The first bill uses the REA available at month-end. When the REA is revised (the "beta" factor), a **supplementary bill or debit/credit note** settles the difference — never a silent change to the old bill.

---

## 4. Taxes

| Item | Treatment |
|---|---|
| **GST on electricity** | **Exempt.** Sale of electricity carries no GST. |
| **GST on other services** | Fees and margin-type services (not electricity itself) carry **18% GST**. |
| **TDS** | When a beneficiary pays, it may deduct income-tax at source. TDS is calculated on the amount **excluding GST**. The deducted amount is later matched with the TDS certificate. |
| **Credit notes** | A credit note cannot return more than the bill's value, and tax can be credited only within the time allowed by GST law (up to 30 November after the financial year of supply). |

---

## 5. Early payment rebate

A beneficiary who pays **before the due date** earns a **rebate** (a small discount, as per the agreement). Rebate is *not* given on:
- late-payment surcharge,
- Change-in-Law bills,
- pass-through charges (such as load-dispatch fees).

---

## 6. Late Payment Surcharge (LPS)

If a bill is not paid by the **due date**, interest-like surcharge is charged, as per the **Electricity (Late Payment Surcharge) Rules, 2022** and the agreement:

- **Rate:** a base rate (linked to the lending rate, set for each financial year) for the first month of delay, **plus a step-up every further month of delay, up to a cap**. (Rules 2022: +0.5% per month, capped at +3% above the base.)
- **Counted daily:** each late day is charged on the amount **actually unpaid on that day**. A partial payment immediately reduces the base for later days.
- **Per bill:** each bill runs on its own due date and balance — not on the account as a whole.
- **Grace period:** if the bill is cleared within the grace days, no surcharge. Once the grace is crossed, surcharge counts **from the due date**, not from the end of the grace.
- **A late payment still earns surcharge** for the days it was late, even after the bill is fully cleared.
- **Payments are applied surcharge first, then the bill** (as the Rules require).
- **No surcharge on surcharge.** LPS bills themselves do not attract further LPS.
- **Disputes:** if a beneficiary disputes part of a bill and wins, the surcharge on that part is cancelled from the due date — it should not pay for money it never owed. A revised REA that reduces the bill works the same way.

---

## 7. Corrections: notes and supplementary bills

| Document | Used when |
|---|---|
| **Supplementary bill** | More is owed (e.g. REA revised upward, arrear after tariff revision). Never negative. |
| **Debit note** | An addition to an issued bill. |
| **Credit note** | Money is to be returned (REA revised downward, dispute settled, rebate adjustment). Any unused amount is set against the beneficiary's other open bills. |

Notes can be raised only on a **bill that has been issued**, and every note must state its reason.

---

## 8. Approval flow (who does what)

- A **maker** prepares the bill from the REA figures.
- A **checker** reviews and approves it; a higher approver handles disputes and exceptions.
- The bill goes to the beneficiary with its calculation sheets. Once issued, the bill is **locked**; any change is done only through a note or supplementary bill.

---

## 9. In one paragraph

*Each month SJVN bills every beneficiary for its share of a hydro station: half the regulator-approved annual fixed cost as a capacity charge (reduced if availability falls short), and the units delivered at the energy rate. Figures come from the REA. Electricity is GST-free; other services bear 18% GST; TDS is deducted on the pre-GST amount. Paying early earns a rebate; paying late attracts daily surcharge under the LPS Rules, counted from the due date on the unpaid balance only. Any correction after issue goes through a supplementary bill or a debit/credit note, never by editing the original.*
