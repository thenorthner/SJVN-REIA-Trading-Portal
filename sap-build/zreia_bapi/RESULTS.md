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
- TDS is rounded **up** to the whole rupee (₹0.50 on a ₹500 debit note became ₹1.00). The portal should take the TDS amount from SAP (FB03), not compute it.
- A BAPI payment (KZ) leaves both the invoice and the payment open in FBL1N. Clearing them needs F-44 / FB05 or a clearing call afterwards; not built yet, by decision.
- The open vendor item is net of TDS (999 here), which matches the portal's ad99dff fix (pay what SAP holds open).
- In the FB05 clearing document the new open vendor item has **no profit centre** (FB05's screen has no PRCTR field, so the wrapper no longer sends it), while the clearing line got 1040. If FICO needs PC 1040 on that open item, it must come from SAP derivation (substitution / document splitting), not from the portal: SAP team to confirm.
- The GL line's profit centre comes from the cost centre (1001), not from the vendor's 1040. That is SAP's derivation, not something the portal sends.
