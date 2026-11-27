import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';
import {
  seedRateMaster, getEffectiveRate, reviseRate, seriesRegions, RATE_CATEGORIES, RATE_UNITS,
} from '../services/rateMaster.js';
import { normaliseRegion } from '../services/gridRegions.js';

const router = Router();
router.use(requireAuth);

const RATE_READ = [...ROLE_GROUPS.TRADING_ALL];
// Maker and checker are both desk users (decided 26-Nov-2026): the desk is
// small, so the control is that the same person never does both, not that one
// role may only propose. Finance and Management stay read-only here.
const RATE_WRITE = [...ROLE_GROUPS.TRADING_WRITE];
const RATE_CHECK = [...ROLE_GROUPS.TRADING_WRITE];

const SEGREGATION_REFUSAL = 'Maker-checker: you proposed this rate, so another desk user has to approve or reject it. You may withdraw it.';

seedRateMaster();

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** A rate is money per unit: a number, not below zero, to the paisa. */
function rateProblem(v) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n)) return 'Rate must be a number';
  if (n < 0) return 'Rate cannot be negative';
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return 'Rate cannot have more than two decimal places';
  return null;
}

/** The fixed lists the forms offer. */
router.get('/meta', requireRole(...RATE_READ), (_req, res) => {
  res.json({ categories: RATE_CATEGORIES, units: RATE_UNITS });
});

// Full rate register, newest-effective first. Optional ?category= filter.
router.get('/', requireRole(...RATE_READ), (req, res) => {
  const { category, active } = req.query;
  if (category && !RATE_CATEGORIES.includes(category)) return res.status(400).json({ error: `category must be one of: ${RATE_CATEGORIES.join(', ')}` });
  let sql = 'SELECT * FROM rate_master WHERE 1=1';
  const params = [];
  if (category) { sql += ' AND rate_category = ?'; params.push(category); }
  if (active !== '0') sql += ' AND is_active = 1';
  sql += ' ORDER BY rate_category, charge_name, effective_from DESC';
  res.json(db.prepare(sql).all(...params));
});

// The rate in force for a charge on a date: /effective?charge=ISTS&date=2026-05-01
router.get('/effective', requireRole(...RATE_READ), (req, res) => {
  const { charge, date, region } = req.query;
  if (!charge) return res.status(400).json({ error: 'charge is required' });
  if (date && !isCalendarDate(date)) return res.status(400).json({ error: 'date must be a real date (YYYY-MM-DD)' });
  const row = getEffectiveRate(charge, date, region ? normaliseRegion(region) : undefined);
  if (!row) return res.status(404).json({ error: `No rate for '${charge}'${region ? ` (${region})` : ''} is in force on ${date || 'today'}` });
  res.json(row);
});

/**
 * A new series, refused if it would put two rates in force at once: a charge
 * (per region, where it has regions) is one series of windows, and the only new
 * series a known charge takes is a region it does not have yet, such as another
 * ISTS corridor. Checked when proposed and again when approved.
 */
function newSeriesConflict(chargeName, region) {
  const regions = db.prepare(`
    SELECT DISTINCT COALESCE(region, '') AS region FROM rate_master WHERE charge_name = ? COLLATE NOCASE AND is_active = 1
  `).all(chargeName).map((r) => r.region);
  if (regions.length && (!region || regions.includes(region))) {
    return `${chargeName}${region ? ` (${region})` : ''} is already in the register. Use Revise a rate to change it from a date.`;
  }
  return null;
}

/** A proposal already waiting on the same series: two would race each other at approval. */
function pendingOnSeries(chargeName, region) {
  return db.prepare(`
    SELECT * FROM rate_master_proposals
    WHERE status = 'PENDING' AND charge_name = ? COLLATE NOCASE AND COALESCE(region, '') = ?
    LIMIT 1
  `).get(chargeName, region || '') || null;
}

/**
 * Whether this user made the proposal. The id decides (two users may share a
 * name); a proposal with no id recorded falls back to the name, which errs on
 * the side of asking for a second person.
 */
function proposedBy(row, user) {
  if (!row || !user) return false;
  if (row.proposed_by_id) return row.proposed_by_id === user.id;
  return !!row.proposed_by && row.proposed_by === user.name;
}

const proposalRow = (id) => db.prepare('SELECT * FROM rate_master_proposals WHERE id = ?').get(id);

function propose(req, fields) {
  const id = newId('RATEP');
  db.prepare(`
    INSERT INTO rate_master_proposals
      (id, kind, rate_category, charge_name, region, rate_value, unit, effective_from, effective_to, note, status, proposed_by, proposed_by_id)
    VALUES (@id, @kind, @rate_category, @charge_name, @region, @rate_value, @unit, @effective_from, @effective_to, @note, 'PENDING', @proposed_by, @proposed_by_id)
  `).run({
    id, effective_to: null, unit: null, rate_category: null, note: null, ...fields,
    proposed_by: req.user?.name || null, proposed_by_id: req.user?.id || null,
  });
  return proposalRow(id);
}

