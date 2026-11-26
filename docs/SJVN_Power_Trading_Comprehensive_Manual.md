# SJVN Power Trading & Market Operations Platform — Comprehensive System Manual

> **Document Version:** 2.1 (Production Edition, updated 26-Nov-2026 for the Power Trading UI upgrade)  
> **Target Audience:** Power Traders, Risk Officers, Finance Executives, System Auditors, and IT Teams  
> **Platform Scope:** Day-Ahead Market (DAM), Real-Time Market (RTM), Green DAM (GDAM), Term-Ahead Market (TAM), Bilateral Open Access (STOA), NOAR Registry & Wallet, Energy Scheduling, Daily Obligation Reports (DOR), Trading Invoicing, REC Hub, CERC Form-IV Regulatory Reporting, and the SAP / ERP formats.

> **What changed in 2.1.** Screen names and button labels now follow the screens as built: "Trading Dashboard" (was "Trading Command Center"), the "Intraday" tab (was "Real-Time Intraday"), "Save Draft Bid" (was "Create Draft Portfolio"), "Book Recharge" / "Book Charge" on the NOAR wallet, "Bank Transactions", "Upload Report" on the MMR uploader, "Remove from Log" in the Broadcast Log, and the Market Analytics tabs "CERC Monthly Report" and "Market Mix & Licensees". Statements about features the platform does not have (a live exchange-health ping, Smart Split / Auto-Route bid routing, an automatic SAP posting) have been removed. The decisions behind the changes are in `docs/power-trading-ui-decisions-2026-11-26.md`.

---

