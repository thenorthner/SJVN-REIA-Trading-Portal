import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { auth, tokenFor } from './helpers/reia.js';

// The CSV File Uploader's open items (CSV_Uploader_E2E_2026-11-04.md): portfolio
// IDs checked against the master, the charges register and its read screen,
// uploaded charges and RLDC schedules feeding the bills, withdrawing an upload,
// and the size refusal naming the route's own limit.

let app;
let db;
let newId;
let seedRateMaster;
let buildExchangeInvoice;
let computeBilateralSettlement;
const desk = () => auth(tokenFor('TRADING_USER'));

const CLIENT = 'TCL-OPEN-ITEMS';
const CONTRACT = 'EXC-OPEN-ITEMS';
const TX = 'BIL-OPEN-ITEMS';
const APPROVAL = 'NR/OPEN/2026/1';

function send(fields, csv, name = 'f.csv', headers = desk()) {
  const r = request(app).post('/api/csv-uploads').set(headers);
  for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
  return r.attach('file', Buffer.from(csv), name);
}

const CHARGES = { upload_kind: 'CHARGES', exchange: 'IEX', start_date: '2026-09-01', end_date: '2026-09-30' };
const RLDC = { upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-09-02' };

beforeAll(async () => {
  ({ app } = await import('../src/server.js'));
  db = (await import('../src/db/index.js')).default;
  ({ newId } = await import('../src/util.js'));
  ({ seedRateMaster } = await import('../src/services/rateMaster.js'));
  ({ buildExchangeInvoice } = await import('../src/services/exchangeSettlement.js'));
  ({ computeBilateralSettlement } = await import('../src/services/bilateralSettlement.js'));

  db.prepare('DELETE FROM rate_master').run();
  seedRateMaster();
  db.prepare("INSERT INTO trading_clients (id, name, client_type) VALUES (?, 'Open Items DISCOM', 'DISCOM')").run(CLIENT);
  db.prepare(`INSERT INTO client_exchange_portfolios (id, client_id, exchange, portfolio_id, portfolio_name)
    VALUES ('CEP-OI-1', ?, 'IEX', 'N1OPEN0001', 'Open Items')`).run(CLIENT);

  // An exchange contract with one cleared day on IEX.
  db.prepare(`INSERT INTO exchange_contracts (id, start_date, end_date, side, client_id, client_name, concerned_sldc, region, product, trading_margin, status)
    VALUES (?, '2026-09-01', '2026-09-30', 'Buyer', ?, 'Open Items DISCOM', 'Delhi', 'NR', 'DAM', 0.02, 'ACTIVE')`).run(CONTRACT, CLIENT);
  const bid = newId('BID');
  db.prepare(`INSERT INTO bids (id, client_id, exchange, product, bid_date, delivery_date, quantum_mw, price_per_unit, cleared_quantum_mw, contract_id, status, created_by)
    VALUES (?, ?, 'IEX', 'DAM', '2026-09-02', '2026-09-02', 100, 4, 100, ?, 'CLEARED', 'SYSTEM')`).run(bid, CLIENT, CONTRACT);
  db.prepare(`INSERT INTO bid_blocks (id, bid_id, time_block, quantum_mw, price_per_unit, cleared_quantum_mw, cleared_price, status)
    VALUES (?, ?, '00:00-00:15', 100, 4, 100, 4, 'CLEARED')`).run(newId('BLK'), bid);

  // A bilateral transaction under an NOAR approval, two blocks on one day.
  db.prepare(`INSERT INTO bilateral_transactions (id, counterparty, quantum_mw, tariff_per_unit, purchase_rate_per_unit, sale_rate_per_unit,
      trading_margin_per_unit, loss_injection_state, loss_inter_state, loss_drawee_state, start_date, end_date, procurer_name, procurer_sldc, supplier_sldc, noar_contract_no)
    VALUES (?, 'Open Items DISCOM', 50, 4.5, 4.47, 4.5, 0.03, 0, 0, 0, '2026-09-01', '2026-09-07', 'Open Items DISCOM', 'Delhi', 'West Bengal', ?)`).run(TX, APPROVAL);
  for (const block of ['00:00-00:15', '00:15-00:30']) {
    db.prepare(`INSERT INTO bilateral_schedules (id, transaction_id, schedule_date, time_block, approved_mw, curtailed_mw, actual_mw, dsm_penalty_amount, status)
      VALUES (?, ?, '2026-09-02', ?, 100, 0, NULL, 0, 'APPROVED')`).run(newId('SCH'), TX, block);
  }
});

afterAll(() => {
  db.prepare("DELETE FROM view_bill_invoices WHERE invoice_no LIKE 'TEST/OPEN/%'").run();
});

describe('Charges upload: portfolio IDs are checked against the master', () => {
  it('refuses the whole file, naming each line whose portfolio is not on record for that exchange', async () => {
    const csv = [
      'charge_date,portfolio_id,amount_inr',
      '2026-09-02,N1OPEN0001,100',
      '2026-09-03,N1TYPO0001,100',
      '2026-09-04,N1OPEN0001,100',
      '2026-09-05,N1NOBODY,100',
    ].join('\n');
    const res = await send({ ...CHARGES, charges_type: 'Exchange Fee' }, csv);
    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      'Line 3: portfolio_id "N1TYPO0001" is not a IEX portfolio of any client on Update Portfolio ID',
      'Line 5: portfolio_id "N1NOBODY" is not a IEX portfolio of any client on Update Portfolio ID',
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM exchange_charge_lines WHERE portfolio_id IN ('N1OPEN0001','N1TYPO0001')").get().n).toBe(0);
  });

  it("is checked on the exchange chosen: an IEX portfolio is not a PXIL one", async () => {
    const res = await send({ ...CHARGES, exchange: 'PXIL', charges_type: 'Exchange Fee' }, 'charge_date,portfolio_id,amount_inr\n2026-09-02,N1OPEN0001,1\n');
    expect(res.status).toBe(400);
    expect(res.body.errors[0]).toMatch(/not a PXIL portfolio/);
  });

  it('needs the exchange, from its fixed set', async () => {
    const res = await send({ ...CHARGES, exchange: 'NSE', charges_type: 'Exchange Fee' }, 'charge_date,portfolio_id,amount_inr\n2026-09-02,N1OPEN0001,1\n');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Exchange must be one of: IEX, PXIL, HPX/);
  });
});

