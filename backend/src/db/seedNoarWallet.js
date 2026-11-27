import db from './index.js';

// ── NOAR wallet (Open Access charges) ──
// Same additive/idempotent contract as the market block: fixed ids +
// INSERT OR IGNORE, so an existing platform.db picks up the ledger without a
// destructive reseed. Balances are recomputed after insert so the running
// column is right regardless of insertion order.

// Days back from today → keeps the ledger "recent" whenever the demo is reseeded.
export const NOAR_TXNS = [
  { d: 112, type: 'RECHARGE', amount: 2500000, payee: 'Grid India', ref: 'NEFT/NOAR/RCH/0001', notes: 'Opening NOAR wallet recharge for Q1 open-access scheduling' },
  { d: 106, type: 'CHARGE', amount: 145000, cat: 'APPLICATION', payee: 'CTUIL', ref: 'CTUIL/OA-APP/2026/0412', notes: 'Long-term open access application processing fee' },
  { d: 99, type: 'CHARGE', amount: 612500, cat: 'ISTS', payee: 'CTUIL', ref: 'CTUIL/ISTS/2026/03', notes: 'ISTS transmission charges — March scheduling' },
  { d: 96, type: 'CHARGE', amount: 88400, cat: 'RLDC', payee: 'RLDC', ref: 'NRLDC/OPCHG/2026/03', notes: 'NRLDC operating charges — March' },
  { d: 88, type: 'CHARGE', amount: 42000, cat: 'OTHER', payee: 'NLDC', ref: 'NLDC/REA/2026/03', notes: 'NLDC application & data access charges' },
  { d: 80, type: 'RECHARGE', amount: 1500000, payee: 'Grid India', ref: 'NEFT/NOAR/RCH/0002', notes: 'Top-up ahead of April bilateral schedules' },
  { d: 74, type: 'CHARGE', amount: 655800, cat: 'ISTS', payee: 'CTUIL', ref: 'CTUIL/ISTS/2026/04', notes: 'ISTS transmission charges — April scheduling' },
  { d: 71, type: 'CHARGE', amount: 91200, cat: 'RLDC', payee: 'RLDC', ref: 'NRLDC/OPCHG/2026/04', notes: 'NRLDC operating charges — April' },
  { d: 64, type: 'CHARGE', amount: 126000, cat: 'APPLICATION', payee: 'CTUIL', ref: 'CTUIL/OA-APP/2026/0518', notes: 'Short-term open access application — bilateral corridor' },
  { d: 58, type: 'CHARGE', amount: 38500, cat: 'OTHER', payee: 'Grid India', ref: 'GI/MISC/2026/05', notes: 'Metering & communication compliance charges' },
  { d: 52, type: 'RECHARGE', amount: 1200000, payee: 'Grid India', ref: 'NEFT/NOAR/RCH/0003', notes: 'Wallet top-up — May cycle' },
  { d: 46, type: 'CHARGE', amount: 701300, cat: 'ISTS', payee: 'CTUIL', ref: 'CTUIL/ISTS/2026/05', notes: 'ISTS transmission charges — May scheduling' },
  { d: 43, type: 'CHARGE', amount: 96700, cat: 'RLDC', payee: 'RLDC', ref: 'NRLDC/OPCHG/2026/05', notes: 'NRLDC operating charges — May' },
  { d: 36, type: 'CHARGE', amount: 54000, cat: 'OTHER', payee: 'NLDC', ref: 'NLDC/REA/2026/05', notes: 'Deviation account & REA data charges' },
  { d: 30, type: 'RECHARGE', amount: 1800000, payee: 'Grid India', ref: 'NEFT/NOAR/RCH/0004', notes: 'Pre-monsoon top-up for June/July corridors' },
  { d: 24, type: 'CHARGE', amount: 668900, cat: 'ISTS', payee: 'CTUIL', ref: 'CTUIL/ISTS/2026/06', notes: 'ISTS transmission charges — June scheduling' },
  { d: 21, type: 'CHARGE', amount: 89500, cat: 'RLDC', payee: 'RLDC', ref: 'NRLDC/OPCHG/2026/06', notes: 'NRLDC operating charges — June' },
  { d: 15, type: 'CHARGE', amount: 132400, cat: 'APPLICATION', payee: 'CTUIL', ref: 'CTUIL/OA-APP/2026/0701', notes: 'Open access application — July short-term corridor' },
  { d: 9, type: 'CHARGE', amount: 47800, cat: 'OTHER', payee: 'Grid India', ref: 'GI/MISC/2026/07', notes: 'Registry & scheduling portal charges' },
  { d: 4, type: 'RECHARGE', amount: 900000, payee: 'Grid India', ref: 'NEFT/NOAR/RCH/0005', notes: 'Interim top-up pending July ISTS bill' },
];

/**
 * The lowest the wallet stands on any day, walking entries in date order
 * ({ date, type, amount }). The NOAR wallet is prepaid, and the desk refuses a
 * charge that overdraws any day (routes/noar.js); the seed has to keep the
 * same rule, or the screen opens on a ledger the desk could never have booked.
 */
export function lowestBalance(entries) {
  const sorted = [...entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let running = 0;
  let low = 0;
  let on = null;
  for (const e of sorted) {
    running += e.type === 'RECHARGE' ? Number(e.amount) : -Number(e.amount);
    if (running < low) { low = running; on = e.date; }
  }
  return { low: Math.round(low * 100) / 100, on, closing: Math.round(running * 100) / 100 };
}

export function seedNoarWallet() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO noar_wallet_txns
      (id, txn_no, txn_type, category, amount, balance_after, payee, reference, txn_date, notes, created_by)
    VALUES (@id, @txn_no, @txn_type, @category, @amount, 0, @payee, @reference, @txn_date, @notes, 'Trading Ops')
  `);

  const dateFor = (daysBack) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - daysBack);
    return d.toISOString().slice(0, 10);
  };

  db.transaction(() => {
    NOAR_TXNS.forEach((t, i) => {
      insert.run({
        id: `NOAR-SEED-${String(i + 1).padStart(3, '0')}`,
        // Own numbering namespace — `NOAR/nnnnn` is reserved for txns booked
        // through the API, and txn_no is UNIQUE, so a clash here would silently
        // drop the seeded row.
        txn_no: `NOAR/SEED/${String(i + 1).padStart(4, '0')}`,
        txn_type: t.type,
        category: t.type === 'CHARGE' ? t.cat : null,
        amount: t.amount,
        payee: t.payee,
        reference: t.ref,
        txn_date: dateFor(t.d),
        notes: t.notes,
      });
    });

    // Rebuild the running balance in strict date order (matches the API's own
    // recompute, so seeded and user-entered rows stay consistent).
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
  })();

  const ledger = db.prepare('SELECT txn_date AS date, txn_type AS type, amount FROM noar_wallet_txns').all();
  const { low, on } = lowestBalance(ledger);
  if (low < 0) console.warn(`NOAR wallet ledger is overdrawn by ₹${-low} on ${on}: fix the entries, the desk would have refused them.`);

  const bal = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN txn_type='RECHARGE' THEN amount ELSE -amount END), 0) b
    FROM noar_wallet_txns
  `).get().b;
  console.log('NOAR wallet seeded:', {
    txns: db.prepare('SELECT COUNT(*) c FROM noar_wallet_txns').get().c,
    balance: Math.round(bal),
  });
}

