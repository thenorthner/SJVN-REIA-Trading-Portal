/**
 * REIA's own SAP documents: a bill's billing document, a debit or credit
 * note, the adjustment of a bill by a note, and a payment.
 *
 * What SJVN asked for ("REIA - Debit Note, Credit Note, Payment fields at
 * Portal Level", 27-Nov-2026), and how it is built, is in
 * docs/sap-fi-posting/REIA_SAP_Documents_Design.md. In short:
 *
 *   - the maker (Finance too, for a payment) fills the fields; the checker
 *     approves, and approving sends the document to SAP through the BAPI
 *     (services/sapBapi.js). Whoever prepared a row does not approve it.
 *   - SAP gives the document number. Without the BAPI configured, an approved
 *     row waits as APPROVED; the checker sends it later, or records the number
 *     of a document posted in SAP by hand. A number is never made up here.
 *   - the register mirrors SAP's open items: `outstanding` is what is still
 *     open on each posted SAP document. An adjustment closes a bill and a note
 *     and opens one item for the revised amount; a payment closes what it pays.
 *     The portal's own receipts and notes move the portal's figures; this does
 *     not touch them, or the same money would count twice.
 *
 * Every Dr/Cr line set balances before it is stored or sent (assertBalanced).
 * A row is marked UNKNOWN before the BAPI is called, so a crash or a cut line
 * mid-call leaves it blocked from a second send until someone says what SAP
 * holds. Every check is run again, inside one transaction, whenever a row
 * moves towards SAP, since bills and notes may have moved since the draft.
 */
import db from '../db/index.js';
import { newId } from '../util.js';
import { isRealDay } from './realDay.js';
import { bapiConfig, cleanSapUserId, portalRefCode, bapiPosting, glAssignment, docTypes, docTypeFor, postDocument, clearDocuments, reverseDocument, resetClearing, TIMEOUT_MS } from './sapBapi.js';
import { sapConfig } from './sapOdata.js';
import { vendBillConfig, getPush, assertNotInVendBill } from './reiaVendBill.js';
import { getParamNumber } from '../mastersService.js';

export const KINDS = ['BILL', 'DEBIT_NOTE', 'CREDIT_NOTE', 'ADJUSTMENT', 'PAYMENT'];
export const SIDES = ['VENDOR', 'CUSTOMER'];
export const STATUSES = ['DRAFT', 'APPROVED', 'UNKNOWN', 'POSTED', 'FAILED', 'CANCELLED', 'REVERSED'];
// A row that holds what it uses: nothing else may adjust or pay the same documents.
const LIVE = ['DRAFT', 'APPROVED', 'UNKNOWN'];
// Bills that have gone out (or come in and been accepted), so SAP may book them.
export const BOOKABLE_BILL_STATUSES = ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'DISPUTED'];
const BOOKABLE_NOTE_STATUSES = ['ISSUED', 'SETTLED'];
const NOTE_TYPE = { DEBIT_NOTE: 'DEBIT', CREDIT_NOTE: 'CREDIT' };
const KIND_LABEL = {
  BILL: 'bill', DEBIT_NOTE: 'debit note', CREDIT_NOTE: 'credit note', ADJUSTMENT: 'adjustment', PAYMENT: 'payment',
};
const NOT_CONNECTED = 'SAP BAPI not connected — no document number yet';
// Customer (DISCOM) postings come later (SAP team, 4-Dec-2026): until
// SAP_BAPI_CUSTOMER=true a customer row is approved here and never sent.
const CUSTOMER_LATER = 'Customer postings through the BAPI are not open yet (SAP team, 4-Dec-2026) — no document number yet';
const customerOpen = () => String(process.env.SAP_BAPI_CUSTOMER || '').toLowerCase() === 'true';
/** Whether this row may go through the BAPI now: configured, and its side open. */
function bapiFor(row) {
  const cfg = bapiConfig();
  if (row.side === 'CUSTOMER' && !customerOpen()) return { ...cfg, ready: false, message: CUSTOMER_LATER };
  return { ...cfg, message: NOT_CONNECTED };
}
/**
 * The officer sending a row to SAP, with their own SAP user ID: SAP records
 * the document as entered by that ID (BKPF-USNAM), so nothing goes in under
 * the portal's technical login or anybody else's (9-Dec-2026). Read from the
 * users table, not the sign-in token, so an ID the administrator has just set
 * or taken away counts at once. Null when the officer has none.
 */
function senderOf(user) {
  if (!user?.id) return null;
  const u = db.prepare('SELECT id, name, sap_user_id FROM users WHERE id = ?').get(user.id);
  let sapId = null;
  try { sapId = cleanSapUserId(u?.sap_user_id); } catch { sapId = null; }
  return sapId ? { id: u.id, name: u.name, sapId } : null;
}
const noSapId = (user) => `${user?.name || 'This officer'} has no SAP user ID on the portal, and a document goes into SAP under its sender's own SAP ID. Ask the administrator to enter it under Staff users, then try again`;
function mustSend(user) {
  const sender = senderOf(user);
  if (!sender) throw bad(noSapId(user), 400);
  return sender;
}

// Written on a row the moment it goes to SAP, and replaced by SAP's answer.
const SENDING = 'Sending to SAP; no answer recorded yet';
// How long a row may still be waiting on its BAPI call: the call's own limit and a margin.
const IN_FLIGHT_SECONDS = Math.ceil(TIMEOUT_MS / 1000) + 30;
export const RECON = { CUSTOMER: '320415', VENDOR: '410005' };

// A REIA bill: not a deviation-pool bill and not a hydro or thermal station's.
const REIA_BILL_SQL = `i.invoice_no NOT LIKE 'DSM-%' AND UPPER(COALESCE(c.project_type, '')) NOT IN ('HYDRO', 'THERMAL')`;

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

const money = (v) => Math.round(Number(v) * 100) / 100;
const paise = (v) => Math.round(Number(v) * 100);

/** Today in India, YYYY-MM-DD. */
export function todayIst() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}

/** SAP's fiscal year for a posting date: the Indian FY's start year (Apr-2026..Mar-2027 → 2026). */
export function fiscalYearOf(date) {
  const y = Number(String(date).slice(0, 4));
  const m = Number(String(date).slice(5, 7));
  return String(m >= 4 ? y : y - 1);
}

const fyLabel = (fy) => `${fy}-${String((Number(fy) + 1) % 100).padStart(2, '0')}`;

