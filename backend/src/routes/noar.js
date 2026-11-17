import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';
import { dispatch } from '../services/notificationService.js';

const router = Router();
router.use(requireAuth);

const READ = [...new Set([...ROLE_GROUPS.TRADING_ALL, 'COMPLIANCE_AUDITOR'])];
const WRITE = ROLE_GROUPS.TRADING_WRITE;

const TYPES = ['RECHARGE', 'CHARGE'];
const CATEGORIES = ['ISTS', 'RLDC', 'APPLICATION', 'OTHER'];
// Who the money goes to: the wallet is held with Grid India (NLDC), and the
// charges it pays are CTUIL's transmission and the RLDCs' operating charges.
const PAYEES = ['Grid India', 'CTUIL', 'NLDC', 'RLDC'];
// Below this the wallet can no longer absorb a typical monthly ISTS bill, so
// PT & BD need to raise a recharge request before the next scheduling window.
const LOW_BALANCE_THRESHOLD = 500000;

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const paise = (v) => Math.round(Number(v) * 100);

/**
 * Rewrite `balance_after` for every row in strict chronological order.
 *
 * The running balance can't be derived from "the last row inserted" because a
 * back-dated charge (common — Grid India bills arrive late) lands in the middle
 * of the ledger. Any write recomputes the whole chain so the column always
 * reflects the balance as of that transaction's own date.
 */
function recomputeBalances() {
  const rows = db.prepare(`
    SELECT id, txn_type, amount FROM noar_wallet_txns
    ORDER BY txn_date ASC, created_at ASC, id ASC
  `).all();
  const upd = db.prepare('UPDATE noar_wallet_txns SET balance_after = ? WHERE id = ?');
  let running = 0;
  for (const r of rows) {
    running += r.txn_type === 'RECHARGE' ? Number(r.amount) : -Number(r.amount);
    upd.run(Math.round(running * 100) / 100, r.id);
  }
  return running;
}

/**
 * Next `NOAR/nnnnn`. Derived from the highest existing number rather than a row
 * count, because txn_no is UNIQUE and deleting a row would otherwise hand out a
 * number that is already taken. Non-numeric suffixes (seeded `NOAR/SEED/nnnn`)
 * cast to 0 and are ignored.
 */
function nextTxnNo() {
  const row = db.prepare(`
    SELECT MAX(CAST(substr(txn_no, 6) AS INTEGER)) m
    FROM noar_wallet_txns WHERE txn_no LIKE 'NOAR/%'
  `).get();
  return `NOAR/${String((row?.m || 0) + 1).padStart(5, '0')}`;
}

