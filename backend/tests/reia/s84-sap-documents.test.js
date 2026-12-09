import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../src/server.js';
import db from '../../src/db/index.js';
import { tokenFor, auth, makeContract, makeInvoice, resetReia } from '../helpers/reia.js';
import { approveDocument, markNotInSap, bapiRequest } from '../../src/services/reiaSapDocuments.js';
import { scrub } from '../../src/services/reiaBeta.js';

// REIA's own SAP documents ("Debit Note, Credit Note, Payment fields at Portal
// Level", 27-Nov-2026; docs/sap-fi-posting/REIA_SAP_Documents_Design.md):
// the maker fills in a bill booking, a note, an adjustment or a payment; the
// checker approves it and the BAPI gives SAP's number. Without the BAPI the row
// waits APPROVED and the checker records the number SAP gave by hand. The
// register keeps what is open on each SAP document.

const API = '/api/reia-sap-docs';
const BAPI_ENV = ['SAP_BAPI_ENABLED', 'SAP_BAPI_URL', 'SAP_USER', 'SAP_PASSWORD', 'SAP_CLIENT', 'SAP_BAPI_POSTING', 'SAP_BAPI_CUSTOMER', 'SAP_BAPI_USER', 'SAP_BAPI_PASSWORD', 'SAP_BAPI_CLIENT', 'SAP_PORTAL_REF_CODE'];
const PAST = '2026-06-10';

let maker; let checker; let contract;
const post = (body, token = maker) => request(app).post(API).set(auth(token)).send(body);
const act = (id, verb, body = {}, token = checker) => request(app).post(`${API}/${id}/${verb}`).set(auth(token)).send(body);
const row = (id) => db.prepare('SELECT * FROM reia_sap_documents WHERE id = ?').get(id);
const lines = (doc) => doc.gl_lines.map((l) => [l.dr_cr, l.account_type === 'GL' ? l.gl_code : `${l.account_type}:${l.party_no}`, l.amount]);

