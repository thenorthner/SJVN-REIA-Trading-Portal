import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../src/server.js';
import db from '../../src/db/index.js';
import { tokenFor, auth, makeContract, makeInvoice, resetReia } from '../helpers/reia.js';

// Reversing a posted REIA document in SAP (SAP team, 9-Dec-2026): FB08 for a
// document nothing has cleared, FBRA "reset and reverse" for a clearing;
// reason 01 and no posting date. The maker asks, a checker other than the
// asker approves; what the reversed row closed is open again.

const API = '/api/reia-sap-docs';
const BAPI_ENV = ['SAP_BAPI_ENABLED', 'SAP_BAPI_URL', 'SAP_USER', 'SAP_PASSWORD', 'SAP_CLIENT', 'SAP_BAPI_POSTING', 'SAP_BAPI_CUSTOMER', 'SAP_BAPI_USER', 'SAP_BAPI_PASSWORD', 'SAP_BAPI_CLIENT', 'SAP_PORTAL_REF_CODE'];
const PAST = '2026-06-10';

let maker; let checker; let contract;
const post = (body, token = maker) => request(app).post(API).set(auth(token)).send(body);
const act = (id, verb, body = {}, token = checker) => request(app).post(`${API}/${id}/${verb}`).set(auth(token)).send(body);
const row = (id) => db.prepare('SELECT * FROM reia_sap_documents WHERE id = ?').get(id);
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (objKey, message = 'posted') => answer({ RETURN: [{ TYPE: 'S', MESSAGE: message }], OBJ_KEY: objKey });

function vendorBill(over = {}) {
  return makeInvoice({ contract_id: contract.id, direction: 'SELLER_TO_SJVN', status: 'APPROVED', total_amount: 100000, issued_at: '2026-05-04 10:00:00', ...over });
}
function makeNote(invoiceId, type, amount) {
  const id = `NOTE-${Math.random().toString(16).slice(2, 10)}`;
  db.prepare(`
    INSERT INTO debit_credit_notes (id, note_no, note_type, invoice_id, contract_id, amount, status, issued_date)
    VALUES (?, ?, ?, ?, ?, ?, 'ISSUED', '2026-05-20')
  `).run(id, `${type[0]}N-${id}`, type, invoiceId, contract.id, amount);
  return id;
}

/** Draft, approve (no BAPI) and record by hand: a posted register row. */
async function posted(body, sapDocNo) {
  const d = await post({ posting_date: PAST, ...body });
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  expect((await act(d.body.id, 'approve')).status).toBe(200);
  const r = await act(d.body.id, 'record', { sap_doc_no: sapDocNo, posting_date: PAST, document_date: d.body.document_date });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

/** A posted bill and a posted payment of it, cleared in SAP (recorded by hand). */
async function paidBill() {
  const inv = vendorBill();
  const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '1900000100');
  const pay = await posted({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1900000100', rebate: 1000 }, '1500000100');
  const c = await act(pay.id, 'clear/record', { clear_doc_no: '100022100', clear_fiscal_year: '2026' });
  expect(c.body.clear_status, JSON.stringify(c.body)).toBe('CLEARED');
  return { inv, bill, pay };
}

function bapiOn() {
  Object.assign(process.env, { SAP_BAPI_ENABLED: 'true', SAP_BAPI_URL: 'http://sap.test/bapi', SAP_USER: 'RFCUSER', SAP_PASSWORD: 'secret', SAP_CLIENT: '200', SAP_PORTAL_REF_CODE: 'TST1' });
  db.prepare("UPDATE users SET sap_user_id = 'CHK' || rowid WHERE role IN ('REIA_CHECKER','REIA_APPROVER') AND sap_user_id IS NULL").run();
}

beforeEach(() => {
  resetReia();
  db.prepare('DELETE FROM debit_credit_notes').run();
  for (const k of BAPI_ENV) delete process.env[k];
  maker = tokenFor('REIA_MAKER');
  checker = tokenFor('REIA_CHECKER');
  contract = makeContract({ status: 'ACTIVE' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of BAPI_ENV) delete process.env[k];
});

describe('asking for a reversal', () => {
  it('the maker asks with a reason; a bill takes one FB08 step', async () => {
    const inv = vendorBill();
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '1900000001');
    expect((await act(bill.id, 'reversal', { reason: 'x' }, maker)).body.error).toMatch(/reason/);
    const r = await act(bill.id, 'reversal', { reason: 'Wrong amount booked' }, maker);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'POSTED', rev_status: 'REQUESTED', rev_reason: 'Wrong amount booked' });
    expect(r.body.rev_steps.map((s) => [s.tcode, s.doc_no, s.status])).toEqual([['FB08', '1900000001', 'PENDING']]);
    // Asked twice: refused.
    expect((await act(bill.id, 'reversal', { reason: 'Wrong amount again' }, maker)).status).toBe(409);
  });

  it('refuses a row a posted payment still uses, a draft, and Finance on a bill', async () => {
    const { bill } = await paidBill();
    const r = await act(bill.id, 'reversal', { reason: 'Wrong amount booked' }, maker);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Payment SDOC\/.* \(SAP doc 1500000100\) uses .*reverse it first/);
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id, posting_date: PAST });
    expect((await act(d.body.id, 'reversal', { reason: 'Wrong amount booked' }, maker)).body.error).toMatch(/draft; only a document posted in SAP/);
    const finance = tokenFor('FINANCE_USER');
    const b2 = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '1900000002');
    expect((await act(b2.id, 'reversal', { reason: 'Wrong amount booked' }, finance)).status).toBe(403);
  });

  it('while asked for, nothing is paid against it; it is withdrawn by its maker or turned down by a checker', async () => {
    const inv = vendorBill();
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '1900000003');
    await act(bill.id, 'reversal', { reason: 'Wrong amount booked' }, maker);
    const pay = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1900000003', posting_date: PAST });
    expect(pay.status).toBe(409);
    expect(pay.body.error).toMatch(/reversal asked for/);
    // Another maker may not withdraw it.
    expect((await act(bill.id, 'reversal/withdraw', {}, tokenFor('REIA_MAKER'))).status).toBe(403);
    const w = await act(bill.id, 'reversal/withdraw', {}, maker);
    expect(w.body).toMatchObject({ rev_status: null });
    expect(w.body.rev_message).toMatch(/withdrawn/);
    await act(bill.id, 'reversal', { reason: 'Wrong amount booked' }, maker);
    expect((await act(bill.id, 'reversal/withdraw', {})).body.error).toMatch(/reason/);
    const t = await act(bill.id, 'reversal/withdraw', { reason: 'Amount is right' });
    expect(t.body.rev_message).toMatch(/turned down by .*: Amount is right/);
    // Payable again.
    expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1900000003', posting_date: PAST })).status).toBe(201);
  });
});

