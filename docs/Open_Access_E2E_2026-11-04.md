# Power Trading › Open Access — end-to-end test, 4 November 2026

**Screens covered:**
- NOAR Registry & Clearances (`/trading/noar-registry`)
- NOAR Registry Pull (API) (`/trading/noar-api`)
- NOAR Wallet (`/trading/noar`)
- OA Charge Calculator (`/trading/oa-calculator`)
- OA Reconciliation (`/trading/oa-reconciliation`)
- OA Rate Master (`/trading/rate-master`)
- Deviation (DSM) Slabs (`/trading/dsm-slabs`)
- NOC Updation (`/erp/noc-updation`), because the registry has nothing to show until a clearance is recorded there

**Branch:** `feat/trading-settlement-billing`. The fixes went in with commit `3324453`. The role checks, the clean-up and one more fix (a renewal filed ahead, bug 31) were finished on 17 November and are not committed.

**Run on:** the local `platform.db`, which holds dummy data. The backend ran on port 4070 with NOAR switched off (`NOAR_API_ENABLED=false`), so no call went to the live NOAR registry. The frontend ran on port 5187.

---

## How it was tested

- **API probe:** each screen's request was sent the way the screen sends it, then with bad values and the wrong role. The probe started at **10 of 42 checks passing**. After the fixes it passes **66 of 66** (the 42 again, plus 24 new ones).
- **Browser, as the trading desk:** every screen was opened and driven: an empty form, a bad value, a good entry, a repeat of the same entry, and a reversal or cancel where the screen has one.
- **Browser, as Finance and as Management (17 November):** all eight screens were opened under each role. Neither role is shown a button that writes. The calculator's Calculate, the rate look-up and the DSM "Price it" remain, and they store nothing. The write requests were then sent straight to the API under each role: wallet entry, wallet reversal, new rate, rate revision, DSM slab create and edit, save an estimate, record a NOC, cancel a NOC and pull from NOAR. All ten were refused with 403 for both roles.
- **Tests:**
  - 26 new tests in `backend/tests/openAccess.test.js`, and 16 in `backend/tests/nocUpdation.test.js`.
  - The backend suite passes: 265 files and 3,406 tests (run on 17 November, before bug 31's two tests were added).
- **Clean-up (17 November):** every row the probe and the browser runs wrote was removed, and the tables hold what they held before: 7 wallet entries, 26 rates with no closed window, 6 DSM bands with no rate and none verified, no saved estimate, no NOC, 12 NOAR approval entries and 3 application charges. Teesta Urja's clearance on the client master is back to `SSLD-SC/2026/012`, valid to 31 March 2027.

---

## Bugs found and fixed

### NOAR Wallet

| # | What was wrong | What it does now |
|---|---|---|
| 1 | The balance shown on each line was stored when the line was entered, so a back-dated entry left every later balance wrong. | The running balance is worked out in date order each time the ledger is read. |
| 2 | A charge could take the wallet below zero. A back-dated charge could overdraw a day that had already passed. | A charge is refused if it leaves any day from its date onwards overdrawn. The message names the day and the amount. |
| 3 | A future date, an amount of zero, an amount with three decimals and a payee outside the list were all accepted. | Each is refused, and the popup lists every problem at once. |
| 4 | A recharge needed no bank reference, and the same UTR could be booked twice. | A recharge needs its UTR. A repeat of the same reference is refused and names the earlier entry, unless that entry was reversed. |
| 5 | An entry could be reversed twice, with no reason. | A reversal needs a reason and happens once. It is dated today, or the entry's own date if that is later. The ledger marks the pair "Reversal" and "Reversed by". |
| 6 | Finance and Management saw the entry form and the Reverse button. | Only the trading desk sees them. |

### OA Rate Master

| # | What was wrong | What it does now |
|---|---|---|
| 7 | A second "Delhi STU" with no region could be added beside the first, so two rates applied on the same day. | One series per charge and region. A new region of an existing charge (ISTS for the Eastern corridor) is allowed. |
| 8 | A revision did not need to say which order or circular it came from. | The "Order / circular" field is required. |
| 9 | Revising ISTS did not ask which corridor, and changed whichever row it found first. | A charge held per region asks for the corridor. |
| 10 | A revision dated the same day as the current rate left two rates for that day. A back-dated revision closed the wrong window. | A same-day revision replaces the rate. A back-dated one slots in between the window before it and the one after. |
| 11 | The register did not say which rate is in force. Regions showed as `HIMACHAL_PRADESH`. | Each row is marked In force, From (date) or Ended, and regions read as names. |

### Deviation (DSM) Slabs

| # | What was wrong | What it does now |
|---|---|---|
| 12 | A band could be marked verified with no rate, or with only the placeholder note the seed data carries. | Verifying needs a rate and the notification it comes from. The placeholder does not count. |
| 13 | Changing a verified rate left it verified. | Changing the rate takes the verification off until it is verified again. |
| 14 | Two bands could cover the same frequency on the same side from the same date. A frequency of 10 Hz was accepted. | Overlapping bands are refused. Frequency must be between 45 and 55 Hz. |
| 15 | The Notification field opened filled with the placeholder, so it looked complete. Saving it blank wiped the stored note. | The field opens blank, and a blank field leaves the stored note alone. |
| 16 | A band with a rate entered but not verified showed the same "Cannot price" badge as an empty band. | It shows "Rate not verified". |

### OA Charge Calculator and OA Reconciliation

| # | What was wrong | What it does now |
|---|---|---|
| 17 | States and the ISTS corridor were free text, so a state with no rate priced at ₹0 without saying so. | Both are dropdowns of the states and corridors the rate master holds. |
| 18 | Days of 0 or 2.5, a negative quantum and an impossible date were accepted. | Whole days from 1 to 366, a quantum above zero and a real date. |
| 19 | An estimate could be saved against no deal, or with rates missing. | Save needs a deal and a complete estimate. The button stays off until a deal is picked. |
| 20 | The reconciliation priced every application's RLDC fee at today's rate. | It uses the rate in force on each application's date. |
| 21 | A range that ends before it starts returned an empty table. Months showed as `2026-05`. Bar colours were fixed hex values. | The range is refused in a popup, months read "May 2026", and the colours follow the theme. |

### NOAR Registry Pull (API)

| # | What was wrong | What it does now |
|---|---|---|
| 22 | With no NOAR credentials on the server, the pull stored sample applications as if they came from NOAR. | Nothing is stored. The screen says NOAR is not connected and shows no pull button. |
| 23 | A pull could span any number of days. | At most 92 days, with real dates in the right order. |
| 24 | The second pass for rejected applications ran by default, and could record an approved application as rejected. | It runs only when asked for, and skips anything that has an approval number or was already seen. |
| 25 | Finance and Management could start a pull. | Only the trading desk can. |

### NOC Updation and the NOAR Registry

| # | What was wrong | What it does now |
|---|---|---|
| 26 | The NOC form closed without saving and without saying why when a value was wrong. | Every problem is listed in a popup: client, NOAR Id, authority, reference, dates, and each order line's dates, hours and MW. |
| 27 | The client was free text, so a clearance could be filed against a name the bid checks never look up. Sikkim SLDC and several others could not be picked. | The client is picked from the client master, and its NOAR Id fills in. The authority list has the five RLDCs and every state SLDC. |
| 28 | The same NOC could be entered twice. A NOC could not be cancelled with a reason. | A repeat is refused, however it is typed. Cancelling needs a reason, and the NOC stays on the register as cancelled. |
| 29 | A recorded NOC never reached the client master, which is what the bid checks read. | The client master follows the register: of the clearances that have started, the one that runs latest. |
| 30 | The registry counted a clearance in its last 30 days as not active, and listed a client as exposed even after it had renewed. | "Active today" includes those due for renewal. A renewed client shows "Renewed" and leaves the attention list. A clearance that starts later shows "Not yet in force". |
| 31 | A renewal recorded before its first day replaced the client's running clearance on the master at once. The client then showed as cleared on a day it might not be, and cancelling the renewal wiped the clearance that was still running. Found on 17 November from the Teesta test NOC. | A renewal filed ahead leaves the master alone. It takes over on its first day, the next time the clearance is read. Cancelling it changes nothing on the master. |

---

## Decided here

These had no rule written down. Each was decided on what the regulation or ordinary desk practice says.

- **Wallet:** no future dates; a recharge carries its UTR; no reference twice; the wallet is never overdrawn on any day; a reversal needs a reason. The NOAR wallet is a prepaid account, and NOAR does not process an application against a short balance.
- **Rates:** one series per charge and region; every revision names its order; a same-day revision supersedes. ISTS charges for short-term access are notified per corridor.
- **DSM:** a band prices a block only once its notified rate is entered and verified against the CERC notification; a changed rate must be verified again.
- **Calculator:** only states and corridors with a rate on record can be priced, so a missing rate is visible instead of a silent ₹0.
- **NOAR pull:** nothing is stored unless it came from NOAR.
- **Clearance:** a clearance counts from its first day, not from the day it is entered.

---

## Open items

- **The dummy wallet ledger is overdrawn.** The seeded entries take it to about −₹35.85 lakh after the ₹46.1 lakh charge on 31 July, and one seeded reversal is dated before the entry it reverses. The screen now shows this honestly. It is seed data, not a fault in the screen.
- **The live NOAR pull was not run**, on purpose. The server's key is the production key.
- **No maker-checker on a rate or a DSM verification.** One desk user enters and verifies.
- **Editing a verified DSM rate changes history.** A revision should be a new dated band, the way the rate master does it.
- **Region names differ between tables:** the RLDC and SLDC rows say EAST and NORTH where ISTS says NR and WR.
- **ISTS has no rate before 1 April 2026** in the dummy data, so an older application cannot be priced.
- **NOC Updation shows the record's status** (Active or Cancelled), while the registry shows where it stands today (Not yet in force, Renewal due, Expired). A NOC that starts next year reads "ACTIVE" on one screen and "Not yet in force" on the other.
- **A clearance typed on the client master has no start date**, only an expiry. Only clearances recorded on NOC Updation carry one.
