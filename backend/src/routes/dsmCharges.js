import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';
import { seedDsmSlabs, getEffectiveSlab, computeDsmCharge, deviationSide, SEED_NOTE } from '../services/dsmCharges.js';

const router = Router();
router.use(requireAuth);

const DSM_READ = [...ROLE_GROUPS.TRADING_ALL];
const DSM_WRITE = [...ROLE_GROUPS.TRADING_WRITE];

seedDsmSlabs();

const SIDES = ['OVER', 'UNDER', 'BOTH'];
const BASES = ['FLAT', 'PCT_OF_REFERENCE'];
const REFERENCE_KEYS = ['DAM_ACP'];
// The grid runs at 50 Hz and is islanded long before it leaves 47.5–52.5 Hz;
// anything outside 45–55 Hz is a typing slip, not a band.
const FREQ_MIN = 45;
const FREQ_MAX = 55;

const blank = (v) => v === undefined || v === null || v === '';
/** A number field: blank is null, anything else must be a finite number. */
function numberOrNull(v, label, problems, { min = null, max = null } = {}) {
  if (blank(v)) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) { problems.push(`${label} must be a number`); return undefined; }
  if (min != null && n < min) { problems.push(`${label} cannot be below ${min}`); return undefined; }
  if (max != null && n > max) { problems.push(`${label} cannot be above ${max}`); return undefined; }
  return n;
}

/**
 * Active slabs on the same side whose band and validity overlap this one and
 * that start on the same day. Two such slabs leave the price of a block to
 * whichever row the database returns first. A slab from a later date is a
 * revision and wins, so that is not a clash.
 */
function clashingSlab({ side, from, to, effectiveFrom, effectiveTo, exceptId = null }) {
  const lo = from == null ? -Infinity : from;
  const hi = to == null ? Infinity : to;
  return db.prepare(`
    SELECT * FROM dsm_charge_slabs WHERE is_active = 1 AND deviation_side = ? AND effective_from = ? AND id <> ?
  `).all(side, effectiveFrom, exceptId || '').find((r) => {
    const rLo = r.freq_from_hz == null ? -Infinity : r.freq_from_hz;
    const rHi = r.freq_to_hz == null ? Infinity : r.freq_to_hz;
    const bandsMeet = lo < rHi && rLo < hi;
    const datesMeet = (effectiveTo == null || r.effective_from <= effectiveTo) && (r.effective_to == null || r.effective_to >= effectiveFrom);
    return bandsMeet && datesMeet;
  }) || null;
}

// The slab register, banded low frequency to high within each side.
router.get('/slabs', requireRole(...DSM_READ), (req, res) => {
  const { side, active } = req.query;
  let sql = 'SELECT * FROM dsm_charge_slabs WHERE 1=1';
  const params = [];
  if (side) { sql += ' AND deviation_side = ?'; params.push(String(side).toUpperCase()); }
  if (active !== '0') sql += ' AND is_active = 1';
  sql += ' ORDER BY deviation_side, effective_from DESC, freq_from_hz';
  res.json(db.prepare(sql).all(...params));
});

// Which slab prices a given side and frequency on a date.
router.get('/slabs/effective', requireRole(...DSM_READ), (req, res) => {
  const { side, frequency_hz, date } = req.query;
  if (!side || frequency_hz == null) {
    return res.status(400).json({ error: 'side and frequency_hz are required' });
  }
  if (!SIDES.includes(String(side).toUpperCase())) return res.status(400).json({ error: `side must be one of: ${SIDES.join(', ')}` });
  if (!Number.isFinite(Number(frequency_hz))) return res.status(400).json({ error: 'frequency_hz must be a number' });
  if (date && !isCalendarDate(date)) return res.status(400).json({ error: 'date must be a real date (YYYY-MM-DD)' });
  const slab = getEffectiveSlab({ side: String(side).toUpperCase(), frequencyHz: Number(frequency_hz), onDate: date });
  if (!slab) return res.status(404).json({ error: `No slab covers ${side} deviation at ${frequency_hz} Hz on ${date || 'today'}` });
  res.json(slab);
});

