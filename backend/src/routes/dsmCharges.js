import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';
import { seedDsmSlabs, getEffectiveSlab, computeDsmCharge, deviationSide, SEED_NOTE } from '../services/dsmCharges.js';

const router = Router();
router.use(requireAuth);

const DSM_READ = [...ROLE_GROUPS.TRADING_ALL];
const DSM_WRITE = [...ROLE_GROUPS.TRADING_WRITE];
// The checker is another desk user, never the one who entered the rate
// (decided 26-Nov-2026, as for the rate master).
const DSM_CHECK = [...ROLE_GROUPS.TRADING_WRITE];

const SEGREGATION_REFUSAL = 'Maker-checker: you entered this rate, so another desk user has to verify it against the notification.';
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dayBefore = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
/** A notification reference that names something: not blank, not the seed's placeholder. */
const namesNotification = (note) => typeof note === 'string' && note.trim().length >= 3 && note.trim() !== SEED_NOTE;

/**
 * Whether this user entered the rate on the slab. The id is what is compared;
 * a row from before the id was recorded falls back to the name, which errs on
 * the side of asking for a second person.
 */
function enteredBy(row, user) {
  if (!row || !user) return false;
  if (row.rate_entered_by_id) return row.rate_entered_by_id === user.id;
  const name = row.rate_entered_by || (row.created_by !== 'SYSTEM_SEED' ? row.created_by : null);
  return !!name && name === user.name;
}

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
  // Verifying is a second person's step (POST /slabs/:id/verify), never part of entering the rate.
  if (Number(is_verified) === 1) problems.push('A new slab is saved unverified. Another desk user verifies its rate against the notification.');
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
       is_verified, source_note, is_active, created_by, rate_entered_by, rate_entered_by_id, rate_entered_at, version_no)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1)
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
    0,
    (typeof source_note === 'string' && source_note.trim().slice(0, 300)) || null,
    req.user?.name || null,
    value == null ? null : (req.user?.name || null),
    value == null ? null : (req.user?.id || null),
    value == null ? null : new Date().toISOString(),
  );
  logAudit({ req, user: req.user, action: 'CREATE_DSM_SLAB', module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: id, details: req.body });
  res.status(201).json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(id));
});

