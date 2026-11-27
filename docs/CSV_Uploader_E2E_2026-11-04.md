# Power Trading › CSV File Uploader — end-to-end test, 4 November 2026

**Screens covered:**
- Charges Uploader
- RLDC Schedule Uploader
- Refund Report Uploader
- Latest Refund Report Uploader
- MMR Excel File Uploader
- CEA Excel File Uploader (ours)
- Import Ledger (ours)

The first four share one form (`CsvUploaderForm.jsx`) and one route (`/api/csv-uploads`). MMR goes through the same route and on to the CERC parser. CEA uses `/api/iset-reports/upload-cea`, and the ledger uses `/api/imports/ledger`.

**Branch:** `feat/trading-settlement-billing` (not committed). **Run on:** the local `platform.db`, which holds dummy data. The backend ran on port 4060 and the frontend on port 5186.

---

## How it was tested

- **API probe:** each screen's request was sent the way the screen sends it, then with bad values: no file, a junk file, an impossible date, a future period, a stale revision, a wrong month and the wrong role. The probe started at **4 of 14 checks passing**. After the fixes it passes **59 of 59**.
- **Browser:** each of the seven screens was opened as the trading desk. In them:
  - an empty form and a file with bad lines were each refused in a popup that names every problem;
  - a charges file, a refund file in the report's own headings with DD/MM dates, and an RLDC schedule were uploaded and then found in their reports;
  - a junk MMR workbook was refused, leaving no folder behind;
  - a CEA capacity workbook was uploaded from the screen and stored 3 state rows;
  - the screens were opened again as Finance and as Management.
- **Tests:**
  - The backend suite passes: 262 files and 3,296 tests.
  - 17 new uploader tests were added (`backend/tests/csvUploads.test.js`).
  - The frontend has 336 passing tests. The 9 failures are the same `recharts` mock, 3D-pipeline and Intraday failures that were there before this work.
- **Clean-up:** every row the probe and the browser run wrote was put back, and the CERC report on disk is the original file. The tables hold what they held before: 2 uploads, 29 CEA capacity rows, 20 supply rows, 96 refunds, 11 schedule blocks, 3,266 CERC figures and no charge lines.

---

## Bugs found and fixed

### The four CSV uploaders (Charges, RLDC Schedule, Refund, Latest Refund)

| # | What was wrong | What it does now |
|---|---|---|
| 1 | Nothing was uploaded. The screen sent only the file's **name**, the server stored it as "submitted", and no row of the file was ever read. The success message said the file had been uploaded. | The file goes up and is read. Its rows land in the place the screen names: the exchange charges register, the Implemented Schedule reports, or the NRLDC Refund / Latest Refund report. The message says how many rows were loaded and how many earlier rows they replaced. |
| 2 | The downloadable sample had columns that no part of the platform reads. | The sample is built from the columns the import reads. The screen lists them, marks the required ones, and names where the rows go. Columns are matched by name in any order, and the report's own headings (e.g. "Refund From RLDC (Rs.)") are accepted. |
| 3 | A file with one bad row could not be refused, because no row was read. | A file loads whole or not at all. A refused file lists every bad row as "Line N: …": a missing required value, a date that does not exist, a negative MW or refund, a block outside 1–96, or a key repeated within the file. |
| 4 | The form took 2026-02-30, an end date before the start date, and a start date in the future. | Each is refused in a popup, and the end date is checked as soon as the field is left. |
| 5 | Revision "abc" was accepted. Charges type, RLDC and upload type were free text. | Revision must be a number, and the other three are dropdowns of their fixed sets. The server checks the same sets. |
| 6 | Re-uploading a file would have added its rows a second time. | A row for something already loaded replaces it. The keys are (date, portfolio, charge head) for charges, (day, approval) for schedules, and (application, period, RLDC) for refunds. An RLDC revision older than the one loaded for that day is refused. |
| 7 | A charges row could fall outside the period chosen on the form, or carry a different charge head from the one chosen. A refund row could fall outside the period, or end before it started. | All of these are refused with the line number. |
| 8 | An uploaded RLDC schedule did not appear in the Implemented Schedule reports. | Uploaded blocks are shown in the block-wise and summary reports. For the same approval and day they take the place of hand-punched rows, since RLDC's implemented schedule is what settlement runs on. |
| 9 | NRLDC refund dates were stored as "15-Oct-2026", so the report sorted them as text. | They are stored as ISO dates (the 96 existing rows were converted), and the report shows the newest first. |
| 10 | The upload list rejected `kind=charges` even though the upload itself accepted it. | The kind is read in any case. |
| 11 | `FILE.CSV` was refused as "not a CSV". | The extension check ignores case. |
| 12 | The recent-uploads table cut IDs to "UPL…", showed UTC times and used fixed hex colours that broke dark mode. A long file name wrapped one letter per line. | Full IDs, IST times, the uploader's name, rows loaded and replaced, and Loaded / Name only badges. The table uses theme tokens, and file names wrap at word breaks. |

