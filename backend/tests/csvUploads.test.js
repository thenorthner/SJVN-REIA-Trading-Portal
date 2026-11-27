import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import request from 'supertest';
import XLSX from 'xlsx';
import { auth, tokenFor } from './helpers/reia.js';

// The CSV File Uploader screens. They used to keep a file's name and the row
// count the browser claimed, and drop the file; these tests hold them to
// reading it, row by row, into the tables the reports read.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MMC_NOV = path.join(__dirname, '../cerc_downloads/2025-11/MMC_Report_2025-11.xlsx');

let app;
let db;
let dir;
const desk = () => auth(tokenFor('TRADING_USER'));

beforeAll(async () => {
  // The MMR upload replaces the month's report on disk: a temp folder, not the tracked one.
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sjvn-mmr-'));
  process.env.SJVN_CERC_DIR = dir;
  ({ app } = await import('../src/server.js'));
  db = (await import('../src/db/index.js')).default;
  // A charges file's portfolios must be on the portfolio master.
  db.prepare("INSERT OR IGNORE INTO trading_clients (id, name, client_type) VALUES ('TCL-CSV-TEST', 'CSV Test Client', 'DISCOM')").run();
  db.prepare("INSERT OR IGNORE INTO trading_clients (id, name, client_type) VALUES ('TCL-CSV-TEST9', 'CSV Test Client 9', 'DISCOM')").run();
  db.prepare(`INSERT OR IGNORE INTO client_exchange_portfolios (id, client_id, exchange, portfolio_id, portfolio_name)
    VALUES ('CEP-CSV-1', 'TCL-CSV-TEST', 'IEX', 'TESTPF01', 'CSV Test'), ('CEP-CSV-9', 'TCL-CSV-TEST9', 'IEX', 'TESTPF09', 'CSV Test 9')`).run();
});

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function send(fields, file, headers = desk()) {
  const r = request(app).post('/api/csv-uploads').set(headers);
  for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
  if (file) r.attach('file', Buffer.from(file.content), file.name);
  return r;
}

const CHARGES = { upload_kind: 'CHARGES', exchange: 'IEX', start_date: '2026-10-01', end_date: '2026-10-07', charges_type: 'Exchange Fee' };

describe('Charges uploader', () => {
  it('refuses an upload that carries no file', async () => {
    const res = await request(app).post('/api/csv-uploads').set(desk())
      .send({ ...CHARGES, filename: 'charges.csv', row_count: 2 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Attach the file/);
  });

  it('loads every row of a good file, and a second file for the same keys replaces them', async () => {
    const csv = 'Date,Portfolio ID,Amount (Rs.)\n2026-10-01,TESTPF01,1250.50\n02/10/2026,TESTPF01,"1,180.00"\n';
    const first = await send(CHARGES, { name: 'charges.csv', content: csv });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ status: 'PROCESSED', row_count: 2, rows_replaced: 0 });
    const lines = db.prepare('SELECT charge_date, amount_inr, charge_head FROM exchange_charge_lines WHERE portfolio_id = ? ORDER BY charge_date').all('TESTPF01');
    expect(lines).toEqual([
      { charge_date: '2026-10-01', amount_inr: 1250.5, charge_head: 'Exchange Fee' },
      { charge_date: '2026-10-02', amount_inr: 1180, charge_head: 'Exchange Fee' },
    ]);

    const again = await send(CHARGES, { name: 'charges-corrected.csv', content: csv.replace('1250.50', '1300') });
    expect(again.body.rows_replaced).toBe(2);
    expect(db.prepare('SELECT COUNT(*) AS n FROM exchange_charge_lines WHERE portfolio_id = ?').get('TESTPF01').n).toBe(2);
  });

  it('lists every bad row by its line, and loads none of the file', async () => {
    const csv = [
      'charge_date,portfolio_id,charge_head,amount_inr',
      '2026-10-03,TESTPF09,,100',
      '2026-10-03,TESTPF09,,200', // repeats line 2
      '2026-10-09,TESTPF09,,300', // after the period
      '2026-10-04,TESTPF09,Clearing Charges,1', // another type
      '2026-10-05,TESTPF09,,abc',
      '2026-02-30,TESTPF09,,5',
    ].join('\n');
    const res = await send(CHARGES, { name: 'bad.csv', content: csv });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveLength(5);
    expect(res.body.errors[0]).toBe('Line 3: repeats line 2');
    expect(res.body.errors.join('\n')).toMatch(/Line 4: 2026-10-09 is outside 2026-10-01 to 2026-10-07/);
    expect(db.prepare('SELECT COUNT(*) AS n FROM exchange_charge_lines WHERE portfolio_id = ?').get('TESTPF09').n).toBe(0);
  });

  it('names a column the header row is missing', async () => {
    const res = await send(CHARGES, { name: 'cols.csv', content: 'date,portfolio\n2026-10-01,TESTPF01\n' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/does not have the column amount_inr/);
  });

  it('is the desk\'s to upload; Management and Finance read the list', async () => {
    const csv = { name: 'c.csv', content: 'charge_date,portfolio_id,amount_inr\n2026-10-01,TESTPF01,1\n' };
    for (const role of ['MANAGEMENT', 'FINANCE_USER']) {
      expect((await send(CHARGES, csv, auth(tokenFor(role)))).status).toBe(403);
      expect((await request(app).get('/api/csv-uploads?kind=charges').set(auth(tokenFor(role)))).status).toBe(200);
    }
  });

  it('gives a template whose columns are the ones it reads', async () => {
    const res = await request(app).get('/api/csv-uploads/sample/CHARGES').set(desk());
    expect(res.text.split('\n')[0]).toBe('charge_date,portfolio_id,charge_head,amount_inr');
  });
});

