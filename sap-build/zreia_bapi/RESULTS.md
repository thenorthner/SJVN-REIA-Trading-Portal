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
| 10 | DocByRef ZRBTEST000002B / 2026 | finds 1900003331, KR, not reversed | | |

## Differences from the contract so far

- GL 562401 (the portal's PURCHASE GL from TMG ZREIA_GL_MAP) is not a cost element in controlling area 1000 in EDQ, so a GL line with a cost centre is refused. FICO must create the cost element (KA01, or "cost element category" in the S/4 GL master FS00) before the portal can post bills to that GL. The tests use GL 761001, the SAP team's own test GL.
- TDS Q4 works as sent (no need for CI). SAP charged 0.1% on the whole base of this test bill. Whether the 50-lakh threshold is applied (tax only on the part above it) depends on the vendor's withholding-tax master and SAP's threshold settings, not on the portal: SAP team to confirm with a bill that crosses 50 lakh.
- The open vendor item is net of TDS (999 here), which matches the portal's ad99dff fix (pay what SAP holds open).
- The GL line's profit centre comes from the cost centre (1001), not from the vendor's 1040. That is SAP's derivation, not something the portal sends.
