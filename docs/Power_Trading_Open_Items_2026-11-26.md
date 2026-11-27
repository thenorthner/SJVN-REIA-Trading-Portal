# Power Trading: open items closed (26-27 Nov 2026)

This report covers the Power Trading items that were still open after the 26-Nov screen upgrade. There are four areas: Billing, CSV uploads, Open Access, and the frontend tests. For each item it says what changed, what was decided and why, and how it was tested. Nothing has been committed yet. All of it is in the working tree on `feat/trading-settlement-billing`.

## Final check (27 Nov)

| Check | Result |
|---|---|
| Full backend test suite | 276 files, 3562 tests, all passed |
| Full frontend test suite | 65 files, 443 tests, all passed |
| Frontend build (`npm run build:full`) | Builds (only the usual large-chunk warning) |
| Backend start on a new, empty database | Starts, migrations run, `/api/health` answers 200. The new columns are present (for example, receipt reversal on `view_bill_payments`) |

No test failed that was there before this work. The earlier "9 frontend failures" from 3-Nov are all fixed.

---

## 1. Billing

**1.1 GST on margin and fee bills is on by default.**
A margin, fee or open-access charge bill now carries 18% GST unless the user switches it off. Switching it off needs a ground from a dropdown and an LUT reference.
*Decision:* the desk's margin, registration and application fees, and the OA/SLDC/exchange charges it recovers are taxable services. A bill goes out without GST only as a zero-rated supply under LUT: to an SEZ unit or developer (IGST Act s.16(1)(b)), or as an export of service (s.16(1)(a)). "The client asked" or "it is a PSU" is not a ground. Electricity itself stays exempt (HSN 2716, Notification 2/2017-CT(Rate), entry 104).
*Side effect:* SLDC consent-fee bills now come to Rs 5,900 (Rs 5,000 + Rs 900 GST). The old tests that expected Rs 5,000 were updated.

**1.2 TDS under 194C was seeded at 10%.**
It is now 1% when the PAN belongs to an individual or HUF (4th character P or H) and 2% for everyone else. Re-running the seed corrects old rows. The fallback rates are also fixed: 194Q 0.1%, 194J 10%. A vendor's default rate applies only when the deduction is made under the vendor's default section.
*Decision:* s.194C(1) of the Income-tax Act. 10% is the 194J rate.

**1.3 A DRAFT exchange contract counted as billable.**
Preview and generate now refuse a DRAFT contract. The dropdown greys it out as "(DRAFT — nothing traded yet)".
*Decision:* only an approved contract is in force. There is one exception: an old DRAFT with a live bid under it, because supply has actually happened under it.

**1.4 SJVN appeared as its own client.**
SJVN is left out of the client list and refused at client registration. A bill always goes to the other party. A review found that bilateral bills on SJVN-procured deals were still addressed to "SJVN"; this is fixed in the pricing engine.
*Decision:* SJVN is the trader on every one of these bills. Subsidiaries such as SJVN Green Energy are separate legal persons and can still be clients.

**1.5 The bill PDF lacked supplier GSTIN, PAN and HSN/SAC.**
The trading bill PDF now prints SJVN's name, address, GSTIN, PAN and CIN, and an HSN or SAC code on each line. Electricity is HSN 27160000. The desk's service is SAC 996111. GST is split equally into CGST + SGST for a Himachal client, and charged as IGST otherwise. The document is titled Tax Invoice, Bill of Supply, or Invoice-cum-Bill of Supply according to what is on it and whether the buyer is registered (Rules 46 and 46A).
*Decision:* the PAN is read from the GSTIN so the two cannot disagree. No new numbers were invented. SAC 996912 was rejected because it is electricity distribution, an exempt service.

**1.6 Payment reversal on View Bills.**
Finance can reverse a receipt (for example a bounced cheque or a wrong UTR). It needs a reason from a list and a note. The reversal is a new, linked negative entry; the original receipt is never deleted. A receipt can be reversed only once. Outstanding is recalculated, and the bill can be paid again.
*Decision:* only Finance reverses, because the reversal says the money is not in SJVN's bank. The record is append-only for audit. The TDS is undone with the receipt unless Finance chooses to keep it because it already shows in Form 26AS.

**1.7 Junk bills from the 3-Nov test run.**
Nothing was left to delete. The local database has no test-run bills. The Rs 0 exchange rows and the 3-Nov receipts come from the ISET ledger import and are real register data, so they were kept.

