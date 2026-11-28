import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import Database from 'better-sqlite3';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { auth, tokenFor } from './helpers/reia.js';
import { newId } from '../src/util.js';
import { invalidateParamCache } from '../src/mastersService.js';
import { seedRateMaster } from '../src/services/rateMaster.js';
import { tradingLpsAsOf, tradingLpsPreview, lpsTaxShare, lpsBands, raiseTradingLpsBills, lpsPosition } from '../src/services/tradingLps.js';
import { rebateStatus, contractTermProblems } from '../src/services/tradingRebate.js';
import { migrateTradingLpsRebate } from '../src/db/migrations/tradingLpsRebate.js';
import { lineCode, HSN_ELECTRICITY, SAC_TRADING_SERVICE } from '../src/services/tradingTaxProfile.js';
import { taxParticulars } from '../src/scripts/tradingViewBillPdf.js';

// Power Trading bills, 28-Nov-2026: the contract's LPS and rebate were rupee
// lump sums on every energy bill. Now LPS runs under the LPS Rules 2022 on an
// overdue bill and is charged on its own LPS bill; the rebate is earned by
// paying in full by the due date and credited by a draft REBATE note.

const CLIENT = 'TCL-LPS-REBATE';
// An open-access consumer: the LPS Rules' order of adjustment does not bind it.
const CI_CLIENT = 'TCL-LPS-CI';
const CI_NAME = 'Acme Steel Ltd';
const TX = 'BIL-LPS-REBATE';
const EXC = 'EXC-LPS-REBATE';
let trader;
let trader2;
let finance;

function setParam(key, value) {
  const hit = db.prepare('UPDATE system_parameters SET param_value = ? WHERE param_key = ?').run(String(value), key);
  if (!hit.changes) {
    db.prepare(`INSERT INTO system_parameters (id, category, param_key, param_value, data_type) VALUES (?, 'BILLING', ?, ?, 'TEXT')`)
      .run(newId('PRM'), key, String(value));
  }
  invalidateParamCache();
}

function bilateralTx({ lps = 12, rebate = 2 } = {}) {
  db.prepare(`INSERT INTO bilateral_transactions (id, client_id, counterparty, procurer_name, quantum_mw, tariff_per_unit, sale_rate_per_unit,
      start_date, end_date, late_payment_surcharge, rebate)
    VALUES (?, ?, 'New Delhi Municipal Council', 'New Delhi Municipal Council', 100, 4.5, 4.5, '2026-08-01', '2026-08-31', ?, ?)`)
    .run(TX, CLIENT, lps, rebate);
}

function exchangeContract({ side = 'Buyer', lps = null, rebate = 1.5 } = {}) {
  db.prepare(`INSERT INTO exchange_contracts (id, portfolio_id, loa_no, start_date, end_date, side, client_id, client_name,
      product, bidding_type, billing_type, trading_margin, status, late_payment_surcharge, rebate)
    VALUES (?, 'PF-1', 'EXC/LOA/LPS', '2026-08-01', '2026-08-31', ?, ?, 'New Delhi Municipal Council', 'DAM', 'Single', 'Weekly', 0.03, 'ACTIVE', ?, ?)`)
    .run(EXC, side, CLIENT, lps, rebate);
}

const ENERGY_LINES = [
  { description: 'Energy charges', basis: 'MWh @ Rs/kWh', quantity: 20, rate: 4.5, amount: 90000 },
  { description: 'Deviation (DSM) charges', basis: 'lump sum', quantity: null, rate: null, amount: 10000 },
];