function vendorBill(over = {}) {
  return makeInvoice({ contract_id: contract.id, direction: 'SELLER_TO_SJVN', status: 'APPROVED', total_amount: 100000, issued_at: '2026-05-04 10:00:00', ...over });
}
function buyerBill(over = {}) {
  return makeInvoice({ contract_id: contract.id, direction: 'SJVN_TO_BUYER', status: 'SENT', total_amount: 120000, issued_at: '2026-05-05 10:00:00', ...over });
}
function makeNote(invoiceId, type, amount, over = {}) {
  const id = `NOTE-${Math.random().toString(16).slice(2, 10)}`;
  db.prepare(`
    INSERT INTO debit_credit_notes (id, note_no, note_type, invoice_id, contract_id, amount, status, issued_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, `${type[0]}N-${id}`, type, invoiceId, contract.id, amount, over.status || 'ISSUED', over.issued_date || '2026-05-20');
  return db.prepare('SELECT * FROM debit_credit_notes WHERE id = ?').get(id);
}

/** Draft, approve (no BAPI) and record by hand: a posted register row. */
async function posted(body, sapDocNo) {
  const d = await post({ posting_date: PAST, ...body });
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  const a = await act(d.body.id, 'approve');
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  const r = await act(d.body.id, 'record', { sap_doc_no: sapDocNo, posting_date: PAST, document_date: d.body.document_date });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

function bapiOn() {
  Object.assign(process.env, { SAP_BAPI_ENABLED: 'true', SAP_BAPI_URL: 'http://sap.test/bapi', SAP_USER: 'RFCUSER', SAP_PASSWORD: 'secret', SAP_CLIENT: '200', SAP_PORTAL_REF_CODE: 'TST1' });
  // Each checker sends under their own SAP user ID (9-Dec-2026).
  db.prepare("UPDATE users SET sap_user_id = 'CHK' || rowid WHERE role IN ('REIA_CHECKER','REIA_APPROVER') AND sap_user_id IS NULL").run();
}
const sapIdOf = (token) => db.prepare('SELECT sap_user_id FROM users WHERE id = ?').get(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).id)?.sap_user_id;
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The seller already past the 194Q 50 lakh limit this FY (booked in SAP outside the portal). */
function aboveLimit(partyNo = '100234', purchases = 6000000) {
  db.prepare("INSERT OR REPLACE INTO reia_sap_tds_opening (party_key, fiscal_year, purchases) VALUES (?, '2026', ?)").run(`VENDOR:${partyNo}`, purchases);
}

beforeEach(() => {
  resetReia();
  db.prepare('DELETE FROM debit_credit_notes').run();
  db.prepare('DELETE FROM reia_sap_tds_opening').run();
  for (const k of BAPI_ENV) delete process.env[k];
  maker = tokenFor('REIA_MAKER');
  checker = tokenFor('REIA_CHECKER');
  contract = makeContract({ status: 'ACTIVE' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of BAPI_ENV) delete process.env[k];
});

describe('the TMG', () => {
  it('is seeded with the ten GLs of the note, company code 1000 and plant 1040', async () => {
    const r = await request(app).get(`${API}/config`).set(auth(checker));
    expect(r.status).toBe(200);
    const map = Object.fromEntries(r.body.gl_map.map((g) => [g.gl_type, g.gl_code]));
    expect(map).toEqual({
      PURCHASE: '562401', REBATE_VENDOR: '562403', LPS_VENDOR: '765814', SALES: '562402', REBATE_CUSTOMER: '765813',
      LPS_CUSTOMER: '620101', BANK_IN: '240611', BANK_OUT: '240612', RECON_CUSTOMER: '320415', RECON_VENDOR: '410005',
    });
    expect(r.body.gl_map.every((g) => g.company_code === '1000' && g.plant === '1040')).toBe(true);
    expect(r.body.recon).toEqual({ CUSTOMER: '320415', VENDOR: '410005' });
    expect(r.body.bapi.ready).toBe(false);
    expect(r.body.doc_types.CREDIT_NOTE).toEqual({ VENDOR: 'KG', CUSTOMER: 'DG' });
  });

  it('is edited by a platform admin, audited, and not by the desk', async () => {
    const admin = tokenFor('SJVN_ADMIN');
    const ok = await request(app).put(`${API}/gl-map/SGL-BANK_IN`).set(auth(admin)).send({ gl_code: '240399' });
    expect(ok.status).toBe(200);
    expect(ok.body.gl_code).toBe('240399');
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'REIA_SAP_GL_MAP_UPDATED'").get()).toBeTruthy();
    expect((await request(app).put(`${API}/gl-map/SGL-BANK_IN`).set(auth(checker)).send({ gl_code: '240611' })).status).toBe(403);
    expect((await request(app).put(`${API}/gl-map/SGL-BANK_IN`).set(auth(admin)).send({ gl_code: '24x' })).status).toBe(400);
    await request(app).put(`${API}/gl-map/SGL-BANK_IN`).set(auth(admin)).send({ gl_code: '240611' });
  });
});

describe('drafts and their GL lines', () => {
  it('books a vendor bill: Dr REIA Purchase, Cr the vendor', async () => {
    const inv = vendorBill();
    const r = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id, posting_date: PAST });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'DRAFT', amount: 100000, party_no: '100234', document_date: '2026-05-04', posting_date: PAST, fiscal_year: '2026', invoice_no: inv.invoice_no });
    expect(r.body.ref_no).toMatch(/^SDOC\/2026-27\/\d{6}$/);
    expect(lines(r.body)).toEqual([['DR', '562401', 100000], ['CR', 'VENDOR:100234', 100000]]);
    expect(r.body.gl_lines[1].recon_gl).toBe('410005');
  });

  it('books a customer bill: Dr the customer, Cr REIA Sales', async () => {
    const inv = buyerBill();
    const r = await post({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: inv.id, posting_date: PAST });
    expect(r.status).toBe(201);
    expect(lines(r.body)).toEqual([['DR', 'CUSTOMER:200111', 120000], ['CR', '562402', 120000]]);
    expect(r.body.gl_lines[0].recon_gl).toBe('320415');
  });

  it('books debit and credit notes on each side', async () => {
    const vb = vendorBill();
    const cb = buyerBill();
    const vdn = await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(vb.id, 'DEBIT', 5000).id, posting_date: PAST });
    expect(lines(vdn.body)).toEqual([['DR', '562401', 5000], ['CR', 'VENDOR:100234', 5000]]);
    const vcn = await post({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(vb.id, 'CREDIT', 4000).id, posting_date: PAST });
    expect(lines(vcn.body)).toEqual([['DR', 'VENDOR:100234', 4000], ['CR', '562401', 4000]]);
    const cdn = await post({ doc_kind: 'DEBIT_NOTE', side: 'CUSTOMER', party_no: '200111', note_id: makeNote(cb.id, 'DEBIT', 3000).id, posting_date: PAST });
    expect(lines(cdn.body)).toEqual([['DR', 'CUSTOMER:200111', 3000], ['CR', '562402', 3000]]);
    const ccn = await post({ doc_kind: 'CREDIT_NOTE', side: 'CUSTOMER', party_no: '200111', note_id: makeNote(cb.id, 'CREDIT', 2000).id, posting_date: PAST });
    expect(lines(ccn.body)).toEqual([['DR', '562402', 2000], ['CR', 'CUSTOMER:200111', 2000]]);
    // A note typed by hand, with no portal note, takes the amount given.
    const free = await post({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', amount: 1234.567, posting_date: PAST });
    expect(free.status).toBe(201);
    expect(free.body.amount).toBe(1234.57);
  });

  it('refuses what does not fit', async () => {
    const vb = vendorBill();
    expect((await post({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '1', invoice_id: vb.id })).body.error).toMatch(/vendor bill/);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: 'AB12', invoice_id: vb.id })).body.error).toMatch(/digits only/);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '12345678901', invoice_id: vb.id })).status).toBe(400);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vendorBill({ status: 'DRAFT' }).id })).body.error).toMatch(/only an issued bill/);
    expect((await post({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '1', note_id: makeNote(vb.id, 'DEBIT', 10).id })).body.error).toMatch(/not a credit note/);
    expect((await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '1', amount: 0 })).body.error).toMatch(/more than zero/);
    // One live booking per portal bill.
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vb.id })).status).toBe(201);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vb.id })).status).toBe(409);
  });

  it('refuses a date in the future, and a document date after the posting date', async () => {
    const vb = vendorBill();
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vb.id, posting_date: '2099-01-01' })).body.error).toMatch(/future/);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vb.id, posting_date: '2026-02-30' })).body.error).toMatch(/real date/);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vb.id, document_date: '2026-06-11', posting_date: PAST })).body.error).toMatch(/after the posting date/);
  });
});

describe('approval without the BAPI, and SAP\'s number recorded by hand', () => {
  it('is not the preparer\'s', async () => {
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vendorBill().id, posting_date: PAST });
    // The maker has no approve button at all...
    expect((await act(d.body.id, 'approve', {}, maker)).status).toBe(403);
    // ...and whoever prepared a row cannot approve it under any role.
    const preparer = db.prepare('SELECT created_by_id FROM reia_sap_documents WHERE id = ?').get(d.body.id).created_by_id;
    await expect(approveDocument(d.body.id, { id: preparer, name: 'same person', role: 'REIA_CHECKER' })).rejects.toMatchObject({ status: 403 });
  });

  it('leaves the row APPROVED with no number, and says so', async () => {
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vendorBill().id, posting_date: PAST });
    const a = await act(d.body.id, 'approve');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ status: 'APPROVED', sap_doc_no: null, sap_message: 'SAP BAPI not connected — no document number yet' });
    expect(a.body.approved_by).toBeTruthy();
    // Sending needs the BAPI.
    expect((await act(d.body.id, 'send')).body.error).toMatch(/not connected/);
  });

  it('records SAP\'s number: POSTED, outstanding open, the party number remembered', async () => {
    const inv = vendorBill();
    const doc = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '5100000001');
    expect(doc).toMatchObject({ status: 'POSTED', sap_doc_no: '5100000001', posted_via: 'MANUAL', outstanding: 100000, fiscal_year: '2026' });
    expect(db.prepare('SELECT sap_vendor_no FROM entities WHERE id = ?').get(contract.seller_id).sap_vendor_no).toBe('100234');
    // The next booking for that seller takes the number when it is left blank.
    const next = await post({ doc_kind: 'BILL', side: 'VENDOR', invoice_id: vendorBill().id, posting_date: PAST });
    expect(next.body.party_no).toBe('100234');
    // The candidates list shows it booked and the number remembered.
    const c = await request(app).get(`${API}/candidates?kind=BILL&side=VENDOR`).set(auth(maker));
    const item = c.body.items.find((i) => i.invoice_id === inv.id);
    expect(item).toMatchObject({ booked_ref: doc.ref_no, party_no: '100234', amount: 100000, entity_id: contract.seller_id });
    // The same SAP number cannot be recorded twice in a year.
    const other = await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '100234', amount: 10, posting_date: PAST });
    await act(other.body.id, 'approve');
    expect((await act(other.body.id, 'record', { sap_doc_no: '5100000001' })).status).toBe(409);
  });
});

describe('adjustment', () => {
  it('a credit note brings the bill\'s outstanding down; the bill and note close', async () => {
    const inv = vendorBill();
    await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '5100000010');
    const cn = await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(inv.id, 'CREDIT', 15000).id }, '5100000011');
    const d = await post({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: '5100000010', note_doc_no: '5100000011', posting_date: PAST });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body).toMatchObject({ amount: 85000, party_no: '100234', invoice_id: inv.id });
    expect(lines(d.body)).toEqual([['DR', 'VENDOR:100234', 100000], ['CR', 'VENDOR:100234', 15000], ['CR', 'VENDOR:100234', 85000]]);
    // The lookup shows both papers and the note still waiting.
    const look = await request(app).get(`${API}/lookup?doc_no=5100000010&side=VENDOR`).set(auth(maker));
    expect(look.body).toMatchObject({ outstanding: 100000, invoice_pdf: `/api/invoices/${inv.id}/pdf` });
    expect(look.body.blockers.map((b) => b.sap_doc_no)).toEqual(['5100000011']);
    await act(d.body.id, 'approve');
    const r = await act(d.body.id, 'record', { sap_doc_no: '5100000012' });
    expect(r.body).toMatchObject({ status: 'POSTED', outstanding: 85000 });
    expect(row(cn.id).outstanding).toBe(0);
    expect(db.prepare("SELECT outstanding FROM reia_sap_documents WHERE sap_doc_no = '5100000010'").get().outstanding).toBe(0);
  });

  it('a debit note puts it up, on the customer side', async () => {
    const inv = buyerBill();
    await posted({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: inv.id }, '9000000001');
    await posted({ doc_kind: 'DEBIT_NOTE', side: 'CUSTOMER', party_no: '200111', note_id: makeNote(inv.id, 'DEBIT', 6000).id }, '9000000002');
    const d = await post({ doc_kind: 'ADJUSTMENT', side: 'CUSTOMER', billing_doc_no: '9000000001', note_doc_no: '9000000002', posting_date: PAST });
    expect(d.body.amount).toBe(126000);
    expect(lines(d.body)).toEqual([['CR', 'CUSTOMER:200111', 120000], ['CR', 'CUSTOMER:200111', 6000], ['DR', 'CUSTOMER:200111', 126000]]);
  });

  it('refuses a credit note larger than the bill, another party, a note of another bill, and a document already in use', async () => {
    const inv = vendorBill();
    await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '5100000020');
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', amount: 150000 }, '5100000021');
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '777777', amount: 100 }, '5100000022');
    const otherBill = vendorBill();
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(otherBill.id, 'CREDIT', 100).id }, '5100000023');
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', amount: 500 }, '5100000024');
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', amount: 600 }, '5100000025');
    const adj = (note, extra = {}) => post({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: '5100000020', note_doc_no: note, posting_date: PAST, ...extra });
    expect((await adj('5100000021')).body.error).toMatch(/more than what billing doc/);
    expect((await adj('5100000022')).body.error).toMatch(/vendor 100234 and the note for 777777/);
    expect((await adj('5100000023')).body.error).toMatch(/is on bill .* not on/);
    expect((await adj('5100000024', { party_no: '999' })).body.error).toMatch(/not the party/);
    expect((await adj('5100000099')).body.error).toMatch(/No posted debit\/credit note/);
    const first = await adj('5100000024');
    expect(first.status).toBe(201);
    const again = await adj('5100000025');
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already used by SDOC/);
    // Cancelled, the bill is free again.
    expect((await act(first.body.id, 'cancel', { reason: 'Wrong note picked' }, maker)).body.status).toBe('CANCELLED');
    expect((await adj('5100000025')).status).toBe(201);
  });
});

describe('payment', () => {
  it('waits for the bill\'s credit note to be adjusted, then clears the revised outstanding (vendor)', async () => {
    const inv = vendorBill();
    await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '5100000030');
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(inv.id, 'CREDIT', 10000).id }, '5100000031');
    const finance = tokenFor('FINANCE_USER');
    const early = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '5100000030', posting_date: PAST }, finance);
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/Adjust CN 5100000031/);
    await posted({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: '5100000030', note_doc_no: '5100000031' }, '5100000032');

    expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '5100000032', rebate: 90001, posting_date: PAST }, finance)).body.error).toMatch(/more than the outstanding/);
    const pay = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '5100000032', rebate: 900, lps: 250, posting_date: PAST }, finance);
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(pay.body).toMatchObject({ amount: 90000, rebate: 900, lps: 250, bank_amount: 89350 });
    expect(lines(pay.body)).toEqual([['DR', 'VENDOR:100234', 90000], ['DR', '765814', 250], ['CR', '562403', 900], ['CR', '240612', 89350]]);
    await act(pay.body.id, 'approve');
    const done = await act(pay.body.id, 'record', { sap_doc_no: '1500000001' });
    expect(done.body.status).toBe('POSTED');
    expect(db.prepare("SELECT outstanding FROM reia_sap_documents WHERE sap_doc_no = '5100000032'").get().outstanding).toBe(0);
    // Nothing left to pay.
    expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '5100000032', posting_date: PAST }, finance)).body.error).toMatch(/nothing outstanding/);
  });

  it('customer: Dr bank and rebate, Cr the customer and LPS', async () => {
    const inv = buyerBill();
    await posted({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: inv.id }, '9000000010');
    expect((await post({ doc_kind: 'PAYMENT', side: 'CUSTOMER', against_doc_no: '9000000010', lps: -1, posting_date: PAST })).body.error).toMatch(/cannot be negative/);
    const pay = await post({ doc_kind: 'PAYMENT', side: 'CUSTOMER', against_doc_no: '9000000010', rebate: 1800, lps: 0, posting_date: PAST });
    expect(pay.status).toBe(201);
    expect(pay.body.bank_amount).toBe(118200);
    expect(lines(pay.body)).toEqual([['DR', '240611', 118200], ['DR', '765813', 1800], ['CR', 'CUSTOMER:200111', 120000]]);
    // The bill is held by that draft until it is posted or cancelled.
    expect((await post({ doc_kind: 'PAYMENT', side: 'CUSTOMER', against_doc_no: '9000000010', posting_date: PAST })).body.error).toMatch(/already used by SDOC/);
  });
});

describe('through the BAPI', () => {
  async function draftBill() {
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id, posting_date: PAST });
    expect(d.status).toBe(201);
    return d.body;
  }

  it('posts on approval with SAP\'s BELNR from OBJ_KEY, and sends the BAPI\'s shape', async () => {
    bapiOn();
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'Document posted successfully: BKPFF 5100000777' }], OBJ_KEY: '510000077710002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const d = await draftBill();
    const a = await act(d.id, 'approve');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ status: 'POSTED', sap_doc_no: '5100000777', fiscal_year: '2026', posted_via: 'BAPI', outstanding: 100000 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://sap.test/bapi/AccDocumentPost?sap-client=200');
    const sent = JSON.parse(init.body);
    expect(sent.DOCUMENTHEADER).toMatchObject({ COMP_CODE: '1000', DOC_TYPE: 'KR', PSTNG_DATE: '20260610', DOC_DATE: '20260504', FISC_YEAR: '2026' });
    expect(sent.DOCUMENTHEADER.REF_DOC_NO.length).toBeLessThanOrEqual(16);
    expect(sent.ACCOUNTGL).toEqual([expect.objectContaining({ GL_ACCOUNT: '0000562401', PLANT: '1040' })]);
    expect(sent.ACCOUNTPAYABLE).toEqual([expect.objectContaining({ VENDOR_NO: '0000100234' })]);
    expect(sent.CURRENCYAMOUNT.map((c) => c.AMT_DOCCUR)).toEqual([100000, -100000]);
    // Without SAP_BAPI_POSTING: an FI posting, and no assignment or TDS guessed.
    expect(sent.DOCUMENTHEADER.BUS_ACT).toBe('RFBU');
    expect(sent.ACCOUNTGL[0]).not.toHaveProperty('COSTCENTER');
    expect(sent.ACCOUNTPAYABLE[0]).not.toHaveProperty('BUSINESSPLACE');
    expect(sent).not.toHaveProperty('ACCOUNTWT');
    const detail = await request(app).get(`${API}/${d.id}`).set(auth(maker));
    expect(detail.body.sap_request.DOCUMENTHEADER.DOC_TYPE).toBe('KR');
    expect(detail.body.sap_response.OBJ_KEY).toBe('510000077710002026');
  });

  it('logs in to the BAPI system with its own client, user and password, leaving the OData login alone', async () => {
    bapiOn();
    Object.assign(process.env, { SAP_BAPI_CLIENT: '900', SAP_BAPI_USER: 'BAPIUSER', SAP_BAPI_PASSWORD: 'bapi-pw' });
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000500010002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const d = await draftBill();
    expect((await act(d.id, 'approve')).body.status).toBe('POSTED');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://sap.test/bapi/AccDocumentPost?sap-client=900');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('BAPIUSER:bapi-pw').toString('base64')}`);
    // The login is the portal's technical user; the document is entered under the checker's own SAP ID.
    expect(JSON.parse(init.body).DOCUMENTHEADER.USERNAME).toBe(sapIdOf(checker));
    // The shared settings the OData services use are untouched.
    expect(process.env.SAP_CLIENT).toBe('200');
  });

  it('enters each document under its sender\'s own SAP ID, and records who sent it', async () => {
    bapiOn();
    const other = tokenFor('REIA_CHECKER', { name: 'Second Checker' });
    bapiOn();
    expect(sapIdOf(other)).not.toBe(sapIdOf(checker));
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000500110002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const d = await draftBill();
    const a = await act(d.id, 'approve', {}, other);
    expect(a.body).toMatchObject({ status: 'POSTED', sap_username: sapIdOf(other), sent_by: 'Second Checker' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).DOCUMENTHEADER.USERNAME).toBe(sapIdOf(other));
    expect(row(d.id).sap_username).not.toBe('RFCUSER');
  });

  it('a checker with no SAP user ID approves but does not send; sending asks for the ID', async () => {
    bapiOn();
    const noId = tokenFor('REIA_CHECKER', { name: 'No Sap Id' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const d = await draftBill();
    const a = await act(d.id, 'approve', {}, noId);
    expect(a.status).toBe(200);
    expect(a.body.status).toBe('APPROVED');
    expect(a.body.sap_message).toMatch(/No Sap Id has no SAP user ID/);
    const s = await act(d.id, 'send', {}, noId);
    expect(s.status).toBe(400);
    expect(s.body.error).toMatch(/no SAP user ID on the portal/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(row(d.id).status).toBe('APPROVED');
    // A checker who has one sends it.
    fetchMock.mockResolvedValueOnce(answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000500210002026' }));
    const ok = await act(d.id, 'send');
    expect(ok.body).toMatchObject({ status: 'POSTED', sap_username: sapIdOf(checker) });
  });

  it('carries the cost centre, business place, section code and TDS of SAP_BAPI_POSTING, as the FB60 test did', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = JSON.stringify({
      COSTCENTER: { PURCHASE: '1040000000', BANK_OUT: '' },
      VENDOR: { BUSINESSPLACE: 'dl07', SECTIONCODE: '1040', PROFIT_CTR: '1040' },
      TDS: { WT_TYPE: 'CI', WT_CODE: 'CI' },
    });
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000332210002026' }));
    vi.stubGlobal('fetch', fetchMock);
    aboveLimit();
    const d = await draftBill();
    await act(d.id, 'approve');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.ACCOUNTGL).toEqual([expect.objectContaining({ GL_ACCOUNT: '0000562401', COSTCENTER: '1040000000' })]);
    expect(sent.ACCOUNTPAYABLE).toEqual([expect.objectContaining({ VENDOR_NO: '0000100234', BUSINESSPLACE: 'DL07', SECTIONCODE: '1040', PROFIT_CTR: '1040' })]);
    // The vendor line is a credit, the purchase a debit (keys 31 and 40 in FB03).
    const vendorItem = sent.ACCOUNTPAYABLE[0].ITEMNO_ACC;
    expect(sent.CURRENCYAMOUNT.find((c) => c.ITEMNO_ACC === vendorItem).AMT_DOCCUR).toBe(-100000);
    expect(sent.ACCOUNTWT).toEqual([{ ITEMNO_ACC: vendorItem, WT_TYPE: 'CI', WT_CODE: 'CI', BAS_AMT_TC: 100000, BAS_AMT_IND: 'X' }]);
  });

  it('sends TDS on a vendor\'s debit note, and none on its credit note (SAP team, 2-Dec-2026)', () => {
    process.env.SAP_BAPI_POSTING = JSON.stringify({ TDS: { WT_TYPE: 'Q4', WT_CODE: 'Q4' } });
    aboveLimit('21');
    const row = (kind) => ({ doc_kind: kind, side: 'VENDOR', company_code: '1000', document_date: '2026-11-20', posting_date: '2026-12-02', fiscal_year: '2026', ref_no: 'SDOC/2026-27/000001' });
    const plan = (vendorDrCr) => ({ gl_lines: [
      { item_no: 1, dr_cr: vendorDrCr === 'CR' ? 'DR' : 'CR', account_type: 'GL', gl_type: 'PURCHASE', gl_code: '562401', plant: '1040', amount: 20000, text: 'note' },
      { item_no: 2, dr_cr: vendorDrCr, account_type: 'VENDOR', party_no: '21', amount: 20000, text: 'note' },
    ] });
    expect(bapiRequest(row('DEBIT_NOTE'), plan('CR'), 'CHK1').ACCOUNTWT).toEqual([{ ITEMNO_ACC: '0000000002', WT_TYPE: 'Q4', WT_CODE: 'Q4', BAS_AMT_TC: 20000, BAS_AMT_IND: 'X' }]);
    expect(bapiRequest(row('CREDIT_NOTE'), plan('DR'), 'CHK1')).not.toHaveProperty('ACCOUNTWT');
  });

  it('sends no TDS on a customer\'s bill', async () => {
    bapiOn();
    process.env.SAP_BAPI_CUSTOMER = 'true';
    process.env.SAP_BAPI_POSTING = JSON.stringify({ TDS: { WT_TYPE: 'CI', WT_CODE: 'CI' } });
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '510000077810002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const d = await post({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: buyerBill().id, posting_date: PAST });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    await act(d.body.id, 'approve');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('ACCOUNTWT');
  });

  // SAP team's answers of 4-Dec-2026: vendor postings first, with these values.
  const CONFIRMED = {
    BUS_ACT: 'RFBU', COSTCENTER: { PURCHASE: '1040000000' },
    VENDOR: { BUSINESSPLACE: 'DL07', SECTIONCODE: '1040', PROFIT_CTR: '1040' }, TDS: { WT_TYPE: 'Q4', WT_CODE: 'Q4' },
  };

  it('sends a vendor bill with the values the SAP team confirmed, and only the vendor structures', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = JSON.stringify(CONFIRMED);
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000400010002026' }));
    vi.stubGlobal('fetch', fetchMock);
    aboveLimit();
    const d = await draftBill();
    await act(d.id, 'approve');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(Object.keys(sent).sort()).toEqual(['ACCOUNTGL', 'ACCOUNTPAYABLE', 'ACCOUNTWT', 'CURRENCYAMOUNT', 'DOCUMENTHEADER']);
    expect(sent.ACCOUNTGL[0]).toMatchObject({ GL_ACCOUNT: '0000562401', PLANT: '1040', COSTCENTER: '1040000000' });
    expect(sent.ACCOUNTPAYABLE[0]).toMatchObject({ BUSINESSPLACE: 'DL07', SECTIONCODE: '1040', PROFIT_CTR: '1040' });
    expect(sent.ACCOUNTWT[0]).toMatchObject({ WT_TYPE: 'Q4', WT_CODE: 'Q4', BAS_AMT_TC: 100000, BAS_AMT_IND: 'X' });
  });

  it('keeps a customer row out of the BAPI until customer postings open (SAP team, 4-Dec-2026)', async () => {
    bapiOn();
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '510000079910002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const d = await post({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: buyerBill().id, posting_date: PAST });
    const a = await act(d.body.id, 'approve');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ status: 'APPROVED', sap_doc_no: null });
    expect(a.body.sap_message).toMatch(/Customer postings/);
    expect(fetchMock).not.toHaveBeenCalled();
    const s = await act(d.body.id, 'send');
    expect(s.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const cfg = await request(app).get(`${API}/config`).set(auth(checker));
    expect(cfg.body.bapi.customer).toBe(false);
    // Recorded by hand still works, for one posted in SAP directly.
    const r = await act(d.body.id, 'record', { sap_doc_no: '1400000999', posting_date: PAST, document_date: a.body.document_date });
    expect(r.body.status).toBe('POSTED');
    // Once opened, it goes.
    process.env.SAP_BAPI_CUSTOMER = 'true';
    const d2 = await post({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: buyerBill().id, posting_date: PAST });
    const a2 = await act(d2.body.id, 'approve');
    expect(a2.body.status).toBe('POSTED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a RETURN of type E fails the row with SAP\'s message, and it may be sent again', async () => {
    bapiOn();
    vi.stubGlobal('fetch', vi.fn(async () => answer({ RETURN: [{ TYPE: 'E', MESSAGE: 'Vendor 100234 is not defined in company code 1000' }], OBJ_KEY: '$' })));
    const d = await draftBill();
    const a = await act(d.id, 'approve');
    expect(a.body.status).toBe('FAILED');
    expect(a.body.sap_message).toMatch(/Vendor 100234 is not defined/);
    expect(a.body.sap_doc_no).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => answer({ RETURN: [], OBJ_KEY: '510000088810002026' })));
    expect((await act(d.id, 'send')).body).toMatchObject({ status: 'POSTED', sap_doc_no: '5100000888' });
  });

  it('no answer leaves it UNKNOWN and blocked; marked not in SAP it fails, and sends again', async () => {
    bapiOn();
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }));
    const d = await draftBill();
    const a = await act(d.id, 'approve');
    expect(a.body.status).toBe('UNKNOWN');
    expect(a.body.sap_message).toMatch(/connection was cut.*SAP may hold it/);
    expect((await act(d.id, 'send')).status).toBe(409);
    expect((await act(d.id, 'cancel', { reason: 'try to cancel it' })).status).toBe(409);
    const nis = await act(d.id, 'not-in-sap');
    expect(nis.body.status).toBe('FAILED');
    vi.stubGlobal('fetch', vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'ok' }], OBJ_KEY: '510000099910002026' })));
    expect((await act(d.id, 'send')).body).toMatchObject({ status: 'POSTED', sap_doc_no: '5100000999' });
  });

  it('a row SAP did post without answering can be recorded from UNKNOWN', async () => {
    bapiOn();
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }));
    const d = await draftBill();
    expect((await act(d.id, 'approve')).body.status).toBe('UNKNOWN');
    const r = await act(d.id, 'record', { sap_doc_no: '5100001000', fiscal_year: '2026' });
    expect(r.body).toMatchObject({ status: 'POSTED', posted_via: 'MANUAL', outstanding: 100000 });
  });

  // A BAPI call held open until the test lets SAP answer.
  function heldSap(body) {
    let release;
    const gate = new Promise((r) => { release = r; });
    const fetchMock = vi.fn(async () => { await gate; return answer(body); });
    vi.stubGlobal('fetch', fetchMock);
    const calledYet = async () => { for (let i = 0; i < 200 && !fetchMock.mock.calls.length; i += 1) await new Promise((r) => setTimeout(r, 5)); };
    return { release, calledYet };
  }

  it('while SAP has not answered, nobody marks the row not in SAP or records a number over it', async () => {
    bapiOn();
    const sap = heldSap({ RETURN: [], OBJ_KEY: '510000000110002026' });
    const d = await draftBill();
    const approving = act(d.id, 'approve').then((r) => r);
    await sap.calledYet();
    expect(row(d.id).status).toBe('UNKNOWN');
    const nis = await act(d.id, 'not-in-sap', {}, tokenFor('REIA_CHECKER'));
    expect(nis.status).toBe(409);
    expect(nis.body.error).toMatch(/with SAP now/);
    const rec = await act(d.id, 'record', { sap_doc_no: '5100000002' }, tokenFor('REIA_CHECKER'));
    expect(rec.status).toBe(409);
    sap.release();
    const a = await approving;
    expect(a.body).toMatchObject({ status: 'POSTED', sap_doc_no: '5100000001', posted_via: 'BAPI' });
    expect(row(d.id).cancel_reason).toBeNull();
  });

  it('a late answer does not post a row that has moved on; SAP\'s number is kept on it and it is held', async () => {
    bapiOn();
    const sap = heldSap({ RETURN: [], OBJ_KEY: '510000000310002026' });
    const d = await draftBill();
    const approving = act(d.id, 'approve').then((r) => r);
    await sap.calledYet();
    // As if the row had been cleared meanwhile.
    db.prepare("UPDATE reia_sap_documents SET status = 'FAILED', sap_message = 'cleared by hand' WHERE id = ?").run(d.id);
    sap.release();
    await approving;
    const r = row(d.id);
    expect(r.status).toBe('UNKNOWN');
    expect(r.sap_doc_no).toBeNull();
    expect(r.sap_message).toMatch(/answered late: it posted this as 5100000003\/2026/);
    expect(r.outstanding).toBe(0);
  });

  it('a call cut off long ago no longer blocks; the preparer does not clear it', async () => {
    const d = await draftBill();
    db.prepare(`
      UPDATE reia_sap_documents SET status = 'UNKNOWN', sap_message = 'Sending to SAP; no answer recorded yet',
             updated_at = datetime('now', '-10 minutes') WHERE id = ?
    `).run(d.id);
    expect(() => markNotInSap(d.id, { id: d.created_by_id, name: 'maker' })).toThrow(/You prepared/);
    expect((await act(d.id, 'not-in-sap')).body.status).toBe('FAILED');
  });

  it('an adjustment goes to the clearing BAPI with the two documents to clear', async () => {
    const inv = vendorBill();
    await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '5100000040');
    await posted({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', note_id: makeNote(inv.id, 'CREDIT', 30000).id }, '5100000041');
    bapiOn();
    const fetchMock = vi.fn(async () => answer({ RETURN: [], OBJ_KEY: '170000000110002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const d = await post({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: '5100000040', note_doc_no: '5100000041', posting_date: PAST });
    const a = await act(d.body.id, 'approve');
    expect(a.body).toMatchObject({ status: 'POSTED', sap_doc_no: '1700000001', outstanding: 70000 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/Clearing\?sap-client=200$/);
    const sent = JSON.parse(init.body);
    expect(sent.CLEARING.map((c) => c.DOC_NO)).toEqual(['5100000040', '5100000041']);
    expect(sent.NEW_ITEM.AMT_DOCCUR).toBe(-70000);
    expect(sent.DOCUMENTHEADER.DOC_TYPE).toBe('AB');
  });
});

describe('SAP numbers', () => {
  it('are one number with or without SAP\'s leading zeros, and the fiscal year is the posting date\'s', async () => {
    const first = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '0000100234', invoice_id: vendorBill().id }, '0100000001');
    expect(first).toMatchObject({ sap_doc_no: '100000001', party_no: '100234' });
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id, posting_date: PAST });
    await act(d.body.id, 'approve');
    const twice = await act(d.body.id, 'record', { sap_doc_no: '100000001', posting_date: PAST });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toMatch(/already recorded/);
    const otherYear = await act(d.body.id, 'record', { sap_doc_no: '0100000001', posting_date: PAST, fiscal_year: '2019' });
    expect(otherYear.status).toBe(400);
    expect(otherYear.body.error).toMatch(/posting date's year/);
    // Looked up and paid by either form; the party typed with zeros is the same party.
    expect((await request(app).get(`${API}/lookup?doc_no=0100000001&side=VENDOR`).set(auth(checker))).body.document.id).toBe(first.id);
    const pay = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '0100000001', party_no: '0000100234', posting_date: PAST });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(pay.body.against_doc_no).toBe('100000001');
  });
});

