/**
 * Prompt-payment rebate on Power Trading energy bills (28-Nov-2026).
 *
 * The contract's "Rebate(%)" used to be taken off every energy bill as a rupee
 * lump sum equal to the number typed, whether the bill was paid early or not.
 * A rebate is an inducement to pay on time: it is earned by a payment, not by
 * a bill. So, as the REIA desk does it (CP-53-57, rebate as a credit note):
 *
 *   - it is the contract's percentage of the bill's ENERGY value only — never
 *     of the GST, a deviation (DSM) charge, the trading margin, the pass-through
 *     open-access / transmission / SLDC lines, a note or an LPS bill (PSA
 *     Art. 6.4 and the REIA desk's s73 rule: no rebate on taxes, Change in Law,
 *     LPS or transmission);
 *   - it is earned when the bill is paid in full — receipts and the TDS
 *     deducted from them, plus the rebate itself, which the client may hold
 *     back — on or before the bill's due date. The trading desk's bills fall
 *     due within the contract's few credit days, so the due date is the window;
 *     no separate rebate window is kept;
 *   - the receipt that settles the bill in time drafts a DRAFT credit note
 *     (reason REBATE) through the trading notes flow. Its maker is the person
 *     who recorded that receipt, so someone else approves it, as any other
 *     note. Nothing is credited until then (but LPS does not run on the
 *     held-back rebate meanwhile: tradingLps.creditsOn);
 *   - a bill raised before this change with a lump-sum Rebate line already
 *     gave its rebate on the bill, and earns none again;
 *   - a receipt reversal that means the bill was not paid in time after all
 *     cancels a draft rebate note; one already approved is flagged to Finance
 *     (TRADING_REBATE_OVERSTATED), as REIA flags an LPS bill that overstates.
 */
import db from '../db/index.js';
import { newId, pushNotification } from '../util.js';
import { contractTermsOf, MAX_CONTRACT_LPS_PCT } from './tradingLps.js';

// Only an energy bill has an energy value to take a rebate on.
export const REBATE_BILL_TYPES = ['BILATERAL_ENERGY', 'EXCHANGE_ENERGY'];
// Rebates in power-sale agreements run 1–2% (the CERC tariff regulations give
// 1.5% within 5 days); a figure above 10 is not a percentage of energy value.
export const MAX_REBATE_PCT = 10;
const SYSTEM_MAKER = 'System (prompt payment)';
const LIVE = "('DRAFT','ISSUED','SETTLED')";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const inr = (n) => r2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * What is wrong with a contract's LPS and rebate fields as typed, for the
 * bilateral and exchange contract routes. Both are optional; given, each is a
 * percentage in its range — the LPS a yearly base rate, the rebate a share of
 * the energy value — not the rupee sum the old screens took.
 */
export function contractTermProblems(b = {}) {
  const out = [];
  const pct = (key, max, what) => {
    if (b[key] === undefined || b[key] === null || String(b[key]).trim() === '') return;
    const v = Number(b[key]);
    if (!Number.isFinite(v) || v < 0 || v > max) out.push(`${key} is ${what}: a percentage from 0 to ${max}`);
  };
  pct('late_payment_surcharge', MAX_CONTRACT_LPS_PCT, 'the LPS base rate a year (blank uses the masters\' rate)');
  pct('rebate', MAX_REBATE_PCT, 'the prompt-payment rebate as a share of the energy value');
  return out;
}

export function contractRebatePct(terms) {
  const v = Number(terms?.rebate);
  return Number.isFinite(v) && v > 0 && v <= MAX_REBATE_PCT ? v : null;
}

/**
 * The energy value on a bill: its energy lines, at their own rates, and nothing
 * else. A hand-entered bill has no lines to read, so its energy value is not
 * known and no rebate is drafted for it (the desk can raise a REBATE note by hand).
 */
export function energyValueOf(row) {
  let items = null;
  try { items = JSON.parse(row.breakup_json || 'null')?.line_items; } catch { items = null; }
  if (!Array.isArray(items)) return null;
  return r2(items
    .filter((l) => /^Energy (charges|cleared)\b/i.test(String(l?.description || '')) && !l?.gst_taxable)
    .reduce((t, l) => t + (Number(l.amount) || 0), 0));
}

