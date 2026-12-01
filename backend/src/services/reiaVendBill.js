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
 * goes first. PortalRef, SAP's key, is the register's ref_no: SAP refuses the
 * same one twice. A row is marked UNKNOWN before the call; a call with no
 * answer leaves it so until a read back finds it in SAP or not.
 *
 * SEEN LIVE (EDS client 300, 30-Nov-2026): a KR of 40 lakh then 15 lakh for
 * one vendor answered TDS 0 then TdsBase 500000, TdsAmount 500.00 (0.1%), and
 * Status T (worked out only; SAP posts nothing until its BAPI mode is on).
 */
import db from '../db/index.js';
import { newId } from '../util.js';
import { sapConfig, openSession, createEntity, readEntity } from './sapOdata.js';

const ENTITY_SET = 'VendBillSet';
const TYPE = { BILL: 'KR', DEBIT_NOTE: 'KG', CREDIT_NOTE: 'KG', PAYMENT: 'KZ' };
// Register rows the checker has passed; a draft is not the portal's word yet.
const SENDABLE = ['APPROVED', 'UNKNOWN', 'POSTED'];

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export function vendBillConfig() {
  const { ready, missing, client } = sapConfig('VEND_BILL');
  return { ready, missing, client: client || null };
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
export function vendBillEntity(doc) {
  const type = TYPE[doc.doc_kind];
  if (doc.side !== 'VENDOR') throw bad(`${doc.ref_no} is on the customer side; SAP's bill table holds vendor bills`);
  if (!type) throw bad(`${doc.ref_no} is an adjustment; SAP's bill table takes bills, notes and payments`);
  const e = {
    PortalRef: doc.ref_no,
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
    e.BillNo = sapBillNo(doc.ref_no);
    e.ClrAmount = dec(doc.amount);
    e.Rebate = dec(doc.rebate);
    e.Lps = dec(doc.lps);
  } else {
    refInvoice = doc.invoice_id;
    const note = doc.note_id ? db.prepare('SELECT note_no FROM debit_credit_notes WHERE id = ?').get(doc.note_id)?.note_no : null;
    e.BillNo = sapBillNo(note || doc.ref_no);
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
    SET status = 'SENT', response_json = ?, tds_base = ?, tds_amount = ?, wt_code = ?, total_1 = ?, total_2 = ?,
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
  const { entity, refInvoiceId } = vendBillEntity(doc);
  const cfg = vendBillConfig();
  if (!cfg.ready) throw bad(`SAP's bill table is not connected: set ${cfg.missing.join(', ')} in backend/.env`);

  const earlier = getPush(documentId);
  if (earlier?.status === 'SENT') throw bad(`${doc.ref_no} is already in SAP's bill table`, 409);
  if (earlier?.status === 'UNKNOWN') {
    throw bad(`${doc.ref_no} went to SAP's bill table without an answer; read it back from SAP before sending again`, 409);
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
          UPDATE reia_vend_bill_pushes SET status = 'UNKNOWN', bill_type = ?, request_json = ?, message = 'Sending; no answer from SAP yet',
                 pushed_by = ?, updated_at = datetime('now')
          WHERE id = ? AND status = 'FAILED'
        `).run(entity.BillType, JSON.stringify(entity), user?.name || null, id).changes
      : db.prepare(`
          INSERT INTO reia_vend_bill_pushes (id, document_id, portal_ref, bill_type, status, request_json, message, pushed_by)
          VALUES (?, ?, ?, ?, 'UNKNOWN', ?, 'Sending; no answer from SAP yet', ?)
        `).run(id, documentId, doc.ref_no, entity.BillType, JSON.stringify(entity), user?.name || null).changes;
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
    else settle('FAILED', `SAP refused it: ${r.error}`);
  } catch (err) {
    if (err.noAnswer) settle('UNKNOWN', `${err.message}. SAP may hold it; read it back before sending again.`);
    // Refused before anything was stored: token fetch, login, authorisation.
    else settle('FAILED', err.message);
  }
  return getPush(documentId);
}

/** Ask SAP whether its bill table holds a row, and take its figures if so. */
export async function readBackVendBill(documentId) {
  const push = getPush(documentId);
  if (!push) throw bad('Nothing of this document has gone to SAP\'s bill table', 404);
  const e = await readEntity('VEND_BILL', ENTITY_SET, push.portal_ref);
  if (e) {
    settleFromSap(push.id, e);
  } else if (push.status !== 'FAILED') {
    db.prepare(`
      UPDATE reia_vend_bill_pushes SET status = 'FAILED', message = ?, updated_at = datetime('now') WHERE id = ?
    `).run(push.status === 'SENT' ? 'SAP no longer holds this row in its bill table' : 'SAP does not hold it; send it again', push.id);
  }
  return getPush(documentId);
}