function nextRefNo(fy) {
  const prefix = `SDOC/${fyLabel(fy)}/`;
  const last = db.prepare(`
    SELECT ref_no FROM reia_sap_documents WHERE ref_no LIKE ? ORDER BY ref_no DESC LIMIT 1
  `).get(`${prefix}%`);
  const n = last ? Number(last.ref_no.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(6, '0')}`;
}

/**
 * An SAP number (document BELNR, vendor LIFNR, customer KUNNR) in one form.
 * SAP keeps a number of digits padded to 10 with leading zeros and shows it
 * without them, so '0100000001' and '100000001' are one document. The
 * register keeps them without the zeros; the BAPI request pads them again.
 */
export function sapNo(v) {
  const s = String(v ?? '').trim().toUpperCase();
  if (!/^\d+$/.test(s)) return s;
  return s.replace(/^0+/, '') || '0';
}

/**
 * The register reference as SAP's REF_DOC_NO takes it: letters and digits, 16
 * at most, with SDOC replaced by this database's SAP_PORTAL_REF_CODE, so two
 * databases posting to one SAP never share a reference (SDOC/2026-27/000010
 * → MAC1202627000010).
 */
export const sapRef = (refNo) => String(refNo).replace(/^SDOC(?=\/)/, portalRefCode() || 'SDOC').replace(/[^A-Za-z0-9]/g, '').slice(0, 16);

// ── The TMG ───────────────────────────────────────────────────────────────

export function glMapRows() {
  return db.prepare('SELECT * FROM reia_sap_gl_map ORDER BY side, gl_type').all();
}

function glAccounts() {
  const map = {};
  for (const r of db.prepare('SELECT * FROM reia_sap_gl_map WHERE active = 1').all()) map[r.gl_type] = r;
  return map;
}

export function updateGlMap(id, { gl_code, active }, user) {
  const row = db.prepare('SELECT * FROM reia_sap_gl_map WHERE id = ?').get(id);
  if (!row) throw bad('GL map row not found', 404);
  const code = gl_code === undefined ? row.gl_code : String(gl_code).trim();
  if (!/^\d{6,10}$/.test(code)) throw bad('GL code is 6 to 10 digits');
  const on = active === undefined ? row.active : (active === true || active === 1 || active === '1' ? 1 : (active === false || active === 0 || active === '0' ? 0 : null));
  if (on === null) throw bad('active is true or false');
  db.prepare(`
    UPDATE reia_sap_gl_map SET gl_code = ?, active = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?
  `).run(code, on, user?.name || null, id);
  return { before: row, after: db.prepare('SELECT * FROM reia_sap_gl_map WHERE id = ?').get(id) };
}

export function sapConfigView(user) {
  const { ready, missing } = bapiConfig();
  const vb = vendBillConfig();
  const master = sapConfig('MASTER');
  return {
    // The signed-in officer's own SAP user ID, the one their sends go in under.
    bapi: { ready, missing, customer: customerOpen(), my_sap_user_id: senderOf(user)?.sapId || null },
    vend_bill: { ready: vb.ready, missing: vb.missing },
    // The name check reads the posting system's master when the BAPI is set (services/sapMaster.js).
    master: { ready: master.ready || ready, missing: master.ready || ready ? [] : master.missing },
    gl_map: glMapRows(), doc_types: docTypes(), posting: bapiPosting(), recon: { ...RECON, ...reconFromMap() },
  };
}

function reconFromMap() {
  const out = {};
  for (const r of db.prepare("SELECT gl_type, gl_code FROM reia_sap_gl_map WHERE gl_type IN ('RECON_CUSTOMER','RECON_VENDOR')").all()) {
    out[r.gl_type === 'RECON_CUSTOMER' ? 'CUSTOMER' : 'VENDOR'] = r.gl_code;
  }
  return out;
}

// ── GL lines ──────────────────────────────────────────────────────────────

/**
 * The Dr/Cr lines of one document (design §5). `party` lines are the vendor
 * or customer account itself, with its reconciliation GL shown beside it.
 * Zero lines are left out.
 */
export function buildGlLines({ kind, side, partyNo, amount = 0, rebate = 0, lps = 0, bank = 0, bill = null, note = null, againstText = '' }) {
  const gl = glAccounts();
  const need = (type) => {
    const r = gl[type];
    if (!r) throw bad(`The TMG has no active GL for ${type}; a platform admin sets it on the GL map tab`);
    return r;
  };
  const recon = need(side === 'VENDOR' ? 'RECON_VENDOR' : 'RECON_CUSTOMER');
  const lines = [];
  const glLine = (drCr, type, amt, text) => {
    const r = need(type);
    lines.push({ dr_cr: drCr, account_type: 'GL', gl_type: type, gl_code: r.gl_code, plant: r.plant, party_no: null, recon_gl: null, label: r.label, amount: money(amt), text });
  };
  const partyLine = (drCr, amt, text) => {
    lines.push({ dr_cr: drCr, account_type: side, gl_type: side === 'VENDOR' ? 'RECON_VENDOR' : 'RECON_CUSTOMER', gl_code: recon.gl_code, plant: null, party_no: partyNo, recon_gl: recon.gl_code, label: `${side === 'VENDOR' ? 'Vendor' : 'Customer'} ${partyNo}`, amount: money(amt), text });
  };
  const V = side === 'VENDOR';
  // Dr/Cr as the vendor side has it; the customer side is its mirror.
  const flip = (d) => (V ? d : (d === 'DR' ? 'CR' : 'DR'));

  if (kind === 'BILL' || kind === 'DEBIT_NOTE') {
    const what = kind === 'BILL' ? 'Bill' : 'Debit note';
    if (V) { glLine('DR', 'PURCHASE', amount, `${what} REIA Purchase`); partyLine('CR', amount, what); } else { partyLine('DR', amount, what); glLine('CR', 'SALES', amount, `${what} REIA Sales`); }
  } else if (kind === 'CREDIT_NOTE') {
    if (V) { partyLine('DR', amount, 'Credit note'); glLine('CR', 'PURCHASE', amount, 'Credit note REIA Purchase'); } else { glLine('DR', 'SALES', amount, 'Credit note REIA Sales'); partyLine('CR', amount, 'Credit note'); }
  } else if (kind === 'ADJUSTMENT') {
    partyLine(flip('DR'), bill.outstanding, `Clear billing doc ${bill.sap_doc_no}`);
    if (note.doc_kind === 'CREDIT_NOTE') partyLine(flip('CR'), note.outstanding, `Clear credit note ${note.sap_doc_no}`);
    else partyLine(flip('DR'), note.outstanding, `Clear debit note ${note.sap_doc_no}`);
    partyLine(flip('CR'), amount, 'Revised outstanding');
  } else if (kind === 'PAYMENT') {
    if (V) {
      partyLine('DR', amount, `Payment against ${againstText}`);
      glLine('DR', 'LPS_VENDOR', lps, 'Late payment surcharge');
      glLine('CR', 'REBATE_VENDOR', rebate, 'Rebate');
      glLine('CR', 'BANK_OUT', bank, 'Paid from bank');
    } else {
      glLine('DR', 'BANK_IN', bank, 'Received in bank');
      glLine('DR', 'REBATE_CUSTOMER', rebate, 'Rebate');
      partyLine('CR', amount, `Payment against ${againstText}`);
      glLine('CR', 'LPS_CUSTOMER', lps, 'Late payment surcharge');
    }
  } else {
    throw bad(`Unknown document kind ${kind}`);
  }
  const kept = lines.filter((l) => paise(l.amount) !== 0).map((l, i) => ({ item_no: i + 1, ...l }));
  assertBalanced(kept);
  return kept;
}

/** Debits equal credits to the paisa, or nothing is stored or sent. */
export function assertBalanced(lines) {
  const dr = lines.filter((l) => l.dr_cr === 'DR').reduce((s, l) => s + paise(l.amount), 0);
  const cr = lines.filter((l) => l.dr_cr === 'CR').reduce((s, l) => s + paise(l.amount), 0);
  if (dr !== cr || !lines.length) {
    throw bad(`The document does not balance: Dr ${dr / 100} against Cr ${cr / 100}`, 500);
  }
}

// ── Reading the register ──────────────────────────────────────────────────

// vb_*: the row's copy in SAP's bill table (services/reiaVendBill.js), vendor side only.
const SELECT_DOC = `
  SELECT d.*, e.name AS entity_name, i.invoice_no, n.note_no, c.contract_no,
         v.status AS vb_status, v.tds_amount AS vb_tds_amount, v.total_1 AS vb_total_1, v.total_2 AS vb_total_2,
         v.sap_status AS vb_sap_status, v.message AS vb_message
  FROM reia_sap_documents d
  LEFT JOIN entities e ON e.id = d.entity_id
  LEFT JOIN invoices i ON i.id = d.invoice_id
  LEFT JOIN debit_credit_notes n ON n.id = d.note_id
  LEFT JOIN contracts c ON c.id = d.contract_id
  LEFT JOIN reia_vend_bill_pushes v ON v.document_id = d.id
`;

const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

function decorate(row, { full = false } = {}) {
  if (!row) return null;
  const { gl_lines_json, sap_request_json, sap_response_json, clear_request_json, clear_response_json, source_doc_ids, rev_steps_json, ...rest } = row;
  const out = { ...rest, source_doc_ids: parse(source_doc_ids, []), gl_lines: parse(gl_lines_json, []), rev_steps: parse(rev_steps_json, []) };
  // A clearing call cut off long ago is not still sending: nobody knows if SAP cleared it.
  if (out.clear_status === 'SENDING' && !clearingNow(row)) out.clear_status = 'UNKNOWN';
  // Likewise a reversal call.
  if (out.rev_status === 'SENDING' && !reversingNow(row)) out.rev_status = 'UNKNOWN';
  if (full) {
    out.sap_request = parse(sap_request_json, null);
    out.sap_response = parse(sap_response_json, null);
    out.clear_request = parse(clear_request_json, null);
    out.clear_response = parse(clear_response_json, null);
  }
  return out;
}

const rawDoc = (id) => db.prepare('SELECT * FROM reia_sap_documents WHERE id = ?').get(id);

export function getDocument(id) {
  const row = db.prepare(`${SELECT_DOC} WHERE d.id = ?`).get(id);
  if (!row) return null;
  const doc = decorate(row, { full: true });
  doc.sources = doc.source_doc_ids.map((sid) => decorate(db.prepare(`${SELECT_DOC} WHERE d.id = ?`).get(sid))).filter(Boolean);
  // Before it goes to SAP: what the 194Q limit makes of it now.
  if (takesTds(row) && ['DRAFT', 'APPROVED', 'FAILED'].includes(row.status)) doc.tds_194q = tds194q(row);
  doc.invoice_pdf = doc.invoice_id ? `/api/invoices/${doc.invoice_id}/pdf` : null;
  doc.note_pdf = doc.note_id ? `/api/notes/${doc.note_id}/pdf` : null;
  const vb = getPush(doc.id);
  doc.vend_bill = vb ? { ...vb, request: parse(vb.request_json, null), response: parse(vb.response_json, null) } : null;
  return doc;
}

export function listDocuments({ kind, side, status, q } = {}) {
  const where = [];
  const args = [];
  if (kind) { where.push('d.doc_kind = ?'); args.push(kind); }
  if (side) { where.push('d.side = ?'); args.push(side); }
  if (q) {
    where.push(`(d.ref_no LIKE ? OR d.sap_doc_no LIKE ? OR d.party_no LIKE ? OR e.name LIKE ? OR i.invoice_no LIKE ? OR n.note_no LIKE ?
      OR d.billing_doc_no LIKE ? OR d.note_doc_no LIKE ? OR d.against_doc_no LIKE ?)`);
    const like = `%${q}%`;
    args.push(like, like, like, like, like, like, like, like, like);
  }
  const base = db.prepare(`${SELECT_DOC} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY d.created_at DESC, d.ref_no DESC`).all(...args);
  const by_status = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of base) by_status[r.status] += 1;
  const rows = status ? base.filter((r) => r.status === status) : base;
  const notCleared = base.filter((r) => r.doc_kind === 'PAYMENT' && r.status === 'POSTED' && r.clear_status !== 'CLEARED').length;
  return { documents: rows.map((r) => decorate(r)), summary: { by_status, payments_not_cleared: notCleared } };
}

/** Live adjustments and payments that use a register row (other than `exceptId`). */
function liveUsers(docId, exceptId) {
  return db.prepare(`
    SELECT d.id, d.ref_no, d.doc_kind, d.status FROM reia_sap_documents d, json_each(COALESCE(d.source_doc_ids, '[]')) j
    WHERE d.doc_kind IN ('ADJUSTMENT','PAYMENT') AND d.status IN (${LIVE.map(() => '?').join(',')})
      AND j.value = ? AND d.id <> ?
  `).all(...LIVE, docId, exceptId || '');
}

/** Posted debit and credit notes of a portal bill still waiting to be adjusted. */
function unadjustedNotes(invoiceId, side) {
  if (!invoiceId) return [];
  return db.prepare(`
    SELECT id, ref_no, doc_kind, sap_doc_no, fiscal_year, outstanding FROM reia_sap_documents
    WHERE invoice_id = ? AND side = ? AND doc_kind IN ('DEBIT_NOTE','CREDIT_NOTE') AND status = 'POSTED' AND outstanding > 0
    ORDER BY posted_at
  `).all(invoiceId, side);
}

/** Posted rows carrying an SAP document number, on one side, of the kinds given. */
function postedByNo(docNo, side, kinds, fy) {
  const no = sapNo(docNo);
  if (!no) return [];
  return db.prepare(`
    SELECT * FROM reia_sap_documents
    WHERE sap_doc_no = ? AND side = ? AND status = 'POSTED' AND doc_kind IN (${kinds.map(() => '?').join(',')})
      ${fy ? 'AND fiscal_year = ?' : ''}
    ORDER BY fiscal_year DESC
  `).all(no, side, ...kinds, ...(fy ? [String(fy)] : []));
}

function onePosted(docNo, side, kinds, fy, what) {
  if (!String(docNo || '').trim()) throw bad(`Enter the ${what} doc. no.`);
  const rows = postedByNo(docNo, side, kinds, fy);
  if (!rows.length) {
    const any = db.prepare('SELECT doc_kind, side, status FROM reia_sap_documents WHERE sap_doc_no = ?').get(sapNo(docNo));
    if (any && any.side !== side) throw bad(`SAP doc ${docNo} is on the ${any.side.toLowerCase()} side, not the ${side.toLowerCase()} side`);
    if (any && !kinds.includes(any.doc_kind)) throw bad(`SAP doc ${docNo} is a ${KIND_LABEL[any.doc_kind]}, not a ${what}`);
    throw bad(`No posted ${what} with SAP doc no. ${docNo} on the ${side.toLowerCase()} side`);
  }
  if (rows.length > 1) throw bad(`SAP doc no. ${docNo} is posted in more than one fiscal year (${rows.map((r) => r.fiscal_year).join(', ')}); give the year`);
  return rows[0];
}

/**
 * What the portal knows about an SAP document number: the register row, its
 * bill and note papers, and what stops it being paid.
 */
export function lookupDocument({ doc_no, side, fiscal_year }) {
  if (!SIDES.includes(side)) throw bad('side is VENDOR or CUSTOMER');
  const rows = postedByNo(doc_no, side, KINDS, fiscal_year);
  if (!rows.length) throw bad(`No posted document with SAP doc no. ${doc_no} on the ${side.toLowerCase()} side`, 404);
  if (rows.length > 1) throw bad(`SAP doc no. ${doc_no} is posted in more than one fiscal year (${rows.map((r) => r.fiscal_year).join(', ')}); give the year`);
  const doc = getDocument(rows[0].id);
  const inv = doc.invoice_id ? db.prepare('SELECT id, invoice_no, total_amount, rebate, lps, due_date, status FROM invoices WHERE id = ?').get(doc.invoice_id) : null;
  const blockers = ['BILL', 'ADJUSTMENT'].includes(doc.doc_kind) ? unadjustedNotes(doc.invoice_id, side) : [];
  if (REV_OPEN.includes(doc.rev_status)) blockers.unshift(`${doc.ref_no} has a reversal ${doc.rev_status === 'REQUESTED' ? 'requested' : 'under way'}: nothing more is posted against it.`);
  if (doc.tds_status === 'PENDING') blockers.unshift(`Record the TDS SAP deducted on ${doc.sap_doc_no} first: until then what is open on it in SAP is not known here.`);
  return {
    document: doc,
    outstanding: doc.outstanding,
    entity: doc.entity_id ? db.prepare('SELECT id, name, entity_type, sap_vendor_no, sap_customer_no FROM entities WHERE id = ?').get(doc.entity_id) : null,
    invoice_pdf: doc.invoice_pdf,
    note_pdf: doc.note_pdf,
    portal: inv ? { invoice_no: inv.invoice_no, total_amount: inv.total_amount, rebate: inv.rebate || 0, lps: inv.lps || 0, due_date: inv.due_date, status: inv.status } : null,
    in_use_by: liveUsers(doc.id, null),
    blockers,
  };
}

/** Portal bills and notes that may be booked in SAP, for the entry tabs. */
export function candidates({ kind, side }) {
  if (!['BILL', 'DEBIT_NOTE', 'CREDIT_NOTE'].includes(kind)) throw bad('kind is BILL, DEBIT_NOTE or CREDIT_NOTE');
  if (!SIDES.includes(side)) throw bad('side is VENDOR or CUSTOMER');
  const direction = side === 'VENDOR' ? 'SELLER_TO_SJVN' : 'SJVN_TO_BUYER';
  const partyCol = side === 'VENDOR' ? 'sap_vendor_no' : 'sap_customer_no';
  const entityJoin = side === 'VENDOR' ? 'c.seller_id' : 'c.buyer_id';
  const live = `status IN (${LIVE.map((s) => `'${s}'`).join(',')}, 'POSTED')`;
  if (kind === 'BILL') {
    return {
      items: db.prepare(`
        SELECT i.id AS invoice_id, i.invoice_no AS doc_no, e.id AS entity_id, e.name AS entity_name,
               i.total_amount AS amount, substr(COALESCE(i.issued_at, i.created_at), 1, 10) AS document_date,
               e.${partyCol} AS party_no, i.status AS portal_status, i.billing_period,
               (SELECT ref_no FROM reia_sap_documents WHERE invoice_id = i.id AND doc_kind = 'BILL' AND ${live} LIMIT 1) AS booked_ref
        FROM invoices i
        JOIN contracts c ON c.id = i.contract_id
        LEFT JOIN entities e ON e.id = ${entityJoin}
        WHERE i.direction = ? AND i.status IN (${BOOKABLE_BILL_STATUSES.map(() => '?').join(',')}) AND ${REIA_BILL_SQL}
        ORDER BY i.created_at DESC
      `).all(direction, ...BOOKABLE_BILL_STATUSES),
    };
  }
  return {
    items: db.prepare(`
      SELECT n.id AS note_id, n.note_no AS doc_no, n.invoice_id, i.invoice_no, e.id AS entity_id, e.name AS entity_name,
             n.amount, COALESCE(n.issued_date, substr(n.created_at, 1, 10)) AS document_date,
             e.${partyCol} AS party_no, n.status AS portal_status,
             (SELECT ref_no FROM reia_sap_documents WHERE note_id = n.id AND doc_kind IN ('DEBIT_NOTE','CREDIT_NOTE') AND ${live} LIMIT 1) AS booked_ref,
             (SELECT sap_doc_no FROM reia_sap_documents WHERE invoice_id = n.invoice_id AND doc_kind = 'BILL' AND status = 'POSTED' LIMIT 1) AS bill_sap_doc_no
      FROM debit_credit_notes n
      JOIN invoices i ON i.id = n.invoice_id
      JOIN contracts c ON c.id = i.contract_id
      LEFT JOIN entities e ON e.id = ${entityJoin}
      WHERE n.note_type = ? AND n.status IN (${BOOKABLE_NOTE_STATUSES.map(() => '?').join(',')}) AND i.direction = ? AND ${REIA_BILL_SQL}
      ORDER BY n.created_at DESC
    `).all(NOTE_TYPE[kind], ...BOOKABLE_NOTE_STATUSES, direction),
  };
}

// ── Checks ────────────────────────────────────────────────────────────────

function partyNo(v, side, { required = true } = {}) {
  const s = String(v ?? '').trim();
  if (!s) {
    if (required) throw bad(`Enter the ${side === 'VENDOR' ? 'Vendor' : 'Customer'} No.`);
    return null;
  }
  if (!/^\d{1,10}$/.test(s)) throw bad(`${side === 'VENDOR' ? 'Vendor' : 'Customer'} No. is SAP's number: digits only, at most 10`);
  return sapNo(s);
}

