import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { auth, tokenFor } from './helpers/reia.js';
import { newId } from '../src/util.js';
import { seedRateMaster } from '../src/services/rateMaster.js';
import {
  SJVN_SUPPLIER, isOwnEntity, counterpartyName, lineCode, resolveGst, HSN_ELECTRICITY, SAC_TRADING_SERVICE,
} from '../src/services/tradingTaxProfile.js';
import { taxParticulars } from '../src/scripts/tradingViewBillPdf.js';

// Power Trading billing open items, 26-Nov-2026: GST by default on the margin
// and fee bills, DRAFT exchange contracts not billable, SJVN never its own
// client, the tax-invoice particulars on the PDF, and receipt reversal.

const CLIENT = 'TCL-OPEN-ITEMS';
const CONTRACT = 'EXC-OPEN-ITEMS';
const LUT = { gst_applicable: false, gst_exemption_ground: 'SEZ_LUT', gst_exemption_ref: 'AD0201260001234' };
let trader;
let finance;
let management;

function contract(status = 'DRAFT') {
  db.prepare(`INSERT INTO exchange_contracts (id, portfolio_id, loa_no, start_date, end_date, side, client_id, client_name,
      concerned_sldc, region, product, bidding_type, billing_type, trading_margin, status)
    VALUES (?, 'PF-1', 'EXC/LOA/OI', '2026-09-01', '2026-09-30', 'Buyer', ?, 'New Delhi Municipal Council',
      'Delhi', 'NR', 'DAM', 'Single', 'Weekly', 0.03, ?)`).run(CONTRACT, CLIENT, status);
}

/** A cleared 100 MW quarter-hour on 1-Sep: 25 MWh, margin ₹750. */
function clearedBid() {
  const bidId = newId('BID');
  db.prepare(`INSERT INTO bids (id, client_id, exchange, product, bid_date, delivery_date, quantum_mw, price_per_unit,
      cleared_quantum_mw, contract_id, status, created_by)
    VALUES (?, ?, 'IEX', 'DAM', '2026-09-01', '2026-09-01', 100, 4.2, 100, ?, 'CLEARED', 'SYSTEM')`).run(bidId, CLIENT, CONTRACT);
  db.prepare(`INSERT INTO bid_blocks (id, bid_id, time_block, quantum_mw, price_per_unit, cleared_quantum_mw, cleared_price, status)
    VALUES (?, ?, '00:00-00:15', 100, 4.2, 100, 4.5, 'CLEARED')`).run(newId('BLK'), bidId);
}

beforeEach(() => {
  for (const t of ['trading_debit_credit_notes', 'view_bill_payments', 'view_bill_invoices', 'bid_blocks', 'bid_events', 'bids',
    'bilateral_transactions', 'exchange_contracts', 'rate_master']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  db.prepare('DELETE FROM trading_clients WHERE id = ?').run(CLIENT);
  seedRateMaster();
  db.prepare("INSERT INTO trading_clients (id, name, client_type, status) VALUES (?, 'New Delhi Municipal Council', 'DISCOM', 'ACTIVE')").run(CLIENT);
  trader = tokenFor('TRADING_USER');
  finance = tokenFor('FINANCE_USER');
  management = tokenFor('MANAGEMENT');
});

const generate = (body) => request(app).post('/api/billing/generate').set(auth(trader))
  .send({ bill_type: 'TRADING_MARGIN', contract_id: CONTRACT, invoice_date: '2026-09-08', ...body });

describe('1. GST on margin and fee bills is charged by default', () => {
  it('charges 18% on the margin when the form says nothing about GST', async () => {
    contract('ACTIVE');
    clearedBid();
    const r = await generate({});
    expect(r.status).toBe(201);
    expect(r.body.gst_amount).toBe(135);
    expect(r.body.invoice_amount).toBe(885);
    expect(r.body.gst_exemption_ground).toBeNull();
  });

  it('refuses a bill with GST unticked and no legal ground', async () => {
    contract('ACTIVE');
    clearedBid();
    const r = await generate({ gst_applicable: false });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/gst_exemption_ground/);
  });

  it('records the zero-rating ground and LUT reference on a bill raised without GST', async () => {
    contract('ACTIVE');
    clearedBid();
    const r = await generate(LUT);
    expect(r.status).toBe(201);
    expect(r.body.gst_amount).toBe(0);
    const row = db.prepare('SELECT gst_exemption_ground, gst_exemption_ref FROM view_bill_invoices WHERE id = ?').get(r.body.id);
    expect(row).toEqual({ gst_exemption_ground: 'SEZ_LUT', gst_exemption_ref: 'AD0201260001234' });
  });

  it('does not take a made-up ground', () => {
    expect(() => resolveGst({ gst_applicable: false, gst_exemption_ground: 'PSU_CLIENT', gst_exemption_ref: 'AD0201260001234' }, 100))
      .toThrow(/gst_exemption_ground/);
    // Nothing taxable on the bill: nothing to exempt, so no ground is asked for.
    expect(resolveGst({ gst_applicable: false }, 0).applicable).toBe(true);
  });
});

