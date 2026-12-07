import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../src/server.js';
import db from '../../src/db/index.js';
import { tokenFor, auth, makeContract, makeInvoice, resetReia } from '../helpers/reia.js';
import { sapBillNo, compareRow } from '../../src/services/reiaVendBill.js';
import { sapConfig } from '../../src/services/sapOdata.js';

// SAP's bill table (SAP team, 30-Nov-2026): an approved vendor bill, note or
// payment goes to ZREIA_VEND_BILL through ZCB_VEND_BILL_SRV, and SAP sends
// back the TDS (Q4 once the vendor passes 50 lakh) and the totals. The party
// number is checked against SAP's vendor master (ZCB_MASTER_SRV). SAP is
// faked at the fetch boundary, keeping what was posted like the table does.

const API = '/api/reia-sap-docs';
const ENV = {
  SAP_ODATA_ENABLED: 'true',
  SAP_ODATA_URL: 'http://sap.test:53000/sap/opu/odata/sap/ZCB_FI_REIA_SRV',
  SAP_CLIENT: '200',
  SAP_VEND_BILL_CLIENT: '300',
  SAP_MASTER_CLIENT: '300',
  SAP_USER: 'TESTUSER',
  SAP_PASSWORD: 'test-only',
  SAP_PORTAL_REF_CODE: 'TST1',
};
const KEYS = [...Object.keys(ENV), 'SAP_VEND_BILL_URL', 'SAP_MASTER_URL', 'SAP_BAPI_ENABLED', 'SAP_BAPI_URL', 'SAP_BAPI_CLIENT', 'SAP_BAPI_USER', 'SAP_BAPI_PASSWORD'];
const PAST = '2026-06-10';

let maker; let checker; let contract; let table; let calls;
const post = (body, token = maker) => request(app).post(API).set(auth(token)).send(body);
const act = (id, verb, body = {}, token = checker) => request(app).post(`${API}/${id}/${verb}`).set(auth(token)).send(body);

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
// As real SAP answers (EDS client 300, seen 1-Dec-2026): every Gateway error,
// an ordinary "no such row" included, names /IWFND/ERROR_LOG in its help text.
const sapError = (msg, status, { code = '/IWBEP/CM_MGW_RT/022', service = 'ZCB_VEND_BILL_SRV' } = {}) => json({
  error: {
    code,
    message: { lang: 'en', value: msg },
    innererror: {
      application: { component_id: '', service_namespace: '/SAP/', service_id: service, service_version: '0001' },
      Error_Resolution: { SAP_Transaction: 'For backend administrators: run transaction /IWFND/ERROR_LOG on SAP Gateway hub system' },
    },
  },
}, status);

/** A fake Gateway holding ZREIA_VEND_BILL rows by PortalRef, and vendor 21. */
function fakeSap({ create } = {}) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if ((init.headers || {})['x-csrf-token'] === 'Fetch') {
      return new Response('{}', { status: 200, headers: { 'x-csrf-token': 'TOKEN-1', 'set-cookie': 'SAP_SESSIONID_EDS_300=abc; path=/' } });
    }
    if (u.includes("VendorSet('21')")) {
      return json({ d: { Lifnr: '0000000021', Name1: 'TATA Consultancy Service Private', Name2: 'Limited Delhi', FullName: 'TATA Consultancy Service Private Limited Delhi', Ort01: 'Shimla', Pstlz: '700091' } });
    }
    if (u.includes('VendorSet(')) return sapError('Vendor not found', 404, { service: 'ZCB_MASTER_SRV' });
    const key = /VendBillSet\('([^']+)'\)/.exec(u);
    if (key) {
      const row = table.get(decodeURIComponent(key[1]));
      return row ? json({ d: row }) : sapError('Not found', 404);
    }
    if (u.includes('VendBillSet') && init.method === 'POST') {
      const e = JSON.parse(init.body);
      if (create) return create(e);
      if (table.has(e.PortalRef)) return sapError(`${e.PortalRef} is already in SAP`, 409);
      if (e.BillType !== 'KR' && ![...table.values()].some((r) => r.BillType === 'KR' && r.BillNo === e.RefBillNo)) {
        return sapError(`Bill ${e.RefBillNo} of this vendor is not in SAP`, 400);
      }
      const amt = Number(e.Amount || 0);
      const tds = e.BillType === 'KR' ? Math.round(amt * 0.1) / 100 : 0;
      const row = {
        ...e, TdsBase: e.BillType === 'KR' ? e.Amount : '0.00', TdsAmount: tds.toFixed(2), WtCode: e.BillType === 'KR' ? 'Q4' : '',
        Total1: (amt - tds).toFixed(2), Total2: e.BillType === 'KZ' ? (Number(e.ClrAmount) - Number(e.Rebate) + Number(e.Lps)).toFixed(2) : '0.00',
        Status: e.BillType === 'KZ' ? 'W' : 'T', Gjahr: '2026', SapDocNo: '', Message: '',
      };
      table.set(e.PortalRef, row);
      return json({ d: row }, 201);
    }
    return json({ d: { EntitySets: ['VendBillSet'] } });
  }));
}

