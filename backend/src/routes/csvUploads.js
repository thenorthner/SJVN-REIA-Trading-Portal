import { Router } from 'express';
import multer from 'multer';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, isCalendarDate } from '../util.js';
import { secureLogAudit } from '../auditEngine.js';
import {
  SPECS, templateColumns, templateCsv, parseUpload, loadRows, CsvUploadError, withdrawUpload, billsUsingUpload,
  matchScheduleUploads,
} from '../services/csvUploadImport.js';
import { sizedUpload, uploadTooBigMessage } from '../middleware/uploadLimit.js';
import { cercScraper } from '../services/cercScraper.js';

const router = Router();
router.use(requireAuth);

// A day's schedule for every approval is a few thousand rows; a month's MMC
// workbook a few megabytes. Anything far past that is the wrong file.
const upload = sizedUpload({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

const KINDS = ['CHARGES', 'RLDC_SCHEDULE', 'REFUND', 'REFUND_LATEST', 'MMR_EXCEL'];
const CSV_KINDS = ['CHARGES', 'RLDC_SCHEDULE', 'REFUND', 'REFUND_LATEST'];

const CHARGES_TYPES = [
  'Exchange Fee',
  'Clearing Charges',
  'Transmission Charges',
  'Wheeling Charges',
  'SLDC Charges',
  'Other Charges',
];

const UPLOAD_TYPES = [
  'Implemented Schedule',
  'Revised Schedule',
  'Provisional Schedule',
  'Final Schedule',
];

const RLDCS = ['NRLDC', 'WRLDC', 'ERLDC', 'SRLDC', 'NERLDC'];

// The exchanges a charges file can come from: the ones the portfolio master holds.
const EXCHANGES = ['IEX', 'PXIL', 'HPX'];

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

router.get('/meta', requireRole(...ROLE_GROUPS.TRADING_ALL), (_req, res) => {
  res.json({
    charges_types: CHARGES_TYPES,
    exchanges: EXCHANGES,
    upload_types: UPLOAD_TYPES,
    rldcs: RLDCS,
    // The columns each CSV must carry, and the report its rows show up in.
    templates: Object.fromEntries(CSV_KINDS.map((k) => [k, {
      columns: templateColumns(k),
      required: SPECS[k].fields.filter((f) => f.required).map((f) => f.key),
      target: SPECS[k].target,
    }])),
  });
});

// The template for a kind: its header row and an illustrative row or two. The
// MMR uploader takes CERC's own workbook, which has no template to give.
router.get('/sample/:kind', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  const kind = String(req.params.kind || '').toUpperCase();
  if (!CSV_KINDS.includes(kind)) {
    return res.status(400).json({ error: kind === 'MMR_EXCEL' ? "The MMR uploader takes CERC's MMC workbook as published; it has no template." : 'Invalid kind' });
  }
  const names = {
    CHARGES: 'charges-upload-template.csv',
    RLDC_SCHEDULE: 'rldc-schedule-template.csv',
    REFUND: 'refund-upload-template.csv',
    REFUND_LATEST: 'latest-refund-upload-template.csv',
  };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${names[kind]}"`);
  res.send(templateCsv(kind));
});

router.get('/', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  const kind = req.query.kind ? String(req.query.kind).toUpperCase() : null;
  let sql = 'SELECT * FROM csv_uploads WHERE 1=1';
  const params = [];
  if (kind) {
    if (!KINDS.includes(kind)) return res.status(400).json({ error: 'Invalid kind' });
    sql += ' AND upload_kind = ?';
    params.push(kind);
  }
  sql += ' ORDER BY created_at DESC LIMIT 100';
  let rows = db.prepare(sql).all(...params);
  // An RLDC file's rows are matched to SJVN's deals as the deals stand now, so
  // a deal entered (or its approval number corrected) after the upload shows.
  const sched = rows.filter((r) => r.upload_kind === 'RLDC_SCHEDULE' && r.status === 'PROCESSED').map((r) => r.id);
  if (sched.length) {
    matchScheduleUploads(sched);
    rows = db.prepare(sql).all(...params);
  }
  res.json(rows.map(withMatch));
});

