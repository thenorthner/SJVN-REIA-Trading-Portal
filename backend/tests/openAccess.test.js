import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { newId } from '../src/util.js';
import { tokenFor, auth } from './helpers/reia.js';
import { seedRateMaster } from '../src/services/rateMaster.js';
import { seedDsmSlabs } from '../src/services/dsmCharges.js';

// The Open Access menu: NOAR wallet, rate master, DSM slabs, the OA charge
// calculator and reconciliation, and the NOAR registry pull. What an
// end-to-end run on 4-Nov-2026 found each one accepting, and what it does now.

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
let trader, viewer;

beforeEach(() => {
  trader = tokenFor('TRADING_USER');
  viewer = tokenFor('MANAGEMENT');
});

const post = (path, body, who = trader) => request(app).post(path).set(auth(who)).send(body);
const get = (path, who = trader) => request(app).get(path).set(auth(who));

describe('NOAR wallet', () => {
  beforeEach(() => { db.prepare('DELETE FROM noar_wallet_txns').run(); });

  const recharge = (over = {}) => post('/api/noar', {
    txn_type: 'RECHARGE', amount: 100000, txn_date: '2026-09-01', payee: 'Grid India', reference: `UTR${Math.random()}`, ...over,
  });
  const charge = (over = {}) => post('/api/noar', {
    txn_type: 'CHARGE', category: 'ISTS', amount: 40000, txn_date: '2026-09-05', payee: 'CTUIL', ...over,
  });

  it('refuses what it used to book: an unknown type, an impossible or future date, an unlisted payee, part of a paisa', async () => {
    for (const bad of [
      { txn_type: 'FOO' }, { txn_date: '2026-02-30' }, { txn_date: '2099-01-01' },
      { payee: 'Random Co' }, { amount: 100.555 }, { amount: -5 },
    ]) {
      const r = await recharge(bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM noar_wallet_txns').get().n).toBe(0);
  });

  it('lists every problem at once', async () => {
    const r = await post('/api/noar', { txn_type: 'RECHARGE', amount: '', txn_date: 'x', payee: '' });
    expect(r.status).toBe(400);
    expect(r.body.problems.length).toBeGreaterThanOrEqual(4);
  });

  it('needs the UTR of a recharge, and will not book the same UTR twice until the first is reversed', async () => {
    expect((await recharge({ reference: '' })).status).toBe(400);
    const first = await recharge({ reference: 'SBIN000111' });
    expect(first.status).toBe(201);
    const again = await recharge({ reference: 'sbin000111 ' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(first.body.txn_no);
    await post(`/api/noar/${first.body.id}/reverse`, { reason: 'Keyed twice' });
    expect((await recharge({ reference: 'SBIN000111' })).status).toBe(201);
  });

  it('refuses a back-dated charge that would have overdrawn the wallet on a later day', async () => {
    await recharge({ amount: 50000, txn_date: '2026-09-01' });
    await charge({ amount: 45000, txn_date: '2026-09-10' });
    await recharge({ amount: 200000, txn_date: '2026-09-20' });
    // ₹2,05,000 is there today, but on 10-Sep only ₹5,000 was left.
    const r = await charge({ amount: 30000, txn_date: '2026-09-05' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/overdrawn by ₹25,000 on 2026-09-10/);
    expect((await charge({ amount: 30000, txn_date: '2026-09-21' })).status).toBe(201);
  });

  it('works each balance out on read, so a stale stored balance never shows', async () => {
    await recharge({ amount: 1000, txn_date: '2026-09-01' });
    db.prepare('UPDATE noar_wallet_txns SET balance_after = 5348600').run();
    const rows = (await get('/api/noar')).body;
    expect(rows[0].balance_after).toBe(1000);
  });

  it('needs a reason to reverse, and never dates the reversal before the entry it undoes', async () => {
    const r = await recharge({ amount: 1000, txn_date: '2026-09-01' });
    expect((await post(`/api/noar/${r.body.id}/reverse`, {})).status).toBe(400);
    const rev = await post(`/api/noar/${r.body.id}/reverse`, { reason: 'Wrong account' });
    expect(rev.status).toBe(201);
    expect(rev.body.reversal.txn_date).toBe(istToday());
    expect(rev.body.reversal.notes).toMatch(/Wrong account/);
    const listed = (await get('/api/noar')).body.find((x) => x.id === r.body.id);
    expect(listed.reversed_by).toBe(rev.body.reversal.txn_no);
  });

  it('is booked by the desk only', async () => {
    const r = await post('/api/noar', { txn_type: 'RECHARGE', amount: 1, txn_date: '2026-09-01', payee: 'Grid India', reference: 'U1' }, viewer);
    expect(r.status).toBe(403);
  });
});

describe('rate master', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM rate_master').run();
    seedRateMaster();
    db.prepare(`INSERT INTO rate_master (id, rate_category, charge_name, region, rate_value, unit, effective_from, is_active)
      VALUES ('R-NR', 'ISTS', 'ISTS', 'NR', 508.92, 'Rs/MWh', '2026-04-01', 1), ('R-WR', 'ISTS', 'ISTS', 'WR', 390.12, 'Rs/MWh', '2026-04-01', 1)`).run();
  });
  const series = (name, region) => db.prepare(`
    SELECT rate_value, effective_from, effective_to, is_active FROM rate_master
    WHERE charge_name = ? AND COALESCE(region, '') = ? ORDER BY effective_from, is_active`).all(name, region);

  it('refuses a bad category, a negative rate, month 13 and an unknown basis', async () => {
    for (const bad of [
      { rate_category: 'FOO' }, { rate_value: -10 }, { effective_from: '2026-13-01' }, { unit: 'Rs/kg' },
    ]) {
      const r = await post('/api/masters/rates', { rate_category: 'STU', charge_name: 'Rajasthan STU', region: 'RAJASTHAN', rate_value: 250, unit: 'Rs/MWh', effective_from: '2026-11-01', ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('will not open a second series under a charge it already holds, but takes a new ISTS corridor', async () => {
    const dup = await post('/api/masters/rates', { rate_category: 'STU', charge_name: 'Delhi STU', rate_value: 999, unit: 'Rs/MWh', effective_from: '2026-11-01' });
    expect(dup.status).toBe(409);
    const er = await post('/api/masters/rates', { rate_category: 'ISTS', charge_name: 'ISTS', region: 'ER', rate_value: 419.01, unit: 'Rs/MWh', effective_from: '2026-04-01' });
    expect(er.status).toBe(201);
    expect(er.body.created_by).toBeTruthy();
  });

  it('refuses to revise a charge it does not hold, and asks which corridor for ISTS', async () => {
    const note = 'CERC order 1/2026';
    expect((await post('/api/masters/rates/revise', { charge_name: 'Nothing STU', rate_value: 10, effective_from: '2026-11-01', note })).status).toBe(404);
    const vague = await post('/api/masters/rates/revise', { charge_name: 'ISTS', rate_value: 400, effective_from: '2026-11-01', note });
    expect(vague.status).toBe(400);
    expect(vague.body.error).toMatch(/per region/);
    expect((await post('/api/masters/rates/revise', { charge_name: 'ISTS', region: 'NR', rate_value: 520, effective_from: '2026-11-01', note })).status).toBe(201);
    expect(series('ISTS', 'NR').map((r) => [r.rate_value, r.effective_to])).toEqual([[508.92, '2026-10-31'], [520, null]]);
    expect(series('ISTS', 'WR')).toHaveLength(1);
  });

  it('needs the order a revision comes from', async () => {
    const r = await post('/api/masters/rates/revise', { charge_name: 'Delhi STU', rate_value: 400, effective_from: '2026-11-01' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/order or circular/);
  });

  it('corrects a rate revised on the same day, keeping the old row out of force rather than inverting its window', async () => {
    const r = await post('/api/masters/rates/revise', { charge_name: 'Punjab STU', rate_value: 300, effective_from: '2023-01-01', note: 'Typo in baseline' });
    expect(r.status).toBe(201);
    const rows = series('Punjab STU', 'PUNJAB');
    expect(rows.every((x) => !x.effective_to || x.effective_to >= x.effective_from)).toBe(true);
    expect(rows.filter((x) => x.is_active).map((x) => x.rate_value)).toEqual([300]);
    expect((await get('/api/masters/rates/effective?charge=Punjab%20STU&date=2026-05-01')).body.rate_value).toBe(300);
  });

  it('slots a back-dated revision in before a later one instead of overlapping it', async () => {
    const note = 'SERC order';
    await post('/api/masters/rates/revise', { charge_name: 'Delhi STU', rate_value: 400, effective_from: '2026-06-01', note });
    await post('/api/masters/rates/revise', { charge_name: 'Delhi STU', rate_value: 390, effective_from: '2026-04-01', note });
    const active = series('Delhi STU', 'DELHI').filter((x) => x.is_active).map((x) => [x.rate_value, x.effective_from, x.effective_to]);
    expect(active).toEqual([[382.54, '2023-01-01', '2026-03-31'], [390, '2026-04-01', '2026-05-31'], [400, '2026-06-01', null]]);
  });

  it('refuses a lookup on a date that does not exist', async () => {
    expect((await get('/api/masters/rates/effective?charge=Delhi%20STU&date=abc')).status).toBe(400);
  });
});

describe('DSM slabs', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM bilateral_schedules').run();
    db.prepare('DELETE FROM dsm_charge_slabs').run();
    seedDsmSlabs();
  });
  const slab = (name) => db.prepare('SELECT * FROM dsm_charge_slabs WHERE slab_name = ?').get(name);
  const patchSlab = (id, body) => request(app).patch(`/api/masters/dsm/slabs/${id}`).set(auth(trader)).send(body);
  const BELOW = 'Over-injection, frequency below normal band';

  it('refuses a rate of "abc" instead of storing a verified slab with no rate', async () => {
    const r = await patchSlab(slab(BELOW).id, { charge_value: 'abc', is_verified: 1, source_note: 'CERC notification' });
    expect(r.status).toBe(400);
    expect(slab(BELOW).is_verified).toBe(0);
  });

  it('will not verify a rate without the notification it was checked against — the seed placeholder is not one', async () => {
    const id = slab(BELOW).id;
    expect((await patchSlab(id, { charge_value: 300, is_verified: 1 })).status).toBe(400);
    expect((await patchSlab(id, { charge_value: 300, is_verified: 1, source_note: '' })).status).toBe(400);
    expect((await patchSlab(id, { charge_value: 300, is_verified: 1, source_note: 'CERC DSM Regs 2024' })).status).toBe(200);
  });

  it('unverifies a verified rate that is changed without being verified again', async () => {
    const id = slab(BELOW).id;
    await patchSlab(id, { charge_value: 300, is_verified: 1, source_note: 'CERC DSM Regs 2024' });
    await patchSlab(id, { charge_value: 310 });
    expect(slab(BELOW)).toMatchObject({ charge_value: 310, is_verified: 0 });
  });

  it('refuses a negative rate, 120 Hz and a date of "xx"', async () => {
    expect((await patchSlab(slab(BELOW).id, { charge_value: -5 })).status).toBe(400);
    const base = { slab_name: 'Probe', deviation_side: 'OVER', charge_basis: 'FLAT', effective_from: '2026-11-01' };
    expect((await post('/api/masters/dsm/slabs', { ...base, freq_from_hz: 120 })).status).toBe(400);
    expect((await post('/api/masters/dsm/slabs', { ...base, effective_from: 'xx' })).status).toBe(400);
  });

  it('refuses a band that overlaps another from the same date, and takes it from a later one', async () => {
    const body = { slab_name: 'Under, 49.90–50.00', deviation_side: 'UNDER', charge_basis: 'FLAT', freq_from_hz: 49.9, freq_to_hz: 50.0 };
    const clash = await post('/api/masters/dsm/slabs', { ...body, effective_from: '2023-01-01' });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatch(/Under-injection, frequency/);
    expect((await post('/api/masters/dsm/slabs', { ...body, effective_from: '2026-11-01' })).status).toBe(201);
  });

  it('refuses to price a deviation of "abc" MW rather than calling it no deviation', async () => {
    const r = await post('/api/masters/dsm/preview', { deviation_mw: 'abc', frequency_hz: 49.9 });
    expect(r.status).toBe(400);
  });
});

describe('OA charge calculator and reconciliation', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM oa_charge_estimates').run();
    db.prepare('DELETE FROM rate_master').run();
    seedRateMaster();
    db.prepare(`INSERT INTO rate_master (id, rate_category, charge_name, region, rate_value, unit, effective_from, is_active)
      VALUES ('R-NR', 'ISTS', 'ISTS', 'NR', 508.92, 'Rs/MWh', '2023-01-01', 1)`).run();
  });

  it('refuses inputs it used to price: negative or "abc" MWh, 1.5 days, 30 February, a state or corridor it holds no rate for', async () => {
    for (const bad of [
      { quantum_mwh: -100 }, { quantum_mwh: 'abc' }, { days: 1.5 }, { on_date: '2026-02-30' },
      { injection_state: 'Atlantis' }, { region: 'XX' },
    ]) {
      const r = await post('/api/oa-charges/estimate', { quantum_mwh: 100, ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('prices ISTS for the corridor chosen', async () => {
    const r = await post('/api/oa-charges/estimate', { quantum_mwh: 100, region: 'NR', on_date: '2026-09-01' });
    expect(r.status).toBe(200);
    expect(r.body.line_items.find((l) => l.charge === 'ISTS').amount).toBe(50892);
  });

  it('saves an estimate only against a deal, and only when every charge was priced', async () => {
    expect((await post('/api/oa-charges/estimate/save', { quantum_mwh: 100 })).status).toBe(400);
    const tx = newId('BLT');
    db.prepare(`INSERT INTO bilateral_transactions (id, counterparty, transaction_type, oa_type, start_date, end_date, quantum_mw, tariff_per_unit)
      VALUES (?, 'Probe', 'SALE', 'STOA', '2026-09-01', '2026-09-01', 10, 4)`).run(tx);
    // No ISTS rate before 2023 — an estimate with that line missing would understate the cost.
    const gap = await post('/api/oa-charges/estimate/save', { quantum_mwh: 100, bilateral_id: tx, on_date: '2022-06-01' });
    expect(gap.status).toBe(400);
    const ok = await post('/api/oa-charges/estimate/save', { quantum_mwh: 100, bilateral_id: tx, on_date: '2026-09-01' });
    expect(ok.status).toBe(201);
    db.prepare('DELETE FROM oa_charge_estimates').run();
    db.prepare('DELETE FROM bilateral_transactions WHERE id = ?').run(tx);
  });

  it('refuses a reconciliation period that is not a period', async () => {
    expect((await get('/api/oa-charges/reconcile?from=abc')).status).toBe(400);
    expect((await get('/api/oa-charges/reconcile?from=2026-07-01&to=2026-05-01')).status).toBe(400);
    expect((await get('/api/oa-charges/actuals-by-month?to=2026-13-01')).status).toBe(400);
  });
});

describe('NOAR registry pull without credentials', () => {
  beforeEach(() => {
    for (const k of ['NOAR_API_ENABLED', 'NOAR_API_KEY', 'NOAR_API_SECRET']) delete process.env[k];
    db.prepare('DELETE FROM noar_api_applications').run();
  });

  it('refuses to pull, and stores nothing, when NOAR is not configured', async () => {
    const before = db.prepare('SELECT COUNT(*) AS n FROM noar_approval_entries').get().n;
    const r = await post('/api/noar-api/sync', { from_date: '2026-10-01', to_date: '2026-10-31' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/not configured/);
    const dry = await post('/api/noar-api/sync', { from_date: '2026-10-01', to_date: '2026-10-31', dry_run: true });
    expect(dry.status).toBe(200);
    expect(dry.body.stored).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM noar_api_applications').get().n).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM noar_approval_entries').get().n).toBe(before);
  });

  it('refuses 30 February and more than a quarter at a time', async () => {
    expect((await post('/api/noar-api/sync', { from_date: '2026-02-30', to_date: '2026-03-05', dry_run: true })).status).toBe(400);
    const long = await post('/api/noar-api/sync', { from_date: '2020-01-01', to_date: '2026-10-31', dry_run: true });
    expect(long.status).toBe(400);
    expect(long.body.error).toMatch(/at most 92 days/);
  });
});
