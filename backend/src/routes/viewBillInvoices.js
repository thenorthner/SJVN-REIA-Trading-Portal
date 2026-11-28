import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, isCalendarDate, pushNotification } from '../util.js';
import { secureLogAudit } from '../auditEngine.js';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { generateTradingViewBillPdf } from '../scripts/tradingViewBillPdf.js';
import { LPS_BILL_TYPE, lpsPosition, tradingLpsPreview, raiseTradingLpsBills } from '../services/tradingLps.js';
import { syncRebateNote, rebateStatus } from '../services/tradingRebate.js';

// The sample invoices were transcribed from the live ISET ledger — real client
// names, invoice numbers and amounts — and this repo has a remote, so they live
// in the ignored src/data/live/ rather than inline here. A clone without them
// simply starts with an empty register.
const SEED_PATH = join(dirname(fileURLToPath(import.meta.url)), '../data/live/viewBillSeeds.json');
function liveSeeds() {
  try {
    const rows = JSON.parse(readFileSync(SEED_PATH, 'utf8'));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

const router = Router();
router.use(requireAuth);

const BILL_TYPES = [
  'TRADING_MARGIN', 'EXCHANGE_OA', 'EXCHANGE_ENERGY',
  'BILATERAL_ENERGY', 'BILATERAL_OA', 'BILATERAL_SLDC',
  // Late payment surcharge, a bill of its own on an overdue bill (services/tradingLps.js).
  LPS_BILL_TYPE,
];

const CONTRACT_PRODUCTS = ['DAM', 'HPDAM', 'TAM', 'GDAM', 'RTM', 'GTAM', 'REC', 'ESCERT', 'RPO'];

function parseProducts(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function parseAmt(s) {
  if (s == null || s === '') return null;
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Seed ISET View Bills samples once per bill_type group. */
export function seedViewBillInvoices() {
  const insert = db.prepare(`
    INSERT INTO view_bill_invoices (
      id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, invoice_due_date,
      supply_from_date, supply_to_date, invoice_generated_on,
      received_amount, payment_date, tds_rate, tds_deducted, bank_name, remarks, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
  `);
  const existsNo = db.prepare('SELECT 1 FROM view_bill_invoices WHERE invoice_no = ?');
  const countAll = db.prepare('SELECT COUNT(*) AS n FROM view_bill_invoices').get().n;

  const rows = liveSeeds();
  if (!rows.length) return;

  const tx = db.transaction(() => {
    for (const r of rows) {
      if (existsNo.get(r.invoice_no)) continue;
      // First boot: seed everything. Later boots: only add missing OA/SLDC samples.
      if (countAll > 0 && !['BILATERAL_OA', 'BILATERAL_SLDC'].includes(r.bill_type)) continue;
      insert.run(
        newId('VBI'),
        r.bill_type,
        r.client_name,
        r.invoice_no,
        r.invoice_amount,
        r.invoice_date,
        r.invoice_due_date || null,
        r.supply_from_date || null,
        r.supply_to_date || null,
        r.invoice_generated_on || null,
        r.received_amount ?? null,
        r.payment_date || null,
        r.tds_rate ?? null,
        r.tds_deducted ?? null,
        r.bank_name || null,
        r.remarks || null,
      );
    }
  });
  tx();
}

// A receipt is the desk's or Finance's to record; editing and cancelling a
// bill stay with the desk.
const PAYMENT_ROLES = [...new Set([...ROLE_GROUPS.TRADING_WRITE, ...ROLE_GROUPS.FINANCE_CONFIRM])];
const STATUSES = ['ACTIVE', 'CANCELLED', 'ALL'];
// The highest TDS rate the Act sets (s.206AA, no PAN) is 20%.
const MAX_TDS_RATE = 20;
// Notes that change what the client owes: approved ones. A draft changes nothing yet.
const OWED_NOTE = "('ISSUED','SETTLED')";
const LIVE_NOTE = "('DRAFT','ISSUED','SETTLED')";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const inr = (n) => r2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const actorName = (req) => req.user?.name || req.user?.email || req.user?.id || null;

/** Raised from a settlement (its lines priced by the platform) rather than typed in. */
const isGenerated = (row) => row.generated_from === 'SETTLEMENT' || !!row.breakup_json;

/**
 * What an invoice comes to now: its amount, moved by approved debit and credit
 * notes, less what has been received and the TDS the client deducted.
 */
function standing(row) {
  const pay = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS received, COALESCE(SUM(tds_deducted), 0) AS tds
    FROM view_bill_payments WHERE view_bill_invoice_id = ?
  `).get(row.id);
  const notes = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN note_type = 'DEBIT' THEN amount ELSE -amount END), 0) AS net
    FROM trading_debit_credit_notes WHERE view_bill_invoice_id = ? AND status IN ${OWED_NOTE}
  `).get(row.id);
  const billed = r2(Number(row.invoice_amount) + notes.net);
  const outstanding = row.status === 'CANCELLED' ? 0 : r2(billed - pay.received - pay.tds);
  return { billed, received: r2(pay.received), tds: r2(pay.tds), outstanding };
}

const findRow = (id) => db.prepare('SELECT * FROM view_bill_invoices WHERE id = ? OR invoice_no = ?').get(id, id);

router.get('/', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  const { bill_type, q, product } = req.query;
  const status = String(req.query.status || 'ACTIVE').toUpperCase();
  if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  let sql = `
    SELECT v.*,
      (SELECT COALESCE(SUM(p.amount + p.tds_deducted), 0) FROM view_bill_payments p WHERE p.view_bill_invoice_id = v.id) AS settled_amount,
      (SELECT COALESCE(SUM(CASE WHEN n.note_type = 'DEBIT' THEN n.amount ELSE -n.amount END), 0)
         FROM trading_debit_credit_notes n WHERE n.view_bill_invoice_id = v.id AND n.status IN ${OWED_NOTE}) AS notes_net,
      pv.bill_type AS parent_bill_type, pv.invoice_no AS parent_invoice_no
    FROM view_bill_invoices v LEFT JOIN view_bill_invoices pv ON pv.id = v.parent_invoice_id WHERE 1=1`;
  const params = [];
  if (bill_type) {
    if (!BILL_TYPES.includes(bill_type)) return res.status(400).json({ error: 'Invalid bill_type' });
    // A ledger shows the LPS bills raised on its own bills, beside them.
    sql += ' AND (v.bill_type = ? OR (v.bill_type = ? AND pv.bill_type = ?))';
    params.push(bill_type, LPS_BILL_TYPE, bill_type);
  }
  if (product) {
    const products = parseProducts(product);
    if (!products.length || products.some((p) => !CONTRACT_PRODUCTS.includes(p))) {
      return res.status(400).json({ error: 'Invalid product' });
    }
    sql += ` AND v.exchange_contract_id IN (SELECT id FROM exchange_contracts WHERE product IN (${products.map(() => '?').join(',')}))`;
    params.push(...products);
  }
  if (status !== 'ALL') { sql += ' AND v.status = ?'; params.push(status); }
  if (q) {
    // Searched as typed: a % or _ in the box is that character, not a wildcard.
    sql += " AND (v.client_name LIKE ? ESCAPE '\\' OR v.invoice_no LIKE ? ESCAPE '\\' OR v.remarks LIKE ? ESCAPE '\\')";
    const like = `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like);
  }
  sql += ' ORDER BY v.invoice_date DESC, v.invoice_no DESC';
  const today = istToday();
  const lpsCache = new Map(); // each buyer's surcharge worked out once for the list
  res.json(db.prepare(sql).all(...params).map((r) => {
    const billed = r2(Number(r.invoice_amount) + r.notes_net);
    // LPS accrued to today under the LPS Rules, and what LPS bills have charged.
    return { ...r, billed_amount: billed, outstanding: r.status === 'CANCELLED' ? 0 : r2(billed - r.settled_amount), ...lpsPosition(r, today, lpsCache) };
  }));
});

// ── Late payment surcharge bills ──────────────────────────────────────────
// Per overdue bill, the surcharge earned to the end of a month that is over and
// not yet billed; then the desk raises an LPS bill for each it picks.
const periodOf = (req) => String(req.query.period || req.body?.period || '').trim();

router.get('/lps/preview', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  try {
    const { _priced, ...preview } = tradingLpsPreview(periodOf(req));
    res.json(preview);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

router.post('/lps/raise', requireRole(...ROLE_GROUPS.TRADING_WRITE), (req, res) => {
  const ids = req.body?.invoice_ids;
  if (ids != null && !(Array.isArray(ids) && ids.every((x) => typeof x === 'string'))) {
    return res.status(400).json({ error: 'invoice_ids must be a list of bill ids' });
  }
  try {
    const out = db.transaction(() => raiseTradingLpsBills({ period: periodOf(req), invoiceIds: ids, actorName: actorName(req) }))();
    if (!out.raised.length) {
      return res.status(409).json({ ...out, error: out.skipped.length ? 'Nothing raised: every bill picked is already charged for this month' : 'No surcharge left to bill for this month on the bills picked' });
    }
    secureLogAudit(req, {
      action: 'RAISE_TRADING_LPS_BILLS', module: 'TRADING', entityType: 'view_bill_invoice', entityId: out.raised.map((r) => r.id).join(','),
      details: { period: out.period, raised: out.raised, skipped: out.skipped, total: out.total },
    });
    res.status(201).json(out);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

router.get('/:id', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  const row = findRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  // Each receipt says whether it has been reversed, and by which row, so the
  // screen offers Reverse only on a live receipt.
  const payments = db.prepare(`
    SELECT p.*, (SELECT r.id FROM view_bill_payments r WHERE r.reverses_payment_id = p.id) AS reversed_by_id
    FROM view_bill_payments p WHERE p.view_bill_invoice_id = ? ORDER BY p.payment_date, p.created_at
  `).all(row.id);
  const lpsBills = db.prepare(`
    SELECT id, invoice_no, invoice_amount, gst_amount, invoice_date, invoice_due_date, lps_period, status
    FROM view_bill_invoices WHERE parent_invoice_id = ? AND bill_type = ? ORDER BY lps_period, created_at
  `).all(row.id, LPS_BILL_TYPE);
  const rebate = rebateStatus(row);
  const parent = row.parent_invoice_id ? db.prepare('SELECT bill_type, invoice_no FROM view_bill_invoices WHERE id = ?').get(row.parent_invoice_id) : null;
  res.json({
    ...row, payments, standing: standing(row), reversal_reasons: REVERSAL_REASONS,
    parent_bill_type: parent?.bill_type || null, parent_invoice_no: parent?.invoice_no || null,
    ...lpsPosition(row), lps_bills: lpsBills,
    rebate: rebate.pct ? rebate : null,
  });
});

router.get('/:id/pdf', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  const row = findRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const notes = db.prepare(`
    SELECT * FROM trading_debit_credit_notes
    WHERE view_bill_invoice_id = ?
    ORDER BY created_at ASC
  `).all(row.id);
  const payments = db.prepare('SELECT * FROM view_bill_payments WHERE view_bill_invoice_id = ? ORDER BY payment_date, created_at').all(row.id);
  secureLogAudit(req, { action: 'EXPORT_VIEW_BILL_PDF', module: 'TRADING', entityType: 'view_bill_invoice', entityId: row.id });
  // The recipient's GSTIN, PAN and address for the tax-invoice particulars:
  // from its entity, by the trading client the contract is under or by name.
  const recipient = db.prepare(`
    SELECT e.name, e.gst_no, e.pan_no, e.address FROM entities e
    WHERE LOWER(TRIM(e.name)) = LOWER(TRIM(?))
       OR e.id = (SELECT entity_id FROM trading_clients WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)))
    LIMIT 1
  `).get(row.client_name || '', row.client_name || '') || null;
  generateTradingViewBillPdf(row, notes, res, { payments, standing: standing(row), recipient });
});

const EDITABLE = ['client_name', 'invoice_amount', 'invoice_date', 'invoice_due_date', 'supply_from_date', 'supply_to_date'];
const DATE_FIELDS = ['invoice_date', 'invoice_due_date', 'supply_from_date', 'supply_to_date'];
const REQUIRED = ['client_name', 'invoice_amount', 'invoice_date'];

router.put('/:id', requireRole(...ROLE_GROUPS.TRADING_WRITE), (req, res) => {
  const row = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (row.status === 'CANCELLED') return res.status(409).json({ error: 'Cancelled invoice cannot be edited' });
  const b = req.body || {};

  // A blank optional date is left as it is; a blank client, amount or invoice
  // date is a change to nothing, and is refused below. Only a value that
  // differs counts as a change.
  const next = { ...row };
  const changed = [];
  for (const k of EDITABLE) {
    if (b[k] == null || (String(b[k]).trim() === '' && !REQUIRED.includes(k))) continue;
    const v = k === 'invoice_amount' ? Number(String(b[k]).replace(/,/g, '')) : String(b[k]).trim();
    const same = k === 'invoice_amount' ? r2(v) === r2(row[k]) : v === String(row[k] ?? '');
    if (!same) { next[k] = v; changed.push(k); }
  }

  // An invoice the platform raised from a settlement is a tax invoice as
  // issued: its value, recipient and dates are not typed over (CGST s.34 — a
  // correction is a debit or credit note). Only its remarks are the desk's.
  if (isGenerated(row) && changed.length) {
    return res.status(400).json({
      error: `${row.invoice_no} was raised from the settlement, so its ${changed.join(', ').replace(/_/g, ' ')} stay as issued. Raise a debit or credit note against it, or cancel it and raise it again.`,
    });
  }

  const complaint = (() => {
    if (!next.client_name) return 'client_name cannot be blank';
    if (!next.invoice_date) return 'invoice_date cannot be blank';
    if (!(Number.isFinite(next.invoice_amount) && next.invoice_amount > 0)) return 'invoice_amount must be a number of rupees above zero';
    for (const k of DATE_FIELDS) {
      if (next[k] && !isCalendarDate(next[k])) return `${k} must be a real date, YYYY-MM-DD`;
    }
    if (next.invoice_due_date && next.invoice_due_date < next.invoice_date) return 'The due date cannot be before the invoice date';
    if (next.supply_from_date && next.supply_to_date && next.supply_to_date < next.supply_from_date) return 'Supply cannot end before it starts';
    const st = standing(row);
    if (next.invoice_amount < st.received + st.tds) return `₹${inr(st.received + st.tds)} has already been received against it; the amount cannot be less than that`;
    return null;
  })();
  if (complaint) return res.status(400).json({ error: complaint });

  const remarks = b.remarks === undefined ? row.remarks : (String(b.remarks).trim() || null);
  db.prepare(`
    UPDATE view_bill_invoices SET
      client_name = ?, invoice_amount = ?, invoice_date = ?, invoice_due_date = ?,
      supply_from_date = ?, supply_to_date = ?, remarks = ?
    WHERE id = ?
  `).run(next.client_name, next.invoice_amount, next.invoice_date, next.invoice_due_date,
    next.supply_from_date, next.supply_to_date, remarks, row.id);
  secureLogAudit(req, {
    action: 'UPDATE_VIEW_BILL', module: 'TRADING', entityType: 'view_bill_invoice', entityId: row.id,
    details: Object.fromEntries(changed.map((k) => [k, { from: row[k], to: next[k] }])),
  });
  res.json(db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(row.id));
});

// Each receipt is added to what was received before; it no longer replaces it.
router.post('/:id/payment', requireRole(...PAYMENT_ROLES), (req, res) => {
  const row = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (row.status === 'CANCELLED') return res.status(409).json({ error: `${row.invoice_no} is cancelled; nothing is owed on it` });
  const b = req.body || {};

  const amount = parseAmt(b.received_amount);
  const tdsRate = b.tds_rate == null || b.tds_rate === '' ? null : Number(b.tds_rate);
  const tds = parseAmt(b.tds_deducted) ?? 0;
  const date = String(b.payment_date || '').trim();
  const complaint = (() => {
    if (!(amount > 0)) return 'received_amount must be a number of rupees above zero';
    if (!isCalendarDate(date)) return 'payment_date must be a real date, YYYY-MM-DD';
    if (row.invoice_date && date < row.invoice_date) return `The payment date cannot be before the invoice date (${row.invoice_date})`;
    if (date > istToday()) return 'The payment date cannot be in the future';
    if (tdsRate != null && !(Number.isFinite(tdsRate) && tdsRate >= 0 && tdsRate <= MAX_TDS_RATE)) return `tds_rate must be a percentage from 0 to ${MAX_TDS_RATE}`;
    if (!(Number.isFinite(tds) && tds >= 0)) return 'tds_deducted must be zero or more';
    return null;
  })();
  if (complaint) return res.status(400).json({ error: complaint });

  const st = standing(row);
  if (r2(amount + tds) > st.outstanding) {
    return res.status(400).json({
      error: `₹${inr(st.outstanding)} is outstanding on ${row.invoice_no}; ₹${inr(amount + tds)} received and deducted is more than that. Record the excess as an advance.`,
    });
  }

  const payId = newId('VBP');
  db.transaction(() => {
    db.prepare(`
      INSERT INTO view_bill_payments (id, view_bill_invoice_id, amount, tds_rate, tds_deducted, payment_date, bank_name, reference, remarks, created_by, created_by_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(payId, row.id, amount, tdsRate, tds, date, String(b.bank_name || '').trim() || null,
      String(b.reference || '').trim() || null, String(b.remarks || '').trim() || null, actorName(req), req.user?.id || null);
    // The ledger's columns are the receipts added up, the latest date and bank.
    db.prepare(`
      UPDATE view_bill_invoices SET
        received_amount = (SELECT SUM(amount) FROM view_bill_payments WHERE view_bill_invoice_id = @id),
        tds_deducted = (SELECT SUM(tds_deducted) FROM view_bill_payments WHERE view_bill_invoice_id = @id),
        payment_date = (SELECT MAX(payment_date) FROM view_bill_payments WHERE view_bill_invoice_id = @id),
        tds_rate = COALESCE(@rate, tds_rate),
        bank_name = COALESCE(@bank, bank_name)
      WHERE id = @id
    `).run({ id: row.id, rate: tdsRate, bank: String(b.bank_name || '').trim() || null });
    // The latest date is the latest live receipt's, not a reversal's.
    rollUpReceipts(row.id);
  })();
  secureLogAudit(req, { action: 'RECORD_VIEW_BILL_PAYMENT', module: 'TRADING', entityType: 'view_bill_invoice', entityId: row.id, details: { payment_id: payId, amount, tds, payment_date: date } });
  // A receipt that settles an energy bill by its due date earns the contract's
  // prompt-payment rebate: a draft credit note for a second person to approve.
  const rebate = safeSyncRebate(row);
  if (rebate.action === 'DRAFTED') {
    secureLogAudit(req, {
      action: 'DRAFT_TRADING_REBATE_NOTE', module: 'TRADING', entityType: 'trading_debit_credit_note', entityId: rebate.note.id,
      details: { invoice_no: row.invoice_no, amount: rebate.note.amount, payment_id: payId, pct: rebate.status.pct },
    });
  }
  const updated = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(row.id);
  res.json({ ...updated, standing: standing(updated), rebate: { action: rebate.action, amount: rebate.status.amount ?? null, note_id: rebate.note?.id || null, reason: rebate.reason || null } });
});

