# Power Trading UI upgrade: decisions, 26 Nov 2026

The upgrade of the Power Trading screens (web-design-guidelines and design-taste rules) left 70 open questions. The standing rule is that open questions are decided by regulation, logic and industry practice, then implemented. These are the decisions and their reasons.

Two principles decide most of them:

- **A button or option that does nothing is removed, or made to work.** This follows the standing rule "remove UI that pretends to do something the platform does not". If the work is a small frontend job (an Excel export of rows already on screen, or a filter over rows already loaded), it is built. If it needs a backend, an exchange connection or data the platform does not hold, the button is removed.
- **Red and amber mean "you need to act".** Direction (buy/sell, receivable/payable, debit/credit) is shown with words or a Dr/Cr suffix, not colour.

## Buttons and options that did nothing

| Screen | Decision | Basis |
|---|---|---|
| Bank Transactions: Export to Excel | Build it: export the rows on screen with XLSX, which the app already uses for bid books | List screens are expected to export; small frontend job |
| ESCert/REC Operations Hub: "Smart Split (60% IEX / 40% PXIL)" and "Auto-Route (Best Depth)" | Remove both | The platform neither splits nor routes; it only stores the label. A bid goes to one exchange |
| ESCert/REC Operations Hub: From/To, Status, Search filters | Make them filter the bid book already loaded, on screen. Status "ALL" is labelled "All" | The data is already on the page |
| ESCert/REC Operations Hub: per-bid Edit/Delete | Remove | There is no backend edit/delete for a placed certificate bid |
| ESCert/REC Operations Hub: Export to Excel | Build (XLSX of the rows on screen) | As above |
| ESCert/REC Operations Hub: 60/40 "Client A / Internal Target" RPO tooltip | Remove | An invented split |
| DAM/RTM bids: "Trigger Renewal Declaration", "Submit Renewal NOW" | Remove | No onClick, no renewal flow |
| DAM bid history: Submission Date, Bid Type, Bid, Bid Source filters | Remove | Not wired to any state |
| DAM bid history: Excel / Export File | One "Export to Excel" button, wired to the filtered history | Two dead buttons become one working one |
| Create Bid: 24/50/96 block radios | Remove; one "Download template" link | All three gave the same CSV; the radios were never read |
| Daily Obligation Report: PDF / Excel | Build Excel, remove PDF | Excel is what the desk uses for obligation sheets; the browser's print covers PDF |
| Schedule Archive: placeholder header and row actions | Hide until built | Same principle |
| Schedule Archive: "Last 7 Days" / "Current Month" | Make them filter by upload date | The labels describe a date filter, so build what they say |
| Exchange bidding samples: Previous / 1 / Next | Remove the pager | Six files never fill a second page |
| Tax invoice ledger: "Generate SAP Journal Entry" | Secondary button, disabled, with the reason ("SAP FI posting is not connected yet") | ZERP_CB_FI posting is pending with SAP/IT |
| Inbox: "New Broadcast" and "Bulk Communications" | Keep "New Broadcast" only | Both opened the same page |
| Inbox: "Delete" | Rename to "Remove from Log" | The API hides the record; it does not erase it. Audit records are not deleted |
| Bulk Communications / Inbox recipient groups | Keep only the groups the backend actually resolves; drop the stub groups | Hard-coded demo recipients (NTPC sites, WRPC, SRPC) would send to nobody |
| Trading Dashboard: exchange "ONLINE / 120 ms ping" banner | Removed (done in the main pass) | The endpoint returns fixed numbers; a status shown to the desk has to be measured |
| Trading Dashboard: all-India capacity chart (Jun–Nov 2024, no source) | Remove from the dashboard and delete the component | Unsourced, stale, and nothing else uses it |
| OpenAccessInvoiceViewer | Kept | It is routed (`invoices/open-access…` in App.jsx); the earlier note that it was unrouted was wrong |
| ISET report table: hidden CEA upload code | Delete | No UI opens it; CEA uploads live in the CEA uploader |

## Figures and calculations

| Screen | Decision | Basis |
|---|---|---|
| ESCert bid entry (4,250) and REC bid entry (85,000) starting balances | Start empty, show "—", block Sell until the registry balance loads. The figures themselves are the desk's snapshot in Masters → System Parameters, not invented | A figure the screen made up must not gate a sell check |
| NOAR T-GNA cap utilisation | Show the real percentage (it can exceed 100 %) and red when over the cap | Capping at 100 before the check hid every breach |
| CERC market intelligence: periods API fails | Say the month list could not be loaded; no invented "2026-01" | Same principle |
| Tax invoice ledger formula "(Gross + Margin + GST) − Deductions − TDS" | Make the text match the columns that exist | A formula has to match the table under it |
| REC sale GST 18 % | Keep | GST on RECs/ESCerts is 18 % |

## Permissions

