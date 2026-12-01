/**
 * A vendor bill, debit or credit note, or payment sent to SAP's bill table
 * ZREIA_VEND_BILL through ZCB_VEND_BILL_SRV, one register row of
 * services/reiaSapDocuments.js at a time.
 *
 * What SJVN's SAP team asked for (30-Nov-2026): each bill in one table row
 * with Vendor No, Bill No, Bill Type, Bill Date, Amount, TDS, Total Amount I,
 * and for a payment the amount cleared, rebate, LPS and Total Amount II. SAP
 * works out the TDS, not the portal: section 194Q, code Q4, from the bill on
 * which the vendor's bills of the year pass 50 lakh, and on every bill after
 * it. Posting date and SAP document number come once SAP's BAPI posts it.
 *
 *   BILL         KR  BillNo = the portal bill
 *   DEBIT_NOTE   KG  NoteKind D, RefBillNo = the bill it is on
 *   CREDIT_NOTE  KG  NoteKind C, RefBillNo = the bill it is on
 *   PAYMENT      KZ  RefBillNo = the bill paid; ClrAmount, Rebate, Lps
 *
 * SAP refuses a note or payment whose bill is not in its table, so the bill
 * goes first. A row is marked UNKNOWN before the call; a call with no answer
 * leaves it so until a read back finds it in SAP or not.
 *
 * PortalRef, SAP's key, is the register's ref_no with SDOC replaced by this
 * database's SAP_PORTAL_REF_CODE. Each database numbers its own register from
 * 000001 while SAP's table is one, so every database that sends needs a code
 * of its own. A row found in SAP is taken as ours only if its vendor, type,
 * bill number and amount are the ones sent (compareRow).
 *
 * SEEN LIVE (EDS client 300, 30-Nov-2026): a KR of 40 lakh then 15 lakh for
 * one vendor answered TDS 0 then TdsBase 500000, TdsAmount 500.00 (0.1%), and
 * Status T (worked out only; SAP posts nothing until its BAPI mode is on).
 */
import db from '../db/index.js';
import { newId } from '../util.js';
import { sapConfig, openSession, createEntity, readEntity, TIMEOUT_MS } from './sapOdata.js';

const ENTITY_SET = 'VendBillSet';
const TYPE = { BILL: 'KR', DEBIT_NOTE: 'KG', CREDIT_NOTE: 'KG', PAYMENT: 'KZ' };
// Register rows the checker has passed; a draft is not the portal's word yet.
const SENDABLE = ['APPROVED', 'UNKNOWN', 'POSTED'];

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/** This database's mark in SAP's key. Four characters, as SDOC is, so the key stays as long as it was. */
function refCode() {
  const c = String(process.env.SAP_PORTAL_REF_CODE || '').trim().toUpperCase();
  return /^[A-Z0-9]{4}$/.test(c) ? c : null;
}

export const portalRefFor = (refNo) => String(refNo).replace(/^SDOC(?=\/)/, refCode() || 'SDOC');

export function vendBillConfig() {
  const { missing, client } = sapConfig('VEND_BILL');
  const all = refCode() ? missing : [...missing, 'SAP_PORTAL_REF_CODE (four letters or digits, this database\'s own)'];
  return { ready: all.length === 0, missing: all, client: client || null };
}

/**
 * A portal number as SAP's BILL_NO takes it (XBLNR, 16 characters). One that
 * fits goes as it is; a longer one loses its separators, then its front, so
 * the serial at its end stays: SJVN/BOS/2026-27/0001 → JVNBOS2026270001.
 */
export function sapBillNo(no) {
  const s = String(no || '').trim().toUpperCase();
  if (s.length <= 16) return s;
  return s.replace(/[^A-Z0-9]/g, '').slice(-16);
}

const dec = (v) => (Math.round(Number(v || 0) * 100) / 100).toFixed(2);
// Edm.DateTime as Gateway reads it: midnight UTC of the day.
const odataDate = (ymd) => `/Date(${Date.parse(`${String(ymd).slice(0, 10)}T00:00:00Z`)})/`;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

const invoiceNo = (invoiceId) => (invoiceId
  ? db.prepare('SELECT invoice_no FROM invoices WHERE id = ?').get(invoiceId)?.invoice_no || null
  : null);

export function getPush(documentId) {
  return db.prepare('SELECT * FROM reia_vend_bill_pushes WHERE document_id = ?').get(documentId) || null;
}