/**
 * Bring the rebate note in line after a receipt or a reversal, which is
 * already recorded by then: a fault drafting the note must not report the
 * receipt as failed. It is logged and the desk is told to raise it by hand.
 */
function safeSyncRebate(row) {
  try {
    return syncRebateNote(row.id);
  } catch (e) {
    console.error(`Rebate note for ${row.invoice_no} could not be synced:`, e.message);
    try {
      pushNotification({ role: 'TRADING_USER', type: 'TRADING_REBATE_NOT_DRAFTED', message: `The receipt on ${row.invoice_no} is recorded, but its rebate note could not be brought up to date (${e.message}). Check the rebate by hand.` });
    } catch { /* the receipt stands either way */ }
    return { action: 'ERROR', status: {}, reason: e.message };
  }
}

/** Recompute the ledger's receipt columns from the receipts, reversals included. */
function rollUpReceipts(invoiceId) {
  db.prepare(`
    UPDATE view_bill_invoices SET
      received_amount = (SELECT SUM(amount) FROM view_bill_payments WHERE view_bill_invoice_id = @id),
      tds_deducted = (SELECT SUM(tds_deducted) FROM view_bill_payments WHERE view_bill_invoice_id = @id),
      payment_date = (SELECT MAX(p.payment_date) FROM view_bill_payments p
                       WHERE p.view_bill_invoice_id = @id AND p.reverses_payment_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM view_bill_payments r WHERE r.reverses_payment_id = p.id))
    WHERE id = @id
  `).run({ id: invoiceId });
}

