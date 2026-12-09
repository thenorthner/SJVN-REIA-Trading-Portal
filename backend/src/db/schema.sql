-- =====================================================================
-- SJVN Integrated Renewable Energy Commercial, Billing, Settlement and
-- Power Trading Management Platform -- Database Schema
-- =====================================================================

-- ---------------------------------------------------------------
-- Common / Platform-wide
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  -- A role an administrator made on the Role Powers screen is CUSTOM_<NAME>
  -- (custom_roles); every other role is one the code names.
  role TEXT NOT NULL CHECK (role GLOB 'CUSTOM_*' OR role IN (
    'IT_SUPER_ADMIN','REIA_ADMIN','TRADING_ADMIN','FINANCE_USER',
    'MANAGEMENT','SELLER_L1','SELLER_L2','SELLER_L3','BUYER_L1','BUYER_L2','BUYER_L3','COMPLIANCE_AUDITOR',
    -- A trading client's own logins. TRADING_CLIENT reads its account; the maker
    -- raises a request to the desk and the checker clears it, so what reaches
    -- SJVN has already been agreed inside the client's own office.
    'TRADING_CLIENT','TRADING_CLIENT_MAKER','TRADING_CLIENT_CHECKER',
    'COMMERCIAL_ADMIN','COMMERCIAL_USER','COMMERCIAL',
    'THERMAL_ADMIN','THERMAL_USER',
    -- REIA desk (Target #2): maker drafts, checker scrutinises, approver (HOD) sanctions.
    'REIA_MAKER','REIA_CHECKER','REIA_APPROVER',
    'SJVN_ADMIN', 'SELLER', 'BUYER', 'REIA_USER', 'TRADING_USER' -- Legacy roles preserved for existing data (REIA_USER/REIA_ADMIN are read as REIA_MAKER/REIA_CHECKER)
  )),
  linked_entity_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Internal bookkeeping the platform keeps about itself: which one-time
-- migrations have run, and anything else that is state rather than data. Not
-- business configuration — that is master_params, which people edit.
CREATE TABLE IF NOT EXISTS platform_meta (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  trace_id TEXT,
  session_id TEXT,
  ip_address TEXT,
  user_id TEXT,
  user_name TEXT,
  user_role TEXT,
  action TEXT NOT NULL,
  module TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  before_value TEXT,
  after_value TEXT,
  reason TEXT,
  details TEXT,
  prev_hash TEXT,
  curr_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  role TEXT,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  link TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Per-channel delivery attempts for a notification (email / SMS). One in-app
-- notification can fan out to several rows here — the proof of what was sent,
-- to whom, and whether it succeeded, plus the retry state.
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY,
  notification_id TEXT REFERENCES notifications(id),
  event TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL','SMS')),
  recipient_name TEXT,
  address TEXT NOT NULL,
  subject TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENT','FAILED','SKIPPED')),
  provider TEXT,
  provider_ref TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_notif_deliveries_status ON notification_deliveries(status, channel);

-- Admin-authored "flash" messages pinned on the Notification Board.
CREATE TABLE IF NOT EXISTS broadcast_messages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','WARNING','CRITICAL')),
  audience TEXT NOT NULL DEFAULT 'ALL',
  is_active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  created_by TEXT,
  created_by_name TEXT,
  removed_at TEXT,                       -- when it was taken off the board by hand
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The notification board's memory. An alert on the board is a live figure —
-- "4 invoices overdue" — and leaves no trace once it clears. Each row here is
-- one stretch of an alert being on a board, from first shown to cleared, so
-- what the board said last month can still be read.
CREATE TABLE IF NOT EXISTS board_alert_episodes (
  id TEXT PRIMARY KEY,
  scope_key TEXT NOT NULL,               -- whose board: INTERNAL, SELLER:<entity id>, BUYER:<entity id>
  alert_key TEXT NOT NULL,
  category TEXT,
  grp TEXT,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  link TEXT,
  peak_count INTEGER NOT NULL DEFAULT 0,
  last_count INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT                       -- null while it is still on the board
);
CREATE INDEX IF NOT EXISTS idx_board_episodes_scope ON board_alert_episodes (scope_key, resolved_at);

-- "Seen it." One person standing an alert or a pinned message down on their
-- own board. For an alert it holds for the episode and count it was given at.
CREATE TABLE IF NOT EXISTS board_acknowledgements (
  user_id TEXT NOT NULL REFERENCES users(id),
  item_kind TEXT NOT NULL CHECK (item_kind IN ('ALERT','BROADCAST')),
  item_key TEXT NOT NULL,
  episode_id TEXT,
  acked_count INTEGER,
  acked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item_kind, item_key)
);

-- Which board alerts a person also wants by email or SMS: the least severe
-- level worth sending, or NONE.
CREATE TABLE IF NOT EXISTS board_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  email_min TEXT NOT NULL DEFAULT 'NONE' CHECK (email_min IN ('NONE','CRITICAL','WARNING','INFO')),
  sms_min TEXT NOT NULL DEFAULT 'NONE' CHECK (sms_min IN ('NONE','CRITICAL','WARNING','INFO')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS communication_logs (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  body_html TEXT NOT NULL,
  sender_id TEXT REFERENCES users(id),
  target_groups TEXT,
  channels TEXT,
  attachment_paths TEXT,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_hidden_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  message_id TEXT NOT NULL,
  hidden_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL,
  van TEXT NOT NULL,
  utr_no TEXT NOT NULL,
  amount REAL NOT NULL,
  transaction_date TEXT NOT NULL DEFAULT (datetime('now')),
  recon_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (recon_status IN ('MATCHED', 'PENDING', 'UNRECONCILED')),
  sap_sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sap_sync_status IN ('SYNCED', 'PENDING', 'FAILED')),
  sap_voucher_no TEXT,
  client_id TEXT,   -- trading client the receipt was credited to (NULL while unmatched)
  applied_at TEXT,  -- when it was credited; set once, so a receipt cannot be credited twice
  created_by TEXT
);


CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities(id),
  contract_id TEXT REFERENCES contracts(id),
  document_type TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('VERIFY', 'RECORD')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  version_number INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('DRAFT', 'PENDING', 'VERIFIED', 'REJECTED', 'NOT_REQUIRED')),
  verification_notes TEXT,
  verified_by TEXT REFERENCES users(id),
  verified_at TEXT,
  expiry_date TEXT,
  rejection_code TEXT,                   -- why it was sent back, from a fixed list; the words are in verification_notes
  file_hash TEXT,                        -- sha-256 of the file, to know the same file when it comes round again
  extracted_json TEXT,                   -- the PAN / GSTIN read from the file, and how they compare with the company record
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(document_id, version_number)
);

-- SJVN asking a company for a document. It closes itself when a document of
-- that type is uploaded for the company.
CREATE TABLE IF NOT EXISTS document_requests (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  document_type TEXT NOT NULL,
  note TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','FULFILLED','CANCELLED')),
  fulfilled_version_id TEXT,
  requested_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_document_requests_entity ON document_requests (entity_id, status);

CREATE TABLE IF NOT EXISTS price_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  product TEXT NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN ('ABOVE','BELOW')),
  threshold_price REAL NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------
-- 3A. REIA Billing, Contract and Settlement Management
-- ---------------------------------------------------------------

-- Stakeholder Onboarding & Registration (Sellers / Buyers)
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  parent_entity_id TEXT REFERENCES entities(id), -- Hierarchy: Parent/Group vs SPV/Project
  entity_type TEXT NOT NULL CHECK (entity_type IN ('SELLER','BUYER')),
  -- SJVN's own station (Nathpa Jhakri, Rampur): sells here, but is not a
  -- developer, so developer KYC does not apply (decided 17-Oct-2026).
  is_sjvn_own INTEGER NOT NULL DEFAULT 0,
  requested_by_user_id TEXT,  -- the counterparty login that put this company forward, if any
  onboarded_by_user_id TEXT,  -- the login that onboarded it; may not approve it (four-eyes)
  category TEXT NOT NULL, -- RE Generator / DISCOM / C&I / Other
  name TEXT NOT NULL,
  -- Short trading code used inside invoice numbers (GACL rather than GUJARAT).
  -- Derived from the name when absent, so it only needs setting where the
  -- obvious first word is not what the desk calls the counterparty.
  short_code TEXT,
  pan_no TEXT,
  gst_no TEXT,
  cin TEXT,
  credit_rating TEXT,
  is_blacklisted INTEGER NOT NULL DEFAULT 0,
  blacklist_reason TEXT,
  blacklisted_by TEXT,
  blacklisted_at TEXT,
  verticals TEXT NOT NULL DEFAULT 'REIA', -- REIA / HYDRO / THERMAL, comma-separated
  capacity_mw REAL,
  technology TEXT, -- Solar / Wind / Hybrid / FDRE / Peak Power / PSP / Storage
  contracted_capacity_mw REAL,
  psa_tariff REAL,
  supply_criteria TEXT, -- Buyer: Criteria for Supply of Power (RTC / Peak / etc.)
  address TEXT,
  organization_details TEXT,
  regulatory_approvals TEXT,
  bank_name TEXT,
  account_no TEXT,
  ifsc_code TEXT,
  branch_address TEXT,
  bank_details TEXT,
  is_penny_drop_verified INTEGER NOT NULL DEFAULT 0,
  invoice_template_json TEXT,
  logo_url TEXT,
  signature_url TEXT,
  signatory_name TEXT,
  signatory_designation TEXT,
  corporate_email TEXT,
  corporate_phone TEXT,
  corporate_website TEXT,
  tan_no TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS entity_contacts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  contact_type TEXT NOT NULL CHECK (contact_type IN ('COMMERCIAL','TECHNICAL','DISPUTE','EMERGENCY')),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS entity_documents (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  doc_type TEXT NOT NULL,
  url TEXT NOT NULL,
  validity_end TEXT,
  alert_sent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS entity_audit (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  field_changed TEXT,
  old_value TEXT,
  new_value TEXT,
  changed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Contract Management (PPA / PSA)
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  contract_no TEXT NOT NULL,
  contract_type TEXT NOT NULL CHECK (contract_type IN ('PPA','PSA')),
  seller_id TEXT REFERENCES entities(id),
  buyer_id TEXT REFERENCES entities(id),
  project_type TEXT NOT NULL, -- Solar/Wind/Hybrid/FDRE/PeakPower/PSP/Storage
  capacity_mw REAL NOT NULL,
  commissioned_capacity_mw REAL NOT NULL DEFAULT 0,
  cod_date TEXT,
  tariff_type TEXT NOT NULL DEFAULT 'FLAT' CHECK (tariff_type IN ('FLAT','ESCALATING','TWO_PART','SLAB')),
  tariff_per_unit REAL NOT NULL,
  tariff_structure_json TEXT,
  tenure_start TEXT NOT NULL,
  tenure_end TEXT NOT NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (billing_cycle IN ('DAILY','WEEKLY','MONTHLY','CUSTOM')),
  payment_terms TEXT,
  emd_amount REAL,
  pbg_amount REAL,
  pbg_type TEXT, -- BG / ISB / POI
  pbg_expiry TEXT,
  rebate_rule TEXT,        -- human-readable string, auto-generated from the structured fields below
  lps_rule TEXT,           -- human-readable string, auto-generated
  payment_security_type TEXT,
  -- Structured, machine-readable billing rules (these actually drive the calc engine)
  payment_terms_days INTEGER,          -- due date = bill date + this many days
  rebate_pct REAL,                     -- early-payment rebate %
  rebate_days INTEGER,                 -- paid within this many days of the reference date
  rebate_basis TEXT DEFAULT 'BILL_DATE', -- BILL_DATE | DUE_DATE (reference for rebate window)
  lps_annual_pct REAL,                 -- Late Payment Surcharge, % per annum
  lps_grace_days INTEGER DEFAULT 0,    -- no LPS until this many days past due
  trading_margin_per_mwh REAL, -- PSA-specific SJVN trading margin override (₹/MWh); NULL = use global default
  -- Hydro/CERC Specific Parameters
  normative_aux REAL, -- e.g. 1.2
  free_energy_home_state REAL, -- e.g. 12.0
  capacity_charges_total REAL, -- legacy monthly AFC/12 (fallback when annual_afc null)
  annual_afc REAL, -- CERC Annual Fixed Charges (₹)
  annual_design_energy_mwh REAL, -- Annual Design Energy DE (MWh)
  napaf_percent REAL, -- Normative Annual Plant Availability Factor % (e.g. 87)
  -- Rs/kWh beyond the annual saleable design energy (A13). Not assumed equal
  -- to the main ECR: NJHPS prices both the same, Rampur does not.
  ecr_excess_rate REAL,
  transmission_charge_per_mwh REAL, -- ₹/MWh wheeling/transmission if applicable
  min_cuf_percent REAL,
  cuf_shortfall_comp_pct REAL,
  banking_cycle_basis TEXT,  -- MONTHLY | SEASONAL | ANNUAL; null = master banking_cycle_basis
  verification_window_days INTEGER,  -- V2: days SJVN has to verify a developer bill under this PPA (null = master)
  on_hold INTEGER NOT NULL DEFAULT 0,  -- CC4: held by hand (a serious breach holds it automatically)
  hold_reason TEXT,
  hold_set_by TEXT,
  hold_set_at TEXT,
  -- A peak-power or FDRE PSA buys energy when the system needs it, so it states
  -- a peak window and the availability the project must hold inside it. Null on
  -- a contract with no peak obligation, which is most of them.
  peak_window_start TEXT,                -- HH:MM
  peak_window_end TEXT,                  -- HH:MM, may cross midnight
  min_peak_availability_percent REAL,
  peak_penalty_per_mwh REAL, -- Guaranteed / contractual min CUF % (Solar/Wind/Hybrid); NULL = master default
  version INTEGER NOT NULL DEFAULT 1,
  parent_contract_id TEXT,
  termination_reason TEXT,
  termination_date TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT','UNDER_NEGOTIATION','SIGNED','PENDING_REGULATORY_APPROVAL',
    'ACTIVE','NEARING_EXPIRY','EXPIRED','RENEWED','TERMINATED','CLOSED','AMENDED'
  )),
  remarks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(contract_no, version)
);

CREATE TABLE IF NOT EXISTS contract_projects (
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  project_entity_id TEXT NOT NULL REFERENCES entities(id),
  allocated_capacity_mw REAL NOT NULL,
  PRIMARY KEY (contract_id, project_entity_id)
);