### MMR Excel File Uploader

| # | What was wrong | What it does now |
|---|---|---|
| 13 | Only the file name was sent ("row parse deferred"), so nothing reached the MMR dashboards. | The workbook goes up and is read by the same parser the CERC fetch uses, inside one transaction. The figures replace that month's, and the copy on disk is kept as `.previous.xlsx`. |
| 14 | Any workbook was taken for any month. | The month in the report's "Table-1 … NOVEMBER 2025" title must match the month chosen. A workbook with no market data is refused. The refusal is logged as FAILED, and no empty month folder is left behind. |
| 15 | The current month, or a later one, could be chosen. | A month that is not over is refused, since CERC has not reported it yet. |

### CEA Excel File Uploader

| # | What was wrong | What it does now |
|---|---|---|
| 16 | The screen's own request was refused with 400. It sent the month, year and file, but not the report category the server needs, and the screen had no way to say which CEA report the file was. | A **Report category** dropdown (Installed Capacity / Power Supply Position) picks the parser. Month and year are dropdowns. |
| 17 | Month 13 was stored as period "2026-13". A future period was accepted. | Month must be 1–12, and the period cannot be in the future. |
| 18 | A junk file was reported as "processed" with 0 rows. | A file with no usable rows is refused with a message, and nothing changes. |
| 19 | Uploading the same month twice doubled its rows. Region heading rows such as "Northern Region" were stored as states with capacity 0. | An upload replaces the month's rows in one transaction, and only rows that carry figures are kept. |
| 20 | When the scheduled CEA fetch failed to parse, it was still logged as a success. | It is logged as a failure. |
| 21 | Uploads were not audited. The screen said "Successfully processed" whatever was stored, and gave no route to the data. | Each upload is audited as CEA_UPLOAD, and the success message links to the matching CEA report. |

### Import Ledger

| # | What was wrong | What it does now |
|---|---|---|
| 22 | A file that was not the ledger was still imported. A text file or PDF renamed .xlsx was read as a one-sheet workbook, created nothing, and was reported as a success. | A file that is not an .xlsx workbook is refused ("The ledger must be the .xlsx workbook"). So is a workbook with none of the ledger's sheets ("This is not the Power Trading Ledger workbook"). |

### Who sees which button (all seven)

| # | What was wrong | What it does now |
|---|---|---|
| 23 | Finance and Management saw the upload and import buttons and got 403 on each. The shared `WriteOnly` gate treats them as writers on this desk, but uploads are the desk's alone. | Only the trading desk (TRADING_USER, TRADING_ADMIN) sees the controls. Everyone else sees a note that files are uploaded by the trading desk, and the list of what has been loaded. |
| 24 | The CEA upload had no size limit, so any file was read whole into memory. | The CSV, MMR and CEA uploads take files up to 15 MB. On the CSV and MMR screens a larger file is refused with "The file is over 15 MB". |

---

## Decided here