// Why a receipt is being reversed. A bounced cheque and a wrong UTR are the two
// the desk meets; the others are keying errors. The reason text is required
// whichever is picked, so the audit trail says what happened.
export const REVERSAL_REASONS = {
  BOUNCED_CHEQUE: 'Cheque bounced / dishonoured',
  WRONG_UTR: 'Wrong UTR — the credit is not this client\'s',
  WRONG_INVOICE: 'Recorded against the wrong invoice',
  DUPLICATE_ENTRY: 'Same receipt recorded twice',
  OTHER: 'Other (explain)',
};

/**
 * Reverse a receipt. Finance alone (FINANCE_CONFIRM): it is Finance that says
 * money is or is not in SJVN's bank. The receipt is never deleted or edited: a
 * new row carrying the negative of its amount and TDS, linked to it, is added,
 * and a unique index lets a receipt be reversed once. Outstanding is the sum of
 * every row, so it rises back by what the receipt had settled.
 *
 * keep_tds: the client's TDS stands when the deduction is already in its TDS
 * return / Form 26AS (a cheque that bounced does not undo a TDS deposit), so
 * only the cash is reversed.
 */
router.post('/:id/payments/:paymentId/reverse', requireRole(...ROLE_GROUPS.FINANCE_CONFIRM), (req, res) => {
  const row = findRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const pay = db.prepare('SELECT * FROM view_bill_payments WHERE id = ? AND view_bill_invoice_id = ?').get(req.params.paymentId, row.id);
  if (!pay) return res.status(404).json({ error: 'No such receipt on this invoice' });
  if (pay.reverses_payment_id) return res.status(409).json({ error: 'This row is itself a reversal; it cannot be reversed' });
  const done = db.prepare('SELECT id, payment_date FROM view_bill_payments WHERE reverses_payment_id = ?').get(pay.id);
  if (done) return res.status(409).json({ error: `This receipt was already reversed on ${done.payment_date}` });

  const b = req.body || {};
  const code = String(b.reason_code || '').trim().toUpperCase();
  const reason = String(b.reason || '').trim();
  const date = String(b.reversal_date || istToday()).trim();
  const complaint = (() => {
    if (!REVERSAL_REASONS[code]) return `reason_code must be one of ${Object.keys(REVERSAL_REASONS).join(', ')}`;
    if (reason.length < 5) return 'Say why the receipt is being reversed (bank memo, UTR checked, …)';
    if (!isCalendarDate(date)) return 'reversal_date must be a real date, YYYY-MM-DD';
    if (date < pay.payment_date) return `A receipt cannot be reversed before it was received (${pay.payment_date})`;
    if (date > istToday()) return 'The reversal date cannot be in the future';
    return null;
  })();
  if (complaint) return res.status(400).json({ error: complaint });

  const keepTds = b.keep_tds === true || b.keep_tds === 'true';
  const revId = newId('VBP');
  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO view_bill_payments (id, view_bill_invoice_id, amount, tds_rate, tds_deducted, payment_date, bank_name, reference, remarks,
          created_by, created_by_id, reverses_payment_id, reversal_reason_code, reversal_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(revId, row.id, -Number(pay.amount), pay.tds_rate, keepTds ? 0 : -Number(pay.tds_deducted || 0), date,
        pay.bank_name, pay.reference, `Reversal of receipt of ${pay.payment_date}: ${REVERSAL_REASONS[code]} — ${reason}`,
        actorName(req), req.user?.id || null, pay.id, code, reason);
      rollUpReceipts(row.id);
    })();
  } catch (err) {
    if (/UNIQUE/i.test(err.message)) return res.status(409).json({ error: 'This receipt was already reversed' });
    throw err;
  }
  secureLogAudit(req, {
    action: 'REVERSE_VIEW_BILL_PAYMENT', module: 'TRADING', entityType: 'view_bill_invoice', entityId: row.id, reason,
    details: { payment_id: pay.id, reversal_id: revId, reason_code: code, amount: pay.amount, tds_kept: keepTds },
  });
  // A reversal can mean the bill was not paid in time after all: a draft rebate
  // note goes, an approved one is flagged to Finance.
  const rebate = safeSyncRebate(row);
  if (rebate.action === 'CANCELLED' || rebate.action === 'FLAGGED') {
    secureLogAudit(req, {
      action: 'TRADING_REBATE_WITHDRAWN', module: 'TRADING', entityType: 'view_bill_invoice', entityId: row.id,
      details: { cancelled: rebate.cancelled, flagged: rebate.flagged, reason: rebate.status.reason },
    });
  }
  const updated = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(row.id);
  res.status(201).json({ ...updated, reversal_id: revId, standing: standing(updated), rebate: { action: rebate.action, cancelled: rebate.cancelled || [], flagged: rebate.flagged || [] } });
});