## Table of Contents
1. [Platform Architecture & Executive Overview](#1-platform-architecture--executive-overview)
2. [User Roles & Security Permissions](#2-user-roles--security-permissions)
3. [Module 1: Trading Dashboard (Dashboard & Market Monitor)](#3-module-1-trading-dashboard)
4. [Module 2: Power Exchange Engine (DAM / RTM / GDAM Bidding)](#4-module-2-power-exchange-engine-dam--rtm--gdam-bidding)
5. [Module 3: Term-Ahead Market (TAM) Console](#5-module-3-term-ahead-market-tam-console)
6. [Module 4: NOAR Management & Wallet Ledger](#6-module-4-noar-management--wallet-ledger)
7. [Module 5: Bilateral Open Access & Format-D Lifecycle](#7-module-5-bilateral-open-access--format-d-lifecycle)
8. [Module 6: Daily Obligation Report (DOR) & Financial Settlement](#8-module-6-daily-obligation-report-dor--financial-settlement)
9. [Module 7: Energy Scheduling & DSM Deviation Module](#9-module-7-energy-scheduling--dsm-deviation-module)
10. [Module 8: Trading Invoicing, Billing Settlement & Debit/Credit Notes](#10-module-8-trading-invoicing-billing-settlement--debitcredit-notes)
11. [Module 9: Renewable Energy Certificate (REC) Operations Hub](#11-module-9-renewable-energy-certificate-rec-operations-hub)
12. [Module 10: CERC Form-IV Regulatory Compliance Reporting](#12-module-10-cerc-form-iv-regulatory-compliance-reporting)
13. [Module 11: Trading Clients & Risk Exposure Portfolio](#13-module-11-trading-clients--risk-exposure-portfolio)
14. [Module 12: SAP ERP Integration & Audit Trail](#14-module-12-sap-erp-integration--audit-trail)
15. [Appendix A: Market Data, Uploads & Communications](#appendix-a-market-data-uploads--communications)

---

## 1. Platform Architecture & Executive Overview

SJVN Power Trading Platform is an enterprise-grade power market execution and settlements suite built to handle 15-minute time-block bidding across Indian power exchanges (**IEX, PXIL, HPX**) and bilateral OTC contracts.

```mermaid
flowchart TD
    subgraph Market Ingestion & Pre-Trade
        A[Client Portfolio / Plant Capacity] --> B[Pre-Trade Risk & NOAR Cap Check]
        B --> C[96-Block Bid Creation Console]
    end

    subgraph Exchange Execution & Gate Closure
        C --> D{Maker-Checker Approval}
        D -->|Approved| E[Submit to Exchange - one exchange per bid]
        E --> F[Exchange Clearing Result - recorded or synced]
    end

    subgraph Post-Trade & Operations
        F --> G[Daily Obligation Report - DOR]
        F --> H[Energy Schedule from filed bids]
        G --> I[Trading Invoice Ledger & Margin Realization]
        I --> J[ERP / SAP formats - FI posting not connected yet]
        I --> K[CERC Form-IV Regulatory Filing]
    end
```

### Key Regulatory & Market Standards Implemented
- **CERC Market Rules:** The exchange price ceiling is a setting in Masters → System Parameters (`market_price_cap`, ₹10/kWh for DAM, GDAM and RTM) and is shown on the bid form's forecast panel. Bid prices must be non-negative.
- **Time Block Resolution:** 96 blocks per day (15-minute intervals); schedules can be viewed block-wise (96) or hourly (24).
- **Grid Loss Accounting:** EX-BUS (plant busbar) vs Regional Periphery, with the client's injection loss to periphery taken from its standing clearance.
- **NOAR Compliance:** Format-D CSV generation for Bilateral Open Access.

---

## 2. User Roles & Security Permissions

| Role Identifier | Display Role | Responsibilities & Access Scope |
| :--- | :--- | :--- |
| `TRADING_USER` | **Trader (Maker)** | Bid draft creation, bid file upload, manual block entry, bilateral deals, NOAR wallet entries; may approve a bid raised by another trader (checker). |
| `TRADING_ADMIN` | **Trading Admin** | Everything the trader does, including approving bids raised by someone else. |
| `MANAGEMENT` | **Management** | Reads every trading screen; may approve bids (checker). |
| `FINANCE_USER` | **Finance / Settlement** | Reads the trading desk's screens, billing and ledgers. |
| `COMPLIANCE_AUDITOR`| **Compliance Auditor** | Read-only audit access and the hash-chained audit trail. |

- **Maker-checker:** a bid must be approved before it can be submitted, and the person who raised a bid cannot approve it.
- **Read-only roles cannot act.** Every desk action (including bilateral multi-hop Approve/Reject, Grid Curtailment and Record Actuals) is shown only to roles that may write.

---

## 3. Module 1: Trading Dashboard

**Path:** `Power Trading -> Dashboard -> Trading Dashboard` (also under `Overview` for SJVN management)  
**Components:** `TradingDashboard.jsx`, `HomeDashboard.jsx` (the trading client's own dashboard)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  TRADING DASHBOARD                                            [Download Report (PDF)]  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [ RECs Traded ] [ Profit from REC ] [ NOAR Wallet Balance ] [ CERC Form-IV ]          │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [Intraday]                    [Daily Settlement]          [Periodic & Trends]         │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### UI Elements & Functions

#### A. Global Header & Action Buttons
- **`Download Report (PDF)` Button:** Generates the trading dashboard PDF (`/reports/trading-dashboard/pdf`) from the platform's records. The button reads "Preparing…" while the file is built.
- **No exchange-health banner.** The earlier "ONLINE / 120 ms ping" banner has been removed: the platform does not ping the exchanges, and a status shown to the desk has to be measured.
- **Top KPI Strip:**
  - `RECs Traded`: Certificates sold, with the total held as a hint.
  - `Profit from REC`: Net trading revenue earned; shown in red only when negative.
  - `NOAR Wallet Balance`: Current balance, with total charges as a hint; amber when the balance is nil.
  - `CERC Form-IV`: Status of the latest return, with submitted and pending counts; amber until submitted.

#### B. Tab 1: Intraday
- The tab reloads every 15 seconds from the platform's own records. It is not a live exchange feed.
- **Open Bids (Unmatched) Card:** Open bid count and aggregate quantum in MW.
- **Latest Exchange Rates Card:** The average clearing price (₹/kWh) per exchange on the latest day for which observed prices are held.
- **Client Exposure Limit Utilization Table:**
  - Progress bar showing `Utilization %` of each client's exposure limit.
  - Colour trigger: Blue ($\le 90\%$), Red ($> 90\%$ risk threshold).

#### C. Tab 2: Daily Settlement
- **Summary Cards:** Bids Today, Cleared Bids (with the clear ratio), Quantum Bid (MW), Quantum Cleared (MW).
- **Today's P&L (₹) Card:** Realized Margin vs Unrealized Margin (Open Positions).
- **Bid Rejection Analysis Table:** Counts of today's rejected bids by reason / status.

#### D. Tab 3: Periodic & Trends
- **Top Clients by Trading Margin (YTD):** Clients ranked by cumulative trading margin.
- **Product Mix (Cleared MW):** Cleared volume per product (DAM, GDAM, RTM, TAM).

The selected tab is kept in the address (`?tab=`), so a reload or a shared link opens the same view. The all-India capacity chart that used to sit on this dashboard (unsourced, Jun–Nov 2024) has been removed.

---

## 4. Module 2: Power Exchange Engine (DAM / RTM / GDAM Bidding)

**Path:** `Power Trading -> Exchange -> DAM Management / GDAM Management / RTM Management`  
**Components:** `Bids.jsx`, `DayAheadMarketEngine.jsx`, `GDAMObligationConsole.jsx`

This module is the core transaction desk for day-ahead and real-time market bidding. Each screen is titled after its product (for example **DAM / HP-DAM Management**) and opens the **Create DAM Bid** dialog from the **`New DAM Bid`** button (RTM and GDAM likewise).

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  CREATE DAM BID                    DATE : 03-08-2026 | TIME : 12:59:36 (this computer's clock) │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [Asset Verification Card] NOAR ID | NOC | T-GNA Cap: 500 MW | Ramp: MW/min            │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  LEFT COLUMN (Selectors)                │  RIGHT COLUMN (Radio Groups)                 │
│  - Exchange: [ IEX ▼ ]                  │  - Bid Type: ( ) Buy  ( ) Sell  ( ) Both     │
│  - Segment: DAM                         │  - Bid: ( ) Single  ( ) Block                │
│  - Delivery Date: [ 04/08/2026 ]        │  - Bid On: ( ) EX-BUS  ( ) Regional Periphery│
│  - Portfolio: [ NJHPS 1500MW ▼ ]        │    (Losses borne by buyer)                   │
│    View Profile                         │                                              │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  UPLOAD A BID FILE                                                 Download template   │
│  [ Drag & Drop .xlsx Bid File Here / Browse Files ] -> [ Validate File Rows ]          │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  ▸ Manual Block Entry: [Time Block] [Quantum (MW)] [Price (₹/unit)] [+ Add Block]      │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [Cancel]                                                           [Save Draft Bid]   │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Complete Field, Button & Calculation Reference

#### 1. Clock & Gate Closure
- **Clock:** The dialog shows the date and time from the user's own computer, labelled "(this computer's clock)". Nothing synchronises it with an exchange server.
- **Gate Closure Banner:** On DAM and GDAM, a banner reads "DAM bids for *date* close at *time* IST | Gate closes in: *countdown*". The gate time is a setting in Masters. RTM shows its session banner; TAM notes that each contract carries its own gate closure time.
  - *Enforcement:* The server refuses to submit a bid whose gate closure time has passed ("Gate closure time passed. Cannot submit.").

#### 2. Asset Verification & Standing Clearance
When a portfolio is selected (e.g. *NJHPS 1500MW*):
- The system shows the client's `NOAR ID`, standing clearance `NOC` number, approved `T-GNA Cap (MW)`, `Ramp (MW/min)`, validity date, injection loss to periphery and operating charge, where these are on record.
- A **Standing Clearance** strip above the bid list reads ACTIVE, RENEWAL DUE (bidding continues), EXPIRED (new bids refused) or NOT ON RECORD.
- **Approved NOAR Cap:** Under the blocks, the bid's MW is set against the approved T-GNA cap as "*n*% Utilized". The real percentage is shown, so it can pass 100 %; above the cap it turns red and reads "— over the cap".
- If a Generating Station attempts a "Buy" bid, the **Compliance Check: Clause 23** dialog asks for forced-outage confirmation before the bid is saved.

#### 3. Core Selectors (Left Panel)
- **Exchange Dropdown (`form.exchange`):** Options `IEX`, `PXIL`. A bid goes to one exchange; the platform does not split or route bids between exchanges.
  - The price ceiling is shown in the forecast panel under the form ("Exchange ceiling ₹…/kWh"), read from Masters.
- **Segment Tag:** Read-only tag showing the product (`DAM`, `GDAM`, `RTM`).
- **Delivery Date (`form.delivery_date`):** Date picker.
- **Portfolio Select (`form.client_id`):** Selects the generating station or trading client.
  - Link **`View Profile`**: Opens the client's profile.
  - For a Buy bid, a line shows **Funds available** (pre-payment + credit limit − amounts held by other buy bids).

#### 4. Execution Parameters (Right Panel)
- **Bid Type Radio (`form.type`):**
  - `Buy` (green): Power purchase by Discom / Open Access consumer.
  - `Sell` (blue): Power injection by generator. Auto-selected for generation plants. Sell is a direction, not a warning, so it is not shown in red.
  - `Both`: Dual bidding for storage / pumped hydro assets.
- **Bid Radio (`form.structure`):**
  - `Single`: Independent price-quantum curve for each 15-minute block.
  - `Block`: All-or-none block execution across designated time intervals.
- **Bid On Radio (`form.bid_on`):**
  - `EX-BUS`: Plant busbar terminal (losses borne by buyer).
  - `Regional Periphery`: Grid entry point (CTU/STU transmission loss adjusted).

#### 5. Quantum & Price Ingestion

##### A. Bid File Upload Flow
1. **`Download template` Link:** Downloads the one blank bid template. (The old 24 / 50 / 96 block radios have been removed; all three gave the same file.)
2. **Dropzone:** Accepts `.xlsx`, `.xlsm`, `.xls` and `.csv` files, by drag-and-drop or **Browse Files**.
3. **`Validate File Rows` Button:** Sends the rows to the server, which checks each row and returns a **Parsed Bid Blocks Preview** or an error list ("Errors (*n*) — fix these rows in the file, then validate again"). The checks are:
   - Missing client, exchange, product, dates or time block.
   - Quantum that is not a positive number, or a price that is negative.
   - Suspended clients, gate closure already passed, and duplicate time blocks.
   - The client's exposure limit, and for Buy rows the funds available.
4. The separate **`Bulk Upload (DAM)`** button on the bid list does the same for many bids at once.

##### B. Manual Block Entry
- Fields: `Time Block`, `Quantum (MW)`, `Price (₹/unit)`.
- Button **`+ Add Block`**: Adds a row; the **X** beside a row removes it.

#### 6. Submission & Lifecycle Action Buttons
- **`Save Draft Bid` Button:** Saves the bid in `DRAFT` status (`bids` & `bid_blocks` tables). The bid goes to the exchange only when submitted.
- **`Approve Bid` / `Reject Bid` Buttons (Checker):** In the bid details dialog. Changes status to `APPROVED` or `REJECTED`. The bid's own maker cannot approve it.
- **`Submit to Exchange` Button:** Changes status to `SUBMITTED` and stores the `exchange_receipt_ref`. While the exchange API is not live the bid is recorded in stub mode, and the screen says "Not sent to the exchange — stub mode."
- **`Record Exchange Result` Button:** Enter the cleared MW and cleared price per block.
- **`Sync IEX Result` Button:** Fetches the clearing result from IEX where the integration is available. Blocks become `CLEARED`, `PARTIALLY_CLEARED` or `UNCLEARED`.
- **Bid History (DAM):** Filter by Portfolio Name and Delivery Date, then **`Search`**; **`Export to Excel`** downloads the filtered history.

---

## 5. Module 3: Term-Ahead Market (TAM) Console

**Path:** `Power Trading -> Exchange -> TAM Management` (and `GTAM Management`)  
**Components:** `TAMManagement.jsx`, `TAMObligationDetailsModal.jsx`

Shows forward contracts traded on the exchanges for delivery over Intra-Day, Day-Ahead Contingency (DAC), Daily, Weekly and Monthly horizons. The screen is titled **TAM Obligation List** (or **GTAM Obligation List**).

### Features & Workflow
- **Filters:** Exchange (All / IEX / PXIL / HPX), Client, From delivery, To delivery, then **`Search Bids`**. Volumes can be shown in **MU** or **MWh**.
- **Obligation rows:** Client, trade date, delivery, bid / contract, exchange, status, cleared volume and value. A contract row expands to show its daily bids.
- **`Blocks` Button:** Opens the cleared-blocks dialog for the contract or daily bid.
- **`Place bid` Link:** Opens Exchange Bidding. **`Export CSV`** downloads the rows shown.
- The "Green Power (GTAM)" badge that repeated on every row has been removed; the page title already says GTAM.

---

## 6. Module 4: NOAR Management & Wallet Ledger

**Path:** `Power Trading -> Open Access -> NOAR Registry & Clearances / NOAR Wallet (Open Access)`  
**Components:** `NOARRegistry.jsx` (screen title **Standing Clearance Registry**), `NOARWallet.jsx` (screen title **NOAR Wallet & Open Access Charges**)

Manages the SLDC / RLDC standing clearances and the NOAR wallet used for open-access application and transmission charges.

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  NOAR WALLET & OPEN ACCESS CHARGES              [+ Pay OA Charge]  [+ Recharge Wallet] │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [ Wallet Balance ] [ Total Recharged ] [ Total Charges Paid ] [ ISTS Charges ]        │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  WALLET LEDGER                                                                         │
│  Txn No.      | Date       | Type     | Category | Payee      | Amount      | Balance  │
│  NOAR/00142   | 01-08-2026 | Charge   | ISTS     | CTUIL      | −₹1,50,000  | ₹8,24,500│
│  NOAR/00141   | 28-07-2026 | Recharge | —        | Grid India | +₹5,00,000  | ₹9,74,500│
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Key Technical Mechanisms
- **Booking an entry:** **`Recharge Wallet`** opens "Recharge NOAR Wallet" and is saved with **`Book Recharge`**; **`Pay OA Charge`** opens "Pay Open Access Charge" and is saved with **`Book Charge`**. Payees are Grid India, CTUIL, NLDC and RLDC.
- **Signed amounts, not colour:** A charge is shown with a minus sign in plain text; a recharge with a plus sign. A charge is money paid as planned, not a fault.
- **Reverse:** A wrong entry is not edited or deleted; **`Reverse`** posts an opposing entry with a reason.
- **Strict Chronological Balance Engine:** When back-dated charges arrive from Grid-India, the system recalculates the whole ledger's running balance (`balance_after`) in date order.
- **Low Balance Alert:** An amber notice appears when the wallet drops below `₹5,00,000` (the working threshold for absorbing the standard monthly ISTS booking).
- **Categories Supported:** `ISTS`, `RLDC`, `APPLICATION`, `OTHER`.

---

## 7. Module 5: Bilateral Open Access & Format-D Lifecycle

**Path:** `Power Trading -> Bilateral -> Create Bilateral Contract / Bilateral Contracts Summary / Bilateral Bidding`  
**Components:** `Bilateral.jsx` (screen title **Bilateral Transactions & OA**), `BilateralContractsSummary.jsx`, `BilateralBidding.jsx`, `ScheduleGridModal.jsx`

Manages OTC bilateral power purchase agreements, Short-Term Open Access (STOA), and the end-to-end NOAR approval workflow.

### 5-Stage NOAR Lifecycle
```
[1. Not initiated] ──> [2. Format-D prepared] ──> [3. Contract created on NOAR] ──> [4. Submitted to NOAR] ──> [5. Approved by NLDC]
```
A transaction can also end as **Rejected by NLDC**; **`Record Rejection`** captures the category and reason.

### Features & Buttons
- **`New Bilateral Deal` Button:** Opens **Create Bilateral Transaction** (Contract, Client, Procurer, Order, Route, Renewable, Billing Cycle, Fee and Charges, Remarks), saved with **`Create Transaction`**.
  - **Region** is a dropdown of the five regional grids (NR, WR, SR, ER, NER); **Concerned SLDC** is a dropdown of the state / UT SLDCs grouped by region. The same dropdowns are used on Bilateral Bidding.
  - Only the fields the server requires carry a `*`. On submit, a popup ("The transaction cannot be created yet") lists every missing field.
  - Order rates are entered in **Rate (Rs./kWh)**. The trading margin typed on the form is the one applied.
- **`Download Format-D` Button:** Exports the 96-block schedule CSV in the Grid-India bilateral scheduling format. **`Download LoI (PDF)`** downloads the letter of intent.
- **`+ Generate 96-Block Schedule` Button:** Opens the **96-Block Schedule** dialog for entering scheduled MW block by block.
- **Raise bills:** **`Raise Energy Bill`**, **`Raise Open Access Bill`** and **`Raise SLDC Consent Bill`** from the transaction dialog; the energy bill needs open-access approval first.
- **OA Approval SLA Chip:** Shows turnaround against the target days (`On track`, `At risk`, `Overdue`, and once closed `Met`, `Missed` or `Rejected`).
- **`Sync NOAR Schedules` Button:** Shown only when the WBES / NOAR schedule connection is enabled.

---

## 8. Module 6: Daily Obligation Report (DOR) & Financial Settlement

**Path:** `Power Trading -> Scheduling & Settlement -> Daily Obligation Report (DOR)`  
**Components:** `DailyObligationReport.jsx` (screen title **Daily Obligation Report (DOR) & Settlement**)

The DOR is the cleared position for a trading date, read from the bid book: a block appears because a bid cleared on it.

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  DAILY OBLIGATION REPORT (DOR) & SETTLEMENT                              [Export Excel] │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  Trading Date: [03-08-2026]  Portfolio Tag: [NJHPS ▼]                                  │
│  Matrix Layout: [Split Grid (1–48 | 49–96)]  [Single Column (1–96)]                    │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  Time Block       | Qty (MW) | Rate (₹/MWh) | Amount (₹)                                │
│  00:00-00:15      | 150.00   | 3,850.00     | 1,44,375.00                               │
│  08:45-09:00      | 250.00   | **₹ 9,200.00** (bold: at or above ₹8,000/MWh)           │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  TOTAL SUMMARY (n BLOCKS WITH AN OBLIGATION)                                           │
│  Energy Cleared: 4,250.00 MWh | Avg Rate: ₹/MWh | Revenue: ₹                           │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Action Buttons & Visual Badging
- **Matrix Layout Toggle (`Split Grid` vs `Single Column`):** Switches between the dual-column view (blocks 1–48 and 49–96 side by side) and one continuous table. The choice is kept in the address.
- **High Price (`renderMcp`):** Blocks clearing at or above **₹8,000/MWh (₹8.00/unit)** are shown in bold, in the normal text colour. A high price is information, not an alarm.
- **Cleared & Generating rows:** Cleared injection is shown in bold green on a light green row; zero-cleared blocks are greyed with the price still recorded.
- **`Export Excel` Button:** Downloads the block-wise obligation sheet. For a PDF, use the browser's print.
- **Charges are on the exchange invoice.** NLDC, CTU, STU, SLDC, exchange fees and tax are raised on the exchange invoice for the period, not on this report. The DOR has no SAP posting or invoice button.
- **Standing clearance** is not shown on the DOR; check it on the bidding screen.

### Bank Transactions
**Path:** `Power Trading -> ERP -> Bank Transactions` · **Component:** `BankTransactionsList.jsx`

Receipts paid into trading clients' virtual accounts, and whether each is matched and credited.
- **Filters:** Portfolio Name, From Date, To Date, Virtual Account Number, UTR NO, then **`Search Transactions`**.
- **`Export to Excel`:** Downloads the rows on screen.
- **`Record Receipts`:** Paste bank statement lines (UTR, virtual account no., amount, date, portfolio). A receipt whose virtual account belongs to a client is credited to that client's pre-payment straight away; the same UTR is never credited twice. Unmatched receipts stay listed until **`Credit Client`** is used.

---

## 9. Module 7: Energy Scheduling & DSM Deviation Module

**Path:** `Power Trading -> Scheduling & Settlement -> Energy Schedule & DSM Matrix / Schedule Archive / Deviation Register`  
**Components:** `EnergySchedule.jsx`, `EnergyScheduleArchive.jsx`, `DeviationRegister.jsx`, `backend/src/routes/deviationSettlements.js`

### Key Functions
- **Energy Schedule (`DAM Energy Schedule` etc.):** Block-wise bid MW, cleared MW, energy (MWh), MCP and value for a delivery date and client, built from the filed bids — the screen says "not WBES / JMR". Aggregation **`15-min (96)`** or **`Hourly (24)`**; **`Export CSV`** downloads it. The WBES connection is not live yet.
- **Deviation Settlement Mechanism (DSM):**
  $$\text{DSM Variance (MWh)} = \text{Actual Metered Generation} - \text{Scheduled Generation}$$
  $$\text{Net DSM Amount} = \text{DSM MWh} \times \text{DSM Grid Frequency Linked Rate}$$
  The rates come from `Open Access -> Deviation (DSM) Slabs`. The **Schedule Deviation Register** shows day-wise availability against what was requested and actually scheduled.
- **Schedule Archive (screen title Daily Trading Dossier (Obligations & Schedules)):** Lists uploaded schedule files by portfolio, with file, RLDC, delivery date, upload date, rows, ingestion status and uploader. The **Uploaded** filter (**`Last 7 Days`**, **`Current Month`**, **`All`**) filters by upload date. The eye button opens the upload's details.
- **Daily Schedule Entry:** Availability and request are entered in **MW** per time block.

---

## 10. Module 8: Trading Invoicing, Billing Settlement & Debit/Credit Notes

**Path:** `Power Trading -> Bill -> Trading Billing & Settlement / Generator Billing & Settlement`  
**Components:** `BillingSettlement.jsx` (screen title **Trading Billing & Settlement**), `GeneratorBilling.jsx`, `backend/src/routes/tradingInvoices.js`, `backend/src/routes/tradingNotes.js`

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  TRADING BILLING & SETTLEMENT                     [Apply Netting]  [+ Generate Bill]   │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [Invoices & Tax Statements] [Debit & Credit Notes (Reconciliation)]                   │
│  [Bank & Pool Ledger] [Statements of Account]                                          │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  Invoice No | Invoice Date | Delivery Period | Billed Energy (kWh) | Tariff (₹/kWh) |  │
│  Taxable Value | GST Amount | Total Payable/Receivable | Status | Action                │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  BANK & POOL LEDGER                                                                    │
│  Date/Time | Type | Ref ID | Description | Debit (Dr) | Credit (Cr) | Balance          │
│  ...       | INVOICE | ... | ...         | ₹4,20,000  | —           | ₹4,20,000.00 Dr  │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Workflow Rules
- **Invoice Generation:** **`+ Generate Bill`** computes Energy Amount + Contracted Trading Margin + Open Access Charges + GST. A draft is issued to the client with **`Issue`**. Filters include This Month, Last Month and the financial year; **`Export CSV`** downloads the invoices shown.
- **Ledger balances in Dr / Cr:** The running balance is shown in the normal text colour with **Dr** after it when the client owes SJVN and **Cr** when SJVN holds the client's money. Direction is read from the suffix, not from colour.
- **Debit / Credit Notes Engine** (**`+ Raise Debit / Credit Note`**, saved with **`Raise Note`**):
  - `DEBIT` Note: Increases net payable (signed delta $+1$).
  - `CREDIT` Note: Reduces net payable (signed delta $-1$).
  - A note is issued by another approver (**`Approve`** / **`Reject`**); its maker sees "awaiting another approver".
  - An issued note can be **`Settle`**d or **`Cancel`**led; **Cancel Trading Note** asks for a reason and reverses the signed delta. A rejected note stays red because it goes back to its maker; a cancelled note is neutral.
- **Tax invoice ledger:** The formula line reads "Grand Total = Gross Revenue + Trading Margin + GST (IGST + CGST + SGST) · Net Payout = Grand Total − Deductions", matching the columns. **`Generate SAP Journal Entry`** is shown disabled with the reason "SAP FI posting is not connected yet".

---

## 11. Module 9: Renewable Energy Certificate (REC) Operations Hub

**Path:** `Power Trading -> REC Order Details -> REC Order / REC Bid Entry / REC Ledger & Registry / REC Purchase & Sale Ledger`; ESCerts under `Exchange -> ECERTS Bid Entry`  
**Components:** `RECManagement.jsx` (screen title **REC Management**), `RECObligationLedger.jsx`, `RecBidEntry.jsx`, `EscertBidEntry.jsx`, `CertificateOperationsHub.jsx`

Manages environmental attributes trading conducted on the last Wednesday of each calendar month.

### Features & Analytics
- **REC Lots (`+ New REC Lot`, `Create Lot`):** Tracks Solar RECs, Non-Solar RECs and Hydro Energy Certificates by vintage and technology. A lot is sold with **`Sell on Exchange`** or redeemed with **`Redeem against RPO`**; a wrong entry is offset with **`Reverse`**. The lot filters are kept in the address.
- **Price Band Boundaries:** Floor Price vs Forbearance Price validation.
- **Registry balance before a sell:** On REC Bid Entry and ESCert Bid Entry the registry balance starts as "—" and Sell is blocked until it loads. The balance is the desk's figure in Masters → System Parameters; a configured 0 stays 0, and an unset balance refuses a sell with a message pointing there.
- **REC Purchase & Sale Ledger:** Built from the exchange's obligation report. The net settlement is labelled **"SJVN receives"** or **"SJVN pays"** in words, not colour. **`Withdraw this report`** asks for confirmation first ("Withdraw this report?"), because withdrawing deletes the trades the report is still the source of.
- **Certificate Operations Hub (bid book):** The Exchange, From Date, To Date, Status (**All**, …) and Search filters work on the bids already loaded; **`Export to Excel`** downloads the rows shown. The old **Smart Split (60% IEX / 40% PXIL)** and **Auto-Route (Best Depth)** options, the per-bid Edit / Delete buttons and the 60/40 RPO tooltip have been removed: a certificate bid goes to one exchange, and a placed bid has no edit or delete. **Sync with REC Registry (not connected)** is shown disabled.
- **GST on REC / ESCert sales:** 18 %.
- **Redemption & Compliance Registry:** Logs certificates surrendered for RPO (Renewable Purchase Obligation) fulfilment.

---

## 12. Module 10: CERC Form-IV Regulatory Compliance Reporting

**Path:** `Power Trading -> CERC Reports -> CERC Form-IV (built)`  
**Components:** `CERCFormIV.jsx` (screen title **CERC Form-IV Compliance**), `backend/src/routes/formIv.js`

Generates the mandatory monthly and annual regulatory returns under CERC (Procedure, Terms and Conditions for grant of trading licence) Regulations.

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  CERC FORM-IV COMPLIANCE                                               [+ New Filing]  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [ Status: SUBMITTED ] [ Volume: 42.50 MU ] [ Sale Revenue ] [ Trading Margin ]        │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  [Regenerate from bills and trades] [+ Add transaction] [Export CSV]                   │
│  [CERC Excel (annexures)] [Download PDF]                                               │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  Reported Transactions: seller, buyer, quantum (MU), purchase rate, sale rate, margin, │
│  compliance (COMPLIANT / BREACH / EXEMPT)                                              │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Buttons & Automation
- **`+ New Filing`** opens **New Form-IV Filing** (monthly or annual period); the option "Pre-fill transactions from bilateral trade data" fills the lines, and **`Create Filing`** saves it.
- **`Regenerate from bills and trades` Button:** Rebuilds the lines of an open filing.
- **Trading Margin Compliance Checker** (CERC Fixation of Trading Margin Regulations):
  - Margin capped at **4 paise/kWh** where the sale price is at or below ₹3/kWh, and **7 paise/kWh** above it. A line within the cap shows `COMPLIANT`; above it, `BREACH`.
  - Exchange-cleared and long-term trades fall outside the cap and are marked `EXEMPT` with the reason recorded on the line.
- **`CERC Excel (annexures)` Button:** One sheet per form (IV-A, IV-B, …) in the layout filed with the Commission. **`Download PDF`** produces the return as a PDF; **`Export CSV`** gives the lines.
- **`Mark Submitted to CERC`:** Records CERC's acknowledgement reference and locks the return. A return filed before the platform held it is recorded with **"Already filed outside the platform?"** → **`Record as filed`**.

---

## 13. Module 11: Trading Clients & Risk Exposure Portfolio

**Path:** `Power Trading -> Registration Request -> Clients & Counterparties`  
**Components:** `TradingClients.jsx` (screen title **Trading Clients & Counterparties**), `TradingClientProfile.jsx`

Maintains the master KYC, banking and credit profiles of all trading counterparties.

### Field Master & Risk Caps
- **`Onboard Client`** opens **Onboard Trading Client / Counterparty**: Client / Counterparty Name, Type (`GENERATOR`, `DISCOM`, `TRADER`, `C&I`, `OTHER`), Risk Rating (`LOW`, `MEDIUM`, `HIGH`), Exposure Limit (₹), Credit Limit (₹), Virtual Account No., NOC Valid Till, PPA / Contract Reference, Contact Person, Mobile No., Email, PIN Code and Full Address. Statutory identifiers (PAN, GSTIN) are held on the client's KYC record and shown on the profile.
- **Exposure Limit (₹):** The maximum open exchange position; checked when bids are uploaded and tracked on the Trading Dashboard.
- **Credit Limit (₹):** Added to the client's pre-payment to give the funds available for Buy bids.
- **Status:** `ACTIVE` or `SUSPENDED`. A suspended client's bids are refused ("Client is suspended. Bidding not allowed.").

---

## 14. Module 12: SAP ERP Integration & Audit Trail

**Path:** `Finance & SAP Integration -> Power Trading` and `Platform -> Audit Trail`  
**Components:** `backend/src/routes/invoices.js`, `schema.sql`, `auditLogs.js`, the ERP format screens (`ERPVendorMasterTable.jsx`, `ERPVendorPayableLedger.jsx`, `CustomerReceivablesTable.jsx`, `ErpDocumentFormat.jsx`)

### SAP Document Flow
SAP FI posting (`ZERP_CB_FI`) is **not connected yet**; the design is pending with SAP / IT. Until it is, the platform:
- Produces the ERP formats Finance loads into SAP: **Vendor Format**, **ERP Vendor Payable**, **ERP Customer Receivable**, **Weekly Billing Format** and **ERP TDS Format**.
- Keeps a SAP status on bank receipts (`Pending Sync`, `Synced to SAP`, `Sync Failed`, with the voucher number once known), shown in the **SAP Integration** column of Bank Transactions.
- Shows buttons that would post to SAP (such as **`Generate SAP Journal Entry`**) disabled, with the reason beside them.

```mermaid
sequenceDiagram
    autonumber
    participant Portal as SJVN Trading Portal
    participant Finance as Finance Desk
    participant SAP as SAP S/4HANA (FI)

    Portal->>Finance: ERP format file (vendor, payable, receivable, weekly billing, TDS)
    Finance->>SAP: Loaded by Finance (automatic FI posting not connected yet)
    SAP-->>Finance: SAP voucher no.
    Finance->>Portal: Voucher recorded against the receipt
```

### Audit & Security Architecture
- Every bid edit, rate modification, approval and exchange submission is recorded with:
  - `user_id`, `user_name`, `user_role`, `action`, `module`, `entity_type`, `entity_id`, `before_value`, `after_value`, `reason`, `ip_address`, `trace_id`, `created_at`, and `details (JSON)`.
- Records are hash-chained (`prev_hash` → `curr_hash`), so any change to an earlier record breaks the chain and is detected when the chain is verified.
- The Broadcast Log's **`Remove from Log`** hides a broadcast from the list; it does not erase the record.

---

## Appendix A: Market Data, Uploads & Communications

### Market Rates & Analytics
**Path:** `Power Trading -> Reports -> Market Rates & Analytics` · **Component:** `MarketAnalytics.jsx`

DAM, GDAM and RTM clearing prices and volumes, as the exchanges cleared them. Tabs: **Intraday Prices**, **CERC Monthly Report**, **GTAM Performance Analytics**, **TAM Performance Analytics**, **Collective Market Analytics**, **Market Mix & Licensees**. If the CERC month list cannot be loaded, the screen says so instead of showing an invented month. Month-on-month price moves are shown in neutral colour.

The market ticker shows the last cleared day with a static dot. The pause button ("Pause ticker scrolling") holds the scroll until the play button ("Resume ticker scrolling") is pressed; moving the mouse away does not restart it.

### MMR Excel File Uploader
**Path:** `Power Trading -> CSV File Uploader -> MMR Excel File Uploader`

Loads CERC's monthly Market Monitoring report (.xlsx, as published) into the MMR dashboards with **`Upload Report`**. The month's earlier copy is kept. Problems are listed in a popup before anything is loaded.

### Bulk Communications & Broadcast Log
**Path:** `Power Trading -> Communications -> Bulk Communications / Broadcast Log`

- **Client Bulk Communication Hub:** Sends a broadcast to recipient groups the server actually resolves (by portfolio: SJVN internal users, approved sellers / generators, approved buyers / state DISCOMs; by role: trading desk, plant operators, billing & commercial). Templates: Format-D Dispatch Notice, Gate Closure Reminder, Monthly Settlement Summary.
- **Broadcast Log:** Broadcasts already sent. **`New Broadcast`** opens Bulk Communications; **`Refresh`** reloads; **`Remove from Log`** (or "Remove *n* from Log" for a selection) hides the selected broadcasts. Personal messages are in Mail.

---

## Summary of All Operational Buttons

| Button Name | Screen / Location | Function & Effect |
| :--- | :--- | :--- |
| **`Download Report (PDF)`** | Trading Dashboard | Downloads the trading dashboard PDF. |
| **`Save Draft Bid`** | Create DAM / GDAM / RTM Bid dialog | Saves the bid in `DRAFT` status after validation. |
| **`Validate File Rows`** | Bid file upload zone | Checks the uploaded bid file row by row and previews the blocks. |
| **`Download template`** | Bid file upload zone | Downloads the blank bid template. |
| **`+ Add Block`** | Manual Block Entry | Adds an individual time block. |
| **`Approve Bid`** | Bid details (Checker) | Authorizes a draft bid for submission. |
| **`Submit to Exchange`** | Bid details | Marks the bid submitted before gate closure (stub mode while the exchange API is not live). |
| **`Record Exchange Result`** / **`Sync IEX Result`** | Bid details | Records or fetches cleared MW and price per block. |
| **`Export to Excel`** | DAM bid history, Bank Transactions, Certificate Operations Hub | Downloads the rows on screen. |
| **`Recharge Wallet`** → **`Book Recharge`** | NOAR Wallet | Adds funds to the wallet. |
| **`Pay OA Charge`** → **`Book Charge`** | NOAR Wallet | Books an open-access charge; the balance is recalculated. |
| **`Download Format-D`** | Bilateral Transactions & OA | Exports the Grid-India bilateral schedule CSV. |
| **`+ Generate 96-Block Schedule`** | Bilateral Transactions & OA | Opens the 96-block schedule dialog. |
| **`Raise Energy Bill`** | Bilateral / Exchange contract | Raises the energy bill (Open Access and SLDC Consent / Trading Margin bills beside it). |
| **`Export Excel`** | Daily Obligation Report | Exports the block-wise obligation statement. |
| **`+ Generate Bill`** | Trading Billing & Settlement | Generates a trading invoice. |
| **`+ Raise Debit / Credit Note`** | Trading Billing & Settlement | Creates a post-billing adjustment for another approver to issue. |
| **`+ New Filing`** / **`Regenerate from bills and trades`** | CERC Form-IV Compliance | Creates and fills the return. |
| **`Mark Submitted to CERC`** | CERC Form-IV Compliance | Records CERC's reference and locks the return. |
| **`Withdraw this report`** | REC Purchase & Sale Ledger | Withdraws an obligation report after confirmation. |
| **`Upload Report`** | MMR Excel File Uploader | Loads the CERC MMC report. |
| **`Remove from Log`** | Broadcast Log | Hides the selected broadcasts (the record is kept). |

---
*End of Comprehensive System Manual.*