function amountOf(v, what, { allowZero = false } = {}) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`${what} must be a number`);
  if (n < 0) throw bad(`${what} cannot be negative`);
  if (!allowZero && paise(n) === 0) throw bad(`${what} must be more than zero`);
  return money(n);
}

function checkDates(documentDate, postingDate) {
  const today = todayIst();
  for (const [v, what] of [[documentDate, 'Document date'], [postingDate, 'Posting date']]) {
    if (!isRealDay(v)) throw bad(`${what} must be a real date, YYYY-MM-DD`);
    if (v > today) throw bad(`${what} ${v} is in the future`);
  }
  if (documentDate > postingDate) throw bad('Document date cannot be after the posting date');
}

function reiaBill(invoiceId) {
  const inv = db.prepare(`
    SELECT i.*, c.seller_id, c.buyer_id, c.project_type, c.contract_no FROM invoices i
    LEFT JOIN contracts c ON c.id = i.contract_id WHERE i.id = ?
  `).get(invoiceId);
  if (!inv) throw bad('Portal bill not found', 404);
  if (String(inv.invoice_no || '').startsWith('DSM-') || ['HYDRO', 'THERMAL'].includes(String(inv.project_type || '').toUpperCase())) {
    throw bad(`${inv.invoice_no} is not a REIA bill`);
  }
  return inv;
}

const sideOfBill = (inv) => (inv.direction === 'SELLER_TO_SJVN' ? 'VENDOR' : 'CUSTOMER');
const partyOfBill = (inv) => (inv.direction === 'SELLER_TO_SJVN' ? inv.seller_id : inv.buyer_id);
const dayOf = (v) => (v ? String(v).slice(0, 10) : null);

/**
 * Check a document and work out what it books, as of now.
 *
 * `input` is a request body for a new draft, or a stored row being checked
 * again (then its sources are read by register id, not by number). `selfId`
 * is the row itself, so its own hold on its sources is not counted against it.
 * Returns the columns to store and the effect posting it will have.
 */
export function planDocument(input, { selfId = null } = {}) {
  const kind = String(input.doc_kind || '').toUpperCase();
  if (!KINDS.includes(kind)) throw bad('Document kind is BILL, DEBIT_NOTE, CREDIT_NOTE, ADJUSTMENT or PAYMENT');
  const side = String(input.side || '').toUpperCase();
  if (!SIDES.includes(side)) throw bad('Choose Vendor or Customer');
  const stored = Boolean(selfId);
  const storedSources = stored ? parse(input.source_doc_ids, []) : null;

  const out = {
    doc_kind: kind, side, party_no: null, entity_id: input.entity_id || null, contract_id: null,
    invoice_id: null, note_id: null, amount: 0, rebate: 0, lps: 0, bank_amount: null,
    billing_doc_no: null, note_doc_no: null, against_doc_no: null, source_doc_ids: [],
    close_ids: [], outstanding: 0, document_date: null, posting_date: null, gl_lines: [], sources: [],
  };
  let portalDate = null;

  if (kind === 'BILL' || kind === 'DEBIT_NOTE' || kind === 'CREDIT_NOTE') {
    let inv = null;
    if (kind !== 'BILL' && input.note_id) {
      const note = db.prepare('SELECT * FROM debit_credit_notes WHERE id = ?').get(input.note_id);
      if (!note) throw bad('Portal note not found', 404);
      if (note.note_type !== NOTE_TYPE[kind]) throw bad(`${note.note_no} is a ${note.note_type.toLowerCase()} note, not a ${KIND_LABEL[kind]}`);
      if (!BOOKABLE_NOTE_STATUSES.includes(note.status)) throw bad(`${note.note_no} is ${note.status.toLowerCase()}; only an issued note is booked in SAP`);
      if (input.invoice_id && input.invoice_id !== note.invoice_id) throw bad(`${note.note_no} is a note on another bill`);
      inv = reiaBill(note.invoice_id);
      const other = db.prepare(`
        SELECT ref_no FROM reia_sap_documents WHERE note_id = ? AND doc_kind IN ('DEBIT_NOTE','CREDIT_NOTE')
          AND status NOT IN ('CANCELLED','FAILED','REVERSED') AND id <> ?
      `).get(note.id, selfId || '');
      if (other) throw bad(`${note.note_no} is already on ${other.ref_no}`, 409);
      out.note_id = note.id;
      out.amount = input.amount === undefined || input.amount === '' || input.amount === null ? money(note.amount) : amountOf(input.amount, 'Amount');
      portalDate = note.issued_date || dayOf(note.created_at);
    } else if (input.invoice_id) {
      inv = reiaBill(input.invoice_id);
      if (kind === 'BILL') {
        if (!BOOKABLE_BILL_STATUSES.includes(inv.status)) throw bad(`${inv.invoice_no} is ${inv.status.toLowerCase().replace(/_/g, ' ')}; only an issued bill is booked in SAP`);
        const other = db.prepare(`
          SELECT ref_no FROM reia_sap_documents WHERE invoice_id = ? AND doc_kind = 'BILL'
            AND status NOT IN ('CANCELLED','FAILED','REVERSED') AND id <> ?
        `).get(inv.id, selfId || '');
        if (other) throw bad(`${inv.invoice_no} is already booked on ${other.ref_no}`, 409);
        out.amount = input.amount === undefined || input.amount === '' || input.amount === null ? money(inv.total_amount) : amountOf(input.amount, 'Amount');
        portalDate = dayOf(inv.issued_at || inv.created_at);
      } else {
        out.amount = amountOf(input.amount, 'Amount');
      }
    } else if (kind === 'BILL') {
      throw bad('Choose the portal bill whose billing document this is');
    } else {
      out.amount = amountOf(input.amount, 'Amount');
    }
    if (inv) {
      if (sideOfBill(inv) !== side) throw bad(`${inv.invoice_no} is a ${sideOfBill(inv).toLowerCase()} bill, not a ${side.toLowerCase()} one`);
      out.invoice_id = inv.id;
      out.contract_id = inv.contract_id;
      out.entity_id = partyOfBill(inv) || out.entity_id;
    }
    if (out.entity_id && !db.prepare('SELECT 1 FROM entities WHERE id = ?').get(out.entity_id)) throw bad('Counterparty not found', 404);
    // Left blank, the party's number is the one it was last posted under.
    const remembered = out.entity_id
      ? db.prepare(`SELECT ${side === 'VENDOR' ? 'sap_vendor_no' : 'sap_customer_no'} AS no FROM entities WHERE id = ?`).get(out.entity_id)?.no
      : null;
    out.party_no = partyNo(String(input.party_no ?? '').trim() || remembered, side);
    if (out.amount <= 0) throw bad('Amount must be more than zero');
    out.outstanding = out.amount;
    out.gl_lines = buildGlLines({ kind, side, partyNo: out.party_no, amount: out.amount });
  } else if (kind === 'ADJUSTMENT') {
    let bill;
    let note;
    if (stored) {
      [bill, note] = storedSources.map((id) => rawDoc(id));
      if (!bill || !note) throw bad('A document this adjustment uses is no longer in the register', 409);
      if (bill.status !== 'POSTED' || note.status !== 'POSTED') throw bad('A document this adjustment uses is no longer posted', 409);
    } else {
      bill = onePosted(input.billing_doc_no, side, ['BILL', 'ADJUSTMENT'], input.billing_doc_fy, 'billing');
      note = onePosted(input.note_doc_no, side, ['DEBIT_NOTE', 'CREDIT_NOTE'], input.note_doc_fy, 'debit/credit note');
    }
    if (bill.side !== side || note.side !== side) throw bad('The billing doc and the note are on different sides');
    tdsKnown(bill);
    tdsKnown(note);
    notBeingReversed(bill);
    notBeingReversed(note);
    if (paise(bill.outstanding) <= 0) throw bad(`Billing doc ${bill.sap_doc_no} has nothing outstanding`);
    if (paise(note.outstanding) <= 0) throw bad(`${KIND_LABEL[note.doc_kind]} ${note.sap_doc_no} is already adjusted`);
    if (bill.party_no !== note.party_no) throw bad(`The billing doc is for ${side === 'VENDOR' ? 'vendor' : 'customer'} ${bill.party_no} and the note for ${note.party_no}`);
    const typed = partyNo(input.party_no, side, { required: false });
    if (typed && typed !== bill.party_no) throw bad(`${side === 'VENDOR' ? 'Vendor' : 'Customer'} No. ${typed} is not the party of billing doc ${bill.sap_doc_no} (${bill.party_no})`);
    if (bill.invoice_id && note.invoice_id && bill.invoice_id !== note.invoice_id) {
      const nb = db.prepare('SELECT invoice_no FROM invoices WHERE id = ?').get(note.invoice_id)?.invoice_no;
      const bb = db.prepare('SELECT invoice_no FROM invoices WHERE id = ?').get(bill.invoice_id)?.invoice_no;
      throw bad(`${KIND_LABEL[note.doc_kind]} ${note.sap_doc_no} is on bill ${nb || note.invoice_id}, not on ${bb || bill.invoice_id}`);
    }
    for (const d of [bill, note]) {
      const users = liveUsers(d.id, selfId);
      if (users.length) throw bad(`SAP doc ${d.sap_doc_no} is already used by ${users[0].ref_no} (${users[0].status.toLowerCase()})`, 409);
    }
    const revised = note.doc_kind === 'DEBIT_NOTE'
      ? (paise(bill.outstanding) + paise(note.outstanding)) / 100
      : (paise(bill.outstanding) - paise(note.outstanding)) / 100;
    if (revised < 0) throw bad(`Credit note ${note.sap_doc_no} (${money(note.outstanding)}) is more than what billing doc ${bill.sap_doc_no} has outstanding (${money(bill.outstanding)})`);
    Object.assign(out, {
      party_no: bill.party_no, entity_id: bill.entity_id || note.entity_id, contract_id: bill.contract_id || note.contract_id,
      invoice_id: bill.invoice_id || note.invoice_id, amount: money(revised), billing_doc_no: bill.sap_doc_no,
      note_doc_no: note.sap_doc_no, source_doc_ids: [bill.id, note.id], close_ids: [bill.id, note.id], outstanding: money(revised),
      sources: [bill, note],
    });
    out.gl_lines = buildGlLines({ kind, side, partyNo: bill.party_no, amount: revised, bill, note });
  } else {
    let against;
    if (stored) {
      against = rawDoc(storedSources[0]);
      if (!against || against.status !== 'POSTED') throw bad('The document this payment is against is no longer posted', 409);
    } else {
      against = onePosted(input.against_doc_no, side, ['BILL', 'DEBIT_NOTE', 'ADJUSTMENT'], input.against_doc_fy, 'document');
    }
    if (against.side !== side) throw bad(`SAP doc ${against.sap_doc_no} is on the other side`);
    tdsKnown(against);
    notBeingReversed(against);
    if (paise(against.outstanding) <= 0) throw bad(`SAP doc ${against.sap_doc_no} has nothing outstanding`);
    const typed = partyNo(input.party_no, side, { required: false });
    if (typed && typed !== against.party_no) throw bad(`${side === 'VENDOR' ? 'Vendor' : 'Customer'} No. ${typed} is not the party of SAP doc ${against.sap_doc_no} (${against.party_no})`);
    const users = liveUsers(against.id, selfId);
    if (users.length) throw bad(`SAP doc ${against.sap_doc_no} is already used by ${users[0].ref_no} (${users[0].status.toLowerCase()})`, 409);
    if (['BILL', 'ADJUSTMENT'].includes(against.doc_kind)) {
      const waiting = unadjustedNotes(against.invoice_id, side);
      if (waiting.length) {
        const w = waiting[0];
        throw bad(`Adjust ${w.doc_kind === 'CREDIT_NOTE' ? 'CN' : 'DN'} ${w.sap_doc_no} against this bill first: payment goes on the revised outstanding`, 409);
      }
    }
    const outstanding = money(against.outstanding);
    const rebate = amountOf(input.rebate, 'Rebate', { allowZero: true });
    const lps = amountOf(input.lps, 'Late payment surcharge', { allowZero: true });
    if (paise(rebate) > paise(outstanding)) throw bad(`Rebate ${rebate} is more than the outstanding ${outstanding}`);
    const bank = (paise(outstanding) - paise(rebate) + paise(lps)) / 100;
    Object.assign(out, {
      party_no: against.party_no, entity_id: against.entity_id, contract_id: against.contract_id, invoice_id: against.invoice_id,
      amount: outstanding, rebate, lps, bank_amount: money(bank), against_doc_no: against.sap_doc_no,
      source_doc_ids: [against.id], close_ids: [against.id], outstanding: 0, sources: [against],
    });
    out.gl_lines = buildGlLines({ kind, side, partyNo: against.party_no, amount: outstanding, rebate, lps, bank, againstText: `${against.sap_doc_no}/${against.fiscal_year}` });
  }

  out.posting_date = input.posting_date || todayIst();
  out.document_date = input.document_date || portalDate || out.posting_date;
  checkDates(out.document_date, out.posting_date);
  return out;
}

