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
| RLDC schedule rows are not checked against SJVN's bilateral approvals | An RLDC file can carry other traders' approvals. Rows that match no SJVN deal are simply not used. |
| Withdrawing an upload does not restore the rows it replaced | Those rows no longer exist. Re-upload the earlier file instead. |
| The 3D dashboard panels still use their own fixed dark colours, not theme tokens | They are a self-contained dark visual. Converting them is a separate theming pass across all the 3D components. |
| Two old "name only" uploads remain on the list | They hold no rows, so there is nothing to withdraw. |
| Starting the server on a test database writes a snapshot into the real `backend/backups` folder and prunes the oldest snapshot there | This behaviour existed before this work. It happened once during the empty-database check on 27 Nov: the test snapshot was deleted afterwards, but one old snapshot of the dummy database had already been pruned. Fix: point `SJVN_BACKUP_DIR` beside `SJVN_DB_PATH`, or skip backups when `SJVN_DB_PATH` is set. This is a deployment decision, so it was not changed here. |
