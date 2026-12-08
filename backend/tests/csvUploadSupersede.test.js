import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import request from 'supertest';
import { auth, tokenFor } from './helpers/reia.js';

// CSV File Uploader leftovers of 27-Nov (Power_Trading_Open_Items_2026-11-26.md,
// "Still open"):
// 1. An RLDC schedule file carries every trader's approvals. Its rows are
//    matched to SJVN's bilateral deals by approval number; the upload says how
//    many matched and which approvals did not, and billing reads matched rows only.
// 2. A row a later upload replaces is kept, and comes back when that later
//    upload is withdrawn. Uploads are withdrawn newest first.

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let app;
let db;
let newId;
let computeBilateralSettlement;
const desk = () => auth(tokenFor('TRADING_USER'));

function send(fields, csv, name = 'f.csv') {
  const r = request(app).post('/api/csv-uploads').set(desk());
  for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
  return r.attach('file', Buffer.from(csv), name);
}
const withdraw = (id, reason = 'Wrong file uploaded by mistake') => request(app).post(`/api/csv-uploads/${id}/withdraw`).set(desk()).send({ reason });

function deal(id, approval, { status = 'ACTIVE', start = '2026-08-01', end = '2026-08-31', loa = null } = {}) {
  db.prepare(`INSERT INTO bilateral_transactions (id, counterparty, quantum_mw, tariff_per_unit, purchase_rate_per_unit, sale_rate_per_unit,
      trading_margin_per_unit, loss_injection_state, loss_inter_state, loss_drawee_state, start_date, end_date, procurer_name, procurer_sldc, supplier_sldc,
      noar_contract_no, loa_no, status)
    VALUES (?, 'Match DISCOM', 50, 4.5, 4.47, 4.5, 0.03, 0, 0, 0, ?, ?, 'Match DISCOM', 'Delhi', 'West Bengal', ?, ?, ?)`)
    .run(id, start, end, approval, loa, status);
}
function blocks(txId, day) {
  for (const block of ['00:00-00:15', '00:15-00:30']) {
    db.prepare(`INSERT INTO bilateral_schedules (id, transaction_id, schedule_date, time_block, approved_mw, curtailed_mw, actual_mw, dsm_penalty_amount, status)
      VALUES (?, ?, ?, ?, 100, 0, NULL, 0, 'APPROVED')`).run(newId('SCH'), txId, day, block);
  }
}

beforeAll(async () => {
  ({ app } = await import('../src/server.js'));
  db = (await import('../src/db/index.js')).default;
  ({ newId } = await import('../src/util.js'));
  ({ computeBilateralSettlement } = await import('../src/services/bilateralSettlement.js'));
  db.prepare("INSERT INTO trading_clients (id, name, client_type) VALUES ('TCL-SUP', 'Supersede DISCOM', 'DISCOM')").run();
  db.prepare(`INSERT INTO client_exchange_portfolios (id, client_id, exchange, portfolio_id, portfolio_name)
    VALUES ('CEP-SUP', 'TCL-SUP', 'IEX', 'N1SUP0001', 'Supersede')`).run();
});