/** The upload as the screen reads it: the unmatched approvals as a list. */
function withMatch(r) {
  if (!r || r.upload_kind !== 'RLDC_SCHEDULE') return r;
  let unmatched = [];
  try { unmatched = JSON.parse(r.unmatched_approvals || '[]'); } catch { unmatched = []; }
  return { ...r, unmatched_approvals: unmatched };
}

/** One line for the notes: how much of an RLDC file is SJVN's. */
function matchNote(loaded, matched, unmatched) {
  if (matched == null) return '';
  const names = unmatched.map((u) => `${u.approval_no}${u.reason === 'SEVERAL_DEALS' ? ' (on more than one SJVN deal)' : ''}`);
  return `; ${matched} of ${loaded} row${loaded === 1 ? '' : 's'} matched an SJVN bilateral approval and can be billed`
    + (names.length ? `; not matched, so not billed: ${names.join(', ')}` : '');
}

/** The upload's own fields, checked. Returns { form, errors }. */
function checkForm(kind, b) {
  const errors = [];
  const form = {};
  const date = (field, label) => {
    const v = String(b[field] || '').trim();
    if (!v) errors.push(`${label} is required`);
    else if (!isCalendarDate(v)) errors.push(`${label} "${v}" is not a date`);
    else form[field] = v;
  };
  if (kind === 'CHARGES' || kind === 'REFUND' || kind === 'REFUND_LATEST') {
    date('start_date', 'Start date');
    date('end_date', 'End date');
    if (form.start_date && form.end_date && form.end_date < form.start_date) errors.push('End date cannot be before the start date');
    if (form.start_date && form.start_date > istToday()) errors.push('Start date cannot be in the future');
    if (kind === 'CHARGES') {
      if (!EXCHANGES.includes(b.exchange)) errors.push(`Exchange must be one of: ${EXCHANGES.join(', ')}`);
      else form.exchange = b.exchange;
      if (!CHARGES_TYPES.includes(b.charges_type)) errors.push(`Charges type must be one of: ${CHARGES_TYPES.join(', ')}`);
      else form.charges_type = b.charges_type;
    } else if (!RLDCS.includes(b.rldc)) errors.push(`RLDC must be one of: ${RLDCS.join(', ')}`);
    else form.rldc = b.rldc;
  } else if (kind === 'RLDC_SCHEDULE') {
    date('reading_date', 'Reading date');
    const rev = String(b.revision_no ?? '').trim();
    if (!/^\d{1,4}$/.test(rev)) errors.push('Revision No. must be a whole number (0, 1, 2 …)');
    else form.revision_no = String(Number(rev));
    if (!UPLOAD_TYPES.includes(b.upload_type)) errors.push(`Upload type must be one of: ${UPLOAD_TYPES.join(', ')}`);
    else form.upload_type = b.upload_type;
  } else if (kind === 'MMR_EXCEL') {
    const month = Number(b.month);
    const year = Number(b.year);
    if (!Number.isInteger(month) || month < 1 || month > 12) errors.push('Month must be 1–12');
    if (!Number.isInteger(year) || year < 2000 || year > 2100) errors.push('Year is required');
    if (!errors.length) {
      form.period = `${year}-${String(month).padStart(2, '0')}`;
      // CERC reports a month after it ends.
      if (form.period >= istToday().slice(0, 7)) errors.push(`${form.period} is not over yet, so CERC has no report for it`);
    }
  }
  return { form, errors };
}

