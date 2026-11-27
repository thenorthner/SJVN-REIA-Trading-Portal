/**
 * CSV File Uploader → the tables the desk's reports read.
 *
 * These uploaders used to keep a file's name and the row count the browser
 * claimed, and drop the file: "Processed charges.csv with 2 rows" was shown for
 * a file nothing had read. Each kind now names the columns its file must carry,
 * every row is checked before any is written, and the rows land where the desk
 * reads them:
 *
 *   CHARGES        → exchange_charge_lines
 *   RLDC_SCHEDULE  → implemented_schedule_blocks (Implemented Schedule reports)
 *   REFUND         → nrldc_refunds, is_latest 0 (NRLDC Refund Report)
 *   REFUND_LATEST  → nrldc_refunds, is_latest 1 (NRLDC Latest Refund Report)
 *
 * A file is loaded whole or not at all. One that is refused lists every bad row
 * by its line in the file, so the desk can fix the file rather than guess.
 * A row for a key already loaded (the same day, portfolio and head; the same
 * application and period; the same approval and day) replaces the earlier one,
 * so uploading a corrected file is how a mistake is put right.
 *
 * Columns are found by name, not position, and a few spellings are accepted for
 * each — the template's own, the report's column heading, and the plain word —
 * so a file exported from the report can be uploaded back.
 */
import XLSX from 'xlsx';
import db from '../db/index.js';
import { newId, isCalendarDate } from '../util.js';
import { isSpreadsheet, parseAmount, parseSheetDate } from './recObligationImport.js';