describe('Uploaded charges: the register and the bill', () => {
  let feeUpload;

  it("takes the master's spelling and client, and the register lists it by month and exchange", async () => {
    const res = await send({ ...CHARGES, charges_type: 'Exchange Fee' }, 'charge_date,portfolio_id,amount_inr\n2026-09-02,n1open0001,1234.5\n');
    expect(res.status).toBe(201);
    feeUpload = res.body.id;
    expect(res.body.exchange).toBe('IEX');
    const tx = await send({ ...CHARGES, charges_type: 'Transmission Charges' }, 'charge_date,portfolio_id,amount_inr\n2026-09-02,N1OPEN0001,5000\n');
    expect(tx.status).toBe(201);

    const reg = await request(app).get('/api/csv-uploads/charges?month=2026-09&exchange=IEX').set(auth(tokenFor('FINANCE_USER')));
    expect(reg.status).toBe(200);
    expect(reg.body.lines.map((l) => [l.portfolio_id, l.client_name, l.charge_head, l.amount_inr])).toEqual([
      ['N1OPEN0001', 'Open Items DISCOM', 'Exchange Fee', 1234.5],
      ['N1OPEN0001', 'Open Items DISCOM', 'Transmission Charges', 5000],
    ]);
    expect(reg.body.total_inr).toBe(6234.5);
    expect((await request(app).get('/api/csv-uploads/charges?month=2026-09&exchange=PXIL').set(desk())).body.lines).toEqual([]);
    expect((await request(app).get('/api/csv-uploads/charges?month=2026-9').set(desk())).status).toBe(400);
  });

  it("bills the exchange's own fee and transmission in place of the rate-master estimate", () => {
    const priced = buildExchangeInvoice({ contract_id: CONTRACT, bill_type: 'EXCHANGE_OA', options: { gst_applicable: true } });
    const desc = priced.line_items.map((l) => l.description);
    expect(priced.line_items.find((l) => l.description === 'IEX transaction fee (as billed by IEX)').amount).toBe(1235);
    expect(priced.line_items.find((l) => l.description === 'Transmission Charges (as billed by IEX)').amount).toBe(5000);
    // The computed transmission legs are not billed a second time.
    expect(desc.some((d) => d === 'ISTS' || / STU$/.test(d))).toBe(false);
    expect(priced.settlement.uploaded_sources.charges_upload_ids).toContain(feeUpload);
    // The energy bill has no exchange charges on it.
    const energy = buildExchangeInvoice({ contract_id: CONTRACT, bill_type: 'EXCHANGE_ENERGY' });
    expect(energy.line_items.some((l) => /as billed by/.test(l.description))).toBe(false);
  });
});

