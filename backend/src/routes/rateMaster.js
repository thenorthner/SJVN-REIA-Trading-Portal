import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';
import {
  seedRateMaster, getEffectiveRate, reviseRate, seriesRegions, RATE_CATEGORIES, RATE_UNITS,
} from '../services/rateMaster.js';

const router = Router();
router.use(requireAuth);

const RATE_READ = [...ROLE_GROUPS.TRADING_ALL];
const RATE_WRITE = [...ROLE_GROUPS.TRADING_WRITE];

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
  const row = getEffectiveRate(charge, date, region || undefined);
  if (!row) return res.status(404).json({ error: `No rate for '${charge}'${region ? ` (${region})` : ''} is in force on ${date || 'today'}` });
  res.json(row);
});

// Create a brand-new charge (first row of a new series).
router.post('/', requireRole(...RATE_WRITE), (req, res) => {
  const b = req.body || {};
  const chargeName = text(b.charge_name, 80);
  const region = text(b.region, 40).toUpperCase() || null;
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

  // A charge (per region, where it has regions) is one series of windows. A
  // second series under the same name would put two rates in force at once; the
  // only new series a known charge takes is a region it does not have yet, such
  // as another ISTS corridor.
  const regions = db.prepare(`
    SELECT DISTINCT COALESCE(region, '') AS region FROM rate_master WHERE charge_name = ? COLLATE NOCASE AND is_active = 1
  `).all(chargeName).map((r) => r.region);
  if (regions.length && (!region || regions.includes(region))) {
    return res.status(409).json({ error: `${chargeName}${region ? ` (${region})` : ''} is already in the register. Use Revise a rate to change it from a date.` });
  }

  const id = newId('RATE');
  db.prepare(`
    INSERT INTO rate_master (id, rate_category, charge_name, region, rate_value, unit, effective_from, effective_to, note, is_active, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, b.rate_category, chargeName, region, Number(b.rate_value), b.unit, b.effective_from, b.effective_to || null, text(b.note, 300) || null, req.user?.name || null);
  logAudit({ req, user: req.user, action: 'CREATE_RATE', module: 'TRADING', entityType: 'rate_master', entityId: id, details: req.body });
  res.status(201).json(db.prepare('SELECT * FROM rate_master WHERE id = ?').get(id));
});

// Revise an existing charge: closes the current window and opens a new one.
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
  let region = text(b.region, 40).toUpperCase();
  if (regions.length > 1 && !regions.includes(region)) {
    return res.status(400).json({ error: `${chargeName} is held per region (${regions.map((r) => r || 'none').join(', ')}). Say which one is being revised.` });
  }
  if (regions.length === 1) region = regions[0];
  const id = reviseRate({ chargeName, region: region || null, newValue: Number(b.rate_value), effectiveFrom: b.effective_from, createdBy: req.user?.name, note });
  logAudit({ req, user: req.user, action: 'REVISE_RATE', module: 'TRADING', entityType: 'rate_master', entityId: id, details: { ...b, region } });
  res.status(201).json(db.prepare('SELECT * FROM rate_master WHERE id = ?').get(id));
});

export default router;
