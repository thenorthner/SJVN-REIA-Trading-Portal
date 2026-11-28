/**
 * Master-data helpers: system parameters, default seed, typed getters.
 */
import db from './db/index.js';
import { newId } from './util.js';

const DEFAULT_PARAMS = [
  { category: 'GENERAL', param_key: 'counterparty_max_team_members', param_value: '15', data_type: 'NUMBER', unit: 'users', description: 'Most active users a seller or buyer company may have on the portal, the company admin included.' },
  { category: 'BILLING', param_key: 'security_expiry_warn_days', param_value: '60', data_type: 'NUMBER', unit: 'days', description: 'A guarantee or letter of credit this close to expiry is flagged amber and the counterparty is reminded to extend it.' },
  { category: 'BILLING', param_key: 'security_expiry_critical_days', param_value: '30', data_type: 'NUMBER', unit: 'days', description: 'A guarantee or letter of credit this close to expiry is flagged red.' },
  { category: 'BILLING', param_key: 'ppa_lc_cover_pct', param_value: '100', data_type: 'NUMBER', unit: '%', description: 'Letter of credit SJVN is to keep open in a seller\'s favour, as a percentage of the average monthly bill on the PPA. For REIA to confirm against the PPA.' },
  { category: 'BILLING', param_key: 'dispute_sla_ack_days', param_value: '2', data_type: 'NUMBER', unit: 'days', description: 'Days SJVN has to acknowledge a dispute. Applies to disputes raised after it is changed.' },
  { category: 'BILLING', param_key: 'dispute_response_days', param_value: '15', data_type: 'NUMBER', unit: 'days', description: 'Days the party has to accept or contest SJVN\'s resolution of its dispute. Unanswered by then, the resolution is deemed accepted and the dispute closes (D2).' },
  { category: 'BILLING', param_key: 'dispute_sla_resolve_days', param_value: '15', data_type: 'NUMBER', unit: 'days', description: 'Days SJVN has to resolve a dispute before it is escalated as breached. Applies to disputes raised after it is changed.' },
  { category: 'BILLING', param_key: 'recon_auditor_certificate_required_for', param_value: '', data_type: 'TEXT', unit: '', description: 'Period types for which a counterparty must attach an auditor\'s certificate to sign a reconciliation statement, comma-separated: MONTHLY, QUARTERLY, ANNUAL. Empty (the default) makes it optional for all.' },
  { category: 'BILLING', param_key: 'seller_invoice_tds_section', param_value: '194Q', data_type: 'TEXT', unit: '', description: 'Income-tax section under which TDS is deducted on a seller\'s power-purchase invoice. Shown on the seller\'s TDS estimate. For Finance to confirm.' },
  { category: 'BILLING', param_key: 'seller_invoice_tds_rate_pct', param_value: '0.1', data_type: 'PERCENT', unit: '%', description: 'TDS rate on a seller\'s invoice where the seller has a PAN on record. Used for the estimate the seller sees; the actual deduction is Finance\'s.' },
  { category: 'BILLING', param_key: 'seller_invoice_tds_no_pan_rate_pct', param_value: '5', data_type: 'PERCENT', unit: '%', description: 'TDS rate on a seller\'s invoice where no valid PAN is on record.' },
  { category: 'BILLING', param_key: 'seller_invoice_tds_threshold', param_value: '5000000', data_type: 'NUMBER', unit: 'INR', description: 'Purchases from one seller in a financial year beyond which TDS applies; only the amount above it is liable.' },
  { category: 'BILLING', param_key: 'seller_invoice_requires_signed_copy', param_value: '0', data_type: 'NUMBER', unit: '0/1', description: 'Set to 1 to refuse approval of a seller\'s invoice until its digitally signed copy is attached. Off by default.' },
  { category: 'BILLING', param_key: 'seller_invoice_requires_irn', param_value: '0', data_type: 'NUMBER', unit: '0/1', description: 'Set to 1 to refuse approval of a seller\'s invoice until its e-invoice IRN is recorded. Off by default: the sale of electricity is not itself a taxable supply, so many power invoices carry no IRN.' },
  { category: 'BILLING', param_key: 'reia_cost_of_funds_pct', param_value: '', data_type: 'TEXT', unit: '% p.a.', description: 'SJVN\'s cost of funds, used by the beneficiary profit-and-loss report to price the days SJVN pays a developer before the beneficiary pays SJVN. Leave blank to use SBI 1-year MCLR, taken as the LPS base rate (lps_annual_pct) less 5%.' },
  { category: 'BILLING', param_key: 'trading_margin_per_mwh', param_value: '70', data_type: 'NUMBER', unit: 'INR/MWh', description: 'PSA trading margin (7 paise/unit = ₹70/MWh)' },
  { category: 'BILLING', param_key: 'security_require_bank_confirmation', param_value: '0', data_type: 'NUMBER', unit: '0/1', description: 'Set to 1 to count only bank-confirmed instruments toward payment-security adequacy. Off by default so existing unconfirmed instruments are not dropped from cover overnight; the split is reported either way.' },
  { category: 'REGULATORY', param_key: 'cerc_fee_late_surcharge_pct_month', param_value: '1.25', data_type: 'PERCENT', unit: '% / month', description: 'Late payment surcharge on a CERC licence fee paid after 30 April (CERC Payment of Fees Regulations). Counted per day on the part paid late.' },
  { category: 'REGULATORY', param_key: 'banking_cycle_basis', param_value: 'MONTHLY', data_type: 'TEXT', unit: '', description: 'Banking cycle for a PPA that does not set its own: MONTHLY (Green Energy Open Access Rules, 2022 — banking settled at least monthly), SEASONAL (Apr–Sep / Oct–Mar) or ANNUAL (financial year).' },
  { category: 'BILLING', param_key: 'thermal_plf_incentive_norm_pct', param_value: '85', data_type: 'PERCENT', unit: '%', description: 'Thermal: plant load factor beyond which CERC pays an incentive on energy scheduled (85% under the CERC Tariff Regulations 2024-29). Generation Performance flags the months above it.' },
  { category: 'BILLING', param_key: 'power_regulation_trigger_days', param_value: '60', data_type: 'NUMBER', unit: 'days', description: 'Hydro / thermal: a beneficiary with dues outstanding more than this many days past the due date may be served notice of regulation of power supply (CERC Regulation of Power Supply Regulations, 2010 practice; set to the PPA if it says otherwise).' },
  { category: 'BILLING', param_key: 'power_regulation_notice_days', param_value: '15', data_type: 'NUMBER', unit: 'days', description: 'Hydro / thermal: notice a beneficiary gets before its supply is regulated. Regulation cannot start earlier than the notice date plus this many days.' },
  { category: 'BILLING', param_key: 'lc_reinstatement_days', param_value: '7', data_type: 'NUMBER', unit: 'days', description: 'Days a revolving letter of credit has to be restored by the bank after a draw before it is flagged late (set it to the PSA / PPA\'s reinstatement period).' },
  { category: 'BILLING', param_key: 'contract_auto_hold', param_value: '1', data_type: 'NUMBER', unit: '0/1', description: 'CC4: 1 puts a live contract with a serious breach on hold automatically — no new SJVN bill, no scheduling or bidding for its buyer — until the breach is cleared or Management lifts it for up to 30 days. 0 = only holds put on by hand.' },
  { category: 'BILLING', param_key: 'contract_hold_security_floor_pct', param_value: '50', data_type: 'PERCENT', unit: '%', description: 'CC4: payment security in force below this share of what a contract requires is a critical shortfall and holds the contract.' },
  { category: 'BILLING', param_key: 'verification_window_days', param_value: '15', data_type: 'NUMBER', unit: 'days', description: 'V2: days SJVN has to verify a developer\'s bill once it arrives, where the PPA sets none (most PPAs say 7–15). Amber from 70% of it, red past it.' },
  { category: 'BILLING', param_key: 'dsm_late_interest_pct_per_day', param_value: '0.04', data_type: 'PERCENT', unit: '% / day', description: 'DSM4: simple interest on a deviation pool payment made after the due date (CERC DSM Regulations). Shown on the pool tracker for what SJVN owes and is owed.' },
  { category: 'BILLING', param_key: 'recon_finance_signoff_above', param_value: '10000000', data_type: 'NUMBER', unit: 'INR', description: 'A reconciliation statement covering more than this billed needs Finance to concur before the REIA desk signs it for SJVN. 0 = never.' },
  { category: 'BILLING', param_key: 'dsm_pool_payment_days', param_value: '10', data_type: 'NUMBER', unit: 'days', description: 'Days after the bill date a DSM week is due to or from the NRPC pool, used only where the statement prints no due date.' },
  { category: 'BILLING', param_key: 'dsm_bill_age_limit_days', param_value: '1095', data_type: 'NUMBER', unit: 'days', description: 'A DSM week that ended longer ago than this and was never billed is time-barred and not raised (3 years, the limitation period for a money claim). Revisions of weeks already billed are not affected. 0 = no limit.' },
  { category: 'BILLING', param_key: 'dsm_rate_min_per_mwh', param_value: '50', data_type: 'NUMBER', unit: 'INR/MWh', description: 'Lowest plausible DSM rate. deviation_rate is ₹/MWh while contract tariffs are ₹/kWh, so a value below this is treated as a unit slip and refused.' },
  { category: 'BILLING', param_key: 'invoice_approval_levels', param_value: JSON.stringify([{ above: 1000000, levels: 3 }, { above: 100000, levels: 2 }]), data_type: 'JSON', unit: '', description: 'How many approvals an invoice needs by value: [{ above, levels, roles? }], highest band the amount clears wins. A band may name who signs each level, e.g. roles: { "1": ["REIA_CHECKER"], "2": ["FINANCE_USER"], "3": ["MANAGEMENT"] }; without roles the invoice_approval_level_roles map applies. Bills at or below the lowest threshold take invoice_approval_min_levels.' },
  { category: 'BILLING', param_key: 'invoice_approval_min_levels', param_value: '1', data_type: 'NUMBER', unit: 'levels', description: 'Approvals required on the smallest invoices — those at or below the lowest band in invoice_approval_levels.' },
  { category: 'BILLING', param_key: 'invoice_approval_distinct_approvers', param_value: '1', data_type: 'NUMBER', unit: '0/1', description: 'Set to 1 to require a different person at each approval level of an invoice, so nobody signs two levels of the same bill (on by default since 17-Oct-2026: each level is a different role anyway — REIA Ops, Finance, Management).' },
  { category: 'BILLING', param_key: 'early_payment_rebate_pct', param_value: '1.5', data_type: 'PERCENT', unit: '%', description: 'Flat early-payment rebate (fallback when tiers empty). PSA Art. 6.4: 1.5% within 5 days.' },
  { category: 'BILLING', param_key: 'early_payment_rebate_tiers', param_value: JSON.stringify([{ within_days: 5, pct: 1.5 }, { within_days: 30, pct: 1 }]), data_type: 'JSON', unit: '', description: 'Tiered early-payment rebate per PSA Art. 6.4: 1.5% within 5 days, 1% within 30 days, nil thereafter (on energy charges; not on taxes/CiL/LPS/transmission).' },
  { category: 'BILLING', param_key: 'lps_annual_pct', param_value: '15', data_type: 'PERCENT', unit: '% p.a.', description: 'LPS BASE rate (first month of default) = SBI 1yr MCLR as on 1 Apr + 5% (MoP LPS Rules 2022). Update each FY.' },
  { category: 'BILLING', param_key: 'lps_base_rate_schedule', param_value: '[]', data_type: 'JSON', unit: '', description: 'LPS base rate by financial year: [{ "from": "2027-04-01", "pct": 14.5 }, …] — SBI 1-yr MCLR on 1 April + 5% (MoP LPS Rules 2022 r.2(1)(b)). A day of default is charged at the rate in force on 1 April of its financial year, so add a row each April rather than changing lps_annual_pct, which rewrites the surcharge on every bill still open. Years before the first row use lps_annual_pct.' },
  { category: 'BILLING', param_key: 'lps_monthly_step_pct', param_value: '0.5', data_type: 'PERCENT', unit: '%', description: 'LPS increases by this much (50 bps) for each successive month of default (MoP LPS Rules 2022).' },
  { category: 'BILLING', param_key: 'trading_lps_grace_days', param_value: '0', data_type: 'NUMBER', unit: 'days', description: 'Power Trading bills: days past the due date before late payment surcharge is charged. 0 = from the day after the due date (LPS Rules 2022). Once a bill is later than this, surcharge counts from the day after the due date, as on REIA.' },
  { category: 'BILLING', param_key: 'lps_step_cap_pct', param_value: '3', data_type: 'PERCENT', unit: '%', description: 'LPS shall not exceed base rate + this cap (3% above base per PSA Art. 6.3).' },
  { category: 'BILLING', param_key: 'nrldc_fee_per_mw', param_value: '100', data_type: 'NUMBER', unit: 'INR/MW', description: 'NRLDC/SLDC fee per MW capacity' },
  { category: 'BILLING', param_key: 'default_payment_terms_days', param_value: '45', data_type: 'NUMBER', unit: 'days', description: 'Default payment terms (Due Date = bill receipt/zero date + N days). PSA Art. 6.2.1: within 45 days.' },
  { category: 'BILLING', param_key: 'due_date_counting_mode', param_value: 'CALENDAR_ROLL_FORWARD', data_type: 'TEXT', unit: '', description: 'How payment terms are counted. WORKING_DAYS = N working days counted from the bill date (skips weekly offs and public holidays). CALENDAR_ROLL_FORWARD = bill date + N calendar days, then moved to next working day.' },
  { category: 'BILLING', param_key: 'lps_day_count_mode', param_value: 'CALENDAR', data_type: 'TEXT', unit: '', description: 'Which days late-payment surcharge accrues on. WORKING_DAYS excludes the paying party\'s weekly offs and holidays, so a beneficiary is not charged for days its office was shut. CALENDAR charges every day past the due date.' },
  // SJVN's own particulars for the bills it raises and receives. CIN and GSTIN
  // are fixed in code (util.js SJVN_PARTICULARS); these are Finance's to keep.
  { category: 'BILLING', param_key: 'sjvn_tan', param_value: '', data_type: 'TEXT', unit: '', description: 'SJVN\'s TAN (tax deduction account number), printed as Supplier TAN on bills SJVN raises. For Finance to fill.' },
  { category: 'BILLING', param_key: 'sjvn_bank_name', param_value: '', data_type: 'TEXT', unit: '', description: 'Bank of the account buyers pay SJVN\'s bills into, printed in the bank block of every SJVN bill.' },
  { category: 'BILLING', param_key: 'sjvn_bank_branch', param_value: '', data_type: 'TEXT', unit: '', description: 'Branch and address of SJVN\'s collection account.' },
  { category: 'BILLING', param_key: 'sjvn_bank_account_no', param_value: '', data_type: 'TEXT', unit: '', description: 'SJVN\'s collection account number for REIA bills.' },
  { category: 'BILLING', param_key: 'sjvn_bank_ifsc', param_value: '', data_type: 'TEXT', unit: '', description: 'IFSC of SJVN\'s collection account.' },
  { category: 'BILLING', param_key: 'sjvn_signatory_name', param_value: '', data_type: 'TEXT', unit: '', description: 'Officer named on the authentication seal of SJVN\'s bills. Blank prints "Authorised Signatory".' },
  { category: 'BILLING', param_key: 'sjvn_signatory_designation', param_value: '', data_type: 'TEXT', unit: '', description: 'Designation printed beside the signatory on SJVN\'s bills.' },
  { category: 'BILLING', param_key: 'sjvn_payer_state', param_value: 'Himachal Pradesh', data_type: 'TEXT', unit: '', description: 'State whose holiday calendar applies when SJVN is the payer (a seller\'s bill to SJVN): due dates and rebate windows ending on a holiday there move to the next working day. SJVN\'s registered office is at Shimla.' },
  { category: 'BILLING', param_key: 'weekly_off_days', param_value: JSON.stringify([0, 6]), data_type: 'JSON', unit: '', description: 'Weekly non-working days, 0 = Sunday through 6 = Saturday. Default [0,6] is Saturday and Sunday. Change only if a counterparty genuinely works a different week.' },
  { category: 'BILLING', param_key: 'dispute_window_days', param_value: '15', data_type: 'NUMBER', unit: 'days', description: 'PSA Art. 6.7.1: a bill not disputed within N days of presentation becomes conclusive & binding.' },
  { category: 'BILLING', param_key: 'gst_rate_percent', param_value: '0', data_type: 'PERCENT', unit: '%', description: 'GST on the taxable service component (trading margin). Default 0 — sale of electricity is GST-exempt (HSN 2716). Set >0 only where GST genuinely applies; PDF then splits CGST+SGST (intra-state) or IGST (inter-state).' },
  { category: 'BILLING', param_key: 'transmission_charge_per_mwh', param_value: '0', data_type: 'NUMBER', unit: 'INR/MWh', description: 'Default transmission/wheeling charge ₹/MWh when contract has no override' },
  { category: 'BILLING', param_key: 'smtp_host', param_value: '', data_type: 'TEXT', unit: '', description: 'SMTP host for invoice email (or set SMTP_HOST env). Empty = write PDF to backend/outbox/' },
  { category: 'BILLING', param_key: 'smtp_port', param_value: '587', data_type: 'NUMBER', unit: '', description: 'SMTP port (587 STARTTLS / 465 SSL)' },
  { category: 'BILLING', param_key: 'smtp_user', param_value: '', data_type: 'TEXT', unit: '', description: 'SMTP username (or SMTP_USER env)' },
  { category: 'BILLING', param_key: 'smtp_from', param_value: 'noreply@sjvn.local', data_type: 'TEXT', unit: '', description: 'From address for invoice emails (or SMTP_FROM env)' },
  { category: 'REGULATORY', param_key: 'solar_base_cuf_pct', param_value: '22', data_type: 'PERCENT', unit: '%', description: 'Baseline / default min CUF % for Solar (validation + shortfall penalty)' },
  { category: 'REGULATORY', param_key: 'wind_base_cuf_pct', param_value: '30', data_type: 'PERCENT', unit: '%', description: 'Baseline / default min CUF % for Wind (validation + shortfall penalty)' },
  { category: 'REGULATORY', param_key: 'hybrid_base_cuf_pct', param_value: '25', data_type: 'PERCENT', unit: '%', description: 'Baseline / default min CUF % for Hybrid/FDRE shortfall penalty' },
  { category: 'REGULATORY', param_key: 'hydro_base_cuf_pct', param_value: '65', data_type: 'PERCENT', unit: '%', description: 'Baseline CUF for Hydro energy validation' },
  { category: 'BILLING', param_key: 'cuf_penalty_per_mwh', param_value: '0', data_type: 'NUMBER', unit: 'INR/MWh', description: 'CUF shortfall penalty rate ₹/MWh. 0 = use contract tariff (₹/kWh × 1000)' },
  { category: 'BILLING', param_key: 'cuf_penalty_factor', param_value: '1', data_type: 'NUMBER', unit: '', description: 'Multiplier on CUF shortfall penalty (1 = full tariff compensation)' },
  { category: 'BILLING', param_key: 'seller_invoice_qty_tolerance_pct', param_value: '0.5', data_type: 'PERCENT', unit: '%', description: 'Seller vs system invoice energy (MWh) match tolerance' },
  { category: 'BILLING', param_key: 'seller_invoice_amount_tolerance_pct', param_value: '0.1', data_type: 'PERCENT', unit: '%', description: 'Seller vs system invoice amount match tolerance (%)' },
  { category: 'BILLING', param_key: 'seller_invoice_amount_tolerance_abs', param_value: '1', data_type: 'NUMBER', unit: 'INR', description: 'Seller vs system invoice absolute amount tolerance (₹)' },
  { category: 'REGULATORY', param_key: 'energy_validate_tolerance_pct', param_value: '30', data_type: 'PERCENT', unit: '%', description: 'Deviation tolerance for Solar/Wind validation' },
  { category: 'REGULATORY', param_key: 'hydro_validate_tolerance_pct', param_value: '80', data_type: 'PERCENT', unit: '%', description: 'Deviation tolerance for Hydro (seasonality)' },
  { category: 'REGULATORY', param_key: 'freq_response_incentive_pct_hydro', param_value: '3', data_type: 'PERCENT', unit: '%', description: 'CERC Reg 65(4): Hydro/PSP frequency-response incentive = (pct × β × AFC)/12' },
  { category: 'REGULATORY', param_key: 'freq_response_incentive_pct_thermal', param_value: '1', data_type: 'PERCENT', unit: '%', description: 'CERC Reg 62(5): Thermal frequency-response incentive = (pct × β × AFC)/12' },
  { category: 'REGULATORY', param_key: 'freq_response_beta_min', param_value: '0.30', data_type: 'NUMBER', unit: '', description: 'Minimum β for incentive eligibility (CERC: payable only if β > 0.30)' },
  { category: 'REGULATORY', param_key: 'freq_response_beta_sharing_factor', param_value: '0.5', data_type: 'NUMBER', unit: '', description: 'SJVN NJHPS sharing factor in beta incentive: (pct × β × factor × AFC)/12. Set 1 to disable (pure CERC).' },
  { category: 'REGULATORY', param_key: 'cerc_margin_cap_price_threshold', param_value: '3', data_type: 'NUMBER', unit: 'INR/kWh', description: 'CERC (Fixation of Trading Margin) Regulations 2010: sale price at/below which the lower margin cap applies.' },
  { category: 'REGULATORY', param_key: 'cerc_margin_cap_low', param_value: '0.04', data_type: 'NUMBER', unit: 'INR/kWh', description: 'CERC trading margin cap (4 paise/kWh) where sale price is at or below the threshold.' },
  { category: 'REGULATORY', param_key: 'cerc_margin_cap_high', param_value: '0.07', data_type: 'NUMBER', unit: 'INR/kWh', description: 'CERC trading margin cap (7 paise/kWh) where sale price is above the threshold.' },
  { category: 'REGULATORY', param_key: 'cerc_form_iv_due_days', param_value: '30', data_type: 'NUMBER', unit: 'days', description: 'Days after the financial year ends by which the annual Form-IV return is due (30 = 30 April). A monthly return is due by the 15th of the following month.' },
  { category: 'REGULATORY', param_key: 'cerc_licensee_name', param_value: 'SJVN Limited', data_type: 'TEXT', unit: '', description: 'Name of the trading licensee as printed on the head of every Form-IV annexure.' },
  { category: 'REGULATORY', param_key: 'cerc_licence_details', param_value: '', data_type: 'TEXT', unit: '', description: 'Trading licence number and date as printed on Form-IV ("Licence Details (No & Date)"). Left blank until entered from the licence itself.' },
  { category: 'REGULATORY', param_key: 'cerc_licence_category', param_value: 'I', data_type: 'TEXT', unit: '', description: 'CERC inter-State trading licence category held by SJVN.' },
  { category: 'REGULATORY', param_key: 'cerc_licence_category_limit_mu', param_value: '', data_type: 'NUMBER', unit: 'MU', description: 'CERC5: upper limit of traded volume in a year for the licence category SJVN holds (Trading Licence Regulations, 2020). Blank = no upper limit (the highest category). Confirm against the regulation in force.' },
  { category: 'REGULATORY', param_key: 'cerc_category_warn_pct', param_value: '85', data_type: 'PERCENT', unit: '%', description: 'CERC5: warn the trading desk and compliance when the year\'s volume reaches this share of the category limit.' },
  { category: 'BILLING', param_key: 'bank_response_days', param_value: '7', data_type: 'NUMBER', unit: 'days', description: 'S2: days a bank has to honour or refuse a claim lodged under an LC / BG before the claim is flagged as late.' },
  { category: 'REGULATORY', param_key: 'cerc_licence_fee_lakh', param_value: '40', data_type: 'NUMBER', unit: 'INR lakh', description: 'Annual licence fee for the licence category, payable by 30 April each year (CERC Payment of Fees Regulations, Reg. 7(3)). The Commission revises this schedule: confirm against the regulation in force before relying on it.' },
  { category: 'REGULATORY', param_key: 'cerc_min_net_worth_cr', param_value: '50', data_type: 'NUMBER', unit: 'INR crore', description: 'Minimum net worth the licence category must maintain (CERC Trading Licence Regulations). Confirm against the regulation in force.' },
  { category: 'REGULATORY', param_key: 'cerc_afc_energy_share', param_value: '0.5', data_type: 'NUMBER', unit: 'fraction', description: 'Share of Annual Fixed Cost recovered through the energy charge in a two-part tariff; the remainder is recovered as capacity charge. CERC Tariff Regulations put this at 0.5 for hydro stations with pondage. Generator billing derives ECR = (share x AFC) / design energy from this, so the two halves always add back to one AFC.' },
  { category: 'REGULATORY', param_key: 'rec_certificate_multipliers', param_value: JSON.stringify({ Solar: 1, Wind: 1, Hybrid: 1, Hydro: 1.5, PSP: 1.5, MSW: 2, Cogeneration: 2, Biomass: 2.5, Biofuel: 2.5 }), data_type: 'JSON', unit: '', description: 'CERC REC Regulations 2022 cl.12(2) Certificate Multiplier by technology: RECs issued = injected MWh × multiplier. Wind/Solar 1, Hydro 1.5, MSW & non-fossil cogen 2, Biomass/Biofuel 2.5.' },
  { category: 'REGULATORY', param_key: 'rec_issuance_fee_per_rec', param_value: '4', data_type: 'NUMBER', unit: 'INR/REC', description: 'Central Agency (Grid India) registry issuance charge per REC — default cost basis for a new lot.' },
  { category: 'TRADING', param_key: 'ocf_carry_forward_chains', param_value: JSON.stringify({ GDAM: ['DAM', 'RTM'], DAM: ['RTM'] }), data_type: 'JSON', unit: '', description: 'OCF carry-forward: which market segments a bid\'s uncleared quantity may be carried forward into, keyed by the source product. Covers DAM→RTM, GDAM→DAM→RTM and GDAM→RTM. Edit to open or close a route without a code change.' },
  { category: 'TRADING', param_key: 'ocf_default_premium', param_value: JSON.stringify({ 'GDAM>DAM': 0, 'GDAM>RTM': 0, 'DAM>RTM': 0 }), data_type: 'JSON', unit: 'INR/kWh', description: 'Default premium (+) or discount (−) in Rs/unit pre-filled on the carry-forward form, keyed "FROM>TO". The trader can still override it per bid.' },
  { category: 'REGULATORY', param_key: 'certificate_price_bands', param_value: JSON.stringify({ REC: { floor: 0, forbearance: 2400 }, ESCERT: { floor: 1000, forbearance: 4000 } }), data_type: 'JSON', unit: 'INR/certificate', description: 'Floor and forbearance (ceiling) price per certificate, as set by the prevailing CERC order for RECs and by BEE/CERC for ESCerts. A null forbearance means no ceiling has been recorded — the bid screen then says the ceiling is not configured rather than accepting any price. Update these whenever a new order is issued; they are not derivable.' },
  { category: 'REGULATORY', param_key: 'escert_registry_available', param_value: '4250', data_type: 'NUMBER', unit: 'certificates', description: 'Desk snapshot of ESCert registry holdings available to sell until live registry is wired. Used by ECERTS Bid Entry sell-side balance checks.' },
  { category: 'REGULATORY', param_key: 'rec_registry_available', param_value: '85000', data_type: 'NUMBER', unit: 'certificates', description: 'Desk snapshot of REC registry holdings available to sell until live registry is wired. Used by REC Bid Entry sell-side balance checks.' },
  { category: 'TRADING', param_key: 'escert_session_dates', param_value: '[]', data_type: 'JSON', unit: '', description: 'Upcoming ESCert trading session dates (ISO, e.g. ["2026-08-26"]), as notified by BEE and the exchanges. Unlike RECs, ESCert sessions follow no fixed calendar rule, so they cannot be derived — the compliance ticker shows "not scheduled" until dates are entered here.' },
  { category: 'TRADING', param_key: 'sldc_renewal_notice_days', param_value: '7', data_type: 'NUMBER', unit: 'days', description: 'Clause 26 of the SLDC standing clearance: the generator must approach the SLDC at least this many days before expiry. Inside this window the bidding screen raises a renewal warning — it does not block bidding. Bids are only refused once the clearance has actually lapsed.' },
  { category: 'TRADING', param_key: 'trading_enforce_maker_checker', param_value: 'true', data_type: 'TEXT', unit: '', description: 'When true, the user who raised a bid cannot approve it — approval must come from a different member of the checker group. Set to "false" only if the desk has too few users to segregate the roles; the change is audited.' },
  { category: 'REGULATORY', param_key: 'market_price_cap', param_value: JSON.stringify({ DAM: 10, GDAM: 10, RTM: 10 }), data_type: 'JSON', unit: 'INR/kWh', description: 'Power exchange price ceiling by product. Price forecasts are clipped to it, and an exchange price file with a price above it is refused as a probable unit mistake (Rs/MWh read as Rs/kWh). Every monthly maximum in the CERC market reports for IEX DAM, GDAM and RTM sits exactly at 10. Update when CERC revises the ceiling.' },
  { category: 'BILLING', param_key: 'hydro_rea_auto_draft', param_value: 'true', data_type: 'TEXT', unit: '', description: 'When "true", each REA scraper run is followed by a draft of every hydro station bill the newly landed accounts allow — the same run the Hydro Billing page\'s REA button makes, with the same readiness checks and the same DRAFT status. Nothing is issued or sent: the desk still reviews, enters \u03b2 and approves. Anything else leaves drafting to the desk.' },
  { category: 'BILLING', param_key: 'hydro_rea_auto_allocation', param_value: 'true', data_type: 'TEXT', unit: '', description: 'When "true", a hydro bill drafted from an REA is apportioned on that month\'s entitlements: the allocation sheet is derived from the account\'s Table C1 (checked against the energy scheduled in Table D2), with Delhi divided among its licensees as Delhi SLDC\'s State Energy Account divides it, and put in force from the first of the month. A sheet the desk has entered for the month is never replaced. Anything else leaves the sheet in force as it stands.' },
  { category: 'BILLING', param_key: 'hydro_rajasthan_discom_shares', param_value: 'AJMER VVNL:27.09,JAIPUR VVNL:38.22,JODHPUR VVNL:34.69', data_type: 'TEXT', unit: '%', description: 'How Rajasthan\'s entitlement in a hydro station is divided among its three discoms when the allocation sheet is derived from the REA, as NAME:share pairs totalling 100. The state allocates on one ratio across all stations; update it when the state revises that ratio. The rounding difference sits on the largest share.' },
  { category: 'TRADING', param_key: 'market_forecast_auto_refresh', param_value: 'true', data_type: 'TEXT', unit: '', description: 'When "true", a week-ahead price forecast is made every afternoon for each exchange and product whose newest loaded price has no forecast yet. Anything else leaves forecasting to the desk.' },
  { category: 'TRADING', param_key: 'rtm_gate_closure_minutes', param_value: '60', data_type: 'NUMBER', unit: 'minutes', description: 'How long before an RTM session starts delivering its bidding gate closes. Drives the session countdown on the RTM bidding screen. Confirm against the exchange rulebook; it has changed before.' },
  { category: 'TRADING', param_key: 'rtm_session_minutes', param_value: '30', data_type: 'NUMBER', unit: 'minutes', description: 'Length of one RTM delivery session (48 a day at 30). Sessions are numbered from 00:00 IST.' },
  { category: 'TRADING', param_key: 'dam_gate_closure_time', param_value: '12:00', data_type: 'TEXT', unit: 'HH:MM IST', description: 'Time of day the DAM / HP-DAM bidding gate closes for next-day delivery. Drives the countdown on the DAM tab. Confirm against the exchange notice; the demo vendor quoted a 10:00-11:00 window while the screen used to say 12:00.' },
  { category: 'TRADING', param_key: 'gdam_gate_closure_time', param_value: '12:00', data_type: 'TEXT', unit: 'HH:MM IST', description: 'Time of day the GDAM bidding gate closes for next-day delivery. Drives the countdown on the GDAM tab. Confirm against the exchange notice before relying on it.' },
  { category: 'TRADING', param_key: 'bid_block_duration_hours', param_value: JSON.stringify({ DAM: 0.25, GDAM: 0.25, GTAM: 0.25, RTM: 0.5 }), data_type: 'JSON', unit: 'hours', description: 'Delivery duration of one bid block, by product. Used to turn MW into MWh when valuing a bid: exposure = MW x 1000 x hours x price(Rs/kWh). DAM/GDAM/GTAM clear 15-minute blocks; an RTM session covers 30 minutes. Confirm against the exchange contract specs before relying on the limit checks.' },
  { category: 'GENERAL', param_key: 'sms_enabled', param_value: 'false', data_type: 'TEXT', unit: '', description: 'Master switch for outbound SMS. "true" sends via TextGuru (needs textguru_api_key + sender ID); anything else keeps SMS in outbox-only mode. Email and in-app are unaffected.' },
  { category: 'GENERAL', param_key: 'textguru_api_key', param_value: '', data_type: 'TEXT', unit: '', description: 'TextGuru SMS gateway API key (or TEXTGURU_API_KEY env). Empty = SMS written to backend/outbox/ instead of sent.' },
  { category: 'GENERAL', param_key: 'textguru_sender_id', param_value: '', data_type: 'TEXT', unit: '', description: 'DLT-registered 6-char sender ID / header for TextGuru (or TEXTGURU_SENDER env). Required by Indian carriers for transactional SMS.' },
  { category: 'GENERAL', param_key: 'sms_dlt_template_ids', param_value: JSON.stringify({}), data_type: 'JSON', unit: '', description: 'DLT content-template ids issued by the portal, as {"EVENT_NAME": "1234567890123456789"}. TRAI requires every commercial SMS to carry the id of the template it was registered against; a message sent without one is scrubbed by the operator and dropped, while the gateway still answers 200. An event with no id here is refused before it is sent once the gateway is keyed, and only warned about while SMS is in outbox mode. Fill this in from the DLT portal before setting sms_enabled to true — see docs/SMS_Alerts_Single_List.md for the fifty templates and their text.' },
  { category: 'GENERAL', param_key: 'ops_desk_phone', param_value: '', data_type: 'TEXT', unit: '', description: 'Fallback mobile number for internal desk alerts where the target user has no phone on record. Comma-separated for multiple.' },
  { category: 'GENERAL', param_key: 'notification_channel_policy', param_value: JSON.stringify({
    INVOICE_SENT: ['INAPP', 'EMAIL', 'SMS'],
    PAYMENT_RECEIVED: ['INAPP', 'EMAIL', 'SMS'],
    NOAR_WALLET_LOW: ['INAPP', 'EMAIL', 'SMS'],
    NOAR_APPROVED: ['INAPP', 'EMAIL', 'SMS'],
    NOAR_REJECTED: ['INAPP', 'EMAIL', 'SMS'],
    NOAR_SLA_BREACHED: ['INAPP', 'EMAIL', 'SMS'],
    NOAR_SLA_AT_RISK: ['INAPP', 'EMAIL'],
    DISPUTE_SLA_BREACHED: ['INAPP', 'EMAIL', 'SMS'],
    FORM_IV_DUE: ['INAPP', 'EMAIL', 'SMS'],
    // Hydro station billing. The beneficiary-facing events carry SMS because a
    // DISCOM hearing nothing between the bill and the surcharge is how a month
    // goes unpaid; they stay silent in practice until a beneficiary is linked
    // to a registered entity with a contact number.
    HYDRO_BILL_FOR_APPROVAL: ['INAPP', 'EMAIL'],
    HYDRO_BILL_APPROVED: ['INAPP', 'EMAIL'],
    HYDRO_BILL_REJECTED: ['INAPP', 'EMAIL'],
    HYDRO_BILL_ISSUED: ['INAPP', 'EMAIL', 'SMS'],
    HYDRO_BILL_REVISED: ['INAPP', 'EMAIL', 'SMS'],
    HYDRO_BILL_DESPATCHED: ['INAPP', 'EMAIL'],
    HYDRO_PAYMENT_RECEIVED: ['INAPP', 'EMAIL', 'SMS'],
    HYDRO_LPS_RAISED: ['INAPP', 'EMAIL', 'SMS'],
    HYDRO_BILL_CANCELLED: ['INAPP', 'EMAIL', 'SMS'],
    DEFAULT: ['INAPP'],
  }), data_type: 'JSON', unit: '', description: 'Which channels each notification event uses, keyed by event type. Events not listed fall back to DEFAULT (in-app only). Channels: INAPP, EMAIL, SMS. Edit to add or silence a channel without a code change.' },
  {
    category: 'GENERAL',
    param_key: 'quick_connect_disclaimer',
    param_value: JSON.stringify({
      title: 'Quick Connect — Operational & Legal Disclaimer',
      notice: 'Quick Connect is strictly an informal in-portal operational coordination facility. It does NOT constitute an official, statutory, or legal mode of communication under PPA/PSA contracts, CERC regulations, or Indian contract law.',
      sections: [
        {
          heading: '1. Purpose of Quick Connect',
          body: 'This messaging feature is provided solely for rapid operational desk-to-desk coordination, technical queries, daily clarifications, and convenient communication between registered stakeholders (SJVN internal desks, sellers, buyers, and trading clients).'
        },
        {
          heading: '2. Formal & Contractual Notices',
          body: 'Any formal contractual notices, statutory dispute intimations, default notices, event of default / force majeure claims, commercial invoices, or termination notices must NOT be served via Quick Connect. All such binding communications must strictly follow the formal modes stipulated in the respective Power Purchase Agreements (PPAs) or Power Sale Agreements (PSAs) (e.g., registered speed post, official authorized corporate email, or formal letter).'
        },
        {
          heading: '3. Evidentiary Limitation',
          body: 'Messages, attachments, and informal exchanges made within Quick Connect carry no contractual force and shall not be construed as contractual admissions, waivers, or amendments to any PPA/PSA terms.'
        }
      ]
    }),
    data_type: 'JSON',
    unit: '',
    description: 'Configurable operational and legal disclaimer text displayed across the Quick Connect portal.'
  },
  { category: 'TRADING', param_key: 'iex_enabled', param_value: 'false', data_type: 'TEXT', unit: '', description: 'Master switch for the IEX exchange API. "true" pulls live cleared results and market prices (needs iex_api_token and iex_login_user_id; hosts are built in per segment); anything else runs in stub mode. Bid submission stays manual either way.' },
  { category: 'TRADING', param_key: 'iex_api_token', param_value: '', data_type: 'TEXT', unit: '', description: 'IEX member authentication token, sent as "Authorization: Bearer <token>" (the spec says Authentication; the gateway only accepts Authorization) (or IEX_API_TOKEN env). Issued by the exchange to each member.' },
  { category: 'TRADING', param_key: 'iex_base_url', param_value: '', data_type: 'TEXT', unit: '', description: 'Overrides the built-in IEX host for EVERY segment at once — normally blank. IEX serves each segment from its own host (iDAM, HPDAM, RTM, REC), and those are built into the client and selected by iex_environment. Set this only to point at a mock.' },
  { category: 'TRADING', param_key: 'iex_timeout_ms', param_value: '40000', data_type: 'NUMBER', unit: 'ms', description: 'Per-request timeout for IEX calls. The API spec fixes 40000 ms for every endpoint; lower it only if the exchange is observed hanging for the full window. Read per request, so a change takes effect without a restart.' },
  { category: 'TRADING', param_key: 'iex_rec_api_token', param_value: '', data_type: 'TEXT', unit: '', description: "Token for the REC/EC (ESCerts) API, if the exchange issues a separate one. Blank falls back to iex_api_token. IEX has not confirmed whether REC/EC shares the Front Office token — the one issued to SJVN carries the claim system='TradeV2Api'." },
  { category: 'TRADING', param_key: 'iex_enforce_token_expiry', param_value: 'false', data_type: 'TEXT', unit: '', description: "Whether a token whose own JWT expiry has passed is refused before the request is sent. IEX put token life at six months and called the one-hour expiry on SJVN's first UAT token a typo, so the default is to warn and still send. Set 'true' to re-arm the hard refusal." },
  { category: 'TRADING', param_key: 'iex_login_user_id', param_value: '', data_type: 'TEXT', unit: '', description: 'IEX LoginUserId sent in the request header and URL path.' },
  { category: 'TRADING', param_key: 'iex_participant_id', param_value: '', data_type: 'TEXT', unit: '', description: 'IEX ParticipantId for user/portfolio logins. Leave blank when connecting as the participant itself.' },
  { category: 'TRADING', param_key: 'iex_bid_area_id', param_value: 'ALL', data_type: 'TEXT', unit: '', description: "IEX BidAreaId used in the schedule and PQ reports. 'ALL' covers every bid area; set a specific id from the Bid Area Master to report one region." },
  { category: 'TRADING', param_key: 'iex_portfolio_id', param_value: 'ALL', data_type: 'TEXT', unit: '', description: "IEX PortfolioId used in the portfolio schedule report. 'ALL' covers every portfolio under the participant." },
  { category: 'TRADING', param_key: 'iex_environment', param_value: 'UAT', data_type: 'TEXT', unit: '', description: 'Which IEX environment to call — UAT (alpha) or LIVE. Selects the per-segment host set, and labels the data on screen so a UAT figure is never mistaken for a traded one.' },
  { category: 'TRADING', param_key: 'wbes_enabled', param_value: 'false', data_type: 'TEXT', unit: '', description: 'Master switch for the NOAR / State WBES schedule pull. "true" calls the live Energy Scheduling Platform (needs wbes_api_key + wbes_base_url); anything else runs in stub mode against a sample payload.' },
  { category: 'TRADING', param_key: 'wbes_api_key', param_value: '', data_type: 'TEXT', unit: '', description: 'WBES API key, sent as the X-API-Key header (or WBES_API_KEY env). Issued by the Energy Scheduling Platform to the utility.' },
  { category: 'TRADING', param_key: 'wbes_base_url', param_value: '', data_type: 'TEXT', unit: '', description: 'WBES base URL, e.g. https://<host>/ — the client appends reports/1.0/WebAccessAPI/GetUtilityExternalSharedData.' },
  { category: 'TRADING', param_key: 'wbes_username', param_value: '', data_type: 'TEXT', unit: '', description: 'WBES integration username sent in the request body; must match the API credentials issued with the key.' },
  { category: 'TRADING', param_key: 'wbes_utility_acronym', param_value: '', data_type: 'TEXT', unit: '', description: 'Utility acronym to request schedules for (UtilAcronymList), e.g. the SJVN entity acronym on the scheduling platform.' },
  { category: 'TRADING', param_key: 'noar_api_enabled', param_value: 'false', data_type: 'TEXT', unit: '', description: 'Master switch for the NOAR Trader API pull (bilateral application data). "true" calls NOAR for real and needs NOAR_API_KEY + NOAR_API_SECRET; anything else runs in stub mode against a sample payload.' },
  { category: 'TRADING', param_key: 'noar_api_environment', param_value: 'TEST', data_type: 'TEXT', unit: '', description: 'Which NOAR environment to call — TEST (https://devdr.noar.in:84) or PRODUCTION (https://external.noar.in). Selects the host and labels the pulled data, so a test figure is never mistaken for a registry one.' },
  { category: 'TRADING', param_key: 'noar_api_base_url', param_value: '', data_type: 'TEXT', unit: '', description: 'Overrides the NOAR host for the Trader API — normally blank, so noar_api_environment picks it. Set this only to point at a mock.' },
  { category: 'TRADING', param_key: 'noar_trader_name', param_value: '', data_type: 'TEXT', unit: '', description: 'Trader name sent in the "Name" request header, as registered with NOAR. Blank omits the header.' },
  { category: 'TRADING', param_key: 'noar_api_timeout_ms', param_value: '60000', data_type: 'NUMBER', unit: 'ms', description: 'Per-request timeout for NOAR Trader API calls. The sample clients allow 60 minutes; a month of applications returns in seconds, so 60 s is the working limit here.' },
  { category: 'TRADING', param_key: 'noar_api_key', param_value: '', data_type: 'TEXT', unit: '', description: 'NOAR API key, sent as the TP_CLIENT_KEY query parameter. Prefer the NOAR_API_KEY env var — a value set here is readable by everyone who can open the Masters screen.' },
  { category: 'TRADING', param_key: 'noar_api_secret', param_value: '', data_type: 'TEXT', unit: '', description: 'NOAR API secret, sent as the bearer token. Prefer the NOAR_API_SECRET env var — a value set here is readable by everyone who can open the Masters screen. Regenerate the pair at NOAR if it is ever exposed.' },
  { category: 'TRADING', param_key: 'noar_sla_days', param_value: JSON.stringify({ STOA: 7, MTOA: 15, LTOA: 30 }), data_type: 'JSON', unit: 'days', description: 'SJVN internal target for NOAR open-access approval, measured from submission to NLDC approval, by open-access term. These are tracking targets set by SJVN, not statutory limits — set them to whatever the business commits to.' },
  { category: 'TRADING', param_key: 'noar_sla_warning_fraction', param_value: '0.7', data_type: 'NUMBER', unit: 'fraction', description: 'Fraction of the NOAR SLA target at which a pending approval is flagged AT_RISK (0.7 = warn once 70% of the allowed days have elapsed). Set to 1 to warn only on breach.' },
  { category: 'TRADING', param_key: 'noar_sla_digest_recipients', param_value: '', data_type: 'TEXT', unit: '', description: 'Comma-separated email addresses for the weekly NOAR approval digest (Monday 09:00 IST). Empty = digest is skipped. With no SMTP host configured the mail is written to backend/outbox/ instead of being sent.' },

  // GIGW 3.0 officers and portal facts, shown on the public policy pages and the footer.
  // Blank values are simply not shown — fill them from the officers' office orders.
  { category: 'GENERAL', param_key: 'gigw_office_address', param_value: 'SJVN Limited, Corporate Headquarters, Shakti Sadan, Shanan, Shimla - 171006, Himachal Pradesh', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Postal address printed with the officers on the Contact, Grievance and Privacy pages.' },
  { category: 'GENERAL', param_key: 'gigw_working_hours', param_value: '09:30 to 17:30 IST, Monday to Friday (except gazetted holidays)', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Support hours shown with the contact details.' },
  { category: 'GENERAL', param_key: 'gigw_last_updated', param_value: '', data_type: 'TEXT', unit: 'YYYY-MM-DD', description: 'GIGW 3.0 — Date shown as "Last updated" in the footer and on the policy pages. Blank uses the date the running release was built/started.' },
  { category: 'GENERAL', param_key: 'gigw_wim_name', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Web Information Manager — name of the designated officer.' },
  { category: 'GENERAL', param_key: 'gigw_wim_designation', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Web Information Manager — designation (e.g. General Manager, IT).' },
  { category: 'GENERAL', param_key: 'gigw_wim_email', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Web Information Manager — official e-mail.' },
  { category: 'GENERAL', param_key: 'gigw_wim_phone', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Web Information Manager — telephone / helpline.' },
  { category: 'GENERAL', param_key: 'gigw_grievance_name', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Grievance Officer — name.' },
  { category: 'GENERAL', param_key: 'gigw_grievance_designation', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Grievance Officer — designation.' },
  { category: 'GENERAL', param_key: 'gigw_grievance_email', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Grievance Officer — e-mail.' },
  { category: 'GENERAL', param_key: 'gigw_grievance_phone', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Grievance Officer — telephone.' },
  { category: 'GENERAL', param_key: 'gigw_dpo_name', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Data Protection Officer (DPDP Act 2023) — name.' },
  { category: 'GENERAL', param_key: 'gigw_dpo_designation', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Data Protection Officer — designation.' },
  { category: 'GENERAL', param_key: 'gigw_dpo_email', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Data Protection Officer — e-mail.' },
  { category: 'GENERAL', param_key: 'gigw_dpo_phone', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — Data Protection Officer — telephone.' },
  { category: 'GENERAL', param_key: 'gigw_rti_cpio_name', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI Central Public Information Officer — name.' },
  { category: 'GENERAL', param_key: 'gigw_rti_cpio_designation', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI CPIO — designation.' },
  { category: 'GENERAL', param_key: 'gigw_rti_cpio_email', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI CPIO — e-mail.' },
  { category: 'GENERAL', param_key: 'gigw_rti_cpio_phone', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI CPIO — telephone.' },
  { category: 'GENERAL', param_key: 'gigw_rti_appellate_name', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI First Appellate Authority — name.' },
  { category: 'GENERAL', param_key: 'gigw_rti_appellate_designation', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI First Appellate Authority — designation.' },
  { category: 'GENERAL', param_key: 'gigw_rti_appellate_email', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI First Appellate Authority — e-mail.' },
  { category: 'GENERAL', param_key: 'gigw_rti_appellate_phone', param_value: '', data_type: 'TEXT', unit: '', description: 'GIGW 3.0 — RTI First Appellate Authority — telephone.' },
  // CERT-In session security and the statutory declaration.
  { category: 'GENERAL', param_key: 'session_idle_timeout_minutes', param_value: '15', data_type: 'NUMBER', unit: 'minutes', description: 'Signed-in users are signed out after this many minutes with no keyboard, mouse or touch input (CERT-In: 15–30 minutes for trading and banking screens).' },
  { category: 'GENERAL', param_key: 'statutory_declaration_version', param_value: 'SJVN-2026-V1', data_type: 'TEXT', unit: '', description: 'Version of the statutory declaration text users accept before critical submissions. Change it when the text changes, so the register shows which text each user accepted.' },
  { category: 'GENERAL', param_key: 'statutory_declaration_enforced', param_value: '1', data_type: 'NUMBER', unit: '0/1', description: '1 = the server refuses a critical submission (bid, approval, payment-security action …) that does not carry the user\'s statutory declaration. 0 = it is recorded when given but not required (for API clients being migrated).' },
];

const DEFAULT_BANKS = [
  { bank_name: 'HDFC Bank', ifsc_prefix: 'HDFC', branch_name: 'Corporate', city: 'Mumbai', swift_code: 'HDFCINBB' },
  { bank_name: 'State Bank of India', ifsc_prefix: 'SBIN', branch_name: 'Main Branch', city: 'New Delhi', swift_code: 'SBININBB' },
  { bank_name: 'Punjab National Bank', ifsc_prefix: 'PUNB', branch_name: 'Chandigarh', city: 'Chandigarh', swift_code: 'PUNBINBB' },
  { bank_name: 'ICICI Bank', ifsc_prefix: 'ICIC', branch_name: 'Corporate', city: 'Mumbai', swift_code: 'ICICINBB' },
  { bank_name: 'Bank of Baroda', ifsc_prefix: 'BARB', branch_name: 'Lucknow', city: 'Lucknow', swift_code: 'BARBINBB' },
];

const DEFAULT_LOOKUPS = [
  { category: 'PROJECT_TYPE', code: 'Solar', label: 'Solar', sort_order: 1 },
  { category: 'PROJECT_TYPE', code: 'Wind', label: 'Wind', sort_order: 2 },
  { category: 'PROJECT_TYPE', code: 'Hybrid', label: 'Hybrid', sort_order: 3 },
  { category: 'PROJECT_TYPE', code: 'Hydro', label: 'Hydro', sort_order: 4 },
  { category: 'PROJECT_TYPE', code: 'PSP', label: 'Pumped Storage', sort_order: 5 },
  { category: 'TECHNOLOGY', code: 'Solar', label: 'Solar PV', sort_order: 1 },
  { category: 'TECHNOLOGY', code: 'Wind', label: 'Wind', sort_order: 2 },
  { category: 'TECHNOLOGY', code: 'Hybrid', label: 'Hybrid', sort_order: 3 },
  { category: 'TECHNOLOGY', code: 'Hydro', label: 'Hydro', sort_order: 4 },
  { category: 'PBG_TYPE', code: 'BG', label: 'Bank Guarantee', sort_order: 1 },
  { category: 'PBG_TYPE', code: 'ISB', label: 'Insurance Surety Bond', sort_order: 2 },
  { category: 'PBG_TYPE', code: 'POI', label: 'Payment on Invoice / POI', sort_order: 3 },
  // Why a NOAR open-access application came back rejected. Editable in Masters
  // Hub so the desk can match whatever Grid India actually cites.
  { category: 'NOAR_REJECTION_REASON', code: 'INCOMPLETE_DOCS', label: 'Incomplete or invalid documents', sort_order: 1 },
  { category: 'NOAR_REJECTION_REASON', code: 'CORRIDOR_UNAVAILABLE', label: 'Transmission corridor unavailable', sort_order: 2 },
  { category: 'NOAR_REJECTION_REASON', code: 'SCHEDULE_MISMATCH', label: 'Schedule / Format-D mismatch', sort_order: 3 },
  { category: 'NOAR_REJECTION_REASON', code: 'INSUFFICIENT_WALLET', label: 'Insufficient NOAR wallet balance', sort_order: 4 },
  { category: 'NOAR_REJECTION_REASON', code: 'COUNTERPARTY_CONSENT', label: 'Counterparty consent missing', sort_order: 5 },
  { category: 'NOAR_REJECTION_REASON', code: 'OTHER', label: 'Other (see notes)', sort_order: 99 },
  { category: 'BILLING_CYCLE', code: 'MONTHLY', label: 'Monthly', sort_order: 1 },
  { category: 'BILLING_CYCLE', code: 'QUARTERLY', label: 'Quarterly', sort_order: 2 },
  { category: 'ENTITY_CATEGORY', code: 'RE Generator', label: 'RE Generator', sort_order: 1 },
  { category: 'ENTITY_CATEGORY', code: 'DISCOM', label: 'DISCOM', sort_order: 2 },
  { category: 'ENTITY_CATEGORY', code: 'C&I', label: 'C&I Consumer', sort_order: 3 },
  { category: 'ENTITY_CATEGORY', code: 'SPV', label: 'SPV / Project Co', sort_order: 4 },
];

/** Mirrors frontend documentTaxonomy.js — seeded into document_type_master */
const DEFAULT_DOC_TYPES = [
  ['STAKEHOLDERS', 'COMPANY_REGISTRATION', 'Company Registration (PAN, GST, CIN)', 'VERIFY', 'Legal identity', 1, 1],
  ['STAKEHOLDERS', 'GENERATION_LICENSE', 'Generation License', 'VERIFY', 'Valid license required', 1, 2],
  ['STAKEHOLDERS', 'ENV_CLEARANCE', 'Environmental Clearance', 'VERIFY', 'Regulatory mandatory', 1, 3],
  ['STAKEHOLDERS', 'PLANT_TECHNICAL_DOCS', 'Plant Technical Docs (SLD, Capacity)', 'VERIFY', 'Capacity match', 1, 4],
  ['STAKEHOLDERS', 'DISCOM_LICENSE', 'DISCOM License/Registration', 'VERIFY', 'Buyer status', 1, 5],
  ['STAKEHOLDERS', 'BANK_ACCOUNT_PROOF', 'Bank Account Proof (Cancelled Cheque)', 'VERIFY', 'Fraud prevention', 1, 6],
  ['STAKEHOLDERS', 'BOARD_RESOLUTION', 'Board Resolution / Power of Attorney', 'VERIFY', 'Signing authority', 1, 7],
  ['STAKEHOLDERS', 'COD_CERTIFICATE', 'COD Certificate', 'VERIFY', 'Commissioned capacity', 1, 8],
  ['STAKEHOLDERS', 'REGULATORY_RENEWAL', 'Regulatory Approval Renewals', 'VERIFY', 'Expiry re-verify', 0, 9],
  ['STAKEHOLDERS', 'FORM_16A', 'TDS Certificate (Form 16A)', 'RECORD', 'Quarterly certificate of tax deducted at source', 0, 11],
  ['STAKEHOLDERS', 'INVOICE_TEMPLATE', 'Invoice Letterhead Template (Word/Image)', 'RECORD', 'Custom invoicing', 0, 10],
  ['CONTRACTS', 'PPA_PSA_SIGNED', 'Signed PPA/PSA (Scanned Copy)', 'VERIFY', 'Legal contract proof', 1, 1],
  ['CONTRACTS', 'AMENDMENT_AGREEMENT', 'Amendment Agreement', 'VERIFY', 'Terms change proof', 0, 2],
  ['CONTRACTS', 'EXECUTED_AGREEMENT', 'Executed PPA/PSA — digitally signed copy', 'RECORD', 'The agreement as executed', 0, 3],
  ['CONTRACTS', 'CONTRACT_ANNEXURE', 'Annexure / Schedule', 'RECORD', 'Part of the agreement', 0, 4],
  ['CONTRACTS', 'PBG_COPY', 'Performance Bank Guarantee (PBG)', 'VERIFY', 'Guarantee authenticity and validity', 0, 5],
  ['CONTRACTS', 'MILESTONE_EVIDENCE', 'Milestone evidence (FC letter, COD certificate)', 'RECORD', 'Proof a milestone was met', 0, 6],
  ['CONTRACTS', 'CONTRACT_CORRESPONDENCE', 'Notice / request supporting document', 'RECORD', 'Goes with a notice or request', 0, 7],
  ['REIA_BILLING', 'SELLER_INVOICE', 'Seller Invoice (PDF)', 'VERIFY', 'Data match', 1, 1],
  ['REIA_BILLING', 'CALCULATION_SHEET', 'Supporting Calculation Sheet', 'RECORD', 'Reference', 0, 2],
  ['REIA_BILLING', 'SELLER_INVOICE_SIGNED', 'Seller Invoice — digitally signed copy', 'RECORD', 'The invoice as the seller signed it', 0, 8],
  ['REIA_BILLING', 'JMR_SIGNED', 'Signed Joint Meter Reading (JMR)', 'RECORD', 'The source of a period\'s energy', 0, 5],
  ['REIA_BILLING', 'REA_COPY', 'Regional / State Energy Account copy', 'RECORD', 'The source of a period\'s energy', 0, 6],
  ['REIA_BILLING', 'ENERGY_OBJECTION_PROOF', 'Counterparty\'s own meter record', 'RECORD', 'Goes with an objection to a period\'s energy', 0, 7],
  ['REIA_BILLING', 'SUPPLEMENTARY_NOTE', 'Supplementary Invoice Supporting Note', 'RECORD', 'Adjustment reason', 0, 3],
  ['REIA_BILLING', 'BETA_CERTIFICATE', 'NRPC/NRLDC Beta (β) Frequency Response Certificate', 'VERIFY', 'Certified Average Monthly Frequency Response Performance', 0, 4],
  ['DISPUTES', 'DISPUTE_EVIDENCE', 'Dispute Evidence (Meter reading, email, calc)', 'VERIFY', 'Review evidence', 1, 1],
  ['DISPUTES', 'RESOLUTION_NOTE', 'Resolution/Settlement Note', 'RECORD', 'Final decision', 0, 2],
  ['RECONCILIATION', 'SIGNED_ACKNOWLEDGMENT', 'Signed Acknowledgment (Joint)', 'VERIFY', 'Joint validation', 1, 1],
  ['RECONCILIATION', 'AUDITOR_CERTIFICATE', 'Auditor / CA Certificate', 'RECORD', 'Goes with the counterparty\'s sign-off', 0, 3],
  ['RECONCILIATION', 'SIGNED_STATEMENT', 'Reconciliation Statement — digitally signed copy', 'RECORD', 'The statement as signed with a certificate', 0, 4],
  ['RECONCILIATION', 'RAW_DATA_FILE', 'Supporting Raw Data Files', 'RECORD', 'Traceability', 0, 2],
  ['PAYMENT_SECURITY', 'LETTER_OF_CREDIT', 'Letter of Credit (LC) Copy', 'VERIFY', 'Authenticity', 1, 1],
  ['PAYMENT_SECURITY', 'BANK_GUARANTEE', 'Bank Guarantee (EMD/PBG) Copy', 'VERIFY', 'Fraud prevention', 1, 2],
  ['PAYMENT_SECURITY', 'CORPUS_FUND_PROOF', 'Corpus Fund Deposit Proof', 'VERIFY', 'Amount/validity', 1, 3],
  ['PAYMENT_SECURITY', 'BANK_CONFIRMATION', 'Bank Confirmation Reference (SWIFT/letter)', 'VERIFY', 'Bank cross-verify', 1, 4],
  ['PAYMENT_SECURITY', 'SECURITY_RENEWAL', 'LC/BG Renewal/Amendment', 'VERIFY', 'New validity', 0, 5],
  ['PAYMENT_SECURITY', 'SECURITY_RELEASE_NOTE', 'Security Release/Refund Approval Note', 'VERIFY', 'No pending dues', 0, 6],
  ['TRADING_CLIENTS', 'KYC_DOCS', 'KYC Documents', 'VERIFY', 'Onboarding', 1, 1],
  ['TRADING_CLIENTS', 'TRADING_AGREEMENT', 'Trading Agreement/LOI', 'VERIFY', 'Legal basis', 1, 2],
  ['TRADING_CLIENTS', 'NOC', 'NOC (No Objection Certificate)', 'VERIFY', 'Bidding validity', 1, 3],
  ['TRADING_CLIENTS', 'AUTHORIZATION_LETTER', 'Authorization Letter (Signatory)', 'VERIFY', 'Authorized person', 1, 4],
  ['TRADING_CLIENTS', 'RISK_ASSESSMENT_NOTE', 'Risk Assessment Supporting Notes', 'RECORD', 'Internal reference', 0, 5],
  ['EXCHANGE_BIDS', 'EXCHANGE_RECEIPT', 'Exchange Acknowledgment/Receipt', 'RECORD', 'Bid submitted proof', 0, 1],
  ['EXCHANGE_BIDS', 'NO_BID_JUSTIFICATION', 'No-Bid Justification Note', 'RECORD', 'Regulatory', 0, 2],
  ['EXCHANGE_BIDS', 'BULK_UPLOAD_TEMPLATE', 'Bulk-Upload Excel Template', 'RECORD', 'Audit', 0, 3],
  ['BILATERAL', 'LOI', 'LOI (Letter of Intent)', 'VERIFY', 'Deal basis', 1, 1],
  ['BILATERAL', 'OPEN_ACCESS_APP', 'Open Access Application Copy', 'RECORD', 'Application filed', 0, 2],
  ['BILATERAL', 'GRID_APPROVAL', 'SLDC/RLDC/NLDC Approval Letter', 'VERIFY', 'Schedule gate', 1, 3],
  ['BILATERAL', 'SCHEDULE_CONFIRMATION', 'Schedule Confirmation Document', 'RECORD', 'Confirmed schedule', 0, 4],
  ['BILATERAL', 'CURTAILMENT_NOTICE', 'Curtailment Notice', 'RECORD', 'Billing adjustment', 0, 5],
  ['TRADING_BILLING', 'EXCHANGE_OBLIGATION', 'Exchange Obligation Report', 'RECORD', 'Recon source', 0, 1],
  ['TRADING_BILLING', 'CLEARING_SETTLEMENT', 'Clearing House Settlement Statement', 'VERIFY', 'Match exchange data', 1, 2],
  ['TRADING_BILLING', 'TDS_CERTIFICATE', 'TDS Certificate', 'RECORD', 'Tax compliance', 0, 3],
  ['TRADING_BILLING', 'E_INVOICE_IRN', 'E-Invoice IRN Acknowledgment', 'RECORD', 'Compliance', 0, 4],
  ['COMPLIANCE', 'FORM_4', 'Form-4 Regulatory Report', 'RECORD', 'Submission proof', 0, 1],
  ['COMPLIANCE', 'CERC_LICENSE', 'CERC Trading License Copy', 'VERIFY', 'License validity', 1, 2],
  ['COMPLIANCE', 'IT_COMPLIANCE', 'MeitY/CERT-In Compliance Certificates', 'RECORD', 'Infra compliance', 0, 3],
];

const DEFAULT_HOLIDAYS = [
  // 2026 National Gazetted Holidays
  { holiday_date: '2026-01-26', name: 'Republic Day', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Holiday' },
  { holiday_date: '2026-03-04', name: 'Holi', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-03-21', name: 'Id-ul-Fitr', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-04-03', name: 'Good Friday', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-04-14', name: 'Dr. B.R. Ambedkar Jayanti', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-04-21', name: 'Mahavir Jayanti', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-05-01', name: 'Buddha Purnima / May Day', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-05-28', name: 'Id-ul-Zuha (Bakrid)', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-06-27', name: 'Muharram', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-08-15', name: 'Independence Day', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Holiday' },
  { holiday_date: '2026-08-27', name: 'Milad-un-Nabi', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-10-02', name: 'Mahatma Gandhi Jayanti', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Holiday' },
  { holiday_date: '2026-10-20', name: 'Dussehra (Vijaya Dashami)', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-11-08', name: 'Diwali (Deepavali)', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-11-24', name: 'Guru Nanak Jayanti', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },
  { holiday_date: '2026-12-25', name: 'Christmas Day', scope: 'NATIONAL', state: null, holiday_type: 'PUBLIC', remarks: 'National Gazetted' },

  // State-specific Holidays (Himachal Pradesh, Punjab, Haryana, etc.)
  { holiday_date: '2026-01-25', name: 'Statehood Day', scope: 'STATE', state: 'Himachal Pradesh', holiday_type: 'PUBLIC', remarks: 'HP Statehood Day' },
  { holiday_date: '2026-03-05', name: 'Holi (State Extension)', scope: 'STATE', state: 'Himachal Pradesh', holiday_type: 'PUBLIC', remarks: 'HP State Gazetted' },
  { holiday_date: '2026-04-15', name: 'Himachal Day', scope: 'STATE', state: 'Himachal Pradesh', holiday_type: 'PUBLIC', remarks: 'HP State Day' },

  { holiday_date: '2026-03-23', name: 'Shaheedi Diwas (Bhagat Singh)', scope: 'STATE', state: 'Punjab', holiday_type: 'PUBLIC', remarks: 'Punjab State Holiday' },
  { holiday_date: '2026-04-13', name: 'Baisakhi', scope: 'STATE', state: 'Punjab', holiday_type: 'PUBLIC', remarks: 'Punjab State Gazetted' },
  { holiday_date: '2026-11-01', name: 'Punjab Day', scope: 'STATE', state: 'Punjab', holiday_type: 'PUBLIC', remarks: 'Punjab State Day' },

  { holiday_date: '2026-09-23', name: "Haryana Heroes' Martyrdom Day", scope: 'STATE', state: 'Haryana', holiday_type: 'PUBLIC', remarks: 'Haryana State Holiday' },
  { holiday_date: '2026-11-01', name: 'Haryana Day', scope: 'STATE', state: 'Haryana', holiday_type: 'PUBLIC', remarks: 'Haryana State Day' },

  { holiday_date: '2026-01-14', name: 'Makar Sankranti / Uttarayan', scope: 'STATE', state: 'Gujarat', holiday_type: 'PUBLIC', remarks: 'Gujarat State Gazetted' },
  { holiday_date: '2026-05-01', name: 'Gujarat Day', scope: 'STATE', state: 'Gujarat', holiday_type: 'PUBLIC', remarks: 'Gujarat State Day' },

  { holiday_date: '2026-02-19', name: 'Chhatrapati Shivaji Maharaj Jayanti', scope: 'STATE', state: 'Maharashtra', holiday_type: 'PUBLIC', remarks: 'Maharashtra State Gazetted' },
  { holiday_date: '2026-05-01', name: 'Maharashtra Day', scope: 'STATE', state: 'Maharashtra', holiday_type: 'PUBLIC', remarks: 'Maharashtra State Day' },

  { holiday_date: '2026-03-30', name: 'Rajasthan Day', scope: 'STATE', state: 'Rajasthan', holiday_type: 'PUBLIC', remarks: 'Rajasthan State Day' },
  { holiday_date: '2026-11-15', name: 'Chhath Puja', scope: 'STATE', state: 'Delhi', holiday_type: 'PUBLIC', remarks: 'Delhi State Gazetted' },
];

/**
 * Master parameters, held in memory because they are read on nearly every
 * calculation and change perhaps a few times a year.
 *
 * The cache used to expire five seconds after it was filled. That made the
 * platform's behaviour depend on the clock: a parameter changed at one moment
 * took effect immediately, and the same change a moment later did not take
 * effect until the window ran out. Every writer already announces its change
 * through invalidateParamCache — masters.js does it when a parameter is created
 * or edited, and ensureMasterDefaults does it after seeding — so the timer was
 * never what kept the cache honest, only what made it unpredictable.
 *
 * Now the cache lives until something says it is stale. Anything that writes to
 * system_parameters outside those paths — a migration, a fixture, a hand-run
 * UPDATE — has to call invalidateParamCache() itself.
 */
let cache = null;

export function invalidateParamCache() {
  cache = null;
}

function loadParamMap() {
  if (cache) return cache;
  const rows = db.prepare(`SELECT param_key, param_value, data_type FROM system_parameters WHERE is_active = 1`).all();
  cache = Object.fromEntries(rows.map((r) => [r.param_key, r]));
  return cache;
}

export function getParam(key, fallback = null) {
  try {
    const map = loadParamMap();
    const row = map[key];
    if (!row) return fallback;
    const v = row.param_value;
    if (row.data_type === 'NUMBER' || row.data_type === 'PERCENT') {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    }
    if (row.data_type === 'JSON') {
      try { return JSON.parse(v); } catch { return fallback; }
    }
    return v;
  } catch {
    return fallback;
  }
}

export function getParamNumber(key, fallback) {
  const v = getParam(key, fallback);
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The capacity factor to assume for a plant of this kind when nothing has been
 * measured yet — sizing a security requirement before the first bill, or
 * judging whether a filed generation figure is plausible.
 *
 * One definition, because there were three: energy validation read these masters
 * but matched project_type case-sensitively, so a contract recorded as "WIND"
 * fell through to the solar figure; and the payment-security engine ignored them
 * altogether in favour of a hardcoded 0.25.
 */
export function baselineCufFor(projectType) {
  const t = String(projectType || '').trim().toUpperCase();
  if (t === 'WIND') return getParamNumber('wind_base_cuf_pct', 30) / 100;
  if (t === 'HYDRO' || t === 'PSP') return getParamNumber('hydro_base_cuf_pct', 65) / 100;
  if (t === 'HYBRID' || t === 'FDRE') return getParamNumber('hybrid_base_cuf_pct', 25) / 100;
  return getParamNumber('solar_base_cuf_pct', 22) / 100;
}

/** Idempotent seed of defaults into master tables (safe on every boot). */
export function ensureMasterDefaults() {
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name);
  if (!tables.includes('system_parameters')) return;

  const insParam = db.prepare(`
    INSERT OR IGNORE INTO system_parameters (id, category, param_key, param_value, data_type, unit, description, effective_from, is_active)
    VALUES (@id, @category, @param_key, @param_value, @data_type, @unit, @description, date('now'), 1)
  `);
  for (const p of DEFAULT_PARAMS) {
    insParam.run({ id: newId('PRM'), ...p });
  }

  if (tables.includes('bank_master')) {
    const bankCount = db.prepare('SELECT COUNT(*) c FROM bank_master').get().c;
    if (bankCount === 0) {
      const insBank = db.prepare(`
        INSERT INTO bank_master (id, bank_name, ifsc_prefix, branch_name, city, swift_code, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `);
      for (const b of DEFAULT_BANKS) {
        insBank.run(newId('BNK'), b.bank_name, b.ifsc_prefix, b.branch_name, b.city, b.swift_code);
      }
    }
  }

  if (tables.includes('lookup_master')) {
    const insLookup = db.prepare(`
      INSERT OR IGNORE INTO lookup_master (id, category, code, label, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    for (const l of DEFAULT_LOOKUPS) {
      insLookup.run(newId('LKP'), l.category, l.code, l.label, l.sort_order);
    }
  }

  if (tables.includes('document_type_master')) {
    const insDoc = db.prepare(`
      INSERT OR IGNORE INTO document_type_master (id, module_name, code, label, category, reason, is_mandatory, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    for (const [module_name, code, label, category, reason, is_mandatory, sort_order] of DEFAULT_DOC_TYPES) {
      insDoc.run(newId('DTM'), module_name, code, label, category, reason, is_mandatory, sort_order);
    }
  }

  if (tables.includes('holidays')) {
    const insHol = db.prepare(`
      INSERT OR IGNORE INTO holidays (id, holiday_date, name, scope, state, holiday_type, remarks, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);
    for (const h of DEFAULT_HOLIDAYS) {
      insHol.run(newId('HOL'), h.holiday_date, h.name, h.scope, h.state, h.holiday_type, h.remarks);
    }
  }

  invalidateParamCache();
}

export { DEFAULT_PARAMS, DEFAULT_BANKS, DEFAULT_LOOKUPS, DEFAULT_DOC_TYPES, DEFAULT_HOLIDAYS };