describe('who may do what', () => {
  it('keeps sellers and buyers out, and Finance to payments', async () => {
    const seller = tokenFor('SELLER', { linked_entity_id: contract.seller_id });
    const buyer = tokenFor('BUYER', { linked_entity_id: contract.buyer_id });
    for (const t of [seller, buyer]) {
      expect((await request(app).get(API).set(auth(t))).status).toBe(403);
      expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR' }, t)).status).toBe(403);
    }
    const finance = tokenFor('FINANCE_USER');
    const bill = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1', invoice_id: vendorBill().id, posting_date: PAST }, finance);
    expect(bill.status).toBe(403);
    expect(bill.body.error).toMatch(/Finance prepares payments/);
    // Finance's payment reaches the checks (nothing posted to pay against yet).
    expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1', posting_date: PAST }, finance)).status).toBe(400);
    // Finance reads the register; the checker does not prepare.
    expect((await request(app).get(API).set(auth(finance))).status).toBe(200);
    expect((await post({ doc_kind: 'BILL', side: 'VENDOR' }, checker)).status).toBe(403);
    expect((await request(app).get(API).set(auth(tokenFor('COMPLIANCE_AUDITOR')))).status).toBe(200);
  });

  it('lets a draft be cancelled by its preparer, not by another maker', async () => {
    const d = await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '1', amount: 10, posting_date: PAST });
    const other = tokenFor('REIA_MAKER');
    expect((await act(d.body.id, 'cancel', { reason: 'not mine to cancel' }, other)).status).toBe(403);
    expect((await act(d.body.id, 'cancel', { reason: 'x' }, maker)).body.error).toMatch(/reason/);
    expect((await act(d.body.id, 'cancel', { reason: 'typed twice' }, maker)).body.status).toBe('CANCELLED');
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action LIKE 'REIA_SAP_DOC_%'").get().n).toBeGreaterThanOrEqual(2);
  });
});