/** Closing balance = recharges − charges across the whole ledger. */
function currentBalance() {
  const row = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN txn_type='RECHARGE' THEN amount ELSE -amount END), 0) bal
    FROM noar_wallet_txns
  `).get();
  return Number(row.bal) || 0;
}

/**
 * The ledger with each row's balance as of its own date, worked out on read.
 * The stored balance_after is only as fresh as the last write, and a row loaded
 * any other way (a seed, an import) left it stale.
 */
const LEDGER_SQL = `
  SELECT t.*, ROUND(SUM(CASE WHEN txn_type = 'RECHARGE' THEN amount ELSE -amount END)
    OVER (ORDER BY txn_date, created_at, id ROWS UNBOUNDED PRECEDING), 2) AS running_balance
  FROM noar_wallet_txns t`;

/**
 * The lowest the balance would reach, from `date` onwards, if `delta` were
 * booked on that date after the entries already on it. A back-dated charge
 * lands mid-ledger, so the balance today is not enough: the wallet must never
 * have been overdrawn on any day after it either.
 */
function lowestBalanceFrom(date, delta) {
  const rows = db.prepare(`SELECT txn_date, running_balance FROM (${LEDGER_SQL}) ORDER BY txn_date, created_at, id`).all();
  const before = rows.filter((r) => r.txn_date <= date);
  let low = (before.length ? before[before.length - 1].running_balance : 0) + delta;
  let lowOn = date;
  for (const r of rows.filter((x) => x.txn_date > date)) {
    if (r.running_balance + delta < low) { low = r.running_balance + delta; lowOn = r.txn_date; }
  }
  return { low: Math.round(low * 100) / 100, lowOn };
}

function withRefs(row) {
  if (!row) return row;
  let bilateral_ref = null;
  if (row.bilateral_id) {
    const b = db.prepare('SELECT counterparty, loi_contract_ref FROM bilateral_transactions WHERE id = ?').get(row.bilateral_id);
    if (b) bilateral_ref = b.loi_contract_ref || b.counterparty;
  }
  const reversed_by = db.prepare('SELECT txn_no FROM noar_wallet_txns WHERE reverses_txn_id = ?').get(row.id)?.txn_no || null;
  const out = { ...row, bilateral_ref, reversed_by };
  if (row.running_balance != null) { out.balance_after = row.running_balance; delete out.running_balance; }
  return out;
}

router.get('/', requireRole(...READ), (req, res) => {
  const { txn_type, category, payee, start_date, end_date } = req.query;
  if (txn_type && !TYPES.includes(txn_type)) return res.status(400).json({ error: `txn_type must be one of: ${TYPES.join(', ')}` });
  if (category && !CATEGORIES.includes(category)) return res.status(400).json({ error: `category must be one of: ${CATEGORIES.join(', ')}` });
  if (start_date && !isCalendarDate(start_date)) return res.status(400).json({ error: 'start_date must be a date (YYYY-MM-DD)' });
  if (end_date && !isCalendarDate(end_date)) return res.status(400).json({ error: 'end_date must be a date (YYYY-MM-DD)' });
  if (start_date && end_date && end_date < start_date) return res.status(400).json({ error: 'end_date is before start_date' });
  // The balance is worked out over the whole ledger first, so a filtered list
  // still shows each row's true balance rather than one over the rows shown.
  let sql = `SELECT * FROM (${LEDGER_SQL}) WHERE 1=1`;
  const params = [];
  if (txn_type) { sql += ' AND txn_type = ?'; params.push(txn_type); }
  if (category) { sql += ' AND category = ?'; params.push(category); }
  if (payee) { sql += ' AND payee = ?'; params.push(payee); }
  if (start_date) { sql += ' AND txn_date >= ?'; params.push(start_date); }
  if (end_date) { sql += ' AND txn_date <= ?'; params.push(end_date); }
  sql += ' ORDER BY txn_date DESC, created_at DESC, id DESC';
  res.json(db.prepare(sql).all(...params).map(withRefs));
});

/** The fixed lists the form offers, so it never drifts from what the API accepts. */
router.get('/meta', requireRole(...READ), (_req, res) => {
  res.json({ types: TYPES, categories: CATEGORIES, payees: PAYEES, low_balance_threshold: LOW_BALANCE_THRESHOLD, today: istToday() });
});

router.get('/summary', requireRole(...READ), (req, res) => {
  const totRecharge = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM noar_wallet_txns WHERE txn_type='RECHARGE'").get().s;
  const totCharge = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM noar_wallet_txns WHERE txn_type='CHARGE'").get().s;
  const byCat = db.prepare("SELECT category, COALESCE(SUM(amount),0) s FROM noar_wallet_txns WHERE txn_type='CHARGE' GROUP BY category").all();
  const cat = {};
  byCat.forEach((r) => { cat[r.category || 'OTHER'] = Math.round(r.s); });

  const counts = db.prepare(`
    SELECT COUNT(*) total,
           COALESCE(SUM(CASE WHEN txn_type='RECHARGE' THEN 1 ELSE 0 END), 0) recharges,
           COALESCE(SUM(CASE WHEN txn_type='CHARGE' THEN 1 ELSE 0 END), 0) charges
    FROM noar_wallet_txns
  `).get();
  const last = db.prepare('SELECT txn_date, txn_type, amount FROM noar_wallet_txns ORDER BY txn_date DESC, created_at DESC LIMIT 1').get();
  const balance = Math.round(currentBalance());

  // Burn rate over the last 90 days tells PT & BD roughly how long the wallet lasts.
  const burn = db.prepare(`
    SELECT COALESCE(SUM(amount),0) s FROM noar_wallet_txns
    WHERE txn_type='CHARGE' AND txn_date >= date(?, '-90 day')
  `).get(istToday()).s;
  const monthlyBurn = Math.round(burn / 3);

  res.json({
    balance,
    total_recharged: Math.round(totRecharge),
    total_charges: Math.round(totCharge),
    charges_by_category: cat,
    txn_count: counts.total,
    recharge_count: counts.recharges,
    charge_count: counts.charges,
    last_txn_date: last?.txn_date || null,
    low_balance_threshold: LOW_BALANCE_THRESHOLD,
    is_low_balance: balance < LOW_BALANCE_THRESHOLD,
    monthly_burn: monthlyBurn,
    months_of_cover: monthlyBurn > 0 ? Math.round((balance / monthlyBurn) * 10) / 10 : null,
  });
});

/** Month-wise recharge vs charge with the closing balance carried forward. */
router.get('/trend', requireRole(...READ), (req, res) => {
  const rows = db.prepare(`
    SELECT substr(txn_date, 1, 7) month,
           COALESCE(SUM(CASE WHEN txn_type='RECHARGE' THEN amount ELSE 0 END), 0) recharge,
           COALESCE(SUM(CASE WHEN txn_type='CHARGE' THEN amount ELSE 0 END), 0) charge
    FROM noar_wallet_txns
    GROUP BY month
    ORDER BY month ASC
  `).all();
  let running = 0;
  res.json(rows.map((r) => {
    running += Number(r.recharge) - Number(r.charge);
    return {
      month: r.month,
      recharge: Math.round(r.recharge),
      charge: Math.round(r.charge),
      closing_balance: Math.round(running),
    };
  }));
});

router.get('/:id', requireRole(...READ), (req, res) => {
  const row = db.prepare(`SELECT * FROM (${LEDGER_SQL}) WHERE id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Transaction not found' });
  res.json(withRefs(row));
});