export class CsvUploadError extends Error {
  constructor(message, problems = []) {
    super(message);
    this.problems = problems;
  }
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Field specs. `type`: text | date | amount (any sign) | qty (not negative) | block.
const REFUND_COMMON = [
  { key: 'application_id', label: 'Application ID', type: 'text', required: true, also: ['application no', 'application number', 'app id'] },
  { key: 'approval_no', label: 'Approval No.', type: 'text', also: ['approval number'] },
  { key: 'from_date', label: 'Application From Date', type: 'date', required: true, also: ['from date', 'from'] },
  { key: 'to_date', label: 'Application To Date', type: 'date', required: true, also: ['to date', 'to'] },
  { key: 'applicant', label: 'Applicant', type: 'text', also: ['applicant name'] },
];
const REFUND_MONEY = [
  { key: 'refund_amt_waiver', label: 'Refund Amount Due To Waiver (Rs.)', type: 'qty', also: ['refund amount waiver', 'waiver amount', 'waiver'] },
  { key: 'refund_reason', label: 'Refund Reason', type: 'text', also: ['reason', 'remarks'] },
  { key: 'net_payable', label: 'Net Payable (Rs.)', type: 'amount', also: ['net payable'] },
  { key: 'received', label: 'Received (Rs.)', type: 'qty', also: ['received amount', 'amount received'] },
  { key: 'refund_from_rldc', label: 'Refund From RLDC (Rs.)', type: 'qty', required: true, also: ['refund from rldc', 'refund amount', 'amount inr', 'amount'] },
];

export const SPECS = {
  CHARGES: {
    target: 'Exchange charges register',
    fields: [
      { key: 'charge_date', label: 'Date', type: 'date', required: true, also: ['charge date', 'trade date', 'delivery date'] },
      { key: 'portfolio_id', label: 'Portfolio ID', type: 'text', required: true, also: ['portfolio', 'portfolio code', 'member code', 'client code'] },
      { key: 'charge_head', label: 'Charge Head', type: 'text', also: ['charges type', 'charge type', 'head'] },
      { key: 'amount_inr', label: 'Amount (Rs.)', type: 'amount', required: true, also: ['amount inr', 'amount', 'charge amount', 'charges'] },
    ],
  },
  RLDC_SCHEDULE: {
    target: 'Implemented Schedule reports',
    fields: [
      { key: 'approval_no', label: 'Approval No.', type: 'text', required: true, also: ['approval number', 'noar approval no', 'approval'] },
      { key: 'time_block', label: 'Time Block', type: 'block', required: true, also: ['block', 'block no', 'time slot', 'slot', 'from time'] },
      { key: 'seller_name', label: 'Seller Name', type: 'text', also: ['seller'] },
      { key: 'seller_state', label: 'Seller State', type: 'text' },
      { key: 'buyer_name', label: 'Buyer Name', type: 'text', also: ['buyer'] },
      { key: 'buyer_state', label: 'Buyer State', type: 'text' },
      { key: 'trader_name', label: 'Trader Name', type: 'text', also: ['trader'] },
      { key: 'seller_schedule_mw', label: 'Seller Schedule (at Regional Periphery (MW))', type: 'qty', also: ['seller schedule mw', 'seller schedule', 'seller mw', 'injection mw'] },
      { key: 'buyer_schedule_mw', label: 'Buyer Schedule (at Regional Periphery (MW))', type: 'qty', also: ['buyer schedule mw', 'buyer schedule', 'buyer mw', 'drawal mw', 'schedule mw', 'mw'] },
    ],
  },
  REFUND: {
    target: 'NRLDC Refund Report',
    fields: [
      ...REFUND_COMMON,
      { key: 'refund_mwh_curtailment', label: 'Refund Mwh Due To Curtailment', type: 'qty', also: ['curtailment mwh', 'refund mwh'] },
      { key: 'refund_amt_curtailment', label: 'Refund Amount Due To Curtailment (Rs.)', type: 'qty', also: ['curtailment amount', 'refund amount curtailment'] },
      ...REFUND_MONEY,
    ],
  },
  REFUND_LATEST: {
    target: 'NRLDC Latest Refund Report',
    fields: [...REFUND_COMMON, ...REFUND_MONEY],
  },
};

/** The column headings a template for this kind carries, in order. */
export const templateColumns = (kind) => SPECS[kind].fields.map((f) => f.key);

/** A one-line example row for each kind's template. Illustrative values only. */
const EXAMPLE = {
  CHARGES: [['2026-04-01', 'PORTFOLIO01', '', '1250.50'], ['2026-04-02', 'PORTFOLIO01', '', '1180.00']],
  RLDC_SCHEDULE: [
    ['NR/2026/00001/C', '1', 'SELLER A', 'HIMACHAL', 'BUYER B', 'HARYANA', 'SJVN', '25', '24.2'],
    ['NR/2026/00001/C', '2', 'SELLER A', 'HIMACHAL', 'BUYER B', 'HARYANA', 'SJVN', '25', '24.2'],
  ],
  REFUND: [['APP000000001', 'NR/2026/00001/C', '2026-10-01', '2026-10-01', 'SJVN Limited', '0', '0', '15000', 'RE Waiver', '-1200', '13800', '15000']],
  REFUND_LATEST: [['APP000000001', 'NR/2026/00001/C', '2026-10-01', '2026-10-01', 'SJVN Limited', '15000', 'RE Waiver', '-1200', '13800', '15000']],
};

export function templateCsv(kind) {
  const quote = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [templateColumns(kind), ...EXAMPLE[kind]].map((r) => r.map(quote).join(',')).join('\n') + '\n';
}

/** 1–96, "B7", or the block's "HH:MM" / "HH:MM-HH:MM" start. Null when it is none of these. */
export function parseBlock(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const t = s.match(/^(\d{1,2}):(\d{2})/);
  if (t) {
    const mins = Number(t[1]) * 60 + Number(t[2]);
    return mins >= 0 && mins < 1440 && mins % 15 === 0 ? mins / 15 + 1 : null;
  }
  const n = Number(s.replace(/^B/i, ''));
  return Number.isInteger(n) && n >= 1 && n <= 96 ? n : null;
}

/** A date the way a CSV writes it — ISO, DD/MM/YYYY, DD-Mon-YYYY — and a real one. */
function toDate(v) {
  const d = parseSheetDate(v);
  return d && isCalendarDate(d) ? d : null;
}

function readGrid(buffer) {
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, ...(isSpreadsheet(buffer) ? {} : { raw: true }) });
  } catch (err) {
    throw new CsvUploadError(`That file could not be read as a CSV (${err.message}).`);
  }
  const sheet = workbook.Sheets[workbook.SheetNames?.[0]];
  if (!sheet) throw new CsvUploadError('The file is empty.');
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, blankrows: false })
    .filter((r) => r.some((c) => c != null && String(c).trim() !== ''));
}

function mapHeader(row, fields) {
  const byKey = {};
  const unknown = [];
  (row || []).forEach((cell, idx) => {
    const n = norm(cell);
    if (!n) return;
    const f = fields.find((x) => byKey[x.key] == null
      && [x.key, x.label, ...(x.also || [])].some((sp) => norm(sp) === n));
    if (f) byKey[f.key] = idx;
    else unknown.push(String(cell).trim());
  });
  return { byKey, unknown };
}

