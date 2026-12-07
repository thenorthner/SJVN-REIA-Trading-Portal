# ZREIA_BAPI: the SAP side of the portal's BAPI posting

The portal (`backend/src/services/sapBapi.js`) posts REIA's bills, notes,
adjustments and payments to this REST wrapper, which calls the FI BAPIs.

## Objects (all in EDS, package ZSJVN_OWN, TR EDSK936182 "REIA BAPI posting wrapper ZREIA_BAPI")

| Object | Type | What |
|---|---|---|
| `ZREIA_BAPI_HTTP` | Class (SE24) | ICF handler (`IF_HTTP_EXTENSION`) and the posting logic. Source: `ZREIA_BAPI_HTTP.abap` |
| `/default_host/sap/bc/zreia_bapi` | ICF node (SICF) | Handler list: `ZREIA_BAPI_HTTP` |

No table, no lock object: two calls with the same reference are serialised with
`ENQUEUE_E_TABLE` on the pseudo table name `ZREIA_BAPI_LOCK` (key client +
company code + reference, scope 1, released at the end of the call).

To remove everything: delete the ICF node in SICF, then the class in SE24.

## SICF node settings

- Path `/default_host/sap/bc/zreia_bapi`, standalone service, description "REIA BAPI posting wrapper (portal FI documents)"
- Logon Data: Procedure **Standard**, no stored user/password, client empty (taken from `?sap-client=`), Security requirement Standard, Authentication Standard SAP User
- Handler List: 1 `ZREIA_BAPI_HTTP`
- Activated (Service/Host > Activate). **After the import into EDQ the node arrives inactive in some landscapes: check SICF in EDQ and activate it if greyed.**

## Endpoints

| Call | Does |
|---|---|
| `GET  /sap/bc/zreia_bapi/Ping?sap-client=900` | `{"OK":true,"SYSID":"EDQ","CLIENT":"900","USER":"..."}` |
| `POST /sap/bc/zreia_bapi/AccDocumentPost?sap-client=900` | Duplicate guard on BKPF (BUKRS, XBLNR, BLART, GJAHR, not reversed), then `BAPI_ACC_DOCUMENT_POST`, then `BAPI_TRANSACTION_COMMIT` WAIT=X or `BAPI_TRANSACTION_ROLLBACK` |
| `POST .../AccDocumentPost?simulate=X` | `BAPI_ACC_DOCUMENT_CHECK` only, then rollback. Nothing posted |
| `POST /sap/bc/zreia_bapi/Clearing?sap-client=900` | Checks the open items (BSIK/BSID) equal `CLEARING[].AMT_DOCCUR` and net to `NEW_ITEM.AMT_DOCCUR`, then FB05 via `POSTING_INTERFACE_START/CLEARING/END` (UMBUCHNG) |
| `GET  /sap/bc/zreia_bapi/DocByRef?COMP_CODE=1000&REF_DOC_NO=...&FISC_YEAR=2026` | `{"DOCUMENTS":[{OBJ_KEY,BELNR,BUKRS,GJAHR,BLART,BUDAT,XBLNR,STBLG,REVERSED}]}` |

Answer of the posting calls (HTTP 200 whether SAP posted or refused):
`{ "OBJ_TYPE", "OBJ_KEY", "OBJ_SYS", "RETURN": [{TYPE, ID, NUMBER, MESSAGE, PARAMETER, ROW, FIELD}] }`.

- Already posted: OBJ_KEY of that document and a `W` line "Already posted as ...".
- Refused: empty OBJ_KEY, `E`/`A` lines.
- HTTP 400 + `RETURN` `E`: body without `DOCUMENTHEADER.COMP_CODE` (nothing posted; the portal reads it as refused).
- HTTP 500 + `RETURN` `E`: an ABAP exception was caught; the portal holds the document as "unknown".
- A short dump gives ICF's own HTML 500 page; the portal holds the document as "unknown".

Clearing details:
- One `FTCLEAR` row per document, selected by `BELNR` (FTCLEAR has no year field). If the same document number is open for the account in another fiscal year, the call refuses.
- New item posting key: vendor 31 (amount < 0) / 21 (> 0); customer 01 (> 0) / 11 (< 0). `BUPLA`, `SECCO`, `PRCTR` and `ZUONR` come from the first `ACCOUNTPAYABLE` line.
- Dates and amounts go to FB05 in the calling user's own format (`WRITE`), as batch input wants.
- The new document number is taken from `T_BLNTAB`, else from message F5 312.

## Moving it

1. EDS: SE09 > release the task, then the request EDSK936182 (only with the owner's OK).
2. Ask Basis: "Please import EDSK936182 into EDQ (client 900)."
3. EDQ: SICF > check `/sap/bc/zreia_bapi` is active; `Ping` must answer EDQ / 900.
4. Production later: same request, after the EDQ tests pass and the SAP team signs off.

## Testing from this PC

`call.mjs` uses `SAP_USER` / `SAP_PASSWORD` from `backend/.env` (or
`SAP_BAPI_TEST_USER` / `SAP_BAPI_TEST_PASSWORD` if set, e.g. when the EDQ
password differs). Run it yourself; it never prints the password.

```bash
node sap-build/zreia_bapi/call.mjs http://sjvnedq.sjvn.co.in:53000/sap/bc/zreia_bapi 900 Ping
```

```bash
node sap-build/zreia_bapi/call.mjs http://sjvnedq.sjvn.co.in:53000/sap/bc/zreia_bapi 900 AccDocumentPost sap-build/zreia_bapi/tests/02-bill-no-tds.json simulate
```
