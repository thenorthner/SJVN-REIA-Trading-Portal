import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { newId, logAudit, isCalendarDate } from '../util.js';

// NOC Updation (ERP).
//
// ISET's screen is an entry form, not a report: a standing clearance header
// (who it is for, who issued it, how long it runs) with the injection/drawal
// blocks it clears underneath. A clearance is only usable if its lines sit
// inside its own validity window, so that is checked here rather than left to
// whoever reads the register later.

const router = Router();
router.use(requireAuth);

const READ = [...ROLE_GROUPS.TRADING_ALL];
const WRITE = [...ROLE_GROUPS.TRADING_WRITE];

const DIRECTIONS = ['INJECTION', 'DRAWAL'];
const SOURCES = ['CONVENTIONAL', 'RENEWABLE', 'HYDRO', 'SOLAR', 'WIND'];

// The five RLDCs and the state SLDCs. The codes already stored are kept as
// they are; GJ is Gujarat's state code, so GSLDC is read as Goa.
export const AUTHORITY_NAMES = {
  NRLDC: 'Northern RLDC', WRLDC: 'Western RLDC', SRLDC: 'Southern RLDC', ERLDC: 'Eastern RLDC', NERLDC: 'North-Eastern RLDC',
  HPSLDC: 'Himachal Pradesh SLDC', PSLDC: 'Punjab SLDC', HSLDC: 'Haryana SLDC', RSLDC: 'Rajasthan SLDC',
  UPSLDC: 'Uttar Pradesh SLDC', UKSLDC: 'Uttarakhand SLDC', DSLDC: 'Delhi SLDC', JKSLDC: 'Jammu & Kashmir SLDC',
  GJSLDC: 'Gujarat SLDC', MSLDC: 'Maharashtra SLDC', MPSLDC: 'Madhya Pradesh SLDC', CSLDC: 'Chhattisgarh SLDC', GSLDC: 'Goa SLDC',
  WBSLDC: 'West Bengal SLDC', SKSLDC: 'Sikkim SLDC', BSLDC: 'Bihar SLDC', JHSLDC: 'Jharkhand SLDC', OSLDC: 'Odisha SLDC',
  APSLDC: 'Andhra Pradesh SLDC', TGSLDC: 'Telangana SLDC', KASLDC: 'Karnataka SLDC', KLSLDC: 'Kerala SLDC', TNSLDC: 'Tamil Nadu SLDC',
  ASLDC: 'Assam SLDC', MESLDC: 'Meghalaya SLDC', TRSLDC: 'Tripura SLDC',
};
export const ISSUING_AUTHORITIES = Object.keys(AUTHORITY_NAMES);

// Clearances run in 15-minute blocks: a From hour is a block start, a To hour a block end.
const BLOCK_STARTS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
const BLOCK_ENDS = [...BLOCK_STARTS, '24:00'];
const MW = /^\d+(\.\d{1,2})?$/;
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * The bid checks read a client's standing clearance from the client master.
 * The clearance on record that runs latest is the one in force, so the master
 * follows it whenever one is recorded or cancelled.
 */
function syncClientClearance(clientId) {
  const client = db.prepare('SELECT id, standing_clearance_no, noc_valid_till FROM trading_clients WHERE id = ?').get(clientId);
  if (!client) return;
  const latest = db.prepare(`
    SELECT * FROM noc_updations WHERE client_id = ? AND status = 'ACTIVE'
    ORDER BY noc_valid_to DESC, created_at DESC LIMIT 1
  `).get(clientId);
  // Whether the clearance the master holds now was put there from this register.
  const fromRegister = !!db.prepare('SELECT 1 FROM noc_updations WHERE client_id = ? AND noc_reference_no = ?')
    .get(clientId, client.standing_clearance_no || '');
  if (latest) {
    // A later clearance entered on the client master itself is not overwritten by an older one here.
    if (!fromRegister && client.noc_valid_till && client.noc_valid_till > latest.noc_valid_to) return;
    db.prepare(`
      UPDATE trading_clients
      SET noc_valid_till = ?, sldc_name = ?, standing_clearance_no = ?, noar_id = COALESCE(NULLIF(noar_id, ''), ?)
      WHERE id = ?
    `).run(latest.noc_valid_to, AUTHORITY_NAMES[latest.issuing_authority] || latest.issuing_authority, latest.noc_reference_no, latest.noar_id, clientId);
    return;
  }
  // The last clearance this register put on the master was cancelled: the master
  // no longer has a clearance behind it.
  if (fromRegister) {
    db.prepare('UPDATE trading_clients SET noc_valid_till = NULL, standing_clearance_no = NULL WHERE id = ?').run(clientId);
  }
}

