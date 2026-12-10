# Handoff: REIA BAPI posting wrapper (SAP side), state on 7-Dec-2026

For the Claude working on the portal code on the Mac. Written by the Claude
on the SAP-connected Windows PC, which has SAP GUI and the SJVN network.

## In one paragraph

The SAP side that `backend/src/services/sapBapi.js` calls now exists and works.
It is an ICF REST handler, class `ZREIA_BAPI_HTTP` at `/sap/bc/zreia_bapi`.
It was built in EDS (DEV) on TR **EDSK936182**, which has been released,
imported into **EDQ 900** and activated there. Real postings in EDQ 900
succeeded: a vendor bill with no TDS, a re-send that was refused as a
duplicate, a vendor bill with Q4 TDS, and a read-back by reference. The
portal's JSON contract was **not changed**. The portal itself has not
posted through it yet: the test calls came from `call.mjs` on the SAP PC.

## SAP landscape (verified)

| System | Role | Host | HTTP |
|---|---|---|---|
| EDS | DEV, S/4HANA | sjvneds.sjvn.co.in (10.10.237.14) | :53000 (same host as the OData services) |
| EDQ | QA | sjvnedq.sjvn.co.in (10.10.237.56) | :53000 |
| EDP | PROD | 10.10.237.71 | not touched |

- User 30609, company code 1000. No Eclipse ADT on the SAP PC, so everything
  was done through SAP GUI (SE24, SICF, SE09) by computer use.
- EDS clients: 200 (FI push-pull OData) and 300 (vendor bill / master / this build).

## What was built

| Object | Where | Notes |
|---|---|---|
| Class `ZREIA_BAPI_HTTP` | package ZSJVN_OWN | `IF_HTTP_EXTENSION`; holds all the logic. Source: `ZREIA_BAPI_HTTP.abap` |
| ICF node `/default_host/sap/bc/zreia_bapi` | SICF | Standard logon (Basic auth), no stored user, client taken from `?sap-client=` |
| TR **EDSK936182** (task EDSK936183) | EDS | Holds only the 2 objects above. Released 7-Dec, export RC 0, imported to EDQ by Basis |
| TR **EDSK936196** (task EDSK936197) | EDS | Fix of method DO_CLEAR (case 7 bug, see RESULTS.md). Released 7-Dec 14:40, RC 0. Imported into EDQ 7-Dec; case 7 passed after it. Production needs both TRs, in this order |
| TR **EDSK936236** (task EDSK936237) "REIA BAPI wrapper Reverse ResetClearing" | EDS 300 | Endpoints **Reverse** and **ResetClearing** (REVERSAL_TASK.md). Only class ZREIA_BAPI_HTTP: CLSD, CPUB, CPRI and 7 METH (IF_HTTP_EXTENSION~HANDLE_REQUEST, REVERSE_DOCUMENT, RESET_CLEARING, DO_REVERSE, DO_RESET_CLEAR, ALREADY_REVERSED, REVERSED_AS). Made and activated 9-Dec; fixes of 10-Dec (re-check under the lock, key lengths, messages) activated on the same TR. Syntax check 0 errors (the same 4 BSIK_VIEW/BSID_VIEW warnings). Reviewed by the Mac (bd90ee4). **Released 10-Dec 10:16** (task first, then request), export RC 0. Imported into EDQ 10-Dec 11:06, RC 0 |
| TR **EDSK936238** (task EDSK936239) "REIA BAPI wrapper ResetClearing reset then FB08" | EDS 300 | RESET_CLEAR only resets (EDQ case C, 10-Dec), so ResetClearing now resets only if the clearing still clears something (BSAK_VIEW/BSAD_VIEW/BSAS_VIEW, AUGBL + AUGGJ), then reverses the clearing document with FB08. Only class ZREIA_BAPI_HTTP (CPUB, DO_RESET_CLEAR, RESET_CLEARING). Activated 10-Dec 11:31, syntax 0 errors. Reviewed by the Mac (cdc4fe5). **Released 10-Dec 11:38** (task first, then request), export RC 0. Imported into EDQ 10-Dec 12:02, RC 0 (generation 12:02:51, RC 0) |

**Production move (list for Basis, in this order).** All six TRs are
released and in EDQ 900; nothing has been imported into EDP, and we release
or import nothing more ourselves:

1. EDSK936182 (wrapper class + SICF node), then activate the SICF node
   `/default_host/sap/bc/zreia_bapi` in EDP by hand (it arrives inactive, as
   in EDQ)
