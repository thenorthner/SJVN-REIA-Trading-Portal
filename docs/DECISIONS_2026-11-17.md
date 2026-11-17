# Decisions taken on 17 November 2026

Four questions on REIA surcharge and rebate had been left open since the edge-case runs of 31 October and 1 November, and one turned up in Open Access. Each was decided on what the regulation says and what the desks ordinarily do, then built and tested.

**Tests:** `backend/tests/reia/s72-lps-edge-cases.test.js`, `s73-rebate-edge-cases.test.js`, `s74-change-in-law-edge-cases.test.js` and `backend/tests/nocUpdation.test.js`. The backend suite passes: 265 files, 3,414 tests.

---

## 1. Grace days: once they pass, is surcharge counted from the due date?

**Decided: yes. Nothing changes in the sum.**

- A bill paid inside the grace days earns no surcharge.
- A bill paid after them is charged for every day from the due date, not from the end of the grace days.

**Basis:** the Late Payment Surcharge Rules 2022 (rule 3) put surcharge on the payment outstanding after the due date. Grace days in a contract are a concession for paying nearly on time. They do not move the due date.

**What changed:** note 3 on the bill said "after a grace period of N days from the due date", which reads either way. It now says surcharge runs from the due date and none is charged if the bill is paid within N days of it.

## 2. A negative supplementary bill was never set off against anything

**Decided: a supplementary bill cannot be negative. Money owed back is a credit note on the bill for that month.**

- A supplementary for a negative amount was a bill nobody owed. The counterparty's other bills stayed as they were and went on earning surcharge.
- A credit note is set against its own bill. What is left over is applied to the contract's other open bills (`Apply credit`), which is the set-off the negative bill never had.

**Basis:** a reduction in what was billed is made by credit note (CGST Act s.34). The notes flow already has the checks a credit needs: maker and checker, a cap at the bill's amount, the tax time limit, and set-off.

**What changed:** `POST /api/invoices/supplementary` refuses a negative amount, tax or transmission figure and says to raise a credit note. The form takes only an amount above zero. A Change in Law that lowers the cost goes by credit note with reason Change in Law.

## 3. Transmission charges were inside the base the rebate is worked on

**Decided: no early-payment rebate on transmission charges, RLDC fees or any other pass-through charge.**

- On a monthly bill, the transmission line and the RLDC fee are left out of the rebate base, as taxes and the other pass-through charges already were.
- A supplementary bill or a debit note raised for transmission charges earns no rebate at all.

**Basis:** SJVN collects these and pays them over at cost. A rebate on them would come out of SJVN's own trading margin. The PSA allows no rebate on taxes, duties and pass-through amounts (Art. 6.4).

**What changed:** `rebateRateOn` in `backend/src/routes/invoices.js`. Note 5 on the bill now names pass-through charges and surcharge.

## 4. A credit for a revised REA was not counted back to the due date

**Decided: on its own bill, a credit note raised for a revised REA counts from that bill's due date.**

- The revised account says the energy was never supplied, so that part of the bill was never owed. The buyer is not surcharged on it for the months NRPC took to revise the account.
- Surcharge already frozen on the bill at its last payment is worked again and comes down. It never goes below what the buyer has already paid as surcharge.
- Any other credit still counts from the day it is applied. So does the leftover of an REA credit when it is set against a different bill.

**Basis:** the same rule already decided for a dispute the buyer wins (31 October): no surcharge on an amount that was never due.

**What changed:** `invoicePayments` and the new `rerollFrozenLps` in `backend/src/services/invoiceLps.js`, called when a credit is applied.

**Surcharge already on a separate monthly LPS bill:** an issued bill is changed only by a note, so the platform does not lower the LPS bill itself. When the credit is applied, it works out how much the LPS bills over-demanded and drafts a credit note on them, newest first, for a checker to approve (`draftLpsRelief` in `backend/src/services/lpsBills.js`). Approving it lowers what the source bill records as demanded, so the next month's LPS bill starts from the right figure. An LPS bill still in approval is not noted; Finance is told to reject it and raise it again.

## 5. Open Access: a clearance renewed ahead of time

**Decided: a clearance counts from its first day, not from the day it is entered.**

- A renewal recorded before its first day no longer replaces the client's running clearance on the client master.
- It takes over on its first day, the next time the clearance is read.
- Cancelling it leaves the running clearance alone.

**Basis:** a standing clearance is valid for the period the SLDC or RLDC states on it. The bid checks read the client master, so the master has to show what is in force today.

**What changed:** `syncClientClearance` moved to `backend/src/services/standingClearance.js`.