describe('RLDC Schedule uploader', () => {
  const RLDC = { upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-10-20', upload_type: 'Implemented Schedule' };
  const day = (mw) => [
    'Approval No.,Time Block,Seller Name,Buyer Name,seller_schedule_mw,buyer_schedule_mw',
    `TEST/NR/1,1,TEST SELLER,TEST BUYER,${mw},${mw - 1}`,
    `TEST/NR/1,00:15-00:30,TEST SELLER,TEST BUYER,${mw},${mw - 1}`,
  ].join('\n');

  it('loads a revision, takes a later one in its place, and refuses an earlier one', async () => {
    expect((await send({ ...RLDC, revision_no: '1' }, { name: 's1.csv', content: day(10) })).status).toBe(201);
    const r2 = await send({ ...RLDC, revision_no: '2' }, { name: 's2.csv', content: day(20) });
    expect(r2.body.rows_replaced).toBe(2);
    const back = await send({ ...RLDC, revision_no: '1' }, { name: 's1.csv', content: day(10) });
    expect(back.status).toBe(400);
    expect(back.body.error).toMatch(/older than what is already loaded/);

    const blocks = (await request(app).get('/api/iset-reports/implemented-block-wise').set(desk())).body
      .filter((b) => b.approval_no === 'TEST/NR/1');
    expect(blocks.map((b) => [b.time_block, b.seller_schedule_mw, b.buyer_schedule_mw])).toEqual([[1, 20, 19], [2, 20, 19]]);
    const summary = (await request(app).get('/api/iset-reports/implemented-schedule').set(desk())).body
      .find((s) => s.seller_name === 'TEST SELLER');
    expect(summary).toMatchObject({ seller_schedule_mwh: 10, buyer_schedule_mwh: 9.5 });
  });

  it('refuses a revision that is not a number and a block past 96', async () => {
    expect((await send({ ...RLDC, revision_no: 'abc' }, { name: 's.csv', content: day(5) })).status).toBe(400);
    const res = await send({ ...RLDC, revision_no: '3' }, { name: 's.csv', content: 'approval_no,time_block,mw\nTEST/NR/2,97,5\n' });
    expect(res.body.errors).toEqual(['Line 2: time_block "97" is not a block from 1 to 96']);
  });
});

describe('Refund Report uploaders', () => {
  const REFUND = { upload_kind: 'REFUND', start_date: '2026-10-01', end_date: '2026-10-31', rldc: 'NRLDC' };
  const file = 'application_id,from_date,to_date,net_payable,received,refund_from_rldc\nTESTAPP1,05-Oct-2026,05-Oct-2026,-100,900,1000\n';

  it('puts the rows in the NRLDC Refund Report, once however often it is uploaded', async () => {
    const count = async (kind) => (await request(app).get(`/api/iset-reports/${kind}`).set(desk())).body
      .filter((r) => r.application_id === 'TESTAPP1').length;
    expect((await send(REFUND, { name: 'r.csv', content: file })).status).toBe(201);
    expect((await send(REFUND, { name: 'r.csv', content: file })).body.rows_replaced).toBe(1);
    expect(await count('nrldc-refund')).toBe(1);
    expect(await count('nrldc-refund-latest')).toBe(0);
    const row = (await request(app).get('/api/iset-reports/nrldc-refund').set(desk())).body.find((r) => r.application_id === 'TESTAPP1');
    expect(row).toMatchObject({ from_date: '2026-10-05', net_payable: -100, refund_from_rldc: 1000, rldc: 'NRLDC' });

    expect((await send({ ...REFUND, upload_kind: 'REFUND_LATEST' }, { name: 'l.csv', content: file })).status).toBe(201);
    expect(await count('nrldc-refund-latest')).toBe(1);
  });

  it('refuses a row outside the upload\'s period', async () => {
    const res = await send(REFUND, { name: 'r.csv', content: 'application_id,from_date,to_date,refund_from_rldc\nTESTAPP2,2026-09-01,2026-09-02,1\n' });
    expect(res.status).toBe(400);
    expect(res.body.errors[0]).toMatch(/falls outside 2026-10-01 to 2026-10-31/);
  });
});

describe('MMR Excel uploader', () => {
  const MMR = { upload_kind: 'MMR_EXCEL', year: 2025 };
  const workbook = () => ({ name: 'MMC Report Nov 2025.xlsx', content: fs.readFileSync(MMC_NOV) });

  it("refuses CERC's November report uploaded as October", async () => {
    const res = await send({ ...MMR, month: 10 }, workbook());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/report for November 2025, not October 2025/);
  });

  it('reads the workbook into the market tables, keeping the copy it replaces', async () => {
    const first = await send({ ...MMR, month: 11 }, workbook());
    expect(first.status).toBe(201);
    expect(first.body.row_count).toBeGreaterThan(100);
    expect(db.prepare("SELECT COUNT(*) AS n FROM cerc_market_data WHERE report_period = '2025-11'").get().n).toBeGreaterThan(0);
    expect(db.prepare("SELECT report_period FROM cerc_monthly_summary WHERE report_period = '2025-11'").get()).toBeTruthy();

    expect((await send({ ...MMR, month: 11 }, workbook())).status).toBe(201);
    expect(fs.existsSync(path.join(dir, '2025-11', 'MMC_Report_2025-11.previous.xlsx'))).toBe(true);

    // Filed in the document manager like a fetched report: one document for the
    // month, a version for each upload, the older one pointing at the kept copy.
    const docs = db.prepare("SELECT id FROM documents WHERE document_type = 'CERC_REPORT' AND title = 'CERC MMC Report 2025-11'").all();
    expect(docs).toHaveLength(1);
    const versions = db.prepare('SELECT version_number, file_path, file_name FROM document_versions WHERE document_id = ? ORDER BY version_number').all(docs[0].id);
    expect(versions.map((v) => v.version_number)).toEqual([1, 2]);
    expect(versions[0].file_path).toMatch(/MMC_Report_2025-11\.v1-[0-9a-f]{8}\.xlsx$/);
    expect(fs.existsSync(versions[0].file_path)).toBe(true);
    expect(versions[1].file_path).toMatch(/MMC_Report_2025-11\.xlsx$/);

    // A third upload: every older version still opens a file of its own, not
    // the .previous.xlsx copy the next upload overwrites.
    expect((await send({ ...MMR, month: 11 }, workbook())).status).toBe(201);
    const three = db.prepare('SELECT version_number, file_path FROM document_versions WHERE document_id = ? ORDER BY version_number').all(docs[0].id);
    expect(three.map((v) => v.version_number)).toEqual([1, 2, 3]);
    expect(new Set(three.map((v) => v.file_path)).size).toBe(3);
    expect(three[0].file_path).toBe(versions[0].file_path);
    expect(three[1].file_path).toMatch(/MMC_Report_2025-11\.v2-[0-9a-f]{8}\.xlsx$/);
    for (const v of three) expect(fs.existsSync(v.file_path)).toBe(true);
    expect(db.prepare("SELECT document_id FROM cerc_fetch_log WHERE report_period = '2025-11' AND status = 'PROCESSED' ORDER BY rowid DESC LIMIT 1").get().document_id).toBe(docs[0].id);
  });

  it('refuses a workbook with no market data and leaves the month as it was', async () => {
    const before = db.prepare("SELECT COUNT(*) AS n FROM cerc_market_data WHERE report_period = '2025-11'").get().n;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['nothing'], ['here']]), 'Sheet1');
    const res = await send({ ...MMR, month: 11 }, { name: 'other.xlsx', content: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) });
    expect(res.status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) AS n FROM cerc_market_data WHERE report_period = '2025-11'").get().n).toBe(before);
  });
});

