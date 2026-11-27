import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';
import { computeOaCharges } from '../services/oaCharges.js';
import { reconcileOaCharges, actualsByMonth } from '../services/oaReconciliation.js';
import { normaliseRegion } from '../services/gridRegions.js';

const router = Router();
router.use(requireAuth);

const OA_READ = [...ROLE_GROUPS.TRADING_ALL];
const OA_WRITE = [...ROLE_GROUPS.TRADING_WRITE];

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const blank = (v) => v === undefined || v === null || v === '';
const BEARERS = ['SELLER', 'BUYER'];

/** The states the master can price: each one has an STU rate. */
function pricedStates() {
  return db.prepare(`
    SELECT DISTINCT charge_name FROM rate_master WHERE rate_category = 'STU' AND is_active = 1
  `).all().map((r) => r.charge_name.replace(/ STU$/, ''));
}

/** The corridors ISTS is held for. */
function istsRegions() {
  return db.prepare(`
    SELECT DISTINCT region FROM rate_master WHERE charge_name = 'ISTS' AND is_active = 1 AND region IS NOT NULL
  `).all().map((r) => r.region);
}

/**
 * The inputs, checked. It used to price whatever arrived: -100 MWh came back
 * as a ₹-34,000 charge, "abc" MWh as ₹6,000 of fees on nothing, 1.5 days as a
 * day and a half of SLDC charge, and a state with no rate as a quiet warning.
 */
function paramsFromBody(b = {}) {
  const problems = [];
  const qty = Number(b.quantum_mwh);
  if (blank(b.quantum_mwh) || !Number.isFinite(qty) || qty <= 0) problems.push('Quantum must be more than 0 MWh');
  else if (Math.abs(Math.round(qty * 1000) - qty * 1000) > 1e-6) problems.push('Quantum cannot have more than three decimal places');
  const days = blank(b.days) ? 1 : Number(b.days);
  if (!Number.isInteger(days) || days < 1 || days > 366) problems.push('Days must be a whole number from 1 to 366');
  if (!blank(b.on_date) && !isCalendarDate(b.on_date)) problems.push('Priced on must be a real date (YYYY-MM-DD)');
  let istsRate = null;
  if (!blank(b.ists_rate)) {
    istsRate = Number(b.ists_rate);
    if (!Number.isFinite(istsRate) || istsRate < 0) problems.push('ISTS rate override must be a number, not below zero');
  }
  const states = pricedStates();
  for (const [key, label] of [['injection_state', 'Injection state'], ['drawal_state', 'Drawal state']]) {
    if (!blank(b[key]) && !states.includes(b[key])) problems.push(`${label} ${b[key]} has no STU rate in the rate master`);
  }
  // A corridor may arrive under a legacy name (EAST, Northern): it is the grid code that is held.
  const region = blank(b.region) ? null : normaliseRegion(b.region);
  if (region && !istsRegions().includes(region)) problems.push(`Corridor ${b.region} has no ISTS rate in the rate master`);
  const overrides = b.bearer_overrides && typeof b.bearer_overrides === 'object' ? b.bearer_overrides : {};
  if (Object.values(overrides).some((v) => !BEARERS.includes(v))) problems.push(`A charge is borne by ${BEARERS.join(' or ')}`);
  return {
    problems,
    params: {
      quantum_mwh: qty, days, on_date: b.on_date || istToday(),
      ists_rate: istsRate, injection_state: b.injection_state || null, drawal_state: b.drawal_state || null,
      include_ists: b.include_ists !== false, region, bearer_overrides: overrides,
    },
  };
}

function rangeProblem(q) {
  if (q.from && !isCalendarDate(q.from)) return 'from must be a real date (YYYY-MM-DD)';
  if (q.to && !isCalendarDate(q.to)) return 'to must be a real date (YYYY-MM-DD)';
  if (q.from && q.to && q.to < q.from) return 'to is before from';
  return null;
}

/** The fixed lists the calculator offers. */
router.get('/meta', requireRole(...OA_READ), (_req, res) => {
  res.json({ states: pricedStates().sort(), corridors: istsRegions().sort(), today: istToday() });
});

// Compute an OA charge estimate without saving. Body: quantum_mwh, days, on_date,
// injection_state, drawal_state, optional ists_rate override and bearer_overrides.
router.post('/estimate', requireRole(...OA_READ), (req, res) => {
  const { problems, params } = paramsFromBody(req.body);
  if (problems.length) return res.status(400).json({ error: problems[0], problems });
  res.json(computeOaCharges(params));
});

// Compute and persist an estimate, optionally against a bilateral transaction.
router.post('/estimate/save', requireRole(...OA_WRITE), (req, res) => {
  const { problems, params } = paramsFromBody(req.body);
  const { bilateral_id } = req.body || {};
  // An estimate is kept to be compared with the deal's bill later; one with no deal is nobody's.
  if (!bilateral_id) problems.push('Choose the deal to save this estimate against');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });
  if (!db.prepare('SELECT 1 FROM bilateral_transactions WHERE id = ?').get(bilateral_id)) {
    return res.status(404).json({ error: 'That deal does not exist' });
  }
  const result = computeOaCharges(params);
  if (result.warnings.length) {
    return res.status(400).json({ error: `Not saved: ${result.warnings[0]}. An estimate with a charge missing would understate the deal's cost.`, problems: result.warnings });
  }
  const id = newId('OAE');
  db.prepare(`
    INSERT INTO oa_charge_estimates (id, bilateral_id, quantum_mwh, days, on_date, injection_state, drawal_state,
      total, seller_total, buyer_total, breakdown_json, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, bilateral_id || null, result.quantum_mwh, result.days, result.on_date,
    params.injection_state, params.drawal_state,
    result.total, result.by_bearer.SELLER, result.by_bearer.BUYER, JSON.stringify(result.line_items), req.user?.name || null);
  logAudit({ req, user: req.user, action: 'SAVE_OA_ESTIMATE', module: 'TRADING', entityType: 'oa_charge_estimate', entityId: id, details: { bilateral_id, total: result.total } });
  res.status(201).json({ id, ...result });
});

// Saved estimates for a bilateral transaction, newest first.
router.get('/estimate/:bilateralId', requireRole(...OA_READ), (req, res) => {
  const rows = db.prepare('SELECT * FROM oa_charge_estimates WHERE bilateral_id = ? ORDER BY created_at DESC').all(req.params.bilateralId);
  res.json(rows.map(r => ({ ...r, line_items: JSON.parse(r.breakdown_json || '[]') })));
});

// Estimate against what each application was actually charged.
router.get('/reconcile', requireRole(...OA_READ), (req, res) => {
  const bad = rangeProblem(req.query);
  if (bad) return res.status(400).json({ error: bad });
  res.json(reconcileOaCharges({ from: req.query.from, to: req.query.to }));
});

// Actual open-access cost rolled up by month.
router.get('/actuals-by-month', requireRole(...OA_READ), (req, res) => {
  const bad = rangeProblem(req.query);
  if (bad) return res.status(400).json({ error: bad });
  res.json(actualsByMonth({ from: req.query.from, to: req.query.to }));
});

export default router;