router.post('/', requireRole(...ROLE_GROUPS.TRADING_WRITE), upload.single('file'), (req, res) => {
  const b = req.body || {};
  const kind = String(b.upload_kind || '').toUpperCase();
  if (!KINDS.includes(kind)) return res.status(400).json({ error: `upload_kind must be one of: ${KINDS.join(', ')}` });

  const { form, errors } = checkForm(kind, b);
  const file = req.file;
  if (!file) errors.push('Attach the file to upload');
  else if (kind === 'MMR_EXCEL' ? !/\.(xlsx|xls|xlsm)$/i.test(file.originalname) : !/\.csv$/i.test(file.originalname)) {
    errors.push(kind === 'MMR_EXCEL' ? 'The MMR report must be an Excel workbook (.xlsx)' : 'The file must be a .csv');
  }
  if (errors.length) return res.status(400).json({ error: errors[0], errors });

  const filename = String(file.originalname).trim().slice(0, 200);
  const record = (id, rowCount, replaced, notes) => db.prepare(`
    INSERT INTO csv_uploads (
      id, upload_kind, start_date, end_date, reading_date, revision_no,
      charges_type, upload_type, rldc, filename, row_count, rows_replaced, status, notes, created_by, created_by_name, exchange
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSED', ?, ?, ?, ?)
  `).run(
    id, kind,
    form.start_date || (form.period ? `${form.period}-01` : null),
    form.end_date || (form.period ? `${form.period}-01` : null),
    form.reading_date || null,
    form.revision_no ?? form.period ?? null,
    form.charges_type || null, form.upload_type || null, form.rldc || null,
    filename, rowCount, replaced, notes, req.user?.id || null, req.user?.name || req.user?.email || null,
    form.exchange || null,
  );

  const id = newId('UPL');
  let loaded;
  let replaced = 0;
  let notes;
  let match = null;
  try {
    if (kind === 'MMR_EXCEL') {
      const out = cercScraper.storeUploadedReport(form.period, file.buffer, { userId: req.user?.id, fileName: filename });
      loaded = out.recordsCreated;
      notes = `CERC MMC report for ${form.period}: ${loaded} market figures read into the MMR dashboards; filed in the document manager as CERC MMC Report ${form.period}`;
      record(id, loaded, 0, notes);
    } else {
      const { rows, unknownColumns } = parseUpload(kind, file.buffer, form);
      db.transaction(() => {
        record(id, rows.length, 0, null);
        let out;
        ({ loaded, replaced, ...out } = loadRows(kind, id, rows, form));
        if (kind === 'RLDC_SCHEDULE') match = out;
        notes = `${loaded} row${loaded === 1 ? '' : 's'} loaded into the ${SPECS[kind].target}`
          + (replaced ? `; ${replaced} earlier row${replaced === 1 ? '' : 's'} for the same key replaced (kept, and put back if this upload is withdrawn)` : '')
          + (match ? matchNote(loaded, match.rows_matched, match.unmatched) : '')
          + (unknownColumns.length ? `; columns not read: ${unknownColumns.join(', ')}` : '');
        db.prepare('UPDATE csv_uploads SET row_count = ?, rows_replaced = ?, notes = ? WHERE id = ?').run(loaded, replaced, notes, id);
      })();
    }
  } catch (err) {
    const status = err instanceof CsvUploadError || kind === 'MMR_EXCEL' ? 400 : 500;
    if (status === 500) console.error('CSV upload failed:', err);
    return res.status(status).json({ error: err.message, errors: err.problems?.length ? err.problems : [err.message] });
  }

  secureLogAudit(req, {
    action: 'CSV_UPLOAD',
    module: 'TRADING',
    entityType: 'csv_upload',
    entityId: id,
    details: {
      upload_kind: kind, filename, rows_loaded: loaded, rows_replaced: replaced,
      ...(match ? { rows_matched: match.rows_matched, unmatched_approvals: match.unmatched.map((u) => u.approval_no) } : {}),
    },
  });

  res.status(201).json(withMatch(db.prepare('SELECT * FROM csv_uploads WHERE id = ?').get(id)));
});

