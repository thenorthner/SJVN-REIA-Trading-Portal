# Power Trading › View Bills — end-to-end test, 3 November 2026

**Screens covered:**
- All Bills
- Exchange Trading Margin
- Exchange Open Access
- Exchange Energy Settlement
- Bilateral Energy Settlement
- Bilateral SLDC Consent Fee
- Bilateral Open Access

All seven run on one register (`view_bill_invoices`, route `/api/view-bill-invoices`) and one shared ledger component.

**Branch:** `feat/trading-settlement-billing` (not committed). **Run on:** the local `platform.db`, which holds dummy data. The backend ran on port 4060 and the frontend on port 5186.

---

## How it was tested

- **API probe:** every ledger was read as each role. Every write was then tried: edit, payment, cancel and a note from the ledger. The writes covered good values, bad values, the wrong role, and a bill that is cancelled, paid or carries a note. The probe started at **12 of 35 checks passing**. After the fixes it passes **47 of 47**.
- **Browser:** each of the seven screens was opened. In them:
  - a part payment was recorded, and a payment over the outstanding was refused;
  - Edit was opened on a bill raised from the settlement;
  - a credit note was raised from the ledger;
  - a paid bill was refused cancellation, and an unpaid one was cancelled with a reason;
  - "Show cancelled" was ticked;
  - the screens were opened again as Finance and as Management.
- **Tests:**
  - The backend suite passes: 261 files and 3,279 tests.
  - 12 new View Bills tests were added.
  - The frontend has 336 passing tests. The 9 failures are the same `recharts` mock and 3D-pipeline failures that were there before this work.
- **Clean-up:** every row the probe and the browser run wrote was put back, so the register holds what it held before. That is 69 bills and the 8 receipts from the ISET ledger.

---

## Bugs found and fixed

### Reading the ledgers

| # | What was wrong | What it does now |
|---|---|---|
| 1 | The detail page looked for `lines` in the stored breakup, but the register stores `line_items`. So every bill raised from a settlement said "entered by hand, no itemised breakup". | It reads `line_items`, and shows the value of supply, the GST, the TDS the client should deduct and the net receivable. It also shows the pricing warnings, the payments received and where the bill stands. |
| 2 | "All Bills" was only a list of six links. | It now shows, for each ledger, the number of live bills, what they come to, and what is still outstanding. Exchange bills are settled out of client funds, so they show "from client funds" instead of an outstanding figure. |
| 3 | `status=FOO` returned an empty list, and there was no way to see cancelled bills. | `status` must be ACTIVE, CANCELLED or ALL. The ledgers have a "Show cancelled" box, and a cancelled row is greyed and badged. Provisional bills are badged too. |
| 4 | A `%` in the search box matched every bill. | It is searched as the character it is. |
| 5 | A long invoice number ran under the page buttons, and the Invoice facts sat in a scroll box with its lower rows hidden. | The number wraps, and the facts table shows in full. |
| 6 | The PDF export wrote client names and remarks into the print window as raw HTML. | Both are escaped, and the empty row spans every column. |

### Editing an invoice

| # | What was wrong | What it does now |
|---|---|---|
| 7 | A bill raised from the settlement could have its amount typed over. In the probe ₹50,000 became ₹1 and the client became "Somebody Else". | Its amount, client and dates stay as issued (CGST s.34: a correction is a debit or credit note). Only its remarks can be edited. The Edit form says so and disables the other fields. |
| 8 | A hand-entered (ISET) bill took a −₹5,000 amount, the date 2026-02-30, a due date before the invoice date, supply ending before it started, and a blank client. | All of these are refused with the field named. An amount also cannot go below what has already been received against the bill. |
| 9 | Editing a cancelled bill returned 400. | It returns 409. |

### Recording payments