## 2. CSV uploads

**2.1 Exchange charges: a screen to read them, and bills that use them.**
There is a new "Exchange Charges Register" screen under CSV File Uploader. On the exchange open-access bill, uploaded exchange fees, transmission charges and SLDC charges replace the rate-master estimate.
*Decision:* the exchange's own invoice is the fact. In collective transactions the exchange pays these charges and recovers them from members, so passing on its figure stops the same leg being billed twice. A review found that a client with several contracts on one portfolio was billed the full charge on each contract. Charges are now shared by the volume each contract cleared, or equally when nothing cleared.

**2.2 RLDC schedule uploads feed bilateral billing.**
An uploaded implemented schedule now sets the actual energy on the bilateral bill, block by block. A Provisional or Revised schedule moves the energy but keeps the bill provisional.
*Decision:* RLDC's post-facto implemented schedule is what closes the account (CERC DSM practice).

**2.3 Portfolio IDs are checked against the master.**
A charges file must say which exchange it is for. Every portfolio ID in it must be on the Update Portfolio ID master for that exchange. Otherwise the whole file is refused, with a list of the bad lines.
*Decision:* a charge on an unknown portfolio cannot be billed to anyone, so refusing it is safer than loading it.

**2.4 An upload can be withdrawn.**
The desk can withdraw an upload by giving a reason of at least 10 characters. Its rows are removed and the upload record stays, marked withdrawn, for audit. A withdrawal is refused when a bill in force used the upload. It is also refused for MMR uploads, which are corrected by uploading the right workbook.

**2.5 The file-size message was wrong.**
The message said 10 MB on every route, even where the limit was 15 MB. On 27 Nov every upload route in the platform was switched to the new helper, so each refusal names its own limit (for example, "this upload takes files up to 5 MB" for a logo).

**2.6 An MMR upload is filed as a document.**
Each month's CERC report is one document with versions, so the document manager shows its history. A review found that older versions pointed at a file that had been overwritten; each version now keeps its own copy.

**2.7 CEA October had four zero "Region" rows.**
The rows were deleted. The loader now skips region and total rows.
*Decision:* the table is state-wise, and region totals stored beside the states would double-count.