describe('Uploaded RLDC schedule feeds the bilateral energy', () => {
  const file = (mw) => `approval_no,time_block,buyer_schedule_mw\n${APPROVAL},1,${mw}\n${APPROVAL},2,${mw}\n`;

  it('bills the desk schedule until a file is uploaded, then the latest revision of the RLDC schedule', async () => {
    expect(computeBilateralSettlement({ transaction_id: TX }).energy.delivered_mwh).toBe(50);

    expect((await send({ ...RLDC, revision_no: 1, upload_type: 'Provisional Schedule' }, file(80))).status).toBe(201);
    let s = computeBilateralSettlement({ transaction_id: TX });
    expect(s.energy.delivered_mwh).toBe(40);
    expect(s.energy.rldc_schedule_blocks).toBe(2);
    // A provisional schedule moves the energy but does not make the bill final.
    expect(s.energy.is_final).toBe(false);

    const r2 = await send({ ...RLDC, revision_no: 2, upload_type: 'Implemented Schedule' }, file(90));
    expect(r2.status).toBe(201);
    s = computeBilateralSettlement({ transaction_id: TX });
    expect(s.energy.delivered_mwh).toBe(45);
    expect(s.energy.is_final).toBe(true);
    expect(s.uploaded_sources.rldc_schedule_upload_ids).toEqual([r2.body.id]);
  });
});

