import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS, counterpartySide } from '../middleware/auth.js';
import { newId, logAudit, pushNotification, buildBillingFamilyRef, directionForContract, billableCapacityMw, isUnreachable } from '../util.js';
import { getParamNumber, baselineCufFor } from '../mastersService.js';
import { runFinalDataRecon } from './reconciliation.js';
import {
  importEnergyAccount, accountTemplate, ACCOUNT_TYPES, UNITS, AccountImportError,
} from '../services/energyAccountImport.js';
import { announceValidated } from './energyRecords.js';
import { notifyCounterparty } from '../paymentSecurityEngine.js';
import { PRESENTED_STATUSES } from '../services/counterpartyScope.js';
import { energyRowProblems, maxEnergyMwh, hoursInMonth, duplicateOfPreviousMonth } from '../services/energyRules.js';
import multer from 'multer';
import { sizedUpload } from '../middleware/uploadLimit.js';
import { exec } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { hasGrant } from '../services/rolePowers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// The uploaded workbook is parsed into memory in one go, so an unbounded file
// is an out-of-memory kill of the whole server, not just a failed import.
const upload = sizedUpload({ dest: 'temp/', limits: { fileSize: 15 * 1024 * 1024 } });
// The account tables are a page of stations, and nothing needs the bytes once
// the rows are read, so they never touch the disk.
const accountUpload = sizedUpload({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const router = Router();
router.use(requireAuth);

function resolveEnergyBfr(contractId, periodMonth, dataType) {
  const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
  if (!contract) return null;
  const bfr = buildBillingFamilyRef(contract.contract_no, periodMonth, directionForContract(contract));
  let supersedes = null;
  if (dataType === 'FINAL') {
    const prov = db.prepare(`
      SELECT id FROM energy_data
      WHERE contract_id = ? AND period_month = ? AND data_type = 'PROVISIONAL'
      ORDER BY created_at ASC LIMIT 1
    `).get(contractId, periodMonth);
    if (prov) supersedes = prov.id;
  }
  return { bfr, supersedes, contract };
}

router.get('/', (req, res) => {
  const { contract_id, period_month, status, source, data_type } = req.query;
  let verticalFilter;
  try { verticalFilter = parseVertical(req.query.vertical); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (!verticalFilter && req.query.vertical === undefined && !counterpartySide(req.user)) {
    verticalFilter = 'REIA';
  }
  // The bill a period went onto, once it has been presented — the one a dispute would be raised against.
  const billed = PRESENTED_STATUSES.filter((s) => s !== 'CANCELLED').map((s) => `'${s}'`).join(',');
  const invoice = (col) => `(SELECT i.${col} FROM invoices i WHERE i.contract_id = ed.contract_id AND i.billing_period = ed.period_month AND i.status IN (${billed}) ORDER BY i.created_at DESC LIMIT 1)`;
  let sql = `
    SELECT ed.*, c.contract_no, c.min_cuf_percent, c.contract_type, c.capacity_mw, c.commissioned_capacity_mw,
           -- A PSA whose energy is its share of a PPA's; totals count the PPA, not both.
           EXISTS (SELECT 1 FROM contract_allocations a WHERE a.psa_id = ed.contract_id
                   AND a.effective_from <= ed.period_month || '-31' AND COALESCE(a.effective_to, '9999-12-31') >= ed.period_month || '-01') AS fed_by_ppa,
           ${invoice('id')} AS invoice_id, ${invoice('invoice_no')} AS invoice_no,
           EXISTS (SELECT 1 FROM energy_blocks b WHERE b.contract_id = ed.contract_id AND b.period_month = ed.period_month) AS has_blocks,
           -- A provisional figure that a final one has since replaced.
           (ed.data_type = 'PROVISIONAL' AND EXISTS (SELECT 1 FROM energy_data f WHERE f.contract_id = ed.contract_id AND f.period_month = ed.period_month AND f.data_type = 'FINAL')) AS is_superseded
    FROM energy_data ed JOIN contracts c ON c.id = ed.contract_id WHERE 1=1`;
  const params = [];
  
  const side = counterpartySide(req.user);
  // A counterparty sees a figure once SJVN has finished preparing it; a draft
  // is the desk's working copy and was shown to them as if it were the record.
  if (side === 'SELLER') {
    sql += " AND c.seller_id = ? AND ed.status != 'DRAFT' AND c.status NOT IN ('DRAFT','UNDER_NEGOTIATION')";
    params.push(req.user.linked_entity_id);
  } else if (side === 'BUYER') {
    sql += " AND c.buyer_id = ? AND ed.status != 'DRAFT' AND c.status NOT IN ('DRAFT','UNDER_NEGOTIATION')";
    params.push(req.user.linked_entity_id);
  } else if (![...ROLE_GROUPS.REIA_ALL, 'COMPLIANCE_AUDITOR'].includes(req.user.role) && !hasGrant(req.user.role, 'reia.view')) {
    // Neither SJVN nor a party to any contract: this used to fall through and return every record.
    return res.status(403).json({ error: 'Not authorized' });
  }
  
  if (verticalFilter) sql += ` AND ${contractVerticalSql(verticalFilter, 'c')}`;
  if (contract_id) { sql += ' AND ed.contract_id = ?'; params.push(contract_id); }
  if (period_month) { sql += ' AND ed.period_month = ?'; params.push(period_month); }
  if (status) { sql += ' AND ed.status = ?'; params.push(status); }
  if (source) { sql += ' AND ed.source = ?'; params.push(source); }
  if (data_type) { sql += ' AND ed.data_type = ?'; params.push(data_type); }
  sql += ' ORDER BY ed.period_month DESC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/parse-rea', requireRole(...ROLE_GROUPS.REIA_MAKE), upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No PDF file uploaded' });
  }

  const pdfPath = req.file.path;
  const scriptPath = path.join(__dirname, '../scripts/parse_rea.py');

  exec(`python3 "${scriptPath}" "${pdfPath}"`, (error, stdout, stderr) => {
    // cleanup temp file
    fs.unlink(pdfPath, () => {});

    if (error) {
      console.error('REA parsing error:', stderr || error);
      return res.status(500).json({ error: 'Failed to parse REA PDF' });
    }

    try {
      const result = JSON.parse(stdout);
      if (!result.success) {
        return res.status(400).json({ error: result.error || 'Failed to parse REA PDF' });
      }
      // The script's state-energy-account mode takes the first line naming a
      // station, which in Delhi SLDC's account is Annexure-2's entitlement
      // share, and reports those percentages as energy: Nathpa Jhakri's 5.85%
      // share to BRPL came back as 585 MWh against the 42,786 MWh Annexure-3
      // schedules. Its output is not energy, so it is refused here and the
      // account's own table is taken through /upload-account instead.
      if (result.mode === 'sldc') {
        return res.status(422).json({
          error: 'This looks like a state energy account, not a regional one. Its figures cannot be read reliably from '
            + 'the PDF — upload the account\'s energy table (station, period, energy and its unit) as a State Energy '
            + 'Account instead.',
          use: '/api/energy-data/upload-account',
        });
      }
      // The account names its own month; the desk used to type one in, and could
      // file June's REA under any month it liked. One whose titles disagree with
      // its page headers is another month's account relabelled (see
      // services/reaMonthChecks.js).
      if (Array.isArray(result.period_conflict) && result.period_conflict.length) {
        return res.status(422).json({
          error: `This REA's page headers say ${result.period} but its own titles say ${result.period_conflict.join(', ')} — it looks like another month's account relabelled.`,
        });
      }
      res.json({ period: result.period || null, stations: result.data });
    } catch (parseErr) {
      console.error('Invalid JSON from script:', stdout);
      res.status(500).json({ error: 'Invalid output from parser script' });
    }
  });
});

/**
 * Energy for a month from the account that states it — the joint meter reading,
 * the SLDC's state energy account, an RLDC statement — read from the document's
 * own table. See services/energyAccountImport.js for why the unit is never
 * guessed.
 */
router.get('/account-types', requireRole(...ROLE_GROUPS.REIA_ALL), (_req, res) => {
  res.json({
    account_types: Object.entries(ACCOUNT_TYPES).map(([key, label]) => ({ key, label })),
    units: Object.entries(UNITS).map(([key, u]) => ({ key, label: u.label, mwh_per_unit: u.factor })),
  });
});

router.get('/account-template', requireRole(...ROLE_GROUPS.REIA_WRITE), (req, res) => {
  const type = String(req.query.account_type || 'JMR').toUpperCase();
  try {
    const csv = accountTemplate(type);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${type.toLowerCase()}_energy_template.csv"`);
    res.send(csv);
  } catch (err) {
    if (err instanceof AccountImportError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

router.post(
  '/upload-account',
  requireRole(...ROLE_GROUPS.REIA_MAKE),
  (req, res, next) => accountUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than 10 MB.' : err.message });
  }),
  (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Attach the energy account file.' });
    const dryRun = req.body?.dry_run === 'true' || req.body?.dry_run === true;
    try {
      const result = importEnergyAccount(req.file.buffer, {
        accountType: String(req.body?.account_type || 'JMR').toUpperCase(),
        unit: req.body?.unit || null,
        periodMonth: req.body?.period_month || null,
        dataType: String(req.body?.data_type || 'PROVISIONAL').toUpperCase(),
        fileName: req.file.originalname,
        actor: req.user?.name || req.user?.id || null,
        dryRun,
      });
      if (!result.ok) return res.status(400).json(result);
      if (!dryRun) {
        logAudit({
          req, user: req.user, action: 'IMPORT_ENERGY_ACCOUNT', module: 'REIA',
          entityType: 'energy_data', entityId: result.rows.find((r) => r.energy_data_id)?.energy_data_id || null,
          details: {
            file: req.file.originalname, account_type: result.account_type, unit: result.unit_used,
            created: result.created, replaced: result.replaced, skipped: result.skipped,
          },
        });
      }
      res.status(dryRun ? 200 : 201).json(result);
    } catch (err) {
      if (err instanceof AccountImportError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  },
);

router.post('/', requireRole(...ROLE_GROUPS.REIA_MAKE), (req, res) => {
  const b = req.body;
  const dataType = b.data_type || 'PROVISIONAL';
  if (!['PROVISIONAL', 'FINAL'].includes(dataType)) return res.status(400).json({ error: 'Data type is Provisional or Final' });
  const resolved = resolveEnergyBfr(b.contract_id, b.period_month, dataType);
  if (!resolved) return res.status(400).json({ error: 'Contract not found' });
  const { errors, cuf } = energyRowProblems(resolved.contract, b);
  if (errors.length) return res.status(400).json({ error: errors.length === 1 ? errors[0] : `${errors.length} problems: ${errors.join(' ')}`, errors });
  const energy = Number(b.energy_mwh);
  const storedCuf = b.cuf_percent == null || b.cuf_percent === '' ? cuf : Number(b.cuf_percent);
  const source = b.source || 'MANUAL';
  // The same account entered twice was two rows, each of which could be validated and locked.
  const twin = db.prepare(`SELECT * FROM energy_data WHERE contract_id = ? AND period_month = ? AND data_type = ? AND COALESCE(source, 'MANUAL') = ?`)
    .get(b.contract_id, b.period_month, dataType, source);
  // A figure the counterparty showed to be wrong, and SJVN agreed, has to be
  // correctable — otherwise "record the corrected figure" led nowhere.
  const correctable = twin && (['DRAFT', 'DISPUTED'].includes(twin.status)
    || (twin.status === 'VALIDATED' && twin.response_status === 'OBJECTED' && twin.objection_outcome === 'UPHELD'));
  if (twin && !correctable) {
    return res.status(409).json({ error: `${resolved.contract.contract_no} already has a ${dataType.toLowerCase()} ${source} figure for ${b.period_month} (${twin.status.toLowerCase()}). Record a different source, or the final figure, rather than the same one again.` });
  }
  if (twin) {
    // A changed figure is a new figure for the counterparty to answer; the old
    // answer stayed attached and blocked the corrected figure's lock.
    const changed = Number(twin.energy_mwh) !== energy;
    db.prepare(`UPDATE energy_data SET energy_mwh = ?, deemed_generation_mwh = ?, cuf_percent = ?, availability_percent = ?, peak_availability_percent = ?,
      status = 'DRAFT', deviation_notes = NULL, updated_at = datetime('now') WHERE id = ?`)
      .run(energy, Number(b.deemed_generation_mwh) || 0, storedCuf, b.availability_percent ?? null, b.peak_availability_percent ?? null, twin.id);
    if (changed && twin.response_status) {
      db.prepare(`UPDATE energy_data SET response_status = NULL, response_note = NULL, claimed_mwh = NULL, response_version_id = NULL, response_by = NULL, response_at = NULL,
        objection_outcome = NULL, objection_resolution = NULL, objection_resolved_by = NULL, objection_resolved_at = NULL WHERE id = ?`).run(twin.id);
    }
    logAudit({ req, user: req.user, action: 'UPDATE', module: 'REIA', entityType: 'energy_data', entityId: twin.id, details: { ...b, replaced_status: twin.status, was_energy_mwh: twin.energy_mwh, prior_response: twin.response_status, prior_objection_outcome: twin.objection_outcome } });
    return res.status(200).json({ ...db.prepare('SELECT * FROM energy_data WHERE id = ?').get(twin.id), replaced: true, changed });
  }

  const id = newId('ENG');
  db.prepare(`
    INSERT INTO energy_data (id, contract_id, period_month, data_type, source, energy_mwh, deemed_generation_mwh, cuf_percent, availability_percent, peak_availability_percent, status, billing_family_ref, supersedes_energy_id)
    VALUES (@id, @contract_id, @period_month, @data_type, @source, @energy_mwh, @deemed_generation_mwh, @cuf_percent, @availability_percent, @peak_availability_percent, 'DRAFT', @billing_family_ref, @supersedes_energy_id)
  `).run({
    id,
    contract_id: b.contract_id,
    period_month: b.period_month,
    data_type: dataType,
    source,
    energy_mwh: energy,

    deemed_generation_mwh: Number(b.deemed_generation_mwh) || 0,
    cuf_percent: storedCuf,
    availability_percent: b.availability_percent ?? null,
    // What the peak window did, for a contract that has a peak obligation.
    peak_availability_percent: b.peak_availability_percent ?? null,
    billing_family_ref: resolved.bfr,
    supersedes_energy_id: resolved.supersedes,
  });
  logAudit({ req: typeof req !== "undefined" ? req : null, user: req.user, action: 'CREATE', module: 'REIA', entityType: 'energy_data', entityId: id, details: b });
  res.status(201).json(db.prepare('SELECT * FROM energy_data WHERE id = ?').get(id));
});

// Validate against contract parameters (simple deviation check demo)
router.post('/:id/validate', requireRole(...ROLE_GROUPS.REIA_CHECK), (req, res) => {
  const row = db.prepare('SELECT * FROM energy_data WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Energy data not found' });
  // A locked period is what the bill was raised on. Validating it again used to
  // take it back out of LOCKED.
  if (row.status === 'LOCKED') return res.status(400).json({ error: 'This period is locked for billing and cannot be validated again' });
  const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(row.contract_id);
  
  // Shared with the security engine, which sizes a letter of credit off the same
  // assumption. The matching here was case-sensitive, so a contract recorded as
  // "WIND" rather than "Wind" was judged against the solar figure.
  const baseCuf = baselineCufFor(contract.project_type);
  
  // Benchmarked against what is actually commissioned, not what is contracted.
  // A plant part-way through phased commissioning cannot generate from MW that
  // are not built yet, and measuring it against the full contracted capacity let
  // a 10 MW plant file a month's output for 25 MW and be called clean.
  const ratedMw = billableCapacityMw(contract);
  // The month's own hours: every month was taken as 30 days, so February was
  // held to the same output as March.
  const [py, pm] = String(row.period_month).split('-').map(Number);
  const daysInMonth = py && pm ? new Date(Date.UTC(py, pm, 0)).getUTCDate() : 30;
  const expected = ratedMw * 24 * daysInMonth * baseCuf;
  if (!(expected > 0)) {
    return res.status(400).json({ error: `${contract.contract_no} has no commissioned capacity on record, so there is nothing to validate the energy against. Enter the capacity on the contract first.` });
  }
  const deviationPct = Math.abs(row.energy_mwh - expected) / expected * 100;
  // A figure above what the plant can physically make is not a deviation to weigh
  // against a tolerance — hydro's 80% band let 107% CUF through as VALIDATED.
  const physicalMax = maxEnergyMwh(contract, row.period_month);
  
  // Case-insensitive for the same reason as the CUF above: "HYDRO" and "Hydro"
  // are the same plant, and only one of them was getting hydro's wider tolerance.
  const isHydro = ['HYDRO', 'PSP'].includes(String(contract.project_type || '').trim().toUpperCase());
  const tolerance = isHydro
    ? getParamNumber('hydro_validate_tolerance_pct', 80)
    : getParamNumber('energy_validate_tolerance_pct', 30);
  let flagged = deviationPct > tolerance;
  const overMax = physicalMax != null && row.energy_mwh > physicalMax;
  if (overMax) flagged = true;
  const capNote = ratedMw !== Number(contract.capacity_mw)
    ? ` on ${ratedMw} MW commissioned of ${contract.capacity_mw} MW contracted`
    : '';
  // Two decimals: at one, 29.997% (passed) and 30.01% (failed) both read "30.0%".
  let note = `Deviation ${deviationPct.toFixed(2)}% vs expected ${expected.toFixed(0)} MWh (${(baseCuf * 100).toFixed(0)}% CUF over ${daysInMonth} days${capNote}) - Tolerance: ${tolerance}%`;

  if (overMax) {
    note += ` | ${row.energy_mwh} MWh is above the most the plant can make: ${physicalMax} MWh (${billableCapacityMw(contract)} MW × ${hoursInMonth(row.period_month)} h${['HYDRO', 'PSP'].includes(String(contract.project_type || '').toUpperCase()) ? ' × 110%' : ''})`;
  }

  // Cross-source check. A plausible total can still be wrong: if the seller's
  // own figure and the SEA/meter figure for the same period disagree, one of
  // them is, and billing either without saying so hides it. Only figures of the
  // same kind are compared — a final account is expected to differ from the
  // provisional one, and that difference is the true-up, not a mismatch.
  const others = db.prepare(`
    SELECT id, source, energy_mwh, status FROM energy_data
    WHERE contract_id = ? AND period_month = ? AND data_type = ? AND id != ? AND source IS NOT NULL AND source != ?
    ORDER BY created_at DESC
  `).all(row.contract_id, row.period_month, row.data_type, row.id, row.source || '');

  const crossTolerance = getParamNumber('energy_cross_source_tolerance_pct', 2);
  const disagreeing = [];
  let compared = 0;
  for (const other of others) {
    if (!(other.energy_mwh > 0)) continue;
    compared += 1;
    // Measured against the larger figure, so the pair reads the same from either row.
    const gapPct = Math.abs(row.energy_mwh - other.energy_mwh) / Math.max(row.energy_mwh, other.energy_mwh) * 100;
    if (gapPct > crossTolerance) {
      disagreeing.push({ ...other, gapPct });
    }
  }
  if (disagreeing.length) {
    flagged = true;
    note += ` | Source mismatch: this ${row.source} figure of ${row.energy_mwh} MWh disagrees with ${disagreeing.map((o) => `${o.source} ${o.energy_mwh} MWh (${o.gapPct.toFixed(1)}% apart)`).join('; ')} — tolerance ${crossTolerance}%`;
    // The disagreement is about both figures. The one validated first stayed
    // VALIDATED and lockable while the later one was flagged.
    for (const o of disagreeing.filter((x) => x.status === 'VALIDATED')) {
      db.prepare(`UPDATE energy_data SET status = 'DISPUTED', deviation_notes = COALESCE(deviation_notes, '') || ?, updated_at = datetime('now') WHERE id = ?`)
        .run(` | Source mismatch: ${row.source} ${row.energy_mwh} MWh for the same month is ${o.gapPct.toFixed(1)}% away — tolerance ${crossTolerance}%`, o.id);
    }
  } else if (compared) {
    note += ` | Cross-checked against ${compared} other source(s), all within ${crossTolerance}%`;
  }

  // G4: the same reading as last month, to the decimal.
  const dup = duplicateOfPreviousMonth(row);
  if (dup) {
    flagged = true;
    note += ` | Same as ${dup.period_month} to the decimal (${dup.energy_mwh} MWh, ${dup.source}) — likely a copied reading; check the meter / REA before it is locked`;
  }

  db.prepare(`UPDATE energy_data SET status = ?, deviation_notes = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(flagged ? 'DISPUTED' : 'VALIDATED', note, row.id);
  // A clean period goes to the counterparty to confirm before it is locked for billing.
  if (!flagged && row.status !== 'VALIDATED') announceValidated(row);
  logAudit({ req: typeof req !== "undefined" ? req : null, user: req.user, action: 'VALIDATE', module: 'REIA', entityType: 'energy_data', entityId: row.id, details: { deviationPct } });
  res.json(db.prepare('SELECT * FROM energy_data WHERE id = ?').get(row.id));
});

// Freeze / lock — keeps data_type intact (provisional history must survive for BFR trail)
// G2: certified curtailment / backing-down hours for a month, with the SLDC
// instruction they rest on. They lower the possible energy CUF is judged
// against; they do not change the billed figure.
router.post('/:id/curtailment', requireRole(...ROLE_GROUPS.REIA_MAKE), (req, res) => {
  const row = db.prepare('SELECT * FROM energy_data WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Energy data not found' });
  const hours = Number(req.body?.hours);
  const max = hoursInMonth(row.period_month);
  if (!Number.isFinite(hours) || hours < 0 || hours > max) return res.status(400).json({ error: `Curtailed hours must be between 0 and ${max} for ${row.period_month}.` });
  const ref = String(req.body?.reference || '').trim();
  if (hours > 0 && ref.length < 5) return res.status(400).json({ error: 'Give the SLDC / RLDC instruction the hours are certified by.' });
  db.prepare(`UPDATE energy_data SET curtailment_hours = ?, curtailment_ref = ?, updated_at = datetime('now') WHERE id = ?`).run(hours, ref || null, row.id);
  logAudit({ req, user: req.user, action: 'CURTAILMENT_RECORDED', module: 'REIA', entityType: 'energy_data', entityId: row.id, beforeValue: { curtailment_hours: row.curtailment_hours ?? 0 }, afterValue: { curtailment_hours: hours, reference: ref || null } });
  res.json(db.prepare('SELECT * FROM energy_data WHERE id = ?').get(row.id));
});

router.post('/:id/lock', requireRole(...ROLE_GROUPS.REIA_CHECK), (req, res) => {
  const row = db.prepare('SELECT * FROM energy_data WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Energy data not found' });
  if (row.status === 'LOCKED') return res.status(400).json({ error: 'This period is already locked' });

  // Locking is what makes a period billable, so it is the last point at which a
  // validation result can still mean anything. Until now it meant nothing: a
  // period could be locked and billed whether it had been validated or not, and
  // a period validation had actively flagged locked as readily as a clean one.
  const override = (req.body?.override_reason || '').trim();
  if (override && override.length < 15) {
    return res.status(400).json({ error: 'Give the reason in a sentence (at least 15 characters) — it is what an auditor will read.' });
  }

  // One figure per contract, month and kind goes to billing. Several sources
  // were each lockable, and two different figures sat LOCKED for one month.
  const lockedTwin = db.prepare(`
    SELECT source, energy_mwh FROM energy_data
    WHERE contract_id = ? AND period_month = ? AND data_type = ? AND status = 'LOCKED' AND id != ?
  `).get(row.contract_id, row.period_month, row.data_type, row.id);
  if (lockedTwin) {
    return res.status(409).json({
      error: `${row.period_month} is already locked for billing on this contract at ${lockedTwin.energy_mwh} MWh (${lockedTwin.source}). Only one ${String(row.data_type).toLowerCase()} figure can be locked — record the final figure to correct it.`,
    });
  }

  if (row.status === 'DRAFT') {
    return res.status(400).json({
      error: 'Validate this period before locking it — locking is what makes it billable.',
      energy_status: row.status,
    });
  }

  // The counterparty has said the figure is wrong and has not been answered.
  // Billing it anyway is SJVN's call to make, but not one to make by accident.
  if (row.response_status === 'OBJECTED' && !row.objection_outcome && !override) {
    return res.status(400).json({
      error: 'The counterparty has objected to this figure and the objection has not been answered.',
      energy_status: row.status,
      objection: row.response_note,
      hint: 'Answer the objection first, or pass override_reason to lock the period as it stands.',
    });
  }

  // SJVN has agreed the figure is wrong. Locking it unchanged bills the figure
  // both sides say is not right — allowed, but not without saying why.
  // Corrected to the very figure the counterparty claimed, the objection is met.
  const meetsClaim = row.claimed_mwh != null && Number(row.claimed_mwh) === Number(row.energy_mwh);
  if (row.response_status === 'OBJECTED' && row.objection_outcome === 'UPHELD' && !meetsClaim && !override) {
    return res.status(400).json({
      error: 'SJVN upheld the counterparty\'s objection to this figure, and the figure has not changed since.',
      energy_status: row.status,
      objection: row.response_note,
      hint: 'Record the corrected figure and lock that, or pass override_reason to lock this one as it stands.',
    });
  }

  // G4: a copied reading is caught here too, for a figure validated before the rule.
  const dupOf = duplicateOfPreviousMonth(row);
  if (dupOf && !override) {
    return res.status(400).json({
      error: `${row.energy_mwh} MWh is exactly ${dupOf.period_month}'s figure — likely a copied reading.`,
      energy_status: row.status,
      duplicate_of: dupOf,
      hint: 'Check the meter / REA and record the right figure, or pass override_reason to lock it as it stands.',
    });
  }

  if (row.status === 'DISPUTED' && !override) {
    return res.status(400).json({
      error: 'This period failed validation and cannot be locked without a recorded reason.',
      energy_status: row.status,
      validation_note: row.deviation_notes,
      hint: 'Correct the figure and re-validate, or pass override_reason to lock it as it stands.',
    });
  }

  // Ensure BFR / supersedes links exist
  if (!row.billing_family_ref || (row.data_type === 'FINAL' && !row.supersedes_energy_id)) {
    const resolved = resolveEnergyBfr(row.contract_id, row.period_month, row.data_type);
    if (resolved) {
      db.prepare(`
        UPDATE energy_data
        SET billing_family_ref = COALESCE(NULLIF(billing_family_ref, ''), ?),
            supersedes_energy_id = COALESCE(supersedes_energy_id, ?),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(resolved.bfr, resolved.supersedes, row.id);
    }
  }

  const overrodeFlag = (row.status === 'DISPUTED' || !!dupOf || (row.response_status === 'OBJECTED' && row.objection_outcome !== 'REJECTED')) && !!override;
  db.prepare(`
    UPDATE energy_data
    SET status = 'LOCKED', locked_at = datetime('now'),
        lock_override_reason = ?, lock_override_by = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(overrodeFlag ? override : null, overrodeFlag ? (req.user?.name || req.user?.id || null) : null, row.id);

  logAudit({
    req: typeof req !== "undefined" ? req : null, user: req.user,
    action: overrodeFlag ? 'LOCK_OVERRIDE' : 'LOCK',
    module: 'REIA', entityType: 'energy_data', entityId: row.id,
    reason: overrodeFlag ? override : undefined,
    details: { data_type: row.data_type, prior_status: row.status, validation_note: row.deviation_notes },
  });

  // A period billed over its own validation flag is worth someone else seeing.
  if (overrodeFlag) {
    const cno = db.prepare('SELECT contract_no FROM contracts WHERE id = ?').get(row.contract_id)?.contract_no || row.contract_id;
    for (const role of ROLE_GROUPS.REIA_WRITE) {
      pushNotification({
        role,
        type: 'ENERGY_LOCK_OVERRIDE',
        message: `${cno}: energy for ${row.period_month} was locked by ${req.user?.name || 'the desk'} over ${row.status === 'DISPUTED' ? 'a failed validation' : row.objection_outcome === 'UPHELD' ? 'an objection SJVN upheld' : 'an unanswered objection'} — ${override}`,
      });
    }
  }

  // Locked before the counterparty answered: it was left holding "ready for your
  // confirmation" for a figure it could no longer confirm.
  if (row.response_status !== 'ACCEPTED') {
    const contract = db.prepare('SELECT contract_no, contract_type FROM contracts WHERE id = ?').get(row.contract_id);
    notifyCounterparty(row.contract_id, contract?.contract_type === 'PSA' ? 'BUYER' : 'SELLER', 'ENERGY_LOCKED',
      `${contract?.contract_no || row.contract_id}: SJVN has locked ${row.energy_mwh} MWh (${String(row.data_type).toLowerCase()}, ${row.source || 'manual'}) for ${row.period_month} for billing${row.response_status ? '' : ' without waiting for your confirmation'}. If the figure is wrong, raise a dispute on the bill.`);
  }

  // FINAL lock → re-run reconciliation from provisional basis if one exists
  if (row.data_type === 'FINAL') {
    try {
      const hadProv = db.prepare(`
        SELECT id FROM reconciliations
        WHERE contract_id = ? AND period = ? AND data_basis = 'PROVISIONAL'
        LIMIT 1
      `).get(row.contract_id, row.period_month);
      if (hadProv) {
        runFinalDataRecon(row.contract_id, row.period_month, req.user);
        pushNotification({
          role: 'REIA_MAKER',
          type: 'RECONCILIATION',
          message: `Final-data reconciliation triggered for ${row.period_month} after energy lock`,
        });
      }
    } catch (err) {
      console.error('Final recon trigger failed', err.message);
    }
  }

  res.json(db.prepare('SELECT * FROM energy_data WHERE id = ?').get(row.id));
});

// ──────────────────────────────────────────────
// REA Automation Endpoints
// ──────────────────────────────────────────────
import { reaScraper } from '../services/reaScraper.js';
import { RPC_SOURCES } from '../config/rpcSources.js';
import { contractVerticalSql, parseVertical } from '../services/verticals.js';

// GET /rea-status — Dashboard status per RPC
router.get('/rea-status', requireRole(...ROLE_GROUPS.REIA_WRITE), (req, res) => {
  try {
    const status = reaScraper.getStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /rea-log — Full fetch audit log
router.get('/rea-log', requireRole(...ROLE_GROUPS.REIA_WRITE), (req, res) => {
  try {
    const log = reaScraper.getFetchLog({
      rpc_source: req.query.rpc_source,
      status: req.query.status,
    });
    res.json(log);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /rea-download/:logId — Download certified REA PDF from fetch log
router.get('/rea-download/:logId', requireRole(...ROLE_GROUPS.REIA_ALL), (req, res) => {
  const log = db.prepare('SELECT * FROM rea_fetch_log WHERE id = ?').get(req.params.logId);
  if (!log || !log.local_file_path || !fs.existsSync(log.local_file_path)) {
    return res.status(404).json({ error: 'Certified REA PDF not found on disk' });
  }
  const fileName = path.basename(log.local_file_path);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  fs.createReadStream(log.local_file_path).pipe(res);
});

// POST /rea-trigger — Manually trigger scrape
router.post('/rea-trigger', requireRole(...ROLE_GROUPS.REIA_MAKE), async (req, res) => {
  const { rpc, period_month, data_type } = req.body;
  
  if (!rpc || !period_month) {
    return res.status(400).json({ error: 'rpc and period_month are required' });
  }
  
  if (!RPC_SOURCES[rpc]) {
    return res.status(400).json({ error: `Unknown RPC source: ${rpc}. Valid: ${Object.keys(RPC_SOURCES).join(', ')}` });
  }

  try {
    const result = await reaScraper.triggerManual(rpc, period_month, data_type || 'PROVISIONAL');
    logAudit({ req, user: req.user, action: 'REA_TRIGGER', module: 'REIA', entityType: 'rea_fetch_log', entityId: result.logId, details: { rpc, period_month } });
    res.json({ success: true, ...result });
  } catch (err) {
    if (isUnreachable(err)) {
      return res.status(502).json({
        error: `Could not reach the ${rpc} website for ${period_month} (${err.cause?.message || err.message}). Check the server's internet connection and try again.`,
      });
    }
    res.status(400).json({ error: err.message });
  }
});

// POST /rea-scan — Trigger full scan for all RPCs (or one specific RPC)
router.post('/rea-scan', requireRole(...ROLE_GROUPS.REIA_MAKE), async (req, res) => {
  const { rpc } = req.body;
  
  try {
    let results;
    if (rpc) {
      results = [await reaScraper.runFullCycle(rpc)];
    } else {
      results = await reaScraper.runAllSources();
    }
    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