| # | What was wrong | What it does now |
|---|---|---|
| 10 | Each receipt overwrote the one before. Once one was saved the button disappeared, so a part payment could never be followed by another. | Each receipt is its own row (`view_bill_payments`). The ledger columns show the sum of the receipts, the latest date and the latest bank. The button stays until nothing is outstanding. Receipts saved before this change were carried over as the first row. |
| 11 | The probe could save −₹100, a blank amount, 2026-02-30, a date before the invoice, the year 2099, TDS at 150%, and ten times the invoice amount. | All are refused. The payment date must fall between the invoice date and today. TDS is 0–20%, the highest rate under s.206AA. A receipt plus TDS cannot exceed what is outstanding, not even by 50 paise; any excess is recorded as an advance. |
| 12 | A payment could be recorded on a cancelled bill. | This is refused (409). |
| 13 | Finance could not record a receipt (403), although receipts are Finance's work. | The desk and Finance can both record receipts. Management cannot (403). |
| 14 | Nothing said what was still owed. | Outstanding = the invoice amount + approved debit notes − approved credit notes − receipts − TDS deducted. It appears on every row, in the View modal, on the detail page and in the PDF. |

### Cancelling an invoice

| # | What was wrong | What it does now |
|---|---|---|
| 15 | A bill could be cancelled with no reason, cancelled twice, cancelled after money had come in, and cancelled under a live note. | A reason is required. A second cancel returns 409. A paid bill returns 409 with the advice to raise a credit note for what is not owed. A bill under a draft, issued or settled note returns 409 until the note is cancelled. Who cancelled and when are recorded. |
| 16 | The PDF of a cancelled bill looked like a live one. | It carries "CANCELLED — reason" under the title. |

### Notes and numbers

| # | What was wrong | What it does now |
|---|---|---|
| 17 | A note against a bilateral bill was posted to the contract's client, which is the generator (Teesta). The bill itself goes to the buyer. Notes on HPPC's and NDMC's bills therefore landed in Teesta's ledger. | A note posts to the client the invoice is addressed to. It is refused for any other client (400), and refused if the addressee is not a trading client (404). |
| 18 | A note could be raised against a cancelled bill. It was refused only by chance, as "client not found". | This is now refused outright (409). |
| 19 | Notes were raised through four text prompts, and the debit or credit type was typed by hand. | A form has a Debit/Credit select, the amount, the tax, a reason select from the API's list, and details. |
| 20 | A bilateral bill to NDMC was numbered with the generator's code (`SJVN/BILAT/OA/TEESTA/…`), or as "NEW" from "New Delhi…". | The number takes the short code of the party the bill is addressed to (`…/NDMC/…`). |

### Who sees which button

| # | What was wrong | What it does now |
|---|---|---|
| 21 | Edit, Payment and Note were shown to every role that can read, and Management got 403 on each. | The buttons follow the API. The desk sees Edit, Payment, Note and Cancel. Finance sees Payment and Note. Management and the administrators see View and PDF only. A cancelled bill offers no actions. |

---

## Decided here

- **An issued invoice is not typed over.** It is corrected with a debit or credit note (CGST s.34). Hand-entered ISET rows stay editable, with validation.
- **Payments come in parts.** Each receipt is kept. The payment date runs from the invoice date to today. TDS is at most 20%. Nothing can be received beyond the outstanding.
- **A paid bill, or one carrying a note, is not cancelled.** It is credited or cleared first.
- **A note follows the invoice's addressee.**
- **Finance records receipts.**

## Open — not changed in this run

1. **GST on margin and fee bills is opt-in.**
   - The GST checkbox on Generate Bill is unticked by default. Every margin and registration-fee bill raised today went out at ₹0 GST.
   - My recommendation:
     - Charge 18% by default on the trading margin and on registration and application fees. These are taxable services.
     - Keep OA and SLDC charges free of GST, as a pass-through recovered as a pure agent.
   - This belongs to Generate Bill, not View Bills.
2. **No way to reverse a payment.** A wrong receipt can only be removed in the database. A "reverse receipt" action with a reason is the next step.
3. **The PDF lacks tax-invoice particulars.** It still has no supplier GSTIN, PAN, address or HSN/SAC. SJVN's registration details are blank in the issuer master.
4. **No receipts on exchange ledgers.** Exchange bills settle through client funds and netting, so those ledgers record none. If SJVN bills margin to a client who pays it separately, those ledgers will need the payment columns.
5. **Junk from the earlier Bill-module run.** Bills raised before that run's fixes are still on the register. One example is SJVN/BILAT/OA/NEW/202611/1, which has a due date before its invoice date and no supply period. They can be cancelled from the screen now; that needs a reason.