describe('the register', () => {
  it('lists with entity, bill and note numbers and a count by status, and survives the beta scrubber', async () => {
    const inv = vendorBill();
    await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id }, '5100000050');
    await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '100234', amount: 10, posting_date: PAST });
    const r = await request(app).get(`${API}?side=VENDOR`).set(auth(checker));
    expect(r.status).toBe(200);
    expect(r.body.summary.by_status).toMatchObject({ POSTED: 1, DRAFT: 1 });
    const bill = r.body.documents.find((d) => d.doc_kind === 'BILL');
    expect(bill).toMatchObject({ invoice_no: inv.invoice_no, sap_doc_no: '5100000050' });
    expect(bill.entity_name).toBeTruthy();
    expect((await request(app).get(`${API}?q=5100000050`).set(auth(checker))).body.documents).toHaveLength(1);
    const kept = scrub(r.body, { ids: new Set(), words: [] });
    expect(kept.documents).toHaveLength(2);
    expect(kept.documents[0].gl_lines.length).toBeGreaterThan(0);
    expect(kept.summary.by_status).toEqual(r.body.summary.by_status);
  });
});

// SAP posts a vendor bill or debit note with a TDS line and works out the TDS;
// its answer names only the document. Until a checker records the TDS SAP
// deducted, what is open on it is not known here, so nothing pays or adjusts
// it; after, the payment clears the net, as SAP holds it (review, 2-Dec-2026).
describe('TDS SAP deducted on a vendor bill', () => {
  const TDS = JSON.stringify({ TDS: { WT_TYPE: 'Q4', WT_CODE: 'Q4' } });
  // These bills are past the 50 lakh limit, so SAP takes TDS on all of each.
  beforeEach(() => aboveLimit());
  let n = 0;
  const sapPosts = () => {
    const fetchMock = vi.fn(async () => { n += 1; return answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: `51000009${String(n).padStart(2, '0')}10002026` }); });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };
  const sentBody = (fetchMock, i) => JSON.parse(fetchMock.mock.calls[i][1].body);
  async function postedBill(over = {}) {
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill(over).id, posting_date: PAST });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const a = await act(d.body.id, 'approve');
    expect(a.body.status, JSON.stringify(a.body)).toBe('POSTED');
    return a.body;
  }

  it('posts the bill with TDS to record, and holds its payment until the TDS is recorded', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = TDS;
    sapPosts();
    const bill = await postedBill();
    expect(bill).toMatchObject({ tds_status: 'PENDING', tds_amount: null, outstanding: 100000 });
    const early = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: bill.sap_doc_no, posting_date: PAST });
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/Record the TDS SAP deducted on bill 5100000901 first/);
    const look = await request(app).get(`${API}/lookup`).query({ doc_no: bill.sap_doc_no, side: 'VENDOR' }).set(auth(maker));
    expect(look.body.blockers[0]).toMatch(/Record the TDS/);
  });

  it('once recorded, the payment clears the net and the bank pays the net, not the gross', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = TDS;
    const fetchMock = sapPosts();
    const bill = await postedBill();
    expect((await act(bill.id, 'tds', { tds_amount: '100' }, maker)).status).toBe(403);
    const r = await act(bill.id, 'tds', { tds_amount: '100' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ tds_status: 'RECORDED', tds_amount: 100, outstanding: 99900 });
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'REIA_SAP_DOC_TDS_RECORDED'").get()).toBeTruthy();

    const pay = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: bill.sap_doc_no, rebate: 900, lps: 250, posting_date: PAST });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(pay.body).toMatchObject({ amount: 99900, bank_amount: 99250 });
    expect(lines(pay.body)).toEqual([
      ['DR', 'VENDOR:100234', 99900], ['DR', '765814', 250], ['CR', '562403', 900], ['CR', '240612', 99250],
    ]);
    const paid = await act(pay.body.id, 'approve');
    expect(paid.body.status).toBe('POSTED');
    expect(paid.body.tds_status).toBe(null); // a payment carries no TDS
    expect(sentBody(fetchMock, 1)).not.toHaveProperty('ACCOUNTWT');
    expect(row(bill.id).outstanding).toBe(0);
    // Paid: its TDS no longer changes.
    const late = await act(bill.id, 'tds', { tds_amount: '50' });
    expect(late.status).toBe(409);
  });

  it('may be corrected until a payment or adjustment uses it', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = TDS;
    sapPosts();
    const bill = await postedBill();
    await act(bill.id, 'tds', { tds_amount: '100' });
    expect((await act(bill.id, 'tds', { tds_amount: '0' })).body).toMatchObject({ tds_amount: 0, outstanding: 100000 });
    delete process.env.SAP_BAPI_ENABLED; // the payment waits as a draft
    expect((await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: bill.sap_doc_no, posting_date: PAST })).status).toBe(201);
    const r = await act(bill.id, 'tds', { tds_amount: '100' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/already used by SDOC/);
  });

  it('takes only an amount SAP could have deducted', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = TDS;
    sapPosts();
    const bill = await postedBill();
    for (const bad of ['', '-1', 'abc', '1.234', '100000', '150000']) {
      const r = await act(bill.id, 'tds', { tds_amount: bad });
      expect([bad, r.status]).toEqual([bad, 400]);
    }
    expect(row(bill.id).tds_status).toBe('PENDING');
  });

  it('is not asked of a customer bill, a credit note, or a bill posted without a TDS line', async () => {
    bapiOn();
    sapPosts();
    const plain = await postedBill(); // no SAP_BAPI_POSTING: no TDS line, nothing to record
    expect(plain.tds_status).toBe(null);
    expect((await act(plain.id, 'tds', { tds_amount: '0' })).body.error).toMatch(/without a TDS line/);
    process.env.SAP_BAPI_POSTING = TDS;
    process.env.SAP_BAPI_CUSTOMER = 'true'; // a customer bill that SAP did post
    const c = await post({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: buyerBill().id, posting_date: PAST });
    const cust = await act(c.body.id, 'approve');
    expect(cust.body.tds_status).toBe(null);
    expect((await act(cust.body.id, 'tds', { tds_amount: '0' })).body.error).toMatch(/not a vendor bill or debit note/);
    const inv = vendorBill();
    const b = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id, posting_date: PAST });
    await act(b.body.id, 'approve');
    const cnDraft = await post({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', note_id: makeNote(inv.id, 'CREDIT', 5000).id, posting_date: PAST });
    expect((await act(cnDraft.body.id, 'approve')).body.tds_status).toBe(null);
  });

  it('a debit note with TDS to record holds its adjustment', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = TDS;
    sapPosts();
    const inv = vendorBill();
    const b = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: inv.id, posting_date: PAST });
    const bill = (await act(b.body.id, 'approve')).body;
    await act(bill.id, 'tds', { tds_amount: '100' });
    const d = await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', note_id: makeNote(inv.id, 'DEBIT', 20000).id, posting_date: PAST });
    const dn = (await act(d.body.id, 'approve')).body;
    expect(dn.tds_status).toBe('PENDING');
    const early = await post({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: bill.sap_doc_no, note_doc_no: dn.sap_doc_no, posting_date: PAST });
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/Record the TDS SAP deducted on Debit note/i);
    await act(dn.id, 'tds', { tds_amount: '20' });
    const adj = await post({ doc_kind: 'ADJUSTMENT', side: 'VENDOR', billing_doc_no: bill.sap_doc_no, note_doc_no: dn.sap_doc_no, posting_date: PAST });
    expect(adj.status, JSON.stringify(adj.body)).toBe(201);
    expect(adj.body.amount).toBe(99900 + 19980);
  });

  it('a vendor bill recorded by hand while TDS is set waits for its TDS too', async () => {
    process.env.SAP_BAPI_POSTING = TDS;
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '5100000099');
    expect(bill.tds_status).toBe('PENDING');
  });
});