/**
 * Read and check a file. Returns the clean rows, or throws a CsvUploadError
 * listing every problem. `form` is the upload's own fields (period, type, RLDC).
 */
export function parseUpload(kind, buffer, form = {}) {
  const spec = SPECS[kind];
  if (!spec) throw new CsvUploadError(`There is no CSV template for ${kind}.`);
  if (!buffer?.length) throw new CsvUploadError('The file is empty.');
  const grid = readGrid(buffer);
  if (grid.length < 2) throw new CsvUploadError('The file has a header row but no data rows under it.');

  const { byKey, unknown } = mapHeader(grid[0], spec.fields);
  const missing = spec.fields.filter((f) => f.required && byKey[f.key] == null);
  if (kind === 'RLDC_SCHEDULE' && byKey.seller_schedule_mw == null && byKey.buyer_schedule_mw == null) {
    missing.push({ key: 'buyer_schedule_mw' });
  }
  if (missing.length) {
    throw new CsvUploadError(
      `The header row does not have the column${missing.length > 1 ? 's' : ''} ${missing.map((f) => f.key).join(', ')}. `
      + `The template's columns are: ${templateColumns(kind).join(', ')}.`,
      unknown.length ? [`Columns not recognised: ${unknown.join(', ')}`] : [],
    );
  }

  const problems = [];
  const rows = [];
  const seen = new Map();
  const findPortfolio = kind === 'CHARGES' ? db.prepare(`
    SELECT portfolio_id, client_id FROM client_exchange_portfolios
    WHERE exchange = ? AND portfolio_id = ? COLLATE NOCASE
  `) : null;
  grid.slice(1).forEach((cells, i) => {
    const line = i + 2; // the header is line 1
    const out = {};
    const bad = [];
    for (const f of spec.fields) {
      const raw = byKey[f.key] == null ? null : cells[byKey[f.key]];
      const blank = raw == null || String(raw).trim() === '';
      if (blank) {
        if (f.required) bad.push(`${f.key} is blank`);
        out[f.key] = null;
        continue;
      }
      if (f.type === 'text') out[f.key] = String(raw).trim();
      else if (f.type === 'date') {
        out[f.key] = toDate(raw);
        if (!out[f.key]) bad.push(`${f.key} "${raw}" is not a date`);
      } else if (f.type === 'block') {
        out[f.key] = parseBlock(raw);
        if (out[f.key] == null) bad.push(`${f.key} "${raw}" is not a block from 1 to 96`);
      } else {
        out[f.key] = parseAmount(raw);
        if (out[f.key] == null) bad.push(`${f.key} "${raw}" is not a number`);
        else if (f.type === 'qty' && out[f.key] < 0) bad.push(`${f.key} cannot be negative`);
      }
    }

    // What a row must agree with: the period, type and RLDC chosen on the form.
    let key = null;
    if (kind === 'CHARGES') {
      if (out.charge_head && norm(out.charge_head) !== norm(form.charges_type)) {
        bad.push(`charge_head "${out.charge_head}" is not ${form.charges_type}, the type this upload is for`);
      }
      out.charge_head = form.charges_type;
      if (out.charge_date && (out.charge_date < form.start_date || out.charge_date > form.end_date)) {
        bad.push(`${out.charge_date} is outside ${form.start_date} to ${form.end_date}`);
      }
      // Every portfolio must be one the exchange gave a client of ours (the
      // Update Portfolio ID master). A charge on a portfolio nobody holds cannot
      // be billed to anyone, and one typed wrong would sit unbilled for ever.
      // The match ignores case, as the master does; the row takes the master's
      // spelling and its client.
      if (out.portfolio_id) {
        const hit = findPortfolio.get(form.exchange, out.portfolio_id);
        if (!hit) bad.push(`portfolio_id "${out.portfolio_id}" is not a ${form.exchange} portfolio of any client on Update Portfolio ID`);
        else { out.portfolio_id = hit.portfolio_id; out.client_id = hit.client_id; }
      }
      key = `${out.charge_date}|${norm(out.portfolio_id)}`;
    } else if (kind === 'RLDC_SCHEDULE') {
      if (out.seller_schedule_mw == null && out.buyer_schedule_mw == null) bad.push('no schedule MW is given');
      // A file with one MW column states the schedule at both ends.
      if (out.buyer_schedule_mw == null) out.buyer_schedule_mw = out.seller_schedule_mw;
      if (out.seller_schedule_mw == null) out.seller_schedule_mw = out.buyer_schedule_mw;
      key = `${norm(out.approval_no)}|${out.time_block}`;
    } else {
      if (out.from_date && out.to_date && out.to_date < out.from_date) bad.push('to_date is before from_date');
      if (out.from_date && out.to_date && (out.from_date > form.end_date || out.to_date < form.start_date)) {
        bad.push(`${out.from_date} to ${out.to_date} falls outside ${form.start_date} to ${form.end_date}`);
      }
      key = `${norm(out.application_id)}|${out.from_date}|${out.to_date}`;
    }
    if (key && !bad.length) {
      if (seen.has(key)) bad.push(`repeats line ${seen.get(key)}`);
      else seen.set(key, line);
    }
    if (bad.length) problems.push(`Line ${line}: ${bad.join('; ')}`);
    else rows.push(out);
  });

  if (problems.length) {
    throw new CsvUploadError(
      `${problems.length} of ${grid.length - 1} row${grid.length === 2 ? '' : 's'} cannot be loaded, so nothing was. Fix the file and upload it again.`,
      problems,
    );
  }
  return { rows, unknownColumns: unknown };
}