describe('CEA Excel uploader', () => {
  const capacity = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Government of India'], ['Central Electricity Authority'], ['Installed Capacity Report'], [],
      ['Region/State', 'Sector', 'Capacity (MW)'],
      ['Northern Region', '', ''],
      ['Delhi', 'State', 2050.5],
      ['Haryana', 'State', 3800],
      // A region's or the country's total is not a state, whatever it carries.
      ['Northern Region', 'ALL', 0],
      ['Total (Northern Region)', 'ALL', 5850.5],
      ['All India', 'ALL', 5850.5],
    ]), 'Capacity');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  };
  const cea = (fields, content = capacity(), name = 'capacity.xlsx', headers = desk()) => request(app)
    .post('/api/iset-reports/upload-cea').set(headers)
    .field('month', String(fields.month)).field('year', String(fields.year)).field('category', fields.category ?? '')
    .attach('file', content, name);
  const held = () => db.prepare("SELECT state, capacity_mw FROM cea_installed_capacity WHERE month_year = '2025-06' ORDER BY state").all();

  it('asks which report it is', async () => {
    const res = await cea({ month: 6, year: 2025 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Installed Capacity or Power Supply Position/);
  });

  it("stores the states' figures, not the region headings, and a second upload replaces the month", async () => {
    const res = await cea({ month: 6, year: 2025, category: 'INSTALLED_CAPACITY' });
    expect(res.status).toBe(200);
    expect(res.body.rows).toBe(2);
    expect((await cea({ month: 6, year: 2025, category: 'INSTALLED_CAPACITY' })).status).toBe(200);
    expect(held()).toEqual([{ state: 'Delhi', capacity_mw: 2050.5 }, { state: 'Haryana', capacity_mw: 3800 }]);
  });

  it('names its own 15 MB limit when a file is over it, not the 10 MB of other routes', async () => {
    const res = await cea({ month: 6, year: 2025, category: 'INSTALLED_CAPACITY' }, Buffer.alloc(15 * 1024 * 1024 + 1, 1), 'big.xlsx');
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('The file is too large: this upload takes files up to 15 MB.');
  });

  it('refuses month 13, a file with no figures, and the wrong role', async () => {
    expect((await cea({ month: 13, year: 2025, category: 'INSTALLED_CAPACITY' })).status).toBe(400);
    const junk = await cea({ month: 6, year: 2025, category: 'INSTALLED_CAPACITY' }, Buffer.from('not,a,workbook\n1,2,3'), 'junk.xlsx');
    expect(junk.status).toBe(400);
    expect(held()).toHaveLength(2);
    expect((await cea({ month: 6, year: 2025, category: 'INSTALLED_CAPACITY' }, capacity(), 'capacity.xlsx', auth(tokenFor('MANAGEMENT')))).status).toBe(403);
  });
});

describe('Import Ledger', () => {
  it('refuses a workbook that is not the ledger, rather than importing nothing as a success', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a']]), 'Capacity');
    const res = await request(app).post('/api/import/trading-ledger').set(desk())
      .attach('file', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'ledger.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not the Power Trading Ledger workbook/);

    const text = await request(app).post('/api/import/trading-ledger').set(desk()).attach('file', Buffer.from('garbage'), 'ledger.xlsx');
    expect(text.status).toBe(400);
  });
});
