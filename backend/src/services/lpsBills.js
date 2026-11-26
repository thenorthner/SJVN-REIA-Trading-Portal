/**
 * PM5: Late Payment Surcharge supplementary bills (Batch 2, 17-Oct-2026).
 *
 * Under the Electricity (Late Payment Surcharge and Related Matters) Rules,
 * 2022, surcharge runs on what is unpaid past the due date at the base rate
 * for the first month, rising 0.5% a month to a cap of 3% above it, counted on
 * calendar days. The platform worked it out on every bill but only charged it
 * when a payment came in, so on a bill nobody paid it was never demanded.
 *
 * Once a month, one LPS bill per buyer contract demands the surcharge its
 * overdue bills have earned to the month's last day and not yet been charged.
 * Each source bill records what was demanded on it (lps_invoiced), so its own
 * surcharge is reckoned net of that and nothing is charged twice; cancelling
 * an LPS bill gives it back. An LPS bill earns no surcharge itself.
 */
import db from '../db/index.js';
import { newId, genInvoiceNo, computeDueDate, logAudit, buildBillingFamilyRef, pushNotification } from '../util.js';
import { invoiceLpsAsOf } from './invoiceLps.js';
import { lastCompleteMonth } from './energyRules.js';
import { draftNote } from './noteDrafts.js';

const err = (status, message) => Object.assign(new Error(message), { status });
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0, 18, 29, 59)); };
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** What each buyer contract's overdue bills have earned to the month end and not yet been charged. */
export function lpsBillPreview(period = lastCompleteMonth()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period))) throw err(400, 'period_month must be YYYY-MM');
  if (period > lastCompleteMonth()) throw err(400, `${period} has not ended; surcharge is billed for a month once it is over.`);
  const asOf = monthEnd(period);
  const asOfDay = asOf.toISOString().slice(0, 10);
  const bills = db.prepare(`
    SELECT i.*, c.contract_no, b.name AS buyer FROM invoices i JOIN contracts c ON c.id = i.contract_id LEFT JOIN entities b ON b.id = c.buyer_id
    WHERE i.direction = 'SJVN_TO_BUYER' AND i.status IN ('SENT', 'PARTIALLY_PAID', 'DISPUTED', 'PAID')
      AND i.due_date IS NOT NULL AND i.due_date < ? AND i.invoice_no NOT LIKE 'DSM-%' AND i.invoice_no NOT LIKE 'LPS-%'
    ORDER BY c.contract_no, i.due_date
  `).all(asOfDay);
  const byContract = new Map();
  for (const inv of bills) {
    const accrued = invoiceLpsAsOf(inv, asOf);
    const unbilled = money(Math.max(0, (Number(accrued.lps) || 0) - (Number(inv.lps) || 0)));
    if (unbilled < 1) continue;
    if (!byContract.has(inv.contract_id)) byContract.set(inv.contract_id, { contract_id: inv.contract_id, contract_no: inv.contract_no, buyer: inv.buyer, lines: [], total: 0 });
    const g = byContract.get(inv.contract_id);
    g.lines.push({ invoice_id: inv.id, invoice_no: inv.invoice_no, due_date: inv.due_date, days_overdue: accrued.days_overdue, rate_pct: accrued.effective_pct ?? accrued.annual_pct, amount: unbilled });
    g.total = money(g.total + unbilled);
  }
  const rows = [...byContract.values()].map((g) => {
    const existing = db.prepare(`SELECT invoice_no, status FROM invoices WHERE contract_id = ? AND billing_period = ? AND invoice_no LIKE 'LPS-%' AND status <> 'CANCELLED'
      AND COALESCE(invoice_breakdown_json, '') NOT LIKE '%"kind":"PAYMENT"%'`).get(g.contract_id, period);
    return { ...g, existing: existing || null };
  });
  return { period, as_of: asOfDay, rows, total: money(rows.reduce((t, r) => t + (r.existing ? 0 : r.total), 0)) };
}