/** The fields a re-check compares against what was stored: what SAP would book. */
const fingerprint = (p) => JSON.stringify({
  party_no: p.party_no, amount: money(p.amount), rebate: money(p.rebate || 0), lps: money(p.lps || 0),
  bank_amount: p.bank_amount === null || p.bank_amount === undefined ? null : money(p.bank_amount),
  source_doc_ids: Array.isArray(p.source_doc_ids) ? p.source_doc_ids : parse(p.source_doc_ids, []),
  gl_lines: Array.isArray(p.gl_lines) ? p.gl_lines : parse(p.gl_lines_json, []),
});

/** Check a stored row again, as of now; refused if what it books has moved. */
function recheck(row, dates = {}) {
  const plan = planDocument({ ...row, ...dates }, { selfId: row.id });
  if (fingerprint(plan) !== fingerprint(row)) {
    throw bad(`${row.ref_no}'s figures have moved since it was prepared; cancel it and prepare it again`, 409);
  }
  return plan;
}

// ── Writing ───────────────────────────────────────────────────────────────

export function createDraft(body, user) {
  const role = user?.role;
  const kind = String(body.doc_kind || '').toUpperCase();
  if (role === 'FINANCE_USER' && kind !== 'PAYMENT') throw bad('Finance prepares payments; bills, notes and adjustments are the REIA maker\'s', 403);
  return db.transaction(() => {
    const p = planDocument(body);
    const id = newId('SDOC');
    const fy = fiscalYearOf(p.posting_date);
    const refNo = nextRefNo(fy);
    db.prepare(`
      INSERT INTO reia_sap_documents (
        id, ref_no, doc_kind, side, party_no, entity_id, contract_id, invoice_id, note_id, amount, rebate, lps, bank_amount,
        billing_doc_no, note_doc_no, against_doc_no, source_doc_ids, outstanding, gl_lines_json, company_code,
        document_date, posting_date, fiscal_year, status, remarks, created_by, created_by_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?)
    `).run(
      id, refNo, p.doc_kind, p.side, p.party_no, p.entity_id, p.contract_id, p.invoice_id, p.note_id, p.amount, p.rebate, p.lps,
      p.bank_amount, p.billing_doc_no, p.note_doc_no, p.against_doc_no, JSON.stringify(p.source_doc_ids), JSON.stringify(p.gl_lines),
      companyCode(), p.document_date, p.posting_date, fy, body.remarks ? String(body.remarks).slice(0, 500) : null,
      user?.name || null, user?.id || null,
    );
    return getDocument(id);
  })();
}

function companyCode() {
  return db.prepare("SELECT company_code FROM reia_sap_gl_map WHERE gl_type = 'PURCHASE'").get()?.company_code || '1000';
}

function mustBe(row, statuses, verb) {
  if (!row) throw bad('Document not found', 404);
  if (!statuses.includes(row.status)) {
    throw bad(`${row.ref_no} is ${row.status.toLowerCase()}; only a ${statuses.map((s) => s.toLowerCase()).join(' or ')} document can be ${verb}`, 409);
  }
}

function notThePreparer(row, user, verb) {
  if (row.created_by_id && user?.id && row.created_by_id === user.id) {
    throw bad(`You prepared ${row.ref_no}, so someone else ${verb} it.`, 403);
  }
}

/**
 * A posted document's effect on the register: it is open, and what it used is
 * closed. Only a row still in one of the `from` statuses is posted; if it has
 * moved on (someone else settled it meanwhile) nothing is written and this
 * returns false.
 */
function applyPosted(row, plan, { sapDocNo, fiscalYear, documentDate, postingDate, via, message, response, from, tds = false }) {
  let changed;
  try {
    changed = db.prepare(`
      UPDATE reia_sap_documents
      SET status = 'POSTED', sap_doc_no = ?, fiscal_year = ?, document_date = ?, posting_date = ?, posted_via = ?,
          outstanding = ?, tds_status = ?, tds_amount = NULL, sap_message = ?, sap_response_json = COALESCE(?, sap_response_json),
          clear_status = CASE WHEN doc_kind = 'PAYMENT' THEN 'PENDING' ELSE NULL END,
          posted_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ? AND status IN (${from.map(() => '?').join(',')})
    `).run(sapDocNo, fiscalYear, documentDate, postingDate, via, plan.outstanding, tds ? 'PENDING' : null, message || null,
      response ? JSON.stringify(response) : null, row.id, ...from).changes;
  } catch (err) {
    if (/UNIQUE/.test(err.message)) {
      const other = db.prepare('SELECT ref_no FROM reia_sap_documents WHERE company_code = ? AND fiscal_year = ? AND sap_doc_no = ?')
        .get(row.company_code, fiscalYear, sapDocNo);
      throw bad(`SAP doc no. ${sapDocNo} of ${fiscalYear} is already recorded on ${other?.ref_no || 'another row'}`, 409);
    }
    throw err;
  }
  if (!changed) return false;
  const close = db.prepare("UPDATE reia_sap_documents SET outstanding = 0, updated_at = datetime('now') WHERE id = ?");
  for (const id of plan.close_ids) close.run(id);
  if (['BILL', 'DEBIT_NOTE', 'CREDIT_NOTE'].includes(row.doc_kind) && row.entity_id) {
    const col = row.side === 'VENDOR' ? 'sap_vendor_no' : 'sap_customer_no';
    db.prepare(`UPDATE entities SET ${col} = ? WHERE id = ?`).run(row.party_no, row.entity_id);
  }
  return true;
}

/**
 * True while a row's BAPI call may still be running: it is UNKNOWN, still
 * says it is being sent, and was sent less than the call's time limit ago.
 * Nobody records or clears such a row until SAP has answered or the call has
 * timed out, or SAP's late answer and the person's step would cross.
 */
function sendingNow(id) {
  return Boolean(db.prepare(`
    SELECT 1 FROM reia_sap_documents
    WHERE id = ? AND status = 'UNKNOWN' AND sap_message = ? AND updated_at > datetime('now', ?)
  `).get(id, SENDING, `-${IN_FLIGHT_SECONDS} seconds`));
}

function notWhileSending(row) {
  if (sendingNow(row.id)) {
    throw bad(`${row.ref_no} is with SAP now and has not been answered yet; wait for SAP's answer (at most ${IN_FLIGHT_SECONDS} seconds), then try again`, 409);
  }
}

const ymd = (d) => String(d).replace(/-/g, '');
const pad10 = (n) => String(n).padStart(10, '0');
// SAP's own form of a document number: digits padded to 10.
const belnr = (no) => (/^\d+$/.test(String(no)) ? pad10(no) : String(no));

/** The BAPI request for a row (design §6), with the assignments of SAP_BAPI_POSTING. */
export function bapiRequest(row, plan, sapUserId) {
  const username = cleanSapUserId(sapUserId);
  if (!username) throw bad('No SAP user ID to enter the document under');
  const lines = plan.gl_lines;
  const posting = bapiPosting();
  const header = {
    BUS_ACT: posting.busAct,
    COMP_CODE: row.company_code,
    DOC_DATE: ymd(row.document_date),
    PSTNG_DATE: ymd(row.posting_date),
    FISC_YEAR: row.fiscal_year,
    DOC_TYPE: docTypeFor(row.doc_kind, row.side),
    REF_DOC_NO: sapRef(row.ref_no),
    HEADER_TXT: `REIA ${KIND_LABEL[row.doc_kind]}`.slice(0, 25),
    USERNAME: username,
  };
  const item = (l) => pad10(l.item_no);
  const text = (l) => String(l.text || '').slice(0, 50);
  const accounts = {
    ACCOUNTGL: lines.filter((l) => l.account_type === 'GL').map((l) => ({
      ITEMNO_ACC: item(l), GL_ACCOUNT: pad10(l.gl_code), PLANT: l.plant, ITEM_TEXT: text(l),
      ...glAssignment(posting, l),
    })),
    ACCOUNTPAYABLE: lines.filter((l) => l.account_type === 'VENDOR').map((l) => ({
      ITEMNO_ACC: item(l), VENDOR_NO: pad10(l.party_no), ITEM_TEXT: text(l), ...(row.against_doc_no ? { ALLOC_NMBR: row.against_doc_no } : {}),
      ...posting.vendor,
    })),
    ACCOUNTRECEIVABLE: lines.filter((l) => l.account_type === 'CUSTOMER').map((l) => ({
      ITEMNO_ACC: item(l), CUSTOMER: pad10(l.party_no), ITEM_TEXT: text(l), ...(row.against_doc_no ? { ALLOC_NMBR: row.against_doc_no } : {}),
    })),
    // The BAPI's sign: a debit is positive, a credit negative.
    CURRENCYAMOUNT: lines.map((l) => ({ ITEMNO_ACC: item(l), CURRENCY: 'INR', AMT_DOCCUR: l.dr_cr === 'DR' ? money(l.amount) : -money(l.amount) })),
  };
  // TDS on a vendor's bill and debit note (SAP team, 2-Dec-2026). SAP works
  // out the tax on the base it is given at Q4's configured rate (the portal
  // names no percentage, 9-Dec-2026); the portal keeps the 194Q 50 lakh limit
  // (user's decision, 8-Dec-2026): no TDS line while the FY total is within
  // it, and then only the part above it, entered by hand (BAS_AMT_IND = X).
  // A credit note carries none.
  const vendorLine = lines.find((l) => l.account_type === 'VENDOR');
  const limit = vendorLine ? tds194q({ ...row, amount: vendorLine.amount, party_no: row.party_no ?? vendorLine.party_no }) : null;
  if (limit && paise(limit.base) > 0) {
    accounts.ACCOUNTWT = [{ ITEMNO_ACC: item(vendorLine), ...posting.tds, BAS_AMT_TC: money(limit.base), BAS_AMT_IND: 'X' }];
  }
  // Only the structures this document uses: a vendor's posting carries no
  // ACCOUNTRECEIVABLE (SAP team, 4-Dec-2026: DOCUMENTHEADER, ACCOUNTGL,
  // ACCOUNTPAYABLE, ACCOUNTWT, CURRENCYAMOUNT).
  for (const k of ['ACCOUNTGL', 'ACCOUNTPAYABLE', 'ACCOUNTRECEIVABLE']) if (!accounts[k].length) delete accounts[k];
  if (row.doc_kind !== 'ADJUSTMENT') return { DOCUMENTHEADER: header, ...accounts };
  // An adjustment clears the two open items and leaves one for the revised amount.
  const [bill, note] = plan.sources;
  const newLine = lines[lines.length - 1];
  const revisedOpen = paise(plan.amount) > 0;
  return {
    DOCUMENTHEADER: header,
    ACCOUNT_TYPE: row.side === 'VENDOR' ? 'K' : 'D',
    ACCOUNT: pad10(row.party_no),
    CLEARING: [bill, note].map((d) => ({ COMP_CODE: d.company_code, DOC_NO: belnr(d.sap_doc_no), FISC_YEAR: d.fiscal_year, AMT_DOCCUR: money(d.outstanding) })),
    NEW_ITEM: revisedOpen
      ? { ITEMNO_ACC: item(newLine), AMT_DOCCUR: newLine.dr_cr === 'DR' ? money(newLine.amount) : -money(newLine.amount), CURRENCY: 'INR', ITEM_TEXT: text(newLine) }
      : null,
    ...accounts,
  };
}

/**
 * Send a row already marked UNKNOWN to SAP, and settle it on SAP's answer.
 * The row's sources stay held by it throughout, so nothing else can use them.
 */
