// Open Access open items from the 4-Nov-2026 end-to-end run, closed 26-Nov-2026
// (docs/Open_Access_E2E_2026-11-04.md, "Open items").
//
//   - A rate or a revision is proposed by one desk user and approved by
//     another before it prices anything (rate_master_proposals).
//   - A DSM band's rate is entered by one user and verified by another; a
//     verified rate never changes, a revision is a new version of the band.
//   - Regions are the grid codes NR / WR / SR / ER / NER: the RLDC rows that
//     said EAST and NORTH are rewritten.
//   - A clearance typed on the client master carries its first day.
//
// It takes the db handle and imports nothing from db/index.js, so the boot
// sequence can call it without a circular import. Idempotent.

import { LEGACY_REGION_NAMES } from '../../services/gridRegions.js';

export function migrateOpenAccessControls(db) {
  const addCol = (table, col, type) => {
    const cols = db.pragma(`table_info(${table})`).map((c) => c.name);
    if (cols.length && !cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  };

  db.exec(`
    CREATE TABLE IF NOT EXISTS rate_master_proposals (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('NEW','REVISION')),
      rate_category TEXT,
      charge_name TEXT NOT NULL,
      region TEXT,
      rate_value REAL NOT NULL,
      unit TEXT,
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN')),
      proposed_by TEXT,
      proposed_by_id TEXT,
      proposed_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_by TEXT,
      decided_by_id TEXT,
      decided_at TEXT,
      decision_note TEXT,
      rate_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rate_proposals_status ON rate_master_proposals(status, charge_name);
  `);

  for (const col of ['approved_by', 'approved_by_id', 'approved_at', 'proposal_id']) addCol('rate_master', col, 'TEXT');

  for (const col of ['rate_entered_by', 'rate_entered_by_id', 'rate_entered_at', 'verified_by', 'verified_by_id', 'verified_at',
    'supersedes_id', 'returned_note', 'returned_by', 'returned_at']) addCol('dsm_charge_slabs', col, 'TEXT');
  addCol('dsm_charge_slabs', 'version_no', 'INTEGER NOT NULL DEFAULT 1');

  addCol('trading_clients', 'noc_valid_from', 'TEXT');

  // EAST → ER, NORTH → NR, and every other legacy spelling, in the rate master
  // (the only OA table that stores a region) and its proposals.
  const tables = ['rate_master', 'rate_master_proposals'];
  for (const table of tables) {
    const upd = db.prepare(`UPDATE ${table} SET region = ? WHERE UPPER(REPLACE(REPLACE(TRIM(region), ' ', '_'), '-', '_')) = ?`);
    db.transaction(() => {
      for (const [legacy, code] of Object.entries(LEGACY_REGION_NAMES)) upd.run(code, legacy);
    })();
  }

  // A clearance the NOC register put on the master starts when that NOC does.
  db.exec(`
    UPDATE trading_clients SET noc_valid_from = (
      SELECT n.noc_valid_from FROM noc_updations n
      WHERE n.client_id = trading_clients.id AND n.noc_reference_no = trading_clients.standing_clearance_no
      ORDER BY n.created_at DESC LIMIT 1
    )
    WHERE noc_valid_from IS NULL AND standing_clearance_no IS NOT NULL
      AND EXISTS (SELECT 1 FROM noc_updations n WHERE n.client_id = trading_clients.id AND n.noc_reference_no = trading_clients.standing_clearance_no)
  `);
}