/** Raise the month's LPS bills (one per buyer contract), as drafts for approval. */
export function raiseLpsBills({ period, contractIds = null, user, req = null }) {
  const preview = lpsBillPreview(period);
  const only = contractIds?.length ? new Set(contractIds) : null;
  const raised = [];
  const skipped = [];
  for (const g of preview.rows) {
    if (only && !only.has(g.contract_id)) continue;
    if (g.existing) { skipped.push({ contract_no: g.contract_no, reason: `already billed on ${g.existing.invoice_no}` }); continue; }
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(g.contract_id);
    const billDate = new Date().toISOString().slice(0, 10);
    const id = newId('INV');
    const invoiceNo = genInvoiceNo('LPS-PSA');
    const breakdown = [
      ...g.lines.map((l) => ({ code: 'LPS', label: `Late payment surcharge on ${l.invoice_no} (due ${l.due_date}), ${l.days_overdue} days to ${preview.as_of}`, value: l.amount, source_invoice_id: l.invoice_id })),
      { code: 'TOTAL', label: `Late payment surcharge for ${period} — LPS Rules, 2022`, value: g.total },
    ];
    db.transaction(() => {
      db.prepare(`
        INSERT INTO invoices (id, invoice_no, contract_id, invoice_type, direction, billing_period, energy_mwh, tariff_per_unit, energy_charges,
          other_adjustments, total_amount, invoice_breakdown_json, disputed_amount, due_date, status, billing_family_ref, created_by, created_by_id)
        VALUES (?, ?, ?, 'SUPPLEMENTARY', 'SJVN_TO_BUYER', ?, 0, 0, 0, ?, ?, ?, 0, ?, 'DRAFT', ?, ?, ?)
      `).run(id, invoiceNo, g.contract_id, period, g.total, g.total, JSON.stringify(breakdown), computeDueDate(billDate, contract),
        buildBillingFamilyRef(contract.contract_no, period, 'SJVN_TO_BUYER'), user?.name || null, user?.id || null);
      db.prepare(`INSERT INTO invoice_approvals (id, invoice_id, level, status) VALUES (?, ?, 1, 'PENDING')`).run(newId('APR'), id);
      for (const l of g.lines) db.prepare('UPDATE invoices SET lps_invoiced = COALESCE(lps_invoiced, 0) + ? WHERE id = ?').run(l.amount, l.invoice_id);
    })();
    logAudit({ req, user, action: 'LPS_BILL_RAISED', module: 'REIA', entityType: 'invoice', entityId: id, details: { invoice_no: invoiceNo, period, total: g.total, lines: g.lines.length } });
    raised.push({ invoice_id: id, invoice_no: invoiceNo, contract_no: g.contract_no, total: g.total });
  }
  return { period, raised, skipped };
}

/** The surcharge lines of an LPS bill, one per source bill. */
function lpsLines(inv) {
  try { return JSON.parse(inv.invoice_breakdown_json || '[]').filter((l) => l.code === 'LPS' && l.source_invoice_id); } catch { return []; }
}

/*
 * Surcharge on a bill paid late goes on its own LPS bill (REIA workflow,
 * CP-53-57 B: "Supplementary Bill Raised" for LPS; scope CP-11-43: supplementary
 * invoices for late payment surcharge). It used to be frozen onto the paid bill
 * and printed there as a Part-B line, so a bill issued for one figure was later
 * downloaded showing another.
 *
 * When a payment arrives late, the surcharge it earned is drafted as an LPS bill
 * (LPS-PSA to a buyer, LPS-PPA from a generator) for the checker. Until that is
 * approved the surcharge stays on the paid bill, as it always has, so nothing is
 * demanded twice or lost. On approval it moves: the paid bill gives the
 * surcharge up (lps → lps_invoiced), and any surcharge already received with the
 * payment moves with it, so the LPS bill shows it paid.
 */
const PAYMENT_KIND = 'PAYMENT';

/** Whether a payment-time LPS bill is already drafted (not cancelled) for this payment. */
function lpsBillForPayment(paymentId) {
  return db.prepare(`
    SELECT id FROM invoices WHERE invoice_no LIKE 'LPS-%' AND status <> 'CANCELLED'
      AND invoice_breakdown_json LIKE ?
  `).get(`%"payment_id":"${paymentId}"%`) || null;
}