// Enter or correct the rate of a slab that is not verified yet. A verified
// rate is history: it priced blocks, so it never changes. A new rate is a new
// version of the band (POST /slabs/:id/revise).
router.patch('/slabs/:id', requireRole(...DSM_WRITE), (req, res) => {
  const row = db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (row.is_verified) {
    return res.status(409).json({ error: `"${row.slab_name}" is verified, so its rate is kept as it is for the periods it priced. Revise it from a date instead; the new version is verified by a second user.` });
  }

  const b = req.body || {};
  const problems = [];
  if (Number(b.is_verified) === 1) problems.push('Verifying is a separate step, by a desk user other than the one who entered the rate.');
  const chargeValue = b.charge_value === undefined ? row.charge_value
    : numberOrNull(b.charge_value, row.charge_basis === 'FLAT' ? 'Rate' : 'Percentage', problems, { min: 0, max: row.charge_basis === 'FLAT' ? 100000 : 1000 });
  const cap = b.cap_paise_per_kwh === undefined ? row.cap_paise_per_kwh : numberOrNull(b.cap_paise_per_kwh, 'Cap', problems, { min: 0 });
  if (b.settlement_sign !== undefined && ![1, -1].includes(Number(b.settlement_sign))) problems.push('Money moves must be 1 (charge) or -1 (credit)');
  if (b.reference_price_key !== undefined && !blank(b.reference_price_key) && !REFERENCE_KEYS.includes(b.reference_price_key)) {
    problems.push(`Reference price must be one of: ${REFERENCE_KEYS.join(', ')}`);
  }
  if (!blank(b.effective_to) && !isCalendarDate(b.effective_to)) problems.push('Effective to must be a real date (YYYY-MM-DD)');
  else if (!blank(b.effective_to) && b.effective_to < row.effective_from) problems.push('Effective to is before the slab starts');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });
  // Left blank, the slab keeps the note it has.
  const sourceNote = typeof b.source_note === 'string' && b.source_note.trim() ? b.source_note.trim().slice(0, 300) : row.source_note;

  const rateChanged = (b.charge_value !== undefined && chargeValue !== row.charge_value)
    || (b.cap_paise_per_kwh !== undefined && cap !== row.cap_paise_per_kwh)
    || (b.reference_price_key !== undefined && (b.reference_price_key || null) !== row.reference_price_key)
    || (b.settlement_sign !== undefined && (Number(b.settlement_sign) === -1 ? -1 : 1) !== row.settlement_sign)
    || sourceNote !== row.source_note;

  db.prepare(`
    UPDATE dsm_charge_slabs SET
      charge_value = ?, cap_paise_per_kwh = ?, reference_price_key = ?, settlement_sign = ?,
      effective_to = ?, source_note = ?, is_active = ?,
      rate_entered_by = ?, rate_entered_by_id = ?, rate_entered_at = ?,
      returned_note = CASE WHEN ? THEN NULL ELSE returned_note END,
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    chargeValue,
    cap,
    b.reference_price_key === undefined ? row.reference_price_key : (b.reference_price_key || null),
    b.settlement_sign === undefined ? row.settlement_sign : (Number(b.settlement_sign) === -1 ? -1 : 1),
    b.effective_to === undefined ? row.effective_to : (b.effective_to || null),
    sourceNote || null,
    b.is_active === undefined ? row.is_active : (Number(b.is_active) === 0 ? 0 : 1),
    // Whoever last changed the rate is its maker, and cannot be its checker.
    rateChanged ? (req.user?.name || null) : row.rate_entered_by,
    rateChanged ? (req.user?.id || null) : row.rate_entered_by_id,
    rateChanged ? new Date().toISOString() : row.rate_entered_at,
    rateChanged ? 1 : 0,
    row.id,
  );
  logAudit({ req, user: req.user, action: 'UPDATE_DSM_SLAB', module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: row.id, details: b });
  res.json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(row.id));
});

/** A slab a checker can act on, or the response that refuses it. */
function checkable(req, res) {
  const row = db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(req.params.id);
  if (!row) { res.status(404).json({ error: 'Not found' }); return null; }
  if (!row.is_active) { res.status(409).json({ error: 'This slab is no longer in the register' }); return null; }
  if (row.is_verified) { res.status(409).json({ error: `"${row.slab_name}" is already verified` }); return null; }
  if (enteredBy(row, req.user)) { res.status(403).json({ error: SEGREGATION_REFUSAL }); return null; }
  return row;
}

// The checker verifies the rate against the notification it names. A verified
// revision takes over from its first day: the version before it closes the day
// before and keeps pricing the periods up to then.
router.post('/slabs/:id/verify', requireRole(...DSM_CHECK), (req, res) => {
  const row = checkable(req, res);
  if (!row) return;
  const problems = [];
  if (row.charge_value == null) problems.push('A slab cannot be verified without its rate');
  if (!namesNotification(row.source_note)) problems.push('The slab does not name the notification its rate comes from. The desk user who enters the rate names it.');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  db.transaction(() => {
    if (row.supersedes_id) {
      const prior = db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(row.supersedes_id);
      if (prior && (prior.effective_to == null || prior.effective_to >= row.effective_from)) {
        db.prepare("UPDATE dsm_charge_slabs SET effective_to = ?, updated_at = datetime('now') WHERE id = ?").run(dayBefore(row.effective_from), prior.id);
      }
    }
    db.prepare(`
      UPDATE dsm_charge_slabs SET is_verified = 1, verified_by = ?, verified_by_id = ?, verified_at = ?,
        returned_note = NULL, returned_by = NULL, returned_at = NULL, updated_at = datetime('now')
      WHERE id = ?
    `).run(req.user?.name || null, req.user?.id || null, new Date().toISOString(), row.id);
  })();
  logAudit({ req, user: req.user, action: 'VERIFY_DSM_SLAB', module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: row.id, details: { charge_value: row.charge_value, source_note: row.source_note, supersedes_id: row.supersedes_id } });
  res.json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(row.id));
});

// The checker sends the rate back to be corrected, saying why.
router.post('/slabs/:id/return', requireRole(...DSM_CHECK), (req, res) => {
  const row = checkable(req, res);
  if (!row) return;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
  if (reason.length < 3) return res.status(400).json({ error: 'Say what does not match the notification' });
  db.prepare(`
    UPDATE dsm_charge_slabs SET returned_note = ?, returned_by = ?, returned_at = ?, updated_at = datetime('now') WHERE id = ?
  `).run(reason, req.user?.name || null, new Date().toISOString(), row.id);
  logAudit({ req, user: req.user, action: 'RETURN_DSM_SLAB', module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: row.id, details: { reason } });
  res.json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(row.id));
});

// A new rate for a verified band, from a date, on a named notification. The
// verified version is left exactly as it was; this one waits, unverified, for
// a second user, and until then the verified version keeps pricing.
router.post('/slabs/:id/revise', requireRole(...DSM_WRITE), (req, res) => {
  const row = db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (!row.is_active) return res.status(409).json({ error: 'This slab is no longer in the register' });
  if (!row.is_verified) return res.status(409).json({ error: `"${row.slab_name}" is not verified yet: correct its rate directly.` });
  const next = db.prepare('SELECT * FROM dsm_charge_slabs WHERE supersedes_id = ? AND is_active = 1').get(row.id);
  if (next && !next.is_verified) return res.status(409).json({ error: `A revision from ${next.effective_from} is already waiting to be verified. Verify or correct that one first.` });
  if (next) return res.status(409).json({ error: `This version was revised from ${next.effective_from}. Revise the latest version.` });

  const b = req.body || {};
  const problems = [];
  const value = numberOrNull(b.charge_value, row.charge_basis === 'FLAT' ? 'Rate' : 'Percentage', problems, { min: 0, max: row.charge_basis === 'FLAT' ? 100000 : 1000 });
  if (blank(b.charge_value)) problems.push(`Enter the new ${row.charge_basis === 'FLAT' ? 'rate' : 'percentage'}`);
  const cap = b.cap_paise_per_kwh === undefined ? row.cap_paise_per_kwh : numberOrNull(b.cap_paise_per_kwh, 'Cap', problems, { min: 0 });
  if (!isCalendarDate(b.effective_from)) problems.push('Effective from must be a real date (YYYY-MM-DD)');
  else if (b.effective_from <= row.effective_from) problems.push(`The revision has to start after the version it replaces, which runs from ${row.effective_from}`);
  else if (row.effective_to && b.effective_from > row.effective_to) problems.push(`This version ends on ${row.effective_to}; a rate after that is a new slab, not a revision`);
  const note = typeof b.source_note === 'string' ? b.source_note.trim().slice(0, 300) : '';
  if (!namesNotification(note)) problems.push('Name the notification the new rate comes from');
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  const id = newId('DSMS');
  db.prepare(`
    INSERT INTO dsm_charge_slabs
      (id, slab_name, deviation_side, freq_from_hz, freq_to_hz, charge_basis, charge_value,
       reference_price_key, cap_paise_per_kwh, settlement_sign, effective_from, effective_to,
       is_verified, source_note, is_active, created_by, rate_entered_by, rate_entered_by_id, rate_entered_at,
       supersedes_id, version_no)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?, ?, ?, ?)
  `).run(
    id, row.slab_name, row.deviation_side, row.freq_from_hz, row.freq_to_hz, row.charge_basis, value,
    row.reference_price_key, cap, row.settlement_sign, b.effective_from, row.effective_to,
    note, req.user?.name || null, req.user?.name || null, req.user?.id || null, new Date().toISOString(),
    row.id, (Number(row.version_no) || 1) + 1,
  );
  logAudit({ req, user: req.user, action: 'REVISE_DSM_SLAB', module: 'TRADING', entityType: 'dsm_charge_slabs', entityId: id, details: { ...b, supersedes_id: row.id } });
  res.status(201).json(db.prepare('SELECT * FROM dsm_charge_slabs WHERE id = ?').get(id));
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
  const all = db.prepare('SELECT * FROM dsm_charge_slabs WHERE is_active = 1').all();
  // A revision waiting for its checker is not a band without a rate: the
  // verified version before it still prices.
  const revisions = all.filter((r) => r.supersedes_id && !r.is_verified);
  const today = istToday();
  // A band is counted once, by the version in force today (or its first version).
  const superseded = new Set(all.filter((r) => r.supersedes_id && r.is_verified && r.effective_from <= today).map((r) => r.supersedes_id));
  const rows = all.filter((r) => !(r.supersedes_id && !r.is_verified) && !superseded.has(r.id)
    && !(r.supersedes_id && r.effective_from > today));
  const unverified = rows.filter((r) => !r.is_verified || r.charge_value == null);
  res.json({
    revisions_pending: revisions.length,
    slabs: rows.length,
    verified: rows.length - unverified.length,
    unverified: unverified.length,
    can_price: rows.length > 0 && unverified.length < rows.length,
    pending: unverified.map((r) => ({ id: r.id, slab_name: r.slab_name, deviation_side: r.deviation_side, freq_from_hz: r.freq_from_hz, freq_to_hz: r.freq_to_hz })),
  });
});

export default router;