2. EDSK936196 (DO_CLEAR fix)
3. EDSK936236 (Reverse and ResetClearing)
4. EDSK936238 (ResetClearing reset then FB08). 3 and 4 change only class
   ZREIA_BAPI_HTTP, so they go after 1 and 2, in this order. Both passed in
   EDQ 900 (cases A–E and the portal's step 0 and case D, see RESULTS.md).
5. EDSK936102 (ZCB_MASTER_SRV, vendor/customer name check: SEGW project,
   MPC/DPC classes, IWMO/IWSV/IWOM/IWSG, SICF node, 12 objects; task
   EDSK936103), then EDSK936112 (customizing, client 300: only
   `/IWFND/V_MGDEAM`, the service's system alias LOCAL; task EDSK936113).
   **Both released 7-Dec 18:30, export RC 0** (EDSK936102 had to be released
   from client 200, where it was made). After the import, check
   `/IWFND/MAINT_SERVICE` in EDQ 900: ZCB_MASTER_SRV active with alias
   LOCAL, and its SICF node active. Before the import EDQ 900 answered
   `$metadata` with 403 /IWFND/MED/170 "No service found" (7-Dec), and the
   portal falls back to EDS 300 with an amber caution (dc3a555).
   **Imported into EDQ 900 on 8-Dec.** The service came in registered with
   alias LOCAL but its ICF node (ODATA) inactive, so EDQ answered 404
   "service is not available"; activated in `/IWFND/MAINT_SERVICE`
   (ICF Node → Activate) with the user's OK. After that `$metadata` 200,
   VendorSet('1008239') → "HIMANSHU .", KANGRA 176027, and an unknown number
   404 "Vendor 9999991 not found". Portal draft screen (Maker): 1008239
   shows "SAP: HIMANSHU ., KANGRA 176027" with no amber caution; 9999991
   shows the red "is not in SAP (… client 900, where documents post)".
   In production the same ICF activation step will be needed after the import.

- **Do not confuse it with EDSK936162**, the user's own Medical Card
  customizing request. It was misread once and caught in SE09.
- The node came into EDQ **inactive**, which gave a 403. It was activated in
  EDQ SICF with the user's OK. Expect the same on the import into production.

Endpoints (details in `README.md`):

- `GET Ping`
- `POST AccDocumentPost[?simulate=X]`: `BAPI_ACC_DOCUMENT_POST`, then
  COMMIT WAIT=X or ROLLBACK
- `POST Clearing`: FB05 through `POSTING_INTERFACE_*`
- `GET DocByRef?COMP_CODE=&REF_DOC_NO=&FISC_YEAR=`

How the wrapper behaves (matches the contract in `sapBapi.js`):

- Every answer is JSON: `{OBJ_TYPE, OBJ_KEY, OBJ_SYS, RETURN[]}`. HTTP 200
  whether SAP posted or refused.
- **Duplicate guard:** before posting, it looks in BKPF for the same BUKRS +
  XBLNR (= REF_DOC_NO) + BLART + GJAHR, not reversed. If found, nothing is
  posted, and the answer is that document's OBJ_KEY with a `W` line
  "Already posted as ...". So the portal can safely re-send after a timeout.
- Calls with the same reference are serialised with `ENQUEUE_E_TABLE`
  (pseudo name `ZREIA_BAPI_LOCK`).
- HTTP 400 + `RETURN E`: the body had no `DOCUMENTHEADER.COMP_CODE`.
- HTTP 500 + `RETURN E`: an ABAP exception was caught. A short dump gives
  ICF's own HTML 500 page. The portal treats both as "unknown, maybe posted".
- Clearing:
  - checks that every `CLEARING[]` item is open (BSIK/BSID) with exactly
    `AMT_DOCCUR`, and that the items net to `NEW_ITEM.AMT_DOCCUR` (same sign)
  - refuses if the same BELNR is also open in another year (FTCLEAR selects
    by BELNR only)
  - takes BUPLA/SECCO/PRCTR/ZUONR for the new item from the first
    `ACCOUNTPAYABLE` line
  - posting keys: vendor 31/21, customer 01/11

## Test results so far (EDQ 900 unless stated; full table in `RESULTS.md`)

| # | Case | Result |
|---|---|---|
| EDS | Ping, simulate, Clearing guard, DocByRef, unknown route | All clean JSON, no dumps (before release) |
| 0 | Ping | `EDQ / 900 / 30609` |
| 1 | Simulate, GL 562401 | **E KI 280: GL 562401 is not a cost element in CO area 1000** (FICO master data) |
| 1b | Simulate, GL 761001 | S "no errors" |
| 2 | KR bill ₹1,000, no TDS, ref ZRBTEST000002B | **1900003331/1000/2026**. FB03: 40 GL 761001 Dr 1,000 (PC 1001 from the cost centre), 31 vendor 1008239 Cr 1,000 (PC 1040) |
| 3 | Same JSON again | W "Already posted as 1900003331", no second document |
| 4 | KR bill ₹1,000 with ACCOUNTWT Q4/Q4, ref ZRBTEST000004 | **1900003332/1000/2026**. FB03: 40 GL 761001 Dr 1,000; 31 vendor Cr **999**; 50 GL **462151** "393(8)(ii) TDS POG" Cr **1.00** (0.1%). Q4 works, CI not needed |
| 10 | DocByRef ZRBTEST000002B | finds 1900003331, not reversed |

| 5 | Debit note KG ₹500 with Q4 TDS | **1700000708**: vendor Cr 499, TDS 1.00 (0.50 rounded **up**) |
| 6 | Credit note KG ₹200 | **1700000709**: GL Cr 200 (50), vendor Dr 200 (21) |
| 7 | Clearing AB (FB05) | First run found a wrapper bug (fixed on TR **EDSK936196**, imported into EDQ). Retest: **0100022030**, bill 1900003331 + credit note 1700000709 cleared, new item −800 open. The new open item has **no profit centre** (SAP team to confirm if PC 1040 is needed) |
| 8 | Payment KZ ₹999, bank GL 240312 | **1500005282**. FBL1N: invoice 1900003332 and the payment **both stay open** (BAPI payment does not clear) |
| 9 | Bad GL 999999 | E, rollback, nothing posted |

| 7 re-send | Same JSON | W "Already posted as 0100022030", no second document |
| 8b + 7b | Payment 1500005285 (₹800) against 0100022030, then net-zero Clearing | **0100022031** cleared both: BAPI payment + Clearing call clears the invoice |
| a66ae53 | Portal: bill SDOC/000007 1900003334 (TDS 1.00), payment SDOC/000008 1500005287, automatic Clearing | **0100022034** cleared both; row shows "Cleared in SAP" |

Portal screen flow, done 7-Dec (details in RESULTS.md, "Portal screen flow"),
with the local test DB GL map PURCHASE→761001 (put back to 562401 after):
bill SDOC/000003 → 1900003333 (TDS 2.00 recorded, open 1,498), CN SDOC/000004
→ 1700000712, adjustment SDOC/000005 → 100022032 (open 1,298, matches SAP),
payment SDOC/000006 → 1500005286. **The payment leaves 100022032 and
1500005286 open in SAP while the portal shows 0.**

## Findings that matter for the portal

1. **GL 562401 (TMG PURCHASE GL) cannot take a cost centre in EDQ.** It is not
   a cost element in CO area 1000; it is the same in EDS 300. A real portal
   bill to that GL will be refused until FICO creates the cost element. Ask
   to pass on: "create cost element (category) for GL 562401 in controlling
   area 1000, EDQ then production". Tests use GL 761001 meanwhile.
2. **Cost centre is 1001000000** (the user's decision on 7-Dec, from the SAP
   team's xlsx test). It is set in the SAP PC's `backend/.env`
   `SAP_BAPI_POSTING`. Profit centre on the vendor line stays 1040. On the GL
   line, SAP derives PC 1001 from the cost centre by itself.
3. **TDS:** Q4 is accepted. On this small bill SAP took 0.1% of the whole
   base. **Decision (user, 8-Dec): the 50-lakh 194Q threshold is validated
   on the portal, not by SAP.** SAP only works out 0.1% of the base it is
   given. The BAPI can take that base: `ACCOUNTWT` is structure BAPIACWT09
   (seen in EDQ SE11, 8-Dec), which has `BAS_AMT_TC` (base in document
   currency) and `BAS_AMT_IND` = `X` (base entered by hand). The wrapper
   passes `ACCOUNTWT` to the BAPI as it comes, so no SAP change is needed.
   Not yet proven by a posting (see the Mac list, item 3).
4. **The vendor's open item is net of TDS** (999), which agrees with portal
   commit ad99dff (pay what SAP holds open).
5. `CLEARING[].AMT_DOCCUR` must equal what SAP holds open. For a bill with
   TDS that is the net amount, or the wrapper refuses.

6. **TDS is rounded to the nearest whole rupee** by SAP (0.50 → 1, 1.50 → 2, 1.20 → 1); take the TDS amount from SAP, don't compute it.
7. **A KZ payment leaves invoice and payment open**; clearing them needs a separate clearing step.

## What the Mac must change in the portal (from the 7-Dec tests)

1. ~~After a PAYMENT posts, send a second `Clearing` call~~ **Done in a66ae53
   and passed in EDQ 900**: SDOC/000008 payment 1500005287 cleared bill
   1900003334 at once as 0100022034 (RESULTS.md, "Portal payment with
   automatic clearing"). Record 0100022033 on the old SDOC/000006 by hand.
2. The vendor/customer name check (`sap-party`) reads EDS 300 while postings
   go to EDQ 900: point it at the posting system (or a client setting of its own).
3. **50-lakh 194Q threshold on the portal** (user's decision, 8-Dec). Per
   vendor (PAN) and financial year, keep the running purchase total; for each
   bill or debit note send to SAP:
   - total still at or below 50 lakh after this bill: **no `ACCOUNTWT` line**
     (EDQ case 2 showed that a bill without it posts with no TDS);
   - this bill crosses 50 lakh: `ACCOUNTWT` with `WT_TYPE`/`WT_CODE`,
     `BAS_AMT_TC` = only the part above 50 lakh, `BAS_AMT_IND` = `X`;
   - already above 50 lakh: `ACCOUNTWT` as today (SAP takes the whole base).
   Send the base, not the TDS amount, so SAP keeps its own rounding (to the
   nearest rupee). Open points: the opening FY total for each vendor
   (purchases booked in SAP outside the portal also count), and what a credit
   note does to the running total. Before going live, one EDQ test posting
   with `BAS_AMT_TC` (with the user's OK) to see that Q4 accepts a base
   entered by hand.
4. Optional: use `WT_AMOUNT` from the wrapper if it is built (RESULTS.md, idea).

## Portal config on the SAP PC

- The repo there is at `637a113` (pulled 7-Dec). It already includes the Mac's
  `SAP_BAPI_CLIENT/USER/PASSWORD` change. **No portal code was changed on the
  SAP PC.** Keep portal code changes on the Mac, and the SAP PC only pulls.
- `backend/.env` there now has the following (keys only, password never
  written by Claude):

  ```
  SAP_CLIENT=200                      # unchanged: FI push-pull OData on EDS/200
  SAP_BAPI_POSTING={"BUS_ACT":"RFBU","COSTCENTER":{"PURCHASE":"1001000000"},"VENDOR":{"BUSINESSPLACE":"HP02","SECTIONCODE":"1001","PROFIT_CTR":"1040"},"TDS":{"WT_TYPE":"Q4","WT_CODE":"Q4"}}
  SAP_BAPI_ENABLED=true
  SAP_BAPI_URL=http://sjvnedq.sjvn.co.in:53000/sap/bc/zreia_bapi
  SAP_BAPI_CLIENT=900
  SAP_BAPI_USER=30609
  SAP_BAPI_PASSWORD=...               # EDQ password, typed by the user
  ```

- The EDS password (`SAP_PASSWORD`) gives **401 in EDQ**. EDQ has its own
  password.
- The user pasted the EDQ password into chat once. They were told to change
  it after testing. **Never write, print or reuse a password anywhere but
  `backend/.env`.**

## Files in `sap-build/zreia_bapi/`

| File | What |
|---|---|
| `ZREIA_BAPI_HTTP.abap` | The full class source as active in EDS/EDQ. Paste into SE24 from the `CLASS` line; the header comment block is not part of the class |
| `README.md` | Endpoints, SICF settings, how to move or remove it |
| `RESULTS.md` | The case-by-case results table |
| `call.mjs` | Test runner that reads user and password from `backend/.env`; never prints the password |
| `tests/*.json` | Payloads: 02 (GL 562401), 02b (GL 761001), 04 (Q4 TDS), 04c (CI TDS, unused), 05 (debit note), 06 (credit note), 07 (real clearing), 07-dryrun (fake documents), 08 (payment), 09 (bad GL) |
| `HANDOFF.md` | This file |

Run a test like this:

```bash
node sap-build/zreia_bapi/call.mjs http://sjvnedq.sjvn.co.in:53000/sap/bc/zreia_bapi 900 AccDocumentPost sap-build/zreia_bapi/tests/04-bill-tds-q4.json simulate
```

## Ground rules the user set (still in force)

- Ask before every real posting in SAP, before creating a transport, and
  before releasing one.
- Never touch production. Never change Z objects we did not create, and
  never use the user's other TRs (EDSK936161/936162/936155 are Medical Card work).
- In SAP GUI on the SAP PC, the user keeps their own sessions open (EDQ
  session 4 = PA0001). Work only in new `/o` sessions.
- No git commit or push unless the user asks.
- The user is new to SAP: explain in plain Hinglish, step by step.