// A BAPI payment clears nothing in SAP (EDQ 900, 7-Dec-2026: cases 8, 8b and
// the portal's SDOC/000006 left invoice and payment open in FBL1N). A second,
// net-zero call to the wrapper's Clearing pairs them (7b, 7c).
describe('a payment cleared in SAP against what it paid', () => {
  const okKey = (key) => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: key });
  async function billAndPayment(fetchMock) {
    const inv = vendorBill();
    await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '1008239', invoice_id: inv.id }, '1900003333');
    bapiOn();
    process.env.SAP_BAPI_POSTING = JSON.stringify({ VENDOR: { BUSINESSPLACE: 'DL07', SECTIONCODE: '1040', PROFIT_CTR: '1040' } });
    vi.stubGlobal('fetch', fetchMock);
    const pay = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1900003333', rebate: 900, lps: 250, posting_date: PAST });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    return pay.body;
  }

  it('sends the clearing at once after the payment posts: the paid item and the payment, netting to zero', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okKey('150000528610002026'))
      .mockResolvedValueOnce(okKey('010002203310002026'));
    const pay = await billAndPayment(fetchMock);
    const a = await act(pay.id, 'approve');
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ status: 'POSTED', sap_doc_no: '1500005286', clear_status: 'CLEARED', clear_doc_no: '100022033', clear_fiscal_year: '2026', clear_via: 'BAPI' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toMatch(/\/Clearing\?sap-client=200$/);
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({
      ACCOUNT_TYPE: 'K',
      ACCOUNT: '0001008239',
      CLEARING: [
        { COMP_CODE: '1000', DOC_NO: '1900003333', FISC_YEAR: '2026', AMT_DOCCUR: 100000 },
        { COMP_CODE: '1000', DOC_NO: '1500005286', FISC_YEAR: '2026', AMT_DOCCUR: 100000 },
      ],
      NEW_ITEM: { AMT_DOCCUR: 0, CURRENCY: 'INR' },
      ACCOUNTPAYABLE: [{ VENDOR_NO: '0001008239', BUSINESSPLACE: 'DL07', SECTIONCODE: '1040', PROFIT_CTR: '1040' }],
    });
    // Its own reference (XBLNR holds 16), document type AB.
    expect(sent.DOCUMENTHEADER).toMatchObject({ DOC_TYPE: 'AB', REF_DOC_NO: `TST1C${pay.ref_no.replace(/[^0-9]/g, '').slice(2)}` });
    expect(sent.DOCUMENTHEADER.REF_DOC_NO.length).toBeLessThanOrEqual(16);
    // Entered under the checker's SAP ID, which FB05 cannot take, so it is in the header text too.
    expect(sent.DOCUMENTHEADER.USERNAME).toBe(sapIdOf(checker));
    expect(sent.DOCUMENTHEADER.HEADER_TXT).toBe(`REIA clearing ${sapIdOf(checker)}`);
    expect(a.body).toMatchObject({ clear_sap_username: sapIdOf(checker), sap_username: sapIdOf(checker) });
    expect(sent).not.toHaveProperty('ACCOUNTGL');
    const list = await request(app).get(API).set(auth(maker));
    expect(list.body.summary.payments_not_cleared).toBe(0);
    // Cleared once is cleared.
    expect((await act(pay.id, 'clear')).status).toBe(409);
  });

  it('a refused clearing leaves the payment posted and the clearing to send again; the preparer does not send it', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okKey('150000528610002026'))
      .mockResolvedValueOnce(answer({ RETURN: [{ TYPE: 'E', MESSAGE: 'Document 1900003333 is open for 99,900.00 in SAP, not 100,000.00; nothing posted' }], OBJ_KEY: '' }))
      .mockResolvedValueOnce(answer({ RETURN: [{ TYPE: 'W', MESSAGE: 'Already posted as 0100022033 / 1000 / 2026' }], OBJ_KEY: '010002203310002026' }));
    const pay = await billAndPayment(fetchMock);
    const a = await act(pay.id, 'approve');
    expect(a.body).toMatchObject({ status: 'POSTED', clear_status: 'FAILED' });
    expect(a.body.clear_message).toMatch(/SAP refused the clearing: Document 1900003333 is open for 99,900.00/);
    expect(row(a.body.source_doc_ids[0]).outstanding).toBe(0);
    const list = await request(app).get(API).set(auth(maker));
    expect(list.body.summary.payments_not_cleared).toBe(1);

    expect((await act(pay.id, 'clear', {}, maker)).status).toBe(403);
    const again = await act(pay.id, 'clear');
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ clear_status: 'CLEARED', clear_doc_no: '100022033' });
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'REIA_SAP_PAYMENT_CLEARING_SENT'").get()).toBeTruthy();
  });

  it('no answer leaves it UNKNOWN, and it may be sent again (SAP answers with the clearing it holds)', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okKey('150000528610002026'))
      .mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }));
    const pay = await billAndPayment(fetchMock);
    const a = await act(pay.id, 'approve');
    expect(a.body).toMatchObject({ status: 'POSTED', clear_status: 'UNKNOWN' });
    expect(a.body.clear_message).toMatch(/SAP may have cleared it/);
    expect(a.body.clear_request.DOCUMENTHEADER.REF_DOC_NO).toMatch(/^TST1C\d{10}$/);
  });

  it('a clearing done in SAP by hand is recorded by the checker', async () => {
    const pay = await posted({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: (await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '5100000050')).sap_doc_no }, '1500000050');
    expect(pay).toMatchObject({ status: 'POSTED', posted_via: 'MANUAL', clear_status: 'PENDING' });
    // Without the BAPI, the clearing cannot be sent from here.
    const send = await act(pay.id, 'clear');
    expect(send.status).toBe(400);
    expect(send.body.error).toMatch(/record the clearing doc no/);
    expect((await act(pay.id, 'clear/record', { clear_doc_no: '0100022040' }, maker)).status).toBe(403);
    expect((await act(pay.id, 'clear/record', { clear_doc_no: '01-0002' })).status).toBe(400);
    const r = await act(pay.id, 'clear/record', { clear_doc_no: '0100022040', clear_fiscal_year: '2026' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ clear_status: 'CLEARED', clear_doc_no: '100022040', clear_via: 'MANUAL' });
  });

  it('is only for a posted payment', async () => {
    const bill = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '5100000060');
    expect(bill.clear_status).toBe(null);
    const r = await act(bill.id, 'clear/record', { clear_doc_no: '100022041' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/not a posted payment/);
  });
});