router.post('/', requireRole(...WRITE), (req, res) => {
  const b = req.body || {};
  // Every problem at once, so the form can list them together.
  const problems = [];
  const txn_type = b.txn_type;
  if (!TYPES.includes(txn_type)) problems.push(`Type must be one of: ${TYPES.join(', ')}`);
  const amount = Number(b.amount);
  if (b.amount === '' || b.amount == null || !Number.isFinite(amount) || amount <= 0) problems.push('Amount must be more than ₹0');
  else if (Math.abs(paise(amount) - amount * 100) > 1e-6) problems.push('Amount cannot have more than two decimal places (paise)');
  if (!isCalendarDate(b.txn_date)) problems.push('Date must be a real date (YYYY-MM-DD)');
  else if (b.txn_date > istToday()) problems.push(`Date ${b.txn_date} is in the future. Book an entry once the money has moved.`);
  const payee = typeof b.payee === 'string' ? b.payee.trim() : '';
  if (!PAYEES.includes(payee)) problems.push(`Payee must be one of: ${PAYEES.join(', ')}`);
  const reference = typeof b.reference === 'string' ? b.reference.trim() : '';
  // A recharge is a bank transfer, and its UTR is what ties it to Grid India's statement.
  if (txn_type === 'RECHARGE' && !reference) problems.push('Reference (the UTR of the transfer) is required for a recharge');
  if (reference.length > 60) problems.push('Reference is longer than 60 characters');
  const category = txn_type === 'CHARGE' ? b.category : null;
  if (txn_type === 'CHARGE' && !CATEGORIES.includes(category)) problems.push(`Category must be one of: ${CATEGORIES.join(', ')}`);
  if (b.bilateral_id && !db.prepare('SELECT id FROM bilateral_transactions WHERE id = ?').get(b.bilateral_id)) {
    problems.push('The linked deal does not exist');
  }
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  // The same UTR or bill booked twice is the same money counted twice.
  if (reference) {
    const dup = db.prepare(`
      SELECT t.txn_no FROM noar_wallet_txns t
      WHERE t.txn_type = ? AND UPPER(TRIM(t.reference)) = UPPER(?) AND t.reverses_txn_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM noar_wallet_txns r WHERE r.reverses_txn_id = t.id)
    `).get(txn_type, reference);
    if (dup) return res.status(409).json({ error: `Reference ${reference} is already booked as ${dup.txn_no}. Reverse that entry first if it was wrong.` });
  }

  const bal = currentBalance();
  if (txn_type === 'CHARGE') {
    const { low, lowOn } = lowestBalanceFrom(b.txn_date, -amount);
    if (low < 0) {
      return res.status(400).json({
        error: `This charge would leave the NOAR wallet overdrawn by ₹${Math.abs(low).toLocaleString('en-IN')} on ${lowOn}. Book the recharge that paid for it first.`,
      });
    }
  }

  const id = newId('NOAR');
  db.transaction(() => {
    db.prepare(`
      INSERT INTO noar_wallet_txns (id, txn_no, txn_type, category, amount, balance_after, payee, reference,
        txn_date, notes, bilateral_id, client_id, created_by)
      VALUES (@id, @txn_no, @txn_type, @category, @amount, 0, @payee, @reference,
        @txn_date, @notes, @bilateral_id, @client_id, @created_by)
    `).run({
      id,
      txn_no: nextTxnNo(),
      txn_type,
      category,
      amount,
      payee,
      reference: reference || null,
      txn_date: b.txn_date,
      notes: typeof b.notes === 'string' && b.notes.trim() ? b.notes.trim().slice(0, 500) : null,
      bilateral_id: b.bilateral_id || null,
      client_id: b.client_id || null,
      created_by: req.user.name,
    });
    recomputeBalances();
  })();

  logAudit({ req, user: req.user, action: txn_type, module: 'TRADING', entityType: 'noar_wallet', entityId: id, details: b });

  // A charge that drops the wallet below the recharge threshold alerts the desk.
  // Only when this charge crossed the line (was above before, below now), so a
  // series of small charges below threshold does not re-alert on every one.
  if (txn_type === 'CHARGE') {
    const balNow = currentBalance();
    if (balNow < LOW_BALANCE_THRESHOLD && bal >= LOW_BALANCE_THRESHOLD) {
      dispatch({
        event: 'NOAR_WALLET_LOW', role: 'TRADING_USER',
        subject: 'NOAR wallet balance low',
        message: `SJVN: NOAR wallet balance is Rs ${Math.round(balNow).toLocaleString('en-IN')}, below the Rs ${LOW_BALANCE_THRESHOLD.toLocaleString('en-IN')} threshold. Recharge before the next open-access charge.`,
      }).catch((err) => console.error('[NOTIFY] NOAR_WALLET_LOW failed', err.message));
    }
  }

  res.status(201).json(withRefs(db.prepare(`SELECT * FROM (${LEDGER_SQL}) WHERE id = ?`).get(id)));
});

