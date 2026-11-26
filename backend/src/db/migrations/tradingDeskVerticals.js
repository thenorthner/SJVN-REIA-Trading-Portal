// The Power Trading desk's bilateral and exchange clients are registered as
// entities so the desk's contracts can name them. They were inserted without a
// vertical, so the column default made every one of them a REIA stakeholder:
// "Jaypee Karcham Hydro", a trading client with no REIA contract, showed in
// the REIA Stakeholders list and the REIA beta (25-Nov-2026).
//
// A client keeps REIA only while it has REIA business: a contract of the REIA
// vertical (the same project-type cut as services/verticals.js) or an invoice on
// one. A row someone has since linked to another vertical (verticals other than
// exactly 'REIA') is left alone. No row is deleted. Idempotent: a second run
// matches nothing.
//
// It takes the db handle, and imports nothing from db/index.js, so the boot
// sequence in db/index.js can call it without a circular import.

export const TRADING_DESK_ENTITY_IDS = [
  'ENT-EX-NDMC', 'ENT-EX-HPPC', 'ENT-EX-PSPCL', 'ENT-EX-GUVNL',
  'ENT-EX-TEESTA', 'ENT-EX-JAYPEE', 'ENT-EX-ADANI', 'ENT-EX-NTPCRE',
];

// REIA = not hydro / pumped storage / thermal, as contractVerticalSql('REIA').
const REIA_CONTRACT = `NOT (lower(COALESCE(c.project_type, '')) IN ('hydro','psp')
  OR lower(COALESCE(c.project_type, '')) LIKE '%hydro%'
  OR lower(COALESCE(c.project_type, '')) = 'thermal')`;

export const TRADING_DESK_VERTICALS_SQL = `
UPDATE entities SET verticals = 'TRADING', updated_at = datetime('now')
WHERE id IN (${TRADING_DESK_ENTITY_IDS.map((id) => `'${id}'`).join(', ')})
  AND COALESCE(verticals, 'REIA') = 'REIA'
  AND COALESCE(is_sjvn_own, 0) = 0
  AND NOT EXISTS (
    SELECT 1 FROM contracts c
    WHERE (c.seller_id = entities.id OR c.buyer_id = entities.id) AND ${REIA_CONTRACT}
  )
  AND NOT EXISTS (
    SELECT 1 FROM invoices i JOIN contracts c ON c.id = i.contract_id
    WHERE (c.seller_id = entities.id OR c.buyer_id = entities.id) AND ${REIA_CONTRACT}
  )`;

/** Move trading-desk clients with no REIA business out of REIA. Returns the rows changed. */
export function migrateTradingDeskVerticals(db) {
  const cols = db.pragma('table_info(entities)').map((c) => c.name);
  if (!cols.includes('verticals')) return 0;
  const sql = cols.includes('is_sjvn_own')
    ? TRADING_DESK_VERTICALS_SQL
    : TRADING_DESK_VERTICALS_SQL.replace("AND COALESCE(is_sjvn_own, 0) = 0\n", '');
  const changed = db.prepare(cols.includes('updated_at') ? sql : sql.replace(", updated_at = datetime('now')", '')).run().changes;
  if (changed) console.log(`[MIGRATE] ${changed} trading-desk client(s) moved from REIA to TRADING`);
  return changed;
}
