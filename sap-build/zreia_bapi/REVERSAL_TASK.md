# Task for the SAP PC: Reverse and ResetClearing in ZREIA_BAPI_HTTP (9-Dec-2026)

The portal (Mac) now asks the wrapper for two new operations. The portal
side is built and tested against this contract; only the SAP side is missing.
Edit only `sap-build/zreia_bapi/`. Do not touch portal code.

## What the SAP team decided (9-Dec-2026)

- **Invoice / note / payment reversal (FB08)**: the SAP team's workbook "BAPI Reversal.xlsx"
  (sheet INVOICE REVERSAL FB08, 9-Dec) uses **`BAPI_ACC_DOCUMENT_REV_POST` + `BAPI_TRANSACTION_COMMIT`**,
  not the posting interface. Their test: `REVERSAL-OBJ_TYPE = BKPFF`,
  `OBJ_KEY = OBJ_KEY_R = 190000333810002026` (BELNR+BUKRS+GJAHR of the original),
  `PSTNG_DATE` blank, `FIS_PERIOD = 00`, `COMP_CODE = 1000`, `REASON_REV = 01`; `BUS_ACT = RFBU`.
  `REVERSAL-USERNAME` exists: put the sender's SAP ID there.
- **Payment reset (FBRA)**: sheet PAYMENT RESET(FBRA) uses the sequence
  `POSTING_INTERFACE_START` (I_CLIENT 900, I_FUNCTION C, I_MODE N, I_UPDATE S) →
  `POSTING_INTERFACE_RESET_CLEAR` (I_AUGBL = clearing doc, I_BUKRS, I_GJAHR, I_TCODE = FBRA) →
  `POSTING_INTERFACE_END`. RESET_CLEAR has **no reversal-reason parameter**: whether it also
  reverses the clearing document is an open question to the SAP team (see below).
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

1. In SE37 read the signatures of `BAPI_ACC_DOCUMENT_REV_POST` and
   `POSTING_INTERFACE_RESET_CLEAR` in EDS, and use the values of the SAP team's workbook above.
   **Reverse**: read BKPF-AWTYP/AWKEY of the target. AWTYP `BKPFF` (posted by our
   AccDocumentPost) → `BAPI_ACC_DOCUMENT_REV_POST` with OBJ_TYPE = AWTYP, OBJ_KEY = OBJ_KEY_R
   = AWKEY, then `BAPI_TRANSACTION_COMMIT` (WAIT = X) only if RETURN has no E/A, else
   `BAPI_TRANSACTION_ROLLBACK`. Any other AWTYP (an FB05 clearing/adjustment, or a document
   posted by hand in FB60) → do not guess: answer E "Not posted by the BAPI (AWTYP x): reversal
   route not agreed" until the SAP team says which function to use for it.
   **ResetClearing**: START / RESET_CLEAR / END exactly as in the workbook. Ignore `MODE` and
   `REASON` from the portal for now; answer with OBJ_KEY of the clearing document's reversal
   only if BKPF-STBLG got filled, otherwise answer S "Clearing <AUGBL> reset" with OBJ_KEY of
   the clearing document itself and say in the message that it was reset, not reversed.
2. Add `WHEN 'REVERSE' OR 'RESETCLEARING'` to the dispatcher, with methods `do_reverse`
   and `do_reset_clear` beside `do_clear`. POST only, JSON in/out like the others.
3. Before calling: check the target exists in BKPF (BUKRS/BELNR/GJAHR; pad the number with
   ALPHA). Missing → E "Document not found". STBLG filled → the W answer above.
   REASON missing → default '01'. Never pass a posting date (leave BUDAT initial).
4. Lock the target document (ENQUEUE on the document, like lock_ref) so two calls cannot
   reverse it twice.
5. START with `i_function = 'C'`, `i_mode = 'N'`, `i_update = 'S'` as in DO_CLEAR.
6. Reverse: the reversal's number is REV_POST's own export OBJ_KEY. ResetClearing: after
   END read T_BLNTAB, else the F5 312 message. In both cases
   confirm it from BKPF-STBLG/STJAH of the original (that is the truth). If STBLG is still
   empty, answer E "SAP gave no reversal; check FB03 before sending again".
7. USERNAME goes into `REVERSAL-USERNAME` for Reverse. RESET_CLEAR has no user field:
   it runs under the wrapper's login (sy-uname), like FB05; note this in RESULTS.md.

## Open with the SAP team (9-Dec) — do not build these until answered

- After FBRA of an **adjustment** (FB05 AB that posted a new open item for the revised
  amount), the new item stays open while the bill and note reopen. Which function reverses
  that AB document (REV_POST refuses AWTYP BKPF)? `POSTING_INTERFACE_REVERSE_DOC`?
- After FBRA of a **payment clearing** (our Clearing posts no new item), is anything left to
  reverse on the AB, or is reset enough?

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
