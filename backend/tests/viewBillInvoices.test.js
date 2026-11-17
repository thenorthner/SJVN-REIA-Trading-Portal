import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { auth, tokenFor } from './helpers/reia.js';
import { newId } from '../src/util.js';
import { raiseInvoice } from '../src/services/billingRegister.js';

let trader;
let invoiceId;
let manualId;
let clientId;
let bilateralId;

beforeEach(() => {
  db.prepare('DELETE FROM trading_debit_credit_notes').run();
  db.prepare('DELETE FROM view_bill_payments').run();
  db.prepare('DELETE FROM view_bill_invoices').run();
  db.prepare('DELETE FROM exchange_contracts').run();
  db.prepare('DELETE FROM bilateral_transactions').run();
  db.prepare('DELETE FROM trading_clients').run();

  const entityId = newId('BUY');
  db.prepare(`INSERT INTO entities (id, entity_type, category, name, short_code, status)
              VALUES (?, 'BUYER', 'DISCOM', 'New Delhi Municipal Council', 'NDMC', 'APPROVED')`).run(entityId);
  clientId = newId('TCL');
  db.prepare(`INSERT INTO trading_clients (id, entity_id, name, client_type, status)
              VALUES (?, ?, 'New Delhi Municipal Council', 'DISCOM', 'ACTIVE')`).run(clientId, entityId);
  bilateralId = newId('BIL');
  db.prepare(`INSERT INTO bilateral_transactions
    (id, client_id, counterparty, quantum_mw, tariff_per_unit, purchase_rate_per_unit, sale_rate_per_unit, trading_margin_per_unit, start_date, end_date, status, contract_type, open_access_status)
    VALUES (?, ?, 'New Delhi Municipal Council', 100, 4.5, 4.47, 4.5, 0.03, '2026-09-01', '2026-09-30', 'ACTIVE', 'Bilateral', 'APPROVED')
  `).run(bilateralId, clientId);
  invoiceId = newId('VBI');
  db.prepare(`INSERT INTO view_bill_invoices
    (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, supply_from_date, supply_to_date, status, bilateral_id, quantum_mwh, rate_per_unit, gst_amount, breakup_json, settlement_basis, generated_from)
    VALUES (?, 'BILATERAL_ENERGY', 'New Delhi Municipal Council', 'SJVN/ENERGY/NDMC/202609/999', 225000, '2026-09-08', '2026-09-01', '2026-09-01', 'ACTIVE', ?, 25, 4.5, 0, '{"line_items":[{"description":"Energy charges","amount":225000}]}', 'FINAL', 'SETTLEMENT')
  `).run(invoiceId, bilateralId);
  // An invoice typed in from the ISET ledger, with no lines behind it.
  manualId = newId('VBI');
  db.prepare(`INSERT INTO view_bill_invoices
    (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, invoice_due_date, supply_from_date, supply_to_date, status)
    VALUES (?, 'BILATERAL_SLDC', 'New Delhi Municipal Council', 'SJVN/BILAT/SLDC/NDMC/202608/002', 5000, '2026-08-05', '2026-08-12', '2026-08-01', '2026-08-01', 'ACTIVE')
  `).run(manualId);
  trader = tokenFor('TRADING_USER');
});

const edit = (id, body, who = trader) => request(app).put(`/api/view-bill-invoices/${id}`).set(auth(who)).send(body);
const pay = (id, body, who = trader) => request(app).post(`/api/view-bill-invoices/${id}/payment`).set(auth(who)).send(body);
const cancel = (id, body, who = trader) => request(app).post(`/api/view-bill-invoices/${id}/cancel`).set(auth(who)).send(body);
const PAID = { payment_date: '2026-09-20', bank_name: 'SBI' };

describe('view bill invoices', () => {
  it('raises a debit note against a trading View Bills row', async () => {
    const note = await request(app).post('/api/trading-notes').set(auth(trader)).send({
      view_bill_invoice_id: invoiceId,
      note_type: 'DEBIT',
      billing_period: '2026-09',
      amount: 1200,
      reason_code: 'RATE_REVISION',
      reason: 'Final meter true-up',
    });
    expect(note.status).toBe(201);
    expect(note.body.client_name).toBe('New Delhi Municipal Council');

    const listed = await request(app).get('/api/trading-notes').set(auth(trader)).query({ view_bill_invoice_id: invoiceId });
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
  });

  it('downloads a row-level PDF for the trading invoice', async () => {
    const pdf = await request(app).get(`/api/view-bill-invoices/${invoiceId}/pdf`).set(auth(trader));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
  });
});