// Add a slab — a finer band from the notification, or a revision of an existing
// one under a later effective_from.
router.post('/slabs', requireRole(...DSM_WRITE), (req, res) => {
  const {
    slab_name, deviation_side, freq_from_hz, freq_to_hz, charge_basis, charge_value,
    reference_price_key, cap_paise_per_kwh, settlement_sign, effective_from, effective_to,
    is_verified, source_note,
  } = req.body;

  const problems = [];
  const name = typeof slab_name === 'string' ? slab_name.trim().slice(0, 120) : '';
  if (!name) problems.push('Slab name is required');
  const side = String(deviation_side || '').toUpperCase();
  if (!SIDES.includes(side)) problems.push(`Deviation side must be one of: ${SIDES.join(', ')}`);
  const basis = String(charge_basis || '').toUpperCase();
  if (!BASES.includes(basis)) problems.push(`Charge basis must be one of: ${BASES.join(', ')}`);
  if (basis === 'PCT_OF_REFERENCE' && !REFERENCE_KEYS.includes(reference_price_key)) {
    problems.push(`A percentage slab needs its reference price (${REFERENCE_KEYS.join(', ')})`);
  }
  const from = numberOrNull(freq_from_hz, 'Frequency from', problems, { min: FREQ_MIN, max: FREQ_MAX });
  const to = numberOrNull(freq_to_hz, 'Frequency to', problems, { min: FREQ_MIN, max: FREQ_MAX });
  if (from != null && to != null && to <= from) problems.push('Frequency to must be above frequency from');
  const value = numberOrNull(charge_value, basis === 'FLAT' ? 'Rate' : 'Percentage', problems, { min: 0, max: basis === 'FLAT' ? 100000 : 1000 });
  const cap = numberOrNull(cap_paise_per_kwh, 'Cap', problems, { min: 0 });
  if (!blank(settlement_sign) && ![1, -1].includes(Number(settlement_sign))) problems.push('Money moves must be 1 (charge) or -1 (credit)');
  if (!isCalendarDate(effective_from)) problems.push('Effective from must be a real date (YYYY-MM-DD)');
  if (!blank(effective_to) && !isCalendarDate(effective_to)) problems.push('Effective to must be a real date (YYYY-MM-DD)');
  else if (!blank(effective_to) && isCalendarDate(effective_from) && effective_to < effective_from) problems.push('Effective to is before effective from');
  // A slab is what puts money on a bill, so it cannot be marked verified while
  // it still has no rate in it, or without the notification it was checked against.
  if (Number(is_verified) === 1 && value == null) problems.push('A slab cannot be marked verified without its rate');
  if (Number(is_verified) === 1 && !(typeof source_note === 'string' && source_note.trim())) problems.push('Name the notification the rate was verified against');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  const clash = clashingSlab({ side, from, to, effectiveFrom: effective_from, effectiveTo: effective_to || null });
  if (clash) {
    return res.status(409).json({ error: `This band overlaps "${clash.slab_name}" from the same date, so a block in it would have two prices. Close or narrow that slab first, or start this one later.` });
  }

  const id = newId('DSMS');
  db.prepare(`
    INSERT INTO dsm_charge_slabs
      (id, slab_name, deviation_side, freq_from_hz, freq_to_hz, charge_basis, charge_value,
       reference_price_key, cap_paise_per_kwh, settlement_sign, effective_from, effective_to,
       is_verified, source_note, is_active, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id, name, side,
    from,
    to,
    basis,
    value,
    basis === 'PCT_OF_REFERENCE' ? reference_price_key : null,
    cap,
    Number(settlement_sign) === -1 ? -1 : 1,
    effective_from, effective_to || null,
    Number(is_verified) === 1 ? 1 : 0,
    (typeof source_note === 'string' && source_note.trim().slice(0, 300)) || null,
    req.user?.name || null,
  );
  logAudit({ req, user: req.user, action: 'CREATE_DSM_SLAB', module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: id, details: req.body });
  res.status(201).json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(id));
});

// Enter or correct a slab's rate. Verifying is the step that lets it price a
// bill, so it is audited separately from the rest of the edit.
router.patch('/slabs/:id', requireRole(...DSM_WRITE), (req, res) => {
  const row = db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const b = req.body || {};
  const problems = [];
  const chargeValue = b.charge_value === undefined ? row.charge_value
    : numberOrNull(b.charge_value, row.charge_basis === 'FLAT' ? 'Rate' : 'Percentage', problems, { min: 0, max: row.charge_basis === 'FLAT' ? 100000 : 1000 });
  const cap = b.cap_paise_per_kwh === undefined ? row.cap_paise_per_kwh : numberOrNull(b.cap_paise_per_kwh, 'Cap', problems, { min: 0 });
  if (b.settlement_sign !== undefined && ![1, -1].includes(Number(b.settlement_sign))) problems.push('Money moves must be 1 (charge) or -1 (credit)');
  if (b.reference_price_key !== undefined && !blank(b.reference_price_key) && !REFERENCE_KEYS.includes(b.reference_price_key)) {
    problems.push(`Reference price must be one of: ${REFERENCE_KEYS.join(', ')}`);
  }
  if (!blank(b.effective_to) && !isCalendarDate(b.effective_to)) problems.push('Effective to must be a real date (YYYY-MM-DD)');
  else if (!blank(b.effective_to) && b.effective_to < row.effective_from) problems.push('Effective to is before the slab starts');
  const sourceNote = b.source_note === undefined ? row.source_note : (typeof b.source_note === 'string' ? b.source_note.trim().slice(0, 300) : '');
  // A verified rate that is changed is no longer the rate that was verified:
  // it stays verified only if this same edit says so again.
  const rateChanged = (b.charge_value !== undefined && chargeValue !== row.charge_value)
    || (b.cap_paise_per_kwh !== undefined && cap !== row.cap_paise_per_kwh);
  const verified = b.is_verified !== undefined ? (Number(b.is_verified) === 1 ? 1 : 0) : (rateChanged ? 0 : row.is_verified);
  if (verified === 1 && chargeValue == null) problems.push('A slab cannot be marked verified without its rate');
  // The seed's own placeholder ("Band structure only…") names no notification.
  if (verified === 1 && (!sourceNote || sourceNote === SEED_NOTE)) problems.push('Name the notification the rate was verified against');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  db.prepare(`
    UPDATE dsm_charge_slabs SET
      charge_value = ?, cap_paise_per_kwh = ?, reference_price_key = ?, settlement_sign = ?,
      effective_to = ?, is_verified = ?, source_note = ?, is_active = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    chargeValue,
    cap,
    b.reference_price_key === undefined ? row.reference_price_key : (b.reference_price_key || null),
    b.settlement_sign === undefined ? row.settlement_sign : (Number(b.settlement_sign) === -1 ? -1 : 1),
    b.effective_to === undefined ? row.effective_to : (b.effective_to || null),
    verified,
    sourceNote || null,
    b.is_active === undefined ? row.is_active : (Number(b.is_active) === 0 ? 0 : 1),
    row.id,
  );
  logAudit({
    req, user: req.user,
    action: verified === 1 && !row.is_verified ? 'VERIFY_DSM_SLAB' : 'UPDATE_DSM_SLAB',
    module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: row.id, details: b,
  });
  res.json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(row.id));
});