// Income-tax s.194Q: TDS only on what is bought from one seller in the FY
// above Rs 50 lakh, on the part above it. SAP works out the tax on the base it
// is sent (Q4's rate), so the portal keeps the limit (user's decision,
// 8-Dec-2026). Only bills count, as SAP's ACDOCA total does (KR/RE, 9-Dec-2026).
describe('the 194Q 50 lakh limit', () => {
  const TDS = JSON.stringify({ TDS: { WT_TYPE: 'Q4', WT_CODE: 'Q4' } });
  let n = 0;
  let fetchMock;
  beforeEach(() => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = TDS;
    fetchMock = vi.fn(async () => { n += 1; return answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: `19000050${String(n % 100).padStart(2, '0')}10002026` }); });
    vi.stubGlobal('fetch', fetchMock);
  });
  const lastSent = () => JSON.parse(fetchMock.mock.calls.at(-1)[1].body);
  async function bill(amount, over = {}) {
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: over.party_no || '100234', invoice_id: vendorBill({ total_amount: amount, ...(over.contract ? { contract_id: over.contract } : {}) }).id, posting_date: PAST });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const a = await act(d.body.id, 'approve');
    expect(a.body.status, JSON.stringify(a.body)).toBe('POSTED');
    return { doc: a.body, sent: lastSent() };
  }

  it('sends no TDS line while the year stays within the limit', async () => {
    const { doc, sent } = await bill(4000000);
    expect(sent).not.toHaveProperty('ACCOUNTWT');
    expect(doc).toMatchObject({ tds_status: null, tds_base: 0, outstanding: 4000000 });
  });

  it('sends only the part above the limit on the bill that crosses it, then all of the next', async () => {
    await bill(4000000);
    const crossing = await bill(1500000);
    expect(crossing.sent.ACCOUNTWT).toEqual([{ ITEMNO_ACC: '0000000002', WT_TYPE: 'Q4', WT_CODE: 'Q4', BAS_AMT_TC: 500000, BAS_AMT_IND: 'X' }]);
    expect(crossing.doc).toMatchObject({ tds_status: 'PENDING', tds_base: 500000 });
    const next = await bill(200000);
    expect(next.sent.ACCOUNTWT[0]).toMatchObject({ BAS_AMT_TC: 200000, BAS_AMT_IND: 'X' });
  });

  it('counts what was booked in SAP outside the portal, set by a checker', async () => {
    const opening = { party_key: 'VENDOR:100234', fiscal_year: '2026', purchases: '4950000', remarks: 'FBL1N, Apr–Jun' };
    expect((await request(app).put(`${API}/tds-194q/opening`).set(auth(maker)).send(opening)).status).toBe(403);
    expect((await request(app).put(`${API}/tds-194q/opening`).set(auth(checker)).send({ ...opening, purchases: '-5' })).status).toBe(400);
    const set = await request(app).put(`${API}/tds-194q/opening`).set(auth(checker)).send(opening);
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'REIA_SAP_TDS_OPENING_SET'").get()).toBeTruthy();
    const { sent } = await bill(100000);
    expect(sent.ACCOUNTWT[0].BAS_AMT_TC).toBe(50000);
    const year = await request(app).get(`${API}/tds-194q`).query({ fy: '2026' }).set(auth(maker));
    expect(year.body.limit).toBe(5000000);
    expect(year.body.sellers[0]).toMatchObject({ party_key: 'VENDOR:100234', opening: 4950000, purchases: 5050000, taxed_base: 50000, above_limit: true, vendor_nos: ['100234'] });
  });

  it('shows the checker what the limit makes of a draft before it is approved', async () => {
    aboveLimit('100234', 4980000);
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill({ total_amount: 100000 }).id, posting_date: PAST });
    const g = await request(app).get(`${API}/${d.body.id}`).set(auth(checker));
    expect(g.body.tds_194q).toMatchObject({ party_key: 'VENDOR:100234', fiscal_year: '2026', limit: 5000000, before: 4980000, after: 5080000, base: 80000 });
  });

  it('49 + 2 + 5 lakh: TDS on 1 lakh, then on 5, never on the running total again', async () => {
    expect((await bill(4900000)).sent).not.toHaveProperty('ACCOUNTWT');
    expect((await bill(200000)).sent.ACCOUNTWT[0].BAS_AMT_TC).toBe(100000);
    expect((await bill(500000)).sent.ACCOUNTWT[0].BAS_AMT_TC).toBe(500000);
    const year = await request(app).get(`${API}/tds-194q`).query({ fy: '2026' }).set(auth(maker));
    expect(year.body.sellers[0]).toMatchObject({ purchases: 5600000, taxed_base: 600000, documents: 3 });
  });

  it('debit and credit notes do not move the total; a debit note is taxed in full only above the limit', async () => {
    const b = await bill(4900000);
    const dn = async (amount, bills) => {
      const d = await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '100234', invoice_id: b.doc.invoice_id, amount, posting_date: PAST });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      const g = await request(app).get(`${API}/${d.body.id}`).set(auth(checker));
      expect(g.body.tds_194q).toMatchObject({ counted: false, before: bills, after: bills });
      const a = await act(d.body.id, 'approve');
      expect(a.body.status).toBe('POSTED');
      return lastSent();
    };
    expect(await dn(300000, 4900000)).not.toHaveProperty('ACCOUNTWT'); // 49 lakh of bills: within, and the note does not count
    const cn = await post({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '100234', invoice_id: b.doc.invoice_id, amount: 400000, posting_date: PAST });
    expect((await act(cn.body.id, 'approve')).body.status).toBe('POSTED');
    expect(lastSent()).not.toHaveProperty('ACCOUNTWT');
    expect((await bill(200000)).sent.ACCOUNTWT[0].BAS_AMT_TC).toBe(100000); // 51 lakh of bills: the credit note took nothing off
    expect((await dn(50000, 5100000)).ACCOUNTWT[0].BAS_AMT_TC).toBe(50000); // above the limit: all of it
    const year = await request(app).get(`${API}/tds-194q`).query({ fy: '2026' }).set(auth(maker));
    expect(year.body.sellers[0]).toMatchObject({ purchases: 5100000, taxed_base: 100000, documents: 2 });
  });

  it('counts one PAN as one seller across its SAP vendor numbers', async () => {
    const seller = db.prepare("INSERT INTO entities (id, entity_type, category, name, pan_no, status) VALUES ('ENT-PAN1', 'SELLER', 'RE Generator', 'Two-number Solar', 'ABCDE1234F', 'APPROVED') RETURNING id").get().id;
    const c2 = makeContract({ status: 'ACTIVE', seller_id: seller });
    const c3 = makeContract({ status: 'ACTIVE', seller_id: seller });
    await bill(4000000, { party_no: '700001', contract: c2.id });
    const second = await bill(2000000, { party_no: '700002', contract: c3.id });
    expect(second.sent.ACCOUNTWT[0].BAS_AMT_TC).toBe(1000000);
    const year = await request(app).get(`${API}/tds-194q`).query({ fy: '2026' }).set(auth(maker));
    expect(year.body.sellers.find((x) => x.pan === 'ABCDE1234F')).toMatchObject({ purchases: 6000000, vendor_nos: ['700001', '700002'] });
  });

  it('judges a debit note with no entity by the PAN its vendor number belongs to', async () => {
    const seller = db.prepare("INSERT INTO entities (id, entity_type, category, name, pan_no, status) VALUES ('ENT-PAN2', 'SELLER', 'RE Generator', 'Note Solar', 'ABCDE1234F', 'APPROVED') RETURNING id").get().id;
    const c = makeContract({ status: 'ACTIVE', seller_id: seller });
    await bill(5100000, { party_no: '700001', contract: c.id });
    const dn = await post({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '700001', amount: 20000, posting_date: PAST });
    expect(dn.status, JSON.stringify(dn.body)).toBe(201);
    expect(db.prepare('SELECT entity_id FROM reia_sap_documents WHERE id = ?').get(dn.body.id).entity_id).toBeNull();
    expect((await act(dn.body.id, 'approve')).body.status).toBe('POSTED');
    expect(lastSent().ACCOUNTWT[0].BAS_AMT_TC).toBe(20000);
    const year = await request(app).get(`${API}/tds-194q`).query({ fy: '2026' }).set(auth(maker));
    expect(year.body.sellers).toHaveLength(1);
    expect(year.body.sellers[0]).toMatchObject({ party_key: 'PAN:ABCDE1234F', purchases: 5100000, documents: 1, vendor_nos: ['700001'] });
  });

  it('a bill recorded by hand within the limit waits for no TDS', async () => {
    delete process.env.SAP_BAPI_ENABLED;
    const doc = await posted({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id }, '5100000098');
    expect(doc).toMatchObject({ tds_status: null, tds_base: 0 });
  });
});