/**
 * Receipts, oldest first. A reversed receipt paid no cash, so its cash and the
 * reversal's drop out; TDS that Finance kept on the reversal (keep_tds) stands
 * as paid on the receipt's date, as the bill's outstanding counts it.
 */
function liveReceipts(rowId) {
  return db.prepare(`
    SELECT p.id, p.created_by, p.created_by_id, p.payment_date AS date,
      CASE WHEN r.id IS NULL THEN p.amount + COALESCE(p.tds_deducted, 0)
           ELSE COALESCE(p.tds_deducted, 0) + COALESCE(r.tds_deducted, 0) END AS amount
    FROM view_bill_payments p
    LEFT JOIN view_bill_payments r ON r.reverses_payment_id = p.id
    WHERE p.view_bill_invoice_id = ? AND p.reverses_payment_id IS NULL
    ORDER BY p.payment_date, p.created_at
  `).all(rowId).filter((p) => Number(p.amount) > 0.005);
}

/** A bill raised before 28-Nov-2026 may carry the old lump-sum "Rebate" line: its rebate was given on the bill. */
function hasRebateLine(row) {
  let items = null;
  try { items = JSON.parse(row.breakup_json || 'null')?.line_items; } catch { items = null; }
  return Array.isArray(items) && items.some((l) => /^Rebate\b/i.test(String(l?.description || '')));
}