const posts = () => calls.filter((c) => c.init.method === 'POST').map((c) => ({ url: c.url, body: JSON.parse(c.init.body) }));

function vendorBill(over = {}) {
  return makeInvoice({ contract_id: contract.id, direction: 'SELLER_TO_SJVN', status: 'APPROVED', total_amount: 100000, issued_at: '2026-05-04 10:00:00', ...over });
}
function makeNote(invoiceId, type, amount) {
  const id = `NOTE-${Math.random().toString(16).slice(2, 10)}`;
  db.prepare(`
    INSERT INTO debit_credit_notes (id, note_no, note_type, invoice_id, contract_id, amount, status, issued_date)
    VALUES (?, ?, ?, ?, ?, ?, 'ISSUED', '2026-05-20')
  `).run(id, `${type[0]}N-${id.slice(5)}`, type, invoiceId, contract.id, amount);
  return db.prepare('SELECT * FROM debit_credit_notes WHERE id = ?').get(id);
}

/** Draft and approve (no BAPI): an APPROVED register row. */
async function approved(body) {
  const d = await post({ posting_date: PAST, ...body });
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  const a = await act(d.body.id, 'approve');
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  expect(a.body.status).toBe('APPROVED');
  return a.body;
}

beforeEach(() => {
  resetReia();
  db.prepare('DELETE FROM debit_credit_notes').run();
  table = new Map();
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, ENV);
  maker = tokenFor('REIA_MAKER');
  checker = tokenFor('REIA_CHECKER');
  contract = makeContract({ status: 'ACTIVE' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of KEYS) delete process.env[k];
});

describe('the services beside ZCB_FI_REIA_SRV', () => {
  it('sit on the same Gateway under their own names, in their own client', () => {
    expect(sapConfig('VEND_BILL')).toMatchObject({ url: 'http://sap.test:53000/sap/opu/odata/sap/ZCB_VEND_BILL_SRV', client: '300', ready: true });
    expect(sapConfig('MASTER')).toMatchObject({ url: 'http://sap.test:53000/sap/opu/odata/sap/ZCB_MASTER_SRV', client: '300' });
    expect(sapConfig('FI')).toMatchObject({ url: 'http://sap.test:53000/sap/opu/odata/sap/ZCB_FI_REIA_SRV', client: '200' });
    process.env.SAP_VEND_BILL_URL = 'http://other.test/sap/opu/odata/sap/ZCB_VEND_BILL_SRV/';
    expect(sapConfig('VEND_BILL').url).toBe('http://other.test/sap/opu/odata/sap/ZCB_VEND_BILL_SRV');
  });

  it('shortens a long portal number to SAP\'s 16 characters, keeping its serial', () => {
    expect(sapBillNo('TVB/001')).toBe('TVB/001');
    expect(sapBillNo('SJVN/BOS/2026-27/0001')).toBe('JVNBOS2026270001');
  });
});