describe('without the BAPI: reversed in SAP by hand and recorded', () => {
  it('a checker records the reversal; the bill is REVERSED and the portal bill may be booked again', async () => {
    const inv = vendorBill();
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '1900000004');
    await act(bill.id, 'reversal', { reason: 'Wrong amount booked' }, maker);
    const a = await act(bill.id, 'reversal/approve');
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/by hand \(FB08, reason 01\)/);
    expect((await act(bill.id, 'reversal/record', { rev_doc_no: '1900000004' })).body.error).toMatch(/being reversed/);
    const r = await act(bill.id, 'reversal/record', { rev_doc_no: '100022200' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'REVERSED', outstanding: 0, rev_status: 'DONE', rev_doc_no: '100022200', rev_fiscal_year: '2026' });
    expect(r.body.rev_steps[0]).toMatchObject({ status: 'DONE', via: 'MANUAL' });
    const again = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id, posting_date: PAST });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    const list = await request(app).get(API).set(auth(checker));
    expect(list.body.summary.by_status.REVERSED).toBe(1);
  });

  it('the checker who asked does not approve or record it', async () => {
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '1900000005');
    await act(bill.id, 'reversal', { reason: 'Wrong amount booked' });
    expect((await act(bill.id, 'reversal/record', { rev_doc_no: '100022201' })).status).toBe(403);
    expect((await act(bill.id, 'reversal/record', { rev_doc_no: '100022201' }, tokenFor('REIA_CHECKER'))).body.status).toBe('REVERSED');
  });
});