/**
 * Write checked rows for an upload already inserted as `uploadId`. Runs inside
 * the caller's transaction. Returns { loaded, replaced }.
 */
export function loadRows(kind, uploadId, rows, form) {
  if (kind === 'CHARGES') {
    // A line loaded before charges named their exchange has none; its portfolio
    // is the key it was loaded under, so a file for that portfolio replaces it.
    const del = db.prepare(`
      DELETE FROM exchange_charge_lines
      WHERE charge_date = ? AND portfolio_id = ? AND charge_head = ? AND (exchange = ? OR exchange IS NULL)
    `);
    const ins = db.prepare(`
      INSERT INTO exchange_charge_lines (id, upload_id, charge_date, portfolio_id, charge_head, amount_inr, exchange, client_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let replaced = 0;
    for (const r of rows) {
      replaced += del.run(r.charge_date, r.portfolio_id, r.charge_head, form.exchange).changes;
      ins.run(newId('XCL'), uploadId, r.charge_date, r.portfolio_id, r.charge_head, r.amount_inr, form.exchange, r.client_id || null);
    }
    return { loaded: rows.length, replaced };
  }

  if (kind === 'RLDC_SCHEDULE') {
    const revision = Number(form.revision_no);
    const approvals = [...new Set(rows.map((r) => r.approval_no))];
    // A schedule is revised forward: a file older than the one loaded for the day is refused.
    const newer = db.prepare(`
      SELECT approval_no, MAX(revision_no) AS rev FROM implemented_schedule_blocks
      WHERE reading_date = ? AND approval_no = ? AND upload_id IS NOT NULL GROUP BY approval_no
    `);
    const stale = approvals.map((a) => newer.get(form.reading_date, a)).filter((x) => x && x.rev > revision);
    if (stale.length) {
      throw new CsvUploadError(
        `Revision ${revision} is older than what is already loaded for ${form.reading_date}, so nothing was loaded.`,
        stale.map((s) => `${s.approval_no}: revision ${s.rev} is loaded`),
      );
    }
    const del = db.prepare('DELETE FROM implemented_schedule_blocks WHERE reading_date = ? AND approval_no = ? AND upload_id IS NOT NULL');
    let replaced = 0;
    for (const a of approvals) replaced += del.run(form.reading_date, a).changes;
    const ins = db.prepare(`
      INSERT INTO implemented_schedule_blocks (
        id, seller_name, seller_state, buyer_name, buyer_state, trader_name, reading_date, time_block,
        seller_schedule_mw, buyer_schedule_mw, schedule_type, approval_no, upload_id, revision_no
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of rows) {
      ins.run(
        newId('ISB'), r.seller_name || '', r.seller_state || '', r.buyer_name || '', r.buyer_state || '',
        r.trader_name || 'SJVN', form.reading_date, r.time_block, r.seller_schedule_mw, r.buyer_schedule_mw,
        form.upload_type, r.approval_no, uploadId, revision,
      );
    }
    return { loaded: rows.length, replaced };
  }

  // Refunds.
  const latest = kind === 'REFUND_LATEST' ? 1 : 0;
  const del = db.prepare(`
    DELETE FROM nrldc_refunds WHERE application_id = ? COLLATE NOCASE AND from_date = ? AND to_date = ? AND rldc = ? AND is_latest = ?
  `);
  const ins = db.prepare(`
    INSERT INTO nrldc_refunds (
      id, application_id, approval_no, from_date, to_date, applicant,
      refund_mwh_curtailment, refund_amt_curtailment, refund_amt_waiver,
      refund_reason, net_payable, received, refund_from_rldc, rldc, is_latest, upload_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let replaced = 0;
  for (const r of rows) {
    replaced += del.run(r.application_id, r.from_date, r.to_date, form.rldc, latest).changes;
    ins.run(
      newId('NRF'), r.application_id, r.approval_no || '', r.from_date, r.to_date, r.applicant || 'SJVN Limited',
      r.refund_mwh_curtailment || 0, r.refund_amt_curtailment || 0, r.refund_amt_waiver || 0,
      r.refund_reason || '', r.net_payable || 0, r.received || 0, r.refund_from_rldc || 0, form.rldc, latest, uploadId,
    );
  }
  return { loaded: rows.length, replaced };
}

/** Where each kind's rows live, by the upload that loaded them. */
const ROW_TABLE = {
  CHARGES: 'exchange_charge_lines',
  RLDC_SCHEDULE: 'implemented_schedule_blocks',
  REFUND: 'nrldc_refunds',
  REFUND_LATEST: 'nrldc_refunds',
};

/**
 * The bills in force that were priced off an upload's rows. A settlement that
 * read uploaded charges or an uploaded schedule lists the upload ids it read in
 * its breakup (settlement.uploaded_sources), so the bill can be traced back.
 */
export function billsUsingUpload(uploadId) {
  return db.prepare(`
    SELECT id, invoice_no, bill_type, client_name FROM view_bill_invoices
    WHERE status = 'ACTIVE' AND breakup_json LIKE ?
    ORDER BY invoice_date, invoice_no
  `).all(`%"${String(uploadId).replace(/[%_"]/g, '')}"%`);
}