describe('3. only an exchange contract in force is billable', () => {
  it('refuses a DRAFT contract on both billing routes', async () => {
    contract('DRAFT');
    const viaBill = await generate({ allow_zero_volume: true });
    expect(viaBill.status).toBe(400);
    expect(viaBill.body.error).toMatch(/DRAFT/);
    const viaContract = await request(app).post(`/api/exchange-contracts/${CONTRACT}/invoices`).set(auth(trader))
      .send({ bill_type: 'TRADING_MARGIN', allow_zero_volume: true });
    expect(viaContract.status).toBe(400);
    expect(viaContract.body.error).toMatch(/DRAFT/);
  });

  it('lists a DRAFT contract as not billable, and an active one as billable', async () => {
    contract('DRAFT');
    let list = await request(app).get('/api/billing/contracts').query({ bill_type: 'TRADING_MARGIN', client_id: CLIENT }).set(auth(trader));
    expect(list.body.find((c) => c.contract_id === CONTRACT).billable).toBe(false);
    // A bid that went live moves it to ACTIVE, even if the stored status lagged.
    clearedBid();
    list = await request(app).get('/api/billing/contracts').query({ bill_type: 'TRADING_MARGIN', client_id: CLIENT }).set(auth(trader));
    const row = list.body.find((c) => c.contract_id === CONTRACT);
    expect(row.billable).toBe(true);
    // The window has passed, so it reads COMPLETED — still billable for its last bills.
    expect(['ACTIVE', 'COMPLETED']).toContain(row.status);
  });

  it('bills a stale DRAFT once a bid has gone live under it', async () => {
    contract('DRAFT');
    clearedBid();
    const r = await generate({});
    expect(r.status).toBe(201);
  });

  it('shows the reason on the preview without refusing it', async () => {
    contract('DRAFT');
    const p = await request(app).post('/api/billing/preview').set(auth(trader))
      .send({ bill_type: 'TRADING_MARGIN', contract_id: CONTRACT });
    expect(p.status).toBe(200);
    expect(p.body.objection.error).toMatch(/DRAFT/);
  });
});