describe('the CO assignment on each GL line', () => {
  // EDQ 900, 9-Dec-2026 simulations: 761001 and 765814 are cost elements and
  // want a cost centre; 562401 and 562403 are not, refuse one (KI 280) and
  // want a profit centre (GLT2 201 on the rebate line without it).
  it('sends the cost centre or the profit centre the GL number asks for, on a payment with LPS and rebate', async () => {
    bapiOn();
    process.env.SAP_BAPI_POSTING = JSON.stringify({
      COSTCENTER: { 761001: '1040000000', 765814: '1040000000' },
      PROFIT_CTR: { 562401: '1040', 562403: '1040' },
      VENDOR: { BUSINESSPLACE: 'DL07', SECTIONCODE: '1040', PROFIT_CTR: '1040' },
    });
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000350010002026' }));
    vi.stubGlobal('fetch', fetchMock);
    const b = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill({ total_amount: 100000 }).id, posting_date: PAST });
    expect((await act(b.body.id, 'approve')).body.status).toBe('POSTED');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).ACCOUNTGL[0]).toMatchObject({ GL_ACCOUNT: '0000562401', PROFIT_CTR: '1040' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).ACCOUNTGL[0]).not.toHaveProperty('COSTCENTER');
    fetchMock.mockImplementation(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '150000550010002026' }));
    const pay = await post({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '1900003500', rebate: 2000, lps: 500, posting_date: PAST });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    await act(pay.body.id, 'approve');
    const sent = JSON.parse(fetchMock.mock.calls[1][1].body);
    const byGl = Object.fromEntries(sent.ACCOUNTGL.map((g) => [g.GL_ACCOUNT, g]));
    expect(byGl['0000765814']).toMatchObject({ COSTCENTER: '1040000000' });
    expect(byGl['0000765814']).not.toHaveProperty('PROFIT_CTR');
    expect(byGl['0000562403']).toMatchObject({ PROFIT_CTR: '1040' });
    expect(byGl['0000562403']).not.toHaveProperty('COSTCENTER');
    expect(byGl['0000240612']).not.toHaveProperty('COSTCENTER');
    expect(byGl['0000240612']).not.toHaveProperty('PROFIT_CTR');
  });

  it('still takes a cost centre keyed by the TMG GL type', async () => {
    const { bapiPosting, glAssignment } = await import('../../src/services/sapBapi.js');
    process.env.SAP_BAPI_POSTING = JSON.stringify({ COSTCENTER: { PURCHASE: '1040000000' } });
    expect(glAssignment(bapiPosting(), { gl_type: 'PURCHASE', gl_code: '761001' })).toEqual({ COSTCENTER: '1040000000' });
    expect(glAssignment(bapiPosting(), { gl_type: 'BANK_OUT', gl_code: '240612' })).toEqual({});
  });
});