/** The VendBill entity for a register row, and what it needs first. */
export function vendBillEntity(doc, portalRef = portalRefFor(doc.ref_no)) {
  const type = TYPE[doc.doc_kind];
  if (doc.side !== 'VENDOR') throw bad(`${doc.ref_no} is on the customer side; SAP's bill table holds vendor bills`);
  if (!type) throw bad(`${doc.ref_no} is an adjustment; SAP's bill table takes bills, notes and payments`);
  const e = {
    PortalRef: portalRef,
    Lifnr: String(doc.party_no),
    BillType: type,
    Bldat: odataDate(doc.document_date),
  };
  let refInvoice = null;
  if (doc.doc_kind === 'BILL') {
    const no = invoiceNo(doc.invoice_id);
    if (!no) throw bad(`${doc.ref_no} has no portal bill behind it`);
    e.BillNo = sapBillNo(no);
    e.Amount = dec(doc.amount);
  } else if (doc.doc_kind === 'PAYMENT') {
    refInvoice = doc.invoice_id;
    e.BillNo = sapBillNo(portalRef);
    e.ClrAmount = dec(doc.amount);
    e.Rebate = dec(doc.rebate);
    e.Lps = dec(doc.lps);
  } else {
    refInvoice = doc.invoice_id;
    const note = doc.note_id ? db.prepare('SELECT note_no FROM debit_credit_notes WHERE id = ?').get(doc.note_id)?.note_no : null;
    e.BillNo = sapBillNo(note || portalRef);
    e.NoteKind = doc.doc_kind === 'DEBIT_NOTE' ? 'D' : 'C';
    e.Amount = dec(doc.amount);
  }
  if (doc.doc_kind !== 'BILL') {
    const no = invoiceNo(refInvoice);
    if (!no) throw bad(`${doc.ref_no} is not tied to a portal bill, so SAP cannot be told which bill it is against`);
    e.RefBillNo = sapBillNo(no);
  }
  return { entity: e, refInvoiceId: refInvoice };
}

// Long enough for the token, the bill and the read after it to have timed out.
const IN_FLIGHT_SECONDS = Math.ceil((3 * TIMEOUT_MS) / 1000) + 10;
const SENDING = 'Sending; no answer from SAP yet';