async function dispatch(id, plan, sender) {
  const row = rawDoc(id);
  const request = bapiRequest(row, plan, sender.sapId);
  // The base goes on the row before the call, so the next bill of this vendor counts it.
  const tdsBase = takesTds(row) ? money(request.ACCOUNTWT?.[0]?.BAS_AMT_TC || 0) : null;
  db.prepare(`UPDATE reia_sap_documents SET sap_request_json = ?, sap_message = ?, tds_base = ?, sent_by = ?, sent_by_id = ?, sap_username = ?,
    updated_at = datetime('now') WHERE id = ?`)
    .run(JSON.stringify(request), SENDING, tdsBase, sender.name, sender.id, sender.sapId, id);
  const settle = (status, message, response) => db.prepare(`
    UPDATE reia_sap_documents SET status = ?, sap_message = ?, sap_response_json = COALESCE(?, sap_response_json), updated_at = datetime('now')
    WHERE id = ? AND status = 'UNKNOWN'
  `).run(status, message, response ? JSON.stringify(response) : null, id);

  let answer;
  try {
    answer = row.doc_kind === 'ADJUSTMENT' ? await clearDocuments(request) : await postDocument(request);
  } catch (err) {
    if (err.notConfigured) settle('APPROVED', NOT_CONNECTED, null);
    else if (err.noAnswer) settle('UNKNOWN', `${err.message}. SAP may hold it: record its SAP doc no., or mark it not in SAP before sending again.`, err.response || null);
    // Refused before anything was posted (login, authorisation).
    else settle('FAILED', err.message, null);
    return getDocument(id);
  }
  if (!answer.ok) {
    settle('FAILED', `SAP refused it: ${answer.messages || 'no message'}`, answer.response);
    return getDocument(id);
  }
  const docNo = sapNo(answer.docNo);
  const fiscalYear = answer.fiscalYear || row.fiscal_year;
  try {
    const posted = db.transaction(() => applyPosted(row, plan, {
      sapDocNo: docNo, fiscalYear, documentDate: row.document_date,
      postingDate: row.posting_date, via: 'BAPI', message: answer.messages || null, response: answer.response, from: ['UNKNOWN'],
      tds: Boolean(request.ACCOUNTWT),
    }))();
    if (!posted) {
      // The row moved on while SAP was answering (it should not: the steps
      // that move an UNKNOWN row wait for the call). SAP's number is kept on
      // it, and a row that could be sent again is held, for a person to sort out.
      const now = rawDoc(id);
      db.prepare(`
        UPDATE reia_sap_documents
        SET status = CASE WHEN status IN ('FAILED','APPROVED') THEN 'UNKNOWN' ELSE status END,
            sap_message = ?, sap_response_json = COALESCE(?, sap_response_json), updated_at = datetime('now')
        WHERE id = ?
      `).run(`SAP answered late: it posted this as ${docNo}/${fiscalYear} after the row had become ${now.status.toLowerCase()}${now.sap_doc_no ? ` (${now.sap_doc_no})` : ''}. Look in SAP; if it holds the document twice, reverse one.`,
        answer.response ? JSON.stringify(answer.response) : null, id);
    }
  } catch (err) {
    // SAP posted it, but the register could not take it: keep it UNKNOWN with SAP's number in the message.
    settle('UNKNOWN', `SAP posted it as ${docNo}/${fiscalYear} but the register could not record it: ${err.message}`, answer.response);
  }
  // A BAPI payment leaves what it paid open in SAP: pair the two at once.
  if (row.doc_kind === 'PAYMENT' && rawDoc(id).status === 'POSTED') return clearNow(id, sender).catch(() => getDocument(id));
  return getDocument(id);
}

/** The checker approves a draft. With the BAPI configured, it goes to SAP at once. */
export async function approveDocument(id, user) {
  const row = rawDoc(id);
  mustBe(row, ['DRAFT'], 'approved');
  notThePreparer(row, user, 'approves');
  const cfg = bapiFor(row);
  // Approving is the portal's decision; sending is entering it in SAP. A
  // checker with no SAP user ID approves, and the row waits for one who has.
  const sender = cfg.ready ? senderOf(user) : null;
  const send = cfg.ready && Boolean(sender);
  const waiting = cfg.ready
    ? `Approved, not sent to SAP: ${user?.name || 'the approver'} has no SAP user ID on the portal. A checker with one sends it, or the administrator enters it under Staff users`
    : cfg.message;
  const plan = db.transaction(() => {
    const p = recheck(row);
    const changed = db.prepare(`
      UPDATE reia_sap_documents SET status = ?, sap_message = ?, approved_by = ?, approved_by_id = ?, approved_at = datetime('now'),
             updated_at = datetime('now')
      WHERE id = ? AND status = 'DRAFT'
    `).run(send ? 'UNKNOWN' : 'APPROVED', send ? SENDING : waiting,
      user?.name || null, user?.id || null, id).changes;
    if (!changed) throw bad(`${row.ref_no} was approved by someone else just now`, 409);
    return p;
  })();
  if (!send) return getDocument(id);
  return dispatch(id, plan, sender);
}

/** The checker sends an approved row, or one SAP refused, again. */
export async function sendDocument(id, user) {
  const row = rawDoc(id);
  mustBe(row, ['APPROVED', 'FAILED'], 'sent');
  notThePreparer(row, user, 'sends');
  const cfg = bapiFor(row);
  if (!cfg.ready && row.side === 'CUSTOMER' && !customerOpen()) {
    throw bad(`${CUSTOMER_LATER}; record the SAP doc no. if it was posted in SAP by hand`, 400);
  }
  if (!cfg.ready) throw bad(`${NOT_CONNECTED}: set ${cfg.missing.join(', ')} in backend/.env, or record the SAP doc no. of a document posted in SAP by hand`, 400);
  const sender = mustSend(user);
  const plan = db.transaction(() => {
    const p = recheck(row);
    const changed = db.prepare(`
      UPDATE reia_sap_documents SET status = 'UNKNOWN', sap_message = ?,
             approved_by = COALESCE(approved_by, ?), approved_by_id = COALESCE(approved_by_id, ?),
             approved_at = COALESCE(approved_at, datetime('now')), updated_at = datetime('now')
      WHERE id = ? AND status IN ('APPROVED','FAILED')
    `).run(SENDING, user?.name || null, user?.id || null, id).changes;
    if (!changed) throw bad(`${row.ref_no} is being sent by someone else just now`, 409);
    return p;
  })();
  return dispatch(id, plan, sender);
}

/** The checker records the number of a document SAP holds (posted there by hand, or posted with no answer). */
export function recordDocument(id, body, user) {
  const row = rawDoc(id);
  mustBe(row, ['APPROVED', 'FAILED', 'UNKNOWN'], 'recorded');
  notThePreparer(row, user, 'records');
  notWhileSending(row);
  const typedNo = String(body.sap_doc_no || '').trim();
  if (!/^[A-Za-z0-9]{1,10}$/.test(typedNo)) throw bad('SAP doc no. is SAP\'s document number: letters and digits, at most 10');
  const sapDocNo = sapNo(typedNo);
  const documentDate = body.document_date || row.document_date;
  const postingDate = body.posting_date || row.posting_date;
  checkDates(documentDate, postingDate);
  const fiscalYear = body.fiscal_year === undefined || body.fiscal_year === '' || body.fiscal_year === null
    ? fiscalYearOf(postingDate) : String(body.fiscal_year).trim();
  if (!/^\d{4}$/.test(fiscalYear)) throw bad('Fiscal year is four digits, e.g. 2026');
  // SAP gives a document the fiscal year of its posting date; another year would
  // let one SAP document be recorded twice under the unique number.
  if (fiscalYear !== fiscalYearOf(postingDate)) {
    throw bad(`Fiscal year ${fiscalYear} is not that of posting date ${postingDate} (${fiscalYearOf(postingDate)}); SAP posts a document in its posting date's year`);
  }
  db.transaction(() => {
    const fresh = rawDoc(id);
    mustBe(fresh, ['APPROVED', 'FAILED', 'UNKNOWN'], 'recorded');
    notWhileSending(fresh);
    const plan = recheck(fresh, { document_date: documentDate, posting_date: postingDate });
    // Posted by hand: what SAP should have deducted on, by the same 194Q limit.
    const limit = tds194q({ ...fresh, fiscal_year: fiscalYear });
    const base = limit ? money(limit.base) : null;
    applyPosted(fresh, plan, {
      sapDocNo, fiscalYear, documentDate, postingDate, via: 'MANUAL',
      message: `SAP doc no. recorded by ${user?.name || 'the checker'}`, response: null, from: ['APPROVED', 'FAILED', 'UNKNOWN'],
      tds: paise(base || 0) > 0,
    });
    if (base !== null) db.prepare('UPDATE reia_sap_documents SET tds_base = ? WHERE id = ?').run(base, id);
    db.prepare(`
      UPDATE reia_sap_documents SET approved_by = COALESCE(approved_by, ?), approved_by_id = COALESCE(approved_by_id, ?),
             approved_at = COALESCE(approved_at, datetime('now')) WHERE id = ?
    `).run(user?.name || null, user?.id || null, id);
  })();
  return getDocument(id);
}

// ── A payment's clearing in SAP ───────────────────────────────────────────
//
// BAPI_ACC_DOCUMENT_POST books a payment (KZ/DZ) but clears nothing: in EDQ
// 900 (7-Dec-2026, cases 8 and 8b, and the portal's own SDOC/000006) the
// invoice and the payment both stayed open in FBL1N. The register closes the
// paid document when the payment posts, so SAP is brought in step by a second
// call to the wrapper's Clearing: the paid document and the payment, each for
// the payment's party line, netting to nothing (tested as 7b and 7c, which
// cleared them as 0100022031 and 0100022033).
//
// The payment's party line is always the paid document's outstanding (rebate,
// LPS and bank are GL lines), so the two always net to zero. The wrapper
// refuses a second clearing of one reference (it answers W "Already posted"
// with the first one's number), so a clearing with no answer is sent again
// safely.

const CLEAR_SENDING = 'Clearing in SAP; no answer recorded yet';
const CLEARABLE = ['PENDING', 'UNKNOWN', 'FAILED'];

/** True while a payment's clearing call may still be running. */
function clearingNow(row) {
  if (row.clear_status !== 'SENDING' || !row.clear_sent_at) return false;
  const sent = Date.parse(`${String(row.clear_sent_at).replace(' ', 'T')}Z`);
  return Number.isFinite(sent) && Date.now() - sent < IN_FLIGHT_SECONDS * 1000;
}

/** The clearing's own reference: the payment's, with SDCL for SDOC (XBLNR holds 16). */
export const clearRef = (refNo) => {
  const ref = sapRef(refNo);
  // Without a code: SDCL for SDOC. With one: the code, C, and the reference less its century (MAC1C2627000010).
  return ref.startsWith('SDOC') ? ref.replace(/^SDOC/, 'SDCL') : `${ref.slice(0, 4)}C${ref.slice(6)}`;
};

/** The Clearing request that pairs a posted payment with the document it paid. */
export function clearingRequest(row, sapUserId) {
  const username = cleanSapUserId(sapUserId);
  if (!username) throw bad('No SAP user ID to enter the clearing under');
  const against = rawDoc(parse(row.source_doc_ids, [])[0]);
  if (!against || !against.sap_doc_no) throw bad(`The document ${row.ref_no} paid is no longer in the register`, 409);
  // The clearing date: today, or the payment's posting date if that is later.
  const date = [todayIst(), row.posting_date, against.posting_date].filter(Boolean).sort().pop();
  const posting = bapiPosting();
  const V = row.side === 'VENDOR';
  const item = pad10(3);
  return {
    DOCUMENTHEADER: {
      BUS_ACT: posting.busAct,
      COMP_CODE: row.company_code,
      DOC_DATE: ymd(date),
      PSTNG_DATE: ymd(date),
      FISC_YEAR: fiscalYearOf(date),
      DOC_TYPE: docTypeFor('ADJUSTMENT', row.side),
      REF_DOC_NO: clearRef(row.ref_no),
      // FB05 enters a clearing under the wrapper's own login (its i_user is
      // sy-uname), so the sender's SAP ID also goes in the header text (BKTXT, 25).
      HEADER_TXT: `REIA clearing ${username}`.slice(0, 25),
      USERNAME: username,
    },
    ACCOUNT_TYPE: V ? 'K' : 'D',
    ACCOUNT: pad10(row.party_no),
    CLEARING: [against, row].map((d) => ({ COMP_CODE: d.company_code, DOC_NO: belnr(d.sap_doc_no), FISC_YEAR: d.fiscal_year, AMT_DOCCUR: money(row.amount) })),
    NEW_ITEM: { ITEMNO_ACC: item, AMT_DOCCUR: 0, CURRENCY: 'INR' },
    ...(V
      ? { ACCOUNTPAYABLE: [{ ITEMNO_ACC: item, VENDOR_NO: pad10(row.party_no), ...posting.vendor }] }
      : { ACCOUNTRECEIVABLE: [{ ITEMNO_ACC: item, CUSTOMER: pad10(row.party_no) }] }),
  };
}