describe("each database's own references in SAP", () => {
  // EDQ 900, 8-Dec-2026: the Mac and the SAP PC both number from
  // SDOC/2026-27/000001, and SAP answers a reference it holds with its own
  // document, so the Mac's bill 000010 would have taken the SAP PC's.
  it('marks the reference with SAP_PORTAL_REF_CODE, and does not post without one', async () => {
    bapiOn();
    delete process.env.SAP_PORTAL_REF_CODE;
    const cfg = await request(app).get(`${API}/config`).set(auth(checker));
    expect(cfg.body.bapi.ready).toBe(false);
    expect(cfg.body.bapi.missing.join()).toMatch(/SAP_PORTAL_REF_CODE/);
    process.env.SAP_PORTAL_REF_CODE = 'mac1';
    const fetchMock = vi.fn(async () => answer({ RETURN: [{ TYPE: 'S', MESSAGE: 'posted' }], OBJ_KEY: '190000340010002026' }));
    vi.stubGlobal('fetch', fetchMock);
    aboveLimit();
    const d = (await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '100234', invoice_id: vendorBill().id, posting_date: PAST })).body;
    expect((await act(d.id, 'approve')).body.status).toBe('POSTED');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    const ref = row(d.id).ref_no;
    expect(sent.DOCUMENTHEADER.REF_DOC_NO).toBe(`MAC1${ref.replace(/[^0-9]/g, '')}`);
    expect(sent.DOCUMENTHEADER.REF_DOC_NO).toHaveLength(16);
  });
});