describe('Withdrawing an upload', () => {
  async function chargesUpload(date, amount) {
    const res = await send({ ...CHARGES, charges_type: 'Other Charges' }, `charge_date,portfolio_id,amount_inr\n${date},N1OPEN0001,${amount}\n`);
    expect(res.status).toBe(201);
    return res.body.id;
  }
  const withdraw = (id, reason, headers = desk()) => request(app).post(`/api/csv-uploads/${id}/withdraw`).set(headers).send({ reason });

  it('removes the rows it loaded, keeps the record with the reason, and is audited', async () => {
    const id = await chargesUpload('2026-09-20', 777);
    expect((await withdraw(id, 'short')).status).toBe(400);
    expect((await withdraw(id, 'Wrong portfolio file', auth(tokenFor('FINANCE_USER')))).status).toBe(403);

    const res = await withdraw(id, 'Loaded the August file by mistake');
    expect(res.status).toBe(200);
    expect(res.body.rows_removed).toBe(1);
    expect(res.body.upload).toMatchObject({ status: 'CANCELLED', withdraw_reason: 'Loaded the August file by mistake', rows_withdrawn: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM exchange_charge_lines WHERE upload_id = ?').get(id).n).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'CSV_UPLOAD_WITHDRAWN' AND entity_id = ?").get(id).n).toBe(1);
    expect((await withdraw(id, 'Loaded the August file by mistake')).status).toBe(409);
  });

  it('is refused while a bill in force was priced off its rows, and allowed once that bill is cancelled', async () => {
    // Dated on the bill's cleared day, so the bill is priced off it.
    const id = await chargesUpload('2026-09-02', 300);
    const priced = buildExchangeInvoice({ contract_id: CONTRACT, bill_type: 'EXCHANGE_OA', options: { gst_applicable: true } });
    expect(priced.settlement.uploaded_sources.charges_upload_ids).toContain(id);
    const billId = newId('VBI');
    db.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, status, exchange_contract_id, breakup_json)
      VALUES (?, 'EXCHANGE_OA', 'Open Items DISCOM', 'TEST/OPEN/1', ?, '2026-10-01', 'ACTIVE', ?, ?)`)
      .run(billId, priced.invoice_amount, CONTRACT, JSON.stringify({ line_items: priced.line_items, settlement: priced.settlement }));

    const refused = await withdraw(id, 'Exchange re-issued its invoice');
    expect(refused.status).toBe(409);
    expect(refused.body.errors).toEqual(['TEST/OPEN/1 (EXCHANGE_OA, Open Items DISCOM)']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM exchange_charge_lines WHERE upload_id = ?').get(id).n).toBe(1);

    db.prepare("UPDATE view_bill_invoices SET status = 'CANCELLED' WHERE id = ?").run(billId);
    expect((await withdraw(id, 'Exchange re-issued its invoice')).status).toBe(200);
  });

  it('takes an RLDC schedule upload back out of the bill, newest first, bringing back the revision it replaced', async () => {
    const [rev2, rev1] = db.prepare("SELECT id FROM csv_uploads WHERE upload_kind = 'RLDC_SCHEDULE' AND status = 'PROCESSED' AND reading_date = '2026-09-02' ORDER BY rowid DESC").all();
    // Revision 1 was replaced by revision 2, so it cannot go first.
    const first = await withdraw(rev1.id, 'RLDC withdrew the revision');
    expect(first.status).toBe(409);
    expect(first.body.error).toMatch(/later upload replaced rows/);
    expect(first.body.errors[0]).toMatch(new RegExp(`^${rev2.id} .*replaced 2 of its rows`));

    const res = await withdraw(rev2.id, 'RLDC withdrew the revision');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ rows_removed: 2, rows_restored: 2, rows_not_restored: 0 });
    // Revision 1 (80 MW) is back and bills again.
    expect(computeBilateralSettlement({ transaction_id: TX }).energy.delivered_mwh).toBe(40);

    expect((await withdraw(rev1.id, 'RLDC withdrew the revision')).status).toBe(200);
    expect(computeBilateralSettlement({ transaction_id: TX }).energy.delivered_mwh).toBe(50);
  });

  it('refuses an MMR upload, which is put right by uploading the right workbook', async () => {
    const id = newId('UPL');
    db.prepare(`INSERT INTO csv_uploads (id, upload_kind, filename, status) VALUES (?, 'MMR_EXCEL', 'mmr.xlsx', 'PROCESSED')`).run(id);
    const res = await withdraw(id, 'Wrong month workbook uploaded');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/uploading the right workbook/);
  });
});

describe('Upload size refusal', () => {
  it('names the limit of the route that refused, not a fixed 10 MB', async () => {
    const { sizedUpload, formatBytes } = await import('../src/middleware/uploadLimit.js');
    expect(formatBytes(15 * 1024 * 1024)).toBe('15 MB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
    const mini = express();
    mini.post('/u', sizedUpload({ limits: { fileSize: 2 * 1024 * 1024 } }).single('file'), (_req, res) => res.json({ ok: true }));
    // The app's own handler formats it.
    mini.use((err, _req, res, _next) => {
      res.status(413).json({ limitBytes: err.limitBytes, code: err.code });
    });
    const res = await request(mini).post('/u').attach('file', Buffer.alloc(2 * 1024 * 1024 + 1), 'big.bin');
    expect(res.body).toEqual({ limitBytes: 2 * 1024 * 1024, code: 'LIMIT_FILE_SIZE' });
  });

  it('the app-wide handler prints no number when a route did not say its limit', async () => {
    const { uploadTooBigMessage } = await import('../src/middleware/uploadLimit.js');
    expect(uploadTooBigMessage({ code: 'LIMIT_FILE_SIZE' })).toBe('The file is too large for this upload.');
    expect(uploadTooBigMessage({ code: 'LIMIT_FILE_SIZE', limitBytes: 15 * 1024 * 1024 })).toBe('The file is too large: this upload takes files up to 15 MB.');
  });
});

describe('CEA region rows', () => {
  beforeEach(() => db.prepare("DELETE FROM cea_installed_capacity WHERE month_year = '2026-10'").run());

  it('are not states: none is stored, whatever figure it carries', async () => {
    const XLSX = (await import('xlsx')).default;
    const { processCapacityBuffer, isRegionOrTotalRow } = await import('../src/services/ceaScraper.js');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['h'], ['h'], ['h'], ['h'], ['Region/State', 'Sector', 'Capacity (MW)'],
      ['Northern Region', 'ALL', 0], ['Delhi', 'State', 2050.5], ['Total NR', 'ALL', 2050.5],
      ['Western Region', 'ALL', 0], ['Gujarat', 'State', 23000], ['All India', 'ALL', 25050.5],
    ]), 'Capacity');
    expect(processCapacityBuffer(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), '2026-10')).toBe(2);
    expect(db.prepare("SELECT state FROM cea_installed_capacity WHERE month_year = '2026-10' ORDER BY state").all().map((r) => r.state))
      .toEqual(['Delhi', 'Gujarat']);
    expect(isRegionOrTotalRow('Arunachal Pradesh')).toBe(false);
    expect(isRegionOrTotalRow('Grand Total')).toBe(true);
  });
});

describe('Uploaded charges shared by contracts trading under one portfolio', () => {
  const SIB = 'EXC-OPEN-ITEMS-RTM';
  const OWN = 'EXC-OPEN-ITEMS-OWNPF';

  beforeAll(() => {
    // The same client also trades RTM under the same portfolio, and clears
    // three times the DAM contract's volume on the same day.
    db.prepare(`INSERT INTO exchange_contracts (id, start_date, end_date, side, client_id, client_name, concerned_sldc, region, product, trading_margin, status)
      VALUES (?, '2026-09-01', '2026-09-30', 'Buyer', ?, 'Open Items DISCOM', 'Delhi', 'NR', 'RTM', 0.02, 'ACTIVE')`).run(SIB, CLIENT);
    const bid = newId('BID');
    db.prepare(`INSERT INTO bids (id, client_id, exchange, product, bid_date, delivery_date, quantum_mw, price_per_unit, cleared_quantum_mw, contract_id, status, created_by)
      VALUES (?, ?, 'IEX', 'RTM', '2026-09-02', '2026-09-02', 300, 4, 300, ?, 'CLEARED', 'SYSTEM')`).run(bid, CLIENT, SIB);
    db.prepare(`INSERT INTO bid_blocks (id, bid_id, time_block, quantum_mw, price_per_unit, cleared_quantum_mw, cleared_price, status)
      VALUES (?, ?, '00:00-00:15', 300, 4, 300, 4, 'CLEARED')`).run(newId('BLK'), bid);
    // A third contract names a portfolio of its own: it bears none of N1OPEN0001's charges.
    db.prepare(`INSERT INTO exchange_contracts (id, portfolio_id, start_date, end_date, side, client_id, client_name, concerned_sldc, region, product, trading_margin, status)
      VALUES (?, 'N1OTHER0002', '2026-09-01', '2026-09-30', 'Buyer', ?, 'Open Items DISCOM', 'Delhi', 'NR', 'GTAM', 0.02, 'ACTIVE')`).run(OWN, CLIENT);
  });

  afterAll(() => {
    db.prepare('DELETE FROM bid_blocks WHERE bid_id IN (SELECT id FROM bids WHERE contract_id IN (?, ?))').run(SIB, OWN);
    db.prepare('DELETE FROM bids WHERE contract_id IN (?, ?)').run(SIB, OWN);
    db.prepare('DELETE FROM exchange_contracts WHERE id IN (?, ?)').run(SIB, OWN);
  });

  it('bills each contract its share by cleared volume, so the portfolio is billed once in all', () => {
    const fee = (l) => l.line_items.find((x) => x.description === 'IEX transaction fee (as billed by IEX)').amount;
    const tx = (l) => l.line_items.find((x) => x.description === 'Transmission Charges (as billed by IEX)').amount;
    const dam = buildExchangeInvoice({ contract_id: CONTRACT, bill_type: 'EXCHANGE_OA', options: { gst_applicable: true } });
    const rtm = buildExchangeInvoice({ contract_id: SIB, bill_type: 'EXCHANGE_OA', options: { gst_applicable: true } });
    expect(dam.settlement.uploaded_charges.share).toBe(0.25);
    expect(rtm.settlement.uploaded_charges.share).toBe(0.75);
    expect(tx(dam)).toBe(1250);
    expect(tx(rtm)).toBe(3750);
    expect(fee(dam) + fee(rtm)).toBe(1235);
    expect(dam.warnings.some((w) => /shared with EXC-OPEN-ITEMS-RTM \(RTM\).*bears 25%/.test(w))).toBe(true);
    // The contract that names its own portfolio neither shares nor reads N1OPEN0001.
    expect(dam.settlement.uploaded_charges.shared_with.map((c) => c.contract_id)).toEqual([SIB]);
  });

  it("a contract that names its own portfolio reads only that portfolio's charges", async () => {
    const { portfoliosFor } = await import('../src/services/uploadedBillingSources.js');
    expect(portfoliosFor(CLIENT, 'IEX', 'n1other0002')).toEqual(['N1OTHER0002']);
    expect(portfoliosFor(CLIENT, 'IEX', null)).toEqual(['N1OPEN0001']);
  });
});

describe('Every upload route states its own size limit', () => {
  it('no route builds a plain multer() any more', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const dirs = ['src/routes', 'src/services'];
    const plain = [];
    for (const d of dirs) {
      for (const f of readdirSync(d).filter((n) => n.endsWith('.js'))) {
        const src = readFileSync(path.join(d, f), 'utf-8');
        if (/\bmulter\(\s*\{/.test(src)) plain.push(`${d}/${f}`);
      }
    }
    expect(plain).toEqual([]);
  });
});
