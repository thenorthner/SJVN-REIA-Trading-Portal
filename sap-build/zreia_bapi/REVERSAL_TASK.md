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
  `POSTING_INTERFACE_END`. RESET_CLEAR has no reversal-reason parameter; the SAP team
  confirmed (9-Dec, second answer) that **FBRA is enough for a clearing document: it resets
  and reverses it**.
- **Order** (SAP team, 9-Dec): (1) FBRA the payment's clearing, (2) FBRA the adjustment,
  (3) FB08 the credit note, (4) FB08 the invoice. The portal already sends them in this order
  and refuses a document while something posted still uses it.
- **A document posted by hand** (FB60, not by our BAPI): FB08 as well.
- Reversal reason **01** only. **No posting date**: SAP takes the original's. If the period is
  closed, the SAP team opens it. Never reason 02.
- The reversal document type is SAP's own setting (OBA7): KA for KR, KG and KZ, AB for an AB clearing. The SAP team confirmed KA on 10-Dec-2026. TDS reverses by itself.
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
   `BAPI_TRANSACTION_ROLLBACK`. Any other AWTYP (a document posted by hand in FB60) → FB08
   through the posting interface: START / `POSTING_INTERFACE_REVERSE_DOC` (FB08, reason 01,
   no posting date; read its signature in SE37) / END. The portal never sends an FB05
   clearing or adjustment to Reverse: those go to ResetClearing.
   **ResetClearing**: START / RESET_CLEAR / END exactly as in the workbook (FBRA resets and
   reverses). Ignore `MODE` and `REASON` from the portal. Answer with OBJ_KEY of the clearing
   document's reversal (BKPF-STBLG of the clearing document). If STBLG stays empty, answer E
   "Clearing <AUGBL> reset but not reversed; check FBRA/FB03" so a person looks.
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

Our payment is two documents (KZ by AccDocumentPost, then the AB of our Clearing), not one
F-53 style document. So a cleared payment takes FBRA on the AB, then Reverse on the KZ
(REV_POST, it is BKPFF). After FBRA, check in FBL1N that the bill and the KZ are open again
before sending the KZ's Reverse.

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
    the new open item gone (FBRA reverses the AB, SAP team 9-Dec). Then Reverse the
    credit note, then the bill.
  - E. Reverse a bill that a clearing still holds (not reset): SAP's E message comes back as E.
- Record each result in RESULTS.md and update HANDOFF.md (TR number, order for production).
  Commit and push only files in `sap-build/zreia_bapi/`, when the user asks.
