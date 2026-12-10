# ZREIA_BAPI test results

TR EDSK936182 (task EDSK936183): class ZREIA_BAPI_HTTP + SICF node ZREIA_BAPI only.
Released 7-Dec-2026, imported into EDQ by Basis; the SICF node arrived
inactive in EDQ and was activated by user 30609 on 7-Dec.

## EDS 300 (before release, nothing posted)

| Check | Result |
|---|---|
| Ping | 200 `EDS / 300 / 30609` |
| Simulate bill | 200, RETURN E: vendor 1008239 not in CC 1000, GL 562401 no cost element (EDS master data). No dump, JSON fine |
| Clearing, unknown documents | 200, RETURN E "not an open item", stopped before FB05 |
| DocByRef | 200 `{"DOCUMENTS":[]}` |
| Unknown route | 404 JSON |

## EDQ 900

| # | Case | Result | SAP document | FB03 |
|---|---|---|---|---|
| 0 | Ping | 200 `EDQ / 900 / 30609` | | |
| 1 | Simulate bill, GL 562401 | RETURN E KI 280 "Define a cost element category for account 562401 (controlling area 1000)" | none | |
| 1b | Simulate bill, GL 761001 | RETURN S RW 614 "Document check - no errors" | none | |
| 2 | Vendor bill, no TDS, ₹1,000, ref ZRBTEST000002B | RETURN S RW 605, OBJ_KEY 190000333110002026 | 1900003331 / 1000 / 2026 | key 40 GL 761001 Dr 1,000 PC 1001; key 31 vendor 1008239 Cr 1,000 PC 1040; doc date and posting date 07.12.2026, period 9 |
| 3 | Same JSON again | RETURN W "Already posted as 1900003331 / 1000 / 2026", same OBJ_KEY | no second document | |
| 4 | Vendor bill with TDS, ACCOUNTWT Q4/Q4, base 1,000, ref ZRBTEST000004 | Simulate S RW 614, then post S RW 605, OBJ_KEY 190000333210002026 (CI not needed) | 1900003332 / 1000 / 2026 | key 40 GL 761001 Dr 1,000 PC 1001; key 31 vendor 1008239 Cr **999** PC 1040; key 50 GL 462151 "393(8)(ii) TDS POG" Cr **1.00** (text Q4) = 0.1% of 1,000 |
| 5 | Debit note KG ₹500 with Q4 TDS, ref ZRBTEST000005 | Simulate S, post S RW 605 | 1700000708 / 1000 / 2026 | 40 GL 761001 Dr 500 PC 1001; 31 vendor Cr **499** PC 1040; 50 GL 462151 TDS Cr **1.00** (0.1% of 500 = 0.50, rounded **up** to the rupee) |
| 6 | Credit note KG ₹200, no TDS, ref ZRBTEST000006 | Simulate S, post S RW 605 | 1700000709 / 1000 / 2026 | 50 GL 761001 Cr 200 PC 1001; 21 vendor Dr 200 PC 1040 |
| 7 | Clearing AB: bill 1900003331 (1,000) + credit note 1700000709 (200), new item −800, ref ZRBTEST000007 | **FAILED, wrapper bug.** FB05 refused with 00 349 "Field BSEG-PRCTR does not exist in dynpro SAPMF05A 0302", but the wrapper answered S with OBJ_KEY 170000070910000000 (the credit note's number, year 0000) | none (DocByRef ZRBTEST000007 empty) | Fixed on TR EDSK936196, see below. Retest after Basis imports it into EDQ |
| 7 (retest, after EDSK936196 import) | Same JSON | RETURN S F5 312 "Document 100022030 was posted in company code 1000", OBJ_KEY 010002203010002026; DocByRef finds it (AB, not reversed) | 0100022030 / 1000 / 2026 | 31 vendor 1008239 Cr 800 "Revised outstanding" (**profit centre empty**); 27 vendor Dr 800 PC 1040 (clearing line). FBL1N: 1900003331 (1,000) and 1700000709 (200) **cleared by 100022030**; new item 100022030 −800 open |
| 8 | Payment KZ ₹999 against TDS bill 1900003332 (ALLOC_NMBR 1900003332), bank GL 240312, ref ZRBTEST000008 | Simulate S, post S RW 605 | 1500005282 / 1000 / 2026 | 21 vendor Dr 999 PC 1040 (assignment 1900003332); 50 GL 240312 "AXIS_1001_O_CA_02998" Cr 999 PC 1001. **FBL1N: bill 1900003332 (−999) and payment 1500005282 (+999) both stay open**, so the BAPI payment does not clear the invoice |
| 7 (re-send) | Same JSON as the 7 retest | RETURN W "Already posted as 0100022030 / 1000 / 2026 for reference ZRBTEST000007", same OBJ_KEY (OBJ_TYPE here is BKPFF, the fresh answer said BKPF; the portal does not read OBJ_TYPE) | no second document | |
| 8b | Payment KZ ₹800 against the adjustment item 0100022030 (ALLOC_NMBR 0100022030), bank GL 240312, ref ZRBTEST000008B | Simulate S RW 614, post S RW 605, OBJ_KEY 150000528510002026 | 1500005285 / 1000 / 2026 | Payment stays open next to the −800 item (as in case 8) |
| 7b | Clearing AB, net zero: 0100022030 (800) + payment 1500005285 (800), NEW_ITEM 0, ref ZRBTEST000007B | RETURN S F5 312, OBJ_KEY 010002203110002026; DocByRef finds it | 0100022031 / 1000 / 2026 | FBL1N: 0100022030 −800 and 1500005285 +800 **both cleared by 100022031**; 100022031 itself has a +800 / −800 pair, both cleared. Vendor open total 186,280− → 185,480−. **So BAPI payment + net-zero Clearing call clears the invoice, with today's wrapper code** |
| 9 | Bad GL 999999, ref ZRBTEST000009 | RETURN E ×4 "G/L account 999999 is not defined in chart of accounts 1000", OBJ_KEY empty, rollback | none (DocByRef empty) | |
| 10 | DocByRef ZRBTEST000002B / 2026 | finds 1900003331, KR, not reversed | | |

FBL1N vendor 1008239, open at 07.12.2026, after cases 2–8 (before the case 7 retest): 1700000708 −499,
1700000709 +200, 1900003331 −1,000, 1900003332 −999, 1500005282 +999 (plus the
SAP team's own November items).

## Wrapper bug found in case 7 (fixed on TR EDSK936196)

1. `do_clear` sent `BSEG-PRCTR` for the new item; FB05's vendor line screen
   has no such field, so batch input stopped. Fix: the field is no longer sent;
   SAP derives the profit centre.
2. After a failed FB05, `lv_belnr` / `lv_bukrs` still held the last cleared
   document from the open-item loop, so the failure was reported as a posting
   of that document with year 0000. The portal would have recorded it as
   POSTED. Fix: the variables are cleared before SAP's answer is read, and a
   number that is not in BKPF under the reference is refused with an E line.

The fix is TR **EDSK936196** (task EDSK936197), activated in EDS 300 and
released 7-Dec-2026 14:40, export RC 0. It holds only `LIMU METH
ZREIA_BAPI_HTTP DO_CLEAR`. After the fix, EDS 300 still gave clean JSON for
Ping, the Clearing guard (unknown document: E "not an open item") and
DocByRef. EDS has no open items for vendor 1008239, so the FB05 path itself
can only be retested in EDQ (case 7) once Basis imports EDSK936196.
**Until then, EDQ has the old code: do not send an adjustment from the portal.**

After the case 7 retest, open: 100022030 −800, 1700000708 −499,
1900003332 −999, 1500005282 +999 (plus the SAP team's own items, e.g. KZ
1500005284 −1,999 of 07.12.2026, not ours).

## Differences from the contract so far

- GL 562401 (the portal's PURCHASE GL from TMG ZREIA_GL_MAP) is not a cost element in controlling area 1000 in EDQ, so a GL line with a cost centre is refused. FICO must create the cost element (KA01, or "cost element category" in the S/4 GL master FS00) before the portal can post bills to that GL. The tests use GL 761001, the SAP team's own test GL.
- TDS Q4 works as sent (no need for CI). SAP charged 0.1% on the whole base of this test bill. Whether the 50-lakh threshold is applied (tax only on the part above it) depends on the vendor's withholding-tax master and SAP's threshold settings, not on the portal: SAP team to confirm with a bill that crosses 50 lakh.
- TDS is rounded to the **nearest** whole rupee, half up (₹0.50 → ₹1, ₹1.50 → ₹2, but ₹1.20 → ₹1 on SDOC/000007). The portal should take the TDS amount from SAP (FB03 / FBL1N), not compute it.
- A BAPI payment (KZ) leaves both the invoice and the payment open in FBL1N. Clearing them needs F-44 / FB05 or a clearing call afterwards; not built yet, by decision.
- The open vendor item is net of TDS (999 here), which matches the portal's ad99dff fix (pay what SAP holds open).
- In the FB05 clearing document the new open vendor item has **no profit centre** (FB05's screen has no PRCTR field, so the wrapper no longer sends it), while the clearing line got 1040. If FICO needs PC 1040 on that open item, it must come from SAP derivation (substitution / document splitting), not from the portal: SAP team to confirm.
- The GL line's profit centre comes from the cost centre (1001), not from the vendor's 1040. That is SAP's derivation, not something the portal sends.

## Portal screen flow, EDQ 900 (7-Dec-2026)

The SAP PC's own portal (backend :4000, frontend :5173, test DB
`backend/src/db/reia-test.db`, `SAP_BAPI_*` from `backend/.env`). For the
test, the platform admin set the TMG PURCHASE GL to 761001 (GL 562401 has no
cost element in EDQ) and put it back to 562401 afterwards. Maker = Rahul
(REIA Maker), checker = Meera (REIA Checker), demo logins. Before each
Approve, the JSON the portal would send was printed from the register row
(`planDocument` + `bapiRequest`) and simulated in EDQ.

| Step | Portal row | SAP doc | Portal | SAP (FB03 / FBL1N) |
|---|---|---|---|---|
| 1. Vendor bill, portal bill SELLER-INV/2026/000001, ₹1,500, vendor 1008239 | SDOC/2026-27/000003 | **1900003333** (KR) | Approve → POSTED at once, TDS PENDING. Checker "Record TDS" 2 → "Open in SAP now ₹1,498.00" | 40 GL 761001 Dr 1,500 PC 1001; 31 vendor Cr **1,498** PC 1040; 50 GL 462151 TDS Cr **2.00** (0.1% of 1,500 = 1.50, rounded up) |
| 2. Credit note, by hand, ₹200 | SDOC/2026-27/000004 | **1700000712** (KG) | POSTED, "SAP document 1700000712 (FY 2026)" | open +200 |
| 3. Adjustment, bill 1900003333 + CN 1700000712 | SDOC/2026-27/000005 | **100022032** (AB) | Form showed 1,498 − 200 = **1,298**; Adjust → POSTED | FBL1N: 1900003333 and 1700000712 **cleared by 100022032**; only 100022032 −1,298 open. **Match** |
| 4. Payment against 100022032, bank ₹1,298, GL 240312 | SDOC/2026-27/000006 | **1500005286** (KZ) | POSTED; the portal sets the adjustment's outstanding to **0** | FBL1N: 100022032 −1,298 and 1500005286 +1,298 **both still open** (vendor balance is right, the items are not cleared). **Mismatch** |

Screen findings:

- Vendor No. 1008239 shows "Vendor 1008239 is not in SAP" on every form.
  The name check (`/reia-sap-docs/sap-party`) reads ZCB_MASTER_SRV on EDS
  client 300 (`SAP_MASTER_CLIENT`), while the posting goes to EDQ 900. Only a
  warning; it does not stop the draft. The check should ask the system that
  posts.
- The bill form pre-filled Vendor No. 21 (remembered for Sunrise Solar). It
  was changed to 1008239 by hand; after posting the entity remembers 1008239.
- Test DB row SDOC/2026-27/000002 (BILL, vendor 21, APPROVED, not in SAP) is
  from before the BAPI was on. It was not touched. Pressing "Send to SAP" on
  it would now post it in EDQ under vendor 21.
- The credit note form left Document date empty; the portal took the posting
  date. Fine.

## Payment and invoice clearing (STEP 4)

A BAPI payment (KZ) never clears what it pays: cases 8, 8b and the portal's
SDOC/000006 all left the invoice/adjustment item and the payment open.

Two ways were looked at:

- (a) Payment through the wrapper's Clearing (an F-53 style posting: bank line
  + clear the invoice in one FB05 document, AUGLV `AUSGZAHL`). One document,
  but the wrapper would need a new mode (bank GL line in FTPOST) and a new TR.
- (b) **BAPI payment, then a second Clearing call** with the invoice item and
  the payment, `NEW_ITEM` 0. **Tested and works with today's wrapper**: 7b
  cleared 0100022030 and payment 1500005285 as 0100022031.

Recommendation: (b). Portal change (Mac): after a PAYMENT row is POSTED, send
`POST Clearing` with
`CLEARING: [{against doc, its outstanding}, {payment doc, bank amount}]`,
`NEW_ITEM: { AMT_DOCCUR: 0 }`, ref e.g. the payment's ref + "C", and keep the
row "posted, not cleared" until that answers S (or W "Already posted").
With rebate or LPS the two items do not net to zero: then `NEW_ITEM` is the
difference, or the rebate/LPS lines must be on the payment document so that
it nets.

With the user's OK, the portal's payment was then cleared the same way by
hand (`tests/07c-clear-portal-payment.json`, ref SDOC202627000006C):
**0100022033**; FBL1N shows 100022032 −1,298 and 1500005286 +1,298 both
cleared by 100022033. So the portal flow, plus this one call, leaves SAP and
the portal in step (outstanding 0 on both).

## Idea: TDS amount in the wrapper's answer (not built)

Today the checker reads the TDS from FB03 and types it ("Record TDS").
The wrapper could return it:

- After `BAPI_TRANSACTION_COMMIT`, read `WITH_ITEM` for the new document
  (`BUKRS`, `BELNR`, `GJAHR` from OBJ_KEY): sum `WT_QBSHB` (tax in document
  currency) per `WITHT`; or read the BSEG line with `QSSKZ`/`KTOSL = 'WIT'`.
- Add `WT_AMOUNT` (and maybe `WT_BASE` = `WT_QSSHB`) to the answer JSON;
  also on the "Already posted" path, so a re-send gets it too.
- Size: one small private method (~30 lines) + one field in `ty_answer`, in
  `do_post` only. New EDS TR and import. On the portal (Mac): when
  `WT_AMOUNT` is present, record the TDS at once instead of PENDING.

## Portal payment with automatic clearing (commit a66ae53), EDQ 900, 7-Dec-2026

The Mac's a66ae53 was pulled on the SAP PC; the backend restart added the
`clear_*` columns (old payment SDOC/000006 came up as clear_status PENDING,
although it was cleared by hand as 0100022033: left alone). Local test DB,
TMG PURCHASE set to 761001 for the test and back to 562401 after. Each Approve
was pressed by the checker (Meera) after the user's OK.

| Step | Portal row | SAP | Check |
|---|---|---|---|
| Bill ₹1,200, vendor 1008239 (portal bill INV-PPA/2026/1001, amount typed) | SDOC/2026-27/000007 | **1900003334** (KR), Q4 TDS | FBL1N: vendor item **−1,199** open, so TDS was **₹1.00** (0.1% of 1,200 = 1.20, rounded to nearest, not up). "Record TDS" 1 → open 1,199 |
| Payment ₹1,199 against 1900003334 | SDOC/2026-27/000008 | **1500005287** (KZ, bank GL 240312) | Approve answered "SAP document 1500005287 (FY 2026). SAP cleared it against 1900003334 as 100022034." |
| Automatic Clearing (AB, ref SDCL202627000008, NEW_ITEM 0) | same row | **0100022034** | Row shows "Cleared in SAP: 100022034", clear_status CLEARED, clear_via BAPI, RETURN S F5 312. Bill row outstanding 0 |

FBL1N (vendor 1008239, all items) after: 1900003334 −1,199 and 1500005287
+1,199 both green, clearing doc 100022034 (plus the two AB lines ±1,199 of
0100022034). No "SAP refused" / "no answer", so the "Clear in SAP" retry
(step 4) was not needed.

Notes:

- The portal stores the clearing number without the leading zero
  (`100022034`), the same as for posted documents (`100022032`).
- The sap-party check still says "Vendor 1008239 is not in SAP" when the
  draft is made (it reads EDS 300; postings go to EDQ 900).
- SDOC/000006 shows "Not cleared in SAP yet" with a "Clear in SAP" button.
  It is cleared in SAP (0100022033). Use "Record clearing doc no." with
  0100022033 / 2026 rather than "Clear in SAP" (FB05 would refuse: the items
  are no longer open).

## 194Q 50-lakh limit on the portal (commit 7fccd1d), EDQ 900, 8-Dec-2026

The Mac's 7fccd1d was pulled on the SAP PC; the backend restart added
`tds_base` and the table `reia_sap_tds_opening`. Local test DB, TMG PURCHASE
set to 761001 for the test and back to 562401 after. The three earlier portal
bills were all booked already, so three test seller bills were added to the
local test DB only (SELLER-INV/2026/000003 ₹1,000, 000004 ₹1,500, 000005
₹1,200, copies of 000001). Each Approve was pressed by the checker (Meera)
after the user saw the JSON and said OK. Seller = PAN ABCDE1234F (Sunrise
Solar, vendor 1008239); purchases this year before the test ₹2,700.

| Case | Portal row | 194Q line on the draft | ACCOUNTWT sent | SAP doc | FB03 | FBL1N open |
|---|---|---|---|---|---|---|
| A, within limit (₹1,000) | SDOC/2026-27/000009 | ₹2,700 → ₹3,700, "No TDS line" | none | **1900003335** KR | 761001 Dr 1,000; vendor Cr 1,000; no TDS line | −1,000 |
| B, crosses limit (₹1,500), opening set to ₹49,95,300 ("EDQ test"), so ₹49,99,000 before | SDOC/2026-27/000010 | ₹49,99,000 → ₹50,00,500, "TDS base sent to SAP: ₹500" | Q4/Q4, `BAS_AMT_TC` 500, `BAS_AMT_IND` X | **1900003336** KR | 761001 Dr 1,500; vendor Cr 1,499; 462151 (393(8)(ii) TDS POG, Q4) Cr **1.00** | −1,499 |
| C, above limit (₹1,200) | SDOC/2026-27/000011 | ₹50,00,500 → ₹50,01,700, "TDS base sent to SAP: ₹1,200" | Q4/Q4, `BAS_AMT_TC` 1200, `BAS_AMT_IND` X | **1900003337** KR | 761001 Dr 1,200; vendor Cr 1,199; 462151 Cr **1.00** | −1,199 |

**Result: EDQ's Q4 takes the base entered by hand.** In case B SAP deducted
0.1% of 500 = 0.50 → ₹1.00 (on the whole 1,500 it would have been 1.50 → ₹2).
Case A carried no TDS and the row asked for no "Record TDS". "Record TDS" 1 on
B and C left the rows RECORDED with outstanding 1,499 and 1,199, as FBL1N shows.
After the test the opening was set back to 0 (remark "EDQ test over, reset to
0"); the seller now shows purchases ₹6,400 with TDS base so far ₹1,700 (the
test rows B and C).

Notes for the Mac:

- **A credit note without an entity is counted apart.** SDOC/2026-27/000004
  (credit note ₹200, vendor 1008239) has no `entity_id`, so the 194Q tab shows
  it under its own row "Vendor 1008239" (−₹200) instead of under PAN
  ABCDE1234F. The same seller's year is then split in two and the PAN total is
  ₹200 too high. A note (or any row) with a vendor no. that belongs to an
  entity with a PAN should count under that PAN.
- "Record TDS": a value typed into the number field was once not taken (empty
  field, "Type the TDS SAP deducted…"), and once the first click on "Record
  TDS" did nothing although the field showed 1; the second click recorded it.
  Worth a look, but it may be the browser automation.
- The checker's session logged out once between viewing a draft and pressing
  Approve (idle sign-out); after signing in again everything carried on.

## Outgoing bank GL 240612: what it needs (simulate only), EDQ 900, 9-Dec-2026

`AccDocumentPost?simulate=X` with a KZ payment of ₹100 to vendor 1008239
(tests/10-payment-240612-sim.json; nothing posted):

| GL line 240612 carries | SAP's answer |
|---|---|
| no cost centre, no profit centre | S RW 614 "Document check - no errors" |
| `COSTCENTER` 1040000000 | S, plus **W** "Do not assign any objects in cost accounting to account 240612" |
| `PROFIT_CTR` 1040 | S, no warning |

So 240612 is not a cost element: send **no cost centre** on it (SAP only warns
today, but it says not to). A profit centre is accepted but not required.

## Reverse and ResetClearing built in EDS 300 (TR EDSK936236), 9-Dec-2026

Class ZREIA_BAPI_HTTP replaced with `ZREIA_BAPI_HTTP.abap` in SE24 (EDS 300),
syntax check 0 errors (only the old BSIK_VIEW/BSID_VIEW warnings), activated.
TR **EDSK936236** (task EDSK936237) holds only this class. **Not released.**

Checks in EDS 300 that post nothing (`call.mjs` now sends Reverse and
ResetClearing as POST):

| Call | Answer |
|---|---|
| Ping | 200, SYSID EDS, CLIENT 300 |
| Reverse, DOC_NO 1999999999 (no such document) | 200, E "Document 1999999999 / 1040 / 2026 not found; nothing reversed" |
| Reverse without DOC_NO | 400, E "COMP_CODE, DOC_NO and FISC_YEAR are required; nothing reversed" |
| ResetClearing, CLEAR_DOC_NO 0199999999 (no such document) | 200, E "Document 0199999999 / 1040 / 2026 not found; nothing reversed" |

The COMP_CODE sent in these checks was 1040000000. SAP cut it to 1040
(BUKRS is 4 characters), so these checks do not prove the real company code.
The paths that post (REV_POST, FB08, FBRA) and the "Already reversed" W
answer are only tested in EDQ 900, cases A–E of REVERSAL_TASK.md, after
release and import.

## Wider check of EDSK936236 before release, EDS 300, 10-Dec-2026 (nothing posted)

Every call below stops before any SAP posting function: the document is
missing, the keys are missing, or the document is already reversed.

| Call | Answer |
|---|---|
| GET reverse (lower case) | 405 "Use POST" (the operation name is not case sensitive) |
| Reverse, body not JSON | 400 "COMP_CODE, DOC_NO and FISC_YEAR are required" |
| Reverse, no FISC_YEAR | 400, same |
| Reverse, DOC_NO "1" | E "Document 0000000001 / 1000 / 2026 not found" (ALPHA works) |
| Reverse, keys in lower case | read like upper case |
| Reverse / ResetClearing, the exact bodies of REVERSAL_TASK.md (1900003338, 0100022036) | E not found (they are EDQ numbers) |
| ResetClearing without CLEAR_DOC_NO (DOC_NO sent instead) | 400 "COMP_CODE, CLEAR_DOC_NO and FISC_YEAR are required; nothing reset" |
| Unknown operation | 404, lists Reverse and ResetClearing |
| **Reverse 1900000013** (FB60 bill, reversed in EDS by 1700000151) | **W "Already reversed as 1700000151 / 1000 / 2026"**, OBJ_KEY 170000015110002026 |
| Same, 5 calls at once | all 5 the same W and OBJ_KEY |
| Reverse 1900000013 with FISC_YEAR 2025 | E not found |
| **ResetClearing 1500000015** (KZ, reversed by 1700000149) | **W "Already reversed as 1700000149 / 1000 / 2026"** |
| Reverse 1700000151 (the reversal document itself) | W "Already reversed as 1900000013": SAP fills STBLG on both documents |

The portal's own `reverseDocument` / `resetClearing` (sapBapi.js), pointed at
EDS 300 for this check only: the W answers come back `ok: true` with docNo
1700000151 / 1700000149, and the E and 400 answers `ok: false` with the
message. The contract matches `reversalRequest()` in reiaSapDocuments.js.

Old endpoints unchanged: AccDocumentPost?simulate=X runs the check (EDS 300
lacks vendor 1008239 in company 1000, a master-data answer, nothing posted),
the Clearing guard refuses an item that is not open, DocByRef FEEF lists the
four reversed EDS documents with REVERSED true, GET AccDocumentPost gives 405.

Found by reading the code (fixed the same day, see the next section):

1. The "already reversed" check runs before the lock, not again after it.
   If two calls for one document come within the few seconds the lock waits,
   the second can reach SAP after the first has reversed it, and SAP's
   refusal comes back as E, although the document is reversed. Sending
   again then gives the W. AccDocumentPost checks inside its lock, so this
   is the one place that differs.
2. If the FB08 or FBRA function fails with no message (an exception
   without sy-msgid), the E line has an empty MESSAGE.
3. ResetClearing on a missing document says "nothing reversed"; "nothing
   reset" would match its 400 text.
4. COMP_CODE longer than 4 characters is cut to 4 without a word.

Only EDQ can show (cases A–E): REV_POST with OBJ_KEY = OBJ_KEY_R = AWKEY,
and whether RESET_CLEAR really reverses the clearing (if it only resets, the
answer is E "reset but not reversed"). The FB08 posting-interface path (for
documents made by hand, AWTYP not BKPFF) is not in cases A–E, because every
portal document is BKPFF: one hand-made FB60 document in EDQ would cover it.

## Fixes on the same TR EDSK936236, EDS 300, 10-Dec-2026 (nothing posted)

With the user's OK, the four points above were fixed in `ZREIA_BAPI_HTTP.abap`,
put into SE24 on the same TR EDSK936236 (no new TR) and activated. Syntax check:
0 errors, the same 4 BSIK_VIEW/BSID_VIEW warnings.

1. Reverse and ResetClearing check BKPF-STBLG again after taking the lock;
   if the document was reversed meanwhile, the answer is the W, and SAP is not
   called.
2. If FB08 or FBRA fails with no message, the E line says so ("FB08 refused
   the reversal and gave no message; nothing reversed", and the same for FBRA).
3. ResetClearing on a missing document now says "nothing reset".
4. COMP_CODE, DOC_NO, CLEAR_DOC_NO and FISC_YEAR are read as text first,
   trimmed, and refused with 400 if longer than SAP's field (4, 10, 10, 4).
   The retest also found that a value with a leading space used to shift:
   " 1000 " became " 100", and " 1900000013" would have become 0190000001
   (another document's number). Trimmed now.

Retest, EDS 300:

| Call | Answer |
|---|---|
| COMP_CODE 1040000000, DOC_NO 19000000131 or FISC_YEAR 20261 | 400 "... is too long; nothing sent to SAP" |
| COMP_CODE " 1000 ", DOC_NO " 1900000013 " | trimmed: W "Already reversed as 1700000151 / 1000 / 2026" |
| ResetClearing " 1500000015", FISC_YEAR as a JSON number | W "Already reversed as 1700000149 / 1000 / 2026" |
| ResetClearing 0100022036 (missing) | E "... not found; nothing reset" |
| All the calls of the section above | same answers as before |
| 5 Reverse + 5 ResetClearing at once on reversed documents | all 10 the right W |
| AccDocumentPost simulate, Clearing guard, DocByRef, 404 | unchanged |

Points 1 and 2 only act while SAP is posting or refusing, so EDS cannot show
them without a posting; they are checked by reading the code, and in EDQ.

## EDSK936236 released, 10-Dec-2026

After the Mac's review of bd90ee4: task EDSK936237, then request EDSK936236,
released in EDS SE09 at 10:16; export (0) Completed at 10:16:56. Waiting for
Basis to import it into EDQ (after EDSK936182 and EDSK936196, both already
there).

Read in EDQ 900 FB03 (nothing changed): 1900003343 / 1000 / 2026, KR "REIA
bill", reference MAC1202627000019, Ref. Transactn BKPFF, **Created By 30612**,
entered 09.12.2026 14:25:23. So AccDocumentPost puts the sender's SAP ID in
USNAM, as the portal sends it.

## Reversal cases A and B, EDQ 900, 10-Dec-2026 (EDSK936236 imported 11:06, RC 0)

Import checked in the EDS transport log: EDQ Import 11:06:27 and Generation
11:06:33, both (0). EDP shows only "Selection for Import" (queued, not imported).

**Case A**, with the user's OK: `Reverse` tests/11-reverse-bill.json
(1900003336 / 1000 / 2026, portal SDOC/2026-27/000010, unpaid bill with TDS 1.00,
REASON 01, USERNAME 30609). Answer: S "1900003336 / 1000 / 2026 reversed as
1700000720 / 1000 / 2026" plus SAP's RW 605 "Document posted successfully: BKPFF
170000072010002026 EDQCLNT900"; OBJ_KEY 170000072010002026. Route: REV_POST
(AWTYP BKPFF).

FB03 1700000720 (read only):

| Header field | Value |
|---|---|
| Document type | **KA** (Vendor Document), not AB as the task file expected |
| Posting date / period | 08.12.2026 / 09, the original's (none was sent) |
| Created By | **30609** (the USERNAME sent) |
| Ref. Transactn / key | BKPFF 170000072010002026 |
| Reversal Doc. / Reason | 1900003336 2026 / **01** |
| Entry | 10.12.2026 11:18:22 |

| Line | PK | Account | Amount |
|---|---|---|---|
| 1 | 50 | 761001 Security expenses (PC 1001) | 1,500.00- |
| 2 | 22 | vendor 1008239 (PC 1040) | 1,499.00 |
| 3 | 40 | 462151 TDS 393(8)(ii) Q4 | 1.00 |

The TDS line is reversed with the bill.

**Case B**: the same call sent again: W "Already reversed as 1700000720 / 1000 /
2026", same OBJ_KEY, no new document.

The test DB row SDOC/2026-27/000010 still says POSTED (the call went to the
wrapper, not through the portal); mark it reversed by hand or through the
portal's own "record" path before using that DB for portal tests.

**Case E**, with the user's OK: `Reverse` tests/12-reverse-cleared-bill.json
(1900003334 / 1000 / 2026, portal SDOC/2026-27/000007, still cleared by
0100022034). Answer: E, nothing reversed, with SAP's own lines:
RW 609 "Error in document: BKPFF $ EDQCLNT900", RW 632 "Document BKPFF
190000333410002026 EDQCLNT900 cannot be reversed", RW 630 "Reversal in component
Financial Accounting not possible", **F5 802 "Document 1900003334 1000 2026
already contains cleared items - reversal not possible"**. FB03 header of
1900003334 afterwards: no Reversal Doc. field, Created By 30609 as before.

**Case C, step 1 (STOPPED here)**, with the user's OK: `ResetClearing`
tests/13-reset-payment-clearing.json (clearing 0100022034 / 1000 / 2026, portal
payment SDOC/2026-27/000008: KZ 1500005287 against bill 1900003334). Answer:
**E "Clearing 0100022034 reset but not reversed; check FBRA/FB03 (SAP: Clearing
100022034 reset )"**.

So `POSTING_INTERFACE_RESET_CLEAR` only **resets** the clearing; it does not
reverse it, against the SAP team's answer of 9-Dec. The function has no
parameter for "reset and reverse" (signature read in SE37: I_AUGBL, I_BUKRS,
I_GJAHR, I_TCODE only).

State in EDQ after it (read only, nothing else sent):

- FB03 0100022034: AB "REIA payment clearing", FB05, Created By 30609, 07.12.2026,
  no Reversal Doc. Its two lines: PK 37 vendor 1008239 1,199.00- and PK 27
  vendor 1008239 1,199.00 (PC 1040).
- FBL1N vendor 1008239, open items on 10.12.2026: bill **1900003334 1,199.00-**,
  KZ **1500005287 1,199.00**, and both lines of **0100022034 (1,199.00- and
  1,199.00)** are open again. They net to zero. 1900003336 (case A) is no
  longer open: its reversal 1700000720 cleared it.

KZ 1500005287 was **not** sent to Reverse. Waiting for the Mac's decision.
What would finish it: FB08 of the AB 0100022034 (the wrapper's Reverse sends
AWTYP BKPF documents to POSTING_INTERFACE_REVERSE_DOC with FB08), which closes
its two lines; then Reverse of the KZ. Either the portal sends that FB08 as its
own step, or ResetClearing does FB08 itself after the reset (new TR).

**Reversal document type KA, not AB.** SAP takes it from the reversal document
type set for each document type (OBA7, table T003): KR reverses as KA here. It
is SAP's setting, not the code's; the portal does not rely on AB. To ask the
SAP team in one line: is KA fine, or do they want AB set for KR?

## ResetClearing: reset only if needed, then FB08 (TR EDSK936238), EDS 300, 10-Dec-2026

The Mac chose route (a) after case C. `do_reset_clear` now:

1. looks for items still cleared by the document (BSAK_VIEW, then BSAD_VIEW,
   then BSAS_VIEW on BUKRS + AUGBL + AUGGJ);
2. if some are, runs START / RESET_CLEAR (FBRA) / END as before, and returns E
   on SAP's error;
3. if none are (reset earlier, as 0100022034 is now), skips the reset, but only
   for a document posted by FB05; any other document that clears nothing is
   refused with E "... clears nothing and was not posted by FB05; nothing reset
   or reversed. Use Reverse for it", so a bill sent here by mistake is never
   reversed;
4. reverses the clearing document with FB08 through `do_reverse` (posting
   interface for AWTYP BKPF, reason 01, no posting date) and confirms it from
   BKPF-STBLG: S "... reversed as ..." plus S "Clearing ... reset" (or "was
   already reset"), OBJ_KEY = the reversal;
5. if FB08 refuses after a reset: E "Clearing ... reset - reset done, not
   reversed; send again", then SAP's lines. Sending again skips the reset.

The CDS views need host variables with `@` (strict Open SQL); the first syntax
check said so and was fixed before activation. AUGGJ exists in the views.
New TR EDSK936238 (task EDSK936239), class only; activated, 0 errors, the same
4 BSIK_VIEW warnings. Not released.

EDS 300 checks, nothing posted: ResetClearing 0100022036 (missing) → E "not
found; nothing reset"; ResetClearing 1500000015 (reversed) → W "Already reversed
as 1700000149"; no CLEAR_DOC_NO → 400; COMP_CODE too long → 400; Reverse
1900000013 → W; Reverse missing → E; unknown operation → 404. The reset and
FB08 paths themselves run only in EDQ (case C again: 0100022034 should now get
FB08 only).

## EDQ 900: EDSK936238 imported, case C again (10-Dec)

The Mac reviewed cdc4fe5. EDSK936238 was released 10-Dec 11:38 (task, then
request; export RC 0) and imported into EDQ 12:02 after EDSK936236 (import and
generation RC 0).

**C. ResetClearing 0100022034 again** (`tests/13-reset-payment-clearing.json`),
sent with the user's yes: HTTP 200, OBJ_KEY `010002203910002026`, two S lines:
"0100022034 / 1000 / 2026 reversed as 0100022039 / 1000 / 2026 (SAP: Document
100022039 was posted in company code 1000 )" and "Clearing 0100022034 was
already reset". Only FB08 ran, as planned.

FB03 header of 0100022039: type AB, header text "REIA payment clearing" (copied
from the original), posting date 07.12.2026 (period 09/2026, the original's date,
because no posting date is sent), entry 10.12.2026 12:06:56, Created By 30609,
TCode FB08, reversal of 100022034 / 2026, reason 01. Lines: PK 27 1,199 and
PK 37 1,199- on supplier 1005239, profit centre 1040.

FBL1N 1005239, open items at 10.12.2026: both AB lines of 0100022034 are gone
(cleared with their reversal); bill 1900003334 (1,199-) and KZ 1500005287
(1,199) are still open. 14 items, total 182,779- (unchanged, since the AB lines
netted to zero).

**Reverse KZ 1500005287** (`tests/14-reverse-payment.json`), sent with the
user's yes: HTTP 200, OBJ_KEY `170000072110002026`, S "1500005287 / 1000 / 2026
reversed as 1700000721 / 1000 / 2026" and S RW 605 "Document posted
successfully". AWTYP BKPFF, so BAPI_ACC_DOCUMENT_REV_POST ran.

FB03 header of 1700000721: type KA (as for the bill, see the KA note), header
text "REIA payment", reference SDOC202627000008, posting date 07.12.2026 (period
09/2026), entry 10.12.2026 12:09:09, Created By 30609, Ref. Transactn BKPFF, no
TCode, reversal of 1500005287 / 2026, reason 01. Lines: PK 32 1,199- on supplier
1005239 (PC 1040, "Payment against 1900003334/2026") and PK 40 1,199 on bank GL
240312 (PC 1001, "Paid from bank").

FBL1N 1005239, open items at 10.12.2026: KZ 1500005287 is gone (cleared with
its reversal); bill 1900003334 (1,199-) is the only item left from this payment.
13 items, total 183,978- (182,779- less the KZ's 1,199).

**Both sent again** (user's yes): ResetClearing 0100022034 → HTTP 200, W
"Already reversed as 0100022039 / 1000 / 2026", OBJ_KEY `010002203910002026`;
Reverse 1500005287 → HTTP 200, W "Already reversed as 1700000721 / 1000 / 2026",
OBJ_KEY `170000072110002026`. Nothing posted: FBL1N 1005239 afterwards still 13
open items, total 183,978-.

Case C is closed: the payment 240612-style chain (bill 1900003334, KZ
1500005287, AB 0100022034) is undone in EDQ except the bill, which stays open
(1,199-) as planned. Still open: case D (the Mac decides, probably through the
portal's Approve flow); the portal rows (SDOC/000010 → "Record reversal doc
no." 1700000720; the SDOC/000008 payment rows now reversed in SAP as 0100022039
and 1700000721); SAP team on KA vs AB for KR/KZ reversals.

## Portal, step 0: old rows caught up (10-Dec)

Local portal (reia-test.db, backend on 4000, BAPI to EDQ 900). Meera (REIA
Checker) had no SAP user ID; set to 30609 in SJVN Users (as admin). Rahul (REIA
Maker) asked for both reversals; Meera acted on them.

- **SDOC/000008** (payment 1500005287, cleared by 100022034): steps shown "FBRA
  clearing 100022034, FB08 payment 1500005287". "Record reversal doc no."
  0100022039 → rev_status PARTIAL ("Reversal part done in SAP"); then 1700000721
  → REVERSED, message "Reversed in SAP: FBRA clearing 100022034 → 100022039;
  FB08 payment 1500005287 → 1700000721. Open again: 1900003334 (1199)". Bill
  SDOC/000007 outstanding 0 → 1,199. Nothing sent to SAP (record only).
- **SDOC/000010** (bill 1900003336, reversed in case A): "Approve reversal",
  sent with the user's yes under SAP user 30609. SAP answered W "Already
  reversed as 1700000720 / 1000 / 2026"; the portal took it as done: row
  REVERSED, rev_doc_no 1700000720, step via BAPI.

FBL1N 1005239 afterwards (12:22): 13 open items, 183,978-, as before; nothing new
posted. Small wording point for the Mac: the portal names the clearing step
"FBRA" even though the wrapper now resets and then reverses with FB08.

## Portal, case D (10-Dec)

**Step 1.** Rahul (maker) asked to reverse bill SDOC/000003 (1900003333) first:
refused at once, nothing sent to SAP: "Adjustment SDOC/2026-27/000005 (SAP doc
100022032) uses SDOC/2026-27/000003: reverse it first, then this one".

**Step 2, before sending.** Rahul asked for payment SDOC/000006's reversal; the
portal lists "FBRA clearing 100022033 — reset and reverse", then "FB08 payment
1500005286". FB03 of 0100022033: type AB, TCode FB05, Ref. Transactn BKPF,
Created By 30609, entry 07.12.2026 16:51:25, reference SDOC202627000006, lines
PK 27 1,298 / PK 37 1,298- on 1005239; not reversed (the portal holds its number
"recorded by hand" because the answer was lost on 7-Dec).

**Step 2. Payment SDOC/000006** (KZ 1500005286, clearing 0100022033): Meera's
"Approve reversal", sent with the user's yes. Both steps done in one click,
12:25:46–47, under SAP user 30609:

1. ResetClearing 0100022033: "0100022033 / 1000 / 2026 reversed as 0100022040 /
   1000 / 2026 (SAP: Document 100022040 was posted in company code 1000 );
   Clearing 0100022033 reset (SAP: Clearing 100022033 reset )". The first real
   reset and FB08 in one call (case C had only the FB08).
2. Reverse 1500005286 (REV_POST): "reversed as 1700000722", RW 605.

Portal: SDOC/000006 REVERSED, rev_doc_no 1700000722, "Open again: 100022032
(1298)"; adjustment SDOC/000005 outstanding 1,298.

FB03 0100022040: type AB, TCode FB08, reversal of 100022033 / 2026, reason 01,
posting date 07.12.2026, Created By 30609, entry 10.12.2026 12:25:46; PK 37
1,298- / PK 27 1,298 on 1005239.
FB03 1700000722: type KA, BKPFF, reversal of 1500005286 / 2026, reason 01,
posting date 07.12.2026, Created By 30609, entry 12:25:47; PK 32 1,298- on
1005239 ("Payment against 100022032/2026"), PK 40 1,298 on bank GL 240312.

FBL1N 1005239 open items: 0100022032 (AB, 1,298-, "Revised outstanding") open
again; KZ 1500005286 gone (cleared with its reversal). 14 items, 185,276-.

**Step 3, before sending.** Rahul asked for adjustment SDOC/000005's reversal;
the portal lists one step: "FBRA adjustment 100022032 — reset and reverse: the
bill and the note are open again".

**Step 3. Adjustment SDOC/000005** (0100022032): Meera's "Approve reversal",
sent with the user's yes (12:29:55, SAP user 30609). ResetClearing answer:
"0100022032 / 1000 / 2026 reversed as 0100022041 / 1000 / 2026 (SAP: Document
100022041 was posted in company code 1000 ); Clearing 0100022032 reset (SAP:
Clearing 100022032 reset )". Portal: SDOC/000005 REVERSED, rev_doc_no
100022041, "Open again: 1900003333 (1498), 1700000712 (200)"; bill SDOC/000003
outstanding 1,498 (1,500 less TDS 2), credit note SDOC/000004 200.

FB03 0100022041: type AB, header text "REIA adjustment", TCode FB08, reversal
of 100022032 / 2026, reason 01, posting date 07.12.2026, Created By 30609; lines
PK 22 1,298 ("Revised outstanding"), PK 27 200, PK 37 1,498- on 1005239.

FBL1N 1005239 open items: bill 1900003333 (KR, 1,498-) and credit note
1700000712 (KG, 200) open again; 0100022032 gone. 15 items, 185,276-.

**Step 4. Credit note SDOC/000004** (1700000712): Rahul asked, Meera approved
with the user's yes (SAP user 30609). Reverse answer: "1700000712 / 1000 / 2026
reversed as 1700000723 / 1000 / 2026; Document posted successfully: BKPFF
170000072310002026 EDQCLNT900" (REV_POST). Portal: SDOC/000004 REVERSED,
rev_doc_no 1700000723. (The PC screen locked right after the call; checked
after the user unlocked it.)

FB03 1700000723: type KA, header text "REIA credit note", BKPFF, reversal of
1700000712 / 2026, reason 01, posting date 07.12.2026, Created By 30609, entry
10.12.2026 13:08:25; PK 32 200- on 1005239, PK 40 200 on GL 761001 (PC 1001).

FBL1N 1005239 open items: credit note 1700000712 gone (cleared with its
reversal); bill 1900003333 (1,498-) still open. 14 items, 185,476-.

**Step 5. Bill SDOC/000003** (1900003333): Rahul asked, Meera approved with the
user's yes (SAP user 30609). Before it, the backend had been restarted (the
app stopped the servers between turns) and the page first showed "SAP BAPI not
connected" because its config call ran during a restart; a reload showed
"connected". Reverse answer: "1900003333 / 1000 / 2026 reversed as 1700000724 /
1000 / 2026; Document posted successfully: BKPFF 170000072410002026
EDQCLNT900". Portal: SDOC/000003 REVERSED, rev_doc_no 1700000724.

FB03 1700000724: type KA, header text "REIA bill", BKPFF, reversal of
1900003333 / 2026, reason 01, document date 02.12.2026, posting date
07.12.2026, Created By 30609, entry 10.12.2026 14:18:25; PK 50 1,500- on GL
761001, PK 22 1,498 on 1005239, PK 40 2.00 on 462151 "393(8(ii))TDS POG" (Q4):
the TDS is reversed too.

FBL1N 1005239 open items: none of case D's documents is open (1900003333,
1700000712, 0100022032, 0100022033, 1500005286 all closed with their
reversals). 13 items, 183,978-, as after step 0.

**Case D passed.** Portal rows now: REVERSED 6 (SDOC/000003, 000004, 000005,
000006, 000008, 000010), POSTED 3 (000007, 000009, 000011), APPROVED 1
(000002, never sent), CANCELLED 1. The portal kept the SAP team's order: the
bill was refused while the adjustment used it, and every reversal reopened
exactly what its document had closed.

Points for the Mac:
1. The portal calls every clearing step "FBRA" (dialog, steps and messages),
   though the wrapper now resets and then reverses with FB08.
2. Reversal types: AB for the clearing/adjustment reversals (0100022039,
   0100022040, 0100022041), KA for KR/KZ/KG reversals (1700000720-724).
3. After a backend restart the SAP Documents page may show "SAP BAPI not
   connected" until reloaded.

## Reversal document type (10-Dec)

10-Dec: SAP team ne reversal type KA confirm kiya. Poonam ma'am had first asked
for AB; the type is not chosen by the BAPI or FB08 but comes from OBA7 (T003,
"Reverse document type"), which in EDQ is KA for KR, KG and KZ and AB for AB.
So reversals of bills, credit notes and payments stay KA (1700000720-724), and
reversals of clearings and adjustments stay AB (0100022039-041). No OBA7
change, no code change.

The reversal work is complete: step 0 and case D are above, the production
order is in HANDOFF.md. No more EDQ calls or postings until the Mac says so.