router.post('/:id/cancel', requireRole(...ROLE_GROUPS.TRADING_WRITE), (req, res) => {
  const row = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'Say why the invoice is being cancelled' });
  if (row.status === 'CANCELLED') return res.status(409).json({ error: `${row.invoice_no} is already cancelled` });
  // Money received, or a note raised, against a bill is on the client's ledger;
  // cancelling the bill under it would leave either standing against nothing.
  const st = standing(row);
  if (st.received + st.tds > 0) {
    return res.status(409).json({ error: `₹${inr(st.received + st.tds)} has been received against ${row.invoice_no}; a paid bill is not cancelled — raise a credit note for what is not owed` });
  }
  const notes = db.prepare(`SELECT note_no FROM trading_debit_credit_notes WHERE view_bill_invoice_id = ? AND status IN ${LIVE_NOTE}`).all(row.id);
  if (notes.length) {
    return res.status(409).json({ error: `${notes.map((n) => n.note_no).join(', ')} ${notes.length === 1 ? 'is' : 'are'} raised against ${row.invoice_no}; cancel ${notes.length === 1 ? 'it' : 'them'} first` });
  }
  // An LPS bill charges surcharge on this one; cancelling this under it would
  // leave the surcharge standing on a bill that is gone.
  const lpsBills = db.prepare(`SELECT invoice_no FROM view_bill_invoices WHERE parent_invoice_id = ? AND bill_type = ? AND status = 'ACTIVE'`).all(row.id, LPS_BILL_TYPE);
  if (lpsBills.length) {
    return res.status(409).json({ error: `${lpsBills.map((b) => b.invoice_no).join(', ')} charge${lpsBills.length === 1 ? 's' : ''} late payment surcharge on ${row.invoice_no}; cancel ${lpsBills.length === 1 ? 'it' : 'them'} first` });
  }
  db.prepare(`UPDATE view_bill_invoices SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = datetime('now') WHERE id = ?`)
    .run(reason, actorName(req), row.id);
  secureLogAudit(req, { action: 'CANCEL_VIEW_BILL', module: 'TRADING', entityType: 'view_bill_invoice', entityId: row.id, reason });
  res.json(db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(row.id));
});

export default router;