describe('4. SJVN is never its own client', () => {
  it('knows SJVN by its names, and not its subsidiaries', () => {
    for (const n of ['SJVN', 'sjvn ltd', 'SJVN Limited', 'Satluj Jal Vidyut Nigam Limited']) expect(isOwnEntity(n)).toBe(true);
    expect(isOwnEntity('SJVN Green Energy Limited')).toBe(false);
    expect(counterpartyName('SJVN', 'Kreate Energy (I) Pvt. Ltd.')).toBe('Kreate Energy (I) Pvt. Ltd.');
    expect(counterpartyName('SJVN', null)).toBeNull();
  });

  it('leaves SJVN out of the bill client list and bills the other party', async () => {
    db.prepare(`INSERT INTO bilateral_transactions (id, counterparty, procurer_name, quantum_mw, tariff_per_unit, start_date, end_date, status, contract_type)
      VALUES ('BIL-OI-1', 'Kreate Energy (I) Pvt. Ltd.', 'SJVN', 10, 4.5, '2026-09-01', '2026-09-30', 'ACTIVE', 'Bilateral'),
             ('BIL-OI-2', 'SJVN', NULL, 10, 4.5, '2026-09-01', '2026-09-30', 'ACTIVE', 'Bilateral')`).run();
    const r = await request(app).get('/api/billing/clients').set(auth(trader));
    const names = r.body.map((c) => c.name);
    expect(names).toContain('Kreate Energy (I) Pvt. Ltd.');
    expect(names.some(isOwnEntity)).toBe(false);
    const contracts = await request(app).get('/api/billing/contracts').query({ bill_type: 'BILATERAL_OA' }).set(auth(trader));
    expect(contracts.body.find((c) => c.contract_id === 'BIL-OI-1').client_name).toBe('Kreate Energy (I) Pvt. Ltd.');
    expect(contracts.body.find((c) => c.contract_id === 'BIL-OI-2')).toBeUndefined();
  });

  it('addresses the priced bill to the other party, not SJVN, when SJVN is the procurer', async () => {
    db.prepare(`INSERT INTO bilateral_transactions (id, counterparty, procurer_name, quantum_mw, tariff_per_unit, start_date, end_date, status, contract_type)
      VALUES ('BIL-OI-3', 'Kreate Energy (I) Pvt. Ltd.', 'SJVN', 10, 4.5, '2026-09-01', '2026-09-30', 'ACTIVE', 'Bilateral')`).run();
    const r = await request(app).post('/api/billing/preview').set(auth(trader))
      .send({ bill_type: 'BILATERAL_SLDC', contract_id: 'BIL-OI-3' });
    expect(r.status).toBe(200);
    expect(r.body.client_name).toBe('Kreate Energy (I) Pvt. Ltd.');
  });

  it('will not register SJVN as a trading client', async () => {
    const r = await request(app).post('/api/trading-clients').set(auth(trader)).send({ name: 'SJVN Ltd', client_type: 'TRADER' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/own client/);
  });
});

describe('5. the bill carries the tax-invoice particulars', () => {
  it('takes SJVN\'s PAN from inside its GSTIN', () => {
    expect(SJVN_SUPPLIER.gstin).toMatch(/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/);
    expect(SJVN_SUPPLIER.pan).toBe(SJVN_SUPPLIER.gstin.slice(2, 12));
  });

  it('codes electricity HSN 2716 and the desk\'s service SAC 996111', () => {
    expect(lineCode('BILATERAL_ENERGY', { description: 'Energy charges' })).toEqual({ kind: 'HSN', code: HSN_ELECTRICITY });
    expect(lineCode('EXCHANGE_ENERGY', { description: 'Trading margin', gst_taxable: true })).toEqual({ kind: 'SAC', code: SAC_TRADING_SERVICE });
    expect(lineCode('TRADING_MARGIN', { description: 'Trading margin' }).code).toBe('996111');
  });

  it('splits GST into CGST + SGST in Himachal and IGST elsewhere, and titles the bill by what is on it', () => {
    const lines = [{ description: 'Energy cleared', amount: 112500 }, { description: 'Trading margin', amount: 750, gst_taxable: true }];
    const inv = { bill_type: 'EXCHANGE_ENERGY', gst_amount: 135 };
    const delhi = taxParticulars(inv, lines, { gst_no: '07AAACN0255D1ZQ' });
    // A registered recipient gets a tax invoice; Rule 46A's invoice-cum-bill of
    // supply is for a recipient with no GSTIN.
    expect(delhi.title).toBe('TAX INVOICE');
    expect(taxParticulars(inv, lines, {}).title).toBe('INVOICE-CUM-BILL OF SUPPLY');
    expect(delhi.split).toEqual({ kind: 'INTER', igst: 135 });
    expect(delhi.exempt_value).toBe(112500);
    const hp = taxParticulars(inv, lines, { gst_no: '02AAACH0000A1Z5' });
    // Equal halves, to the paisa, adding back to the GST on the bill.
    expect(hp.split).toEqual({ kind: 'INTRA', cgst: 67.5, sgst: 67.5 });
    const odd = taxParticulars({ ...inv, gst_amount: 135.01 }, lines, { gst_no: '02AAACH0000A1Z5' }).split;
    expect(Math.round((odd.cgst + odd.sgst) * 100) / 100).toBe(135.01);
    expect(Math.round(Math.abs(odd.cgst - odd.sgst) * 100)).toBeLessThanOrEqual(1);
    expect(taxParticulars({ bill_type: 'BILATERAL_ENERGY', gst_amount: 0 }, [lines[0]]).title).toBe('BILL OF SUPPLY');
    expect(taxParticulars({ bill_type: 'TRADING_MARGIN', gst_amount: 135 }, [lines[1]]).title).toBe('TAX INVOICE');
    const sez = taxParticulars({ bill_type: 'TRADING_MARGIN', gst_amount: 0, gst_exemption_ground: 'SEZ_LUT' }, [lines[1]]);
    expect(sez.ground.endorsement).toMatch(/LETTER OF UNDERTAKING/);
  });

  it('serves the PDF', async () => {
    contract('ACTIVE');
    clearedBid();
    const bill = await generate({});
    const pdf = await request(app).get(`/api/view-bill-invoices/${bill.body.id}/pdf`).set(auth(trader));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });
});

describe('6. a receipt is reversed, never deleted', () => {
  let invoiceId;
  let paymentId;
  beforeEach(async () => {
    invoiceId = newId('VBI');
    db.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, status)
      VALUES (?, 'BILATERAL_SLDC', 'New Delhi Municipal Council', 'SJVN/BILAT/SLDC/NDMC/202609/77', 5900, '2026-09-05', 'ACTIVE')`).run(invoiceId);
    const p = await request(app).post(`/api/view-bill-invoices/${invoiceId}/payment`).set(auth(finance))
      .send({ received_amount: 5000, tds_deducted: 100, payment_date: '2026-09-20', bank_name: 'SBI', reference: 'CHQ 004512' });
    expect(p.status).toBe(200);
    paymentId = db.prepare('SELECT id FROM view_bill_payments WHERE view_bill_invoice_id = ?').get(invoiceId).id;
  });
  const reverse = (body, who = finance, pid = paymentId) => request(app)
    .post(`/api/view-bill-invoices/${invoiceId}/payments/${pid}/reverse`).set(auth(who)).send(body);

  it('is Finance\'s alone', async () => {
    expect((await reverse({ reason_code: 'BOUNCED_CHEQUE', reason: 'Bank memo 12-Oct' }, trader)).status).toBe(403);
    expect((await reverse({ reason_code: 'BOUNCED_CHEQUE', reason: 'Bank memo 12-Oct' }, management)).status).toBe(403);
  });

  it('needs a reason from the list and words to go with it', async () => {
    expect((await reverse({ reason: 'Bank memo 12-Oct' })).status).toBe(400);
    expect((await reverse({ reason_code: 'BOUNCED_CHEQUE' })).status).toBe(400);
    expect((await reverse({ reason_code: 'BOUNCED_CHEQUE', reason: 'Bank memo', reversal_date: '2026-09-01' })).status).toBe(400);
  });

  it('adds a linked negative row, keeps the receipt, and puts the outstanding back', async () => {
    const r = await reverse({ reason_code: 'BOUNCED_CHEQUE', reason: 'Cheque 004512 returned, bank memo 12-Oct' });
    expect(r.status).toBe(201);
    expect(r.body.standing.outstanding).toBe(5900);
    const rows = db.prepare('SELECT * FROM view_bill_payments WHERE view_bill_invoice_id = ? ORDER BY created_at, amount DESC').all(invoiceId);
    expect(rows).toHaveLength(2);
    const original = rows.find((x) => x.id === paymentId);
    expect(original.amount).toBe(5000);
    const rev = rows.find((x) => x.reverses_payment_id === paymentId);
    expect(rev.amount).toBe(-5000);
    expect(rev.tds_deducted).toBe(-100);
    expect(rev.reversal_reason_code).toBe('BOUNCED_CHEQUE');
    const detail = await request(app).get(`/api/view-bill-invoices/${invoiceId}`).set(auth(finance));
    expect(detail.body.payments.find((x) => x.id === paymentId).reversed_by_id).toBe(rev.id);
  });

  it('happens once, and a reversal is not itself reversed', async () => {
    const first = await reverse({ reason_code: 'WRONG_UTR', reason: 'UTR belongs to HPPC' });
    expect(first.status).toBe(201);
    expect((await reverse({ reason_code: 'WRONG_UTR', reason: 'UTR belongs to HPPC' })).status).toBe(409);
    expect((await reverse({ reason_code: 'OTHER', reason: 'undo the undo' }, finance, first.body.reversal_id)).status).toBe(409);
  });

  it('keeps the TDS when it already stands in Form 26AS', async () => {
    const r = await reverse({ reason_code: 'BOUNCED_CHEQUE', reason: 'Cheque returned; TDS in 26AS', keep_tds: true });
    expect(r.status).toBe(201);
    expect(r.body.standing.outstanding).toBe(5800);
  });

  it('lets the bill be paid again after a reversal', async () => {
    await reverse({ reason_code: 'BOUNCED_CHEQUE', reason: 'Cheque returned, memo 12-Oct' });
    const again = await request(app).post(`/api/view-bill-invoices/${invoiceId}/payment`).set(auth(finance))
      .send({ received_amount: 5800, tds_deducted: 100, payment_date: '2026-10-15', bank_name: 'SBI', reference: 'UTR SBIN0000001' });
    expect(again.status).toBe(200);
    expect(again.body.standing.outstanding).toBe(0);
  });
});