describe('through the BAPI', () => {
  it('a cleared payment: FBRA on its clearing, then FB08 on the payment; the bill is open again', async () => {
    const { bill, pay } = await paidBill();
    bapiOn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok('010002230010002026'))
      .mockResolvedValueOnce(ok('010002230110002026'));
    vi.stubGlobal('fetch', fetchMock);
    await act(pay.id, 'reversal', { reason: 'Paid the wrong vendor' }, maker);
    const a = await act(pay.id, 'reversal/approve');
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const [u1, i1] = fetchMock.mock.calls[0];
    const [u2, i2] = fetchMock.mock.calls[1];
    expect(u1).toMatch(/\/ResetClearing\?sap-client=200$/);
    expect(u2).toMatch(/\/Reverse\?sap-client=200$/);
    const b1 = JSON.parse(i1.body);
    const b2 = JSON.parse(i2.body);
    expect(b1).toMatchObject({ COMP_CODE: pay.company_code, CLEAR_DOC_NO: '0100022100', FISC_YEAR: '2026', REASON: '01', MODE: 'REVERSE' });
    expect(b2).toMatchObject({ DOC_NO: '1500000100', FISC_YEAR: '2026', REASON: '01' });
    for (const b of [b1, b2]) {
      expect(b).not.toHaveProperty('PSTNG_DATE');
      expect(b.USERNAME).toMatch(/^CHK/);
    }
    expect(a.body).toMatchObject({ status: 'REVERSED', rev_status: 'DONE', rev_doc_no: '100022301' });
    expect(a.body.rev_steps.map((s) => [s.tcode, s.rev_doc_no])).toEqual([['FBRA + FB08', '100022300'], ['FB08', '100022301']]);
    expect(row(bill.id).outstanding).toBe(100000);
    // The bill may now be reversed, or paid again.
    expect((await act(bill.id, 'reversal', { reason: 'Bill itself was wrong' }, maker)).status).toBe(200);
  });

  it('an adjustment: one FBRA; the bill and the note are open again', async () => {
    const inv = vendorBill();
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '1900000010');
    const cn = await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(inv.id, 'CREDIT', 15000) }, '1700000010');
    const adj = await posted({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: '1900000010', note_doc_no: '1700000010' }, '100022010');
    bapiOn();
    const fetchMock = vi.fn().mockResolvedValueOnce(answer({ RETURN: [{ TYPE: 'E', MESSAGE: 'Period 03 is not open' }] }));
    vi.stubGlobal('fetch', fetchMock);
    await act(adj.id, 'reversal', { reason: 'Adjusted the wrong note' }, maker);
    const a = await act(adj.id, 'reversal/approve');
    expect(a.body).toMatchObject({ status: 'POSTED', rev_status: 'FAILED' });
    expect(a.body.rev_message).toMatch(/FBRA \+ FB08 adjustment 100022010.*SAP refused it: Period 03 is not open/);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/ResetClearing/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).CLEAR_DOC_NO).toBe('0100022010');
    fetchMock.mockResolvedValueOnce(ok('010002240010002026'));
    const r = await act(adj.id, 'reversal/retry');
    expect(r.body).toMatchObject({ status: 'REVERSED', rev_doc_no: '100022400' });
    expect(row(bill.id).outstanding).toBe(100000);
    expect(row(cn.id).outstanding).toBe(15000);
    expect(r.body.rev_message).toMatch(/Open again: 1900000010 .*1700000010/);
  });

  it('no answer: the step is sent again, and SAP answers with the reversal it made', async () => {
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '1900000020');
    bapiOn();
    const fetchMock = vi.fn().mockRejectedValueOnce(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }));
    vi.stubGlobal('fetch', fetchMock);
    await act(bill.id, 'reversal', { reason: 'Booked twice' }, maker);
    const a = await act(bill.id, 'reversal/approve');
    expect(a.body).toMatchObject({ status: 'POSTED', rev_status: 'UNKNOWN' });
    expect(a.body.rev_steps[0].status).toBe('UNKNOWN');
    // Nothing new against it meanwhile.
    expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1900000020', posting_date: PAST })).status).toBe(409);
    fetchMock.mockResolvedValueOnce(answer({ RETURN: [{ TYPE: 'W', MESSAGE: 'Already reversed' }], OBJ_KEY: '010002250010002026' }));
    const r = await act(bill.id, 'reversal/retry');
    expect(r.body).toMatchObject({ status: 'REVERSED', rev_doc_no: '100022500' });
  });

  it('a step recorded by hand: only what is left goes to SAP', async () => {
    const { pay } = await paidBill();
    bapiOn();
    const fetchMock = vi.fn().mockResolvedValueOnce(ok('010002260010002026'));
    vi.stubGlobal('fetch', fetchMock);
    await act(pay.id, 'reversal', { reason: 'Paid the wrong vendor' }, maker);
    const p = await act(pay.id, 'reversal/record', { rev_doc_no: '100022599' });
    expect(p.body).toMatchObject({ status: 'POSTED', rev_status: 'PARTIAL' });
    expect(p.body.rev_message).toMatch(/next: FB08 payment 1500000100/);
    const r = await act(pay.id, 'reversal/retry');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/Reverse\?/);
    expect(r.body).toMatchObject({ status: 'REVERSED', rev_doc_no: '100022600' });
  });

  it('SAP\'s own refusal (TDS already deposited) is shown as SAP gave it, and the row stays posted', async () => {
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '1900000030');
    bapiOn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(answer({ RETURN: [{ TYPE: 'E', MESSAGE: 'Withholding tax already remitted; document cannot be reversed' }] })));
    await act(bill.id, 'reversal', { reason: 'Booked twice' }, maker);
    const a = await act(bill.id, 'reversal/approve');
    expect(a.body).toMatchObject({ status: 'POSTED', rev_status: 'FAILED' });
    expect(a.body.rev_message).toMatch(/Withholding tax already remitted; document cannot be reversed/);
    expect(row(bill.id).outstanding).toBe(100000);
  });

  it('a checker with no SAP user ID cannot send it', async () => {
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '1900000040');
    bapiOn();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await act(bill.id, 'reversal', { reason: 'Booked twice' }, maker);
    const nobody = tokenFor('REIA_CHECKER', { name: 'No Id Checker' });
    const a = await act(bill.id, 'reversal/approve', {}, nobody);
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/no SAP user ID/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(row(bill.id).rev_status).toBe('REQUESTED');
  });
});