function mustClear(row) {
  if (!row) throw bad('Document not found', 404);
  if (row.doc_kind !== 'PAYMENT' || row.status !== 'POSTED') throw bad(`${row.ref_no} is not a posted payment; only a payment is cleared against what it paid`, 409);
  if (row.clear_status === 'CLEARED') throw bad(`${row.ref_no} is already cleared in SAP (${row.clear_doc_no})`, 409);
  notBeingReversed(row);
  if (clearingNow(row)) throw bad(`${row.ref_no}'s clearing is with SAP now and has not been answered yet; wait for SAP's answer (at most ${IN_FLIGHT_SECONDS} seconds), then try again`, 409);
}

/** Send a posted payment's clearing; the caller has checked who may. */
async function clearNow(id, sender) {
  const row = rawDoc(id);
  const cfg = bapiFor(row);
  if (!cfg.ready) {
    db.prepare("UPDATE reia_sap_documents SET clear_message = ?, updated_at = datetime('now') WHERE id = ? AND clear_status <> 'CLEARED'")
      .run(`${cfg.message}: clear it in SAP by hand (F-44 / F-32) and record the clearing doc no.`, id);
    return getDocument(id);
  }
  let request;
  try {
    request = clearingRequest(row, sender?.sapId);
  } catch (err) {
    db.prepare("UPDATE reia_sap_documents SET clear_status = 'FAILED', clear_message = ?, updated_at = datetime('now') WHERE id = ?").run(err.message, id);
    return getDocument(id);
  }
  const taken = db.prepare(`
    UPDATE reia_sap_documents SET clear_status = 'SENDING', clear_message = ?, clear_request_json = ?, clear_sent_at = datetime('now'),
           clear_by = ?, clear_by_id = ?, clear_sap_username = ?, updated_at = datetime('now')
    WHERE id = ? AND status = 'POSTED' AND (clear_status IN (${CLEARABLE.map(() => '?').join(',')}) OR (clear_status = 'SENDING' AND clear_sent_at <= datetime('now', ?)))
  `).run(CLEAR_SENDING, JSON.stringify(request), sender.name, sender.id, sender.sapId, id, ...CLEARABLE, `-${IN_FLIGHT_SECONDS} seconds`).changes;
  if (!taken) throw bad(`${row.ref_no}'s clearing is being sent by someone else just now`, 409);
  const settle = (status, message, response) => db.prepare(`
    UPDATE reia_sap_documents SET clear_status = ?, clear_message = ?, clear_response_json = COALESCE(?, clear_response_json), updated_at = datetime('now')
    WHERE id = ? AND clear_status = 'SENDING'
  `).run(status, message, response ? JSON.stringify(response) : null, id);

  let answer;
  try {
    answer = await clearDocuments(request);
  } catch (err) {
    if (err.notConfigured) settle('PENDING', `${NOT_CONNECTED}: clear it in SAP by hand and record the clearing doc no.`, null);
    else if (err.noAnswer) settle('UNKNOWN', `${err.message}. SAP may have cleared it: send the clearing again (SAP will not clear twice; it answers with the document it holds), or record its clearing doc no.`, err.response || null);
    else settle('FAILED', err.message, null);
    return getDocument(id);
  }
  if (!answer.ok) {
    settle('FAILED', `SAP refused the clearing: ${answer.messages || 'no message'}. The payment stays posted; clear it again, or in SAP by hand and record the clearing doc no.`, answer.response);
    return getDocument(id);
  }
  db.prepare(`
    UPDATE reia_sap_documents SET clear_status = 'CLEARED', clear_doc_no = ?, clear_fiscal_year = ?, clear_via = 'BAPI', clear_message = ?,
           clear_response_json = ?, cleared_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ? AND clear_status = 'SENDING'
  `).run(sapNo(answer.docNo), answer.fiscalYear || request.DOCUMENTHEADER.FISC_YEAR, answer.messages || null, JSON.stringify(answer.response), id);
  return getDocument(id);
}

/** The checker sends a posted payment's clearing (again). */
export async function clearPayment(id, user) {
  const row = rawDoc(id);
  mustClear(row);
  notThePreparer(row, user, 'clears');
  const cfg = bapiFor(row);
  if (!cfg.ready) {
    throw bad(`${cfg.message}${cfg.missing?.length && row.side === 'VENDOR' ? `: set ${cfg.missing.join(', ')} in backend/.env` : ''}; clear it in SAP by hand (F-44 / F-32) and record the clearing doc no.`, 400);
  }
  return clearNow(id, mustSend(user));
}

/** The checker records the clearing SAP holds (F-44 / F-32 / F-53 by hand, or a clearing with no answer). */
export function recordClearing(id, body, user) {
  const row = rawDoc(id);
  mustClear(row);
  notThePreparer(row, user, 'records');
  const typedNo = String(body.clear_doc_no || '').trim();
  if (!/^[A-Za-z0-9]{1,10}$/.test(typedNo)) throw bad('Clearing doc no. is SAP\'s document number: letters and digits, at most 10');
  const fy = body.clear_fiscal_year === undefined || body.clear_fiscal_year === '' || body.clear_fiscal_year === null
    ? fiscalYearOf(todayIst()) : String(body.clear_fiscal_year).trim();
  if (!/^\d{4}$/.test(fy)) throw bad('Fiscal year is four digits, e.g. 2026');
  const changed = db.prepare(`
    UPDATE reia_sap_documents SET clear_status = 'CLEARED', clear_doc_no = ?, clear_fiscal_year = ?, clear_via = 'MANUAL', clear_message = ?,
           cleared_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ? AND status = 'POSTED' AND clear_status <> 'CLEARED' AND (clear_status <> 'SENDING' OR clear_sent_at <= datetime('now', ?))
  `).run(sapNo(typedNo), fy, `Clearing doc no. recorded by ${user?.name || 'the checker'}`, id, `-${IN_FLIGHT_SECONDS} seconds`).changes;
  if (!changed) throw bad(`${row.ref_no} was cleared or sent for clearing by someone else just now`, 409);
  return getDocument(id);
}

// ── 194Q: the 50 lakh limit ───────────────────────────────────────────────
//
// Income-tax s.194Q (393 in the 2025 Act): the buyer deducts tax on what it
// buys from one seller in a financial year above Rs 50 lakh, on the part above
// it only (confirmed 9-Dec-2026). SAP works out the tax on the base it is sent,
// at the rate of WHT code Q4 as configured there: the portal names no rate. The
// portal keeps the limit (user's decision, 8-Dec-2026; HANDOFF.md, Mac list item 3):
//
//   purchases  = opening (booked in SAP outside the portal this FY)
//              + vendor bills (KR), sent or posted
//   base sent  = what is above the limit after this bill, less the base
//                already taxed (outside the portal: all above the limit)
//
// Only bills count (9-Dec-2026): SAP's own total will come from ACDOCA over
// document types KR/RE, without KG, so debit and credit notes neither raise
// nor lower it here either. A debit note takes TDS on all of it once the
// seller's bills are already above the limit, and none before; a credit note
// takes none. The seller is one PAN; an entity without one is its SAP vendor
// number. The limit is the masters' seller_invoice_tds_threshold, the same
// figure the bill PDF uses.

const tdsLimit = () => getParamNumber('seller_invoice_tds_threshold', 5000000) || 5000000;

const isPan = (v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v);
const panOf = (v) => String(v || '').toUpperCase().trim();

/**
 * The seller 194Q counts: its PAN, or its SAP vendor number. A row with no
 * entity, or with an entity that has no PAN, takes the PAN of the entity that
 * vendor number belongs to (the entity's own number, else a document posted
 * under it), so a note keyed by vendor alone counts in the seller's year
 * (SAP PC, 8-Dec-2026: CN SDOC/000004 sat apart from its PAN).
 */
function partyKey(entityId, partyNo) {
  const own = entityId ? panOf(db.prepare('SELECT pan_no FROM entities WHERE id = ?').get(entityId)?.pan_no) : '';
  if (isPan(own)) return `PAN:${own}`;
  if (partyNo) {
    const byVendor = db.prepare(`
      SELECT e.pan_no FROM entities e WHERE e.sap_vendor_no = ? AND e.pan_no IS NOT NULL AND e.pan_no <> ''
      UNION ALL
      SELECT e.pan_no FROM reia_sap_documents d JOIN entities e ON e.id = d.entity_id
      WHERE d.side = 'VENDOR' AND d.party_no = ? AND e.pan_no IS NOT NULL AND e.pan_no <> ''
    `).all(partyNo, partyNo).map((r) => panOf(r.pan_no)).find(isPan);
    if (byVendor) return `PAN:${byVendor}`;
  }
  return `VENDOR:${partyNo}`;
}

/** This FY's vendor documents of a seller that SAP holds or may hold, and its opening purchases. */
function sellerYear(key, fy, exceptId = '') {
  const rows = db.prepare(`
    SELECT d.id, d.doc_kind, d.amount, d.tds_base, d.party_no, d.entity_id, d.ref_no, d.sap_doc_no, d.posting_date, d.status, e.pan_no, e.name AS entity_name
    FROM reia_sap_documents d LEFT JOIN entities e ON e.id = d.entity_id
    WHERE d.side = 'VENDOR' AND d.doc_kind = 'BILL' AND d.fiscal_year = ?
      AND d.status IN ('POSTED','UNKNOWN') AND d.id <> ?
  `).all(fy, exceptId).filter((r) => partyKey(r.entity_id, r.party_no) === key);
  const opening = money(db.prepare('SELECT purchases FROM reia_sap_tds_opening WHERE party_key = ? AND fiscal_year = ?').get(key, fy)?.purchases || 0);
  return { rows, opening };
}

function yearFigures(rows, opening, limit) {
  const over = (v) => Math.max(0, v - limit);
  let purchases = paise(opening);
  let based = paise(over(opening));
  for (const r of rows) {
    purchases += paise(r.amount);
    based += paise(r.tds_base || 0);
  }
  return { purchases: purchases / 100, based: based / 100 };
}

/**
 * What the 194Q limit makes of a vendor bill or debit note: the FY total
 * before and after it, and the base to send SAP (0: no TDS line). Null for a
 * row SAP takes no TDS on.
 */
export function tds194q(row) {
  if (!takesTds(row)) return null;
  const limit = tdsLimit();
  const fy = String(row.fiscal_year || fiscalYearOf(row.posting_date));
  const key = partyKey(row.entity_id, row.party_no);
  const { rows, opening } = sellerYear(key, fy, row.id || '');
  const { purchases, based } = yearFigures(rows, opening, limit);
  const amount = paise(Number(row.amount) || 0);
  // A debit note is not counted: all of it is taxed once the bills are above the limit.
  if (row.doc_kind === 'DEBIT_NOTE') {
    const base = paise(purchases) > paise(limit) ? amount / 100 : 0;
    return { party_key: key, fiscal_year: fy, limit, opening, before: purchases, after: purchases, taxed_before: based, base, counted: false };
  }
  const after = (paise(purchases) + amount) / 100;
  const due = Math.max(0, paise(after) - paise(limit) - paise(based));
  const base = Math.min(due, amount) / 100;
  return { party_key: key, fiscal_year: fy, limit, opening, before: purchases, after, taxed_before: based, base };
}

/** Every seller's 194Q year: purchases so far, the base taxed, and the opening figure. */
export function tds194qYear(fy) {
  const year = String(fy || fiscalYearOf(todayIst()));
  if (!/^\d{4}$/.test(year)) throw bad('Fiscal year is four digits, e.g. 2026');
  const limit = tdsLimit();
  const docs = db.prepare(`
    SELECT d.id, d.doc_kind, d.amount, d.tds_base, d.party_no, d.entity_id, e.name AS entity_name, e.pan_no
    FROM reia_sap_documents d LEFT JOIN entities e ON e.id = d.entity_id
    WHERE d.side = 'VENDOR' AND d.doc_kind = 'BILL' AND d.fiscal_year = ? AND d.status IN ('POSTED','UNKNOWN')
  `).all(year);
  const openings = db.prepare('SELECT party_key, purchases, remarks, updated_by, updated_at FROM reia_sap_tds_opening WHERE fiscal_year = ?').all(year);
  const sellers = new Map();
  const seller = (key) => {
    if (!sellers.has(key)) sellers.set(key, { party_key: key, names: new Set(), vendor_nos: new Set(), rows: [], opening: 0, opening_remarks: null });
    return sellers.get(key);
  };
  for (const d of docs) {
    const s = seller(partyKey(d.entity_id, d.party_no));
    if (d.entity_name) s.names.add(d.entity_name);
    s.vendor_nos.add(d.party_no);
    s.rows.push(d);
  }
  for (const o of openings) Object.assign(seller(o.party_key), { opening: money(o.purchases), opening_remarks: o.remarks, opening_by: o.updated_by, opening_at: o.updated_at });
  const out = [...sellers.values()].map((s) => {
    const { purchases, based } = yearFigures(s.rows, s.opening, limit);
    return {
      party_key: s.party_key, pan: s.party_key.startsWith('PAN:') ? s.party_key.slice(4) : null,
      name: [...s.names].join(' / ') || null, vendor_nos: [...s.vendor_nos],
      opening: s.opening, opening_remarks: s.opening_remarks, purchases, taxed_base: based,
      above_limit: paise(purchases) > paise(limit), documents: s.rows.length,
    };
  }).sort((a, b) => b.purchases - a.purchases);
  return { fiscal_year: year, limit, sellers: out };
}