/** Reference data the form needs: the authority list and the clients to pick from. */
router.get('/meta', requireRole(...READ), (req, res) => {
  let clients = [];
  try {
    clients = db.prepare(`
      SELECT id, name AS client_name, noar_id FROM trading_clients
      WHERE status = 'ACTIVE' ORDER BY name
    `).all();
  } catch {
    clients = [];
  }
  res.json({
    issuing_authorities: ISSUING_AUTHORITIES,
    authority_names: AUTHORITY_NAMES,
    directions: DIRECTIONS,
    energy_sources: SOURCES,
    clients,
  });
});

/** The clearance register, newest validity first. */
router.get('/', requireRole(...READ), (req, res) => {
  const { client_id, status, q } = req.query;
  let sql = 'SELECT * FROM noc_updations WHERE 1=1';
  const params = [];
  if (client_id) { sql += ' AND client_id = ?'; params.push(String(client_id)); }
  if (status) { sql += ' AND status = ?'; params.push(String(status).toUpperCase()); }
  if (q) {
    sql += ' AND (client_name LIKE ? OR noc_reference_no LIKE ? OR noar_id LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  sql += ' ORDER BY noc_valid_from DESC, created_at DESC';
  const rows = db.prepare(sql).all(...params);
  const counts = db.prepare(`
    SELECT noc_id, COUNT(*) AS n, SUM(quantum_mw) AS mw
    FROM noc_updation_orders GROUP BY noc_id
  `).all();
  const byId = new Map(counts.map((c) => [c.noc_id, c]));
  res.json(rows.map((r) => ({
    ...r,
    order_count: byId.get(r.id)?.n || 0,
    total_quantum_mw: byId.get(r.id)?.mw || 0,
  })));
});

router.get('/:id', requireRole(...READ), (req, res) => {
  const noc = db.prepare('SELECT * FROM noc_updations WHERE id = ?').get(req.params.id);
  if (!noc) return res.status(404).json({ error: 'NOC not found' });
  noc.orders = db.prepare('SELECT * FROM noc_updation_orders WHERE noc_id = ? ORDER BY line_no').all(noc.id);
  res.json(noc);
});

router.post('/', requireRole(...WRITE), (req, res) => {
  const b = req.body || {};
  const header = {
    client_id: text(b.client_id),
    noar_id: text(b.noar_id),
    issuing_authority: text(b.issuing_authority).toUpperCase(),
    noc_reference_no: text(b.noc_reference_no),
    noc_valid_from: text(b.noc_valid_from),
    noc_valid_to: text(b.noc_valid_to),
  };
  const problems = [];
  const client = header.client_id
    ? db.prepare(`SELECT id, name, noar_id FROM trading_clients WHERE id = ? AND status = 'ACTIVE'`).get(header.client_id)
    : null;
  if (!header.client_id) problems.push('Choose the client');
  else if (!client) problems.push('The client is not an active client in the client master');
  if (!header.noar_id) problems.push('Enter the NOAR Id');
  else if (header.noar_id.length > 40) problems.push('The NOAR Id is longer than 40 characters');
  if (!header.issuing_authority) problems.push('Choose the RLDC / SLDC that issued the NOC');
  else if (!ISSUING_AUTHORITIES.includes(header.issuing_authority)) problems.push(`"${header.issuing_authority}" is not an RLDC or SLDC on the list`);
  if (!header.noc_reference_no) problems.push('Enter the NOC reference number');
  else if (header.noc_reference_no.length > 60) problems.push('The NOC reference number is longer than 60 characters');
  const fromOk = isCalendarDate(header.noc_valid_from);
  const toOk = isCalendarDate(header.noc_valid_to);
  if (!fromOk) problems.push(header.noc_valid_from ? `NOC Validity From Date ${header.noc_valid_from} is not a date` : 'Enter the NOC Validity From Date');
  if (!toOk) problems.push(header.noc_valid_to ? `NOC Validity To Date ${header.noc_valid_to} is not a date` : 'Enter the NOC Validity To Date');
  if (fromOk && toOk && header.noc_valid_to < header.noc_valid_from) problems.push('NOC Validity To Date cannot be before the From Date');

  const orders = Array.isArray(b.orders) ? b.orders : [];
  if (!orders.length) problems.push('At least one order line is required');
  const lines = [];
  orders.forEach((raw, i) => {
    const o = raw || {};
    const at = `Order line ${i + 1}`;
    const direction = String(o.direction || 'INJECTION').toUpperCase();
    const source = String(o.energy_source || 'CONVENTIONAL').toUpperCase();
    if (!DIRECTIONS.includes(direction)) problems.push(`${at}: direction must be one of ${DIRECTIONS.join(', ')}`);
    if (!SOURCES.includes(source)) problems.push(`${at}: energy source must be one of ${SOURCES.join(', ')}`);
    const vf = text(o.valid_from);
    const vt = text(o.valid_to);
    if (!isCalendarDate(vf) || !isCalendarDate(vt)) problems.push(`${at}: enter both validity dates`);
    else if (vt < vf) problems.push(`${at}: To date cannot be before the From date`);
    // A line outside the NOC's own window is a clearance nobody issued.
    else if (fromOk && toOk && (vf < header.noc_valid_from || vt > header.noc_valid_to)) {
      problems.push(`${at}: validity must sit inside the NOC validity ${header.noc_valid_from} to ${header.noc_valid_to}`);
    }
    const hf = text(o.hour_from);
    const ht = text(o.hour_to);
    if (!BLOCK_STARTS.includes(hf) || !BLOCK_ENDS.includes(ht)) problems.push(`${at}: hours must be 15-minute block boundaries (00:00 to 24:00)`);
    else if (ht <= hf) problems.push(`${at}: To hour must be after the From hour`);
    const mwText = String(o.quantum_mw ?? '').trim();
    if (!MW.test(mwText) || Number(mwText) <= 0) problems.push(`${at}: quantum (MW) must be more than 0, to at most two decimal places`);
    lines.push({ direction, source, valid_from: vf, valid_to: vt, hour_from: hf, hour_to: ht, quantum_mw: Number(mwText), line_no: i + 1 });
  });
  if (problems.length) return res.status(400).json({ error: problems[0], problems });

  // The same NOC entered twice would count its MW twice.
  const dup = db.prepare(`
    SELECT id FROM noc_updations
    WHERE issuing_authority = ? AND UPPER(TRIM(noc_reference_no)) = UPPER(?) AND status != 'CANCELLED'
  `).get(header.issuing_authority, header.noc_reference_no);
  if (dup) return res.status(409).json({ error: `NOC ${header.noc_reference_no} from ${header.issuing_authority} is already on the register` });

  const { client_id, noar_id, issuing_authority, noc_reference_no, noc_valid_from, noc_valid_to } = header;
  const client_name = client.name;

  const id = newId('NOC');
  const insertNoc = db.prepare(`
    INSERT INTO noc_updations (id, client_name, client_id, noar_id, issuing_authority,
      noc_reference_no, noc_valid_from, noc_valid_to, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
  `);
  const insertLine = db.prepare(`
    INSERT INTO noc_updation_orders (id, noc_id, line_no, direction, energy_source,
      valid_from, valid_to, hour_from, hour_to, quantum_mw)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.transaction(() => {
    insertNoc.run(id, client_name, client_id, noar_id, issuing_authority,
      noc_reference_no, noc_valid_from, noc_valid_to, req.user?.name || req.user?.username || req.user?.id || null);
    for (const l of lines) {
      insertLine.run(newId('NOCL'), id, l.line_no, l.direction, l.source,
        l.valid_from, l.valid_to, l.hour_from, l.hour_to, l.quantum_mw);
    }
    syncClientClearance(client_id);
  })();

  logAudit({
    req, user: req.user, action: 'CREATE_NOC_UPDATION', module: 'TRADING',
    entityType: 'noc_updations', entityId: id, details: { noc_reference_no, lines: lines.length },
  });

  const created = db.prepare('SELECT * FROM noc_updations WHERE id = ?').get(id);
  created.orders = db.prepare('SELECT * FROM noc_updation_orders WHERE noc_id = ? ORDER BY line_no').all(id);
  res.status(201).json(created);
});

/** Cancelling leaves the record and its lines in place — the register is evidence. */
router.patch('/:id/cancel', requireRole(...WRITE), (req, res) => {
  const noc = db.prepare('SELECT * FROM noc_updations WHERE id = ?').get(req.params.id);
  if (!noc) return res.status(404).json({ error: 'NOC not found' });
  if (noc.status === 'CANCELLED') return res.status(409).json({ error: 'This NOC is already cancelled' });
  const reason = text(req.body?.reason);
  if (reason.length < 3) return res.status(400).json({ error: 'Give the reason the NOC is being cancelled' });
  db.transaction(() => {
    db.prepare("UPDATE noc_updations SET status = 'CANCELLED', updated_at = datetime('now') WHERE id = ?").run(noc.id);
    syncClientClearance(noc.client_id);
  })();
  logAudit({
    req, user: req.user, action: 'CANCEL_NOC_UPDATION', module: 'TRADING',
    entityType: 'noc_updations', entityId: noc.id, reason,
  });
  res.json(db.prepare('SELECT * FROM noc_updations WHERE id = ?').get(noc.id));
});

export default router;