const bare = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const unpadded = (v) => bare(v).replace(/^0+/, '');
const money = (v) => Math.round(Number(v) * 100);
const dayOf = (v) => {
  const ms = /^\/Date\((-?\d+)/.exec(String(v));
  return ms ? new Date(Number(ms[1])).toISOString().slice(0, 10) : String(v).slice(0, 10);
};
const MUST_MATCH = { Lifnr: unpadded, BillType: bare, BillNo: bare, Amount: money, ClrAmount: money };
const SHOULD_MATCH = { NoteKind: bare, RefBillNo: bare, Bldat: dayOf, Rebate: money, Lps: money };

/**
 * Is the row SAP holds under our key the one we sent? 'SAME'; 'OTHER' when
 * the vendor, type, bill number or amount is another bill's; 'UNCLEAR' when
 * SAP left one of those out, or only a lesser field differs: a person looks.
 */
export function compareRow(sent, held) {
  const fields = (rules) => Object.keys(rules).filter((f) => sent[f] !== undefined);
  const absent = (f) => held[f] === undefined || held[f] === null || held[f] === '';
  const differs = (rules) => fields(rules).filter((f) => !absent(f) && rules[f](sent[f]) !== rules[f](held[f]));
  const other = differs(MUST_MATCH);
  if (other.length) return { verdict: 'OTHER', fields: other };
  const unclear = [...fields(MUST_MATCH).filter(absent), ...differs(SHOULD_MATCH)];
  return { verdict: unclear.length ? 'UNCLEAR' : 'SAME', fields: unclear };
}

/** A row in SAP's bill table, or perhaps in it, is not cancelled: rebooked, it would go twice. */
export function assertNotInVendBill(doc) {
  const push = getPush(doc.id);
  if (push?.status === 'SENT') {
    throw bad(`${doc.ref_no} is in SAP's bill table, so it is not cancelled here. Have SAP remove it, read it back, then cancel`, 409);
  }
  if (push?.status === 'UNKNOWN') throw bad(`${doc.ref_no} may be in SAP's bill table; read it back from SAP before cancelling`, 409);
}

/** Another register row of the same bill, note or payment that SAP holds or may hold. */
function twinInSap(doc) {
  const same = {
    BILL: ['d.invoice_id = ?', [doc.invoice_id]],
    PAYMENT: ['d.against_doc_no = ? AND d.company_code = ? AND d.invoice_id = ?', [doc.against_doc_no, doc.company_code, doc.invoice_id]],
  }[doc.doc_kind] || (doc.note_id ? ['d.note_id = ?', [doc.note_id]] : null);
  if (!same) return null;
  return db.prepare(`
    SELECT d.ref_no, p.status FROM reia_sap_documents d
    JOIN reia_vend_bill_pushes p ON p.document_id = d.id
    WHERE d.id <> ? AND d.side = 'VENDOR' AND d.doc_kind = ? AND p.status IN ('SENT','UNKNOWN') AND ${same[0]}
  `).get(doc.id, doc.doc_kind, ...same[1]);
}

/** The bill a note or payment is against must be in SAP's table already. */
function billInSap(invoiceId) {
  return db.prepare(`
    SELECT p.status, d.ref_no FROM reia_sap_documents d
    JOIN reia_vend_bill_pushes p ON p.document_id = d.id
    WHERE d.invoice_id = ? AND d.doc_kind = 'BILL' AND d.side = 'VENDOR' AND p.status = 'SENT'
  `).get(invoiceId);
}

function settleFromSap(id, e, extra = {}) {
  db.prepare(`
    UPDATE reia_vend_bill_pushes
    SET status = 'SENT', ref_taken = 0, response_json = ?, tds_base = ?, tds_amount = ?, wt_code = ?, total_1 = ?, total_2 = ?,
        sap_status = ?, sap_doc_no = ?, gjahr = ?, message = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    JSON.stringify(e), num(e.TdsBase), num(e.TdsAmount), e.WtCode || null, num(e.Total1), num(e.Total2),
    e.Status || null, e.SapDocNo || null, e.Gjahr || null, extra.message ?? (e.Message || null), id,
  );
}

/** Send one register row to SAP's bill table. */
export async function pushVendBill(documentId, user) {
  const doc = db.prepare('SELECT * FROM reia_sap_documents WHERE id = ?').get(documentId);
  if (!doc) throw bad('Document not found', 404);
  if (!SENDABLE.includes(doc.status)) {
    throw bad(`${doc.ref_no} is ${doc.status.toLowerCase()}; it goes to SAP's bill table once the checker has approved it`, 409);
  }
  const cfg = vendBillConfig();
  if (!cfg.ready) throw bad(`SAP's bill table is not connected: set ${cfg.missing.join(', ')} in backend/.env`);

  const earlier = getPush(documentId);
  // A row sent before keeps its key, so SAP itself refuses a second copy of
  // it; only a key SAP holds for another bill is given up for a new one.
  const portalRef = earlier && !earlier.ref_taken ? earlier.portal_ref : portalRefFor(doc.ref_no);
  const { entity, refInvoiceId } = vendBillEntity(doc, portalRef);
  if (earlier?.status === 'SENT') throw bad(`${doc.ref_no} is already in SAP's bill table`, 409);
  if (earlier?.status === 'UNKNOWN') {
    throw bad(`${doc.ref_no} went to SAP's bill table without an answer; read it back from SAP before sending again`, 409);
  }
  if (earlier?.ref_taken && portalRef === earlier.portal_ref) {
    throw bad(`SAP holds another bill under ${portalRef}: give this database its own SAP_PORTAL_REF_CODE in backend/.env, then send again`, 409);
  }
  if (earlier?.sap_client && earlier.sap_client !== cfg.client) {
    throw bad(`${doc.ref_no} was first sent to SAP client ${earlier.sap_client}; this server is set to client ${cfg.client || '(none)'}`, 409);
  }
  const twin = twinInSap(doc);
  if (twin) {
    throw bad(`${twin.ref_no} is the same ${doc.doc_kind.toLowerCase().replace('_', ' ')} and ${twin.status === 'SENT' ? 'is' : 'may be'} in SAP's bill table; it would be there twice`, 409);
  }
  if (refInvoiceId && !billInSap(refInvoiceId)) {
    throw bad(`Send bill ${invoiceNo(refInvoiceId)} to SAP's bill table first: SAP takes a note or payment only against a bill it holds`, 409);
  }

  const id = earlier?.id || newId('RVB');
  // Two checkers at once: only one claims the row, the other is told so.
  let claimed;
  try {
    claimed = earlier
      ? db.prepare(`
          UPDATE reia_vend_bill_pushes SET status = 'UNKNOWN', bill_type = ?, request_json = ?, message = ?,
                 portal_ref = ?, sap_client = ?, ref_taken = 0, pushed_by = ?, updated_at = datetime('now')
          WHERE id = ? AND status = 'FAILED'
        `).run(entity.BillType, JSON.stringify(entity), SENDING, portalRef, cfg.client, user?.name || null, id).changes
      : db.prepare(`
          INSERT INTO reia_vend_bill_pushes (id, document_id, portal_ref, bill_type, status, request_json, message, sap_client, pushed_by)
          VALUES (?, ?, ?, ?, 'UNKNOWN', ?, ?, ?, ?)
        `).run(id, documentId, portalRef, entity.BillType, JSON.stringify(entity), SENDING, cfg.client, user?.name || null).changes;
  } catch (err) {
    if (!/UNIQUE/.test(err.message)) throw err;
    claimed = 0;
  }
  if (!claimed) throw bad(`${doc.ref_no} is being sent to SAP's bill table by someone else just now`, 409);

  const settle = (status, message) => db.prepare(`
    UPDATE reia_vend_bill_pushes SET status = ?, message = ?, updated_at = datetime('now') WHERE id = ?
  `).run(status, message, id);
  let session;
  try {
    session = await openSession('VEND_BILL');
  } catch (err) {
    // Nothing was sent: the token fetch comes before the bill.
    settle('FAILED', err.message);
    return getPush(documentId);
  }
  try {
    const r = await createEntity(session, ENTITY_SET, entity);
    if (r.ok) settleFromSap(id, r.entity || {});
    // A 5xx may come after SAP stored the row; only a read back can say.
    else if (r.status >= 500) settle('UNKNOWN', `SAP answered HTTP ${r.status}: ${r.error}. Read it back before sending again.`);
    else await settleRefused(id, entity, r.error);
  } catch (err) {
    if (err.noAnswer) settle('UNKNOWN', `${err.message}. SAP may hold it; read it back before sending again.`);
    // Refused before anything was stored: token fetch, login, authorisation.
    else settle('FAILED', err.message);
  }
  return getPush(documentId);
}

/**
 * SAP refused a row. It also refuses a key it already holds, so before the
 * row is called FAILED and may go again, SAP is asked what is under the key.
 */
async function settleRefused(id, entity, error) {
  let held;
  try {
    held = await readEntity('VEND_BILL', ENTITY_SET, entity.PortalRef);
  } catch (err) {
    setStatus(id, 'UNKNOWN', `SAP refused it: ${error}. Whether SAP already held it could not be read (${err.message}); read it back.`);
    return;
  }
  if (held) settleHeld(id, entity, held);
  else setStatus(id, 'FAILED', `SAP refused it: ${error}`);
}

function setStatus(id, status, message, taken = 0) {
  db.prepare(`
    UPDATE reia_vend_bill_pushes SET status = ?, message = ?, ref_taken = ?, updated_at = datetime('now') WHERE id = ?
  `).run(status, message, taken, id);
}

/** Settle a row on what SAP holds under its key: only its own bill's figures are taken. */
function settleHeld(id, sent, held) {
  const { verdict, fields } = compareRow(sent, held);
  if (verdict === 'SAME') settleFromSap(id, held);
  else if (verdict === 'OTHER') {
    setStatus(id, 'FAILED', `SAP holds another bill under ${sent.PortalRef} (${fields.join(', ')} differ); this one is not in SAP`, 1);
  } else {
    setStatus(id, 'UNKNOWN', `SAP holds ${sent.PortalRef}, but ${fields.join(', ')} could not be matched with what was sent; check it in SAP`);
  }
}

/** Ask SAP whether its bill table holds a row, and take its figures if it is this row. */
export async function readBackVendBill(documentId) {
  const push = getPush(documentId);
  if (!push) throw bad('Nothing of this document has gone to SAP\'s bill table', 404);
  const cfg = vendBillConfig();
  if (push.sap_client && cfg.client !== push.sap_client) {
    throw bad(`This row was sent to SAP client ${push.sap_client}; this server reads client ${cfg.client || '(none)'}. Set SAP_VEND_BILL_CLIENT=${push.sap_client}`, 409);
  }
  const inFlight = db.prepare(`
    SELECT 1 FROM reia_vend_bill_pushes WHERE id = ? AND status = 'UNKNOWN' AND message = ? AND updated_at > datetime('now', ?)
  `).get(push.id, SENDING, `-${IN_FLIGHT_SECONDS} seconds`);
  if (inFlight) throw bad(`It is with SAP now; wait for SAP's answer (at most ${IN_FLIGHT_SECONDS} seconds), then read it back`, 409);

  const held = await readEntity('VEND_BILL', ENTITY_SET, push.portal_ref);
  // Sent again or settled by someone else while SAP was being read: leave that be.
  const now = getPush(documentId);
  if (now.status !== push.status || now.message !== push.message || now.portal_ref !== push.portal_ref) return now;

  const sent = JSON.parse(push.request_json);
  if (held && push.status === 'SENT') {
    // Already SAP's word for this row. A difference now is a change made in
    // SAP, and freeing the row for a second send on it would book it twice.
    const { verdict, fields } = compareRow(sent, held);
    if (verdict !== 'SAME') {
      throw bad(`SAP's row ${push.portal_ref} no longer agrees with what was sent (${fields.join(', ')}); check it in SAP`, 409);
    }
    settleFromSap(push.id, held);
  } else if (held) {
    settleHeld(push.id, sent, held);
  } else if (push.status === 'SENT') {
    setStatus(push.id, 'FAILED', 'SAP no longer holds this row in its bill table');
  } else if (push.status === 'UNKNOWN') {
    setStatus(push.id, 'FAILED', 'SAP does not hold it; send it again');
  }
  return getPush(documentId);
}