describe('the vendor master', () => {
  it('names an SAP vendor number', async () => {
    fakeSap();
    const r = await request(app).get(`${API}/sap-party`).query({ side: 'VENDOR', no: '21' }).set(auth(maker));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ side: 'VENDOR', party_no: '21', name: 'TATA Consultancy Service Private Limited Delhi', city: 'Shimla', pin: '700091' });
    expect(calls[0].url).toContain('/ZCB_MASTER_SRV/VendorSet(\'21\')?sap-client=300');
  });

  it('says so when SAP does not hold the number, or it is not a number', async () => {
    fakeSap();
    const r = await request(app).get(`${API}/sap-party`).query({ side: 'VENDOR', no: '999999' }).set(auth(maker));
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('Vendor 999999 is not in SAP');
    expect((await request(app).get(`${API}/sap-party`).query({ side: 'VENDOR', no: '21x' }).set(auth(maker))).status).toBe(400);
  });

  // EDQ 900, 7-Dec-2026: the check read EDS 300 and said "Vendor 1008239 is
  // not in SAP" of a vendor EDQ posted to. With the BAPI set, the posting
  // system's master is read first.
  const bapiOnEdq = () => Object.assign(process.env, {
    SAP_BAPI_ENABLED: 'true', SAP_BAPI_URL: 'http://edq.test:53000/sap/bc/zreia_bapi', SAP_BAPI_CLIENT: '900', SAP_BAPI_USER: 'EDQUSER', SAP_BAPI_PASSWORD: 'edq-test',
  });
  const vendor = { d: { Lifnr: '0001008239', Name1: 'Test Vendor', FullName: 'Test Vendor', Ort01: 'Shimla', Pstlz: '171001' } };
  const party = (no) => request(app).get(`${API}/sap-party`).query({ side: 'VENDOR', no }).set(auth(maker));

  it('reads the master of the system documents post to, with that system\'s login', async () => {
    bapiOnEdq();
    const fetchMock = vi.fn(async () => json(vendor));
    vi.stubGlobal('fetch', fetchMock);
    const r = await party('1008239');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ party_no: '1008239', name: 'Test Vendor', checked_in: 'edq.test:53000 client 900' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("http://edq.test:53000/sap/opu/odata/sap/ZCB_MASTER_SRV/VendorSet('1008239')?sap-client=900");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('EDQUSER:edq-test').toString('base64')}`);
    const cfg = await request(app).get(`${API}/config`).set(auth(maker));
    expect(cfg.body.master.ready).toBe(true);
  });

  it('says the number is not there when the posting system says so, without asking the other', async () => {
    bapiOnEdq();
    const fetchMock = vi.fn(async () => sapError('Vendor not found', 404, { service: 'ZCB_MASTER_SRV' }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await party('999999');
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('Vendor 999999 is not in SAP (edq.test:53000 client 900, where documents post)');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the OData system when the posting system does not serve the master, and says which it read', async () => {
    bapiOnEdq();
    const fetchMock = vi.fn(async (url) => (String(url).includes('edq.test')
      ? sapError('Service not found', 404, { code: '/IWFND/MED/170', service: '' })
      : (String(url).includes("VendorSet('21')") ? json(vendor) : sapError('Vendor not found', 404, { service: 'ZCB_MASTER_SRV' }))));
    vi.stubGlobal('fetch', fetchMock);
    const ok = await party('21');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.checked_in).toBe('sap.test:53000 client 300');
    expect(ok.body.note).toMatch(/documents post to edq.test:53000 client 900, whose master could not be read/);
    // Only the posting system's word is a refusal: from the other one it is a caution.
    const miss = await party('1008239');
    expect(miss.status).toBe(200);
    expect(miss.body).toMatchObject({ party_no: '1008239', name: null, found: false, checked_in: 'sap.test:53000 client 300' });
    expect(miss.body.note).toBe('Vendor 1008239 is not in the master of sap.test:53000 client 300, which is not where documents post (edq.test:53000 client 900); SAP checks the number when it posts');
  });

  it('asks once when the master and the postings are on one system', async () => {
    Object.assign(process.env, { SAP_BAPI_ENABLED: 'true', SAP_BAPI_URL: 'http://sap.test:53000/sap/bc/zreia_bapi', SAP_BAPI_CLIENT: '300' });
    fakeSap();
    const r = await party('21');
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty('checked_in');
    expect(calls).toHaveLength(1);
  });

  it('says what is missing when SAP is not configured', async () => {
    delete process.env.SAP_ODATA_ENABLED;
    const r = await request(app).get(`${API}/sap-party`).query({ side: 'VENDOR', no: '21' }).set(auth(maker));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/SAP_ODATA_ENABLED=true/);
  });
});

describe('a vendor bill to SAP\'s bill table', () => {
  it('goes as KR with its bill number, and comes back with SAP\'s TDS and Total I', async () => {
    fakeSap();
    const inv = vendorBill({ total_amount: 1500000 });
    const doc = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: inv.id });
    const r = await act(doc.id, 'vend-bill');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [sent] = posts();
    expect(sent.url).toContain('/ZCB_VEND_BILL_SRV/VendBillSet?sap-client=300');
    expect(sent.body).toEqual({
      PortalRef: doc.ref_no.replace('SDOC', 'TST1'), Lifnr: '54', BillType: 'KR', Bldat: `/Date(${Date.parse('2026-05-04T00:00:00Z')})/`,
      BillNo: sapBillNo(inv.invoice_no), Amount: '1500000.00',
    });
    expect(r.body.vend_bill).toMatchObject({ status: 'SENT', bill_type: 'KR', tds_amount: 1500, wt_code: 'Q4', total_1: 1498500, sap_status: 'T' });
    expect(r.body.vb_status).toBe('SENT');
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'REIA_SAP_VEND_BILL_SENT'").get()).toBeTruthy();
  });

  it('is sent once: a second push is refused without calling SAP', async () => {
    fakeSap();
    const doc = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: vendorBill().id });
    expect((await act(doc.id, 'vend-bill')).status).toBe(200);
    const again = await act(doc.id, 'vend-bill');
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already in SAP's bill table/);
    expect(posts()).toHaveLength(1);
  });

  it('waits for the checker: a draft does not go, nor a customer bill', async () => {
    fakeSap();
    const d = await post({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: vendorBill().id, posting_date: PAST });
    expect((await act(d.body.id, 'vend-bill')).status).toBe(409);
    const buyer = makeInvoice({ contract_id: contract.id, direction: 'SJVN_TO_BUYER', status: 'SENT', total_amount: 120000, issued_at: '2026-05-05 10:00:00' });
    const c = await approved({ doc_kind: 'BILL', side: 'CUSTOMER', party_no: '200111', invoice_id: buyer.id });
    const r = await act(c.id, 'vend-bill');
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/customer side/);
    expect(posts()).toHaveLength(0);
  });

  it('is the checker\'s step, not the maker\'s', async () => {
    fakeSap();
    const doc = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: vendorBill().id });
    expect((await act(doc.id, 'vend-bill', {}, maker)).status).toBe(403);
  });

  it('keeps SAP\'s refusal and may be sent again once it is put right', async () => {
    let refuse = true;
    fakeSap({ create: (e) => (refuse ? sapError('Vendor not found in SAP', 400) : json({ d: { ...e, TdsAmount: '0.00', Total1: e.Amount, Status: 'T' } }, 201)) });
    const doc = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '999999', invoice_id: vendorBill().id });
    const r = await act(doc.id, 'vend-bill');
    expect(r.status).toBe(200);
    expect(r.body.vend_bill).toMatchObject({ status: 'FAILED', message: 'SAP refused it: Vendor not found in SAP' });
    refuse = false;
    const again = await act(doc.id, 'vend-bill');
    expect(again.body.vend_bill).toMatchObject({ status: 'SENT', total_1: 100000 });
  });

  it('with no answer stays UNKNOWN, blocks a second send, and a read back settles it', async () => {
    fakeSap();
    const doc = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: vendorBill().id });
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') {
        await real(url, init); // SAP stores it, and the answer is lost
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      }
      return real(url, init);
    }));
    const r = await act(doc.id, 'vend-bill');
    expect(r.body.vend_bill.status).toBe('UNKNOWN');
    expect(r.body.vend_bill.message).toMatch(/connection was cut.*read it back/);
    expect((await act(doc.id, 'vend-bill')).status).toBe(409);
    const back = await act(doc.id, 'vend-bill/read-back');
    expect(back.status).toBe(200);
    expect(back.body.vend_bill).toMatchObject({ status: 'SENT', wt_code: 'Q4', total_1: 99900 });
  });

  it('read back of one SAP never got frees it to be sent again', async () => {
    fakeSap();
    const doc = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: vendorBill().id });
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }));
    expect((await act(doc.id, 'vend-bill')).body.vend_bill.status).toBe('FAILED'); // the token fetch failed: nothing sent
    db.prepare("UPDATE reia_vend_bill_pushes SET status = 'UNKNOWN'").run();
    fakeSap();
    const back = await act(doc.id, 'vend-bill/read-back');
    expect(back.body.vend_bill).toMatchObject({ status: 'FAILED', message: 'SAP does not hold it; send it again' });
    expect((await act(doc.id, 'vend-bill')).body.vend_bill.status).toBe('SENT');
  });
});

describe('notes and payments against the bill', () => {
  it('a credit note goes as KG C against its bill, and only once the bill is in SAP\'s table', async () => {
    fakeSap();
    const inv = vendorBill();
    const bill = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: inv.id });
    const note = makeNote(inv.id, 'CREDIT', 10000);
    const cn = await approved({ doc_kind: 'CREDIT_NOTE', side: 'VENDOR', party_no: '54', note_id: note.id });

    const early = await act(cn.id, 'vend-bill');
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/Send bill .* to SAP's bill table first/);

    await act(bill.id, 'vend-bill');
    const r = await act(cn.id, 'vend-bill');
    expect(r.body.vend_bill.status).toBe('SENT');
    expect(posts()[1].body).toMatchObject({ BillType: 'KG', NoteKind: 'C', BillNo: sapBillNo(note.note_no), RefBillNo: sapBillNo(inv.invoice_no), Amount: '10000.00' });
  });

  it('a debit note goes as KG D', async () => {
    fakeSap();
    const inv = vendorBill();
    await act((await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: inv.id })).id, 'vend-bill');
    const dn = await approved({ doc_kind: 'DEBIT_NOTE', side: 'VENDOR', party_no: '54', note_id: makeNote(inv.id, 'DEBIT', 5000).id });
    expect((await act(dn.id, 'vend-bill')).body.vend_bill.status).toBe('SENT');
    expect(posts()[1].body).toMatchObject({ BillType: 'KG', NoteKind: 'D', Amount: '5000.00' });
  });

  it('a payment goes as KZ with the amount cleared, rebate and LPS; SAP gives Total II', async () => {
    fakeSap();
    const inv = vendorBill();
    const bill = await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: inv.id });
    await act(bill.id, 'record', { sap_doc_no: '5100000050', posting_date: PAST, document_date: bill.document_date });
    await act(bill.id, 'vend-bill');
    const pay = await approved({ doc_kind: 'PAYMENT', side: 'VENDOR', against_doc_no: '5100000050', rebate: 1000, lps: 250 });
    const r = await act(pay.id, 'vend-bill');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(posts()[1].body).toMatchObject({ BillType: 'KZ', RefBillNo: sapBillNo(inv.invoice_no), ClrAmount: '100000.00', Rebate: '1000.00', Lps: '250.00' });
    expect(r.body.vend_bill).toMatchObject({ status: 'SENT', total_2: 99250, sap_status: 'W' });
  });

  it('a debit note SAP books for a vendor is KG, as the SAP team asked', async () => {
    const r = await request(app).get(`${API}/config`).set(auth(checker));
    expect(r.body.doc_types.DEBIT_NOTE).toEqual({ VENDOR: 'KG', CUSTOMER: 'DR' });
    expect(r.body.vend_bill).toEqual({ ready: true, missing: [] });
  });
});

// Found in review, 1-Dec-2026: ways one bill could be in SAP twice, or a row
// could take the figures of another database's bill.
describe('one bill, once, and only its own figures', () => {
  const bill = async (inv = vendorBill()) => ({ inv, doc: await approved({ doc_kind: 'BILL', side: 'VENDOR', party_no: '54', invoice_id: inv.id }) });
  const cancel = (id) => act(id, 'cancel', { reason: 'wrong vendor number' });
  const back = (id) => act(id, 'vend-bill/read-back');
  const refOf = (doc) => doc.ref_no.replace('SDOC', 'TST1');
  /** SAP stores the row; its answer is cut off after the headers. */
  const loseBody = () => {
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      const r = await real(url, init);
      if (init.method === 'POST') r.text = async () => { throw new TypeError('terminated'); };
      return r;
    }));
    return () => vi.stubGlobal('fetch', real);
  };

  it('is not cancelled while SAP holds it, and is once SAP has removed it', async () => {
    fakeSap();
    const { inv, doc } = await bill();
    await act(doc.id, 'vend-bill');
    const no = await cancel(doc.id);
    expect(no.status).toBe(409);
    expect(no.body.error).toMatch(/is in SAP's bill table/);
    table.clear();
    expect((await back(doc.id)).body.vend_bill.status).toBe('FAILED');
    expect((await cancel(doc.id)).body.status).toBe('CANCELLED');
    const again = await bill(inv);
    expect((await act(again.doc.id, 'vend-bill')).body.vend_bill.status).toBe('SENT');
    expect(table.size).toBe(1);
  });

  it('is not cancelled while SAP may hold it', async () => {
    fakeSap();
    const { doc } = await bill();
    const restore = loseBody();
    await act(doc.id, 'vend-bill');
    restore();
    const no = await cancel(doc.id);
    expect(no.status).toBe(409);
    expect(no.body.error).toMatch(/may be in SAP's bill table/);
  });

  it('does not go again from a second register row of the same bill', async () => {
    fakeSap();
    const { inv, doc } = await bill();
    await act(doc.id, 'vend-bill');
    db.prepare("UPDATE reia_sap_documents SET status = 'FAILED' WHERE id = ?").run(doc.id); // the BAPI refused it
    const second = await bill(inv);
    const r = await act(second.doc.id, 'vend-bill');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/same bill and is in SAP's bill table/);
    expect(table.size).toBe(1);
  });

  it('with its answer cut off is UNKNOWN, and a read back settles it', async () => {
    fakeSap();
    const { doc } = await bill();
    const restore = loseBody();
    const r = await act(doc.id, 'vend-bill');
    restore();
    expect(r.body.vend_bill).toMatchObject({ status: 'UNKNOWN', message: expect.stringMatching(/cut the answer short/) });
    expect((await back(doc.id)).body.vend_bill).toMatchObject({ status: 'SENT', total_1: 99900 });
  });

  it('refused as already in SAP, takes SAP\'s row when it is its own', async () => {
    fakeSap();
    const { doc } = await bill();
    await act(doc.id, 'vend-bill');
    db.prepare("UPDATE reia_vend_bill_pushes SET status = 'FAILED', message = 'terminated'").run(); // as the old code left it
    expect((await act(doc.id, 'vend-bill')).body.vend_bill).toMatchObject({ status: 'SENT', total_1: 99900 });
    db.prepare("UPDATE reia_vend_bill_pushes SET status = 'FAILED', message = 'terminated'").run();
    expect((await back(doc.id)).body.vend_bill.status).toBe('SENT');
  });

  it('never takes another database\'s row, and goes under a code of its own', async () => {
    fakeSap();
    const { doc } = await bill();
    table.set(refOf(doc), { PortalRef: refOf(doc), Lifnr: '0000000021', BillType: 'KR', BillNo: 'OTHER/1', Amount: '4000000.00', TdsAmount: '777.00', Total1: '1.00' });
    const r = await act(doc.id, 'vend-bill');
    expect(r.body.vend_bill).toMatchObject({ status: 'FAILED', ref_taken: 1, tds_amount: null });
    expect(r.body.vend_bill.message).toMatch(/another bill under TST1.*Lifnr, BillNo, Amount differ/);
    expect((await back(doc.id)).body.vend_bill).toMatchObject({ status: 'FAILED', tds_amount: null });
    const stuck = await act(doc.id, 'vend-bill');
    expect(stuck.status).toBe(409);
    expect(stuck.body.error).toMatch(/SAP_PORTAL_REF_CODE/);
    process.env.SAP_PORTAL_REF_CODE = 'MAC1';
    const ok = await act(doc.id, 'vend-bill');
    expect(ok.body.vend_bill).toMatchObject({ status: 'SENT', ref_taken: 0, portal_ref: doc.ref_no.replace('SDOC', 'MAC1') });
  });

  it('keeps the key it was first sent under when the code changes', async () => {
    let refuse = true;
    fakeSap({ create: (e) => (refuse ? sapError('Vendor locked', 400) : json({ d: { ...e, TdsAmount: '0.00', Total1: e.Amount, Status: 'T' } }, 201)) });
    const { doc } = await bill();
    await act(doc.id, 'vend-bill');
    process.env.SAP_PORTAL_REF_CODE = 'MAC1';
    refuse = false;
    expect((await act(doc.id, 'vend-bill')).body.vend_bill).toMatchObject({ status: 'SENT', portal_ref: refOf(doc) });
  });

  it('does not go from a database with no code of its own', async () => {
    for (const code of ['', 'SD', 'TOOLONG', 'A/B1']) {
      process.env.SAP_PORTAL_REF_CODE = code;
      const r = await request(app).get(`${API}/config`).set(auth(checker));
      expect(r.body.vend_bill.ready).toBe(false);
      expect(r.body.vend_bill.missing.join()).toMatch(/SAP_PORTAL_REF_CODE/);
    }
    fakeSap();
    const { doc } = await bill();
    expect((await act(doc.id, 'vend-bill')).status).toBe(400);
    expect(posts()).toHaveLength(0);
  });

  it('a refusal that cannot be checked in SAP stays UNKNOWN', async () => {
    fakeSap({ create: () => sapError('Refused', 400) });
    const { doc } = await bill();
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (String(url).includes('VendBillSet(')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      return real(url, init);
    }));
    expect((await act(doc.id, 'vend-bill')).body.vend_bill.status).toBe('UNKNOWN');
  });

  it('a service that is not there, or another client, is not "SAP does not hold it"', async () => {
    fakeSap();
    const { doc } = await bill();
    await act(doc.id, 'vend-bill');
    const real = globalThis.fetch;
    for (const gone of [
      () => sapError('No service found', 404, { code: '/IWFND/MED/170', service: '' }),
      () => sapError('Resource not found for segment', 404, { code: '/IWFND/CM_BEC/026' }),
      () => json({ error: { code: '00505692409C1ED98BC4D3E4C61A94DA', message: { lang: 'en', value: 'Resource not found for URI segment' } } }, 404),
      () => new Response('Forbidden', { status: 403 }),
      () => sapError('Something else', 404, { code: 'XX/001', service: 'OTHER_SRV' }),
      () => json({}, 404),
      () => json({ d: null }, 200),
      () => new Response('', { status: 200 }),
      () => new Response('<html>Not found</html>', { status: 404 }),
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => gone()));
      expect((await back(doc.id)).status).toBe(502);
    }
    vi.stubGlobal('fetch', real);
    process.env.SAP_VEND_BILL_CLIENT = '200';
    expect((await back(doc.id)).body.error).toMatch(/sent to SAP client 300/);
    expect(db.prepare('SELECT status FROM reia_vend_bill_pushes').get().status).toBe('SENT');
  });

  it('a row SAP refused is FAILED with SAP\'s reason, and may be sent again or cancelled', async () => {
    fakeSap({ create: () => sapError('Bill X of this vendor is already in SAP as WIN1/2026-27/000009', 409) });
    const { doc } = await bill();
    expect((await act(doc.id, 'vend-bill')).body.vend_bill).toMatchObject({ status: 'FAILED', ref_taken: 0, message: expect.stringMatching(/already in SAP as WIN1/) });
    expect((await back(doc.id)).body.vend_bill.status).toBe('FAILED');
    expect((await cancel(doc.id)).body.status).toBe('CANCELLED');
  });

  it('is not read back while it is still being sent', async () => {
    fakeSap();
    const { doc } = await bill();
    await act(doc.id, 'vend-bill');
    db.prepare("UPDATE reia_vend_bill_pushes SET status = 'UNKNOWN', message = 'Sending; no answer from SAP yet', updated_at = datetime('now')").run();
    expect((await back(doc.id)).status).toBe(409);
    db.prepare("UPDATE reia_vend_bill_pushes SET updated_at = datetime('now', '-200 seconds')").run();
    expect((await back(doc.id)).body.vend_bill.status).toBe('SENT');
  });

  it('a row changed in SAP after it was sent is reported, never freed to go again', async () => {
    fakeSap();
    const { doc } = await bill();
    await act(doc.id, 'vend-bill');
    table.get(refOf(doc)).Amount = '5.00';
    const r = await back(doc.id);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/no longer agrees.*Amount/);
    expect(db.prepare('SELECT status FROM reia_vend_bill_pushes').get().status).toBe('SENT');
  });

  it('compares as SAP writes: padded vendor, its own date and decimals', () => {
    const sent = { Lifnr: '54', BillType: 'KR', BillNo: 'INV-PPA/2026/1', Amount: '100000.00', Bldat: '/Date(1777852800000)/' };
    expect(compareRow(sent, { ...sent, Lifnr: '0000000054', Amount: '100000.000' }).verdict).toBe('SAME');
    expect(compareRow(sent, { ...sent, Amount: '100000.01' })).toEqual({ verdict: 'OTHER', fields: ['Amount'] });
    expect(compareRow(sent, { ...sent, Bldat: '/Date(1777939200000)/' })).toEqual({ verdict: 'UNCLEAR', fields: ['Bldat'] });
    expect(compareRow(sent, { ...sent, BillNo: '' })).toEqual({ verdict: 'UNCLEAR', fields: ['BillNo'] });
  });
});