/**
 * Reverse a wrongly-keyed transaction by posting the opposing entry.
 *
 * The original row stays. A wallet ledger that can have entries removed cannot
 * be reconciled against Grid India's statement afterwards — the balance would
 * be right while the history silently disagreed.
 */
router.post('/:id/reverse', requireRole(...WRITE), (req, res) => {
  const row = db.prepare('SELECT * FROM noar_wallet_txns WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Transaction not found' });
  if (row.reverses_txn_id) return res.status(400).json({ error: 'A reversal cannot itself be reversed' });

  const already = db.prepare('SELECT txn_no FROM noar_wallet_txns WHERE reverses_txn_id = ?').get(row.id);
  if (already) return res.status(409).json({ error: `Already reversed by ${already.txn_no}` });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 3) return res.status(400).json({ error: 'Say why the entry is being reversed' });

  // Reversing a recharge withdraws money that later charges may have spent.
  const opposite = row.txn_type === 'RECHARGE' ? 'CHARGE' : 'RECHARGE';
  if (opposite === 'CHARGE' && currentBalance() - Number(row.amount) < 0) {
    return res.status(400).json({ error: 'Reversing this recharge would leave the wallet overdrawn. Reverse the dependent charges first.' });
  }

  const id = newId('NOAR');
  db.transaction(() => {
    db.prepare(`
      INSERT INTO noar_wallet_txns (id, txn_no, txn_type, category, amount, balance_after, payee, reference,
        txn_date, notes, bilateral_id, client_id, created_by, reverses_txn_id)
      VALUES (@id, @txn_no, @txn_type, @category, @amount, 0, @payee, @reference,
        @txn_date, @notes, @bilateral_id, @client_id, @created_by, @reverses_txn_id)
    `).run({
      id,
      txn_no: nextTxnNo(),
      txn_type: opposite,
      // CHARGE rows carry a category; a reversal of a recharge is booked to OTHER.
      category: opposite === 'CHARGE' ? (row.category || 'OTHER') : null,
      amount: Number(row.amount),
      payee: row.payee || null,
      reference: row.reference || null,
      // Booked today, and never before the entry it undoes.
      txn_date: row.txn_date > istToday() ? row.txn_date : istToday(),
      notes: `Reversal of ${row.txn_no} — ${reason.slice(0, 500)}`,
      bilateral_id: row.bilateral_id || null,
      client_id: row.client_id || null,
      created_by: req.user.name,
      reverses_txn_id: row.id,
    });
    recomputeBalances();
  })();

  logAudit({ req, user: req.user, action: 'REVERSE', module: 'TRADING', entityType: 'noar_wallet', entityId: row.id, details: { reversal_id: id, reason } });
  res.status(201).json({ ok: true, reversal: withRefs(db.prepare(`SELECT * FROM (${LEDGER_SQL}) WHERE id = ?`).get(id)), balance: Math.round(currentBalance()) });
});

export default router;