/** A checker sets a seller's purchases booked in SAP outside the portal this FY. */
export function setTdsOpening({ party_key: key, fiscal_year: fy, purchases, remarks } = {}, user) {
  const k = String(key || '').trim().toUpperCase();
  if (!/^(PAN:[A-Z]{5}[0-9]{4}[A-Z]|VENDOR:\d{1,10})$/.test(k)) throw bad('Seller is PAN:<PAN> or VENDOR:<SAP vendor no.>');
  const year = String(fy || '').trim();
  if (!/^\d{4}$/.test(year)) throw bad('Fiscal year is four digits, e.g. 2026');
  const typed = String(purchases ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(typed)) throw bad('Purchases are rupees: 0 or more, at most two decimals');
  db.prepare(`
    INSERT INTO reia_sap_tds_opening (party_key, fiscal_year, purchases, remarks, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT (party_key, fiscal_year) DO UPDATE SET purchases = excluded.purchases, remarks = excluded.remarks,
      updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).run(k, year, money(typed), remarks ? String(remarks).slice(0, 300) : null, user?.name || null);
  return tds194qYear(year);
}

// ── TDS SAP deducted ──────────────────────────────────────────────────────
//
// A vendor's bill or debit note posted with a TDS line (SAP_BAPI_POSTING.TDS)
// leaves SAP's open item at the document less the TDS SAP worked out. SAP's
// answer names only the document, so the register cannot know the TDS: the
// row is posted with tds_status PENDING, its outstanding still the gross, and
// nothing pays or adjusts it until a checker records the TDS SAP deducted.
// Then the outstanding is the net, as SAP holds it, and the payment and its
// clearing go on that.

/** Does SAP take TDS on this row when it posts? A vendor's bill or debit note, with TDS set. */
export function takesTds(row) {
  return row.side === 'VENDOR' && ['BILL', 'DEBIT_NOTE'].includes(row.doc_kind) && Boolean(bapiPosting().tds);
}

function tdsKnown(doc) {
  if (doc.tds_status === 'PENDING') {
    throw bad(`Record the TDS SAP deducted on ${KIND_LABEL[doc.doc_kind]} ${doc.sap_doc_no} first: until then what is open on it in SAP is not known here`, 409);
  }
}

/** The TDS SAP deducted on a posted vendor bill or debit note, as FB03 shows it. */
export function recordTds(id, body, user) {
  const row = rawDoc(id);
  mustBe(row, ['POSTED'], 'given its TDS');
  if (row.side !== 'VENDOR' || !['BILL', 'DEBIT_NOTE'].includes(row.doc_kind)) throw bad(`${row.ref_no} is not a vendor bill or debit note; SAP deducts no TDS on it`);
  if (!['PENDING', 'RECORDED'].includes(row.tds_status)) throw bad(`${row.ref_no} was posted without a TDS line`, 409);
  notThePreparer(row, user, 'records');
  const typed = String(body.tds_amount ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(typed)) throw bad('TDS is the amount SAP deducted, in rupees: 0 or more, at most two decimals');
  const tds = money(typed);
  if (paise(tds) >= paise(row.amount)) throw bad(`TDS ${tds} is not less than the ${KIND_LABEL[row.doc_kind]} amount ${money(row.amount)}`);
  db.transaction(() => {
    const fresh = rawDoc(id);
    mustBe(fresh, ['POSTED'], 'given its TDS');
    notBeingReversed(fresh);
    // A correction only while nothing has used the figure yet.
    const users = liveUsers(id, null);
    if (users.length) throw bad(`${fresh.ref_no} is already used by ${users[0].ref_no}; its TDS cannot change now`, 409);
    const untouched = fresh.tds_status === 'PENDING'
      ? paise(fresh.outstanding) === paise(fresh.amount)
      : paise(fresh.outstanding) === paise(fresh.amount) - paise(fresh.tds_amount);
    if (!untouched) throw bad(`${fresh.ref_no} has been paid or adjusted; its TDS cannot change now`, 409);
    db.prepare(`
      UPDATE reia_sap_documents SET tds_status = 'RECORDED', tds_amount = ?, outstanding = ?, updated_at = datetime('now') WHERE id = ?
    `).run(tds, money(row.amount - tds), id);
  })();
  return getDocument(id);
}

/** SAP does not hold a row that got no answer: it is FAILED, and may be sent again. */
export function markNotInSap(id, user) {
  const row = rawDoc(id);
  mustBe(row, ['UNKNOWN'], 'marked not in SAP');
  notThePreparer(row, user, 'marks');
  notWhileSending(row);
  db.prepare(`
    UPDATE reia_sap_documents SET status = 'FAILED', sap_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'UNKNOWN'
  `).run(`Marked not in SAP by ${user?.name || 'the checker'}; it may be sent again`, id);
  return getDocument(id);
}

/**
 * Cancel a row SAP does not hold. A draft by its preparer or a checker; an
 * approved or failed row by a checker. A posted one is reversed in SAP. One in
 * SAP's bill table, or perhaps in it, stays until a read back finds it gone.
 */
export function cancelDocument(id, { reason } = {}, user, { isChecker }) {
  const row = rawDoc(id);
  mustBe(row, ['DRAFT', 'APPROVED', 'FAILED'], 'cancelled');
  const why = String(reason || '').trim();
  if (why.length < 5) throw bad('Give the reason for cancelling (at least 5 characters)');
  if (row.status === 'DRAFT' && !isChecker && row.created_by_id !== user?.id) throw bad('Only its preparer or a checker cancels a draft', 403);
  if (row.status !== 'DRAFT' && !isChecker) throw bad('Only a checker cancels an approved document', 403);
  assertNotInVendBill(row);
  db.prepare(`
    UPDATE reia_sap_documents SET status = 'CANCELLED', cancel_reason = ?, updated_at = datetime('now')
    WHERE id = ? AND status IN ('DRAFT','APPROVED','FAILED')
  `).run(why.slice(0, 500), id);
  return getDocument(id);
}

// ── Reversing a posted document in SAP ────────────────────────────────────
//
// SAP team, 9-Dec-2026: reason 01 and no posting date: SAP takes the
// original's, and opens a closed period itself (never reason 02). FB08
// reverses a document nothing has cleared (the wrapper uses REV_POST for the
// portal's own BKPFF documents). A clearing is reset (FBRA) and then its AB is
// reversed (FB08), so what it cleared is open again: RESET_CLEAR only resets
// (EDQ 900, 10-Dec-2026), so the wrapper's ResetClearing does both, and skips
// the reset if it was done already. The reversal's document type is SAP's own
// setting (KA for KR/KZ, AB for AB in EDQ); a bill's TDS reverses with it, and
// nothing is reversed in part.
// A bill whose TDS is already deposited is refused by SAP with its own
// standard error, shown here as SAP gave it.
//
// What each row takes, in order:
//   bill, debit note, credit note — FB08 on it
//   adjustment — FBRA + FB08 on its AB document (the bill and the note open again)
//   payment — FBRA + FB08 on its clearing, if cleared; then FB08 on the payment
// A row that a posted adjustment or payment still uses is reversed after it,
// newest first. The maker asks; a checker other than the asker approves, and
// the steps go to SAP under the checker's own SAP user ID. A step refused or
// never answered is sent again from where it stopped: the wrapper answers a
// reversal it already made with that reversal's number.

export const REV_REASON = '01';
// A reversal not yet finished: asked, with SAP, not answered, refused, or part done.
const REV_OPEN = ['REQUESTED', 'SENDING', 'UNKNOWN', 'FAILED', 'PARTIAL'];
const REV_SENDING = 'Reversing in SAP; no answer recorded yet';
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** True while a reversal call may still be running. */
function reversingNow(row) {
  if (row.rev_status !== 'SENDING' || !row.rev_sent_at) return false;
  const sent = Date.parse(`${String(row.rev_sent_at).replace(' ', 'T')}Z`);
  return Number.isFinite(sent) && Date.now() - sent < IN_FLIGHT_SECONDS * 1000;
}

/** Nothing new is posted against a row whose reversal is asked for or under way. */
function notBeingReversed(row) {
  if (row && REV_OPEN.includes(row.rev_status)) {
    throw bad(`${row.ref_no}${row.sap_doc_no ? ` (SAP doc ${row.sap_doc_no})` : ''} has a reversal ${row.rev_status === 'REQUESTED' ? 'asked for' : 'under way'}; finish or withdraw it first`, 409);
  }
}

function notTheRequester(row, user, verb) {
  if (row.rev_requested_by_id && user?.id && row.rev_requested_by_id === user.id) {
    throw bad(`You asked for ${row.ref_no}'s reversal, so someone else ${verb} it.`, 403);
  }
}

/** The SAP steps that reverse a posted row, in order. */
export function reversalSteps(row) {
  const step = (action, docNo, fy, what) => ({
    action, tcode: action === 'RESET_CLEAR' ? 'FBRA + FB08' : 'FB08', doc_no: docNo, fiscal_year: String(fy), what,
    status: 'PENDING', rev_doc_no: null, rev_fiscal_year: null, via: null, message: null,
  });
  if (row.doc_kind === 'ADJUSTMENT') return [step('RESET_CLEAR', row.sap_doc_no, row.fiscal_year, `adjustment ${row.sap_doc_no}`)];
  const steps = [];
  if (row.doc_kind === 'PAYMENT' && row.clear_status === 'CLEARED') {
    steps.push(step('RESET_CLEAR', row.clear_doc_no, row.clear_fiscal_year || row.fiscal_year, `clearing ${row.clear_doc_no}`));
  }
  steps.push(step('REVERSE', row.sap_doc_no, row.fiscal_year, `${KIND_LABEL[row.doc_kind]} ${row.sap_doc_no}`));
  return steps;
}

/** Why a posted row may not be reversed now; nothing thrown when it may. */
function reversalBlockers(row) {
  if (!row) throw bad('Document not found', 404);
  if (row.status !== 'POSTED' || !row.sap_doc_no) {
    throw bad(`${row.ref_no} is ${row.status.toLowerCase()}; only a document posted in SAP is reversed there${row.status === 'REVERSED' ? ' (it already is)' : ''}`, 409);
  }
  const users = db.prepare(`
    SELECT d.ref_no, d.doc_kind, d.status, d.sap_doc_no FROM reia_sap_documents d, json_each(COALESCE(d.source_doc_ids, '[]')) j
    WHERE d.doc_kind IN ('ADJUSTMENT','PAYMENT') AND d.status IN (${LIVE.map(() => '?').join(',')}, 'POSTED') AND j.value = ?
    ORDER BY d.created_at DESC
  `).all(...LIVE, row.id);
  if (users.length) {
    const u = users[0];
    throw bad(u.status === 'POSTED'
      ? `${cap(KIND_LABEL[u.doc_kind])} ${u.ref_no} (SAP doc ${u.sap_doc_no}) uses ${row.ref_no}: reverse it first, then this one`
      : `${cap(KIND_LABEL[u.doc_kind])} ${u.ref_no} (${u.status.toLowerCase()}) uses ${row.ref_no}: cancel it first, or let it post and reverse it`, 409);
  }
  if (row.doc_kind === 'PAYMENT' && ['SENDING', 'UNKNOWN'].includes(row.clear_status)) {
    throw bad(`Whether SAP cleared ${row.ref_no} is not known yet: send its clearing again or record the clearing doc no., then reverse it`, 409);
  }
}

/** The wrapper request for one reversal step. */
export function reversalRequest(row, step, sapUserId) {
  const username = cleanSapUserId(sapUserId);
  if (!username) throw bad('No SAP user ID to enter the reversal under');
  const base = { COMP_CODE: row.company_code, FISC_YEAR: String(step.fiscal_year), REASON: REV_REASON, USERNAME: username };
  return step.action === 'RESET_CLEAR'
    ? { ...base, CLEAR_DOC_NO: belnr(step.doc_no), MODE: 'REVERSE' }
    : { ...base, DOC_NO: belnr(step.doc_no) };
}

// What a document had open before something closed it: always all of it, less recorded TDS.
const fullOutstanding = (d) => money((paise(d.amount) - (d.tds_status === 'RECORDED' ? paise(d.tds_amount || 0) : 0)) / 100);