function bill(over = {}) {
  const id = newId('VBI');
  const row = {
    id, bill_type: 'BILATERAL_ENERGY', client_name: 'New Delhi Municipal Council', invoice_no: `SJVN/ENERGY/NDMC/${id}`,
    invoice_amount: 100000, invoice_date: '2026-08-24', invoice_due_date: '2026-08-31', status: 'ACTIVE',
    bilateral_id: TX, exchange_contract_id: null, gst_amount: 0, generated_from: 'SETTLEMENT',
    breakup_json: JSON.stringify({ line_items: ENERGY_LINES }), supply_from_date: '2026-08-01', supply_to_date: '2026-08-15',
    ...over,
  };
  db.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, invoice_due_date, status,
      bilateral_id, exchange_contract_id, gst_amount, generated_from, breakup_json, supply_from_date, supply_to_date, settlement_basis)
    VALUES (@id, @bill_type, @client_name, @invoice_no, @invoice_amount, @invoice_date, @invoice_due_date, @status,
      @bilateral_id, @exchange_contract_id, @gst_amount, @generated_from, @breakup_json, @supply_from_date, @supply_to_date, 'FINAL')`).run(row);
  return db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(id);
}

const row = (id) => db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(id);
const receipt = (id, body) => request(app).post(`/api/view-bill-invoices/${id}/payment`).set(auth(trader)).send({ bank_name: 'SBI', ...body });
const rebateNotes = (id) => db.prepare(`SELECT * FROM trading_debit_credit_notes WHERE view_bill_invoice_id = ? AND reason_code = 'REBATE'`).all(id);
const lpsBills = (parentId) => db.prepare(`SELECT * FROM view_bill_invoices WHERE parent_invoice_id = ? AND bill_type = 'TRADING_LPS'`).all(parentId);

beforeEach(() => {
  for (const t of ['trading_debit_credit_notes', 'view_bill_payments', 'view_bill_invoices', 'bilateral_approvals', 'bilateral_schedules',
    'noar_status_timeline', 'bilateral_order_details', 'bilateral_transactions', 'exchange_contracts', 'rate_master', 'notifications']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  db.prepare('DELETE FROM client_ledgers WHERE client_id = ?').run(CLIENT);
  db.prepare("INSERT OR IGNORE INTO trading_clients (id, name, client_type, status) VALUES (?, 'New Delhi Municipal Council', 'DISCOM', 'ACTIVE')").run(CLIENT);
  db.prepare("INSERT OR IGNORE INTO trading_clients (id, name, client_type, status) VALUES (?, ?, 'C&I', 'ACTIVE')").run(CI_CLIENT, CI_NAME);
  db.prepare("DELETE FROM client_ledgers WHERE client_id = ?").run(CI_CLIENT);
  seedRateMaster();
  setParam('lps_day_count_mode', 'CALENDAR');
  setParam('lps_annual_pct', '15');
  setParam('lps_base_rate_schedule', '[]');
  setParam('trading_lps_grace_days', '0');
  trader = tokenFor('TRADING_USER');
  trader2 = tokenFor('TRADING_USER', { name: 'Second desk user' });
  finance = tokenFor('FINANCE_USER');
});

describe('1. an energy bill carries no LPS or rebate line', () => {
  it('prices a bilateral energy bill without them, and ignores an old caller\'s lps / include_lps', async () => {
    const tx = await request(app).post('/api/bilateral').set(auth(trader)).send({
      counterparty: 'New Delhi Municipal Council', procurer_name: 'New Delhi Municipal Council', client_id: CLIENT,
      quantum_mw: 100, sale_rate_per_unit: 4.5, trading_margin_per_unit: 0.03,
      start_date: '2026-09-01', end_date: '2026-09-07', late_payment_surcharge: 1.5, rebate: 2,
    });
    expect(tx.status).toBe(201);
    await request(app).post(`/api/bilateral/${tx.body.id}/schedules`).set(auth(trader))
      .send({ schedule_date: '2026-09-01', blocks: [{ time_block: '00:00-00:15', approved_mw: 100 }] });
    for (const body of [{}, { lps: 'Yes' }, { include_lps: true }]) {
      const r = await request(app).post('/api/billing/preview').set(auth(trader))
        .send({ bill_type: 'BILATERAL_ENERGY', contract_id: tx.body.id, ...body });
      expect(r.status).toBe(200);
      expect(r.body.line_items.some((l) => /surcharge|rebate/i.test(l.description))).toBe(false);
      expect(r.body.invoice_amount).toBe(r.body.line_items.reduce((t, l) => t + l.amount, 0));
    }
  });

  it('prices an exchange energy bill without them', async () => {
    exchangeContract({ lps: 12, rebate: 2 });
    const r = await request(app).post('/api/billing/preview').set(auth(trader))
      .send({ bill_type: 'EXCHANGE_ENERGY', contract_id: EXC, lps: 'Yes', include_lps: true });
    expect(r.status).toBe(200);
    expect(r.body.line_items.some((l) => /surcharge|rebate/i.test(l.description))).toBe(false);
  });

  it('takes LPS as a yearly rate and the rebate as a percentage on the contract screens', async () => {
    expect(contractTermProblems({ late_payment_surcharge: '', rebate: '' })).toEqual([]);
    expect(contractTermProblems({ late_payment_surcharge: 12.5, rebate: 1.5 })).toEqual([]);
    expect(contractTermProblems({ late_payment_surcharge: 5000 })[0]).toMatch(/late_payment_surcharge.*0 to 30/);
    expect(contractTermProblems({ rebate: 25 })[0]).toMatch(/rebate.*0 to 10/);
    const r = await request(app).post('/api/bilateral').set(auth(trader)).send({
      counterparty: 'NDMC', procurer_name: 'NDMC', client_id: CLIENT, quantum_mw: 10, sale_rate_per_unit: 4.5,
      trading_margin_per_unit: 0.03, start_date: '2026-09-01', end_date: '2026-09-07', late_payment_surcharge: 5000,
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/LPS base rate a year/);
    const e = await request(app).post('/api/exchange-contracts').set(auth(trader)).send({
      portfolio_id: 'PF-1', loa_no: 'EXC/LOA/X', start_date: '2026-09-01', end_date: '2026-09-30', side: 'Buyer', client_id: CLIENT,
      product: 'DAM', bidding_type: 'Single', billing_type: 'Weekly', trading_margin: 0.03, is_renewable: 'No', carry_over: 'No',
      rebate: 50, schedule_details: [{ date_from: '2026-09-01', date_to: '2026-09-30', time_from: '00:00', time_to: '24:00', rate: 4.2, quantum: 100 }],
    });
    expect(e.status).toBe(400);
    expect(e.body.error).toMatch(/rebate/);
  });
});

describe('2. LPS accrues under the LPS Rules 2022', () => {
  it('runs day by day from the day after the due date at the contract\'s yearly base rate', () => {
    bilateralTx({ lps: 12 });
    const b = bill();
    expect(tradingLpsAsOf(b, '2026-08-31').lps).toBe(0);
    // 30 days of Sep on 1,00,000 at 12% a year: 986.30.
    const sep = tradingLpsAsOf(b, '2026-09-30');
    expect(sep).toMatchObject({ lps: 986, days_overdue: 30, annual_pct: 12, effective_pct: 12, rate_source: 'CONTRACT' });
    // Days 31–60 at 12.5%, day 61 at 13%: 986.30 + 1,027.40 + 35.62.
    const oct = tradingLpsAsOf(b, '2026-10-31');
    expect(oct.lps).toBe(2049);
    expect(oct.effective_pct).toBe(13);
  });

  it('never rises more than 3% above the base', () => {
    bilateralTx({ lps: 12 });
    const b = bill({ invoice_due_date: '2026-01-31', invoice_date: '2026-01-24' });
    expect(tradingLpsAsOf(b, '2026-11-15').effective_pct).toBe(15);
  });

  it('takes the masters\' base rate (FY schedule, else lps_annual_pct) when the contract states none, or a figure no yearly rate could be', () => {
    bilateralTx({ lps: null });
    const b = bill();
    expect(tradingLpsAsOf(b, '2026-09-30')).toMatchObject({ lps: Math.round(100000 * 0.15 * 30 / 365), rate_source: 'MASTERS' });
    setParam('lps_base_rate_schedule', JSON.stringify([{ from: '2026-04-01', pct: 13.5 }]));
    expect(tradingLpsAsOf(b, '2026-09-30').lps).toBe(Math.round(100000 * 0.135 * 30 / 365));
    db.prepare('UPDATE bilateral_transactions SET late_payment_surcharge = 5000 WHERE id = ?').run(TX);
    expect(tradingLpsAsOf(b, '2026-09-30')).toMatchObject({ rate_source: 'MASTERS', ignored_contract_value: 5000 });
    db.prepare('UPDATE bilateral_transactions SET late_payment_surcharge = 0 WHERE id = ?').run(TX);
    expect(tradingLpsAsOf(b, '2026-09-30').rate_source).toBe('MASTERS');
  });

  it('comes down with each receipt (TDS counted) on its date, and a reversed receipt drops out', async () => {
    bilateralTx({ lps: 12 });
    // A buyer that is not a distribution licensee: its receipt pays its own bill.
    const b = bill({ client_name: CI_NAME });
    const r = await receipt(b.id, { received_amount: 39960, tds_deducted: 40, payment_date: '2026-09-15' });
    expect(r.status).toBe(200);
    // Sep 1–15 on 1,00,000, Sep 16–30 on 60,000 at 12%: 493.15 + 295.89.
    expect(tradingLpsAsOf(row(b.id), '2026-09-30')).toMatchObject({ lps: 789, adjustment: 'PER_BILL' });
    // NDMC is a distribution licensee: the same receipt clears the 493.15 of
    // surcharge first (LPS Rules r.5), so 60,493.15 runs on from 16 Sep.
    const d = bill();
    await receipt(d.id, { received_amount: 39960, tds_deducted: 40, payment_date: '2026-09-15' });
    expect(tradingLpsAsOf(row(d.id), '2026-09-30')).toMatchObject({ lps: 791, adjustment: 'LPS_RULES_R5' });
    db.prepare('DELETE FROM view_bill_payments WHERE view_bill_invoice_id = ?').run(d.id);
    const pay = db.prepare('SELECT id FROM view_bill_payments WHERE view_bill_invoice_id = ?').get(b.id);
    const rev = await request(app).post(`/api/view-bill-invoices/${b.id}/payments/${pay.id}/reverse`).set(auth(finance))
      .send({ reason_code: 'BOUNCED_CHEQUE', reason: 'Cheque returned unpaid', reversal_date: '2026-09-20' });
    expect(rev.status).toBe(201);
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(986);
  });

  it('counts an approved corrective credit note from the due date, and a debit note only from its own due date', async () => {
    bilateralTx({ lps: 12 });
    const b = bill();
    for (const [type, amount] of [['CREDIT', 50000], ['DEBIT', 30000]]) {
      const n = await request(app).post('/api/trading-notes').set(auth(trader)).send({
        note_type: type, amount, reason_code: 'RATE_REVISION', reason: 'Rate revised', billing_period: '2026-08', view_bill_invoice_id: b.id,
      });
      expect(n.status).toBe(201);
      const ok = await request(app).post(`/api/trading-notes/${n.body.id}/approve`).set(auth(trader2)).send({ issued_date: '2026-10-20' });
      expect(ok.status).toBe(200);
    }
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(493);
    // The debit note (issued 20-Oct) falls due 7 days later, 27-Oct, and earns
    // from 28-Oct: 30,000 x 12% x 4/365 = 39.45, beside the bill's 1,024.66.
    expect(tradingLpsAsOf(row(b.id), '2026-10-31').lps).toBe(1064);
  });

  it('charges none on an LPS bill, a cancelled bill or a Seller-side exchange bill', () => {
    bilateralTx({ lps: 12 });
    exchangeContract({ side: 'Seller' });
    expect(tradingLpsAsOf(bill({ status: 'CANCELLED' }), '2026-09-30').lps).toBe(0);
    expect(tradingLpsAsOf(bill({ bill_type: 'TRADING_LPS' }), '2026-09-30').lps).toBe(0);
    expect(tradingLpsAsOf(bill({ bill_type: 'EXCHANGE_ENERGY', bilateral_id: null, exchange_contract_id: EXC }), '2026-09-30').lps).toBe(0);
    // Settled from the client's funds with the desk, not by receipt on the bill.
    expect(tradingLpsAsOf(bill({ bill_type: 'TRADING_MARGIN' }), '2026-09-30').lps).toBe(0);
    expect(tradingLpsAsOf(bill({ bill_type: 'EXCHANGE_OA' }), '2026-09-30').lps).toBe(0);
    expect(tradingLpsAsOf(bill({ bill_type: 'BILATERAL_SLDC' }), '2026-09-30').lps).toBe(986);
    // A Buyer-side exchange energy bill is settled from the client's funds too.
    db.prepare("UPDATE exchange_contracts SET side = 'Buyer' WHERE id = ?").run(EXC);
    expect(tradingLpsAsOf(bill({ bill_type: 'EXCHANGE_ENERGY', bilateral_id: null, exchange_contract_id: EXC }), '2026-09-30').lps).toBe(0);
  });

  it('waits out the masters\' grace days, then counts from the day after the due date', () => {
    bilateralTx({ lps: 12 });
    setParam('trading_lps_grace_days', '10');
    const b = bill();
    expect(tradingLpsAsOf(b, '2026-09-10').lps).toBe(0);
    expect(tradingLpsAsOf(b, '2026-09-11').lps).toBe(Math.round(100000 * 0.12 * 11 / 365));
  });
});

describe('3. LPS is charged on its own bill', () => {
  const preview = (period) => request(app).get('/api/view-bill-invoices/lps/preview').query({ period }).set(auth(trader));
  const raise = (period, ids, tok = trader) => request(app).post('/api/view-bill-invoices/lps/raise').set(auth(tok)).send({ period, invoice_ids: ids });

  it('previews per overdue bill and raises an exempt LPS bill on an energy bill, linked to it', async () => {
    bilateralTx({ lps: 12 });
    const b = bill();
    expect((await preview(new Date().toISOString().slice(0, 7))).status).toBe(400);
    const p = await preview('2026-09');
    expect(p.status).toBe(200);
    expect(p.body.rows).toHaveLength(1);
    expect(p.body.rows[0]).toMatchObject({ invoice_no: b.invoice_no, lps_amount: 986, gst_amount: 0, total: 986, days_overdue: 30, gst_treatment: 'Exempt (HSN 2716)' });

    const r = await raise('2026-09');
    expect(r.status).toBe(201);
    const [lps] = lpsBills(b.id);
    expect(lps).toMatchObject({ invoice_amount: 986, gst_amount: 0, lps_period: '2026-09', status: 'ACTIVE', bilateral_id: TX, client_name: b.client_name });
    expect(lps.invoice_no).toMatch(/^SJVN\/LPS\//);
    // Numbered after the month it bills (Sep 2026), not the day it was raised.
    expect(lps.invoice_no).toMatch(/\/202609\//);
    // Due after the parent's own credit period of 7 days.
    const days = (Date.parse(lps.invoice_due_date) - Date.parse(lps.invoice_date)) / 86400000;
    expect(days).toBe(7);
    const lines = JSON.parse(lps.breakup_json).line_items;
    expect(lines).toHaveLength(1);
    expect(lineCode('TRADING_LPS', lines[0])).toEqual({ kind: 'HSN', code: HSN_ELECTRICITY });
    // The bill it charges is as it was issued.
    expect(row(b.id).invoice_amount).toBe(100000);
    // Printed as a bill of supply: surcharge on exempt electricity carries no GST.
    expect(taxParticulars(lps, lines).title).toBe('BILL OF SUPPLY');
    const pdf = await request(app).get(`/api/view-bill-invoices/${lps.id}/pdf`).set(auth(trader));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);

    // Once a month: the same month again raises nothing.
    const again = await raise('2026-09');
    expect(again.status).toBe(409);
    expect(lpsBills(b.id)).toHaveLength(1);
    // The next month charges only what it added.
    const oct = await raise('2026-10');
    expect(oct.status).toBe(201);
    expect(lpsBills(b.id).find((x) => x.lps_period === '2026-10').invoice_amount).toBe(2049 - 986);
    // An LPS bill earns no surcharge of its own.
    expect((await preview('2026-10')).body.rows).toHaveLength(0);
  });

  it('taxes LPS at 18% where the parent\'s lines were taxable, in proportion on a mixed bill', async () => {
    bilateralTx({ lps: 12 });
    const oa = bill({ bill_type: 'BILATERAL_OA', invoice_amount: 118000, gst_amount: 18000, breakup_json: JSON.stringify({ line_items: [] }) });
    expect(lpsTaxShare(oa).taxable_share).toBe(1);
    const p = await request(app).get('/api/view-bill-invoices/lps/preview').query({ period: '2026-09' }).set(auth(trader));
    const r0 = p.body.rows.find((x) => x.invoice_id === oa.id);
    expect(r0.lps_amount).toBe(Math.round(118000 * 0.12 * 30 / 365));
    expect(r0.gst_amount).toBe(Math.round(r0.lps_amount * 0.18));
    expect(r0.gst_treatment).toBe('GST 18%');
    await raise('2026-09', [oa.id]);
    const [lps] = lpsBills(oa.id);
    expect(lps.gst_amount).toBe(r0.gst_amount);
    expect(lineCode('TRADING_LPS', JSON.parse(lps.breakup_json).line_items[0])).toEqual({ kind: 'SAC', code: SAC_TRADING_SERVICE });
    // Exchange energy: energy exempt, margin taxable — only the margin's share is taxed.
    expect(lpsTaxShare({ invoice_amount: 101180, gst_amount: 180 }).taxable_share).toBeCloseTo(1000 / 101000, 6);
    // Zero-rated under LUT: the LPS follows the same ground.
    expect(lpsTaxShare({ invoice_amount: 1000, gst_amount: 0, gst_exemption_ground: 'SEZ_LUT', gst_exemption_ref: 'AD123' }))
      .toMatchObject({ charge_gst: false, ground: 'SEZ_LUT' });
  });

  it('shows LPS accrued and billed on View Bills, and the LPS bills in the parent\'s ledger', async () => {
    bilateralTx({ lps: 12 });
    const b = bill();
    await raise('2026-09');
    const list = await request(app).get('/api/view-bill-invoices').query({ bill_type: 'BILATERAL_ENERGY' }).set(auth(trader));
    expect(list.status).toBe(200);
    const parent = list.body.find((x) => x.id === b.id);
    expect(parent.lps_billed).toBe(986);
    expect(parent.lps_accrued).toBeGreaterThan(986);
    const child = list.body.find((x) => x.bill_type === 'TRADING_LPS');
    expect(child).toMatchObject({ parent_invoice_id: b.id, parent_invoice_no: b.invoice_no, parent_bill_type: 'BILATERAL_ENERGY' });
    const one = await request(app).get(`/api/view-bill-invoices/${b.id}`).set(auth(trader));
    expect(one.body.lps_bills).toHaveLength(1);
    expect(one.body.lps_billed).toBe(986);
  });

  it('gives the surcharge back when an LPS bill is cancelled, and will not cancel a bill an LPS bill stands on', async () => {
    bilateralTx({ lps: 12 });
    const b = bill();
    await raise('2026-09');
    const blocked = await request(app).post(`/api/view-bill-invoices/${b.id}/cancel`).set(auth(trader)).send({ reason: 'Raised in error' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/charges late payment surcharge/);
    const [lps] = lpsBills(b.id);
    expect((await request(app).post(`/api/view-bill-invoices/${lps.id}/cancel`).set(auth(trader)).send({ reason: 'Wrong month' })).status).toBe(200);
    const p = await request(app).get('/api/view-bill-invoices/lps/preview').query({ period: '2026-09' }).set(auth(trader));
    expect(p.body.rows[0].lps_amount).toBe(986);
  });

  it('is a desk action: a reader cannot raise LPS bills', async () => {
    bilateralTx({ lps: 12 });
    bill();
    expect((await raise('2026-09', null, tokenFor('MANAGEMENT'))).status).toBe(403);
    expect((await raise('2026-09', null, finance)).status).toBe(403);
  });

  it('lists a bill whose LPS bills now demand more than it earned, for Finance', async () => {
    bilateralTx({ lps: 12 });
    const b = bill();
    await raise('2026-09');
    db.prepare(`INSERT INTO trading_debit_credit_notes (id, note_no, note_type, client_id, view_bill_invoice_id, billing_period, reason_code, amount, status, model, issued_date)
      VALUES (?, 'TCN/X/1', 'CREDIT', ?, ?, '2026-08', 'RATE_REVISION', 90000, 'ISSUED', 'V2', '2026-10-05')`).run(newId('TDN'), CLIENT, b.id);
    const p = tradingLpsPreview('2026-10');
    expect(p.overstated.map((x) => x.invoice_id)).toContain(b.id);
    expect(p.rows).toHaveLength(0);
  });
});

describe('4. the rebate is earned by paying in full by the due date', () => {
  it('drafts a REBATE credit note for the rebate % of the energy value only, approved like any note', async () => {
    bilateralTx({ rebate: 2 });
    const b = bill();
    // Energy 90,000 (the DSM 10,000 earns none): 2% = 1,800. Paid net of it in time.
    const r = await receipt(b.id, { received_amount: 98200, payment_date: '2026-08-30' });
    expect(r.status).toBe(200);
    expect(r.body.rebate).toMatchObject({ action: 'DRAFTED', amount: 1800 });
    const [note] = rebateNotes(b.id);
    expect(note).toMatchObject({ note_type: 'CREDIT', status: 'DRAFT', amount: 1800, tax_amount: 0, client_id: CLIENT, source_payment_id: expect.any(String) });
    const ok = await request(app).post(`/api/trading-notes/${note.id}/approve`).set(auth(trader2)).send({});
    expect(ok.status).toBe(200);
    const one = await request(app).get(`/api/view-bill-invoices/${b.id}`).set(auth(trader));
    expect(one.body.standing.outstanding).toBe(0);
    expect(row(b.id).invoice_amount).toBe(100000);
  });

  it('drafts nothing when the bill is paid late or not in full, and nothing twice', async () => {
    bilateralTx({ rebate: 2 });
    const late = bill();
    await receipt(late.id, { received_amount: 98200, payment_date: '2026-09-02' });
    expect(rebateNotes(late.id)).toHaveLength(0);
    expect(rebateStatus(row(late.id)).reason).toMatch(/after the due date/);

    const parts = bill();
    const first = await receipt(parts.id, { received_amount: 50000, payment_date: '2026-08-28' });
    expect(first.body.rebate.action).toBe('NONE');
    const second = await receipt(parts.id, { received_amount: 48100, tds_deducted: 100, payment_date: '2026-08-31' });
    expect(second.body.rebate.action).toBe('DRAFTED');
    expect(rebateNotes(parts.id)).toHaveLength(1);
  });

  it('gives none on an LPS bill, an open-access bill, a hand-entered bill or where the contract states none', async () => {
    bilateralTx({ rebate: 2 });
    for (const over of [
      { bill_type: 'TRADING_LPS' },
      { bill_type: 'BILATERAL_OA' },
      { breakup_json: null, generated_from: 'MANUAL' },
    ]) {
      const b = bill(over);
      await receipt(b.id, { received_amount: 100000, payment_date: '2026-08-30' });
      expect(rebateNotes(b.id)).toHaveLength(0);
    }
    db.prepare('UPDATE bilateral_transactions SET rebate = NULL WHERE id = ?').run(TX);
    const none = bill();
    await receipt(none.id, { received_amount: 100000, payment_date: '2026-08-30' });
    expect(rebateNotes(none.id)).toHaveLength(0);
  });

  it('takes it on the exchange energy line, not the margin', () => {
    exchangeContract({ rebate: 1.5 });
    const b = bill({
      bill_type: 'EXCHANGE_ENERGY', bilateral_id: null, exchange_contract_id: EXC, invoice_amount: 101180, gst_amount: 180,
      breakup_json: JSON.stringify({ line_items: [
        { description: 'Energy cleared on IEX (DAM)', amount: 100000 },
        { description: 'Trading margin', amount: 1000, gst_taxable: true },
      ] }),
    });
    expect(rebateStatus(b)).toMatchObject({ energy_value: 100000, amount: 1500 });
  });

  it('cancels a draft rebate note when the receipt that earned it is reversed, and flags an approved one to Finance', async () => {
    bilateralTx({ rebate: 2 });
    const b = bill();
    await receipt(b.id, { received_amount: 98200, payment_date: '2026-08-30' });
    const pay = db.prepare('SELECT id FROM view_bill_payments WHERE view_bill_invoice_id = ?').get(b.id);
    const rev = await request(app).post(`/api/view-bill-invoices/${b.id}/payments/${pay.id}/reverse`).set(auth(finance))
      .send({ reason_code: 'BOUNCED_CHEQUE', reason: 'Cheque returned unpaid', reversal_date: '2026-09-03' });
    expect(rev.status).toBe(201);
    expect(rev.body.rebate.action).toBe('CANCELLED');
    expect(rebateNotes(b.id)[0].status).toBe('CANCELLED');

    const b2 = bill();
    await receipt(b2.id, { received_amount: 98200, payment_date: '2026-08-30' });
    const [note] = rebateNotes(b2.id);
    await request(app).post(`/api/trading-notes/${note.id}/approve`).set(auth(trader2)).send({});
    const pay2 = db.prepare('SELECT id FROM view_bill_payments WHERE view_bill_invoice_id = ?').get(b2.id);
    const rev2 = await request(app).post(`/api/view-bill-invoices/${b2.id}/payments/${pay2.id}/reverse`).set(auth(finance))
      .send({ reason_code: 'WRONG_UTR', reason: 'Credit belongs to another client', reversal_date: '2026-09-03' });
    expect(rev2.body.rebate.action).toBe('FLAGGED');
    expect(db.prepare('SELECT * FROM trading_debit_credit_notes WHERE id = ?').get(note.id).status).toBe('ISSUED');
    const flag = db.prepare("SELECT * FROM notifications WHERE type = 'TRADING_REBATE_OVERSTATED'").get();
    expect(flag.role).toBe('FINANCE_USER');
    expect(flag.message).toMatch(new RegExp(b2.invoice_no.replace(/[/]/g, '\\/')));
  });
});

describe('5. the migration', () => {
  const OLD_BILLS = `CREATE TABLE view_bill_invoices (
    id TEXT PRIMARY KEY,
    bill_type TEXT NOT NULL CHECK (bill_type IN (
      'TRADING_MARGIN','EXCHANGE_OA','EXCHANGE_ENERGY','BILATERAL_ENERGY','BILATERAL_OA','BILATERAL_SLDC'
    )),
    client_name TEXT NOT NULL,
    invoice_no TEXT NOT NULL UNIQUE,
    invoice_amount REAL NOT NULL DEFAULT 0,
    invoice_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CANCELLED')),
    supersedes_invoice_id TEXT REFERENCES view_bill_invoices(id)
  )`;
  const OLD_NOTES = `CREATE TABLE trading_debit_credit_notes (
    id TEXT PRIMARY KEY, note_no TEXT UNIQUE NOT NULL, note_type TEXT NOT NULL,
    reason_code TEXT NOT NULL DEFAULT 'SCHEDULE_SHORTFALL_PURCHASE' CHECK (reason_code IN (
      'SCHEDULE_SHORTFALL_PURCHASE','SCHEDULE_EXCESS_RETURN','BROKER_MANUAL_INVOICE',
      'OBLIGATION_PAYMENT_MISMATCH','RATE_REVISION','EXCHANGE_FEE_ADJUSTMENT','DSM_ADJUSTMENT','OTHER'
    )),
    view_bill_invoice_id TEXT, amount REAL NOT NULL
  )`;

  it('widens the CHECKs on a database made before it, keeping rows, indexes and references, and runs again harmlessly', () => {
    const old = new Database(':memory:');
    old.pragma('foreign_keys = ON');
    old.exec(OLD_BILLS);
    old.exec('ALTER TABLE view_bill_invoices ADD COLUMN gst_amount REAL');
    old.exec('CREATE INDEX idx_view_bill_type_date ON view_bill_invoices(bill_type, invoice_date DESC)');
    old.exec(`CREATE TABLE view_bill_payments (id TEXT PRIMARY KEY, view_bill_invoice_id TEXT NOT NULL REFERENCES view_bill_invoices(id), amount REAL)`);
    old.exec(OLD_NOTES);
    old.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, gst_amount)
      VALUES ('V1', 'BILATERAL_ENERGY', 'NDMC', 'INV-1', 500, '2026-08-01', 0)`).run();
    old.prepare(`INSERT INTO view_bill_payments VALUES ('P1', 'V1', 100)`).run();
    old.prepare(`INSERT INTO trading_debit_credit_notes VALUES ('N1', 'TCN/1', 'CREDIT', 'OTHER', 'V1', 10)`).run();
    expect(() => old.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_date) VALUES ('X', 'TRADING_LPS', 'a', 'x', '2026-01-01')`).run()).toThrow(/CHECK/);

    migrateTradingLpsRebate(old);
    migrateTradingLpsRebate(old);

    expect(old.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get('V1')).toMatchObject({ invoice_no: 'INV-1', gst_amount: 0, parent_invoice_id: null, lps_period: null });
    old.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_date, parent_invoice_id, lps_period) VALUES ('L1', 'TRADING_LPS', 'NDMC', 'LPS-1', '2026-10-01', 'V1', '2026-09')`).run();
    expect(() => old.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_date, parent_invoice_id, lps_period) VALUES ('L2', 'TRADING_LPS', 'NDMC', 'LPS-2', '2026-10-01', 'V1', '2026-09')`).run()).toThrow(/UNIQUE/);
    const idx = old.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'view_bill_invoices'").all().map((r) => r.name);
    expect(idx).toEqual(expect.arrayContaining(['idx_view_bill_type_date', 'uq_view_bill_lps_month', 'idx_view_bill_parent']));
    expect(old.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(old.prepare("SELECT sql FROM sqlite_master WHERE name = 'view_bill_payments'").get().sql).toMatch(/REFERENCES view_bill_invoices\(id\)/);
    expect(() => old.prepare(`INSERT INTO view_bill_payments VALUES ('P2', 'NOPE', 1)`).run()).toThrow(/FOREIGN KEY/);
    old.prepare(`INSERT INTO trading_debit_credit_notes (id, note_no, note_type, reason_code, view_bill_invoice_id, amount, source_payment_id) VALUES ('N2', 'TCN/2', 'CREDIT', 'REBATE', 'V1', 5, 'P1')`).run();
    expect(old.prepare('SELECT COUNT(*) c FROM trading_debit_credit_notes').get().c).toBe(2);
    old.close();
  });

  it('is already in place on a fresh database', () => {
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'view_bill_invoices'").get().sql).toMatch(/'TRADING_LPS'/);
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'trading_debit_credit_notes'").get().sql).toMatch(/'REBATE'/);
  });
});

describe('6. review fixes (28-Nov-2026)', () => {
  const pay = (invoiceId, amount, date, tds = 0) => db.prepare(`INSERT INTO view_bill_payments (id, view_bill_invoice_id, amount, tds_deducted, payment_date, created_by)
    VALUES (?, ?, ?, ?, ?, 'test')`).run(newId('VBP'), invoiceId, amount, tds, date);
  const fySchedule = () => setParam('lps_base_rate_schedule', JSON.stringify([{ from: '2026-04-01', pct: 13.85 }, { from: '2027-04-01', pct: 13.7 }]));

  it('adjusts a distribution licensee\'s payment to surcharge first (LPS Rules r.5), leaving principal unpaid', () => {
    bilateralTx({ lps: null });
    fySchedule();
    const b = bill({ invoice_amount: 1000000, invoice_date: '2027-03-08', invoice_due_date: '2027-03-15', breakup_json: null });
    pay(b.id, 400000, '2027-03-31');
    pay(b.id, 600000, '2027-05-10');
    // 16–31 Mar on 10,00,000 at 13.85%: 6,071 — paid first out of the 4,00,000.
    const apr1 = tradingLpsAsOf(row(b.id), '2027-04-01');
    expect(apr1.lps_paid).toBeCloseTo(6071.23, 1);
    // 1–14 Apr at 13.70%, 15 Apr–10 May at 14.20% on 6,06,071: 9,315 more,
    // cleared first out of the 6,00,000, which leaves 15,386 of principal.
    const may11 = tradingLpsAsOf(row(b.id), '2027-05-11');
    expect(may11.adjustment).toBe('LPS_RULES_R5');
    expect(may11.base).toBeCloseTo(15386.3, 0);
    expect(tradingLpsAsOf(row(b.id), '2027-05-10').lps).toBe(15386);
    // Surcharge goes on running on what is left.
    expect(tradingLpsAsOf(row(b.id), '2027-05-31').lps).toBeGreaterThan(15386 + 100);
    // An open-access consumer's receipts pay its own bill: settled on 10-May.
    const ci = bill({ client_name: CI_NAME, invoice_amount: 1000000, invoice_date: '2027-03-08', invoice_due_date: '2027-03-15', breakup_json: null });
    pay(ci.id, 400000, '2027-03-31');
    pay(ci.id, 600000, '2027-05-10');
    const ciMay = tradingLpsAsOf(row(ci.id), '2027-05-31');
    expect(ciMay).toMatchObject({ adjustment: 'PER_BILL', base: 0 });
    expect(ciMay.lps).toBe(tradingLpsAsOf(row(ci.id), '2027-05-10').lps);
  });

  it('applies a licensee\'s receipt to its longest overdue bill first, whatever bill it was recorded on', () => {
    bilateralTx({ lps: 12 });
    const old = bill({ invoice_date: '2026-07-24', invoice_due_date: '2026-07-31', breakup_json: null });
    const fresh = bill({ breakup_json: null }); // due 31-Aug
    pay(fresh.id, 100000, '2026-08-31');
    const a = tradingLpsAsOf(row(old.id), '2026-09-30');
    const f = tradingLpsAsOf(row(fresh.id), '2026-09-30');
    // The receipt went to the July bill's surcharge (1–31 Aug: 1,019.18) and
    // then its principal; the August bill it named stayed unpaid from 1 Sep.
    // (1–30 Aug at 12%, 31 Aug at 12.5%: 1,020.55.)
    expect(a.base).toBeCloseTo(1020.55, 1);
    expect(f.base).toBe(100000);
    expect(f.lps).toBe(986);
    const list = lpsPosition(row(fresh.id), '2026-09-30');
    expect(list).toMatchObject({ lps_adjustment: 'LPS_RULES_R5', lps_principal_unpaid: 100000 });
  });

  it('counts a non-corrective credit note from its own issue date, not the due date', async () => {
    bilateralTx({ lps: 12 });
    const b = bill({ client_name: CI_NAME });
    const n = await request(app).post('/api/trading-notes').set(auth(trader)).send({
      note_type: 'CREDIT', amount: 50000, reason_code: 'OTHER', reason: 'Commercial concession', billing_period: '2026-08', view_bill_invoice_id: b.id, client_id: CI_CLIENT,
    });
    expect(n.status).toBe(201);
    expect((await request(app).post(`/api/trading-notes/${n.body.id}/approve`).set(auth(trader2)).send({ issued_date: '2026-09-15' })).status).toBe(200);
    // 1–15 Sep on 1,00,000, 16–30 Sep on 50,000: 493.15 + 246.58.
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(740);
  });

  it('charges no surcharge on a debit note raised for surcharge', async () => {
    bilateralTx({ lps: 12 });
    const b = bill({ client_name: CI_NAME });
    const n = await request(app).post('/api/trading-notes').set(auth(trader)).send({
      note_type: 'DEBIT', amount: 5000, reason_code: 'OTHER', reason: 'Late payment surcharge for August', billing_period: '2026-08', view_bill_invoice_id: b.id, client_id: CI_CLIENT,
    });
    await request(app).post(`/api/trading-notes/${n.body.id}/approve`).set(auth(trader2)).send({ issued_date: '2026-09-01' });
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(986);
  });

  it('shows the base rate of each FY the days fell in and every rate band', () => {
    bilateralTx({ lps: null });
    fySchedule();
    const b = bill({ invoice_amount: 1000000, invoice_date: '2027-03-08', invoice_due_date: '2027-03-15', breakup_json: null });
    const t = tradingLpsAsOf(row(b.id), '2027-04-30');
    const bands = lpsBands(t, '2027-04-01', '2027-04-30');
    expect(bands.map((x) => [x.from, x.to, x.days, x.base_pct, x.rate_pct])).toEqual([
      ['2027-04-01', '2027-04-14', 14, 13.7, 13.7],
      ['2027-04-15', '2027-04-30', 16, 13.7, 14.2],
    ]);
    expect(t.annual_pct).toBe(13.7);
    // Through the preview and onto the LPS bill, on a month that is over.
    setParam('lps_base_rate_schedule', JSON.stringify([{ from: '2025-04-01', pct: 13.85 }, { from: '2026-04-01', pct: 13.7 }]));
    const p = bill({ invoice_amount: 1000000, invoice_date: '2026-03-08', invoice_due_date: '2026-03-15', breakup_json: null });
    const pv = tradingLpsPreview('2026-04').rows.find((x) => x.invoice_id === p.id);
    expect(pv).toMatchObject({ base_pcts: [13.85, 13.7], rate_min_pct: 13.7, rate_max_pct: 14.2, base_pct: 13.7 });
    expect(pv.bands).toHaveLength(3);
    raiseTradingLpsBills({ period: '2026-04', invoiceIds: [p.id] });
    const [lps] = lpsBills(p.id);
    const br = JSON.parse(lps.breakup_json);
    expect(br.lps).toMatchObject({ base_pcts: [13.85, 13.7], rate_min_pct: 13.7, rate_max_pct: 14.2 });
    expect(br.lps.bands.map((x) => x.rate_pct)).toEqual([13.85, 13.7, 14.2]);
    expect(br.line_items[0].basis).toMatch(/16 d @ 13.85%.*14 d @ 13.7%.*16 d @ 14.2%/);
  });

  it('makes the receipt\'s recorder the rebate note\'s maker, who cannot approve it', async () => {
    bilateralTx({ rebate: 2 });
    const b = bill();
    await receipt(b.id, { received_amount: 98200, payment_date: '2026-08-30' });
    const [note] = rebateNotes(b.id);
    expect(note.created_by_id).toBeTruthy();
    expect(note.created_by).toMatch(/System \(prompt payment\) — receipt recorded by/);
    const self = await request(app).post(`/api/trading-notes/${note.id}/approve`).set(auth(trader)).send({});
    expect(self.status).toBe(403);
    expect((await request(app).post(`/api/trading-notes/${note.id}/approve`).set(auth(trader2)).send({})).status).toBe(200);
  });

  it('runs no surcharge on a rebate held back while its note awaits approval; it comes back if the note is rejected', async () => {
    bilateralTx({ rebate: 2, lps: 12 });
    const b = bill();
    await receipt(b.id, { received_amount: 98200, payment_date: '2026-08-28' });
    const [note] = rebateNotes(b.id);
    expect(note.status).toBe('DRAFT');
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(0);
    expect(tradingLpsPreview('2026-09').rows.find((x) => x.invoice_id === b.id)).toBeUndefined();
    const rej = await request(app).post(`/api/trading-notes/${note.id}/reject`).set(auth(trader2)).send({ reason: 'Not under this contract' });
    expect(rej.status).toBe(200);
    // 1,800 unpaid from 1 Sep at 12% for 30 days: 17.75.
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(18);
  });

  it('keeps TDS that Finance kept on a reversal as paid, so surcharge stops once the client pays the rest', async () => {
    bilateralTx({ lps: 12 });
    const b = bill({ client_name: CI_NAME });
    await receipt(b.id, { received_amount: 99000, tds_deducted: 1000, payment_date: '2026-09-15' });
    const p = db.prepare('SELECT id FROM view_bill_payments WHERE view_bill_invoice_id = ?').get(b.id);
    const rev = await request(app).post(`/api/view-bill-invoices/${b.id}/payments/${p.id}/reverse`).set(auth(finance))
      .send({ reason_code: 'BOUNCED_CHEQUE', reason: 'Cheque returned unpaid', reversal_date: '2026-09-20', keep_tds: true });
    expect(rev.status).toBe(201);
    expect(rev.body.standing.outstanding).toBe(99000);
    const r2 = await receipt(b.id, { received_amount: 99000, payment_date: '2026-09-25' });
    expect(r2.status).toBe(200);
    // 1–15 Sep on 1,00,000 (493.15), 16–25 Sep on 99,000 (325.48), then nothing.
    expect(tradingLpsAsOf(row(b.id), '2026-09-30').lps).toBe(819);
    expect(tradingLpsAsOf(row(b.id), '2026-10-31')).toMatchObject({ lps: 819, base: 0 });
  });

  it('works out no surcharge on a hand-entered bill, and says so on View Bills', async () => {
    const hand = bill({ bilateral_id: null, generated_from: null, breakup_json: null, invoice_no: 'ISET/SAMPLE/1' });
    expect(tradingLpsAsOf(hand, '2026-10-31').lps).toBe(0);
    expect(tradingLpsPreview('2026-10').rows.find((x) => x.invoice_id === hand.id)).toBeUndefined();
    const list = await request(app).get('/api/view-bill-invoices').query({ bill_type: 'BILATERAL_ENERGY' }).set(auth(trader));
    const r = list.body.find((x) => x.id === hand.id);
    expect(r.lps_accrued).toBeNull();
    expect(r.lps_note).toMatch(/Not computed: a hand-entered bill/);
  });

  it('taxes surcharge on a fee bill as the service it is, never as electricity', () => {
    bilateralTx({ lps: 12 });
    const sldc = bill({ bill_type: 'BILATERAL_SLDC', gst_amount: 0, breakup_json: JSON.stringify({ line_items: [] }) });
    expect(lpsTaxShare(sldc)).toMatchObject({ taxable_share: 1, charge_gst: true });
    const pv = tradingLpsPreview('2026-09').rows.find((x) => x.invoice_id === sldc.id);
    expect(pv.gst_treatment).toBe('GST 18%');
    expect(pv.gst_amount).toBe(Math.round(pv.lps_amount * 0.18));
    raiseTradingLpsBills({ period: '2026-09', invoiceIds: [sldc.id] });
    const line = JSON.parse(lpsBills(sldc.id)[0].breakup_json).line_items[0];
    expect(lineCode('TRADING_LPS', line)).toEqual({ kind: 'SAC', code: SAC_TRADING_SERVICE });
    // An energy bill's surcharge stays exempt.
    expect(lpsTaxShare({ bill_type: 'BILATERAL_ENERGY', invoice_amount: 100000, gst_amount: 0 }).taxable_share).toBe(0);
  });

  it('reads an old-style bill: no second rebate where it carried a Rebate line, no surcharge on its LPS lump sum', async () => {
    bilateralTx({ rebate: 2, lps: 12 });
    const old = bill({
      invoice_amount: 103200,
      breakup_json: JSON.stringify({ line_items: [
        ...ENERGY_LINES,
        { description: 'Late payment surcharge', basis: 'lump sum', amount: 5000 },
        { description: 'Rebate', basis: 'lump sum', amount: -1800 },
      ] }),
    });
    expect(rebateStatus(row(old.id))).toMatchObject({ eligible: false, reason: expect.stringMatching(/given on the bill as issued/) });
    const r = await receipt(old.id, { received_amount: 103200, payment_date: '2026-08-30' });
    expect(r.status).toBe(200);
    expect(rebateNotes(old.id)).toHaveLength(0);
    // Surcharge runs on 98,200 (the bill less its 5,000 LPS lump sum): 30 days
    // at 12%. (An open-access buyer, so the first bill's receipt stays on it.)
    const unpaid = bill({ client_name: CI_NAME, invoice_amount: 103200, breakup_json: JSON.parse(JSON.stringify(row(old.id).breakup_json)) });
    expect(tradingLpsAsOf(row(unpaid.id), '2026-09-30').lps).toBe(Math.round(98200 * 0.12 * 30 / 365));
    // NDMC's payment of the old bill as billed cleared its LPS line too: nothing
    // is left over to fall on its other bill, which runs on its full 1,00,000.
    const other = bill({ breakup_json: null });
    expect(tradingLpsAsOf(row(other.id), '2026-09-30').lps).toBe(986);
    expect(tradingLpsAsOf(row(old.id), '2026-09-30')).toMatchObject({ lps: 0, base: 0 });
  });

  it('records the receipt even when the rebate note cannot be drafted', async () => {
    bilateralTx({ rebate: 2 });
    const b = bill();
    db.exec(`CREATE TRIGGER t_block_rebate BEFORE INSERT ON trading_debit_credit_notes WHEN NEW.reason_code = 'REBATE'
             BEGIN SELECT RAISE(ABORT, 'blocked for the test'); END`);
    try {
      const r = await receipt(b.id, { received_amount: 98200, payment_date: '2026-08-30' });
      expect(r.status).toBe(200);
      expect(r.body.rebate.action).toBe('ERROR');
      expect(db.prepare('SELECT COUNT(*) c FROM view_bill_payments WHERE view_bill_invoice_id = ?').get(b.id).c).toBe(1);
    } finally {
      db.exec('DROP TRIGGER IF EXISTS t_block_rebate');
    }
  });

  it('reports an invoice-number clash as a fault, not as "already charged"', () => {
    bilateralTx({ lps: 12 });
    const a = bill();
    const b = bill();
    raiseTradingLpsBills({ period: '2026-09', invoiceIds: [a.id] });
    // Wind the series back so the next LPS bill would take the same number.
    db.prepare("UPDATE invoice_counters SET next_seq = next_seq - 1 WHERE series_type = 'LPS'").run();
    expect(() => raiseTradingLpsBills({ period: '2026-09', invoiceIds: [b.id] })).toThrow(/UNIQUE/);
    // The month's own index still says "already charged".
    const again = raiseTradingLpsBills({ period: '2026-09', invoiceIds: [a.id] });
    expect(again.raised).toHaveLength(0);
  });

  it('refuses at migration a CHECK list it cannot widen, naming the table', () => {
    const odd = new Database(':memory:');
    odd.exec(`CREATE TABLE view_bill_invoices (id TEXT PRIMARY KEY, bill_type TEXT NOT NULL CHECK (bill_type IN ('BILATERAL_SLDC', 'TRADING_MARGIN')),
      client_name TEXT, invoice_no TEXT, invoice_amount REAL, invoice_date TEXT, status TEXT)`);
    expect(() => migrateTradingLpsRebate(odd)).toThrow(/view_bill_invoices: its CHECK list could not be widened/);
    odd.close();
  });
});