**2.8 RLDC schedule rows are matched to SJVN's bilateral approvals (27 Nov).**
Each row of an RLDC schedule file is matched by its approval number to an SJVN bilateral deal (the deal's NOAR approval, or its LoA number when it has none, as the bilateral bill reads it). Unmatched rows do not refuse the file. The upload result, the upload list and the RLDC uploader screen show how many rows matched and list the approval numbers that did not, so a typo in our own number is visible. Each row keeps the deal it matched (`bilateral_transaction_id`). Billing reads only rows matched to the deal being billed. Rows are matched again when a bill reads them and when the list is opened, so a deal entered or corrected after the upload picks its rows up.
*Decision:* the RLDC file is RLDC's record and carries every trader's approvals, so it is loaded whole. Cancelled deals do not match. If two live deals for the day carry the same approval number, neither is matched and the screen says so, because billing both would bill the energy twice.

**2.9 Withdrawing an upload brings back the rows it replaced (27 Nov).**
When an upload replaces rows (exchange charges, RLDC schedule, refunds), the replaced rows are kept in `csv_upload_superseded_rows`. Withdrawing the later upload puts them back, including refund rows loaded by the ISET import. An upload whose rows a later upload replaced cannot be withdrawn until that later upload is: uploads are withdrawn newest first, and the refusal names the later upload. The existing rule stays: a withdrawal is refused while a bill in force used the upload. Rows replaced before 27 Nov were not kept; the withdrawal says how many, and the earlier file has to be uploaded again.
*Decision:* CEA and MMR are not covered. A CEA month is a manual re-upload that is not an upload record and cannot be withdrawn. An MMR upload is versioned in the document manager and is not withdrawn (2.4, 2.6).

## 3. Open Access

**3.1 Rate master has maker-checker.**
A new rate or a revision is a proposal. It prices nothing until a different desk user approves it. The maker can see why a proposal was rejected. A review found that rows with no recorded proposer let anyone approve, including the maker. The check now falls back to the proposer's name.

**3.2 DSM rates are verified and versioned.**
The person who enters a rate cannot mark it verified. A second desk user verifies it, or sends it back with a reason. A verified rate is never edited: a change is a new version from a date, and the old version keeps pricing until the new one is verified. A review found the screen was not connected to this, so it was wired up.

**3.3 Grid region codes.**
Grid regions are stored as NR / WR / SR / ER / NER. Region names such as "EAST" and corridor codes such as "NE" are converted to these codes, including rows written by the ledger importer.

**3.4 NOC "valid from".**
A client's clearance has a first day as well as an expiry. Both dates are given or neither. Bids for delivery before the first day are refused. The onboarding form gained the field, with popup checks.

**3.5 The NOAR wallet seed** was moved to its own file. It checks that the ledger never goes below zero. No live NOAR call is made.

## 4. Frontend tests and dashboards

**4.1** The 9 old frontend test failures are fixed. Their test mocks and router setup had fallen behind the new screens; the screens themselves were fine.

**4.2 Invented data on the REIA and Hydro/Thermal dashboards.**
The REIA flow panel showed a typed-in list of real company names with invented tariffs, an "LC covered" tag, a fixed margin and a "Live" badge. It now draws only the active PPAs and PSAs on record, and says so when there are none. The Hydro/Thermal note is built from the station records.
*Decision:* no mock data may be shown as real.

**4.3 Text size on those two panels (27 Nov).**
All labels of 12.5 to 14.5 px were raised to 15 px, to follow the readable type-scale rule. A test now fails if a smaller label comes back.

---

## Still open, and why

| Item | Why it is left |
|---|---|
| Two old "name only" uploads remain on the list | They hold no rows, so there is nothing to withdraw. |

---

## Leftovers closed 27-Nov

| Item | What changed | Decision |
|---|---|---|
| RLDC rows matched to SJVN's bilateral approvals | Each implemented-schedule row carries the deal it matches (`bilateral_transaction_id`); each upload records `rows_matched` and `unmatched_approvals`. A bill reads only rows matched to the deal being billed. See 2.8. | Match on the NOAR number (or LoA when there is none), ignoring case and outer spaces; cancelled deals never match; two live deals on one number match neither, so energy is never billed twice. Matched again on read, so a deal entered later picks up its rows. |
| Replaced rows kept, and put back on withdrawal | Replaced charges, RLDC and refund rows move to `csv_upload_superseded_rows` instead of being deleted. Withdrawing an upload puts them back; uploads are withdrawn newest first. See 2.9. | A side table keeps live tables holding only rows in force, so no report needs a new filter. Rows replaced before 27 Nov were already deleted and are reported as not restorable. |
| 3D panels on theme tokens | All 15 hydro, thermal, LPS and flow 3D panels now read `--viz3d-*` tokens, defined once each for light (`:root`) and dark (`[data-theme="dark"]`) in `styles.css`. Dark looks as before; light turns each panel light with text at 4.5:1 or better. All their text is 15 px or more. Three guard tests fail on a colour literal, an undefined or doubly defined token, or small text. | Three lanes wrote three additive token blocks; checked 27 Nov: 133 tokens in each theme, none defined twice, every token used is defined. |
| LPS ladder panel figures | The panel said the base rate was SBI MCLR + 350 bps with a cap of base + 300 bps, and used 12% to 15%. It now says MCLR + 5%, rising 0.5% a month and never more than 3% above base, and works out the surcharge month by month from 15% (the `lps_annual_pct` default) up to 18%. | MoP LPS Rules 2022. Each day is charged at the rate of its own month of delay, the same way the bills charge it. |
| Receipt Reverse link | Shown by the API's own `FINANCE_CONFIRM` group through `actsAs`, so a made role acting as Finance or an additional charge held for Finance sees it; the role-group parity test now covers `FINANCE_CONFIRM`. Payment Details uses `TRADING_WRITE` + `FINANCE_CONFIRM` on both ends. | Reversing a receipt is Finance's call alone, the same as confirming it. |

**Test boots and backups (fixed 27 Nov, 21d8bc9):** a server started with `SJVN_DB_PATH` and no `SJVN_BACKUP_DIR` now keeps its snapshots in a `backups` folder beside that database, so it can no longer prune the real `backend/backups` (one old dummy-DB snapshot had been lost before the fix).

**Final gate (27 Nov):** full backend suite 279 files / 3608 tests passed; full frontend suite 70 files / 550 tests passed; `npm run build:full` built; the backend booted twice on a fresh empty database in a temp folder (database and backups both there), `/api/health` answered ok, and the new table and columns were present. The temp folder was deleted.

Not checked by eye in a running browser: the light-mode look of the 3D panels rests on computed contrast tests.