describe('editing a View Bills invoice', () => {
  it('keeps a bill raised from the settlement as issued, but takes its remarks', async () => {
    for (const body of [{ invoice_amount: 1 }, { client_name: 'Somebody Else' }, { invoice_date: '2026-09-09' }]) {
      const r = await edit(invoiceId, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toMatch(/raised from the settlement/);
    }
    const ok = await edit(invoiceId, { remarks: 'Sent to NDMC by post', invoice_amount: 225000 });
    expect(ok.status).toBe(200);
    expect(ok.body.remarks).toBe('Sent to NDMC by post');
    expect(ok.body.invoice_amount).toBe(225000);
  });

  it('refuses a hand-entered invoice values that cannot be right', async () => {
    for (const [body, msg] of [
      [{ invoice_amount: -5000 }, /above zero/],
      [{ invoice_amount: 'abc' }, /above zero/],
      [{ client_name: '   ' }, /client_name/],
      [{ invoice_date: '2026-02-30' }, /real date/],
      [{ invoice_date: '2026-10-10', invoice_due_date: '2026-10-01' }, /due date/],
      [{ supply_from_date: '2026-10-31', supply_to_date: '2026-10-01' }, /end before it starts/],
    ]) {
      const r = await edit(manualId, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toMatch(msg);
    }
    const row = db.prepare('SELECT invoice_amount, invoice_date, client_name FROM view_bill_invoices WHERE id = ?').get(manualId);
    expect(row).toEqual({ invoice_amount: 5000, invoice_date: '2026-08-05', client_name: 'New Delhi Municipal Council' });
    expect((await edit(manualId, { invoice_amount: 5100 })).body.invoice_amount).toBe(5100);
  });

  it('will not bring an invoice below what has been received on it', async () => {
    expect((await pay(manualId, { ...PAID, received_amount: 4000 })).status).toBe(200);
    const r = await edit(manualId, { invoice_amount: 3000 });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/already been received/);
  });
});

describe('recording payments', () => {
  it('adds each receipt to the last, and says what is left', async () => {
    const finance = tokenFor('FINANCE_USER');
    const first = await pay(invoiceId, { ...PAID, received_amount: 100000, tds_rate: 0.1, tds_deducted: 100 }, finance);
    expect(first.status).toBe(200);
    const second = await pay(invoiceId, { ...PAID, payment_date: '2026-09-25', received_amount: 50000 });
    expect(second.status).toBe(200);
    expect(second.body.received_amount).toBe(150000);
    expect(second.body.tds_deducted).toBe(100);
    expect(second.body.payment_date).toBe('2026-09-25');
    expect(second.body.standing.outstanding).toBe(74900);

    const detail = await request(app).get(`/api/view-bill-invoices/${invoiceId}`).set(auth(trader));
    expect(detail.body.payments).toHaveLength(2);
    const listed = await request(app).get('/api/view-bill-invoices').set(auth(trader)).query({ bill_type: 'BILATERAL_ENERGY' });
    expect(listed.body.find((r) => r.id === invoiceId).outstanding).toBe(74900);
  });

  it('refuses a receipt that cannot be right', async () => {
    for (const [body, msg] of [
      [{ ...PAID, received_amount: -100 }, /above zero/],
      [{ ...PAID }, /above zero/],
      [{ ...PAID, received_amount: 100, payment_date: '2026-02-30' }, /real date/],
      [{ ...PAID, received_amount: 100, payment_date: '2026-09-01' }, /before the invoice date/],
      [{ ...PAID, received_amount: 100, payment_date: '2099-01-01' }, /future/],
      [{ ...PAID, received_amount: 100, tds_rate: 150 }, /tds_rate/],
      [{ ...PAID, received_amount: 2250000 }, /outstanding/],
      [{ ...PAID, received_amount: 225000.5 }, /outstanding/],
    ]) {
      const r = await pay(invoiceId, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toMatch(msg);
    }
    expect((await pay(invoiceId, { ...PAID, received_amount: 100 }, tokenFor('MANAGEMENT'))).status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM view_bill_payments').get().n).toBe(0);
  });

  it('counts an approved credit note in what is owed', async () => {
    db.prepare(`INSERT INTO trading_debit_credit_notes (id, note_no, note_type, client_id, view_bill_invoice_id, billing_period, amount, taxable_amount, status, model, reason_code)
                VALUES (?, 'TCN/T/1', 'CREDIT', ?, ?, '2026-09', 25000, 25000, 'ISSUED', 'V2', 'RATE_REVISION')`).run(newId('TDN'), clientId, invoiceId);
    expect((await pay(invoiceId, { ...PAID, received_amount: 225000 })).status).toBe(400);
    expect((await pay(invoiceId, { ...PAID, received_amount: 200000 })).body.standing.outstanding).toBe(0);
  });
});

describe('cancelling a View Bills invoice', () => {
  it('needs a reason, and happens once', async () => {
    expect((await cancel(manualId, {})).status).toBe(400);
    const r = await cancel(manualId, { reason: 'Raised against the wrong discom' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'CANCELLED', cancel_reason: 'Raised against the wrong discom' });
    expect(r.body.cancelled_at).toBeTruthy();
    expect((await cancel(manualId, { reason: 'again' })).status).toBe(409);
    expect((await pay(manualId, { ...PAID, received_amount: 10 })).status).toBe(409);
    expect((await edit(manualId, { remarks: 'x' })).status).toBe(409);
  });

  it('leaves a bill with money or a note against it standing', async () => {
    await pay(manualId, { ...PAID, received_amount: 1000 });
    const paid = await cancel(manualId, { reason: 'x' });
    expect(paid.status).toBe(409);
    expect(paid.body.error).toMatch(/has been received/);

    await request(app).post('/api/trading-notes').set(auth(trader)).send({
      view_bill_invoice_id: invoiceId, note_type: 'DEBIT', billing_period: '2026-09', amount: 100, reason: 'True-up',
    });
    const noted = await cancel(invoiceId, { reason: 'x' });
    expect(noted.status).toBe(409);
    expect(noted.body.error).toMatch(/cancel it first/);
  });
});

describe('the View Bills list', () => {
  it('reads the status filter and searches as typed', async () => {
    await cancel(manualId, { reason: 'x' });
    const list = (q) => request(app).get('/api/view-bill-invoices').set(auth(trader)).query(q);
    expect((await list({ status: 'FOO' })).status).toBe(400);
    expect((await list({})).body.map((r) => r.id)).toEqual([invoiceId]);
    expect((await list({ status: 'CANCELLED' })).body.map((r) => r.id)).toEqual([manualId]);
    expect((await list({ status: 'ALL' })).body).toHaveLength(2);
    expect((await list({ q: '%', status: 'ALL' })).body).toHaveLength(0);
  });
});

describe('a note against a View Bills invoice', () => {
  // The bilateral contract is the generator's (Teesta); the bill goes to the buyer.
  beforeEach(() => {
    const teesta = newId('TCL');
    db.prepare(`INSERT INTO trading_clients (id, name, client_type, status) VALUES (?, 'Teesta Urja Ltd', 'GENERATOR', 'ACTIVE')`).run(teesta);
    db.prepare('UPDATE bilateral_transactions SET client_id = ? WHERE id = ?').run(teesta, bilateralId);
  });
  const raise = (body) => request(app).post('/api/trading-notes').set(auth(trader)).send({
    view_bill_invoice_id: invoiceId, note_type: 'DEBIT', billing_period: '2026-09', amount: 100, reason: 'True-up', ...body,
  });

  it("goes on the ledger of the client the invoice is addressed to", async () => {
    const r = await raise({});
    expect(r.status).toBe(201);
    expect(r.body.client_name).toBe('New Delhi Municipal Council');
  });

  it("is refused for another client, or against a cancelled bill", async () => {
    const teesta = db.prepare("SELECT id FROM trading_clients WHERE name = 'Teesta Urja Ltd'").get().id;
    expect((await raise({ client_id: teesta })).status).toBe(400);
    db.prepare("UPDATE view_bill_invoices SET status = 'CANCELLED' WHERE id = ?").run(invoiceId);
    expect((await raise({})).status).toBe(409);
  });
});

describe('the number on a raised bill', () => {
  it("carries the code of the buyer it is addressed to, not the generator's", () => {
    const teesta = newId('TCL');
    db.prepare(`INSERT INTO trading_clients (id, name, client_type, status) VALUES (?, 'Teesta Urja Ltd', 'GENERATOR', 'ACTIVE')`).run(teesta);
    const inv = raiseInvoice({
      bill_type: 'BILATERAL_OA',
      bilateral_id: bilateralId,
      client_id: teesta,
      invoice_date: '2026-11-03',
      priced: {
        client_name: 'New Delhi Municipal Council', buyer: 'New Delhi Municipal Council',
        invoice_amount: 1000, supply_from_date: '2026-10-01', supply_to_date: '2026-10-31',
        line_items: [{ description: 'Open access charges', amount: 1000 }], warnings: [],
        tds_rate: 0, tds_deducted: 0, gst_amount: 0, is_final: true,
      },
    });
    expect(inv.invoice_no).toMatch(/^SJVN\/BILAT\/OA\/NDMC\/202611\//);
  });
});