/**
 * The exchange charges register: what the Charges uploads loaded, for a month
 * and (optionally) one exchange, with each portfolio's client and the bills in
 * force that were priced off each upload. Read-only; any trading role.
 */
router.get('/charges', requireRole(...ROLE_GROUPS.TRADING_ALL), (req, res) => {
  const month = String(req.query.month || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'month must be YYYY-MM' });
  const exchange = req.query.exchange ? String(req.query.exchange).toUpperCase() : null;
  if (exchange && !EXCHANGES.includes(exchange)) return res.status(400).json({ error: `exchange must be one of: ${EXCHANGES.join(', ')}` });
  const params = [`${month}-01`, `${month}-31`];
  let sql = `
    SELECT l.id, l.upload_id, l.charge_date, l.exchange, l.portfolio_id, l.client_id, c.name AS client_name,
           l.charge_head, l.amount_inr, u.filename, u.created_by_name, u.created_at AS uploaded_at
    FROM exchange_charge_lines l
    LEFT JOIN trading_clients c ON c.id = l.client_id
    LEFT JOIN csv_uploads u ON u.id = l.upload_id
    WHERE l.charge_date >= ? AND l.charge_date <= ?`;
  if (exchange) { sql += ' AND l.exchange = ?'; params.push(exchange); }
  sql += ' ORDER BY l.charge_date, l.exchange, l.portfolio_id, l.charge_head';
  const lines = db.prepare(sql).all(...params);

  const byKey = new Map();
  for (const l of lines) {
    const k = `${l.exchange || ''}|${l.portfolio_id}|${l.charge_head}`;
    if (!byKey.has(k)) byKey.set(k, { exchange: l.exchange, portfolio_id: l.portfolio_id, client_name: l.client_name, charge_head: l.charge_head, days: 0, amount_inr: 0 });
    const t = byKey.get(k);
    t.days += 1;
    t.amount_inr += Number(l.amount_inr) || 0;
  }
  const totals = [...byKey.values()].map((t) => ({ ...t, amount_inr: Math.round(t.amount_inr * 100) / 100 }));
  const uploads = [...new Set(lines.map((l) => l.upload_id))].map((id) => ({ upload_id: id, bills: billsUsingUpload(id) }));
  res.json({
    month,
    exchange,
    exchanges: EXCHANGES,
    lines,
    totals,
    total_inr: Math.round(lines.reduce((a, l) => a + (Number(l.amount_inr) || 0), 0) * 100) / 100,
    uploads,
  });
});

/**
 * Withdraw a wrong upload: its rows are removed, the rows it replaced put back,
 * its record kept as CANCELLED with the reason. Refused while a bill in force
 * was priced off its rows, or while a later upload has replaced some of them.
 */
router.post('/:id/withdraw', requireRole(...ROLE_GROUPS.TRADING_WRITE), (req, res) => {
  let out;
  try {
    out = withdrawUpload(req.params.id, {
      reason: req.body?.reason,
      actor: { id: req.user?.id, name: req.user?.name || req.user?.email },
    });
  } catch (err) {
    if (!(err instanceof CsvUploadError)) throw err;
    return res.status(err.status || 400).json({ error: err.message, errors: err.problems?.length ? err.problems : [err.message] });
  }
  secureLogAudit(req, {
    action: 'CSV_UPLOAD_WITHDRAWN',
    module: 'TRADING',
    entityType: 'csv_upload',
    entityId: out.upload.id,
    details: {
      upload_kind: out.upload.upload_kind,
      filename: out.upload.filename,
      rows_removed: out.rows_removed,
      rows_restored: out.rows_restored,
      reason: out.upload.withdraw_reason,
    },
  });
  res.json({ ...out, upload: withMatch(out.upload) });
});

// multer's own refusals (a file over the cap) as the screen can read them.
router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? `${uploadTooBigMessage(err)} Is it the right file?` : err.message;
    return res.status(400).json({ error: msg, errors: [msg] });
  }
  return next(err);
});

export default router;