describe('RLDC schedule rows matched to SJVN bilateral approvals', () => {
  const RLDC = { upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-08-05', upload_type: 'Implemented Schedule' };
  const file = [
    'approval_no,time_block,buyer_schedule_mw',
    'NR/MATCH/2026/1,1,60', 'NR/MATCH/2026/1,2,60',
    // Another trader's approval in the same RLDC file.
    'NR/OTHER/2026/9,1,30', 'NR/OTHER/2026/9,2,30', 'NR/OTHER/2026/9,3,30',
    // Our own approval with a typo.
    'NR/MACTH/2026/2,1,70', 'NR/MACTH/2026/2,2,70',
  ].join('\n');
  let upload;

  beforeAll(() => {
    deal('BIL-MATCH-1', 'NR/MATCH/2026/1');
    blocks('BIL-MATCH-1', '2026-08-05');
    deal('BIL-MATCH-2', 'NR/MATCH/2026/2');
    blocks('BIL-MATCH-2', '2026-08-05');
    // A cancelled deal is not SJVN's to bill: its approval does not match.
    deal('BIL-MATCH-X', 'NR/OTHER/2026/9', { status: 'CANCELLED' });
  });

  it('loads the whole file, says how many rows matched, and lists the approvals that did not', async () => {
    const res = await send({ ...RLDC, revision_no: 0 }, file);
    expect(res.status).toBe(201);
    upload = res.body;
    expect(upload.row_count).toBe(7);
    expect(upload.rows_matched).toBe(2);
    expect(upload.unmatched_approvals).toEqual([
      { approval_no: 'NR/MACTH/2026/2', rows: 2, reason: 'NO_DEAL' },
      { approval_no: 'NR/OTHER/2026/9', rows: 3, reason: 'NO_DEAL' },
    ]);
    expect(upload.notes).toMatch(/2 of 7 rows matched an SJVN bilateral approval/);
    expect(upload.notes).toMatch(/not matched, so not billed: NR\/MACTH\/2026\/2, NR\/OTHER\/2026\/9/);

    // Each row carries the deal it matched, or none.
    const rows = db.prepare('SELECT approval_no, bilateral_transaction_id AS tx FROM implemented_schedule_blocks WHERE upload_id = ? ORDER BY approval_no, time_block').all(upload.id);
    expect(rows.filter((r) => r.tx === 'BIL-MATCH-1')).toHaveLength(2);
    expect(rows.filter((r) => r.tx == null).map((r) => r.approval_no)).toEqual(['NR/MACTH/2026/2', 'NR/MACTH/2026/2', 'NR/OTHER/2026/9', 'NR/OTHER/2026/9', 'NR/OTHER/2026/9']);

    // The register (any trading role) shows the same.
    const list = await request(app).get('/api/csv-uploads?kind=RLDC_SCHEDULE').set(auth(tokenFor('FINANCE_USER')));
    expect(list.body.find((u) => u.id === upload.id)).toMatchObject({ rows_matched: 2 });
    expect(list.body.find((u) => u.id === upload.id).unmatched_approvals.map((u) => u.approval_no)).toEqual(['NR/MACTH/2026/2', 'NR/OTHER/2026/9']);
  });

  it('bills the matched rows; the typo leaves its deal on the desk schedule until it is put right', () => {
    let s = computeBilateralSettlement({ transaction_id: 'BIL-MATCH-1' });
    expect(s.energy.rldc_schedule_blocks).toBe(2);
    expect(s.energy.delivered_mwh).toBe(30);
    s = computeBilateralSettlement({ transaction_id: 'BIL-MATCH-2' });
    expect(s.energy.rldc_schedule_blocks).toBe(0);
    expect(s.energy.delivered_mwh).toBe(50);
  });

  it('picks the rows up once the deal\'s approval number is put right', () => {
    db.prepare("UPDATE bilateral_transactions SET noar_contract_no = 'NR/MACTH/2026/2' WHERE id = 'BIL-MATCH-2'").run();
    // Re-matched on read: the corrected deal now picks up its rows.
    const s = computeBilateralSettlement({ transaction_id: 'BIL-MATCH-2' });
    expect(s.energy.rldc_schedule_blocks).toBe(2);
    expect(s.energy.delivered_mwh).toBe(35);
    expect(db.prepare('SELECT rows_matched FROM csv_uploads WHERE id = ?').get(upload.id).rows_matched).toBe(4);
  });

  it('matches no deal when two live SJVN deals for the day carry the same approval, rather than bill it twice', async () => {
    deal('BIL-DUP-1', 'NR/DUP/2026/1');
    deal('BIL-DUP-2', 'NR/DUP/2026/1');
    blocks('BIL-DUP-1', '2026-08-06');
    // A deal on another period with the same number does not make it ambiguous.
    deal('BIL-DUP-OLD', 'NR/DUP/2026/3', { start: '2025-08-01', end: '2025-08-31' });
    deal('BIL-DUP-NEW', 'NR/DUP/2026/3');
    const res = await send({ ...RLDC, reading_date: '2026-08-06', revision_no: 0 },
      'approval_no,time_block,buyer_schedule_mw\nNR/DUP/2026/1,1,10\nNR/DUP/2026/3,1,10\n');
    expect(res.status).toBe(201);
    expect(res.body.rows_matched).toBe(1);
    expect(res.body.unmatched_approvals).toEqual([{ approval_no: 'NR/DUP/2026/1', rows: 1, reason: 'SEVERAL_DEALS' }]);
    expect(res.body.notes).toMatch(/NR\/DUP\/2026\/1 \(on more than one SJVN deal\)/);
    expect(computeBilateralSettlement({ transaction_id: 'BIL-DUP-1' }).energy.rldc_schedule_blocks).toBe(0);
    expect(db.prepare("SELECT bilateral_transaction_id AS tx FROM implemented_schedule_blocks WHERE upload_id = ? AND approval_no = 'NR/DUP/2026/3'").get(res.body.id).tx).toBe('BIL-DUP-NEW');
  });
});

describe('Withdrawing an upload brings back the rows it replaced', () => {
  const CHARGES = { upload_kind: 'CHARGES', exchange: 'IEX', start_date: '2026-08-01', end_date: '2026-08-31', charges_type: 'Exchange Fee' };
  const charges = (amount) => `charge_date,portfolio_id,amount_inr\n2026-08-03,N1SUP0001,${amount}\n2026-08-04,N1SUP0001,${amount}\n`;
  const amounts = () => db.prepare("SELECT charge_date, amount_inr, upload_id FROM exchange_charge_lines WHERE portfolio_id = 'N1SUP0001' ORDER BY charge_date").all();

  it('keeps replaced charges aside, refuses the older upload first, and restores them when the newer goes', async () => {
    const a = (await send(CHARGES, charges(100))).body;
    const b = (await send(CHARGES, charges(200))).body;
    const c = (await send(CHARGES, charges(300))).body;
    expect(c.rows_replaced).toBe(2);
    expect(c.notes).toMatch(/kept, and put back if this upload is withdrawn/);
    expect(amounts().map((r) => r.amount_inr)).toEqual([300, 300]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM csv_upload_superseded_rows WHERE superseded_by_upload_id = ?').get(c.id).n).toBe(2);

    // Newest first: A and B were replaced, so they are refused, naming who replaced them.
    const early = await withdraw(a.id);
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/Withdraw that upload first \(newest first\)/);
    expect(early.body.errors).toEqual([`${b.id} (f.csv) replaced 2 of its rows`]);
    expect((await withdraw(b.id)).status).toBe(409);

    const wc = await withdraw(c.id);
    expect(wc.status).toBe(200);
    expect(wc.body).toMatchObject({ rows_removed: 2, rows_restored: 2, rows_not_restored: 0 });
    expect(wc.body.upload.rows_restored).toBe(2);
    expect(amounts().map((r) => [r.amount_inr, r.upload_id])).toEqual([[200, b.id], [200, b.id]]);
    const audit = db.prepare("SELECT details FROM audit_logs WHERE action = 'CSV_UPLOAD_WITHDRAWN' AND entity_id = ?").get(c.id);
    expect(JSON.parse(audit.details).rows_restored).toBe(2);

    expect((await withdraw(b.id)).status).toBe(200);
    expect(amounts().map((r) => [r.amount_inr, r.upload_id])).toEqual([[100, a.id], [100, a.id]]);
    expect((await withdraw(a.id)).status).toBe(200);
    expect(amounts()).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM csv_upload_superseded_rows WHERE superseded_by_upload_id IN (?, ?, ?)').get(a.id, b.id, c.id).n).toBe(0);
  });

  it('is still refused while a bill in force used the upload, and leaves the rows as they are', async () => {
    const a = (await send(CHARGES, charges(10))).body;
    const b = (await send(CHARGES, charges(20))).body;
    db.prepare(`INSERT INTO view_bill_invoices (id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, status, breakup_json)
      VALUES ('VBI-SUP-1', 'EXCHANGE_OA', 'Supersede DISCOM', 'TEST/SUP/1', 20, '2026-09-01', 'ACTIVE', ?)`)
      .run(JSON.stringify({ settlement: { uploaded_sources: { charges_upload_ids: [b.id] } } }));
    const res = await withdraw(b.id);
    expect(res.status).toBe(409);
    expect(res.body.errors).toEqual(['TEST/SUP/1 (EXCHANGE_OA, Supersede DISCOM)']);
    expect(amounts().map((r) => r.amount_inr)).toEqual([20, 20]);
    db.prepare("UPDATE view_bill_invoices SET status = 'CANCELLED' WHERE id = 'VBI-SUP-1'").run();
    expect((await withdraw(b.id)).status).toBe(200);
    expect((await withdraw(a.id)).status).toBe(200);
  });

  it('puts back a refund row the ISET import loaded, which no upload owns', async () => {
    db.prepare(`INSERT INTO nrldc_refunds (id, application_id, from_date, to_date, applicant, refund_from_rldc, rldc, is_latest)
      VALUES ('NRF-ISET-1', 'SUPAPP1', '2026-08-05', '2026-08-05', 'SJVN Limited', 500, 'NRLDC', 0)`).run();
    const up = await send({ upload_kind: 'REFUND', start_date: '2026-08-01', end_date: '2026-08-31', rldc: 'NRLDC' },
      'application_id,from_date,to_date,refund_from_rldc\nSUPAPP1,2026-08-05,2026-08-05,900\n');
    expect(up.body.rows_replaced).toBe(1);
    const res = await withdraw(up.body.id);
    expect(res.body).toMatchObject({ rows_removed: 1, rows_restored: 1 });
    expect(db.prepare("SELECT id, refund_from_rldc, upload_id FROM nrldc_refunds WHERE application_id = 'SUPAPP1'").all())
      .toEqual([{ id: 'NRF-ISET-1', refund_from_rldc: 500, upload_id: null }]);
  });

  it('brings back an RLDC revision and re-matches it to the deal', async () => {
    deal('BIL-REV', 'NR/REV/2026/1');
    blocks('BIL-REV', '2026-08-07');
    const RLDC = { upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-08-07' };
    const f = (mw) => `approval_no,time_block,buyer_schedule_mw\nNR/REV/2026/1,1,${mw}\nNR/REV/2026/1,2,${mw}\n`;
    const r1 = (await send({ ...RLDC, revision_no: 1, upload_type: 'Provisional Schedule' }, f(40))).body;
    const r2 = (await send({ ...RLDC, revision_no: 2, upload_type: 'Implemented Schedule' }, f(60))).body;
    expect(computeBilateralSettlement({ transaction_id: 'BIL-REV' }).energy.delivered_mwh).toBe(30);
    expect((await withdraw(r2.id)).body.rows_restored).toBe(2);
    const s = computeBilateralSettlement({ transaction_id: 'BIL-REV' });
    expect(s.energy.delivered_mwh).toBe(20);
    expect(s.uploaded_sources.rldc_schedule_upload_ids).toEqual([r1.id]);
    expect(db.prepare('SELECT rows_matched FROM csv_uploads WHERE id = ?').get(r1.id).rows_matched).toBe(2);
  });

  it('says how many replaced rows were lost before they were kept, for an upload from before 27-Nov', async () => {
    const id = newId('UPL');
    db.prepare(`INSERT INTO csv_uploads (id, upload_kind, filename, status, row_count, rows_replaced, exchange, charges_type)
      VALUES (?, 'CHARGES', 'old.csv', 'PROCESSED', 1, 3, 'IEX', 'Exchange Fee')`).run(id);
    db.prepare(`INSERT INTO exchange_charge_lines (id, upload_id, charge_date, portfolio_id, charge_head, amount_inr, exchange)
      VALUES (?, ?, '2026-08-20', 'N1SUP0001', 'Exchange Fee', 5, 'IEX')`).run(newId('XCL'), id);
    const res = await withdraw(id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ rows_removed: 1, rows_restored: 0, rows_not_restored: 3 });
  });

  it('is not refused by a row the upload replaced in itself (no later upload is involved)', async () => {
    const id = newId('UPL');
    db.prepare(`INSERT INTO csv_uploads (id, upload_kind, filename, status, row_count, rows_replaced, exchange, charges_type)
      VALUES (?, 'CHARGES', 'self.csv', 'PROCESSED', 1, 0, 'IEX', 'Exchange Fee')`).run(id);
    db.prepare(`INSERT INTO exchange_charge_lines (id, upload_id, charge_date, portfolio_id, charge_head, amount_inr, exchange)
      VALUES (?, ?, '2026-08-21', 'N1SUP0001', 'Exchange Fee', 7, 'IEX')`).run(newId('XCL'), id);
    db.prepare(`INSERT INTO csv_upload_superseded_rows (row_table, row_id, original_upload_id, superseded_by_upload_id, row_json)
      VALUES ('exchange_charge_lines', 'XCL-SELF', ?, ?, '{}')`).run(id, id);
    const res = await withdraw(id);
    expect(res.status).toBe(200);
    expect(db.prepare('SELECT COUNT(*) AS n FROM csv_upload_superseded_rows WHERE superseded_by_upload_id = ?').get(id).n).toBe(0);
  });
});

describe('A deal whose NOAR number is only spaces', () => {
  it('bills off its LoA number, the number its RLDC rows matched on', async () => {
    deal('BIL-SPACE', '   ', { loa: 'LOA/SPACE/2026/1' });
    blocks('BIL-SPACE', '2026-08-09');
    const res = await send({ upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-08-09', revision_no: 0, upload_type: 'Implemented Schedule' },
      'approval_no,time_block,buyer_schedule_mw\nLOA/SPACE/2026/1,1,80\nLOA/SPACE/2026/1,2,80\n');
    expect(res.status).toBe(201);
    expect(res.body.rows_matched).toBe(2);
    const s = computeBilateralSettlement({ transaction_id: 'BIL-SPACE' });
    expect(s.energy.rldc_schedule_blocks).toBe(2);
    expect(s.energy.delivered_mwh).toBe(40);
  });
});

describe('The migration', () => {
  it('runs on a fresh database and again on the same one without error', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sjvn-supersede-mig-'));
    try {
      const env = {
        ...process.env,
        SJVN_DB_PATH: path.join(dir, 'fresh.db'),
        SJVN_BACKUP_DIR: path.join(dir, 'backups'),
        VITEST: '',
      };
      const script = `const m = await import(${JSON.stringify(path.join(__dirname, '../src/db/index.js'))});
        const db = m.default;
        const cols = (t) => db.prepare('PRAGMA table_info(' + t + ')').all().map((c) => c.name);
        console.log(JSON.stringify({
          isb: cols('implemented_schedule_blocks').includes('bilateral_transaction_id'),
          up: ['rows_matched', 'unmatched_approvals', 'rows_restored'].every((c) => cols('csv_uploads').includes(c)),
          kept: cols('csv_upload_superseded_rows').length > 0,
        }));`;
      for (let run = 0; run < 2; run += 1) {
        const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' });
        expect(out.status).toBe(0);
        expect(out.stderr).not.toMatch(/migration failed/i);
        expect(JSON.parse(out.stdout.trim().split('\n').pop())).toEqual({ isb: true, up: true, kept: true });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});

describe('An approval number with a blank inside it', () => {
  it('matches the file\'s number and bills its rows, whichever side has the stray space', async () => {
    deal('BIL-GAP', 'NR/2026/ GAP/7');
    blocks('BIL-GAP', '2026-08-11');
    const res = await send({ upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-08-11', revision_no: 0, upload_type: 'Implemented Schedule' },
      'approval_no,time_block,buyer_schedule_mw\nnr/2026/gap/7,1,80\nNR/2026/GAP /7,2,80\n');
    expect(res.status).toBe(201);
    expect(res.body.rows_matched).toBe(2);
    const s = computeBilateralSettlement({ transaction_id: 'BIL-GAP' });
    expect(s.energy.rldc_schedule_blocks).toBe(2);
    expect(s.energy.delivered_mwh).toBe(40);
  });

  it('lets a revision spelled with a blank replace the one before it', async () => {
    const R = { upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-08-12', upload_type: 'Implemented Schedule' };
    deal('BIL-GAP2', 'NR/2026/GAP/8');
    expect((await send({ ...R, revision_no: 1 }, 'approval_no,time_block,buyer_schedule_mw\nNR/2026/GAP/8,1,50\n')).status).toBe(201);
    const r2 = await send({ ...R, revision_no: 2 }, 'approval_no,time_block,buyer_schedule_mw\nNR/2026/ GAP/8,1,60\n');
    expect(r2.status).toBe(201);
    expect(r2.body.rows_replaced).toBe(1);
    const back = await send({ ...R, revision_no: 1 }, 'approval_no,time_block,buyer_schedule_mw\nNR/2026/GAP/8,1,50\n');
    expect(back.status).toBe(400);
  });
});