// Propose a brand-new charge (first row of a new series). It prices nothing
// until a second desk user approves it.
router.post('/', requireRole(...RATE_WRITE), (req, res) => {
  const b = req.body || {};
  const chargeName = text(b.charge_name, 80);
  // EAST, Eastern and ER are one corridor; it is stored as ER.
  const region = normaliseRegion(text(b.region, 40)) || null;
  const problems = [];
  if (!RATE_CATEGORIES.includes(b.rate_category)) problems.push(`Category must be one of: ${RATE_CATEGORIES.join(', ')}`);
  if (!chargeName) problems.push('Charge name is required');
  const bad = rateProblem(b.rate_value);
  if (bad) problems.push(bad);
  if (!RATE_UNITS.includes(b.unit)) problems.push(`Basis must be one of: ${RATE_UNITS.join(', ')}`);
  if (!isCalendarDate(b.effective_from)) problems.push('Effective from must be a real date (YYYY-MM-DD)');
  if (b.effective_to && !isCalendarDate(b.effective_to)) problems.push('Effective to must be a real date (YYYY-MM-DD)');
  else if (b.effective_to && isCalendarDate(b.effective_from) && b.effective_to < b.effective_from) problems.push('Effective to is before effective from');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  const conflict = newSeriesConflict(chargeName, region);
  if (conflict) return res.status(409).json({ error: conflict });
  const waiting = pendingOnSeries(chargeName, region);
  if (waiting) return res.status(409).json({ error: `${chargeName}${region ? ` (${region})` : ''} already has a proposal waiting for approval, from ${waiting.proposed_by || 'another user'}. It has to be approved, rejected or withdrawn first.` });

  const row = propose(req, {
    kind: 'NEW', rate_category: b.rate_category, charge_name: chargeName, region, rate_value: Number(b.rate_value),
    unit: b.unit, effective_from: b.effective_from, effective_to: b.effective_to || null, note: text(b.note, 300) || null,
  });
  logAudit({ req, user: req.user, action: 'PROPOSE_RATE', module: 'TRADING', entityType: 'rate_master_proposal', entityId: row.id, details: req.body });
  res.status(201).json(row);
});

// Propose a revision of an existing charge. Approved, it closes the window in
// force on that date and opens a new one.
router.post('/revise', requireRole(...RATE_WRITE), (req, res) => {
  const b = req.body || {};
  const chargeName = text(b.charge_name, 80);
  const note = text(b.note, 300);
  const problems = [];
  if (!chargeName) problems.push('Choose the charge to revise');
  const bad = rateProblem(b.rate_value);
  if (bad) problems.push(bad);
  if (!isCalendarDate(b.effective_from)) problems.push('Effective from must be a real date (YYYY-MM-DD)');
  // A rate that prices bills changes on an order; the order is what an auditor asks for.
  if (note.length < 3) problems.push('Note the order or circular the new rate comes from');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  const regions = seriesRegions(chargeName);
  if (!regions.length) return res.status(404).json({ error: `${chargeName} is not in the register. Add it as a new charge.` });
  let region = normaliseRegion(text(b.region, 40));
  if (regions.length > 1 && !regions.includes(region)) {
    return res.status(400).json({ error: `${chargeName} is held per region (${regions.map((r) => r || 'none').join(', ')}). Say which one is being revised.` });
  }
  if (regions.length === 1) region = regions[0];
  const waiting = pendingOnSeries(chargeName, region);
  if (waiting) return res.status(409).json({ error: `${chargeName}${region ? ` (${region})` : ''} already has a proposal waiting for approval, from ${waiting.proposed_by || 'another user'}. It has to be approved, rejected or withdrawn first.` });

  const row = propose(req, {
    kind: 'REVISION', charge_name: chargeName, region: region || null, rate_value: Number(b.rate_value),
    effective_from: b.effective_from, note,
  });
  logAudit({ req, user: req.user, action: 'PROPOSE_RATE_REVISION', module: 'TRADING', entityType: 'rate_master_proposal', entityId: row.id, details: { ...b, region } });
  res.status(201).json(row);
});

// What is waiting on a checker, and what was decided. ?status=PENDING (default) | ALL
router.get('/proposals', requireRole(...RATE_READ), (req, res) => {
  const status = String(req.query.status || 'PENDING').toUpperCase();
  const all = status === 'ALL';
  if (!all && !['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'].includes(status)) {
    return res.status(400).json({ error: 'status must be PENDING, APPROVED, REJECTED, WITHDRAWN or ALL' });
  }
  const rows = db.prepare(`
    SELECT * FROM rate_master_proposals ${all ? '' : 'WHERE status = ?'}
    ORDER BY proposed_at DESC, id DESC LIMIT 500
  `).all(...(all ? [] : [status]));
  res.json(rows);
});