/** Whether a bill has earned its prompt-payment rebate, and how much it is. */
export function rebateStatus(row) {
  const no = (reason, extra = {}) => ({ eligible: false, reason, ...extra });
  if (!row || !REBATE_BILL_TYPES.includes(row.bill_type)) return no('Only an energy bill earns a prompt-payment rebate');
  if (row.status !== 'ACTIVE') return no('The bill is cancelled');
  if (!row.invoice_due_date) return no('The bill has no due date to pay by');
  const terms = contractTermsOf(row);
  if (terms?.side === 'Seller') return no('A Seller-side exchange bill is paid by SJVN, not to it');
  const pct = contractRebatePct(terms);
  if (!pct) return no('The contract states no prompt-payment rebate');
  if (hasRebateLine(row)) return no('The rebate was given on the bill as issued (its Rebate line); none is drafted again');
  const energy = energyValueOf(row);
  if (!(energy > 0)) return no('The bill shows no energy value to take a rebate on');
  const amount = Math.round((energy * pct) / 100);
  if (amount < 1) return no('The rebate comes to less than a rupee');

  // What the bill comes to, its approved notes counted, the rebate note itself not.
  const notes = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN note_type = 'DEBIT' THEN amount ELSE -amount END), 0) AS net
    FROM trading_debit_credit_notes WHERE view_bill_invoice_id = ? AND status IN ('ISSUED','SETTLED') AND reason_code <> 'REBATE'
  `).get(row.id).net;
  const billed = r2(Number(row.invoice_amount) + notes);
  const needed = r2(billed - amount);
  const due = String(row.invoice_due_date).slice(0, 10);
  let paid = 0;
  let settledBy = null;
  for (const p of liveReceipts(row.id)) {
    paid = r2(paid + p.amount);
    if (paid >= needed - 0.5) { settledBy = p; break; }
  }
  const base = {
    pct, energy_value: energy, amount, due_date: due, billed, settled_on: settledBy?.date || null, payment_id: settledBy?.id || null,
    recorded_by: settledBy?.created_by || null, recorded_by_id: settledBy?.created_by_id || null,
  };
  if (!settledBy) return no('Not yet paid in full', base);
  if (settledBy.date > due) return no(`Paid in full on ${settledBy.date}, after the due date ${due}`, base);
  return { eligible: true, ...base };
}

function rebateNotesOn(rowId) {
  return db.prepare(`SELECT * FROM trading_debit_credit_notes WHERE view_bill_invoice_id = ? AND reason_code = 'REBATE' AND status IN ${LIVE}`).all(rowId);
}

/** The trading client the bill is addressed to — whose ledger a note posts to. */
function addresseeOf(row) {
  const contractClient = db.prepare(`
    SELECT COALESCE(bt.client_id, ec.client_id) AS id FROM view_bill_invoices v
    LEFT JOIN bilateral_transactions bt ON bt.id = v.bilateral_id
    LEFT JOIN exchange_contracts ec ON ec.id = v.exchange_contract_id WHERE v.id = ?
  `).get(row.id)?.id;
  return db.prepare(`
    SELECT id, name FROM trading_clients WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND status = 'ACTIVE'
    ORDER BY (id = ?) DESC, created_at DESC LIMIT 1
  `).get(row.client_name, contractClient || '') || null;
}

/**
 * Bring a bill's rebate note in line with its receipts. Called after a receipt
 * is recorded and after one is reversed. Returns what it did, for the screen.
 */
export function syncRebateNote(rowId) {
  const row = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(rowId);
  const st = rebateStatus(row);
  const live = row ? rebateNotesOn(row.id) : [];
  if (st.eligible) {
    if (live.length) return { action: 'NONE', status: st, note: live[0] };
    const client = addresseeOf(row);
    if (!client) {
      pushNotification({
        role: 'TRADING_USER', type: 'TRADING_REBATE_NOT_DRAFTED',
        message: `${row.invoice_no} was paid in time and earns a rebate of ₹${inr(st.amount)}, but ${row.client_name} is not an active trading client, so the credit note could not be drafted. Raise it by hand.`,
      });
      return { action: 'NOT_DRAFTED', status: st, reason: `${row.client_name} is not an active trading client` };
    }
    const id = newId('TDN');
    db.prepare(`
      INSERT INTO trading_debit_credit_notes (
        id, note_no, note_type, client_id, view_bill_invoice_id, billing_period, delivery_date,
        reason_code, quantum_mwh, rate_per_unit, amount, taxable_amount, tax_amount, tax_label,
        reason, status, model, created_by, created_by_id, source_payment_id
      ) VALUES (?, ?, 'CREDIT', ?, ?, ?, ?, 'REBATE', NULL, NULL, ?, ?, 0, ?, ?, 'DRAFT', 'V2', ?, ?, ?)
    `).run(
      id, `DRAFT-${id}`, client.id, row.id, String(row.supply_from_date || row.invoice_date).slice(0, 7), row.supply_from_date || null,
      st.amount, st.amount, 'Electricity — exempt (HSN 2716), no GST',
      `Prompt-payment rebate: ${st.pct}% of the energy value of ₹${inr(st.energy_value)} on ${row.invoice_no}, paid in full on ${st.settled_on}, on or before its due date ${st.due_date}`,
      // The person who recorded the receipt that earned the rebate is its maker
      // (the system only drafts it): a second person must approve the credit,
      // as on any note (tradingNotes approve; MAKER_CHECKER).
      st.recorded_by ? `${SYSTEM_MAKER} — receipt recorded by ${st.recorded_by}` : SYSTEM_MAKER, st.recorded_by_id, st.payment_id,
    );
    pushNotification({
      role: 'TRADING_USER', type: 'TRADING_REBATE_FOR_APPROVAL',
      message: `Rebate credit note of ₹${inr(st.amount)} on ${row.invoice_no} (paid in time) awaits approval`,
    });
    return { action: 'DRAFTED', status: st, note: db.prepare('SELECT * FROM trading_debit_credit_notes WHERE id = ?').get(id) };
  }
  if (!live.length) return { action: 'NONE', status: st };
  const cancelled = [];
  const flagged = [];
  for (const n of live) {
    if (n.status === 'DRAFT') {
      db.prepare(`UPDATE trading_debit_credit_notes SET status = 'CANCELLED', cancelled_reason = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(`No longer earned: ${st.reason}`, n.id);
      cancelled.push(n.note_no);
    } else {
      pushNotification({
        role: 'FINANCE_USER', type: 'TRADING_REBATE_OVERSTATED',
        message: `${n.note_no} credits ${row.client_name} a rebate of ₹${inr(n.amount)} on ${row.invoice_no}, but the bill is no longer paid in time (${st.reason}). Raise a debit note to take it back, or cancel the credit note.`,
      });
      flagged.push(n.note_no);
    }
  }
  return { action: cancelled.length ? 'CANCELLED' : 'FLAGGED', status: st, cancelled, flagged };
}