/** Every step done: the row is reversed, and what it closed is open again. */
function finishReversal(id, steps) {
  db.transaction(() => {
    const row = rawDoc(id);
    const last = steps[steps.length - 1];
    const reopened = [];
    const changed = db.prepare(`
      UPDATE reia_sap_documents SET status = 'REVERSED', outstanding = 0, rev_status = 'DONE', rev_steps_json = ?, rev_doc_no = ?,
             rev_fiscal_year = ?, rev_message = ?, reversed_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ? AND status = 'POSTED'
    `).run(JSON.stringify(steps), last.rev_doc_no, last.rev_fiscal_year, null, id).changes;
    if (!changed) return;
    if (['ADJUSTMENT', 'PAYMENT'].includes(row.doc_kind)) {
      for (const sid of parse(row.source_doc_ids, [])) {
        const src = rawDoc(sid);
        if (!src || src.status !== 'POSTED') continue;
        db.prepare("UPDATE reia_sap_documents SET outstanding = ?, updated_at = datetime('now') WHERE id = ?").run(fullOutstanding(src), sid);
        reopened.push(`${src.sap_doc_no} (${money(fullOutstanding(src))})`);
      }
    }
    const done = steps.map((s) => `${s.tcode} ${s.what} → ${s.rev_doc_no}`).join('; ');
    db.prepare('UPDATE reia_sap_documents SET rev_message = ? WHERE id = ?')
      .run(`Reversed in SAP: ${done}${reopened.length ? `. Open again: ${reopened.join(', ')}` : ''}`, id);
  })();
}

/** Send the steps not yet done, in order, stopping at the first SAP refuses or does not answer. */
async function runReversal(id, sender) {
  const row = rawDoc(id);
  const steps = parse(row.rev_steps_json, []);
  const save = (status, message) => db.prepare(`
    UPDATE reia_sap_documents SET rev_status = ?, rev_steps_json = ?, rev_message = ?, updated_at = datetime('now')
    WHERE id = ? AND rev_status = 'SENDING'
  `).run(status, JSON.stringify(steps), message, id);
  for (const [i, step] of steps.entries()) {
    if (step.status === 'DONE') continue;
    // Each step gets the whole in-flight window.
    db.prepare("UPDATE reia_sap_documents SET rev_sent_at = datetime('now') WHERE id = ? AND rev_status = 'SENDING'").run(id);
    const request = reversalRequest(row, step, sender.sapId);
    let answer;
    try {
      answer = step.action === 'RESET_CLEAR' ? await resetClearing(request) : await reverseDocument(request);
    } catch (err) {
      step.status = err.noAnswer ? 'UNKNOWN' : 'FAILED';
      step.message = err.noAnswer
        ? `${err.message}. SAP may have reversed it: send it again (SAP answers a reversal it already made with its number), or record the reversal doc no.`
        : err.message;
      save(step.status, `Step ${i + 1} (${step.tcode} ${step.what}): ${step.message}`);
      return getDocument(id);
    }
    if (!answer.ok) {
      step.status = 'FAILED';
      step.message = `SAP refused it: ${answer.messages || 'no message'}`;
      save('FAILED', `Step ${i + 1} (${step.tcode} ${step.what}): ${step.message}`);
      return getDocument(id);
    }
    Object.assign(step, {
      status: 'DONE', rev_doc_no: sapNo(answer.docNo), rev_fiscal_year: answer.fiscalYear || step.fiscal_year, via: 'BAPI',
      message: answer.messages || null, done_at: new Date().toISOString(),
    });
    save('SENDING', REV_SENDING);
  }
  finishReversal(id, steps);
  return getDocument(id);
}

/** The maker asks for a posted row to be reversed in SAP. */
export function requestReversal(id, { reason } = {}, user) {
  const row = rawDoc(id);
  if (!row) throw bad('Document not found', 404);
  if (user?.role === 'FINANCE_USER' && row.doc_kind !== 'PAYMENT') {
    throw bad('Finance asks for a payment\'s reversal; bills, notes and adjustments are the REIA maker\'s', 403);
  }
  const why = String(reason || '').trim();
  if (why.length < 5) throw bad('Give the reason for reversing (at least 5 characters)');
  notBeingReversed(row);
  reversalBlockers(row);
  const changed = db.prepare(`
    UPDATE reia_sap_documents SET rev_status = 'REQUESTED', rev_reason = ?, rev_requested_by = ?, rev_requested_by_id = ?,
           rev_requested_at = datetime('now'), rev_approved_by = NULL, rev_approved_by_id = NULL, rev_approved_at = NULL,
           rev_by = NULL, rev_by_id = NULL, rev_sap_username = NULL, rev_steps_json = ?, rev_doc_no = NULL, rev_fiscal_year = NULL,
           rev_message = NULL, rev_sent_at = NULL, updated_at = datetime('now')
    WHERE id = ? AND status = 'POSTED' AND (rev_status IS NULL OR rev_status NOT IN (${REV_OPEN.map(() => '?').join(',')}))
  `).run(why.slice(0, 500), user?.name || null, user?.id || null, JSON.stringify(reversalSteps(row)), id, ...REV_OPEN).changes;
  if (!changed) throw bad(`${row.ref_no}'s reversal was asked for by someone else just now`, 409);
  return getDocument(id);
}

/** A reversal request is withdrawn by who asked, or turned down by a checker. */
export function dropReversal(id, { reason } = {}, user, { isChecker }) {
  const row = rawDoc(id);
  if (!row) throw bad('Document not found', 404);
  if (row.rev_status !== 'REQUESTED') {
    throw bad(`${row.ref_no} has no reversal request waiting${row.rev_status ? ` (its reversal is ${row.rev_status.toLowerCase()})` : ''}`, 409);
  }
  const mine = Boolean(row.rev_requested_by_id && row.rev_requested_by_id === user?.id);
  if (!mine && !isChecker) throw bad('Only who asked for it, or a checker, withdraws a reversal request', 403);
  const why = String(reason || '').trim();
  if (!mine && why.length < 5) throw bad('Give the reason for turning the reversal down (at least 5 characters)');
  const message = mine
    ? `Reversal request withdrawn by ${user?.name || 'its maker'}`
    : `Reversal request turned down by ${user?.name || 'the checker'}: ${why.slice(0, 300)}`;
  db.prepare(`
    UPDATE reia_sap_documents SET rev_status = NULL, rev_steps_json = NULL, rev_message = ?, updated_at = datetime('now')
    WHERE id = ? AND rev_status = 'REQUESTED'
  `).run(message, id);
  return getDocument(id);
}

function mustSendReversal(row, user) {
  const cfg = bapiFor(row);
  if (!cfg.ready) {
    const tcodes = [...new Set(parse(row.rev_steps_json, reversalSteps(row)).map((s) => s.tcode))].join(' / ');
    throw bad(`${cfg.message}: reverse it in SAP by hand (${tcodes}, reason 01) and record each reversal doc no.`, 400);
  }
  return mustSend(user);
}

/** A checker other than the asker approves the reversal, and it goes to SAP at once. */
export async function approveReversal(id, user) {
  const row = rawDoc(id);
  if (!row) throw bad('Document not found', 404);
  if (row.rev_status !== 'REQUESTED') throw bad(`${row.ref_no} has no reversal request waiting`, 409);
  notTheRequester(row, user, 'approves');
  const sender = mustSendReversal(row, user);
  db.transaction(() => {
    const fresh = rawDoc(id);
    if (fresh.rev_status !== 'REQUESTED') throw bad(`${row.ref_no}'s reversal was approved by someone else just now`, 409);
    reversalBlockers(fresh);
    db.prepare(`
      UPDATE reia_sap_documents SET rev_status = 'SENDING', rev_sent_at = datetime('now'), rev_message = ?, rev_steps_json = ?,
             rev_approved_by = ?, rev_approved_by_id = ?, rev_approved_at = datetime('now'),
             rev_by = ?, rev_by_id = ?, rev_sap_username = ?, updated_at = datetime('now')
      WHERE id = ? AND rev_status = 'REQUESTED'
    `).run(REV_SENDING, JSON.stringify(reversalSteps(fresh)), user?.name || null, user?.id || null, sender.name, sender.id, sender.sapId, id);
  })();
  return runReversal(id, sender);
}

/** A checker sends the rest of a reversal again: from the step SAP refused or did not answer. */
export async function retryReversal(id, user) {
  const row = rawDoc(id);
  if (!row) throw bad('Document not found', 404);
  if (row.rev_status === 'SENDING' && reversingNow(row)) {
    throw bad(`${row.ref_no}'s reversal is with SAP now and has not been answered yet; wait for SAP's answer (at most ${IN_FLIGHT_SECONDS} seconds), then try again`, 409);
  }
  if (!['FAILED', 'UNKNOWN', 'PARTIAL', 'SENDING'].includes(row.rev_status)) {
    throw bad(`${row.ref_no} has no reversal to send again${row.rev_status === 'REQUESTED' ? '; approve it first' : ''}`, 409);
  }
  notTheRequester(row, user, 'sends');
  const sender = mustSendReversal(row, user);
  const taken = db.prepare(`
    UPDATE reia_sap_documents SET rev_status = 'SENDING', rev_sent_at = datetime('now'), rev_message = ?,
           rev_by = ?, rev_by_id = ?, rev_sap_username = ?, updated_at = datetime('now')
    WHERE id = ? AND status = 'POSTED'
      AND (rev_status IN ('FAILED','UNKNOWN','PARTIAL') OR (rev_status = 'SENDING' AND rev_sent_at <= datetime('now', ?)))
  `).run(REV_SENDING, sender.name, sender.id, sender.sapId, id, `-${IN_FLIGHT_SECONDS} seconds`).changes;
  if (!taken) throw bad(`${row.ref_no}'s reversal is being sent by someone else just now`, 409);
  return runReversal(id, sender);
}

/**
 * A checker records the reversal SAP holds for the next step (made in SAP by
 * hand, or sent with no answer). On a request not yet approved, recording is
 * the approval. The last step recorded finishes the reversal.
 */
export function recordReversal(id, body, user) {
  const row = rawDoc(id);
  if (!row) throw bad('Document not found', 404);
  if (!['REQUESTED', 'FAILED', 'UNKNOWN', 'PARTIAL', 'SENDING'].includes(row.rev_status)) throw bad(`${row.ref_no} has no reversal to record`, 409);
  if (row.rev_status === 'SENDING' && reversingNow(row)) {
    throw bad(`${row.ref_no}'s reversal is with SAP now and has not been answered yet; wait for SAP's answer (at most ${IN_FLIGHT_SECONDS} seconds), then try again`, 409);
  }
  notTheRequester(row, user, 'records');
  const typedNo = String(body.rev_doc_no || '').trim();
  if (!/^[A-Za-z0-9]{1,10}$/.test(typedNo)) throw bad('Reversal doc no. is SAP\'s document number: letters and digits, at most 10');
  db.transaction(() => {
    const fresh = rawDoc(id);
    if (fresh.status !== 'POSTED' || fresh.rev_status !== row.rev_status) throw bad(`${row.ref_no}'s reversal moved on just now; open it again`, 409);
    if (fresh.rev_status === 'REQUESTED') reversalBlockers(fresh);
    const steps = fresh.rev_status === 'REQUESTED' ? reversalSteps(fresh) : parse(fresh.rev_steps_json, []);
    const step = steps.find((s) => s.status !== 'DONE');
    if (!step) throw bad(`${row.ref_no}'s reversal has no step left to record`, 409);
    const no = sapNo(typedNo);
    if (no === sapNo(step.doc_no)) throw bad(`${typedNo} is the document being reversed; give the reversal's own number`);
    const fy = body.rev_fiscal_year === undefined || body.rev_fiscal_year === '' || body.rev_fiscal_year === null
      ? String(step.fiscal_year) : String(body.rev_fiscal_year).trim();
    if (!/^\d{4}$/.test(fy)) throw bad('Fiscal year is four digits, e.g. 2026');
    Object.assign(step, {
      status: 'DONE', rev_doc_no: no, rev_fiscal_year: fy, via: 'MANUAL',
      message: `Recorded by ${user?.name || 'the checker'}`, done_at: new Date().toISOString(),
    });
    const next = steps.find((s) => s.status !== 'DONE');
    db.prepare(`
      UPDATE reia_sap_documents SET rev_status = ?, rev_steps_json = ?, rev_message = ?,
             rev_approved_by = COALESCE(rev_approved_by, ?), rev_approved_by_id = COALESCE(rev_approved_by_id, ?),
             rev_approved_at = COALESCE(rev_approved_at, datetime('now')), updated_at = datetime('now')
      WHERE id = ?
    `).run(next ? 'PARTIAL' : 'SENDING', JSON.stringify(steps),
      next ? `${step.tcode} ${step.what} recorded as ${no}; next: ${next.tcode} ${next.what}` : REV_SENDING,
      user?.name || null, user?.id || null, id);
    if (!next) finishReversal(id, steps);
  })();
  return getDocument(id);
}