/**
 * Take back a wrong upload: its rows go, its record stays as CANCELLED with who
 * withdrew it, when and why. Refused while any bill in force was priced off its
 * rows: that bill is cancelled (or credit-noted) first, as an issued bill is
 * never altered underneath. Rows an upload replaced are not brought back; the
 * earlier file is uploaded again if they are wanted.
 */
export function withdrawUpload(uploadId, { reason, actor = {} } = {}) {
  const up = db.prepare('SELECT * FROM csv_uploads WHERE id = ?').get(uploadId);
  if (!up) throw Object.assign(new CsvUploadError('No such upload.'), { status: 404 });
  const why = String(reason || '').trim();
  if (why.length < 10) throw new CsvUploadError('Say why the upload is being withdrawn (at least 10 characters).');
  if (up.status === 'CANCELLED') throw Object.assign(new CsvUploadError(`${up.id} was already withdrawn on ${up.withdrawn_at}.`), { status: 409 });
  if (up.upload_kind === 'MMR_EXCEL') {
    throw new CsvUploadError("An MMR upload replaces CERC's report for the month; it is put right by uploading the right workbook, not withdrawn.");
  }
  if (up.status !== 'PROCESSED') {
    throw new CsvUploadError(`${up.id} kept only the file's name and loaded no rows, so there is nothing to withdraw.`);
  }
  const bills = billsUsingUpload(up.id);
  if (bills.length) {
    throw Object.assign(new CsvUploadError(
      `${bills.length} bill${bills.length === 1 ? '' : 's'} in force ${bills.length === 1 ? 'was' : 'were'} priced off this upload, so it cannot be withdrawn. Cancel or credit-note ${bills.length === 1 ? 'that bill' : 'those bills'} first.`,
      bills.map((b) => `${b.invoice_no} (${b.bill_type}, ${b.client_name})`),
    ), { status: 409 });
  }
  let removed = 0;
  db.transaction(() => {
    removed = db.prepare(`DELETE FROM ${ROW_TABLE[up.upload_kind]} WHERE upload_id = ?`).run(up.id).changes;
    db.prepare(`
      UPDATE csv_uploads SET status = 'CANCELLED', withdrawn_at = datetime('now'), withdrawn_by = ?,
        withdrawn_by_name = ?, withdraw_reason = ?, rows_withdrawn = ?
      WHERE id = ?
    `).run(actor.id || null, actor.name || null, why, removed, up.id);
  })();
  return { upload: db.prepare('SELECT * FROM csv_uploads WHERE id = ?').get(up.id), rows_removed: removed };
}