// Price a deviation without recording anything — what the desk sees before it
// accepts a block's actuals, and how an unpriced block explains itself.
router.post('/preview', requireRole(...DSM_READ), (req, res) => {
  const { deviation_mwh, deviation_mw, frequency_hz, date, time_block, reference_price_paise_per_kwh } = req.body || {};
  if (blank(deviation_mwh) && blank(deviation_mw)) {
    return res.status(400).json({ error: 'Enter the block deviation' });
  }
  const problems = [];
  const given = numberOrNull(blank(deviation_mwh) ? deviation_mw : deviation_mwh, 'Deviation', problems);
  numberOrNull(frequency_hz, 'Grid frequency', problems, { min: FREQ_MIN, max: FREQ_MAX });
  numberOrNull(reference_price_paise_per_kwh, 'Reference price', problems, { min: 0 });
  if (!blank(date) && !isCalendarDate(date)) problems.push('Date must be a real date (YYYY-MM-DD)');
  if (!blank(time_block) && !(Number.isInteger(Number(time_block)) && Number(time_block) >= 1 && Number(time_block) <= 96)) problems.push('Time block must be 1 to 96');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });
  const mwh = !blank(deviation_mwh) ? given : given * 0.25;
  const result = computeDsmCharge({
    deviationMwh: mwh,
    frequencyHz: blank(frequency_hz) ? null : Number(frequency_hz),
    onDate: date || null,
    timeBlock: time_block || null,
    referencePricePaisePerKwh: reference_price_paise_per_kwh == null ? null : Number(reference_price_paise_per_kwh),
  });
  res.json({ ...result, deviation_side: deviationSide(mwh) });
});

// How much of the register is actually usable: the desk needs to know which
// bands still have no notified rate against them before it bills a period.
router.get('/readiness', requireRole(...DSM_READ), (req, res) => {
  const rows = db.prepare('SELECT * FROM dsm_charge_slabs WHERE is_active = 1').all();
  const unverified = rows.filter((r) => !r.is_verified || r.charge_value == null);
  res.json({
    slabs: rows.length,
    verified: rows.length - unverified.length,
    unverified: unverified.length,
    can_price: rows.length > 0 && unverified.length < rows.length,
    pending: unverified.map((r) => ({ id: r.id, slab_name: r.slab_name, deviation_side: r.deviation_side, freq_from_hz: r.freq_from_hz, freq_to_hz: r.freq_to_hz })),
  });
});

export default router;