CREATE TABLE IF NOT EXISTS contract_amendments (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  version INTEGER NOT NULL,
  changed_fields_json TEXT NOT NULL,
  approved_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What a project owes by when: financial closure, SCOD, COD. The counterparty
-- reports one achieved (reported_*); it is achieved once SJVN confirms it.
-- original_due_date is the date first agreed, kept when an extension moves due_date.
CREATE TABLE IF NOT EXISTS contract_milestones (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  milestone_type TEXT NOT NULL,
  label TEXT NOT NULL,
  due_date TEXT,
  original_due_date TEXT,
  achieved_date TEXT,
  reported_date TEXT,
  reported_note TEXT,
  reported_by TEXT REFERENCES users(id),
  reported_at TEXT,
  confirmed_by TEXT REFERENCES users(id),
  remarks TEXT,
  sort_order INTEGER NOT NULL DEFAULT 50,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_milestones_contract ON contract_milestones (contract_id);

-- The counterparty asking SJVN for something under a contract: more time on a
-- milestone, an amendment, a renewed guarantee to be taken on record.
CREATE TABLE IF NOT EXISTS contract_requests (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  request_type TEXT NOT NULL CHECK (request_type IN ('MILESTONE_EXTENSION','AMENDMENT','PBG_RENEWAL','OTHER')),
  ground TEXT NOT NULL DEFAULT 'OTHER',
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  milestone_id TEXT REFERENCES contract_milestones(id),
  requested_date TEXT,                   -- the new milestone date, or the renewed guarantee's expiry
  approved_date TEXT,                    -- what SJVN granted, which may differ from what was asked
  amount REAL,
  bank TEXT,
  attachment_version_id TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN')),
  decision_note TEXT,
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  raised_by TEXT REFERENCES users(id),
  raised_by_side TEXT NOT NULL CHECK (raised_by_side IN ('SELLER','BUYER')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_requests_contract ON contract_requests (contract_id, status);

-- Formal notices under a contract, either way. Written once and never edited;
-- a reply is a notice of its own that points at the one it answers.
CREATE TABLE IF NOT EXISTS contract_notices (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  notice_no TEXT NOT NULL,
  notice_type TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  event_date TEXT,
  response_due TEXT,
  attachment_version_id TEXT,
  parent_notice_id TEXT REFERENCES contract_notices(id),
  sent_by TEXT REFERENCES users(id),
  sent_by_side TEXT NOT NULL CHECK (sent_by_side IN ('SJVN','SELLER','BUYER')),
  counterparty_side TEXT NOT NULL CHECK (counterparty_side IN ('SELLER','BUYER')),  -- whose correspondence with SJVN this is
  acknowledged_at TEXT,
  acknowledged_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_notices_contract ON contract_notices (contract_id);

-- CERC Average Monthly Frequency Response Performance (Beta β)
-- Certified by RPC (~1 month late). Not computed by SJVN — stored & applied.
CREATE TABLE IF NOT EXISTS station_beta (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  period_month TEXT NOT NULL, -- YYYY-MM (billing month the β applies to)
  beta_value REAL NOT NULL CHECK (beta_value >= 0 AND beta_value <= 1),
  station_code TEXT, -- e.g. NJHPS
  station_name TEXT, -- e.g. NATHPA JHAKRI
  source TEXT NOT NULL DEFAULT 'NRPC', -- NRPC / NRLDC / SLDC / MANUAL
  certified_on TEXT, -- date RPC certified
  document_id TEXT REFERENCES documents(id),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(contract_id, period_month)
);

-- Energy Data Accounting & Validation
-- deemed_generation_mwh: energy the seller was ready to deliver but the buyer or
-- the grid could not take. Under most PPAs the seller is paid for it as though it
-- had flowed, so it is recorded and billed separately from energy that actually
-- did — a bill that merges the two cannot be told apart afterwards.
CREATE TABLE IF NOT EXISTS energy_data (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  period_month TEXT NOT NULL, -- YYYY-MM
  data_type TEXT NOT NULL CHECK (data_type IN ('PROVISIONAL','FINAL')),
  source TEXT NOT NULL DEFAULT 'MANUAL', -- MANUAL / REA / RLDC / SLDC / JMR
  energy_mwh REAL NOT NULL,
  cuf_percent REAL,
  availability_percent REAL,
  -- Availability inside the contract's peak window, as the regional energy
  -- account or the JMR reports it. Monthly, like everything else here.
  peak_availability_percent REAL,
  -- Home-state free power as the REA's table D2 accounts it (hydro stations).
  free_energy_mwh REAL,
  curtailment_hours REAL,  -- G2: certified curtailment / backing-down hours, off the possible energy for CUF
  curtailment_ref TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','VALIDATED','LOCKED','DISPUTED')),
  deviation_notes TEXT,
  billing_family_ref TEXT, -- BFR/{contract}/{YYYY-MM}/{S2S|S2B} — provisional↔final trail key
  supersedes_energy_id TEXT, -- FINAL row points at provisional energy for same period
  -- The document the figure was taken from: the signed JMR, or the REA copy.
  source_version_id TEXT,
  -- What the counterparty said to the figure. An acceptance is both sides'
  -- agreement on record before the bill; an objection carries the figure they
  -- hold, and SJVN's answer to it.
  response_status TEXT CHECK (response_status IS NULL OR response_status IN ('ACCEPTED','OBJECTED')),
  response_note TEXT,
  claimed_mwh REAL,
  response_version_id TEXT,
  response_by TEXT,
  response_at TEXT,
  objection_outcome TEXT CHECK (objection_outcome IS NULL OR objection_outcome IN ('UPHELD','REJECTED')),
  objection_resolution TEXT,
  objection_resolved_by TEXT,
  objection_resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A month's energy by 15-minute block: what was scheduled and what was
-- injected, 96 blocks to the day. Loaded by SJVN from the SLDC/RLDC block
-- statement; the monthly figure in energy_data is what is billed.
CREATE TABLE IF NOT EXISTS energy_blocks (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  period_month TEXT NOT NULL,
  block_date TEXT NOT NULL,
  block_no INTEGER NOT NULL CHECK (block_no BETWEEN 1 AND 96),
  scheduled_mwh REAL,
  actual_mwh REAL,
  source_file TEXT,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, block_date, block_no)
);
CREATE INDEX IF NOT EXISTS idx_energy_blocks_period ON energy_blocks (contract_id, period_month);

-- Stakeholder regulatory approval checklist (replaces free-text "Passed")
CREATE TABLE IF NOT EXISTS entity_regulatory_approvals (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  approval_code TEXT NOT NULL,
  label TEXT NOT NULL,
  is_mandatory INTEGER NOT NULL DEFAULT 1,
  applies_to TEXT NOT NULL DEFAULT 'BOTH',
  doc_type TEXT,
  status TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (status IN (
    'NOT_STARTED','NOT_APPLICABLE','SUBMITTED','VERIFIED','EXPIRED','REJECTED'
  )),
  reference_no TEXT,
  issued_by TEXT,
  issued_on TEXT,
  valid_until TEXT,
  notes TEXT,
  document_id TEXT,
  verified_by TEXT,
  verified_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(entity_id, approval_code)
);

-- Billing & Invoicing
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  invoice_type TEXT NOT NULL CHECK (invoice_type IN ('PROVISIONAL','FINAL','SUPPLEMENTARY','ARREAR')),
  direction TEXT NOT NULL CHECK (direction IN ('SELLER_TO_SJVN','SJVN_TO_BUYER')),
  billing_period TEXT NOT NULL, -- YYYY-MM
  energy_mwh REAL NOT NULL,
  tariff_per_unit REAL NOT NULL,
  energy_charges REAL NOT NULL,
  capacity_charges REAL DEFAULT 0,
  incentive_charges REAL DEFAULT 0,
  free_power_deduction REAL DEFAULT 0,
  nrldc_fees REAL DEFAULT 0,
  transmission_charges REAL NOT NULL DEFAULT 0,
  -- Deemed generation billed on this invoice, kept apart from delivered energy
  -- so the two are never indistinguishable on the bill or in a later audit.
  deemed_energy_mwh REAL NOT NULL DEFAULT 0,
  deemed_charges REAL NOT NULL DEFAULT 0,
  -- Pass-through "other charges" (transmission / RLDC-SLDC / CTU-STU / open access
  -- / scheduling) as an array of {code,label,amount}. Rebate is NOT allowed on these.
  other_charges_json TEXT,
  total_amount REAL NOT NULL,
  invoice_breakdown_json TEXT, -- detailed line-by-line math
  lps REAL NOT NULL DEFAULT 0,
  rebate REAL NOT NULL DEFAULT 0,
  penalty REAL NOT NULL DEFAULT 0,
  trading_margin REAL NOT NULL DEFAULT 0,
  taxes REAL NOT NULL DEFAULT 0,
  other_adjustments REAL NOT NULL DEFAULT 0,
  -- What the seller says its other adjustment is for.
  adjustment_remarks TEXT,
  -- Where the bill stood before a dispute turned it DISPUTED, to go back to.
  status_before_dispute TEXT,
  disputed_amount REAL NOT NULL DEFAULT 0,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT','PENDING_L2','SUBMITTED','UNDER_APPROVAL','APPROVED','REJECTED',
    'SENT','DISPUTED','PARTIALLY_PAID','PAID','CANCELLED'
  )),
  version INTEGER NOT NULL DEFAULT 1,
  parent_invoice_id TEXT, -- provisional→final true-up, or dispute supplementary credit
  billing_family_ref TEXT, -- same BFR as energy for this contract/period/direction
  energy_data_id TEXT, -- energy_data row used to compute this invoice
  cancel_reason TEXT,
  cancelled_at TEXT,
  cancelled_by TEXT,
  validation_status TEXT CHECK (validation_status IS NULL OR validation_status IN (
    'PENDING','MATCHED','PARTIAL','MISMATCH','WAIVED','NO_COUNTERPART'
  )),
  validation_json TEXT,
  validated_at TEXT,
  validated_by TEXT,
  verification_status TEXT CHECK (verification_status IS NULL OR verification_status IN (
    'PENDING','IN_PROGRESS','VERIFIED','FAILED'
  )),
  verification_json TEXT,
  verified_at TEXT,
  verified_by TEXT,
  verified_by_id TEXT,
  lps_invoiced REAL NOT NULL DEFAULT 0,  -- surcharge already demanded on separate LPS bills (PM5)
  -- The e-invoice as registered on the GST invoice portal, as the seller gave it,
  -- and how it compares with this bill.
  irn TEXT,
  irn_ack_no TEXT,
  irn_ack_date TEXT,
  irn_signed_qr TEXT,
  irn_checks_json TEXT,
  irn_recorded_by TEXT,
  irn_recorded_at TEXT,
  -- The invoice PDF as the seller signed it, and what its signature says of itself.
  signed_version_id TEXT,
  signed_info_json TEXT,
  -- The signed paper: how it was sent, and when SJVN received it.
  hardcopy_courier TEXT,
  hardcopy_docket_no TEXT,
  hardcopy_dispatched_on TEXT,
  hardcopy_received_on TEXT,
  hardcopy_received_by TEXT,
  hardcopy_note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Invoice email / SMS delivery audit (Send to Buyer / Seller)
CREATE TABLE IF NOT EXISTS invoice_deliveries (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL','SMS','PORTAL')),
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SENT','FAILED','SIMULATED')),
  mode TEXT, -- SMTP | FILE_OUTBOX | NONE
  detail_json TEXT,
  sent_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_approvals (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  level INTEGER NOT NULL,
  approver_name TEXT,
  -- Who decided the level, as an id: a name cannot tell two people apart.
  approver_id TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  comments TEXT,
  acted_at TEXT
);

-- Power diversion on buyer default (PSA Art. 6.6): if a DISCOM defaults / does
-- not requisition, SJVN diverts the power to a third party (power exchange). Net
-- gain = sale − expenses; recovery is adjusted against the buyer's outstanding,
-- and any deficit is made good by the buyer.
CREATE TABLE IF NOT EXISTS power_diversions (
  id TEXT PRIMARY KEY,
  diversion_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  buyer_id TEXT REFERENCES entities(id),
  period_month TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'PAYMENT_DEFAULT' CHECK (reason IN ('PAYMENT_DEFAULT','NON_REQUISITION')),
  quantum_mwh REAL NOT NULL DEFAULT 0,
  exchange_platform TEXT,               -- IEX / PXIL
  sale_rate_per_mwh REAL NOT NULL DEFAULT 0,
  sale_amount REAL NOT NULL DEFAULT 0,  -- quantum × rate
  expenses REAL NOT NULL DEFAULT 0,     -- energy + transmission + incidental
  net_gain REAL NOT NULL DEFAULT 0,     -- sale − expenses (+ gain / − deficit)
  status TEXT NOT NULL DEFAULT 'RECORDED' CHECK (status IN ('RECORDED','RECOVERED','CANCELLED')),
  applied_amount REAL NOT NULL DEFAULT 0,
  advance_id TEXT,        -- surplus beyond the dues, held as the buyer's advance
  deficit_note_id TEXT,   -- debit note drafted for a sale below costs
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Debit / Credit Notes — first-class adjustment documents against an invoice,
-- typically for final/amended REA true-ups, change-in-law, transmission or LPS
-- (PSA Art. 6.1.4). DEBIT increases the invoice's net amount (counterparty owes
-- more); CREDIT decreases it. Issuing applies the signed amount to the invoice's
-- other_adjustments + total_amount; cancelling reverses it.
CREATE TABLE IF NOT EXISTS debit_credit_notes (
  id TEXT PRIMARY KEY,
  note_no TEXT UNIQUE NOT NULL,
  note_type TEXT NOT NULL CHECK (note_type IN ('DEBIT','CREDIT')),
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  contract_id TEXT REFERENCES contracts(id),
  period_month TEXT,
  reason_code TEXT NOT NULL DEFAULT 'REVISED_REA' CHECK (reason_code IN
    ('REVISED_REA','CHANGE_IN_LAW','TRANSMISSION_CHARGES','LPS','COMPENSATION_EVENT',
     'LIQUIDATED_DAMAGES','SCHEDULE_SHORTFALL_PURCHASE','SCHEDULE_EXCESS_RETURN','OTHER')),
  amount REAL NOT NULL,                 -- total = taxable + tax; always positive, sign from note_type
  taxable_amount REAL,                  -- value before tax
  tax_amount REAL NOT NULL DEFAULT 0,   -- GST / tax on the note, if any
  tax_label TEXT,                       -- e.g. 'IGST 18%'
  reason TEXT,
  -- DRAFT until a second person approves it; only then does it touch money.
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ISSUED','SETTLED','CANCELLED','REJECTED')),
  -- LEGACY notes (before 23-Sep-2026) were folded into the invoice's total.
  -- V2 notes are documents of their own: a debit note is its own supplementary
  -- invoice (supp_invoice_id), a credit note is applied to the bill as a
  -- deduction (applied_amount), and the invoice as issued is never rewritten.
  model TEXT NOT NULL DEFAULT 'V2' CHECK (model IN ('LEGACY','V2')),
  supp_invoice_id TEXT REFERENCES invoices(id),
  applied_amount REAL NOT NULL DEFAULT 0,
  due_date TEXT,
  issued_date TEXT,
  settled_date TEXT,
  created_by TEXT,
  created_by_id TEXT,
  source_kind TEXT,   -- what drafted it: RECON_EXCEPTION | CUF_SHORTFALL | VERIFICATION_LD (note engine)
  source_ref TEXT,
  approved_by TEXT,
  approved_by_id TEXT,
  approved_at TEXT,
  rejected_reason TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Deviation Settlement Account (DSM) — weekly grid deviation charges/credits.
-- Data (schedule vs actual, deviation amount) is provided by NRPC, entered
-- per plant per week. Net = deviation_mwh × rate; positive = recoverable from
-- beneficiary, negative = payable by SJVN.
CREATE TABLE IF NOT EXISTS deviation_settlements (
  id TEXT PRIMARY KEY,
  dsm_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  plant_code TEXT,          -- NJHPS=001, RHPS=002
  plant_name TEXT,
  period_month TEXT NOT NULL,   -- YYYY-MM
  week_no INTEGER NOT NULL,
  week_date TEXT,               -- week start/ref date from NRPC statement
  entry_type TEXT NOT NULL DEFAULT 'PRIMARY' CHECK (entry_type IN ('PRIMARY','REVISED')),
  scheduled_mwh REAL NOT NULL DEFAULT 0,
  actual_mwh REAL NOT NULL DEFAULT 0,
  deviation_mwh REAL NOT NULL DEFAULT 0,       -- actual - scheduled
  deviation_rate REAL NOT NULL DEFAULT 0,      -- ₹/MWh (DSM rate as per NRPC)
  deviation_amount REAL NOT NULL DEFAULT 0,    -- net; + recoverable / - payable
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','CALCULATED','SUBMITTED','DISPATCHED','CANCELLED')),
  invoice_no TEXT,             -- linked bill number on dispatch
  invoice_id TEXT REFERENCES invoices(id),  -- REIA supplementary invoice created on dispatch
  dispatch_date TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(contract_id, period_month, week_no, entry_type)
);

CREATE TABLE IF NOT EXISTS invoice_mapping (
  buyer_invoice_id TEXT NOT NULL REFERENCES invoices(id),
  seller_invoice_id TEXT NOT NULL REFERENCES invoices(id),
  PRIMARY KEY (buyer_invoice_id, seller_invoice_id)
);

-- Payment Security (live risk-control: revolving LC, BG, corpus, waterfall)
CREATE TABLE IF NOT EXISTS payment_security (
  id TEXT PRIMARY KEY,
  instrument_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  entity_id TEXT,
  mechanism_type TEXT NOT NULL CHECK (mechanism_type IN (
    'LC','BANK_GUARANTEE','CORPUS_FUND','PAYMENT_SECURITY_FUND','OTHER'
  )),
  bg_subtype TEXT CHECK (bg_subtype IS NULL OR bg_subtype IN ('EMD','PBG','OTHER_BG')),
  is_revolving INTEGER NOT NULL DEFAULT 0,
  limit_amount REAL NOT NULL,
  utilized_amount REAL NOT NULL DEFAULT 0,
  available_amount REAL NOT NULL DEFAULT 0,
  required_amount REAL NOT NULL DEFAULT 0,
  waterfall_priority INTEGER NOT NULL DEFAULT 100,
  issuing_bank TEXT,
  beneficiary TEXT,
  bank_confirmation_ref TEXT,
  verified_at TEXT,
  verified_by TEXT,
  validity_start TEXT,
  validity_end TEXT,
  renewal_status TEXT DEFAULT 'NONE',
  invocation_status TEXT DEFAULT 'NONE',
  claim_deadline TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN (
    'DRAFT','ACTIVE','PARTIALLY_UTILIZED','INVOKED','EXPIRED','RENEWED',
    'RELEASE_PENDING','RELEASED','CLOSED'
  )),
  remarks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_requirements (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  mechanism_type TEXT NOT NULL,
  bg_subtype TEXT,
  min_amount REAL NOT NULL DEFAULT 0,
  months_cover REAL NOT NULL DEFAULT 1,
  validity_rule TEXT,
  waterfall_priority INTEGER NOT NULL DEFAULT 100,
  is_revolving INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  payment_security_id TEXT REFERENCES payment_security(id),
  contract_id TEXT,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_invocations (
  id TEXT PRIMARY KEY,
  invocation_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  payment_security_id TEXT REFERENCES payment_security(id),
  amount REAL NOT NULL,
  invoice_ids TEXT,
  status TEXT NOT NULL DEFAULT 'ELIGIBLE' CHECK (status IN (
    'ELIGIBLE','NOTICE_ISSUED','CLAIMED','FUNDS_RECEIVED','REJECTED'
  )),
  demand_letter_json TEXT,
  waterfall_used TEXT,
  notes TEXT,
  -- S2: the claim lodged with the bank, the window it has to answer in, and
  -- its answer (the refusal or settlement letter).
  claim_submitted_on TEXT,
  claim_reference TEXT,
  bank_response_due TEXT,
  bank_responded_on TEXT,
  bank_late_alerted_at TEXT,
  outcome_letter_file TEXT,
  outcome_letter_name TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_alerts (
  id TEXT PRIMARY KEY,
  payment_security_id TEXT,
  contract_id TEXT,
  alert_type TEXT NOT NULL,
  days_before INTEGER,
  sent_to TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_releases (
  id TEXT PRIMARY KEY,
  payment_security_id TEXT NOT NULL REFERENCES payment_security(id),
  contract_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','RELEASED')),
  checklist_no_dues INTEGER NOT NULL DEFAULT 0,
  checklist_no_disputes INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  requested_by TEXT,
  requested_by_id TEXT,         -- who asked never decides the release (31-Oct-2026)
  acted_by TEXT,
  acted_at TEXT,
  decision_note TEXT,
  finance_signoff_at TEXT,      -- S5: Finance signs off before the desk releases
  finance_signoff_by TEXT,
  finance_signoff_by_id TEXT,
  finance_signoff_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A change the bank made to an instrument after issue: validity extended, value
-- raised or cut. Submitted by the counterparty, taken on record by SJVN. seq is
-- given only once it is accepted, so the chain reads Original -> 1 -> 2.
CREATE TABLE IF NOT EXISTS security_amendments (
  id TEXT PRIMARY KEY,
  payment_security_id TEXT NOT NULL REFERENCES payment_security(id),
  contract_id TEXT NOT NULL,
  seq INTEGER,
  amendment_ref TEXT,
  amendment_date TEXT,
  old_limit REAL,
  new_limit REAL,
  old_validity_end TEXT,
  new_validity_end TEXT,
  old_claim_deadline TEXT,
  new_claim_deadline TEXT,
  reason TEXT,
  document_version_id TEXT,
  sfms_message_type TEXT,
  sfms_date TEXT,
  sfms_reference TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED','WITHDRAWN')),
  decision_note TEXT,
  raised_by TEXT,
  raised_by_name TEXT,
  raised_by_side TEXT,
  decided_by TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_security_amendments_ps ON security_amendments(payment_security_id);

-- The other direction: a letter of credit SJVN opens in the seller's favour as
-- payment security under a PPA. Kept apart from payment_security, which is cover
-- SJVN holds, so that none of this is ever counted as SJVN's own security.
CREATE TABLE IF NOT EXISTS sjvn_lcs (
  id TEXT PRIMARY KEY,
  lc_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  entity_id TEXT,
  issuing_bank TEXT,
  issuing_branch TEXT,
  advising_bank TEXT,
  is_revolving INTEGER NOT NULL DEFAULT 1,
  amount REAL NOT NULL,
  utilized_amount REAL NOT NULL DEFAULT 0,
  issue_date TEXT,
  validity_end TEXT,
  sfms_message_type TEXT,
  sfms_date TEXT,
  sfms_reference TEXT,
  document_version_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CLOSED')),
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sjvn_lc_events (
  id TEXT PRIMARY KEY,
  lc_id TEXT NOT NULL REFERENCES sjvn_lcs(id),
  event_type TEXT NOT NULL,
  details TEXT,
  actor_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_adequacy_overrides (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  valid_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount REAL NOT NULL,
  payment_date TEXT NOT NULL,
  mode TEXT,
  reference TEXT,
  deduction REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  -- For generator (developer) pay-outs: where the money came from.
  release_source TEXT CHECK (release_source IN ('DISCOM_REALIZATION','OWN_FUND','PAYMENT_SECURITY_FUND')),
  -- What `deduction` is made of, and the rebate this payment earned, so a
  -- payment advice can say why the cash is less than the bill settled.
  tds_amount REAL,
  tds_section TEXT,
  deduction_note TEXT,
  rebate_amount REAL,
  -- How much of this payment went to late payment surcharge rather than to the
  -- bill itself. Set where a receipt is applied surcharge-first (PSA Art. 6.3).
  lps_component REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Quarterly TDS certificates (Form 16A) SJVN issues to a seller. The file is a
-- document of the seller's; this says which quarter it is for.
CREATE TABLE IF NOT EXISTS tds_certificates (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  financial_year TEXT NOT NULL,          -- 2026-27
  quarter TEXT NOT NULL CHECK (quarter IN ('Q1','Q2','Q3','Q4')),
  certificate_no TEXT,
  tds_amount REAL NOT NULL DEFAULT 0,
  version_id TEXT,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (entity_id, financial_year, quarter)
);

-- A buyer telling SJVN it has paid. Nothing here touches a bill: a payment is
-- recorded only when Finance confirms the intimation against the bank.
CREATE TABLE IF NOT EXISTS payment_intimations (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  contract_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  amount REAL NOT NULL,                  -- what reached SJVN's bank
  tds_amount REAL NOT NULL DEFAULT 0,
  tds_section TEXT,
  other_deduction REAL NOT NULL DEFAULT 0,
  deduction_note TEXT,
  payment_date TEXT NOT NULL,            -- as the buyer gave it
  confirmed_date TEXT,                   -- the value date Finance found
  mode TEXT,
  reference TEXT NOT NULL,
  proof_version_id TEXT,
  remarks TEXT,
  exceeds_balance INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('PENDING_CHECKER','SUBMITTED','CONFIRMED','REJECTED','WITHDRAWN','RETURNED_BY_CHECKER')),
  prepared_by TEXT,
  approved_by TEXT,
  approved_at TEXT,
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT,
  payment_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payment_intimations_invoice ON payment_intimations(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payment_intimations_status ON payment_intimations(status);

-- Reconciliation (three-way trust + joint sign-off)
CREATE TABLE IF NOT EXISTS reconciliations (
  id TEXT PRIMARY KEY,
  recon_no TEXT UNIQUE NOT NULL,
  scope TEXT NOT NULL DEFAULT 'REIA_CONTRACT' CHECK (scope IN ('REIA_CONTRACT','TRADING_CLIENT')),
  contract_id TEXT REFERENCES contracts(id),
  trading_client_id TEXT,
  period_type TEXT NOT NULL CHECK (period_type IN ('MONTHLY','QUARTERLY','ANNUAL')),
  period TEXT NOT NULL,
  data_basis TEXT NOT NULL DEFAULT 'FINAL' CHECK (data_basis IN ('PROVISIONAL','FINAL')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT','IN_PROGRESS','AUTO_MATCHED','NEEDS_REVIEW','PENDING_SIGN_OFF',
    'AGREED','DISPUTED','CLOSED','REOPENED'
  )),
  trigger_type TEXT NOT NULL DEFAULT 'MANUAL' CHECK (trigger_type IN ('MANUAL','SCHEDULED','FINAL_DATA','REOPEN')),
  tolerance_qty_pct REAL NOT NULL DEFAULT 0.5,
  tolerance_amount REAL NOT NULL DEFAULT 100,
  energy_match INTEGER NOT NULL DEFAULT 0,
  payment_match INTEGER NOT NULL DEFAULT 0,
  performance_match INTEGER NOT NULL DEFAULT 0,
  items_total INTEGER NOT NULL DEFAULT 0,
  items_auto_matched INTEGER NOT NULL DEFAULT 0,
  items_exception INTEGER NOT NULL DEFAULT 0,
  auto_match_pct REAL NOT NULL DEFAULT 0,
  unreconciled_amount REAL NOT NULL DEFAULT 0,
  discrepancy_notes TEXT,
  statement_json TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  counterparty_role TEXT,
  sjvn_ack_at TEXT,
  sjvn_ack_by TEXT,
  finance_ack_at TEXT,
  finance_ack_by TEXT,
  counterparty_ack_at TEXT,
  counterparty_ack_by TEXT,
  -- Each side's signature as recorded: who, when, from where, and a fingerprint of the figures.
  sjvn_sign_json TEXT,
  counterparty_sign_json TEXT,
  counterparty_cert_json TEXT,           -- the auditor's certificate that went with the counterparty's signature
  signed_copies_json TEXT,               -- the statement as each side signed it with a certificate
  carried_from_id TEXT,
  reopened_from_id TEXT,
  reopen_reason TEXT,
  closed_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recon_items (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL REFERENCES reconciliations(id),
  item_type TEXT NOT NULL CHECK (item_type IN (
    'ENERGY_THREE_WAY','FINANCIAL_THREE_WAY','TAX','PERFORMANCE','PENALTY',
    'INTERNAL_SAP','TRADING_BID_CLEAR_BILL','CARRY_FORWARD','DISPUTE_REF'
  )),
  label TEXT,
  metered_value REAL,
  billed_value REAL,
  paid_value REAL,
  sap_reference_amount REAL,
  variance REAL NOT NULL DEFAULT 0,
  variance_pct REAL,
  unit TEXT,
  match_status TEXT NOT NULL CHECK (match_status IN (
    'EXACT','AUTO_MATCHED','EXCEPTION','CARRIED','OVERRIDDEN','NOT_CONNECTED'
  )),
  pattern_flag INTEGER NOT NULL DEFAULT 0,
  dispute_id TEXT,
  invoice_id TEXT,
  override_reason TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What the counterparty did not accept when it signed a statement "with
-- exceptions". The rest of the statement stands agreed; each of these is open
-- until SJVN accepts or refuses it, and the statement closes when none is.
CREATE TABLE IF NOT EXISTS recon_exceptions (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL REFERENCES reconciliations(id),
  item_id TEXT,
  label TEXT NOT NULL,
  amount REAL NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACCEPTED','REJECTED')),
  dispute_id TEXT,
  note_id TEXT,          -- the note an accepted exception was drafted into (R4)
  resolution_note TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  raised_by TEXT,
  raised_by_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_recon_exceptions_recon ON recon_exceptions (reconciliation_id, status);

CREATE TABLE IF NOT EXISTS recon_events (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL REFERENCES reconciliations(id),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recon_statements (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL REFERENCES reconciliations(id),
  version INTEGER NOT NULL,
  statement_json TEXT NOT NULL,
  generated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recon_reopen_requests (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL REFERENCES reconciliations(id),
  requested_by TEXT,
  requested_by_name TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  acted_by TEXT,
  acted_at TEXT,
  new_reconciliation_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Dispute Management (financial control + SLA workflow)
CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  dispute_no TEXT UNIQUE NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  raised_by_role TEXT NOT NULL CHECK (raised_by_role IN ('BUYER','SELLER')),
  raised_by_user_id TEXT,
  reason_code TEXT NOT NULL CHECK (reason_code IN (
    'ENERGY_DATA_MISMATCH','TARIFF_RATE_ERROR','REBATE_ERROR','LPS_PENALTY_ERROR',
    'TRANSMISSION_WHEELING','CUF_PERFORMANCE','TAX_GST_ERROR','CONTRACT_INTERPRETATION',
    'DUPLICATE_BILLING','OTHER'
  )),
  charge_line TEXT NOT NULL CHECK (charge_line IN (
    'energy_charges','transmission_charges','trading_margin','rebate','lps',
    'penalty','taxes','other_adjustments'
  )),
  issue_description TEXT NOT NULL,
  disputed_amount REAL NOT NULL,
  supporting_docs TEXT,
  status TEXT NOT NULL DEFAULT 'RAISED' CHECK (status IN (
    'RAISED','ACKNOWLEDGED','UNDER_REVIEW','INFO_REQUESTED',
    'RESOLVED_ACCEPTED','RESOLVED_REJECTED','ESCALATED','CLOSED'
  )),
  assigned_to TEXT,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  resolved_at TEXT,
  resolved_by TEXT,
  resolution_outcome TEXT CHECK (resolution_outcome IS NULL OR resolution_outcome IN (
    'FULL_CREDIT','PARTIAL_CREDIT','REJECTED'
  )),
  resolution_notes TEXT,
  accepted_amount REAL NOT NULL DEFAULT 0,
  credit_amount REAL NOT NULL DEFAULT 0,
  lps_on_resolution REAL NOT NULL DEFAULT 0,
  before_total REAL,
  after_total REAL,
  supplementary_invoice_id TEXT,
  sla_ack_due TEXT,
  sla_resolve_due TEXT,
  sla_breached_at TEXT,
  escalated_at TEXT,
  -- Disputes raised for one cause across several bills share a group.
  group_ref TEXT,
  group_title TEXT,
  -- The submitter's answer to SJVN's resolution: accepted (which closes it),
  -- contested (taken to a named forum), or the dispute withdrawn before one.
  forum_case_no TEXT,          -- D5: case / petition number before the forum
  forum_filed_on TEXT,
  next_hearing TEXT,
  expected_exposure REAL,
  resolution_response TEXT CHECK (resolution_response IS NULL OR resolution_response IN ('ACCEPTED','CONTESTED','WITHDRAWN')),
  resolution_response_by TEXT,
  resolution_response_at TEXT,
  resolution_response_note TEXT,
  escalation_forum TEXT,
  contested_amount REAL,
  escalation_outcome TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dispute_comments (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES disputes(id),
  user_id TEXT,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  is_internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dispute_events (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES disputes(id),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------
-- 3B. Power Trading Management System
-- ---------------------------------------------------------------

CREATE TABLE IF NOT EXISTS trading_clients (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities(id),
  name TEXT NOT NULL,
  client_type TEXT NOT NULL CHECK (client_type IN ('GENERATOR','DISCOM','TRADER','C&I','OTHER')),
  -- SLDC Standing Clearance (Open Access NOC). noc_valid_till is its expiry;
  -- the rest drive the clause 21-24 bid compliance checks. Generator status for
  -- clause 23 is read from client_type, not duplicated here.
  noc_valid_till TEXT,
  sldc_name TEXT,
  standing_clearance_no TEXT,
  noar_id TEXT,
  tgna_approved_mw REAL,
  max_ramp_rate_mw_per_min REAL,
  -- Busbar-to-regional-periphery injection loss (state STU + corridor). T-GNA is
  -- approved at the regional periphery, so an EX-BUS bid is measured against the
  -- cap after this loss. Should move to the loss master once that is real data.
  periphery_loss_percent REAL,
  operating_charge_per_day REAL,
  regional_tx_charge_per_mw_block REAL,
  state_tx_charge_per_mwh REAL,
  clearance_approver TEXT,
  clearance_approver_designation TEXT,
  ppa_ref TEXT,
  pre_payment_balance REAL NOT NULL DEFAULT 0,
  margin_available REAL NOT NULL DEFAULT 0,
  exposure_limit REAL NOT NULL DEFAULT 0,
  -- Rs a buyer may bid beyond its pre-payment balance (trader's own risk call).
  credit_limit REAL NOT NULL DEFAULT 0,
  virtual_account_no TEXT, -- the bank's virtual account for this client; names it on a receipt
  risk_rating TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (risk_rating IN ('LOW','MEDIUM','HIGH')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','SUSPENDED')),
  suspension_reason TEXT,
  documents TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trading_client_signatories (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  name TEXT NOT NULL,
  designation TEXT,
  contact_info TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trading_client_exchanges (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  exchange TEXT NOT NULL CHECK (exchange IN ('IEX','PXIL','HPX')),
  registration_id TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS seller_availabilities (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES trading_clients(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  quantum_mw REAL NOT NULL,
  expected_tariff REAL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PARTIALLY_BOOKED','FULLY_BOOKED','CANCELLED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS buyer_consents (
  id TEXT PRIMARY KEY,
  availability_id TEXT NOT NULL REFERENCES seller_availabilities(id),
  buyer_id TEXT NOT NULL REFERENCES trading_clients(id),
  quantum_mw REAL NOT NULL,
  offered_tariff REAL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CONFIRMED','REJECTED')),
  linked_transaction_id TEXT,
  created_by TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bids (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  exchange TEXT NOT NULL CHECK (exchange IN ('IEX','PXIL','HPX')),
  product TEXT NOT NULL CHECK (product IN ('DAM','HPDAM','TAM','GDAM','RTM','GTAM','REC','ESCERT','RPO')),
  bid_date TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  time_block TEXT,
  -- Header-level roll-up of the child bid_blocks rows (total MW, weighted-avg price).
  quantum_mw REAL NOT NULL DEFAULT 0,
  price_per_unit REAL NOT NULL DEFAULT 0,
  gate_closure_time TEXT,
  is_no_bid INTEGER NOT NULL DEFAULT 0,
  no_bid_reason TEXT,
  approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
  exchange_receipt_ref TEXT,
  -- How the submission went out: LIVE reached the exchange, STUB was only
  -- recorded here because the exchange API is not live. Kept on the row so a
  -- stub submission can never be read afterwards as one the exchange received.
  submission_mode TEXT,
  -- The exchange client agreement this bid was placed under, so cleared volume
  -- rolls up to the contract it settles against.
  contract_id TEXT REFERENCES exchange_contracts(id),
  carry_forward_from TEXT, -- source bid id this OCF leg was carried forward from
  ocf_leg INTEGER NOT NULL DEFAULT 0, -- 0 = original bid, 1..n = carry-forward legs
  premium_discount REAL NOT NULL DEFAULT 0, -- Rs/unit applied on carry-forward (+premium / -discount)
  bid_type TEXT CHECK (bid_type IN ('BUY','SELL')), -- NULL on bids placed before the side was stored
  cleared_quantum_mw REAL NOT NULL DEFAULT 0,
  cleared_price REAL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT','SUBMITTED','CLEARED','PARTIALLY_CLEARED','REJECTED','CANCELLED','NO_BID'
  )),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- ISET Exchange Bidding / Bidding Latest row this bid was materialised from.
  source_kind TEXT,
  source_id TEXT
);

CREATE TABLE IF NOT EXISTS bid_blocks (
  id TEXT PRIMARY KEY,
  bid_id TEXT NOT NULL REFERENCES bids(id),
  time_block TEXT NOT NULL,
  quantum_mw REAL NOT NULL DEFAULT 0,
  price_per_unit REAL NOT NULL DEFAULT 0,
  cleared_quantum_mw REAL NOT NULL DEFAULT 0,
  cleared_price REAL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING','CLEARED','PARTIALLY_CLEARED','UNCLEARED'
  )),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bid_events (
  id TEXT PRIMARY KEY,
  bid_id TEXT NOT NULL REFERENCES bids(id),
  actor_id TEXT,
  event_type TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bilateral_transactions (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES trading_clients(id),
  counterparty TEXT NOT NULL,
  loi_contract_ref TEXT,
  quantum_mw REAL NOT NULL,
  -- Legacy single rate: retained as a mirror of sale_rate_per_unit so existing
  -- readers (invoice verification, Form-IV, CUF penalty) keep working unchanged.
  tariff_per_unit REAL NOT NULL,
  -- SJVN buys from the seller at purchase_rate and sells to the buyer at
  -- sale_rate; the difference is the trading margin. In the ISET ledger this is
  -- a fixed ₹0.030/kWh on every settlement, so it is stored explicitly and the
  -- invariant sale - purchase = margin is validated on write.
  purchase_rate_per_unit REAL,
  sale_rate_per_unit REAL,
  trading_margin_per_unit REAL NOT NULL DEFAULT 0.03,
  -- Total approved energy across this buyer's open-access applications. The
  -- day-wise schedule is kept at contract level, so this is the per-buyer volume
  -- basis for contribution reporting.
  contracted_mwh REAL,
  open_access_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (open_access_status IN ('PENDING','APPROVED','REJECTED','PARTIAL')),
  schedule_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schedule_status IN ('DRAFT','SUBMITTED','APPROVED','REVISED','CANCELLED')),
  wheeling_charges REAL NOT NULL DEFAULT 0,
  transmission_charges REAL NOT NULL DEFAULT 0,
  -- Superseded by the three loss legs below; retained so migrated and fresh
  -- databases keep the same shape. Nothing reads or writes it.
  losses_percent REAL NOT NULL DEFAULT 0,
  -- Open access term: Short / Medium / Long, which drives the NOAR application route.
  oa_type TEXT NOT NULL DEFAULT 'STOA' CHECK (oa_type IN ('STOA','MTOA','LTOA')),
  -- Open access losses apply at three points, each notified separately:
  -- intra-state at injection, ISTS between states, intra-state at drawal.
  loss_injection_state REAL NOT NULL DEFAULT 0,
  loss_inter_state REAL NOT NULL DEFAULT 0,
  loss_drawee_state REAL NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','CANCELLED')),
  is_standing_clearance INTEGER NOT NULL DEFAULT 0,
  -- NOAR portal contract lifecycle (bilateral open-access, per PT workflow doc).
  -- application_no is the number SJVN files under (SJVN<DDMMYY><REGION><SEQ>);
  -- noar_contract_no is the approval Grid India returns against it.
  noar_application_no TEXT,
  noar_region TEXT DEFAULT 'WR',
  noar_contract_no TEXT,
  noar_status TEXT NOT NULL DEFAULT 'NOT_INITIATED' CHECK (noar_status IN ('NOT_INITIATED','FORMAT_D_PREPARED','CONTRACT_CREATED','SUBMITTED','APPROVED','REJECTED')),
  -- Last SLA state alerted on, so the sweep notifies on change instead of repeating.
  noar_sla_alerted_state TEXT,
  -- Rejection detail for the current rejection, cleared on resubmission.
  noar_rejection_category TEXT,
  noar_rejection_reason TEXT,
  noar_resubmit_count INTEGER NOT NULL DEFAULT 0,
  contract_type TEXT DEFAULT 'Bilateral',
  transaction_type TEXT,
  loa_no TEXT,
  ppa_no TEXT,
  type_of_contract TEXT,
  product TEXT,
  supplier_name TEXT,
  supplier_id TEXT,
  supplier_sldc TEXT,
  supplier_region TEXT,
  injecting_point TEXT,
  procurer_name TEXT,
  procurer_id TEXT,
  procurer_sldc TEXT,
  procurer_region TEXT,
  drawal_point TEXT,
  route TEXT,
  alternate_route TEXT,
  is_renewable TEXT DEFAULT 'Yes',
  billing_type TEXT,
  remarks TEXT,
  compensation REAL,
  late_payment_surcharge REAL,
  rebate REAL,
  client_registration_fee REAL,
  application_fee REAL,
  ists_charges_bearer TEXT,
  state_transmission_charges_bearer TEXT,
  distribution_wheeling_bearer TEXT,
  rldc_operating_bearer TEXT,
  state_operating_bearer TEXT,
  dis_operating_bearer TEXT,
  noar_application_bearer TEXT,
  sldc_consent_bearer TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bilateral_order_details (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES bilateral_transactions(id) ON DELETE CASCADE,
  date_from TEXT,
  date_to TEXT,
  time_from TEXT,
  time_to TEXT,
  rate_type TEXT,
  rate REAL,
  quantum REAL,
  variation TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Frequency-linked deviation (DSM) charge slabs.
--
-- Deviation charges are not a flat number: the rate depends on which side of its
-- schedule a 15-minute block landed and on the grid frequency during that block,
-- and the notified slabs are revised, so they are held here as effective-dated
-- data the desk maintains rather than as constants in code.
--
-- A slab prices a block one of two ways:
--   FLAT               charge_value is paise/kWh of deviation.
--   PCT_OF_REFERENCE   charge_value is a percentage of a reference price
--                      (reference_price_key, e.g. DAM_ACP), optionally capped at
--                      cap_paise_per_kwh.
--
-- is_verified is 0 until someone has checked the row against the notified CERC /
-- SERC slab. The calculator refuses to price a block on an unverified slab, so a
-- placeholder can never quietly become a number on a bill.
CREATE TABLE IF NOT EXISTS dsm_charge_slabs (
  id TEXT PRIMARY KEY,
  slab_name TEXT NOT NULL,
  -- OVER  = block delivered more than it was scheduled for
  -- UNDER  = block delivered less
  -- BOTH   = same rate either way
  deviation_side TEXT NOT NULL CHECK (deviation_side IN ('OVER','UNDER','BOTH')),
  -- Half-open band [freq_from_hz, freq_to_hz). NULL freq_from_hz is open below,
  -- NULL freq_to_hz is open above, so the bands can cover the whole range.
  freq_from_hz REAL,
  freq_to_hz REAL,
  charge_basis TEXT NOT NULL CHECK (charge_basis IN ('FLAT','PCT_OF_REFERENCE')),
  charge_value REAL,                -- NULL until the notified value is entered
  reference_price_key TEXT,         -- PCT_OF_REFERENCE only, e.g. 'DAM_ACP'
  cap_paise_per_kwh REAL,
  -- 1  = the deviating party pays the charge
  -- -1 = the deviating party is credited
  settlement_sign INTEGER NOT NULL DEFAULT 1 CHECK (settlement_sign IN (-1, 1)),
  effective_from TEXT NOT NULL,     -- YYYY-MM-DD inclusive
  effective_to TEXT,                -- YYYY-MM-DD inclusive; NULL = open-ended
  is_verified INTEGER NOT NULL DEFAULT 0,
  source_note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 15-minute block-wise schedules for a bilateral transaction (Format-D source).
-- A bilateral deal's rates revised partway through its term. Each row applies
-- from its date until the next; the transaction's own rates apply before the
-- first. All three rates are stated, and sale - purchase = margin holds.
CREATE TABLE IF NOT EXISTS bilateral_rate_revisions (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES bilateral_transactions(id),
  effective_from TEXT NOT NULL,
  sale_rate_per_unit REAL NOT NULL,
  purchase_rate_per_unit REAL NOT NULL,
  trading_margin_per_unit REAL NOT NULL,
  reason TEXT NOT NULL,                -- the amendment, letter or order behind it
  reference TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (transaction_id, effective_from)
);

-- A bilateral deal's power split between buyers. The rows sharing an
-- effective_from are one split, summing to 100%, and apply until a later split
-- replaces them. A transaction with no split is billed to its one buyer.
CREATE TABLE IF NOT EXISTS bilateral_buyer_splits (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES bilateral_transactions(id),
  effective_from TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  client_id TEXT REFERENCES trading_clients(id),
  drawal_state TEXT,                   -- the buyer's own drawal state, for its open-access legs
  share_percent REAL NOT NULL CHECK (share_percent > 0 AND share_percent <= 100),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (transaction_id, effective_from, buyer_name)
);
CREATE INDEX IF NOT EXISTS idx_bilateral_buyer_splits_tx ON bilateral_buyer_splits(transaction_id, effective_from);

CREATE TABLE IF NOT EXISTS bilateral_schedules (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES bilateral_transactions(id),
  schedule_date TEXT NOT NULL,
  time_block TEXT NOT NULL,             -- 15-min block label (e.g. 00:00-00:15 or B1..B96)
  approved_mw REAL NOT NULL DEFAULT 0,
  curtailed_mw REAL NOT NULL DEFAULT 0,
  actual_mw REAL,
  deviation_mw REAL,
  -- Grid frequency at the block, as reported on the RLDC/SLDC deviation account.
  -- Deviation charges are frequency-linked, so a block without it cannot be
  -- priced from the slab master and is reported as unpriced rather than free.
  grid_frequency_hz REAL,
  dsm_penalty_amount REAL NOT NULL DEFAULT 0,
  -- How dsm_penalty_amount was arrived at: the slab that priced it, the rate it
  -- was priced at, and the basis code (CERC_SLAB when priced, otherwise the
  -- reason it was not — see services/dsmCharges.js).
  dsm_slab_id TEXT REFERENCES dsm_charge_slabs(id),
  dsm_rate_paise_per_kwh REAL,
  dsm_basis TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','CURTAILED','CANCELLED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Audit trail of every NOAR open-access status transition, so approval turnaround
-- can be measured instead of only knowing where a transaction currently sits.
-- This table is the source of truth; per-status timestamps are derived from it.
CREATE TABLE IF NOT EXISTS noar_status_timeline (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES bilateral_transactions(id),
  status_from TEXT,                     -- NULL for the first recorded transition
  status_to TEXT NOT NULL,
  noar_contract_no TEXT,                -- contract number as it stood after this step
  changed_by TEXT,
  note TEXT,
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_noar_timeline_txn ON noar_status_timeline(transaction_id, changed_at);

-- Multi-hop scheduling approvals (Injection SLDC → RLDC → NLDC → Drawee SLDC).
CREATE TABLE IF NOT EXISTS bilateral_approvals (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES bilateral_schedules(id),
  node_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  acted_by TEXT,
  timestamp TEXT
);

CREATE TABLE IF NOT EXISTS trading_invoices (
  id TEXT PRIMARY KEY,
  invoice_no TEXT UNIQUE NOT NULL,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  -- Two invoice shapes share this table: the bilateral energy bill
  -- (rate_per_unit / trading_margin) and the trading-desk settlement bill
  -- (EXCHANGE / BILATERAL, with exchange/clearing/transmission fee legs below).
  invoice_kind TEXT NOT NULL CHECK (invoice_kind IN ('TRADING_MARGIN_ONLY','POWER_SUPPLY_ONLY','COMBINED','EXCHANGE','BILATERAL')),
  billing_period TEXT NOT NULL,
  quantum_mwh REAL NOT NULL,
  -- Nullable: a fee-based settlement invoice has no single per-unit rate.
  rate_per_unit REAL,
  trading_margin REAL NOT NULL DEFAULT 0,
  -- Settlement-invoice legs (billing settlement / trading desk). Null/zero for a
  -- plain bilateral energy bill.
  trade_date TEXT,
  settlement_date TEXT,
  trade_type TEXT,
  exchange_fee REAL NOT NULL DEFAULT 0,
  clearing_charges REAL NOT NULL DEFAULT 0,
  regulatory_levy REAL NOT NULL DEFAULT 0,
  sjvn_margin REAL NOT NULL DEFAULT 0,
  transmission_charges REAL NOT NULL DEFAULT 0,
  dsm_charges REAL NOT NULL DEFAULT 0,
  gst_applicable INTEGER NOT NULL DEFAULT 1,
  gst_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL,
  -- TDS withheld on the buyer's payment. Energy sales attract Section 194Q at
  -- 0.1% of the gross (taxable) value; open-access / transmission charges attract
  -- 194C at 2% (company) or 1% (individual / HUF). NONE when no withholding applies (e.g. pure trading margin).
  -- tds_rate is stored as a fraction (0.001 = 0.1%, 0.10 = 10%), tds_amount is the
  -- rupee value withheld, and net_payable = total_amount - tds_amount is what the
  -- buyer actually remits. Matches the ISET ledger's "Invoice after TDS Deduction".
  tds_section TEXT NOT NULL DEFAULT 'NONE' CHECK (tds_section IN ('194Q','194C','NONE')),
  tds_rate REAL NOT NULL DEFAULT 0,
  tds_amount REAL NOT NULL DEFAULT 0,
  net_payable REAL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SENT','PARTIALLY_PAID','PAID','OVERDUE')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS generator_bills (
  id TEXT PRIMARY KEY,
  bill_no TEXT UNIQUE NOT NULL,
  station_name TEXT NOT NULL,
  beneficiary_id TEXT NOT NULL REFERENCES entities(id),
  billing_month TEXT NOT NULL,
  afc REAL NOT NULL,
  napaf REAL NOT NULL,
  actual_paf REAL NOT NULL,
  ex_bus_energy REAL NOT NULL,
  design_energy_mu REAL,
  ecr REAL NOT NULL,
  ecr_source TEXT NOT NULL DEFAULT 'MANUAL',
  capacity_charge REAL NOT NULL,
  energy_charge REAL NOT NULL,
  total_amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','FINAL','PAID')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One bill per station, beneficiary and billing month. billing_month is
-- normalised to YYYY-MM on write so "June-2026" and "2026-06" cannot both pass.
CREATE UNIQUE INDEX IF NOT EXISTS idx_generator_bills_station_month
  ON generator_bills (station_name, beneficiary_id, billing_month);

CREATE TABLE IF NOT EXISTS trading_payments (
  id TEXT PRIMARY KEY,
  trading_invoice_id TEXT NOT NULL REFERENCES trading_invoices(id),
  amount REAL NOT NULL,
  payment_date TEXT NOT NULL,
  mode TEXT,
  reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Power exchange discovered prices per exchange/product/day (IEX, PXIL, HPX).
-- `exchange` + `rate_date` + `product` + `time_block` identifies one observation.
CREATE TABLE IF NOT EXISTS market_rates (
  id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  rate_date TEXT NOT NULL,
  mcp_rate REAL NOT NULL, -- market clearing price
  forecast_rate REAL,     -- unread: forecasts are runs, in price_forecast_runs / price_forecasts
  exchange TEXT,          -- IEX / PXIL / HPX
  volume_mw REAL,         -- cleared volume for the day
  min_rate REAL,
  max_rate REAL,
  avg_rate REAL,
  time_block TEXT,        -- DAILY, or a 15-min block label when intraday
  data_source TEXT,       -- IEX_PORTAL / PXIL_PORTAL / HPX_PORTAL / MANUAL
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- (idx_market_rates_lookup is created by migrateMarketAnalyticsSchema in db/index.js,
--  which runs after the ALTER TABLEs that back-fill these columns on older databases.)

-- Narrative context behind price movement (outages, festivals, policy changes).
CREATE TABLE IF NOT EXISTS market_events (
  id TEXT PRIMARY KEY,
  event_date TEXT NOT NULL,
  event_type TEXT NOT NULL,
  description TEXT,
  impact_level TEXT NOT NULL DEFAULT 'LOW' CHECK (impact_level IN ('HIGH','MEDIUM','LOW')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Market price forecasting. A run is one model's forecast for one exchange and
-- product, made from the prices the platform held up to cutoff_date and nothing
-- after it — which is what lets it be scored honestly once the actuals arrive.
-- Runs are never edited: a better forecast is a new run.
CREATE TABLE IF NOT EXISTS price_forecast_runs (
  id TEXT PRIMARY KEY,
  exchange TEXT NOT NULL,
  product TEXT NOT NULL,
  requested_model TEXT NOT NULL,     -- AUTO, or the model the desk asked for
  model TEXT NOT NULL,               -- the model that produced the published figures
  selection TEXT NOT NULL,           -- BEST_BACKTEST / REQUESTED / FALLBACK
  model_params TEXT,                 -- JSON, e.g. Holt-Winters smoothing constants
  cutoff_date TEXT NOT NULL,         -- newest actual the model was allowed to see
  horizon_days INTEGER NOT NULL,
  first_target_date TEXT NOT NULL,
  last_target_date TEXT NOT NULL,
  history_from TEXT NOT NULL,
  history_days INTEGER NOT NULL,
  sources TEXT,                      -- JSON: training days by source
  backtest TEXT,                     -- JSON: every candidate model's backtest
  backtest_mape REAL,                -- the published model's backtest
  backtest_mae REAL,
  backtest_bias REAL,
  backtest_origins INTEGER,
  interval_coverage REAL,            -- % of backtest actuals inside their band
  block_shape_days INTEGER NOT NULL DEFAULT 0, -- block-wise days behind the intraday shape
  trigger_type TEXT NOT NULL DEFAULT 'MANUAL' CHECK (trigger_type IN ('MANUAL','SCHEDULED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_price_forecast_runs_series ON price_forecast_runs(exchange, product, cutoff_date);

-- ₹/kWh. time_block is DAILY for the day's price, or the block's start (HH:MM).
CREATE TABLE IF NOT EXISTS price_forecasts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES price_forecast_runs(id),
  exchange TEXT NOT NULL,
  product TEXT NOT NULL,
  target_date TEXT NOT NULL,
  time_block TEXT NOT NULL DEFAULT 'DAILY',
  horizon INTEGER NOT NULL,          -- days after the cutoff
  forecast_rate REAL NOT NULL,
  lower_rate REAL,                   -- 10th percentile, from the backtest misses
  upper_rate REAL,                   -- 90th percentile
  UNIQUE (run_id, target_date, time_block)
);
CREATE INDEX IF NOT EXISTS idx_price_forecasts_target ON price_forecasts(exchange, product, target_date, time_block);

-- Daily external drivers used for price forecasting sanity checks.
CREATE TABLE IF NOT EXISTS market_factors (
  id TEXT PRIMARY KEY,
  factor_date TEXT NOT NULL,
  weather_index REAL,            -- proxy for peak temperature (°C)
  renewable_forecast_mw REAL,
  coal_price_index REAL,
  demand_forecast_mw REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Renewable Energy Certificate (REC) ledger — PT & BD REC management for CSPP:
-- JMR → NLDC REC Registry application → issuance → trade on IEX/PXIL → redemption.
-- Profit from REC = sale_amount − (quantity × issue_cost_per_rec). 1 REC = 1 MWh.
CREATE TABLE IF NOT EXISTS rec_ledger (
  id TEXT PRIMARY KEY,
  rec_no TEXT UNIQUE NOT NULL,
  source TEXT,                         -- generating station, e.g. CSPP (Charanka)
  vintage_month TEXT NOT NULL,         -- YYYY-MM the generation belongs to
  quantity INTEGER NOT NULL DEFAULT 0, -- number of RECs (MWh)
  status TEXT NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED','ISSUED','LISTED','SOLD','REDEEMED','CANCELLED')),
  application_date TEXT,
  issuance_date TEXT,
  issue_cost_per_rec REAL NOT NULL DEFAULT 0,  -- registry/issuance cost per REC
  sale_rate_per_rec REAL NOT NULL DEFAULT 0,   -- realised sale price per REC
  sale_amount REAL NOT NULL DEFAULT 0,         -- quantity × sale_rate
  trade_platform TEXT,                 -- IEX / PXIL
  trade_date TEXT,
  buyer TEXT,
  notes TEXT,
  energy_mwh REAL,                     -- injected energy the lot was issued against
  technology TEXT,                     -- drives the CERC certificate multiplier
  certificate_multiplier REAL NOT NULL DEFAULT 1,
  contract_id TEXT REFERENCES contracts(id),
  registry_ref TEXT,                   -- Central Agency (Grid India) registry reference
  sold_qty INTEGER NOT NULL DEFAULT 0,
  redeemed_qty INTEGER NOT NULL DEFAULT 0,
  -- CP-83-85 §5, before issuance: the CSPP's joint meter reading the claim rests
  -- on, the NLDC REC Registry application, and where that application stands.
  jmr_reference TEXT,
  jmr_date TEXT,
  application_no TEXT,
  registry_stage TEXT,                 -- JMR_RECEIVED / SUBMITTED / UNDER_VERIFICATION / QUERY_RAISED / APPROVED
  next_follow_up_date TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every step a lot's registry application took, and every follow-up with the
-- SLDC or NLDC, in order. The lot row carries only the latest.
CREATE TABLE IF NOT EXISTS rec_lot_events (
  id TEXT PRIMARY KEY,
  lot_id TEXT NOT NULL REFERENCES rec_ledger(id),
  stage TEXT NOT NULL,
  note TEXT,
  next_follow_up_date TEXT,
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_lot_events_lot ON rec_lot_events(lot_id, created_at);

-- Papers behind a lot: the JMR, the registry application, the SLDC's
-- verification, replies to NLDC queries, the issuance certificate.
CREATE TABLE IF NOT EXISTS rec_lot_documents (
  id TEXT PRIMARY KEY,
  lot_id TEXT NOT NULL REFERENCES rec_ledger(id),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('JMR','APPLICATION','SLDC_VERIFICATION','QUERY_REPLY','ISSUANCE_CERTIFICATE','OTHER')),
  file_name TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_lot_documents_lot ON rec_lot_documents(lot_id);

-- Disposals against a REC lot. A lot is rarely cleared in one go — it is sold
-- across several exchange trading sessions at different discovered prices — so
-- realised revenue and the remaining position have to be tracked per tranche
-- rather than as a single sale price on the lot.
CREATE TABLE IF NOT EXISTS rec_transactions (
  id TEXT PRIMARY KEY,
  lot_id TEXT NOT NULL REFERENCES rec_ledger(id),
  txn_no TEXT UNIQUE NOT NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('SALE','REDEMPTION')),
  quantity INTEGER NOT NULL,
  rate_per_rec REAL NOT NULL DEFAULT 0,   -- nil for a redemption against own RPO
  amount REAL NOT NULL DEFAULT 0,
  trade_date TEXT NOT NULL,
  platform TEXT,                          -- IEX / PXIL for a sale
  buyer TEXT,
  obligated_entity TEXT,                  -- entity whose RPO a redemption settles
  reference TEXT,
  notes TEXT,
  -- The exchange bid whose execution booked this tranche, when it came from the
  -- trading desk rather than being recorded against the lot by hand.
  bid_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rec_txn_lot ON rec_transactions (lot_id, trade_date);

-- NOAR wallet ledger — PT & BD recharge the NOAR wallet and pay Open Access
-- charges (ISTS / RLDC / application charges to Grid India & CTUIL). RECHARGE
-- credits the wallet; CHARGE debits it. Running balance kept on each row.
CREATE TABLE IF NOT EXISTS noar_wallet_txns (
  id TEXT PRIMARY KEY,
  txn_no TEXT UNIQUE NOT NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('RECHARGE','CHARGE')),
  category TEXT,                       -- CHARGE: ISTS / RLDC / APPLICATION / OTHER
  amount REAL NOT NULL DEFAULT 0,
  balance_after REAL NOT NULL DEFAULT 0,
  payee TEXT,                          -- Grid India / CTUIL / NLDC
  reference TEXT,
  txn_date TEXT NOT NULL,
  notes TEXT,
  bilateral_id TEXT,                   -- CHARGE: the Open Access deal it was paid for
  client_id TEXT,                      -- CHARGE: trading client the charge is attributable to
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- CERC Form-IV compliance register — PT & BD prepare and submit monthly and
-- annual CERC Form-IV (inter-state trading transaction) reports.
CREATE TABLE IF NOT EXISTS cerc_form_iv (
  id TEXT PRIMARY KEY,
  form_no TEXT UNIQUE NOT NULL,
  period_type TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (period_type IN ('MONTHLY','ANNUAL')),
  period TEXT NOT NULL,                -- YYYY-MM or FY (e.g. 2026-27)
  total_volume_mu REAL NOT NULL DEFAULT 0,   -- energy traded (MU)
  total_revenue REAL NOT NULL DEFAULT 0,
  trading_margin REAL NOT NULL DEFAULT 0,
  total_purchase_cost REAL NOT NULL DEFAULT 0,
  avg_margin_per_unit REAL NOT NULL DEFAULT 0,  -- volume-weighted ₹/kWh
  line_count INTEGER NOT NULL DEFAULT 0,
  breach_count INTEGER NOT NULL DEFAULT 0,      -- lines over the CERC margin cap
  due_date TEXT,                                -- filing deadline (period end + due days)
  generated_at TEXT,                            -- last auto-build from trade data
  submitted_by TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PREPARED','SUBMITTED')),
  submission_date TEXT,
  reference_no TEXT,                   -- CERC ack / filing reference
  filed_outside INTEGER NOT NULL DEFAULT 0,  -- filed with CERC before / outside this platform
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(period_type, period)
);

-- One row per reported inter-state trading transaction. Form-IV is filed
-- transaction-wise, and the CERC (Fixation of Trading Margin) Regulations cap
-- is tested per transaction — not on the period average — so the cap check and
-- any exemption live at this level.
CREATE TABLE IF NOT EXISTS cerc_form_iv_lines (
  id TEXT PRIMARY KEY,
  form_id TEXT NOT NULL REFERENCES cerc_form_iv(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'BILATERAL' CHECK (source IN ('BILATERAL','EXCHANGE','MANUAL','REIA')),
  bilateral_id TEXT,                   -- provenance when auto-derived
  contract_id TEXT,                    -- REIA: the PSA the energy was sold on
  ppa_id TEXT,                         -- REIA: the PPA it was bought on
  seller_name TEXT NOT NULL,           -- party SJVN purchased from
  buyer_name TEXT NOT NULL,            -- party SJVN sold to
  contract_ref TEXT,
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  quantum_mu REAL NOT NULL DEFAULT 0,
  purchase_rate REAL NOT NULL DEFAULT 0,          -- ₹/kWh
  sale_rate REAL NOT NULL DEFAULT 0,              -- ₹/kWh
  trading_margin_per_unit REAL NOT NULL DEFAULT 0,-- ₹/kWh (sale − purchase)
  margin_cap REAL,                                -- cap applied to this line
  compliance_status TEXT NOT NULL DEFAULT 'COMPLIANT'
    CHECK (compliance_status IN ('COMPLIANT','BREACH','EXEMPT')),
  exempt_reason TEXT,                  -- why the cap does not apply (exchange / long-term)
  remarks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_form_iv_lines_form ON cerc_form_iv_lines (form_id, line_no);

-- What the trading licence owes each financial year besides returns: the annual
-- licence fee (payable by 30 April) and the net worth its category requires.
-- Recorded by hand; nothing here is derived from trade data.
CREATE TABLE IF NOT EXISTS cerc_licence_compliance (
  fy TEXT PRIMARY KEY,                 -- financial year, e.g. 2026-27
  fee_amount REAL,                     -- what was actually paid (₹)
  fee_paid_on TEXT,
  fee_reference TEXT,                  -- UTR / receipt number
  net_worth_cr REAL,                   -- per the auditor's certificate (₹ crore)
  net_worth_as_on TEXT,
  certificate_ref TEXT,
  certificate_filed_on TEXT,
  notes TEXT,
  fee_late_surcharge_paid REAL,        -- surcharge paid on a fee paid after 30 April
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contract_allocations (
  id TEXT PRIMARY KEY,
  ppa_id TEXT NOT NULL REFERENCES contracts(id),
  psa_id TEXT NOT NULL REFERENCES contracts(id),
  allocation_percent REAL NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Configurable Master Data (SRS)
CREATE TABLE IF NOT EXISTS bank_master (
  id TEXT PRIMARY KEY,
  bank_name TEXT NOT NULL,
  ifsc_prefix TEXT,
  branch_name TEXT,
  city TEXT,
  swift_code TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS system_parameters (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('REGULATORY','BILLING','GENERAL','TRADING')),
  param_key TEXT NOT NULL UNIQUE,
  param_value TEXT NOT NULL,
  data_type TEXT NOT NULL DEFAULT 'NUMBER' CHECK (data_type IN ('NUMBER','TEXT','PERCENT','JSON')),
  unit TEXT,
  description TEXT,
  effective_from TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS document_type_master (
  id TEXT PRIMARY KEY,
  module_name TEXT NOT NULL,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('VERIFY','RECORD')),
  reason TEXT,
  is_mandatory INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(module_name, code)
);

CREATE TABLE IF NOT EXISTS lookup_master (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(category, code)
);

-- ---------------------------------------------------------------
-- Regional Energy Account (REA) Scraper Fetch Log
-- ---------------------------------------------------------------

-- Every scheduled run of the REA auto-draft, whether or not it drafted anything.
-- A desk that arrives to no new drafts has to be able to tell "it ran and there
-- was nothing to do" from "it has not run since Tuesday" — and the in-memory job
-- map cannot answer that, because a release clears it.
CREATE TABLE IF NOT EXISTS hydro_auto_draft_runs (
  id TEXT PRIMARY KEY,
  rpc TEXT NOT NULL DEFAULT 'NRPC',
  from_month TEXT,
  to_month TEXT,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('DRAFTED','NOTHING_TO_DO','BLOCKED','FAILED','OFF')),
  detail TEXT,
  bills_created INTEGER NOT NULL DEFAULT 0,
  bill_nos TEXT,
  blocked TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hydro_auto_draft_runs_started ON hydro_auto_draft_runs (started_at);

-- A hydro station's tariff constants for one financial year.
--
-- CERC approves the Annual Fixed Charges year by year, and revises them: NJHPS
-- was billed on 1546.9579 crore for 2026-27 until the order of 25.08.2026 in
-- Petition 699/GT/2025 made the figure 1700.8363 crore, with effect from the
-- start of the year — which is what the Apr–Aug arrear pack claims.
-- The contract carries one figure and can only change by amendment,
-- which makes a new contract version — and the station's bills, allocation
-- sheets and cumulative energy all hang off the version they were raised on.
-- So the year's figures live here, against the same contract, and a bill takes
-- them for the financial year its month falls in; the contract's own figures
-- stand for any year that has no row.
CREATE TABLE IF NOT EXISTS hydro_station_tariffs (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  financial_year TEXT NOT NULL,          -- e.g. 2026-2027
  annual_afc REAL,                       -- Rs
  ecr_excess_rate REAL,                  -- Rs/kWh for energy beyond the design energy
  napaf_percent REAL,
  annual_design_energy_mwh REAL,
  normative_aux REAL,
  order_ref TEXT,                        -- the CERC order or letter the figures come from
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, financial_year)
);

-- Every time a beneficiary's hydro bill was emailed, to whom, and whether it
-- went. A station bill is fourteen separate sends, and "was Punjab's sent?" is
-- asked of one of them — so the row is per beneficiary line, not per bill.
CREATE TABLE IF NOT EXISTS hydro_bill_deliveries (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES hydro_station_bills(id),
  line_id TEXT,
  beneficiary_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL','SMS','PORTAL')),
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SENT','FAILED','SIMULATED')),
  mode TEXT,
  detail_json TEXT,
  sent_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_bill_deliveries_bill ON hydro_bill_deliveries (bill_id, created_at);

-- Where a beneficiary's bill is emailed, for a beneficiary that is a name on
-- the Regional Energy Account and not (yet) a registered entity with contacts
-- of its own. Keyed on the name as the bill prints it, so the address typed
-- for one month's bill is there for the next.
CREATE TABLE IF NOT EXISTS hydro_beneficiary_contacts (
  beneficiary_key TEXT PRIMARY KEY,
  beneficiary_name TEXT NOT NULL,
  email TEXT NOT NULL,
  -- The postal block the printed documents are addressed to, as the envelope
  -- carries it: the designation, the organisation, then the street. Most of a
  -- station's beneficiaries are named by the Regional Energy Account and are
  -- not counterparties registered on this platform, so there is no entity
  -- record to hold it.
  address_block TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rea_fetch_log (
  id TEXT PRIMARY KEY,
  rpc_source TEXT NOT NULL,
  period_month TEXT NOT NULL,
  data_type TEXT NOT NULL DEFAULT 'PROVISIONAL'
    CHECK (data_type IN ('PROVISIONAL','FINAL')),
  pdf_url TEXT,
  local_file_path TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','DOWNLOADED','PARSED','PROCESSED','FAILED')),
  records_created INTEGER DEFAULT 0,
  error_message TEXT,
  document_id TEXT REFERENCES documents(id),
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rea_fetch_log_source
  ON rea_fetch_log(rpc_source, period_month, data_type);

-- ---------------------------------------------------------------
-- CERC Market Monitoring Committee (MMC) Reports
-- ---------------------------------------------------------------

-- Download and processing log for CERC MMC reports
CREATE TABLE IF NOT EXISTS cerc_fetch_log (
  id TEXT PRIMARY KEY,
  report_period TEXT NOT NULL,
  report_year INTEGER NOT NULL,
  report_month INTEGER NOT NULL,
  excel_url TEXT,
  pdf_url TEXT,
  local_excel_path TEXT,
  local_pdf_path TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','DOWNLOADED','PARSED','PROCESSED','FAILED')),
  records_created INTEGER DEFAULT 0,
  error_message TEXT,
  document_id TEXT,
  fetched_at TEXT,
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Parsed market data from CERC MMC Excel reports
CREATE TABLE IF NOT EXISTS cerc_market_data (
  id TEXT PRIMARY KEY,
  report_period TEXT NOT NULL,
  data_category TEXT NOT NULL
    CHECK (data_category IN ('PRICE','VOLUME','DSM','REC')),
  product TEXT NOT NULL,
  exchange TEXT,
  metric_name TEXT NOT NULL,
  metric_value REAL,
  metric_unit TEXT,
  day_of_month INTEGER,
  source_table TEXT,
  fetch_log_id TEXT REFERENCES cerc_fetch_log(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cerc_market_data_lookup
  ON cerc_market_data(report_period, data_category, product, exchange);

-- Monthly summary snapshot for dashboard KPIs
CREATE TABLE IF NOT EXISTS cerc_monthly_summary (
  id TEXT PRIMARY KEY,
  report_period TEXT NOT NULL UNIQUE,
  total_short_term_volume_mu REAL,
  dam_iex_avg_price REAL,
  dam_pxil_avg_price REAL,
  dam_hpx_avg_price REAL,
  gdam_iex_avg_price REAL,
  rtm_iex_avg_price REAL,
  dsm_avg_charge REAL,
  dsm_min_charge REAL,
  dsm_max_charge REAL,
  rec_iex_volume INTEGER,
  rec_iex_avg_price REAL,
  rec_pxil_volume INTEGER,
  rec_pxil_avg_price REAL,
  rec_hpx_volume INTEGER,
  rec_hpx_avg_price REAL,
  bilateral_volume_mu REAL,
  trading_margin_avg REAL,
  fetch_log_id TEXT REFERENCES cerc_fetch_log(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Who traded, from the CERC monthly report: each trading licensee's share of
-- what licensees transacted (Table 2), and every entity's sale and purchase in
-- bilateral, DAM, GDAM, HP-DAM and RTM (the entity-wise volume tables). The
-- tables are renumbered every year, so they are found by their titles.
CREATE TABLE IF NOT EXISTS cerc_participants (
  id TEXT PRIMARY KEY,
  report_period TEXT NOT NULL,
  segment TEXT NOT NULL,               -- TRADING_LICENSEE / BILATERAL / DAM / GDAM / HP-DAM / RTM
  side TEXT NOT NULL,                  -- SELL / BUY; ALL for a licensee's share of all it transacted
  rank INTEGER NOT NULL,               -- position in the table as CERC printed it
  entity_name TEXT NOT NULL,
  volume_mu REAL,                      -- NULL for licensees: CERC prints only the share
  share_percent REAL,
  source_table TEXT,                   -- the table's number in that month's report, e.g. Table-31
  fetch_log_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cerc_participants_lookup
  ON cerc_participants(report_period, segment, side, rank);
CREATE INDEX IF NOT EXISTS idx_cerc_participants_entity ON cerc_participants(entity_name);

-- Term-ahead markets on each exchange, contract type by contract type: TAM,
-- green TAM and high-price TAM. Until April 2025 CERC printed one table per
-- market and exchange; from May 2025 it splits each into "intraday and
-- contingency" and "term ahead". The contract type says which it is either way,
-- so months on both sides of the split compare.
CREATE TABLE IF NOT EXISTS cerc_term_ahead (
  id TEXT PRIMARY KEY,
  report_period TEXT NOT NULL,
  market TEXT NOT NULL,                -- TAM / GTAM / HP-TAM
  exchange TEXT NOT NULL,              -- IEX / PXIL / HPX
  contract_type TEXT NOT NULL,         -- INTRADAY / DAY_AHEAD_CONTINGENCY / DAILY / WEEKLY / MONTHLY / ANY_DAY_SINGLE_SIDED / OTHER
  contract_label TEXT NOT NULL,        -- as CERC printed it
  volume_mu REAL,
  -- NULL where nothing was scheduled: the report prints 0 there, and a zero
  -- price would chart as electricity given away.
  price_rs_kwh REAL,
  source_table TEXT,
  fetch_log_id TEXT,
  UNIQUE (report_period, market, exchange, contract_type, contract_label)
);
CREATE INDEX IF NOT EXISTS idx_cerc_term_ahead_lookup ON cerc_term_ahead(report_period, market, exchange);

-- The same tables' footers: how much the top five took and the
-- Herfindahl-Hirschman index CERC computes for the segment.
CREATE TABLE IF NOT EXISTS cerc_market_concentration (
  id TEXT PRIMARY KEY,
  report_period TEXT NOT NULL,
  segment TEXT NOT NULL,
  side TEXT NOT NULL,
  entity_count INTEGER,
  total_volume_mu REAL,
  top5_volume_mu REAL,
  top5_share_percent REAL,             -- percent, whichever scale the table printed it in
  hhi REAL,                            -- 0 to 1, as CERC prints it
  source_table TEXT,
  fetch_log_id TEXT,
  UNIQUE (report_period, segment, side)
);

-- Effective-dated open-access charge rates. The ISET ledger shows these are not
-- constant — ISTS tariffs are revised periodically and STU charges differ by
-- state — so a rate is looked up by charge_name for a given date rather than
-- hard-coded. A row is valid from effective_from until effective_to (NULL = still
-- current); a revision is a new row with the old one's effective_to closed off.
CREATE TABLE IF NOT EXISTS rate_master (
  id TEXT PRIMARY KEY,
  rate_category TEXT NOT NULL,      -- ISTS / STU / RLDC / SLDC / NOAR_FEE / OPERATING
  charge_name TEXT NOT NULL,        -- lookup key, e.g. 'West Bengal STU', 'ISTS', 'NOAR Application Fee'
  region TEXT,                      -- state / RLDC qualifier where relevant
  rate_value REAL NOT NULL,
  unit TEXT NOT NULL,               -- Rs/MWh, Rs/day, Rs/application
  effective_from TEXT NOT NULL,     -- YYYY-MM-DD inclusive
  effective_to TEXT,                -- YYYY-MM-DD inclusive; NULL = open-ended
  note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rate_master_lookup ON rate_master(charge_name, effective_from);

-- Alias table so the many spellings of one counterparty resolve to a single
-- canonical entity. The ISET ledger alone carries four spellings of GACL; without
-- this an import would create four "customers" and split their exposure. Match is
-- on normalized_name (lowercased, punctuation/suffix-stripped), which is unique.
CREATE TABLE IF NOT EXISTS entity_aliases (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  alias_name TEXT NOT NULL,         -- the spelling as it appears in a source document
  normalized_name TEXT NOT NULL,    -- canonical match key
  source TEXT,                      -- LEDGER / MANUAL / IMPORT
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_aliases_norm ON entity_aliases(normalized_name);

-- Persistent per-series invoice counters backing the SJVN invoice number format
-- SJVN/{ENERGY|OA|MARGIN}/{CLIENT}/{YYYYMM}/{SEQ}. In the ISET ledger the SEQ is a
-- running register line per series per client (ENERGY 144,145… ; OA 263,264,265…),
-- continuous across months, so the counter is keyed by series_type + client_code.
CREATE TABLE IF NOT EXISTS invoice_counters (
  id TEXT PRIMARY KEY,
  series_type TEXT NOT NULL,        -- ENERGY / OA / MARGIN
  client_code TEXT NOT NULL,        -- short code, e.g. KREATE, GACL
  next_seq INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_counters_series ON invoice_counters(series_type, client_code);

-- Running client account ledger for the trading desk: every invoice, payment and
-- netting set-off posts a credit/debit line here with the carried balance. Backs
-- the billing-settlement ledger and netting views.
CREATE TABLE IF NOT EXISTS client_ledgers (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  transaction_type TEXT NOT NULL,       -- INVOICE / PAYMENT / SET_OFF
  reference_id TEXT,                     -- invoice id, netting ref, etc.
  credit REAL NOT NULL DEFAULT 0,
  debit REAL NOT NULL DEFAULT 0,
  running_balance REAL NOT NULL DEFAULT 0,
  description TEXT,
  timestamp TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_client_ledgers_client ON client_ledgers(client_id, timestamp);

-- Period Statement of Account per trading client (opening/closing balance,
-- invoiced vs paid). Backs the billing-settlement SOA view.
CREATE TABLE IF NOT EXISTS settlement_statements (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  period TEXT NOT NULL,
  opening_balance REAL NOT NULL DEFAULT 0,
  total_invoiced REAL NOT NULL DEFAULT 0,
  total_paid REAL NOT NULL DEFAULT 0,
  closing_balance REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Vendor/agency master for TDS. These are the grid and government agencies SJVN
-- withholds tax against on open-access charges (CTUIL for ISTS, GRID-INDIA for
-- RLDC, the state STUs/SLDCs). PANs are the real ones from the ISET ledger. The
-- default section/rate is what applies to their charges: open-access and
-- transmission charges attract Section 194C at 2% (company) or 1% (individual /
-- HUF).
CREATE TABLE IF NOT EXISTS tds_vendors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pan TEXT,
  category TEXT,                    -- CTU / RLDC / STU / SLDC / OTHER
  default_section TEXT NOT NULL DEFAULT '194C' CHECK (default_section IN ('194Q','194C','194J','NONE')),
  default_rate REAL NOT NULL DEFAULT 0.02,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tds_vendors_name ON tds_vendors(name);

-- TDS deduction register: every tax SJVN withholds from a vendor payment, plus
-- the challan detail that proves it was deposited with the government. A row is
-- DEDUCTED until a challan is recorded, then DEPOSITED. Backs the vendor-wise
-- liability view and Form-26Q preparation. vendor_name/pan are denormalised so a
-- row stands on its own even if the vendor master changes later.
CREATE TABLE IF NOT EXISTS tds_ledger (
  id TEXT PRIMARY KEY,
  vendor_id TEXT REFERENCES tds_vendors(id),
  vendor_name TEXT NOT NULL,
  vendor_pan TEXT,
  section TEXT NOT NULL DEFAULT '194C',
  rate REAL NOT NULL DEFAULT 0,         -- fraction (0.10 = 10%, 0.001 = 0.1%)
  taxable_amount REAL NOT NULL DEFAULT 0,
  tds_amount REAL NOT NULL DEFAULT 0,
  reference_type TEXT,                  -- OA_APPLICATION / ENERGY_INVOICE / MANUAL
  reference_no TEXT,                    -- application no, invoice no
  period TEXT,                          -- YYYY-MM the deduction belongs to
  deducted_date TEXT,
  challan_no TEXT,                      -- NULL until deposited with the government
  challan_date TEXT,
  paid_to_govt_date TEXT,
  status TEXT NOT NULL DEFAULT 'DEDUCTED' CHECK (status IN ('DEDUCTED','DEPOSITED')),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tds_ledger_vendor ON tds_ledger(vendor_name, period);
CREATE INDEX IF NOT EXISTS idx_tds_ledger_status ON tds_ledger(status);

-- Snapshot of an open-access charge estimate. The itemised legs are computed from
-- the effective-dated rate_master and stored as JSON so an estimate stays exactly
-- as it was priced even if a rate is later revised. Optionally linked to the
-- bilateral transaction it was computed for.
CREATE TABLE IF NOT EXISTS oa_charge_estimates (
  id TEXT PRIMARY KEY,
  bilateral_id TEXT REFERENCES bilateral_transactions(id),
  quantum_mwh REAL NOT NULL DEFAULT 0,
  days INTEGER NOT NULL DEFAULT 1,
  on_date TEXT,
  injection_state TEXT,
  drawal_state TEXT,
  total REAL NOT NULL DEFAULT 0,
  seller_total REAL NOT NULL DEFAULT 0,
  buyer_total REAL NOT NULL DEFAULT 0,
  breakdown_json TEXT,             -- full line_items array as returned by the calculator
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_oa_estimates_bilateral ON oa_charge_estimates(bilateral_id, created_at);

-- Day-wise schedule performance: what the seller had available, what the buyer
-- requested, what was actually scheduled, and which side fell short. The ISET
-- ledger tracks this daily (not per 15-min block, which is what
-- bilateral_schedules holds), and it is the basis for counterparty reliability
-- scoring. One row per contract-day, so a re-import updates rather than doubles.
CREATE TABLE IF NOT EXISTS schedule_deviations (
  id TEXT PRIMARY KEY,
  bilateral_id TEXT REFERENCES bilateral_transactions(id),
  contract_ref TEXT,                    -- LOA / contract label when no bilateral row
  counterparty TEXT,                    -- seller on the contract, held here because
                                        -- the schedule is contract-wide, not per buyer
  schedule_date TEXT NOT NULL,
  availability_mwh REAL NOT NULL DEFAULT 0,
  requested_mwh REAL NOT NULL DEFAULT 0,
  scheduled_mwh REAL NOT NULL DEFAULT 0,
  buyer_default_mwh REAL NOT NULL DEFAULT 0,   -- buyer failed to take
  seller_default_mwh REAL NOT NULL DEFAULT 0,  -- seller failed to deliver
  remark TEXT,
  source TEXT NOT NULL DEFAULT 'LEDGER_IMPORT',
  -- Set when a shortfall on this day has been notified, so the sweep alerts once
  -- per incident rather than on every run.
  alerted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sched_dev_day ON schedule_deviations(contract_ref, schedule_date);
CREATE INDEX IF NOT EXISTS idx_sched_dev_bilateral ON schedule_deviations(bilateral_id, schedule_date);

-- Day-wise energy settlement: what SJVN paid the seller and billed the buyer for
-- the same energy on the same day. The ledger keeps both sides on one row, which
-- is what makes the trading margin checkable per day rather than only in
-- aggregate — margin_rate should equal the contract's margin on every single day.
CREATE TABLE IF NOT EXISTS energy_settlements (
  id TEXT PRIMARY KEY,
  contract_ref TEXT,
  settlement_date TEXT NOT NULL,
  energy_kwh REAL NOT NULL DEFAULT 0,
  purchase_rate REAL,                   -- Rs/kWh paid to the seller
  purchase_amount REAL NOT NULL DEFAULT 0,
  purchase_tds REAL NOT NULL DEFAULT 0,
  sale_rate REAL,                       -- Rs/kWh billed to the buyer
  sale_amount REAL NOT NULL DEFAULT 0,
  sale_tds REAL NOT NULL DEFAULT 0,
  margin_rate REAL,                     -- sale_rate - purchase_rate
  margin_amount REAL NOT NULL DEFAULT 0,
  net_receivable REAL NOT NULL DEFAULT 0,
  actual_receipt REAL NOT NULL DEFAULT 0,
  receipt_difference REAL NOT NULL DEFAULT 0,
  receipt_date TEXT,
  source TEXT NOT NULL DEFAULT 'LEDGER_IMPORT',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_energy_settle_day ON energy_settlements(contract_ref, settlement_date);

-- Actual open-access charges as billed per application, so an estimate can be
-- reconciled against what was really charged. The Application Ledger prices every
-- application's legs; the OA Bills sheet holds only a single clean historical row
-- (the rest carry #REF! formula errors), so the applications are the usable source.
CREATE TABLE IF NOT EXISTS oa_application_charges (
  id TEXT PRIMARY KEY,
  application_no TEXT NOT NULL,
  approval_no TEXT,
  buyer TEXT,
  application_date TEXT,
  approved_mwh REAL NOT NULL DEFAULT 0,
  ists_actual REAL NOT NULL DEFAULT 0,
  application_fee_actual REAL NOT NULL DEFAULT 0,
  rldc_fee_actual REAL NOT NULL DEFAULT 0,
  total_actual REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'LEDGER_IMPORT',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_oa_app_charges_no ON oa_application_charges(application_no);

-- Energy banked under a PPA. Generation the buyer could not take is credited to
-- the seller and may be drawn back within the banking cycle; whatever is still
-- unused when the cycle closes is settled in cash, but at a discount to tariff
-- (75% by regulation) rather than at full rate — banking is a carry-forward
-- facility, not a guaranteed sale.
CREATE TABLE IF NOT EXISTS energy_banking (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  cycle TEXT NOT NULL,                  -- the banking cycle, e.g. a financial year
  period_month TEXT,                    -- the month the energy was banked in
  banked_mwh REAL NOT NULL DEFAULT 0,
  drawn_mwh REAL NOT NULL DEFAULT 0,    -- taken back out within the cycle
  tariff_per_unit REAL NOT NULL DEFAULT 0,
  cycle_ends_on TEXT NOT NULL,
  settlement_pct REAL NOT NULL DEFAULT 75,
  settled_mwh REAL NOT NULL DEFAULT 0,
  settlement_amount REAL NOT NULL DEFAULT 0,
  settled_on TEXT,
  settlement_invoice_id TEXT REFERENCES invoices(id),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DRAWN','SETTLED','EXPIRED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_energy_banking_contract ON energy_banking(contract_id, cycle);
CREATE INDEX IF NOT EXISTS idx_energy_banking_open ON energy_banking(status, cycle_ends_on);

-- Both legs of the trading desk's cash cycle in one register: money owed to SJVN
-- by the buyer (INFLOW) and money SJVN owes the seller (OUTFLOW). The ledger keeps
-- these on separate sheets, so a net cash position could not be seen; holding both
-- here is what makes the payment-cycle view possible. Amounts are gross, with the
-- TDS withheld and the net actually settled recorded alongside.
CREATE TABLE IF NOT EXISTS cashflow_entries (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('INFLOW','OUTFLOW')),
  invoice_no TEXT NOT NULL,
  invoice_type TEXT,                    -- Energy Bill / OA Bill / vendor bill
  party TEXT,
  invoice_date TEXT,
  due_date TEXT,
  gross_amount REAL NOT NULL DEFAULT 0,
  tds_amount REAL NOT NULL DEFAULT 0,
  net_amount REAL NOT NULL DEFAULT 0,   -- gross less TDS: what should actually move
  paid_amount REAL NOT NULL DEFAULT 0,
  payment_date TEXT,                    -- NULL when unsettled
  payment_note TEXT,                    -- the ledger sometimes records terms instead of a date
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PARTIAL','SETTLED')),
  source TEXT NOT NULL DEFAULT 'LEDGER_IMPORT',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cashflow_invoice ON cashflow_entries(direction, invoice_no);
CREATE INDEX IF NOT EXISTS idx_cashflow_due ON cashflow_entries(due_date, direction);

-- Exchange contracts (ISET Create Exchange Contract). Schedule rows and free-form
-- commercial fields live in schedule_json / details_json so the create form can
-- evolve without a migration per ISET field.
CREATE TABLE IF NOT EXISTS exchange_contracts (
  id TEXT PRIMARY KEY,
  contract_type TEXT NOT NULL DEFAULT 'Exchange',
  portfolio_id TEXT,
  loa_no TEXT,
  ppa_no TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  compensation REAL,
  late_payment_surcharge REAL,
  rebate REAL,
  side TEXT NOT NULL CHECK (side IN ('Buyer','Seller')),
  carry_over TEXT NOT NULL DEFAULT 'No' CHECK (carry_over IN ('Yes','No')),
  client_id TEXT REFERENCES trading_clients(id),
  client_name TEXT,
  concerned_sldc TEXT,
  region TEXT,
  product TEXT,
  bidding_type TEXT,
  is_renewable TEXT NOT NULL DEFAULT 'No' CHECK (is_renewable IN ('Yes','No')),
  billing_type TEXT,
  bank_guarantee REAL,
  bank_guarantee_validity TEXT,
  client_registration_fee REAL,
  trading_margin REAL,
  application_fee REAL,
  remarks TEXT,
  schedule_json TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','CANCELLED','COMPLETED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exchange_contracts_dates ON exchange_contracts(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_exchange_contracts_client ON exchange_contracts(client_id);

-- ISET Power Exchange Bidding applications (schedule rows in schedule_json).
CREATE TABLE IF NOT EXISTS exchange_biddings (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES trading_clients(id),
  client_name TEXT NOT NULL,
  client_ref_no TEXT NOT NULL,
  exchange TEXT NOT NULL,
  segment TEXT NOT NULL,
  portfolio_id TEXT NOT NULL,
  contract_id TEXT REFERENCES exchange_contracts(id),
  contract_label TEXT,
  product_type TEXT NOT NULL,
  bidding_type TEXT NOT NULL,
  supply_start_date TEXT NOT NULL,
  supply_end_date TEXT NOT NULL,
  schedule_json TEXT,
  csv_filename TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('DRAFT','SUBMITTED','CANCELLED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- JSON array of `bids.id` created from this ISET application.
  bid_ids TEXT
);
CREATE INDEX IF NOT EXISTS idx_exchange_biddings_client ON exchange_biddings(client_id, created_at);
CREATE INDEX IF NOT EXISTS idx_exchange_biddings_dates ON exchange_biddings(supply_start_date, supply_end_date);

-- ISET Exchange Bidding (Latest) submissions — flattened into Bid Details Report rows.
CREATE TABLE IF NOT EXISTS exchange_bidding_latest (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE,
  client_id TEXT REFERENCES trading_clients(id),
  client_name TEXT NOT NULL,
  client_ref_no TEXT NOT NULL,
  contract_id TEXT REFERENCES exchange_contracts(id),
  contract_label TEXT,
  product_type TEXT NOT NULL,
  bid_type TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  bid_area_id TEXT NOT NULL,
  user_id TEXT,
  participant_id TEXT,
  portfolio_id TEXT,
  initiated_by TEXT,
  session TEXT,
  details_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Success',
  status_message TEXT NOT NULL DEFAULT 'Request Submitted Successfully.',
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- JSON array of `bids.id` created from this ISET submission.
  bid_ids TEXT
);
CREATE INDEX IF NOT EXISTS idx_exb_latest_created ON exchange_bidding_latest(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exb_latest_txn ON exchange_bidding_latest(transaction_id);

-- IEX Bid Book Request Report rows (DAM/RTM single/block). Payload lives in row_json.
CREATE TABLE IF NOT EXISTS iex_bid_book (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL CHECK (report_type IN ('DAM_SINGLE','DAM_BLOCK','RTM_SINGLE','RTM_BLOCK')),
  order_id TEXT,
  row_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_iex_bid_book_type ON iex_bid_book(report_type, created_at);

-- ISET Power Exchange Applications list (PX1/PX2 join the DAM `bids` they file).
CREATE TABLE IF NOT EXISTS exchange_applications (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL UNIQUE,
  application_date TEXT NOT NULL,
  portfolio_id TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT 'IEX',
  product TEXT NOT NULL,
  bid_type TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
  px1_status TEXT NOT NULL DEFAULT 'PENDING',
  px2_status TEXT NOT NULL DEFAULT 'PENDING',
  exchange_request_status TEXT NOT NULL DEFAULT 'PENDING',
  exchange_approval_status TEXT NOT NULL DEFAULT 'PENDING',
  contract_id TEXT,
  bid_ids TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ex_apps_date ON exchange_applications(application_date DESC);

-- ISET Update Charges / Update NOAR Details — charge breakdown per application.
CREATE TABLE IF NOT EXISTS exchange_charge_updates (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  noar_approval_id TEXT,
  sldc_approval_id TEXT,
  application_date TEXT,
  applicant_name TEXT,
  seller_name TEXT,
  sell_side_contract TEXT,
  buyer_name TEXT,
  purchase_side_contract TEXT,
  from_date TEXT,
  to_date TEXT,
  charges_json TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ex_charge_updates_app ON exchange_charge_updates(application_id, updated_at);

-- ESCert / ECERTS bid orders (ISET Order Entry + regulatory price checks).
CREATE TABLE IF NOT EXISTS escert_orders (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES trading_clients(id),
  entity_name TEXT NOT NULL,
  entity_id TEXT,
  exchange TEXT NOT NULL,
  portfolio_code TEXT NOT NULL,
  rec_type TEXT NOT NULL,
  price REAL NOT NULL,
  quantity INTEGER NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('Buy','Sell')),
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','EXECUTED','CANCELLED','REJECTED')),
  notional REAL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_escert_orders_created ON escert_orders(created_at DESC);

-- REC sell-side trade settlement (ISET REC Order form).
-- CP-83-85 §5 step 6: the IEX obligation report, as uploaded, and the REC
-- purchase and sale ledger built from it. The exchange's file is the record of
-- what a session obliged SJVN to pay or receive; rec_orders beside it is what
-- the desk keyed in, and the two are meant to agree.
CREATE TABLE IF NOT EXISTS rec_obligation_uploads (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  -- The same bytes twice is the same upload, not a second session.
  content_sha256 TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'IEX',
  sheet_name TEXT,
  session_from TEXT,
  session_to TEXT,
  line_count INTEGER NOT NULL DEFAULT 0,
  bought_qty REAL NOT NULL DEFAULT 0,
  sold_qty REAL NOT NULL DEFAULT 0,
  net_amount REAL NOT NULL DEFAULT 0,
  columns_mapped_json TEXT,             -- which column fed which field
  columns_ignored_json TEXT,            -- headings the parser did not recognise
  warnings_json TEXT,
  skipped_json TEXT,                    -- rows under the header that were not trades
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rec_obligation_lines (
  id TEXT PRIMARY KEY,
  upload_id TEXT NOT NULL REFERENCES rec_obligation_uploads(id) ON DELETE CASCADE,
  row_no INTEGER,
  trade_date TEXT NOT NULL,
  settlement_date TEXT,
  platform TEXT NOT NULL DEFAULT 'IEX',
  instrument TEXT,                      -- SOLAR / NON_SOLAR / as printed
  side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  quantity REAL NOT NULL,
  price_per_rec REAL,
  trade_value REAL,
  exchange_fee REAL,
  gst REAL,
  net_amount REAL,
  member_code TEXT,
  counterparty TEXT,
  reference_no TEXT,
  -- Which of the amounts above this platform computed rather than read, so a
  -- derived figure is never shown as one the exchange stated.
  derived_fields_json TEXT,
  raw_json TEXT,                        -- the row exactly as the sheet held it
  -- A corrected report updates the trade it corrects instead of duplicating it.
  line_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_obligation_lines_date ON rec_obligation_lines(trade_date, side);
CREATE INDEX IF NOT EXISTS idx_rec_obligation_lines_upload ON rec_obligation_lines(upload_id);

CREATE TABLE IF NOT EXISTS rec_orders (
  id TEXT PRIMARY KEY,
  trade_date TEXT NOT NULL,
  rec_placed_for_sale REAL,
  bid_rate REAL,
  total_recs_sold REAL NOT NULL,
  discovered_rate REAL NOT NULL,
  trade_obligation REAL,
  gst_on_trade_obligation REAL,
  exchange_fees REAL,
  gst_on_exchange_fees REAL,
  net_revenue REAL,
  buyer_name TEXT,
  invoice_no TEXT,
  recs_bought REAL,
  base_amount REAL,
  tax_amount REAL,
  total_amount REAL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','CANCELLED')),
  -- The executed bid this settlement was raised from, when it came off the desk.
  bid_id TEXT,
  -- SETTLEMENT rows are derived from an execution that moved certificates;
  -- MANUAL rows were keyed in against a trade settled outside the desk flow and
  -- have no ledger movement behind them. Revenue reporting has to be able to
  -- tell them apart, or a hand-entered order double-counts a settled one.
  generated_from TEXT CHECK (generated_from IN ('MANUAL','SETTLEMENT')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_orders_trade_date ON rec_orders(trade_date DESC);

-- REC bid entry (ISET REC Order Entry) with regulatory price checks.
CREATE TABLE IF NOT EXISTS rec_bids (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES trading_clients(id),
  entity_name TEXT NOT NULL,
  entity_id TEXT,
  exchange TEXT NOT NULL,
  portfolio_code TEXT NOT NULL,
  rec_type TEXT NOT NULL,
  price REAL NOT NULL,
  quantity INTEGER NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('Buy','Sell')),
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','EXECUTED','CANCELLED','REJECTED')),
  notional REAL,
  -- What the exchange session actually did with the bid, and what it settled to.
  -- Certificates only leave (or enter) the ledger on execution, at the rate the
  -- session discovered — which is rarely the rate that was bid.
  approved_by TEXT,
  executed_quantity INTEGER,
  discovered_rate REAL,
  trade_date TEXT,
  rec_order_id TEXT,
  reject_reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_bids_created ON rec_bids(created_at DESC);

-- Bilateral Format Generation / Bidding applications (ISET Application For Format Generation).
CREATE TABLE IF NOT EXISTS bilateral_biddings (
  id TEXT PRIMARY KEY,
  applicant TEXT NOT NULL DEFAULT 'SJVN Limited',
  seller_name TEXT,
  seller_id TEXT,
  seller_injecting_point TEXT,
  seller_utility TEXT,
  seller_sldc TEXT,
  seller_region TEXT,
  seller_contract_id TEXT,
  seller_contract_no TEXT,
  buyer_name TEXT,
  buyer_id TEXT,
  buyer_drawal_point TEXT,
  buyer_utility TEXT,
  buyer_sldc TEXT,
  buyer_region TEXT,
  buyer_contract_id TEXT,
  buyer_contract_no TEXT,
  under_gtam TEXT NOT NULL DEFAULT 'No' CHECK (under_gtam IN ('Yes','No')),
  access_type TEXT NOT NULL DEFAULT 'T-GNA' CHECK (access_type IN ('GNA','T-GNA')),
  accept_partial TEXT NOT NULL DEFAULT 'No' CHECK (accept_partial IN ('Yes','No')),
  application_type TEXT NOT NULL,
  route TEXT NOT NULL,
  alternate_route TEXT,
  generating_sources_json TEXT,
  schedule_json TEXT,
  csv_filename TEXT,
  declaration_accepted INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','CANCELLED')),
  -- The bilateral contract this application was converted into, once the desk
  -- has supplied the commercial terms the format-generation form does not carry.
  transaction_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bilateral_biddings_created ON bilateral_biddings(created_at DESC);

-- Bilateral Format applications list (ISET Bilateral Applications).
CREATE TABLE IF NOT EXISTS bilateral_applications (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL UNIQUE,
  application_date TEXT NOT NULL,
  applicant TEXT NOT NULL DEFAULT 'SJVN Limited',
  seller_name TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  bidding_id TEXT,
  seller_contract_no TEXT,
  buyer_contract_no TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','CANCELLED')),
  -- Set once the application behind this row has been converted into a contract.
  transaction_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bilateral_applications_date ON bilateral_applications(application_date DESC);
CREATE INDEX IF NOT EXISTS idx_bilateral_applications_appid ON bilateral_applications(application_id);

-- ISET View Bills invoice registers (Trading Margin / Exchange OA / Exchange Energy / Bilateral Energy).
CREATE TABLE IF NOT EXISTS view_bill_invoices (
  id TEXT PRIMARY KEY,
  bill_type TEXT NOT NULL CHECK (bill_type IN (
    'TRADING_MARGIN','EXCHANGE_OA','EXCHANGE_ENERGY','BILATERAL_ENERGY','BILATERAL_OA','BILATERAL_SLDC','TRADING_LPS'
  )),
  client_name TEXT NOT NULL,
  invoice_no TEXT NOT NULL UNIQUE,
  invoice_amount REAL NOT NULL DEFAULT 0,
  invoice_date TEXT NOT NULL,
  invoice_due_date TEXT,
  supply_from_date TEXT,
  supply_to_date TEXT,
  invoice_generated_on TEXT,
  received_amount REAL,
  payment_date TEXT,
  tds_rate REAL,
  tds_deducted REAL,
  bank_name TEXT,
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CANCELLED')),
  -- Provenance for a generated (as opposed to hand-entered) bill: the bilateral
  -- transaction it was settled from, the quantum and rate it was priced at, and
  -- the itemised breakup, so an invoice can be read back to its schedule blocks.
  bilateral_id TEXT REFERENCES bilateral_transactions(id),
  exchange_contract_id TEXT REFERENCES exchange_contracts(id),
  quantum_mwh REAL,
  rate_per_unit REAL,
  gst_amount REAL,
  breakup_json TEXT,
  -- PROVISIONAL until every block in the supply period carries metered actuals.
  settlement_basis TEXT CHECK (settlement_basis IN ('PROVISIONAL','FINAL')),
  generated_from TEXT CHECK (generated_from IN ('MANUAL','SETTLEMENT')),
  supersedes_invoice_id TEXT REFERENCES view_bill_invoices(id),
  superseded_by_invoice_id TEXT REFERENCES view_bill_invoices(id),
  cancel_reason TEXT,
  -- The buyer this bill is for, where a bilateral transaction's power is split
  -- between buyers; NULL for a transaction billed to its one buyer. Part of what
  -- makes a bill a duplicate, so two buyers can each be billed for one period.
  bilateral_buyer TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_view_bill_type_date ON view_bill_invoices(bill_type, invoice_date DESC);
-- idx_view_bill_bilateral is created by migrateViewBillSettlementColumns, not
-- here: on a database that predates those columns the table already exists, so
-- CREATE TABLE IF NOT EXISTS above is a no-op and indexing bilateral_id at this
-- point would fail before the migration has had a chance to add it.

-- Bill of Supply register (ISET Supply Bill Entry).
--
-- Electricity is outside GST, so a supply of power is billed on a Bill of
-- Supply rather than a tax invoice. The register keeps the line the bill was
-- raised on — HSN, quantity, rate — and the rebate applied to it, which is what
-- the Report of Supply Bill reads.
CREATE TABLE IF NOT EXISTS bill_of_supply (
  id TEXT PRIMARY KEY,
  bill_no TEXT NOT NULL UNIQUE,
  client_id TEXT REFERENCES trading_clients(id),
  client_name TEXT NOT NULL,
  seller_name TEXT,
  buyer_name TEXT,
  contract_no TEXT,
  bilateral_id TEXT REFERENCES bilateral_transactions(id),
  invoice_date TEXT NOT NULL,
  invoice_due_date TEXT,
  supply_from_date TEXT NOT NULL,
  supply_to_date TEXT NOT NULL,
  description TEXT,
  hsn_code TEXT,
  quantity REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'MWh',
  rate REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  rebate_percent REAL NOT NULL DEFAULT 0,
  amount_after_rebate REAL NOT NULL DEFAULT 0,
  document_id TEXT REFERENCES documents(id),
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CANCELLED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bill_of_supply_date ON bill_of_supply(invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_bill_of_supply_client ON bill_of_supply(client_name, invoice_date DESC);

-- CSV file uploads from ISET Uploader screens (charges / RLDC schedule / refunds).
CREATE TABLE IF NOT EXISTS csv_uploads (
  id TEXT PRIMARY KEY,
  upload_kind TEXT NOT NULL CHECK (upload_kind IN (
    'CHARGES','RLDC_SCHEDULE','REFUND','REFUND_LATEST','MMR_EXCEL'
  )),
  start_date TEXT,
  end_date TEXT,
  reading_date TEXT,
  revision_no TEXT,
  charges_type TEXT,
  upload_type TEXT,
  rldc TEXT,
  filename TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','PROCESSED','FAILED','CANCELLED')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_csv_uploads_kind ON csv_uploads(upload_kind, created_at DESC);

-- PXIL Order Creation / Summary (ISET Pxil Order screens).
CREATE TABLE IF NOT EXISTS pxil_orders (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES trading_clients(id),
  contract_id TEXT REFERENCES exchange_contracts(id),
  transaction_code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  nor TEXT NOT NULL,
  tm_id TEXT NOT NULL,
  reference_no TEXT NOT NULL UNIQUE,
  tac_id TEXT NOT NULL,
  order_type TEXT NOT NULL,
  product_code TEXT NOT NULL,
  quantity REAL NOT NULL,
  price REAL NOT NULL,
  delivery_date_from TEXT NOT NULL,
  delivery_date_to TEXT NOT NULL,
  from_time TEXT NOT NULL,
  to_time TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('Seller','Buyer')),
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','BID_PLACED','CANCELLED','REJECTED')),
  bid_placed_at TEXT,
  bid_ids TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pxil_orders_created ON pxil_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pxil_orders_ref ON pxil_orders(reference_no);

-- ISET Reports section snapshot rows (API / registration / NOAR / NRLDC / TDS / schedules / dues).
CREATE TABLE IF NOT EXISTS iset_report_rows (
  id TEXT PRIMARY KEY,
  report_kind TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_iset_report_kind ON iset_report_rows(report_kind, sort_order);

-- ── ISET Reports: typed domain tables (live API source) ─────────────────────
CREATE TABLE IF NOT EXISTS cea_api_catalog (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  link TEXT NOT NULL,
  fetched_upto TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cea_scraped_reports (
  id TEXT PRIMARY KEY,
  month INTEGER,
  year INTEGER,
  category TEXT,
  file_path TEXT,
  scraped_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cea_installed_capacity (
  id TEXT PRIMARY KEY,
  month_year TEXT,
  state TEXT,
  sector TEXT,
  capacity_mw REAL
);

CREATE TABLE IF NOT EXISTS cea_power_supply (
  id TEXT PRIMARY KEY,
  month_year TEXT,
  state TEXT,
  energy_req REAL,
  energy_avail REAL,
  peak_demand REAL,
  peak_met REAL
);

CREATE TABLE IF NOT EXISTS client_registrations (
  id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  reference_no TEXT NOT NULL UNIQUE,
  short_name TEXT,
  registered_company_name TEXT,
  unit_address TEXT,
  company_address TEXT,
  state TEXT,
  category_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_client_reg_category ON client_registrations(category_name);

CREATE TABLE IF NOT EXISTS noar_approval_entries (
  id TEXT PRIMARY KEY,
  application_no TEXT NOT NULL,
  applicant_name TEXT,
  seller_name TEXT,
  buyer_name TEXT,
  from_date TEXT,
  to_date TEXT,
  applied_capacity_mwh REAL,
  approved_capacity_mwh REAL,
  approval_no TEXT,
  approval_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_noar_approval_app ON noar_approval_entries(application_no);

-- What the NOAR registry itself says about SJVN's bilateral open-access
-- applications, pulled from the Trader API (ApplicantBilateralApplicationData).
-- Kept apart from bilateral_transactions on purpose: this is the registry's
-- record, ours is the desk's, and the point of holding both is to see where
-- they disagree. One row per application revision — NOAR re-issues an
-- application under a new RevisionNo rather than editing it in place.
CREATE TABLE IF NOT EXISTS noar_api_applications (
  id TEXT PRIMARY KEY,
  noar_app_id INTEGER,                  -- NOAR's own Id for the application
  application_no TEXT NOT NULL,
  revision_no INTEGER NOT NULL DEFAULT 0,
  applicant_id TEXT,
  applicant_name TEXT,
  seller_id TEXT,
  seller_name TEXT,
  seller_state_id INTEGER,
  buyer_id TEXT,
  buyer_name TEXT,
  buyer_state_id INTEGER,
  from_date TEXT,
  to_date TEXT,
  primary_route TEXT,
  alternate_route TEXT,
  is_alternate_route_enabled INTEGER NOT NULL DEFAULT 0,
  re_type_id INTEGER,
  created_on TEXT,
  applied_mwh REAL,
  approved_mwh REAL,
  scheduled_mwh REAL,
  -- NOAR returns these as bare integers and the trader API guide defines no
  -- enumeration for them, so they are stored as received and not interpreted.
  bid_status INTEGER,
  congestion_status INTEGER,
  status_code INTEGER,
  payment_status INTEGER,
  approval_no TEXT,
  is_rejected INTEGER NOT NULL DEFAULT 0,
  -- The bilateral transaction this was matched to, NULL when NOAR holds an
  -- application the platform has no record of.
  transaction_id TEXT REFERENCES bilateral_transactions(id),
  approved_summary_json TEXT,           -- block-wise approved quantum
  applied_summary_json TEXT,            -- block-wise applied quantum
  raw_json TEXT,                        -- the element exactly as NOAR sent it
  source_env TEXT,                      -- PRODUCTION / TEST / STUB
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (application_no, revision_no)
);
CREATE INDEX IF NOT EXISTS idx_noar_api_app_no ON noar_api_applications(application_no);
CREATE INDEX IF NOT EXISTS idx_noar_api_txn ON noar_api_applications(transaction_id);
CREATE INDEX IF NOT EXISTS idx_noar_api_dates ON noar_api_applications(from_date, to_date);

CREATE TABLE IF NOT EXISTS nrldc_refunds (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  approval_no TEXT,
  from_date TEXT,
  to_date TEXT,
  applicant TEXT,
  refund_mwh_curtailment REAL NOT NULL DEFAULT 0,
  refund_amt_curtailment REAL NOT NULL DEFAULT 0,
  refund_amt_waiver REAL NOT NULL DEFAULT 0,
  refund_reason TEXT,
  net_payable REAL NOT NULL DEFAULT 0,
  received REAL NOT NULL DEFAULT 0,
  refund_from_rldc REAL NOT NULL DEFAULT 0,
  rldc TEXT NOT NULL DEFAULT 'NRLDC',
  is_latest INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_nrldc_refunds_latest ON nrldc_refunds(is_latest, from_date DESC);

CREATE TABLE IF NOT EXISTS compensation_reconciliation (
  id TEXT PRIMARY KEY,
  delivery_date TEXT,
  purchase_contract TEXT,
  purchase_contracted_mwh REAL,
  scheduled_availability_mwh REAL,
  purchase_default_mwh REAL,
  purchase_default_pct REAL,
  purchase_compensation REAL,
  sale_contract TEXT,
  sale_contracted_mwh REAL,
  scheduled_requisition_mwh REAL,
  sale_default_mwh REAL,
  sale_default_pct REAL,
  sale_compensation REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tds_format_entries (
  id TEXT PRIMARY KEY,
  nodal_rldc TEXT,
  application_no TEXT,
  noar_fee REAL,
  approval_no TEXT,
  stoa_posoco REAL, stoa_ctu REAL, stoa_seller_stu REAL, stoa_buyer_stu REAL,
  stoa_seller_sldc REAL, stoa_buyer_sldc REAL, total_stoa REAL,
  payment_date TEXT,
  vendor_posoco TEXT, pan_posoco TEXT, tds_posoco REAL,
  vendor_ctu TEXT, pan_ctu TEXT, tds_ctu REAL,
  vendor_seller_sldc TEXT, name_seller_sldc TEXT, pan_seller_sldc TEXT, tds_seller_sldc REAL,
  vendor_seller_stu TEXT, name_seller_stu TEXT, pan_seller_stu TEXT, tds_seller_stu REAL,
  vendor_buyer_sldc TEXT, name_buyer_sldc TEXT, pan_buyer_sldc TEXT, tds_buyer_sldc REAL,
  vendor_buyer_stu TEXT, name_buyer_stu TEXT, pan_buyer_stu TEXT, tds_buyer_stu REAL,
  total_tds REAL, net_payment REAL,
  actual_stoa_paid REAL, actual_tds_paid REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS daily_schedule_entries (
  id TEXT PRIMARY KEY,
  buyer_contract TEXT,
  seller_contract TEXT,
  delivery_from TEXT,
  delivery_to TEXT,
  seller_availability REAL,
  buyer_request REAL,
  remarks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS implemented_schedule_summary (
  id TEXT PRIMARY KEY,
  reading_date TEXT,
  seller_name TEXT,
  buyer_name TEXT,
  seller_schedule_mwh REAL,
  buyer_schedule_mwh REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS implemented_schedule_blocks (
  id TEXT PRIMARY KEY,
  seller_name TEXT,
  seller_state TEXT,
  buyer_name TEXT,
  buyer_state TEXT,
  trader_name TEXT,
  reading_date TEXT,
  time_block INTEGER,
  seller_schedule_mw REAL,
  buyer_schedule_mw REAL,
  schedule_type TEXT,
  approval_no TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS outstanding_dues (
  id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  bill_type TEXT,
  bill_date TEXT,
  bill_due_date TEXT,
  bill_amount REAL NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  outstanding_amount REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS registration_category_stats (
  category_name TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS generic_report_entries (
  id TEXT PRIMARY KEY,
  report_kind TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_generic_report_kind ON generic_report_entries(report_kind, sort_order);

-- NOC Updation (ERP): the standing clearance an RLDC/SLDC issues against a
-- client, plus the injection/drawal blocks it clears. ISET enters the header
-- once and the order lines beneath it, so the two are stored that way: a
-- clearance with no lines is not a clearance anyone can schedule against.
CREATE TABLE IF NOT EXISTS noc_updations (
  id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  client_id TEXT NOT NULL,
  noar_id TEXT NOT NULL,
  issuing_authority TEXT NOT NULL,          -- name of the RLDC / SLDC issuing the NOC
  noc_reference_no TEXT NOT NULL,
  noc_valid_from TEXT NOT NULL,
  noc_valid_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',    -- ACTIVE | CANCELLED
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_noc_updations_client ON noc_updations(client_id, noc_valid_from);

CREATE TABLE IF NOT EXISTS noc_updation_orders (
  id TEXT PRIMARY KEY,
  noc_id TEXT NOT NULL REFERENCES noc_updations(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL DEFAULT 1,
  direction TEXT NOT NULL DEFAULT 'INJECTION',   -- INJECTION | DRAWAL
  energy_source TEXT NOT NULL DEFAULT 'CONVENTIONAL',
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  hour_from TEXT NOT NULL,                        -- HH:MM block start
  hour_to TEXT NOT NULL,                          -- HH:MM block end
  quantum_mw REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_noc_updation_orders_noc ON noc_updation_orders(noc_id, line_no);

-- ─────────────────────────────────────────────────────────────────────────────
-- Hydro station billing (NJHPS-style CERC two-part bill)
--
-- The generator_bills table above bills one beneficiary at a time from a handful
-- of inputs. The bill SJVN's Commercial & System Operation Department actually
-- issues for Nathpa Jhakri is a different animal: one bill per station per month
-- that computes the station's charges once (A/C/E/EE blocks) and then splits
-- every rupee across the beneficiaries of the station in the proportions the
-- NRPC Regional Energy Account fixes. These three tables hold that bill.

-- Who the station's energy is allocated to, and in what proportion.
--
-- Only pct_rea is stored as money-bearing input: it is column B of the REA
-- allocation sheet — the weighted average % including 22% equity and 12% free
-- power, after the SoR share has been reallocated to HPSEB — and it sums to 100
-- across the station. Everything the bill charges on is derived from it:
--
--   excluding free power   = pct_rea, less FEHS for the home state that receives
--                            the free power (GoHP on NJHPS); sums to 100 - FEHS
--   proportionate          = the above / (1 - FEHS/100); sums back to 100
--
-- Storing the derived columns would let them drift out of step with FEHS on the
-- contract, so they are computed at bill time instead (services/hydroStationBill.js).
--
-- pct_incl_free is column A — the raw REA allocation before the SoR reallocation.
-- It appears on the allocation sheet the bill carries but no charge derives from
-- it, so it is nullable and purely for reproducing that sheet.
--
-- Rows are the billing-level parties, so a state billed through its discoms is
-- held as the discoms (TPDDL, BSES Rajdhani, ...) with parent_state naming the
-- state they roll up to on the allocation sheet.
CREATE TABLE IF NOT EXISTS hydro_beneficiary_allocations (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  -- Optional link to a registered entity; the REA names many beneficiaries that
  -- are not counterparties on this platform, so the name is the source of truth.
  beneficiary_id TEXT REFERENCES entities(id),
  parent_state TEXT,
  sr_no INTEGER,
  pct_incl_free REAL,
  pct_rea REAL NOT NULL,
  -- The state that receives the free energy (FEHS) and therefore carries the
  -- carve-out when the charging percentages are derived. Exactly one row per
  -- station should carry this.
  is_home_state INTEGER NOT NULL DEFAULT 0,
  -- The beneficiary that carries the rounding residue. A station's charge is a
  -- whole rupee and so is every beneficiary's share of it, so the shares rarely
  -- add back to the station total — the difference is a rupee or two. SJVN puts
  -- it on J & K in every table of every month seen, and the proportionate
  -- column (D) balances on the same row, so it is held as data rather than
  -- guessed at from the largest share. Exactly one row per sheet carries this.
  is_rounding_balance INTEGER NOT NULL DEFAULT 0,
  -- Column D as the sheet itself prints it, where the sheet gives it. Charges
  -- are billed on the printed six decimals, and dividing column C by the
  -- retained share does not always land on them: a discom's share worked out
  -- that way can differ in the sixth decimal, which on Nathpa Jhakri is nine
  -- rupees of capacity charge on that beneficiary. So where the sheet states
  -- the column it is held, and it is derived only where the sheet does not.
  pct_proportionate REAL,
  -- A discom's published share of its own state, as the state's sheet prints
  -- it: Rajasthan's 27.090 / 38.220 / 34.690. Two things read it — the "%age
  -- Share" column of the state's own sheet, and the division of the state's
  -- scheduled energy between its discoms. Dividing that energy on the rounded
  -- six-decimal allocation column instead moves four tenths of a kWh between
  -- Jaipur and Jodhpur, and a rupee of energy charge with it.
  pct_state_share REAL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  source_note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Table D2 of the Regional Energy Account: what each beneficiary was actually
-- scheduled for the month, in kWh.
--
-- The energy charge is each beneficiary's OWN scheduled energy at the station's
-- ECR, and that is not the same as the station's energy split on the allocation
-- percentages: Chandigarh's June 2026 schedule is 12,539,615 kWh where its share
-- of the station works out at 12,536,087 kWh, and on Rajasthan's discoms the gap
-- runs to tens of thousands of rupees. So the account's own column is held per
-- month and billed from, and the percentage split is only the fallback for a
-- month whose account has not been entered.
CREATE TABLE IF NOT EXISTS hydro_rea_beneficiary_energy (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  period_month TEXT NOT NULL,           -- YYYY-MM
  beneficiary_name TEXT NOT NULL,
  scheduled_kwh REAL NOT NULL,
  -- ACCOUNT where the figure is the account's own — the regional account's
  -- state row, the Delhi SLDC's licensee split, Himachal's split between GoHP
  -- and HPSEBL — and DERIVED where this platform worked it out from the state's
  -- lump. Neither the Delhi split nor the Himachal one is in the regional
  -- account, so a sync must leave an ACCOUNT row alone rather than replacing it
  -- with a derivation that cannot reproduce it.
  source TEXT NOT NULL DEFAULT 'DERIVED',
  source_note TEXT,                     -- e.g. "REA dated 01.07.2026, Table D2"
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, period_month, beneficiary_name)
);
CREATE INDEX IF NOT EXISTS idx_hydro_rea_energy_month
  ON hydro_rea_beneficiary_energy(contract_id, period_month);

-- The "In case of any discrepancy, contact the following" block at the foot of
-- every issued sheet. Three officers of the station's commercial desk, printed
-- in slot order, so a beneficiary with a query has a name and a number on the
-- document rather than having to find one.
CREATE TABLE IF NOT EXISTS hydro_station_officers (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  slot INTEGER NOT NULL,                -- 1, 2, 3 — left to right as printed
  name TEXT NOT NULL,
  designation TEXT,
  phone TEXT,
  mobile TEXT,
  fax TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, slot)
);

CREATE INDEX IF NOT EXISTS idx_hydro_alloc_contract
  ON hydro_beneficiary_allocations (contract_id, effective_from);

-- The station bill header: the A, C, E and EE blocks of the printed bill.
--
-- Every field is stored rather than recomputed on read, because a bill that has
-- been issued must keep showing the numbers it was issued with even after the
-- contract's AFC, NAPAF or allocation master is revised.
--
-- Energy is held in kWh throughout this table, matching the printed bill; the
-- MWh figures (a2/a5/a6) are the design-energy constants and stay in MWh, again
-- as printed.
CREATE TABLE IF NOT EXISTS hydro_station_bills (
  id TEXT PRIMARY KEY,
  bill_no TEXT UNIQUE NOT NULL,
  -- The date printed on the document, which is the day the desk raises it with
  -- the beneficiary rather than the day this row was written.
  bill_date TEXT,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  station_name TEXT NOT NULL,
  billing_month TEXT NOT NULL,          -- YYYY-MM
  financial_year TEXT NOT NULL,         -- e.g. 2026-2027
  -- PROVISIONAL is billed on the provisional REA. REVISION restates an earlier
  -- bill when an input changes (β certified late, REA revised) and carries only
  -- the difference. FINAL closes the month against the final REA.
  bill_kind TEXT NOT NULL DEFAULT 'PROVISIONAL'
    CHECK (bill_kind IN ('PROVISIONAL','REVISION','FINAL','ADDITIONAL','TCS','PTC','ARREAR','SUPPLEMENTARY')),
  -- ARREAR: the difference a revised tariff (a CERC order) makes to months
  -- already billed, month by month in hydro_arrear_months, on one bill.
  -- SUPPLEMENTARY: a one-off amount billed on top of a month (change in law,
  -- a tax or cess, an item the bill missed), apportioned or on one beneficiary.
  arrear_from_month TEXT,
  arrear_to_month TEXT,
  -- On a thermal station's bill: the month's fuel inputs and the norms used.
  thermal_inputs_json TEXT,
  revises_bill_id TEXT REFERENCES hydro_station_bills(id),
  rea_reference TEXT,                   -- e.g. "Provisional REA dated 01.07.2026"
  revision_reason TEXT,

  a1_afc REAL NOT NULL,                 -- Annual Fixed Charges, Rs
  a2_design_energy_mwh REAL NOT NULL,
  a3_aux_pct REAL NOT NULL,
  a4_fehs_pct REAL NOT NULL,
  a5_ex_bus_design_energy_mwh REAL NOT NULL,
  a6_ex_bus_saleable_design_energy_mwh REAL NOT NULL,
  a7_installed_capacity_mw REAL,
  a8_days_in_month INTEGER NOT NULL,
  a9_days_in_year INTEGER NOT NULL,
  a11_napaf_pct REAL NOT NULL,
  a12_ecr REAL NOT NULL,                -- Rs/kWh up to annual saleable design energy
  a13_ecr_excess REAL NOT NULL,         -- Rs/kWh beyond it

  c1_pafm_pct REAL NOT NULL,
  c2_capacity_charge REAL NOT NULL,
  c3_beta_factor REAL,                  -- NULL until NRPC certifies it
  c4_beta_incentive REAL NOT NULL DEFAULT 0,
  c4_beta_note TEXT,
  c5_total_capacity_charge REAL NOT NULL,

  e1_ex_bus_scheduled_kwh REAL NOT NULL,
  e2_free_power_kwh REAL NOT NULL,
  e3_saleable_scheduled_kwh REAL NOT NULL,
  e4_cum_scheduled_kwh REAL NOT NULL,
  e5_cum_free_power_kwh REAL NOT NULL,
  e6_cum_saleable_kwh REAL NOT NULL,
  e7_excess_kwh REAL NOT NULL,
  e8_upto_design_kwh REAL NOT NULL,
  -- Un-requisitioned surplus: energy the REA scheduled from the station that no
  -- beneficiary is billed for, because SJVN regulated that beneficiary's supply.
  -- It sits on the REA as its own row with a nil allocation, and the deductions
  -- taken off the regulated beneficiaries below must add back to exactly this.
  -- Zero on an ordinary month, which is why E7/E8 and the charges are unchanged
  -- when no power was regulated.
  urs_nr_kwh REAL NOT NULL DEFAULT 0,

  ee1_energy_charge REAL NOT NULL,
  ee2_excess_energy_charge REAL NOT NULL,
  total_charges REAL NOT NULL,

  -- NRLDC (POSOCO) fees are billed through to beneficiaries untouched: the
  -- station is a conduit, so this total is split, never marked up, and it sits
  -- outside total_charges exactly as it does on the printed bill.
  nrldc_total_fee REAL NOT NULL DEFAULT 0,

  -- On a REVISION these hold the "already billed" side, so C = B - A on the
  -- printed differential is reproducible without re-reading the earlier bill.
  prev_total_charges REAL,
  differential_amount REAL,

  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ISSUED','CANCELLED')),
  -- Where the bill stands in the C&SO approval chain. A bill is only issuable
  -- once this reaches APPROVED, so an unapproved bill cannot reach a beneficiary.
  approval_status TEXT NOT NULL DEFAULT 'NOT_SENT'
    CHECK (approval_status IN ('NOT_SENT','IN_APPROVAL','APPROVED','REJECTED')),
  -- Last date for payment without surcharge; drives the ledger and LPS.
  due_date TEXT,
  -- Named when the bill is sent for approval and fixed thereafter: it is the
  -- signature the beneficiaries' bill goes out on, so it is not something each
  -- step gets to rewrite.
  final_approver_id TEXT REFERENCES users(id),
  final_approver_name TEXT,
  prepared_by TEXT,
  checked_by TEXT,
  issued_by TEXT,
  issued_at TEXT,

  -- Release, print and despatch. A bill is released once, printed as often as
  -- the desk needs, and despatched with the courier details it was sent under —
  -- which is the only record of when the beneficiary actually received it, and
  -- so the only thing that makes a disputed due date arguable.
  released_at TEXT,
  released_by TEXT,
  printed_at TEXT,
  print_count INTEGER NOT NULL DEFAULT 0,
  -- The number the despatched bill goes out under, as the beneficiary will
  -- quote it back. Kept apart from bill_no, which is this system's own key.
  dispatch_invoice_no TEXT,
  courier_tracking_no TEXT,
  dispatch_date TEXT,
  receipt_date TEXT,
  dispatched_at TEXT,
  dispatched_by TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One live bill per station, month and kind. A REVISION is excluded from the
-- constraint because a month can be revised more than once (β, then a revised
-- REA); a CANCELLED bill is excluded so a mistake can be re-billed. TCS is
-- claimed per beneficiary and PTC sales go in several trades, so a month has
-- several of each. ADDITIONAL is the same: the arrear a late tariff order
-- leaves behind is claimed one invoice per beneficiary — sixteen of them on
-- 11.09.2026 — all against the same station and month.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hydro_bill_station_month
  ON hydro_station_bills (contract_id, billing_month, bill_kind)
  WHERE bill_kind NOT IN ('REVISION','ARREAR','SUPPLEMENTARY','TCS','PTC','ADDITIONAL') AND status <> 'CANCELLED';

-- The beneficiary-wise breakup: pages 2 to 4 of the printed bill, one row per
-- beneficiary. The percentages are frozen here as they were applied, so a later
-- change to the allocation master cannot restate an issued bill.
CREATE TABLE IF NOT EXISTS hydro_bill_lines (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES hydro_station_bills(id) ON DELETE CASCADE,
  sr_no INTEGER NOT NULL,
  beneficiary_name TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES entities(id),
  parent_state TEXT,

  pct_incl_free REAL,                   -- allocation sheet col A
  pct_rea REAL NOT NULL,                -- col B  — NRLDC fees are split on this
  pct_excl_free REAL NOT NULL,          -- col C
  pct_proportionate REAL NOT NULL,      -- col D  — charges are split on this

  capacity_charge REAL NOT NULL,
  saleable_energy_kwh REAL NOT NULL,
  -- Regulation of power: what this beneficiary was entitled to on its share
  -- (ACTUAL SCHEDULED ENERGY), what was withheld, and what it is billed for.
  -- saleable_energy_kwh is the remainder — entitlement less the deduction — so
  -- the energy columns still add to what the station actually billed.
  actual_scheduled_energy_kwh REAL NOT NULL DEFAULT 0,
  deducted_scheduled_energy_kwh REAL NOT NULL DEFAULT 0,
  is_regulated INTEGER NOT NULL DEFAULT 0,
  energy_upto_design_kwh REAL NOT NULL,
  energy_excess_kwh REAL NOT NULL,
  energy_charge_upto REAL NOT NULL,
  energy_charge_excess REAL NOT NULL,
  energy_charge_total REAL NOT NULL,
  nrldc_fee REAL NOT NULL DEFAULT 0,
  -- AE1 and IN1 on the individual claim invoice: the arrear argued in against
  -- this beneficiary and the interest carried on it. The interest reaches back
  -- over earlier financial years, so it is captured on the claim rather than
  -- worked out from this month.
  adjustment_amount REAL NOT NULL DEFAULT 0,
  interest_amount REAL NOT NULL DEFAULT 0,
  total_charges REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_bill_lines_bill ON hydro_bill_lines (bill_id, sr_no);

-- ─────────────────────────────────────────────────────────────────────────────
-- Hydro bill lifecycle: approval, despatch, and the beneficiary ledger
--
-- The station bill above stops at "computed and saved". SJVN's SAP process
-- (ZHDBILL / ZHYBILL) carries it much further: the bill is approved up a chain
-- inside C&SO, released and printed, despatched by courier, and then each
-- beneficiary pays against it in its own subsidiary ledger — the "Account
-- Display" screen, where a bill, a payment, an unapplied advance and a late
-- payment surcharge each appear as a document with its own number.
-- These tables carry that lifecycle.

-- The approval chain a bill climbs before it can be issued.
--
-- SJVN routes each bill to a Next Approver and a Final Approver by position, and
-- an approver may approve, reject, or forward to someone else before the final
-- one signs. Levels are created as the bill moves rather than all at once,
-- because who the next approver is can change at each step.
CREATE TABLE IF NOT EXISTS hydro_bill_approvals (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES hydro_station_bills(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,
  approver_user_id TEXT REFERENCES users(id),
  approver_name TEXT,
  -- The last level in the chain: approving here is what releases the bill.
  is_final INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','APPROVED','REJECTED','FORWARDED')),
  comments TEXT,
  acted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_bill_approvals_bill
  ON hydro_bill_approvals (bill_id, level);
-- One open step at a time: a bill cannot be sitting with two approvers at once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hydro_bill_approvals_open
  ON hydro_bill_approvals (bill_id) WHERE status = 'PENDING';

-- The beneficiary's subsidiary ledger — SAP's "Account Display".
--
-- Every movement is a document with its own number, exactly as the desk reads
-- it off that screen:
--   PB  periodic bill      the beneficiary's share of a station bill (debit)
--   LPS late payment surcharge on an overdue PB              (debit)
--   PMT payment received                                     (credit)
--
-- A credit with nothing applied to it is what SAP shows as ADV (advance); that
-- is a state, not a separate row, so it is derived from the clearings rather
-- than stored — which is also what makes "reset clearing" turn a PMT back into
-- an ADV without rewriting the document.
CREATE TABLE IF NOT EXISTS hydro_ledger_docs (
  id TEXT PRIMARY KEY,
  doc_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES entities(id),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('PB','PMT','LPS')),
  -- PB and LPS point back at the bill they came from; PMT does not.
  bill_id TEXT REFERENCES hydro_station_bills(id),
  bill_line_id TEXT REFERENCES hydro_bill_lines(id),
  -- Always positive. doc_type says which side of the account it falls on, so a
  -- sign convention never has to be remembered at a call site.
  amount REAL NOT NULL CHECK (amount >= 0),
  doc_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','REVERSED')),
  -- A reversal does not delete the document; it marks it and records the pair,
  -- so the ledger still shows what happened.
  reverses_doc_no TEXT,
  reversed_by_doc_no TEXT,
  reversal_reason TEXT,
  mode TEXT,
  reference TEXT,
  info TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_ledger_beneficiary
  ON hydro_ledger_docs (contract_id, beneficiary_name, doc_date);
CREATE INDEX IF NOT EXISTS idx_hydro_ledger_bill ON hydro_ledger_docs (bill_id);

-- What a credit was applied to. One payment can clear several bills and one
-- bill can be cleared by several payments, so the application is its own row
-- rather than a column on either side — which is also what lets a clearing be
-- reset without touching the documents.
CREATE TABLE IF NOT EXISTS hydro_ledger_clearings (
  id TEXT PRIMARY KEY,
  credit_doc_id TEXT NOT NULL REFERENCES hydro_ledger_docs(id) ON DELETE CASCADE,
  debit_doc_id TEXT NOT NULL REFERENCES hydro_ledger_docs(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  cleared_on TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_clearings_credit ON hydro_ledger_clearings (credit_doc_id);
CREATE INDEX IF NOT EXISTS idx_hydro_clearings_debit ON hydro_ledger_clearings (debit_doc_id);

-- ─────────────────────────────────────────────────────────────────────────
-- Indexes for the tables that keep growing
--
-- Everything below is a table whose row count rises with time rather than with
-- the size of the business: block-level schedule and energy data (96 rows per
-- day per contract), and the audit and notification logs, which gain a row per
-- action and are never pruned. Each had only the automatic index behind its
-- PRIMARY KEY, so every lookup was a full table scan.
--
-- At a few thousand rows a scan is invisible, which is exactly why this is
-- worth doing before it stops being invisible: the queries do not change and
-- nothing looks wrong, the same screens simply get slower every month until one
-- day they time out. The column order in each index follows the query that
-- actually runs — filter columns first, then whatever the query sorts by, so
-- the sort comes out of the index rather than out of a temporary table.
-- ─────────────────────────────────────────────────────────────────────────

-- Read on every billing run: WHERE contract_id = ? AND period_month = ?
-- [AND data_type = ?]. One index serves all three shapes by leftmost prefix.
CREATE INDEX IF NOT EXISTS idx_energy_data_contract_period
  ON energy_data (contract_id, period_month, data_type);
-- The provisional↔final trail is followed by billing family reference.
CREATE INDEX IF NOT EXISTS idx_energy_data_bfr
  ON energy_data (billing_family_ref);

-- WHERE bid_id = ? ORDER BY time_block — 96 blocks per bid, sorted every read.
CREATE INDEX IF NOT EXISTS idx_bid_blocks_bid
  ON bid_blocks (bid_id, time_block);

-- WHERE transaction_id = ? [AND schedule_date = ?] ORDER BY schedule_date, time_block.
CREATE INDEX IF NOT EXISTS idx_bilateral_schedules_txn
  ON bilateral_schedules (transaction_id, schedule_date, time_block);

-- Block-wise ISET schedule reports are read a day at a time.
CREATE INDEX IF NOT EXISTS idx_impl_sched_blocks_date
  ON implemented_schedule_blocks (reading_date, time_block);

-- ORDER BY delivery_from, buyer_contract.
CREATE INDEX IF NOT EXISTS idx_daily_sched_entries_delivery
  ON daily_schedule_entries (delivery_from, buyer_contract);

-- deviation_settlements needs nothing here: its UNIQUE (contract_id,
-- period_month, week_no, entry_type) constraint already carries exactly the
-- index that query wants, and a second copy of it would cost writes for nothing.

-- One index per filter the audit screen offers, because an audit trail that
-- cannot be searched is not much of an audit trail. `action` also serves the
-- segregation-of-duties scan; `trace_id` is what ties an error a user reported
-- back to what the platform recorded at that moment. Every one of these is a
-- single-column index on an insert-only table, so the write cost stays flat.
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity  ON audit_logs (entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action  ON audit_logs (action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user    ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_trace   ON audit_logs (trace_id);

-- The bell menu: WHERE user_id = ? OR role = ? ORDER BY created_at DESC.
-- Two indexes rather than one, because SQLite resolves an OR by taking each
-- branch through its own index and merging the results.
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_role ON notifications (role, created_at);
-- The duplicate-suppression check before sending: WHERE type = ? AND ...
CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications (type, created_at);

-- Update Portfolio ID (ISET): the portfolio each exchange assigned a trading
-- client, e.g. IEX's N1HP0PTC0850. One per client per exchange, and a portfolio
-- id belongs to one client only — two clients sharing one would route one
-- client's obligations to the other. Compared without regard to case, as the
-- exchanges issue them in capitals and the desk does not always type them so.
-- ─────────────────────────────────────────────────────────────────────────────
-- Bid requests a trading client raises for itself.
--
-- The client portal could only read. A client that wanted power bought had to
-- ask by phone or mail, and nothing on either side recorded who asked, who in
-- the client's office agreed, or what the desk did about it. A request is raised
-- by the client's maker, cleared by its checker — never the same person, which is
-- the point of two roles — and only then is it the desk's to act on. The desk
-- links the bid it actually placed, so a bid can be read back to the request
-- that asked for it.
CREATE TABLE IF NOT EXISTS client_bid_requests (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  exchange TEXT NOT NULL CHECK (exchange IN ('IEX','PXIL','HPX')),
  product TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  quantum_mw REAL NOT NULL,
  -- A buy carries the most the client will pay, a sell the least it will take.
  price_limit_per_unit REAL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_CHECK' CHECK (status IN (
    'PENDING_CHECK','APPROVED','REJECTED','WITHDRAWN','PLACED'
  )),
  raised_by TEXT,
  raised_by_name TEXT,
  raised_at TEXT NOT NULL DEFAULT (datetime('now')),
  checked_by TEXT,
  checked_by_name TEXT,
  checked_at TEXT,
  check_remarks TEXT,
  bid_id TEXT REFERENCES bids(id),
  placed_by TEXT,
  placed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_client_bid_requests_client ON client_bid_requests(client_id, delivery_date);
CREATE INDEX IF NOT EXISTS idx_client_bid_requests_status ON client_bid_requests(status, delivery_date);

CREATE TABLE IF NOT EXISTS client_exchange_portfolios (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES trading_clients(id),
  exchange TEXT NOT NULL CHECK (exchange IN ('IEX','PXIL','HPX','BILATERAL')),
  portfolio_id TEXT NOT NULL COLLATE NOCASE,
  portfolio_name TEXT NOT NULL,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (client_id, exchange),
  UNIQUE (exchange, portfolio_id)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Additional charges and TCS on a hydro station
--
-- Not everything a station bills is capacity and energy. Auxiliary consumption
-- beyond the normative allowance, foreign exchange rate variation on a foreign
-- loan, and similar items are charged separately and then claimed on a bill of
-- their own; tax collected at source is claimed per beneficiary against money
-- already received. Both are approved and despatched like any other bill, so
-- they become rows in hydro_station_bills and the entries behind them live here.

-- An item the desk has decided to charge but has not yet claimed on a bill.
CREATE TABLE IF NOT EXISTS hydro_additional_charges (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  -- AUX_CONSUMPTION  auxiliary consumption beyond the normative allowance
  -- FERV             foreign exchange rate variation on foreign-currency loans
  -- OTHER            anything the tariff order allows that is none of the above
  charge_type TEXT NOT NULL CHECK (charge_type IN ('AUX_CONSUMPTION','WATER_CHARGES','SECURITY_EXPENSES','CAPITAL_SPARES','FERV','OTHER')),
  -- The month the charge arises for, which is not necessarily the month it is
  -- claimed in: a FERV entry for April may only be claimable in August.
  period_month TEXT NOT NULL,             -- YYYY-MM
  amount REAL NOT NULL,
  remarks TEXT,
  -- Set when the entry is claimed, which is what stops it being claimed twice.
  claimed_bill_id TEXT REFERENCES hydro_station_bills(id),
  claimed_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_add_charges_contract
  ON hydro_additional_charges (contract_id, period_month);

-- Tax collected at source, claimed from one beneficiary.
--
-- TCS is charged on money actually received rather than on energy supplied, so
-- it is per beneficiary and carries the receipt it was computed against; it is
-- never apportioned across the station the way a capacity charge is.
CREATE TABLE IF NOT EXISTS hydro_tcs_claims (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  bill_id TEXT REFERENCES hydro_station_bills(id),
  beneficiary_name TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES entities(id),
  period_month TEXT NOT NULL,             -- YYYY-MM
  payment_date TEXT,
  amount_received REAL NOT NULL DEFAULT 0,
  tcs_applicable_amount REAL NOT NULL DEFAULT 0,
  tcs_rate_pct REAL NOT NULL DEFAULT 0,
  tcs_amount REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_tcs_contract
  ON hydro_tcs_claims (contract_id, period_month);

-- ─────────────────────────────────────────────────────────────────────────────
-- FI integration: what Commercial hands Finance at month end
--
-- C&SO raises the bills; corporate Finance books the sale. At month end the
-- month's bills are gathered into a posting, checked, and then posted to the
-- finance ledger — and a posting that went in wrong is reversed rather than
-- edited, because a booked entry is Finance's record, not ours to rewrite.
--
-- A posting is built once per station, month and bill category, which is what
-- stops the same sale being booked twice.
CREATE TABLE IF NOT EXISTS hydro_fi_postings (
  id TEXT PRIMARY KEY,
  posting_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  station_name TEXT NOT NULL,
  plant_code TEXT,                       -- NJHPS=001, RHPS=002
  period_month TEXT NOT NULL,            -- YYYY-MM
  -- What is being booked. HYDRO is the monthly energy bill; the others are the
  -- claims, kept apart because Finance books them to different heads. NOTES is
  -- the approved debit and credit notes, which restate the sale.
  bill_category TEXT NOT NULL DEFAULT 'HYDRO'
    CHECK (bill_category IN ('HYDRO','ADDITIONAL','TCS','NOTES')),

  bills_count INTEGER NOT NULL DEFAULT 0,
  sale_amount REAL NOT NULL DEFAULT 0,       -- capacity + energy billed
  nrldc_amount REAL NOT NULL DEFAULT 0,      -- passed through, booked separately
  tcs_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,

  -- PREPARED is built and checkable; POSTED has gone to Finance and carries the
  -- document number Finance returned; REVERSED has been backed out.
  status TEXT NOT NULL DEFAULT 'PREPARED'
    CHECK (status IN ('PREPARED','POSTED','REVERSED')),
  fi_document_no TEXT,                   -- the voucher Finance booked it under
  posted_at TEXT,
  posted_by TEXT,
  reversed_at TEXT,
  reversed_by TEXT,
  reversal_reason TEXT,
  reverses_posting_id TEXT REFERENCES hydro_fi_postings(id),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One posting waiting (PREPARED) per station, month and category. A posted
-- month can take a later posting for bills issued after it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hydro_fi_posting_period
  ON hydro_fi_postings (contract_id, period_month, bill_category)
  WHERE status = 'PREPARED';

-- Which bills a posting booked, frozen at the amounts it booked them at, so a
-- later revision to a bill cannot silently restate what Finance already has.
-- A line is a bill or, on a NOTES posting, a debit or credit note.
CREATE TABLE IF NOT EXISTS hydro_fi_posting_lines (
  id TEXT PRIMARY KEY,
  posting_id TEXT NOT NULL REFERENCES hydro_fi_postings(id) ON DELETE CASCADE,
  bill_id TEXT REFERENCES hydro_station_bills(id),
  note_id TEXT REFERENCES hydro_notes(id),
  bill_no TEXT NOT NULL,                 -- the bill's or the note's number
  bill_kind TEXT NOT NULL,               -- bill kind, or DEBIT_NOTE / CREDIT_NOTE
  sale_amount REAL NOT NULL DEFAULT 0,
  nrldc_amount REAL NOT NULL DEFAULT 0,
  tcs_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((bill_id IS NULL) <> (note_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_hydro_fi_lines_posting
  ON hydro_fi_posting_lines (posting_id);

-- REIA's month-end handover to corporate Finance — the same prepare / post /
-- reverse as the hydro one above, booked by what a document is to Finance
-- rather than by contract: SALE (bills to buyers, receivable), PURCHASE
-- (developers' bills SJVN accepted, payable) and CREDIT_NOTE. A debit note is
-- its own supplementary invoice, so it is already in SALE or PURCHASE.
CREATE TABLE IF NOT EXISTS reia_fi_postings (
  id TEXT PRIMARY KEY,
  posting_no TEXT UNIQUE NOT NULL,
  period_month TEXT NOT NULL,            -- YYYY-MM
  category TEXT NOT NULL CHECK (category IN ('SALE','PURCHASE','CREDIT_NOTE','POOL')),

  docs_count INTEGER NOT NULL DEFAULT 0,
  energy_amount REAL NOT NULL DEFAULT 0,        -- energy, capacity and the like
  margin_amount REAL NOT NULL DEFAULT 0,        -- SJVN's trading margin
  pass_through_amount REAL NOT NULL DEFAULT 0,  -- NRLDC + transmission
  tax_amount REAL NOT NULL DEFAULT 0,
  adjustment_amount REAL NOT NULL DEFAULT 0,    -- paid on provisional, taken off a final
  total_amount REAL NOT NULL DEFAULT 0,

  status TEXT NOT NULL DEFAULT 'PREPARED'
    CHECK (status IN ('PREPARED','POSTED','REVERSED')),
  fi_document_no TEXT,
  posted_at TEXT,
  posted_by TEXT,
  reversed_at TEXT,
  reversed_by TEXT,
  reversal_reason TEXT,
  reverses_posting_id TEXT REFERENCES reia_fi_postings(id),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One batch waiting per month and category; a posted month may take further batches (documents are never on two live postings).
CREATE UNIQUE INDEX IF NOT EXISTS idx_reia_fi_posting_period
  ON reia_fi_postings (period_month, category)
  WHERE status = 'PREPARED';

-- Which documents a posting booked, frozen at the amounts it booked them at.
CREATE TABLE IF NOT EXISTS reia_fi_posting_lines (
  id TEXT PRIMARY KEY,
  posting_id TEXT NOT NULL REFERENCES reia_fi_postings(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('INVOICE','CREDIT_NOTE')),
  source_id TEXT NOT NULL,               -- invoices.id or debit_credit_notes.id
  doc_no TEXT NOT NULL,
  doc_kind TEXT,
  direction TEXT,
  contract_no TEXT,
  counterparty TEXT,
  energy_amount REAL NOT NULL DEFAULT 0,
  margin_amount REAL NOT NULL DEFAULT 0,
  pass_through_amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  adjustment_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reia_fi_lines_posting ON reia_fi_posting_lines (posting_id);
CREATE INDEX IF NOT EXISTS idx_reia_fi_lines_source ON reia_fi_posting_lines (source_id);

-- An invoice of a REIA posting sent to SAP (services/reiaSapPush.js).
--
-- One row per attempt. The row is written before the call as UNKNOWN and
-- settled after it (SENT / FAILED). One SAP never answered stays UNKNOWN until
-- a read back settles it, so an invoice SAP may hold is never sent again.
-- seq feeds Belnr (RE + 8 digits), the number SAP files the invoice under.
CREATE TABLE IF NOT EXISTS reia_sap_pushes (
  id TEXT PRIMARY KEY,
  posting_id TEXT NOT NULL REFERENCES reia_fi_postings(id),
  posting_line_id TEXT NOT NULL,
  doc_no TEXT NOT NULL,                  -- the platform's invoice number
  sap_invoice_no TEXT NOT NULL,          -- as sent, at most 16 characters
  seq INTEGER NOT NULL UNIQUE,
  belnr TEXT NOT NULL,
  sap_timestamp TEXT NOT NULL,           -- YYYYMMDDHHMMSS IST, SAP's run id
  status TEXT NOT NULL CHECK (status IN ('UNKNOWN','SENT','FAILED','BOOKED')),
  lines_json TEXT NOT NULL,              -- exactly what was sent
  error TEXT,                            -- why SAP refused it
  sap_fi_doc TEXT,                       -- FI document, once SAP has posted
  sap_fi_year TEXT,
  sap_message TEXT,                      -- what SAP says on a later check
  checked_at TEXT,
  pushed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reia_sap_pushes_posting ON reia_sap_pushes (posting_id);

-- The TMG: which SAP GL account each kind of REIA line goes to
-- (services/reiaSapDocuments.js). Company code 1000, plant 1040, as the
-- "Debit Note, Credit Note, Payment fields at Portal Level" note of
-- 27-Nov-2026 gives them. The two RECON rows are the reconciliation accounts
-- on SAP's vendor and customer masters: shown beside a party line, never
-- posted to directly. Seeded by src/db/index.js; platform admins edit it.
CREATE TABLE IF NOT EXISTS reia_sap_gl_map (
  id TEXT PRIMARY KEY,
  company_code TEXT NOT NULL DEFAULT '1000',
  plant TEXT NOT NULL DEFAULT '1040',
  gl_type TEXT NOT NULL UNIQUE,          -- PURCHASE, SALES, REBATE_VENDOR, ... RECON_VENDOR
  gl_code TEXT NOT NULL,
  label TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('VENDOR','CUSTOMER','BANK')),
  active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One SAP document the portal asks for: a bill's billing document, a debit or
-- credit note, an adjustment of a bill by a note, or a payment
-- (services/reiaSapDocuments.js; design in docs/sap-fi-posting/
-- REIA_SAP_Documents_Design.md). It is SAP's open-item mirror: `outstanding`
-- is what is still open on this SAP document once it is POSTED. It never
-- writes the portal's payments or notes, which move the portal's own figures.
--
-- A row going to SAP is marked UNKNOWN before the call and settled after it,
-- so one SAP may hold is never sent twice. sap_doc_no is only ever SAP's.
CREATE TABLE IF NOT EXISTS reia_sap_documents (
  id TEXT PRIMARY KEY,
  ref_no TEXT NOT NULL UNIQUE,           -- SDOC/2026-27/000001
  doc_kind TEXT NOT NULL CHECK (doc_kind IN ('BILL','DEBIT_NOTE','CREDIT_NOTE','ADJUSTMENT','PAYMENT')),
  side TEXT NOT NULL CHECK (side IN ('VENDOR','CUSTOMER')),
  party_no TEXT NOT NULL,                -- SAP vendor (LIFNR) or customer (KUNNR) number
  entity_id TEXT,
  contract_id TEXT,
  invoice_id TEXT,                       -- the portal bill this document is of, or goes back to
  note_id TEXT,                          -- the portal debit/credit note, for DEBIT_NOTE / CREDIT_NOTE
  amount REAL NOT NULL,                  -- BILL/DN/CN: REIA Purchase/Sales; ADJUSTMENT: revised outstanding; PAYMENT: outstanding cleared
  rebate REAL NOT NULL DEFAULT 0,
  lps REAL NOT NULL DEFAULT 0,
  bank_amount REAL,
  billing_doc_no TEXT,                   -- ADJUSTMENT: the SAP billing document adjusted
  note_doc_no TEXT,                      -- ADJUSTMENT: the SAP debit/credit note document
  against_doc_no TEXT,                   -- PAYMENT: the SAP document paid
  source_doc_ids TEXT,                   -- JSON list of the register rows this one consumes
  outstanding REAL NOT NULL DEFAULT 0,
  gl_lines_json TEXT NOT NULL,
  company_code TEXT NOT NULL DEFAULT '1000',
  document_date TEXT NOT NULL,
  posting_date TEXT NOT NULL,
  fiscal_year TEXT NOT NULL,
  sap_doc_no TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','UNKNOWN','POSTED','FAILED','CANCELLED','REVERSED')),
  sap_message TEXT,
  sap_request_json TEXT,                 -- exactly what was sent
  sap_response_json TEXT,                -- exactly what came back
  posted_via TEXT CHECK (posted_via IN ('BAPI','MANUAL')),
  remarks TEXT,
  created_by TEXT,
  created_by_id TEXT,
  approved_by TEXT,
  approved_by_id TEXT,
  approved_at TEXT,
  posted_at TEXT,
  tds_status TEXT CHECK (tds_status IN ('PENDING','RECORDED')),  -- vendor bill/DN posted with a TDS line
  tds_amount REAL,                       -- the TDS SAP deducted, recorded by a checker; outstanding is net of it
  tds_base REAL,                         -- vendor BILL/DEBIT_NOTE: the 194Q base sent to SAP (only what is above 50 lakh in the FY); 0 = no TDS line
  -- PAYMENT only: a BAPI payment leaves the paid item and itself open in SAP
  -- (EDQ 900, 7-Dec-2026), so a second, net-zero clearing call pairs them.
  clear_status TEXT CHECK (clear_status IN ('PENDING','SENDING','UNKNOWN','CLEARED','FAILED')),
  clear_doc_no TEXT,                     -- SAP's clearing document (AB), or the F-44/F-53 one recorded by hand
  clear_fiscal_year TEXT,
  clear_via TEXT CHECK (clear_via IN ('BAPI','MANUAL')),
  clear_message TEXT,
  clear_request_json TEXT,
  clear_response_json TEXT,
  clear_sent_at TEXT,
  cleared_at TEXT,
  -- Who sent the row (and its clearing) through the BAPI, and the SAP user ID
  -- it went in under (DOCUMENTHEADER.USERNAME, SAP's "entered by").
  sent_by TEXT,
  sent_by_id TEXT,
  sap_username TEXT,
  clear_by TEXT,
  clear_by_id TEXT,
  clear_sap_username TEXT,
  -- Reversal in SAP (9-Dec-2026): REQUESTED by the maker, then SENDING /
  -- UNKNOWN / FAILED / DONE once a checker approves it. rev_steps_json lists
  -- the SAP steps in order (FBRA reset+reverse of a clearing, FB08 of a
  -- document), each with the reversal document SAP gave.
  rev_status TEXT,
  rev_reason TEXT,
  rev_requested_by TEXT,
  rev_requested_by_id TEXT,
  rev_requested_at TEXT,
  rev_approved_by TEXT,
  rev_approved_by_id TEXT,
  rev_approved_at TEXT,
  rev_by TEXT,
  rev_by_id TEXT,
  rev_sap_username TEXT,
  rev_steps_json TEXT,
  rev_doc_no TEXT,
  rev_fiscal_year TEXT,
  rev_message TEXT,
  rev_sent_at TEXT,
  reversed_at TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reia_sap_docs_sap_no
  ON reia_sap_documents (company_code, fiscal_year, sap_doc_no) WHERE sap_doc_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_reia_sap_docs_live_bill
  ON reia_sap_documents (invoice_id) WHERE doc_kind = 'BILL' AND invoice_id IS NOT NULL AND status NOT IN ('CANCELLED','FAILED','REVERSED');
CREATE UNIQUE INDEX IF NOT EXISTS uq_reia_sap_docs_live_note
  ON reia_sap_documents (note_id) WHERE doc_kind IN ('DEBIT_NOTE','CREDIT_NOTE') AND note_id IS NOT NULL AND status NOT IN ('CANCELLED','FAILED','REVERSED');
CREATE INDEX IF NOT EXISTS idx_reia_sap_docs_kind ON reia_sap_documents (doc_kind, side, status);

-- 194Q (8-Dec-2026): purchases from a vendor booked in SAP outside the portal
-- in a financial year, so the 50 lakh limit counts them. party_key is
-- PAN:<pan> or VENDOR:<SAP vendor no.> when the entity has no PAN.
CREATE TABLE IF NOT EXISTS reia_sap_tds_opening (
  party_key TEXT NOT NULL,
  fiscal_year TEXT NOT NULL,
  purchases REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (party_key, fiscal_year)
);

-- A vendor-side register row sent to SAP's bill table ZREIA_VEND_BILL
-- (OData ZCB_VEND_BILL_SRV; services/reiaVendBill.js). SAP works out the TDS
-- (194Q, code Q4, once the vendor's bills pass 50 lakh in the year) and the
-- totals, and those come back here. One row per register row; a FAILED one is
-- sent again in place. UNKNOWN until SAP answers, so it is never sent twice.
CREATE TABLE IF NOT EXISTS reia_vend_bill_pushes (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL UNIQUE,      -- reia_sap_documents.id
  portal_ref TEXT NOT NULL UNIQUE,       -- SAP's key (PORTAL_REF): the register ref_no under this database's SAP_PORTAL_REF_CODE
  sap_client TEXT,                       -- the SAP client it was sent to
  ref_taken INTEGER NOT NULL DEFAULT 0,  -- 1: SAP holds another bill under portal_ref
  bill_type TEXT NOT NULL CHECK (bill_type IN ('KR','KG','KZ')),
  status TEXT NOT NULL CHECK (status IN ('UNKNOWN','SENT','FAILED')),
  request_json TEXT,
  response_json TEXT,
  tds_base REAL,
  tds_amount REAL,
  wt_code TEXT,
  total_1 REAL,
  total_2 REAL,
  sap_status TEXT,                       -- SAP's own: T worked out only, C checked, P posted, W clearing waits
  sap_doc_no TEXT,
  gjahr TEXT,
  message TEXT,
  pushed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Power trading (PTC) bills raised off a hydro station.
--
-- A trading bill is not a tariff bill: there is no availability, no design
-- energy and no beneficiary allocation. SJVN sells a quantum to one exchange
-- counterparty over a date range, and what it is owed is the gross sale less
-- the trading expense. Everything after that — despatch, payment, the account
-- and the reversals — is the same machinery the tariff bills use, so the bill
-- itself is a hydro_station_bills row of kind PTC and only the trade-specific
-- figures live here.
CREATE TABLE IF NOT EXISTS hydro_ptc_bills (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES hydro_station_bills(id) ON DELETE CASCADE,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  -- The trading counterparty the power was sold to. Not a beneficiary of the
  -- station's REA allocation, which is why it is named rather than looked up.
  exchange_beneficiary TEXT NOT NULL,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  due_date TEXT,
  energy_kwh REAL NOT NULL DEFAULT 0,
  gross_sale REAL NOT NULL DEFAULT 0,
  trading_expense REAL NOT NULL DEFAULT 0,
  -- gross_sale - trading_expense, stored rather than derived so the bill keeps
  -- the figure it was raised on if either side is ever corrected.
  net_amount REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_ptc_contract
  ON hydro_ptc_bills (contract_id, from_date);

-- In-portal mail: one person writing to another inside the platform. Nothing
-- here leaves the portal — no SMTP, no SMS — so what is written stays on
-- SJVN's server and in its audit.
--
-- A message is written once; each person who has it gets a mailbox row —
-- the sender a SENT row, every recipient an INBOX row — which carries that
-- person's own read / archived / deleted state, so one recipient archiving a
-- message does not move it for anyone else.
CREATE TABLE IF NOT EXISTS mail_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,               -- the first message's id; replies share it
  parent_id TEXT REFERENCES mail_messages(id),
  sender_id TEXT NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,                    -- plain text: what search and previews read
  body_html TEXT,                        -- the formatted body, sanitised on the way in; null on plain messages
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mail_messages_thread ON mail_messages (thread_id, created_at);

CREATE TABLE IF NOT EXISTS mail_boxes (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  box TEXT NOT NULL CHECK (box IN ('INBOX','SENT')),
  recipient_kind TEXT CHECK (recipient_kind IN ('TO','CC','BCC')),  -- null on the sender's row
  read_at TEXT,
  archived_at TEXT,
  deleted_at TEXT,                       -- in this person's trash; everyone else keeps their copy
  starred_at TEXT,
  opened_at TEXT,                        -- first opened; unlike read_at, marking unread does not clear it
  purged_at TEXT,                        -- removed from the trash: gone from this person's mail for good
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (message_id, user_id, box)
);
CREATE INDEX IF NOT EXISTS idx_mail_boxes_user ON mail_boxes (user_id, box, deleted_at);

CREATE TABLE IF NOT EXISTS mail_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mail_attachments_message ON mail_attachments (message_id);

-- A message still being written. It is its author's alone until it is sent,
-- when it becomes a mail_messages row and the draft is dropped.
CREATE TABLE IF NOT EXISTS mail_drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  to_ids TEXT NOT NULL DEFAULT '[]',     -- JSON arrays of user ids
  cc_ids TEXT NOT NULL DEFAULT '[]',
  bcc_ids TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  body_html TEXT,
  reply_to TEXT,                         -- the message this answers, if any
  forward_attachments TEXT NOT NULL DEFAULT '[]',  -- attachment ids carried by a forward
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mail_drafts_user ON mail_drafts (user_id, updated_at);

-- Files attached to a draft. Sending moves them onto the message; discarding
-- the draft removes them from disk.
CREATE TABLE IF NOT EXISTS mail_draft_files (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES mail_drafts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mail_draft_files_draft ON mail_draft_files (draft_id);

-- Each person's own mail preferences.
CREATE TABLE IF NOT EXISTS mail_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  signature TEXT NOT NULL DEFAULT '',    -- plain text, added under every new message
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Debit and credit notes on a hydro beneficiary's account. Raised as a DRAFT,
-- approved by someone other than the maker, and only then posted to the ledger
-- (a DN as a PB with mode DEBIT_NOTE, a CN as a PMT with mode CREDIT_NOTE).
CREATE TABLE IF NOT EXISTS hydro_notes (
  id TEXT PRIMARY KEY,
  note_no TEXT UNIQUE NOT NULL,
  note_type TEXT NOT NULL CHECK (note_type IN ('DEBIT','CREDIT')),
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES entities(id),
  against_doc_id TEXT REFERENCES hydro_ledger_docs(id),
  amount REAL NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  remarks TEXT NOT NULL,
  note_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','REJECTED','CANCELLED')),
  rejection_reason TEXT,
  ledger_doc_id TEXT REFERENCES hydro_ledger_docs(id),
  created_by TEXT,
  created_by_name TEXT,
  approved_by TEXT,
  approved_by_name TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_notes_account ON hydro_notes (contract_id, beneficiary_name);

-- The month-wise working behind an ARREAR bill: for each month, the bill it was
-- computed against, what the month stood billed at, what it comes to on the
-- revised tariff, and the difference per beneficiary (lines_json).
CREATE TABLE IF NOT EXISTS hydro_arrear_months (
  id TEXT PRIMARY KEY,
  arrear_bill_id TEXT NOT NULL REFERENCES hydro_station_bills(id),
  billing_month TEXT NOT NULL,
  basis_bill_id TEXT REFERENCES hydro_station_bills(id),
  basis_bill_no TEXT,
  previously_billed REAL NOT NULL,
  revised_amount REAL NOT NULL,
  differential REAL NOT NULL,
  capacity_differential REAL NOT NULL DEFAULT 0,
  energy_differential REAL NOT NULL DEFAULT 0,
  -- The month's NRLDC fee differential. The arrear pack prints a fee summary
  -- beside the capacity and energy ones, so the month has to carry its own
  -- figure rather than have it inferred from the two others.
  nrldc_differential REAL NOT NULL DEFAULT 0,
  lines_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hydro_arrear_months_bill ON hydro_arrear_months (arrear_bill_id);

-- ── Hydro desk: disputes, payment security, reconciliation, TDS ─────────────
-- A beneficiary's dispute on its share of an issued hydro bill.
CREATE TABLE IF NOT EXISTS hydro_disputes (
  id TEXT PRIMARY KEY,
  dispute_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  bill_id TEXT NOT NULL REFERENCES hydro_station_bills(id),
  ledger_doc_id TEXT REFERENCES hydro_ledger_docs(id),
  beneficiary_name TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  description TEXT NOT NULL,
  billed_amount REAL NOT NULL,
  disputed_amount REAL NOT NULL CHECK (disputed_amount > 0),
  accepted_amount REAL,
  letter_ref TEXT,
  received_on TEXT NOT NULL,
  ack_due TEXT NOT NULL,
  resolve_due TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'RAISED' CHECK (status IN
    ('RAISED','ACKNOWLEDGED','UNDER_REVIEW','INFO_REQUESTED','ESCALATED','RESOLVED_ACCEPTED','RESOLVED_REJECTED','CLOSED')),
  resolution TEXT,
  credit_note_id TEXT REFERENCES hydro_notes(id),
  raised_by TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hydro_dispute_events (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES hydro_disputes(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  remarks TEXT,
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS hydro_dispute_comments (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES hydro_disputes(id),
  body TEXT NOT NULL,
  is_internal INTEGER NOT NULL DEFAULT 0,
  author_id TEXT,
  author_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Letters of credit and other instruments a beneficiary keeps for payment security.
CREATE TABLE IF NOT EXISTS hydro_security_instruments (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  instrument_type TEXT NOT NULL CHECK (instrument_type IN ('LC','BG','ESCROW','OTHER')),
  instrument_no TEXT NOT NULL,
  issuing_bank TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RELEASED','INVOKED')),
  invoked_amount REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, instrument_no)
);
CREATE TABLE IF NOT EXISTS hydro_security_events (
  id TEXT PRIMARY KEY,
  instrument_id TEXT NOT NULL REFERENCES hydro_security_instruments(id),
  event TEXT NOT NULL,
  amount REAL,
  ledger_doc_id TEXT REFERENCES hydro_ledger_docs(id),
  remarks TEXT,
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Balance confirmation with a beneficiary for a period, from the ledger.
CREATE TABLE IF NOT EXISTS hydro_reconciliations (
  id TEXT PRIMARY KEY,
  statement_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  opening_balance REAL NOT NULL,
  closing_balance REAL NOT NULL,
  summary_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SENT','CONFIRMED','DISPUTED','SIGNED_OFF')),
  sent_on TEXT,
  beneficiary_balance REAL,
  difference REAL,
  beneficiary_remarks TEXT,
  signed_off_by TEXT,
  signed_off_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tax a beneficiary deducted at source from what it paid SJVN.
CREATE TABLE IF NOT EXISTS hydro_tds_entries (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  ledger_doc_id TEXT REFERENCES hydro_ledger_docs(id),
  section TEXT NOT NULL,
  tds_amount REAL NOT NULL CHECK (tds_amount > 0),
  deduction_date TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  quarter TEXT NOT NULL,
  deductor_tan TEXT,
  reference TEXT,
  certificate_no TEXT,
  certificate_date TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_CERTIFICATE' CHECK (status IN
    ('PENDING_CERTIFICATE','CERTIFICATE_RECEIVED','MATCHED_26AS','MISMATCH_26AS','REVERSED')),
  amount_26as REAL,
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A thermal station's tariff for a financial year: the CERC-approved fixed
-- charges and the operating norms its energy charge rate is computed on. The
-- month's fuel (GCV and landed price) is entered with each bill.
CREATE TABLE IF NOT EXISTS thermal_station_tariffs (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  financial_year TEXT NOT NULL,              -- e.g. 2026-2027
  annual_afc REAL NOT NULL,                  -- Rs
  napaf_percent REAL NOT NULL,               -- normative annual plant availability factor
  gross_heat_rate REAL NOT NULL,             -- GHR, kCal/kWh
  aux_pct REAL NOT NULL,                     -- normative auxiliary energy consumption, %
  sfc_ml_per_kwh REAL NOT NULL DEFAULT 0,    -- normative secondary fuel oil consumption
  cv_secondary_kcal_per_ml REAL NOT NULL DEFAULT 10, -- calorific value of secondary fuel
  gcv_storage_loss_kcal REAL NOT NULL DEFAULT 85,   -- CVPF = GCV as received less this (CERC)
  order_ref TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, financial_year)
);

-- Advances / unapplied receipts (decided 17-Oct-2026). Money received from a
-- counterparty that no bill can take — a buyer paying more than the bill has
-- left, or a diversion surplus beyond what the buyer owes — is held here
-- against that counterparty and applied to a later bill or refunded, never
-- refused or left unrecorded.
CREATE TABLE IF NOT EXISTS unapplied_receipts (
  id TEXT PRIMARY KEY,
  receipt_no TEXT UNIQUE NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  contract_id TEXT REFERENCES contracts(id),
  source TEXT NOT NULL CHECK (source IN ('EXCESS_PAYMENT','DIVERSION_SURPLUS','OTHER')),
  source_ref TEXT,
  amount REAL NOT NULL CHECK (amount > 0),
  balance REAL NOT NULL,
  received_on TEXT NOT NULL,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','APPLIED','REFUNDED')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_unapplied_receipts_entity ON unapplied_receipts (entity_id, status);

CREATE TABLE IF NOT EXISTS unapplied_receipt_events (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES unapplied_receipts(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('RECEIVED','APPLIED','REFUNDED')),
  amount REAL NOT NULL,
  invoice_id TEXT REFERENCES invoices(id),
  payment_id TEXT,
  reference TEXT,
  note TEXT,
  actor_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- CC4: Management lifting an automatic contract hold, for a stated time.
CREATE TABLE IF NOT EXISTS contract_hold_overrides (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_by_id TEXT,
  valid_until TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- K2: one reminder per clearance, validity and step (60 / 30 / 7 days).
CREATE TABLE IF NOT EXISTS clearance_alerts (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL,
  alert_key TEXT UNIQUE NOT NULL,
  days_left INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- K3: the call-back made to a known company contact before a change of bank
-- account is verified.
CREATE TABLE IF NOT EXISTS bank_change_callbacks (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  change_requested_at TEXT,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  called_at TEXT NOT NULL,
  confirmed INTEGER NOT NULL,
  notes TEXT,
  officer_name TEXT NOT NULL,
  officer_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- D5: hearings of a dispute taken to a forum.
CREATE TABLE IF NOT EXISTS dispute_hearings (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES disputes(id),
  hearing_date TEXT NOT NULL,
  purpose TEXT,
  notes TEXT,
  next_date TEXT,
  recorded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- D4: work a resolved dispute leaves for another desk — an energy figure to
-- correct, a tariff to review — so the cause is fixed and not only the bill.
CREATE TABLE IF NOT EXISTS desk_tasks (
  id TEXT PRIMARY KEY,
  task_no TEXT UNIQUE NOT NULL,
  desk TEXT NOT NULL CHECK (desk IN ('ENERGY_DATA','CONTRACT_COMPLIANCE')),
  task_type TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  source_id TEXT NOT NULL,
  contract_id TEXT,
  invoice_id TEXT,
  period_month TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DONE','DROPPED')),
  closed_by TEXT,
  closed_at TEXT,
  close_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source_kind, source_id, task_type)
);
CREATE INDEX IF NOT EXISTS idx_desk_tasks_open ON desk_tasks(desk, status);

-- L4: Finance's reconciliation of a quarter's TDS against its Form 16A.
CREATE TABLE IF NOT EXISTS tds_reconciliations (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  party_side TEXT NOT NULL CHECK (party_side IN ('SELLER','BUYER')),
  financial_year TEXT NOT NULL,
  quarter TEXT NOT NULL CHECK (quarter IN ('Q1','Q2','Q3','Q4')),
  status TEXT NOT NULL CHECK (status IN ('RECONCILED','MISMATCH')),
  note TEXT,
  marked_by TEXT,
  marked_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (entity_id, party_side, financial_year, quarter)
);

-- R5: the year-end balance confirmation sent to a counterparty, its answer and
-- the auditor's certificate.
CREATE TABLE IF NOT EXISTS balance_confirmations (
  id TEXT PRIMARY KEY,
  confirmation_no TEXT UNIQUE NOT NULL,
  entity_id TEXT NOT NULL,
  party_side TEXT NOT NULL CHECK (party_side IN ('SELLER','BUYER')),
  financial_year TEXT NOT NULL,
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  opening_balance REAL NOT NULL DEFAULT 0,
  billed REAL NOT NULL DEFAULT 0,
  settled REAL NOT NULL DEFAULT 0,
  closing_balance REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','CONFIRMED','DISPUTED')),
  confirmed_balance REAL,
  difference REAL,
  auditor_name TEXT,
  certificate_file TEXT,
  certificate_name TEXT,
  remarks TEXT,
  issued_by TEXT,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_by TEXT,
  responded_at TEXT,
  UNIQUE (entity_id, party_side, financial_year)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Station desks: beneficiary PPAs and the regulatory desk (parity with REIA,
-- 18-Oct-2026).
-- ─────────────────────────────────────────────────────────────────────────────

-- The power purchase agreement each beneficiary holds with a station. The
-- monthly share comes from the REA (hydro_beneficiary_allocations); this is the
-- agreement behind it — its reference, term and the payment security it asks
-- for — so the desk can see who is billed without a PPA on file, and which
-- PPAs are running out.
CREATE TABLE IF NOT EXISTS station_beneficiary_ppas (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES entities(id),
  ppa_ref TEXT NOT NULL,
  signed_on TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT,                         -- NULL: for the life of the station
  contracted_share_pct REAL,             -- share in the PPA / MoP allocation, if stated
  -- Payment security the PPA requires, as months of average billing (CERC and
  -- the LPS Rules ask for LC of at least one month's billing).
  lc_months_required REAL,
  tariff_basis TEXT,                     -- e.g. "CERC tariff order, as revised"
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRED','TERMINATED')),
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, beneficiary_name, ppa_ref)
);
CREATE INDEX IF NOT EXISTS idx_station_ppas_contract ON station_beneficiary_ppas (contract_id, beneficiary_name);

-- The regulatory desk: tariff petitions, true-ups and reviews before CERC, the
-- fees that go with them, and any other dated filing. contract_id is NULL for
-- an item that covers the whole desk (a fee paid once for all stations).
CREATE TABLE IF NOT EXISTS station_regulatory_items (
  id TEXT PRIMARY KEY,
  vertical TEXT NOT NULL CHECK (vertical IN ('HYDRO','THERMAL')),
  contract_id TEXT REFERENCES contracts(id),
  item_type TEXT NOT NULL CHECK (item_type IN
    ('TARIFF_PETITION','TRUE_UP','REVIEW_PETITION','APPEAL','CERC_FEE','FILING','OTHER')),
  title TEXT NOT NULL,
  petition_no TEXT,
  control_period TEXT,                   -- e.g. 2024-29
  due_date TEXT,
  filed_on TEXT,
  next_hearing TEXT,
  order_date TEXT,
  order_ref TEXT,
  amount REAL,                           -- fee, or the AFC claimed / allowed
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN
    ('OPEN','FILED','UNDER_HEARING','ORDER_RESERVED','ORDER_ISSUED','PAID','CLOSED')),
  -- An order that changes the tariff has to reach the bills: the desk marks it
  -- implemented once the tariff is updated and any arrear bill raised.
  tariff_impact INTEGER NOT NULL DEFAULT 0,
  implemented_on TEXT,
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_station_reg_items ON station_regulatory_items (vertical, status, due_date);

-- Regulation of power supply to a beneficiary in default: notice, regulation,
-- restoration. What was actually withheld each month is on the bill lines
-- (deducted_scheduled_energy_kwh); this is the case behind it, so the desk can
-- show when notice was served, from when supply was regulated and why it was
-- restored.
CREATE TABLE IF NOT EXISTS station_power_regulations (
  id TEXT PRIMARY KEY,
  case_no TEXT UNIQUE NOT NULL,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  beneficiary_name TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES entities(id),
  status TEXT NOT NULL DEFAULT 'NOTICE_ISSUED'
    CHECK (status IN ('NOTICE_ISSUED','REGULATING','RESTORED','WITHDRAWN')),
  -- The default that started it, as it stood when notice went out.
  ground TEXT NOT NULL CHECK (ground IN ('OVERDUE','SECURITY_NOT_MAINTAINED','BOTH')),
  outstanding_at_notice REAL NOT NULL DEFAULT 0,
  overdue_days_at_notice INTEGER NOT NULL DEFAULT 0,
  notice_ref TEXT NOT NULL,
  notice_date TEXT NOT NULL,
  earliest_regulation_date TEXT NOT NULL,
  regulate_from TEXT,
  regulation_pct REAL,                   -- share of the beneficiary's entitlement withheld
  rldc_intimation_ref TEXT,
  restored_on TEXT,
  close_reason TEXT,
  remarks TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_station_reg_power ON station_power_regulations (contract_id, beneficiary_name, status);

-- GIGW 3.0 / DPDP Act 2023 / CERT-In ------------------------------------------

-- The statutory affirmation a user accepts before a critical submission (bid,
-- invoice approval, contract status, payment-security action …): who, when by
-- the server's clock, from which address, on which request, under which text
-- version, and what the server then answered. Append-only: nothing updates a
-- row except stamping the outcome of the request it belongs to.
CREATE TABLE IF NOT EXISTS statutory_declarations (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_name TEXT,
  user_role TEXT,
  version TEXT NOT NULL,
  action_label TEXT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  trace_id TEXT,
  client_accepted_at TEXT,
  outcome_status INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stat_decl_user ON statutory_declarations (user_id, created_at);

-- Consent given or withdrawn (cookie / browser storage today). Each change is a
-- new row, so the history of a person's consent can be shown, not just its
-- latest state.
CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  purpose TEXT NOT NULL,
  choice TEXT NOT NULL,           -- all | essential | custom | withdrawn
  categories TEXT,                -- JSON of the categories chosen under "custom"
  version TEXT,
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records (user_id, created_at);

-- Feedback sent from the public Feedback page (GIGW 3.0 quality guideline 11,
-- DBIM v3 s.5.6). The Web Information Manager answers it from Settings.
CREATE TABLE IF NOT EXISTS public_feedback (
  id TEXT PRIMARY KEY,
  reference_no TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('content','accessibility','technical','translation','suggestion')),
  page_url TEXT,
  message TEXT NOT NULL,
  lang TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','REPLIED','CLOSED')),
  reply TEXT,
  replied_by TEXT,
  replied_at TEXT,
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_public_feedback_status ON public_feedback (status, created_at);

-- A Data Principal's request under the DPDP Act: access, correction, erasure,
-- nomination or grievance, worked by the Data Protection Officer.
CREATE TABLE IF NOT EXISTS data_principal_requests (
  id TEXT PRIMARY KEY,
  reference TEXT UNIQUE NOT NULL,
  user_id TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('ACCESS','CORRECTION','ERASURE','NOMINATION','GRIEVANCE')),
  details TEXT NOT NULL,
  nominee_name TEXT,
  nominee_contact TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','IN_PROGRESS','RESOLVED','REJECTED')),
  response TEXT,
  handled_by TEXT,
  due_at TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_dpr_user ON data_principal_requests (user_id, created_at);

-- Target #2 Phase C: project-wise authorisation on the REIA desk. A REIA maker,
-- checker or approver works on ALL projects (users.project_scope = 'ALL', the
-- default) or only on the contracts assigned here ('SELECTED'). Revoking keeps
-- the row, so who held a project when is on record.
CREATE TABLE IF NOT EXISTS user_project_assignments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  assigned_by TEXT,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_by TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_upa_user ON user_project_assignments (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_upa_contract ON user_project_assignments (contract_id, revoked_at);

-- Target #2 Phase D: additional charge. While an officer is away, the
-- administrator records who holds their charge, for dated days: the delegate
-- may act in the delegator's role on the delegator's projects (or the listed
-- ones), and everything done shows "by <delegate> for <delegator>".
CREATE TABLE IF NOT EXISTS role_delegations (
  id TEXT PRIMARY KEY,
  delegator_id TEXT NOT NULL REFERENCES users(id),
  delegate_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,                 -- the delegator's role when the charge was given
  contract_ids_json TEXT,             -- NULL = all the delegator's projects
  valid_from TEXT NOT NULL,           -- IST dates, inclusive
  valid_to TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_by TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_delegation_delegate ON role_delegations (delegate_id, revoked_at);

-- Target #2 Phase D: break-glass. An officer asks for a role they do not hold,
-- for a few hours, when no one who holds it can act. Two approvers — at least
-- one from Management, neither the requester — must agree before it opens; it
-- closes by itself, and every change made under it is flagged in the audit trail.
CREATE TABLE IF NOT EXISTS break_glass_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  hours INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','ACTIVE','REJECTED','REVOKED','EXPIRED')),
  approver1_id TEXT, approver1_name TEXT, approver1_role TEXT, approved1_at TEXT,
  approver2_id TEXT, approver2_name TEXT, approver2_role TEXT, approved2_at TEXT,
  rejected_by TEXT, rejected_at TEXT, rejection_reason TEXT,
  activated_at TEXT,
  expires_at TEXT,
  revoked_by TEXT, revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_break_glass_user ON break_glass_grants (user_id, status);

-- ---------------------------------------------------------------
-- Public Circulars & Statutory Disclosures (GIGW 3.0 / CERC Compliance)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public_circulars (
  id TEXT PRIMARY KEY,
  circular_no TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_hi TEXT,
  category TEXT NOT NULL CHECK (category IN (
    'REIA_TENDER','CORRIGENDUM','CERC_FORM_IV','POWER_MARKET','REGULATORY_ORDER','GENERAL'
  )),
  issue_date TEXT NOT NULL,
  file_url TEXT,
  file_name TEXT,
  file_size_bytes INTEGER DEFAULT 0,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_public_circulars_active ON public_circulars (is_active, is_pinned, issue_date DESC);

-- ---------------------------------------------------------------
-- SJVN Generation Assets & Power Stations Master (GIS National Map)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS generation_assets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hindi_name TEXT,
  type TEXT NOT NULL CHECK (type IN ('HYDRO','THERMAL','SOLAR','WIND','PSP','REIA')),
  capacity TEXT NOT NULL,
  capacity_num REAL NOT NULL,
  config TEXT,
  location TEXT NOT NULL,
  state TEXT NOT NULL,
  state_code TEXT NOT NULL,
  basin TEXT,
  grid TEXT,
  status TEXT NOT NULL,
  status_category TEXT NOT NULL CHECK (status_category IN ('OPERATIONAL','UNDER_CONSTRUCTION','DEVELOPMENT')),
  status_color TEXT DEFAULT '#10b981',
  design_energy TEXT,
  beneficiaries TEXT,
  coords_x REAL NOT NULL,
  coords_y REAL NOT NULL,
  color TEXT,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gen_assets_active ON generation_assets (is_active, type, state_code);


-- Role powers (30-Oct-2026). Who holds a power by default is read from the
-- routes' own requireRole gates; a row here is an administrator's change to
-- that for one role — GRANT lets the role through the power's gates, REVOKE
-- refuses it every action of the power. A row exists only while the role
-- differs from the default, and every change is in audit_logs (module
-- ROLE_POWERS) with its reason. See src/services/rolePowers.js.
CREATE TABLE IF NOT EXISTS role_power_overrides (
  power_key TEXT NOT NULL,
  role TEXT NOT NULL,
  effect TEXT NOT NULL CHECK (effect IN ('GRANT', 'REVOKE')),
  reason TEXT NOT NULL,
  reference TEXT,
  changed_by TEXT,
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (power_key, role)
);

-- Roles an administrator made (30-Oct-2026): a name, what it is for, and the
-- role it works like (base_role) for whatever the matrix does not list. Its
-- powers start as the base role's and its differences are rows in
-- role_power_overrides under its code, like any other role's. A role is
-- retired rather than deleted, so the audit trail's references stay readable.
CREATE TABLE IF NOT EXISTS custom_roles (
  code TEXT PRIMARY KEY CHECK (code GLOB 'CUSTOM_*'),
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  base_role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETIRED')),
  reason TEXT NOT NULL,
  reference TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT,
  retired_by TEXT,
  retired_at TEXT,
  retired_reason TEXT
);

-- A report layout saved from the REIA Reports tab (services/reiaReports.js):
-- the dataset, columns, filters, grouping and sort, as keys the server checks
-- again on every run — never SQL. Its owner may share it with the desk; it is
-- retired rather than deleted.
CREATE TABLE IF NOT EXISTS report_templates (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  owner_name TEXT,
  name TEXT NOT NULL,
  dataset TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  shared INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  retired_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_report_templates_owner ON report_templates (owner_id);