| Screen | Decision | Basis |
|---|---|---|
| Bilateral multi-hop Approve/Reject, Grid Curtailment, Record Actuals | Wrap in WriteOnly like every other desk action | Read-only roles (auditor, admin view) must not act (role segregation, Target #2) |
| CEA Excel uploader | Use actsAs() like the other trading screens | Acting personas and made roles were refused the form |

## Forms and units

| Screen | Decision | Basis |
|---|---|---|
| Bilateral / Bilateral Bidding: Region | Dropdown NR, WR, SR, ER, NER | India's five regional grids are a fixed set |
| Bilateral / Bilateral Bidding: SLDC | Dropdown of state/UT SLDCs | Fixed set, and the form rule is dropdowns for fixed sets |
| Bilateral create form: every label ends in "*" | "*" only on the fields the backend requires; the rest lose it; on submit a popup lists the missing ones | A star must mean something, and validation is shown as a popup |
| Bilateral order grid "Rate (INR/MW)" | Rs./kWh, the unit bilateral rates are quoted in and the one the rest of the screen uses | — |
| ISET Bilateral Contract Report "Rate (KWh)" | "Rate (Rs./kWh)" | — |
| Daily Schedule Entry: availability / request | Label "(MW)" | Schedules are given in MW per time block |
| PXIL order type / product code | Dropdown if the backend has a fixed list; otherwise left as text | Only a list that already exists in code is used |
| Exchange contract radio groups | fieldset/legend instead of a label inside a label | Correct HTML for a group of radios |

## Colour and labels

| Screen | Decision | Basis |
|---|---|---|
| Bid type Sell | Stays blue, not red | Red is for warnings. Sell is a direction, not a problem |
| Billing ledger running balance | Neutral, with Dr/Cr after the amount | Accounting practice. A balance is not an alarm |
| Rejected note | Stays red | A rejected note goes back to its maker for action |
| Cancelled bill/note, rejected pre-trade consent | Neutral | Nothing left to do |
| MCP ≥ ₹8,000 badge | Neutral, bold | A high price is information, not an action |
| CERC month-on-month price move | Neutral | Direction is not an action |
| NOAR wallet debit | Neutral, with sign | As above |
| REC obligation net settlement | Neutral, labelled "SJVN pays" / "SJVN receives" | Words, not colour |
| Payment cycle / OA calculator legs | Text tag Receivable/Payable, Buyer/Seller | Colour alone is not accessible (WCAG 1.4.1) |
| Market Analytics tabs | "CERC Monthly Report", "Market Mix & Licensees" | Plain names, not "Intelligence" |
| Trading Dashboard tab "Real-Time Intraday" | "Intraday" | It refreshes every 15 s from the platform's records; it is not a live exchange feed |
| Live market ticker | Static dot (no pulse), and a manual Pause stays paused | It shows the last cleared day; WCAG 2.2.2 |
| TAM "Green Power (GTAM)" badge on every row | Remove | It repeats the page title |
| PXIL order summary | Show the status text where Place Bid does not apply | A bare disabled button explains nothing |
| Exchange contract: three Raise Bill buttons | "Raise Energy Bill" primary, the other two secondary | One primary action |
| Main dashboard "generation mix not held" | Becomes a footnote under the chart | It is a caveat, not content |
| REC obligation "Withdraw this report" | Asks for confirmation first | It deletes trades |
| REC Management lot filters | In the URL; its test now renders it in a router | Same as the other list screens |

## Found while implementing (fixed)

- Bilateral create: the form sent `trading_margin` but the server reads `trading_margin_per_unit`, so a typed margin was ignored and ₹0.03 applied. The form now sends `trading_margin_per_unit`.
- Bilateral bidding: the NOAR region was cut to two letters, so NER became "NE" in the application number. Regions are now matched to NR/WR/SR/ER/NER.
- ESCert/REC registry balance: a configured balance of 0 turned back into 4,250 / 85,000. A configured 0 now stays 0, and an unset balance refuses a sell with a message pointing to Masters → System Parameters.
- Bilateral create fallback compared "Sale Side" while the form sends "Sell Side"; both are accepted now.
- Bulk communications: an unknown group (the old reg_* region ids) or an empty group fell back to every user and every approved entity. Unknown groups are now refused with 400, an empty audience is refused before anything is logged, and "NTPC" / "DISCOM" resolve to sellers / buyers.
- Schedule Archive: the API now returns `uploaded_at`, which the "Last 7 Days" / "Current Month" filters use.

## Leftovers done the same day

- **Client master contact details**: contact person, mobile, email, PIN code and full address are stored on the trading client. They are entered at onboarding and changed later with "Edit Contact Details" on the client profile (desk write roles only). One rule set (`CONTACT_RULES`) is used by the screen and the API: PIN is six digits not starting with 0 (India Post), mobile is ten digits starting with 6–9 (TRAI numbering plan), and email has to be valid. A wrong field shows a popup when the user leaves it and again on save.
- **Translations**: every new label from the upgrade is in Hindi, Gujarati and Marathi, about 660 per language. Each language was translated and then reviewed by a separate pass, and the reviewer's corrections were applied.
- **Tests**: the recharts mocks in the market widget and intraday tests were missing the new chart parts, and the 3D pipeline test needed station data. All three are fixed.
- **Small fixes**: PXIL order creation now checks its fields in a popup; the certificate hub portfolio filter matches by client id and portfolio code; a "TAM-W" seed product code became "TAM"; and the main dashboard colour comes from a token.

## Kept as they are

- Bilateral Bidding keeps its own button wording ("Upload", "Submit Application"). There is no requirement to copy the CTU portal.
- "Save Draft Bid" replaces "Create Draft Portfolio": it saves a bid, not a portfolio.
- ISET column spellings are corrected ("Delivery", "Contracted", "Availability", "MWh"). Anyone matching the old misspelt export headers in a sheet needs to know.
- Bid audit slide-over shows only fields the bid record holds. A signed audit trail needs a backend source; it is not part of this work.

## Labels that changed (for manuals and QA prompts)

"Submit" → "Upload Report" (MMR uploader); "Save" → "Book Recharge" / "Book Charge" (NOAR wallet); "Create Draft Portfolio" → "Save Draft Bid"; "Delete" → "Remove from Log" (inbox); new "Edit Contact Details" on the client profile; "Trading Command Center" → "Trading Dashboard"; "BANK TRANSACTION LIST (Ledger)" → "Bank Transactions"; "Real-Time Intraday" → "Intraday"; Market Analytics tab names as above.