- **A file loads whole or not at all.** A half-loaded month of charges or refunds is worse than none. The person uploading gets every bad line in one go, fixes the file and uploads it again.
- **A later upload replaces, never adds.** The same charge, schedule block or refund uploaded twice is the same fact. For RLDC schedules the latest revision is the one in force, so an older revision is refused.
- **Uploaded RLDC schedules outrank hand-punched ones** for the same approval and day.
- **The MMR month comes from the report itself.** The month on the form must agree with the title CERC printed.
- **Only the trading desk uploads.** Finance and Management can see what was loaded, when and by whom.

## Open — not changed in this run

1. **Portfolio IDs on charges are not checked.** No exchange portfolios are on record yet, so any ID is accepted. Once portfolios are mastered, an unknown ID should be refused.
2. **The charges register has no screen.** Charges load into `exchange_charge_lines`, but no report shows them yet, and billing does not read them.
3. **Uploaded RLDC schedules do not feed billing.** The reports show them, but the bilateral settlement still reads `actual_mw` from its own schedule.
4. **There is no undo.** A wrong upload is corrected by uploading the right file, which replaces its rows. A "withdraw upload" action would also need to remove the rows it loaded.
5. **CEA cannot tell the two report types apart.** A Power Supply workbook uploaded as Installed Capacity is read by the capacity parser. It is refused only if that parser finds no figures in it.
6. **Old data left as it was:**
   - The October 2026 CEA capacity rows loaded before this run still include region headings at capacity 0.
   - The two old "Name only" uploads stay on the list.
7. **Smaller items:**
   - A CEA file over 15 MB gets the app-wide upload error, which still says the limit is 10 MB.
   - An MMR upload creates no `documents` row, unlike the fetch.
   - The Implemented Schedule summary picks out hand-punched rows by name.
   - No frontend unit tests were added for the four rewritten screens.

---

## Open items closed — 27 November 2026

| Open item | What it does now |
|---|---|
| 1. Portfolio IDs not checked | A Charges upload names its exchange (IEX / PXIL / HPX dropdown). Every portfolio in the file must be that exchange's portfolio of a client on Update Portfolio ID (`client_exchange_portfolios`, case ignored). Otherwise the whole file is refused, each such line named. The loaded line keeps the master's spelling and the client. |
| 2. Charges register has no screen, billing ignores it | **Exchange Charges Register** (`/uploader/charges-register`, CSV File Uploader menu): month and exchange filters, totals by portfolio and head, day-by-day lines, and the bills priced off each upload. The Exchange Open Access bill uses the uploaded charges for the contract's client portfolios over the bill period. An uploaded Exchange Fee replaces the rate-master fee. Uploaded Transmission Charges replace the computed ISTS/STU legs, and uploaded SLDC Charges replace the SLDC legs. Clearing, Wheeling and Other charges are added as their own lines. |
| 3. RLDC schedules do not feed billing | The bilateral settlement takes each block's energy from the latest uploaded revision of the RLDC schedule for the transaction's approval (`noar_contract_no`, else `loa_no`), using the buyer's MW. It falls back to the metered actual, then to the schedule. A Provisional or Revised schedule moves the energy but does not make the bill final. |
| 4. No undo | **Withdraw** on the recent-uploads list (desk only, reason of at least 10 characters): the upload's rows are removed, and the upload stays as CANCELLED with who, when and why (audited as CSV_UPLOAD_WITHDRAWN). Withdrawal is refused (409, listing the invoices) while any bill in force was priced off the upload, because its breakup names the upload ids. It is also refused for MMR uploads, which are corrected by uploading the right workbook. Rows that an upload replaced are not restored. |
| 7. Old CEA region rows / 10 MB message / MMR document | The October 2026 region rows at 0 MW were removed, and a migration removes them on other databases. The loader skips region, total and All-India rows whatever figure they carry. The size refusal names the limit of the route that refused the file (15 MB for CSV, MMR and CEA uploads). An MMR upload is filed in the document manager as CERC MMC Report YYYY-MM, adding a new version for a month already filed. |

Tests: `backend/tests/csvUploadOpenItems.test.js`, `backend/tests/csvUploads.test.js`, `frontend/src/pages/trading/csvUploaderOpenItems.test.jsx`.