/** Draft the LPS bill for the surcharge a late payment earned on `source`. */
export function draftLpsBillForPayment({ source, amount, paymentId, payDate, user = null }) {
  const amt = money(amount);
  if (!source || amt < 1 || String(source.invoice_no || '').startsWith('LPS-')) return null;
  if (paymentId && lpsBillForPayment(paymentId)) return null;
  const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(source.contract_id);
  if (!contract) return null;
  const toBuyer = source.direction === 'SJVN_TO_BUYER';
  const paidOn = String(payDate || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const period = paidOn.slice(0, 7);
  const days = source.due_date ? Math.max(0, Math.round((Date.parse(paidOn) - Date.parse(String(source.due_date).slice(0, 10))) / 86400000)) : 0;
  const billDate = new Date().toISOString().slice(0, 10);
  const id = newId('INV');
  const invoiceNo = genInvoiceNo(toBuyer ? 'LPS-PSA' : 'LPS-PPA');
  const breakdown = [
    {
      code: 'LPS', kind: PAYMENT_KIND, payment_id: paymentId || null, source_invoice_id: source.id, moved: false,
      label: `Late payment surcharge on ${source.invoice_no} (due ${String(source.due_date || '').slice(0, 10)}), paid on ${paidOn}, ${days} days late`,
      value: amt,
    },
    { code: 'TOTAL', label: `Late payment surcharge — LPS Rules, 2022`, value: amt },
  ];
  db.transaction(() => {
    db.prepare(`
      INSERT INTO invoices (id, invoice_no, contract_id, invoice_type, direction, billing_period, energy_mwh, tariff_per_unit, energy_charges,
        other_adjustments, total_amount, invoice_breakdown_json, disputed_amount, due_date, status, parent_invoice_id, billing_family_ref, created_by, created_by_id)
      VALUES (?, ?, ?, 'SUPPLEMENTARY', ?, ?, 0, 0, 0, ?, ?, ?, 0, ?, 'DRAFT', ?, ?, ?, ?)
    `).run(id, invoiceNo, source.contract_id, source.direction, period, amt, amt, JSON.stringify(breakdown),
      computeDueDate(billDate, contract), source.id, buildBillingFamilyRef(contract.contract_no, period, source.direction),
      // The system raises this bill from the payment; whoever recorded the
      // payment did not prepare it (they are in the audit entry below). Put on
      // them, a single Finance user could never approve its Finance level.
      'System (late payment)', null);
    db.prepare(`INSERT INTO invoice_approvals (id, invoice_id, level, status) VALUES (?, ?, 1, 'PENDING')`).run(newId('APR'), id);
  })();
  pushNotification({
    role: 'FINANCE_USER', type: 'LPS_BILL_FOR_APPROVAL',
    message: `${invoiceNo} of Rs.${amt.toLocaleString('en-IN')} — surcharge on ${source.invoice_no}, paid ${days} days late — awaits approval`,
  });
  logAudit({ user, action: 'LPS_BILL_RAISED', module: 'REIA', entityType: 'invoice', entityId: id, details: { invoice_no: invoiceNo, source: source.invoice_no, amount: amt, payment_id: paymentId || null } });
  return db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
}

/** Paid / part-paid / open, from what has been paid against what is payable. */
function settleStatus(invoiceId) {
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  if (!inv || !['APPROVED', 'SENT', 'PARTIALLY_PAID', 'PAID'].includes(inv.status)) return;
  const paid = db.prepare('SELECT COALESCE(SUM(amount + COALESCE(deduction, 0)), 0) s FROM payments WHERE invoice_id = ?').get(invoiceId).s;
  const payable = Math.max(0, (Number(inv.total_amount) || 0) - (Number(inv.rebate) || 0) + (Number(inv.lps) || 0) - (Number(inv.disputed_amount) || 0));
  let next = inv.status;
  if (paid >= payable - 0.005 && payable > 0) next = 'PAID';
  else if (paid > 0.005) next = 'PARTIALLY_PAID';
  else if (inv.status === 'PAID' || inv.status === 'PARTIALLY_PAID') next = inv.direction === 'SJVN_TO_BUYER' ? 'SENT' : 'APPROVED';
  if (next !== inv.status) db.prepare(`UPDATE invoices SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(next, invoiceId);
}

/**
 * An LPS bill drafted for a late payment has been approved: the surcharge moves
 * off the paid bill onto it, with whatever of it was already received.
 */
export function onLpsBillApproved(lpsBill) {
  if (!String(lpsBill?.invoice_no || '').startsWith('LPS-')) return;
  let lines;
  try { lines = JSON.parse(lpsBill.invoice_breakdown_json || '[]'); } catch { return; }
  let changed = false;
  db.transaction(() => {
    for (const l of lines) {
      if (l.code !== 'LPS' || l.kind !== PAYMENT_KIND || l.moved) continue;
      const src = db.prepare('SELECT * FROM invoices WHERE id = ?').get(l.source_invoice_id);
      if (!src) continue;
      const f = money(Math.min(Number(l.value) || 0, Number(src.lps) || 0));
      db.prepare(`UPDATE invoices SET lps = MAX(0, COALESCE(lps, 0) - ?), lps_invoiced = COALESCE(lps_invoiced, 0) + ?, updated_at = datetime('now') WHERE id = ?`)
        .run(f, f, src.id);
      // Surcharge already received on the paid bill moves with it.
      let left = f;
      const pays = db.prepare(`SELECT * FROM payments WHERE invoice_id = ? AND COALESCE(lps_component, 0) > 0 ORDER BY (id = ?) DESC, payment_date`)
        .all(src.id, l.payment_id || '');
      for (const p of pays) {
        if (left < 0.005) break;
        const part = money(Math.min(left, Number(p.lps_component) || 0));
        if (part < 0.005) continue;
        if (Math.abs(part - Number(p.amount)) < 0.005 && !(Number(p.deduction) > 0)) {
          db.prepare('UPDATE payments SET invoice_id = ? WHERE id = ?').run(lpsBill.id, p.id);
        } else {
          db.prepare('UPDATE payments SET amount = amount - ?, lps_component = lps_component - ? WHERE id = ?').run(part, part, p.id);
          db.prepare(`INSERT INTO payments (id, invoice_id, amount, payment_date, mode, reference, deduction, lps_component, remarks)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(newId('PAY'), lpsBill.id, part, p.payment_date, p.mode, p.reference, part,
            `Surcharge received with the payment on ${src.invoice_no}`);
        }
        left = money(left - part);
      }
      l.moved = true;
      l.moved_amount = f;
      changed = true;
      settleStatus(src.id);
    }
    if (changed) {
      db.prepare(`UPDATE invoices SET invoice_breakdown_json = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(lines), lpsBill.id);
      settleStatus(lpsBill.id);
    }
  })();
}

/** LPS relief notes (below) on `lpsBillId` for `sourceId`, in the given statuses. */
function reliefOn(lpsBillId, sourceId, statuses) {
  return db.prepare(`
    SELECT COALESCE(SUM(amount), 0) s FROM debit_credit_notes
    WHERE source_kind = 'LPS_RELIEF' AND invoice_id = ? AND source_ref LIKE ? AND status IN (${statuses.map(() => '?').join(',')})
  `).get(lpsBillId, `${sourceId}:%`, ...statuses).s;
}

/** Cancelling an LPS bill gives its surcharge back to the bills it was on. */
export function releaseLpsBill(inv) {
  if (!String(inv?.invoice_no || '').startsWith('LPS-')) return;
  for (const l of lpsLines(inv)) {
    // A late payment's LPS bill: until approved the surcharge never left the
    // paid bill; once moved, cancelling puts it back there.
    if (l.kind === PAYMENT_KIND) {
      const back = l.moved ? money(Number(l.moved_amount ?? l.value) || 0) : 0;
      if (back > 0) {
        db.prepare(`UPDATE invoices SET lps = COALESCE(lps, 0) + ?, lps_invoiced = MAX(0, COALESCE(lps_invoiced, 0) - ?) WHERE id = ?`)
          .run(back, back, l.source_invoice_id);
      }
      continue;
    }
    // What an issued relief note already took back is not given back twice.
    const back = money((Number(l.value) || 0) - reliefOn(inv.id, l.source_invoice_id, ['ISSUED', 'SETTLED']));
    if (back > 0) db.prepare('UPDATE invoices SET lps_invoiced = MAX(0, COALESCE(lps_invoiced, 0) - ?) WHERE id = ?').run(back, l.source_invoice_id);
  }
  db.prepare(`UPDATE debit_credit_notes SET status = 'CANCELLED', cancel_reason = ?, updated_at = datetime('now')
    WHERE source_kind = 'LPS_RELIEF' AND invoice_id = ? AND status = 'DRAFT'`).run(`${inv.invoice_no} was cancelled`, inv.id);
}

// An LPS bill a credit note can be raised on: one that has gone to the buyer.
const LPS_BILL_ISSUED = ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'DISPUTED'];

/**
 * Surcharge an LPS bill demanded that a later credit shows was never owed
 * (17-Nov-2026).
 *
 * A credit that counts from the due date (a revised REA, a dispute the buyer
 * won) lowers what a bill has earned back to its due date. The surcharge kept
 * on the bill itself is worked again (rerollFrozenLps); the part already
 * demanded on a separate LPS bill is not the bill's to change, since an issued
 * bill is corrected only by a note (CGST s.34). So the platform works out how
 * much the LPS bills over-demanded and drafts a credit note on them, newest
 * first, for a checker to approve. It never takes back more than those bills
 * charged for this bill, and a second credit drafts only what the first did not.
 *
 * The note's source_ref is "<source bill id>:<the note that caused it>".
 * Approving it lowers the source bill's lps_invoiced (routes/notes.js), so the
 * next month's LPS bill reckons from what is really still demanded.
 */
export function draftLpsRelief(sourceInvoiceId, { trigger = null } = {}) {
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(sourceInvoiceId);
  const apart = Number(inv?.lps_invoiced) || 0;
  if (!(apart > 0)) return [];
  const bills = db.prepare(`
    SELECT * FROM invoices WHERE contract_id = ? AND invoice_no LIKE 'LPS-%' AND status <> 'CANCELLED'
    ORDER BY billing_period DESC, created_at DESC
  `).all(inv.contract_id).map((b) => ({
    ...b, line: money(lpsLines(b).filter((l) => l.source_invoice_id === inv.id).reduce((t, l) => t + (Number(l.value) || 0), 0)),
  })).filter((b) => b.line > 0);
  if (!bills.length) return [];

  // What the surcharge comes to, worked again, as of the last day anything was
  // demanded on it: the latest LPS bill's month end, or the bill's last payment.
  const lastPaid = db.prepare(`SELECT MAX(payment_date) d FROM payments WHERE invoice_id = ? AND COALESCE(mode, '') <> 'CREDIT_NOTE'`).get(inv.id).d;
  const asOf = new Date(Math.max(...bills.map((b) => monthEnd(b.billing_period).getTime()), lastPaid ? Date.parse(`${lastPaid}T18:29:59Z`) : 0));
  const worked = invoiceLpsAsOf(inv, asOf);
  const owed = Number(worked.lps_accrued_total ?? worked.lps) || 0;
  // Relief already drafted and waiting has not yet come off lps_invoiced.
  const waiting = bills.reduce((t, b) => t + reliefOn(b.id, inv.id, ['DRAFT']), 0);
  let excess = money(Math.min(apart - waiting, (Number(inv.lps) || 0) + apart - waiting - owed));
  if (excess < 1) return [];

  const drafted = [];
  for (const b of bills) {
    if (excess < 1) break;
    const room = money(b.line - reliefOn(b.id, inv.id, ['DRAFT', 'ISSUED', 'SETTLED']));
    if (!LPS_BILL_ISSUED.includes(b.status) || room < 1) continue;
    const take = money(Math.min(excess, room));
    drafted.push(draftNote({
      noteType: 'CREDIT', invoice: b, amount: take, reasonCode: 'LPS', user: { name: 'system' },
      sourceKind: 'LPS_RELIEF', sourceRef: `${inv.id}:${trigger?.id || ''}`,
      reason: `Surcharge on ${inv.invoice_no} that ${trigger?.note_no || 'a credit'} shows was never owed — ${b.invoice_no} demanded it to ${asOf.toISOString().slice(0, 10)}`,
    }));
    excess = money(excess - take);
  }
  // An LPS bill still in approval is corrected by rejecting it and raising it again.
  if (excess >= 1) {
    const held = bills.filter((b) => !LPS_BILL_ISSUED.includes(b.status)).map((b) => b.invoice_no);
    if (held.length) {
      pushNotification({
        role: 'FINANCE_USER', type: 'LPS_BILL_OVERSTATED',
        message: `${held.join(', ')} demands ₹${excess.toLocaleString('en-IN')} of surcharge on ${inv.invoice_no} that is no longer owed. Reject it and raise the month's LPS bill again.`,
      });
    }
  }
  return drafted;
}
