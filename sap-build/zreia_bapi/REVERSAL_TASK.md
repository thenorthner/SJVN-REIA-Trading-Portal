# Task for the SAP PC: Reverse and ResetClearing in ZREIA_BAPI_HTTP (9-Dec-2026)

The portal (Mac) now asks the wrapper for two new operations. The portal
side is built and tested against this contract; only the SAP side is missing.
Edit only `sap-build/zreia_bapi/`. Do not touch portal code.

## What the SAP team decided (9-Dec-2026)

- Every reversal is one sequence: `POSTING_INTERFACE_START` → the action → `POSTING_INTERFACE_END`
  (the same as DO_CLEAR already does).
- **FB08** (`POSTING_INTERFACE_REVERSE_DOC`) for a document nothing has cleared:
  a bill, debit note, credit note, or a payment whose clearing was already reset.
- **FBRA** (`POSTING_INTERFACE_RESET_CLEAR`) for a clearing document (payment clearing, adjustment):
  **reset AND reverse**, not reset only.
- Reversal reason **01** only. **No posting date**: SAP takes the original's. If the period is
  closed, the SAP team opens it. Never reason 02.
- The reversal document comes out as type AB. TDS reverses by itself.
- If the TDS is already deposited, SAP gives its own standard error: pass it back as type E.
- The technical user gets FB08/FBRA authorization (SAP team).

## The contract (fixed: the portal already sends exactly this)

`POST /sap/bc/zreia_bapi/Reverse?sap-client=900`
```json
{ "COMP_CODE": "1000", "DOC_NO": "1900003338", "FISC_YEAR": "2026", "REASON": "01", "USERNAME": "30609" }
```

`POST /sap/bc/zreia_bapi/ResetClearing?sap-client=900`
```json
{ "COMP_CODE": "1000", "CLEAR_DOC_NO": "0100022036", "FISC_YEAR": "2026", "REASON": "01", "MODE": "REVERSE", "USERNAME": "30609" }
```

Answer, same shape as AccDocumentPost:
```json
{ "OBJ_TYPE": "BKPF", "OBJ_KEY": "<reversal BELNR 10><BUKRS 4><GJAHR 4>", "OBJ_SYS": "EDQCLNT900",
  "RETURN": [ { "TYPE": "S", "MESSAGE": "..." } ] }
```
- Success: TYPE S, OBJ_KEY = the **reversal** document (not the original).
- Refused: TYPE E with SAP's own message, no OBJ_KEY.
- **Already reversed** (BKPF-STBLG of the target is filled): do not call SAP again; answer
  TYPE **W** "Already reversed as <STBLG>/<BUKRS>/<STJAH>" with OBJ_KEY of that reversal.
  The portal relies on this: after a timeout it sends the same step again.

## How to build it

1. In SE37 read the exact signatures of `POSTING_INTERFACE_REVERSE_DOC` and
   `POSTING_INTERFACE_RESET_CLEAR` in EDS before writing code. Use the same values the SAP
   team used in their SE37 test sequence (START / RESET_CLEAR / END). For RESET_CLEAR find
   the parameter that makes it "reset and reverse" (a reversal reason given); if it is not
   clear, stop and ask the user to confirm with the SAP team. Do not guess.
2. Add `WHEN 'REVERSE' OR 'RESETCLEARING'` to the dispatcher, with methods `do_reverse`
   and `do_reset_clear` beside `do_clear`. POST only, JSON in/out like the others.
3. Before calling: check the target exists in BKPF (BUKRS/BELNR/GJAHR; pad the number with
   ALPHA). Missing → E "Document not found". STBLG filled → the W answer above.
   REASON missing → default '01'. Never pass a posting date (leave BUDAT initial).
4. Lock the target document (ENQUEUE on the document, like lock_ref) so two calls cannot
   reverse it twice.
5. START with `i_function = 'C'`, `i_mode = 'N'`, `i_update = 'S'` as in DO_CLEAR.
6. After END: read the reversal number from T_BLNTAB, else from the F5 312 message; then
   confirm it from BKPF-STBLG/STJAH of the original (that is the truth). If STBLG is still
   empty, answer E "SAP gave no reversal; check FB03 before sending again".
7. Keep the USERNAME field: FB08/FBRA enter under the wrapper's login (sy-uname), like
   FB05. Put the sender in the header text only if the function module offers a field for
   it; otherwise leave it and note this in RESULTS.md.

## Transport and tests (ask the user before each step below)

- New TR in EDS for the class change only. **Ask before creating it and before releasing
  it.** Never use EDSK936161, EDSK936162 or EDSK936155. Never touch EDP (production).
- Test in **EDQ 900** only, each real reversal after the user says yes. Ask the user which
  documents to use; the portal's demo documents (vendor 1002519) are candidates. Cases:
  - A. Reverse an unpaid KR bill (FB08). Bill shows reversed in FB03; TDS line reversed.
  - B. Send A again: answer W "Already reversed" with the same number.
  - C. Payment cleared by our Clearing: ResetClearing on the clearing doc → the bill and the
    payment open again in FBL1N; then Reverse the payment (FB08).
  - D. Adjustment (FB05 AB from our Clearing): ResetClearing → bill and credit note open,
    the new open item gone.
  - E. Reverse a bill that a clearing still holds (not reset): SAP's E message comes back as E.
- Record each result in RESULTS.md and update HANDOFF.md (TR number, order for production).
  Commit and push only files in `sap-build/zreia_bapi/`, when the user asks.