/** The proposal a decision is about, or the response that refuses it. */
function decidable(req, res) {
  const row = proposalRow(req.params.id);
  if (!row) { res.status(404).json({ error: 'Proposal not found' }); return null; }
  if (row.status !== 'PENDING') { res.status(409).json({ error: `This proposal is already ${row.status.toLowerCase()}` }); return null; }
  return row;
}

// The checker approves: the rate goes into the register, through the same
// window logic a revision always used.
router.post('/proposals/:id/approve', requireRole(...RATE_CHECK), (req, res) => {
  const row = decidable(req, res);
  if (!row) return;
  // No role is exempt, and the id is what is compared: two users may share a name.
  if (proposedBy(row, req.user)) return res.status(403).json({ error: SEGREGATION_REFUSAL });

  const apply = db.transaction(() => {
    let rateId;
    if (row.kind === 'NEW') {
      const conflict = newSeriesConflict(row.charge_name, row.region);
      if (conflict) return { status: 409, error: conflict };
      rateId = newId('RATE');
      db.prepare(`
        INSERT INTO rate_master (id, rate_category, charge_name, region, rate_value, unit, effective_from, effective_to, note, is_active, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(rateId, row.rate_category, row.charge_name, row.region, row.rate_value, row.unit, row.effective_from, row.effective_to, row.note, row.proposed_by);
    } else {
      if (!seriesRegions(row.charge_name).length) return { status: 409, error: `${row.charge_name} is no longer in the register.` };
      rateId = reviseRate({
        chargeName: row.charge_name, region: row.region, newValue: row.rate_value, effectiveFrom: row.effective_from,
        createdBy: row.proposed_by, note: row.note,
      });
      if (!rateId) return { status: 409, error: `${row.charge_name}${row.region ? ` (${row.region})` : ''} has no series to revise.` };
    }
    db.prepare(`
      UPDATE rate_master SET approved_by = ?, approved_by_id = ?, approved_at = datetime('now'), proposal_id = ? WHERE id = ?
    `).run(req.user?.name || null, req.user?.id || null, row.id, rateId);
    db.prepare(`
      UPDATE rate_master_proposals SET status = 'APPROVED', decided_by = ?, decided_by_id = ?, decided_at = datetime('now'),
        decision_note = ?, rate_id = ? WHERE id = ?
    `).run(req.user?.name || null, req.user?.id || null, text(req.body?.note, 300) || null, rateId, row.id);
    return { rateId };
  });
  const out = apply();
  if (out.error) return res.status(out.status).json({ error: out.error });
  logAudit({ req, user: req.user, action: 'APPROVE_RATE', module: 'TRADING', entityType: 'rate_master', entityId: out.rateId, details: { proposal_id: row.id } });
  res.json({ proposal: proposalRow(row.id), rate: db.prepare('SELECT * FROM rate_master WHERE id = ?').get(out.rateId) });
});

// The checker rejects, with the reason the maker will read.
router.post('/proposals/:id/reject', requireRole(...RATE_CHECK), (req, res) => {
  const row = decidable(req, res);
  if (!row) return;
  if (proposedBy(row, req.user)) return res.status(403).json({ error: SEGREGATION_REFUSAL });
  const reason = text(req.body?.reason, 300);
  if (reason.length < 3) return res.status(400).json({ error: 'Say why the rate is rejected' });
  db.prepare(`
    UPDATE rate_master_proposals SET status = 'REJECTED', decided_by = ?, decided_by_id = ?, decided_at = datetime('now'), decision_note = ? WHERE id = ?
  `).run(req.user?.name || null, req.user?.id || null, reason, row.id);
  logAudit({ req, user: req.user, action: 'REJECT_RATE', module: 'TRADING', entityType: 'rate_master_proposal', entityId: row.id, details: { reason } });
  res.json(proposalRow(row.id));
});

// The maker takes back their own proposal before anyone has decided it.
router.post('/proposals/:id/withdraw', requireRole(...RATE_WRITE), (req, res) => {
  const row = decidable(req, res);
  if (!row) return;
  if (!proposedBy(row, req.user)) return res.status(403).json({ error: 'Only the user who proposed a rate can withdraw it. A checker rejects it instead.' });
  db.prepare(`
    UPDATE rate_master_proposals SET status = 'WITHDRAWN', decided_by = ?, decided_by_id = ?, decided_at = datetime('now'), decision_note = ? WHERE id = ?
  `).run(req.user?.name || null, req.user?.id || null, text(req.body?.reason, 300) || null, row.id);
  logAudit({ req, user: req.user, action: 'WITHDRAW_RATE', module: 'TRADING', entityType: 'rate_master_proposal', entityId: row.id });
  res.json(proposalRow(row.id));
});

export default router;
