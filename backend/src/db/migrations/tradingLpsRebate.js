// Trading bills: late payment surcharge as its own bill, prompt-payment rebate
// as a credit note (28-Nov-2026).
//
//   - view_bill_invoices takes a new bill type, TRADING_LPS, and two columns
//     that tie an LPS bill to the bill it charges surcharge on and to the month
//     it was raised for. One live LPS bill per bill per month.
//   - trading_debit_credit_notes takes the reason REBATE and the receipt that
//     earned it, so a reversal of that receipt can find the note again.
//
// SQLite cannot ALTER a CHECK, so on a database made before this the table is
// rebuilt from its own stored definition with the one list widened. Copying the
// stored SQL (not schema.sql) keeps every column the later ALTERs added, in
// order; the indexes and triggers are read off the old table and put back. On a
// fresh database schema.sql already carries the new value and nothing is
// rebuilt. It takes the db handle and imports nothing from db/index.js, so the
// boot sequence and a test on a scratch database can both call it. Idempotent.

function tableSql(db, name) {
  return db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)?.sql || '';
}

/**
 * Rebuild `name` from its stored DDL as rewritten by `rewrite`, keeping rows,
 * indexes and triggers. Foreign keys are off and legacy_alter_table is on for
 * the swap, so the RENAME does not rewrite other tables' references, which
 * name the table and find it again once the new copy has its name.
 */
export function rebuildWithSql(db, name, rewrite) {
  const old = tableSql(db, name);
  const next = rewrite(old);
  if (!old || next === old) return false;
  const tmp = `${name}__rebuild`;
  const createTmp = next.replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?("?)[A-Za-z_][A-Za-z0-9_]*\2/i, `CREATE TABLE ${tmp}`);
  const extras = db.prepare(`
    SELECT sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL
  `).all(name).map((r) => r.sql);
  const cols = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => `"${c.name}"`).join(', ');

  db.exec('PRAGMA foreign_keys=OFF');
  db.exec('PRAGMA legacy_alter_table=ON');
  try {
    db.transaction(() => {
      db.exec(`DROP TABLE IF EXISTS ${tmp}`);
      db.exec(createTmp);
      db.exec(`INSERT INTO ${tmp} (${cols}) SELECT ${cols} FROM ${name}`);
      db.exec(`DROP TABLE ${name}`);
      db.exec(`ALTER TABLE ${tmp} RENAME TO ${name}`);
      for (const sql of extras) db.exec(sql);
    })();
  } finally {
    db.exec('PRAGMA legacy_alter_table=OFF');
    db.exec('PRAGMA foreign_keys=ON');
  }
  return true;
}

/**
 * A stored CHECK written differently from what the rewrite looks for leaves
 * the table as it was; every LPS bill or rebate note would then fail on
 * insert, long after boot. Say so at boot instead, naming the table.
 */
function mustHave(db, name, value, anchor) {
  const sql = tableSql(db, name);
  // A table whose column has no CHECK list (no anchor value in it) takes the value as it is.
  if (!sql.includes(anchor) || sql.includes(value)) return;
  throw new Error(`${name}: its CHECK list could not be widened to take ${value}; the stored definition is not in the shape the migration rewrites`);
}

export function migrateTradingLpsRebate(db) {
  const addCol = (table, col, type) => {
    const cols = db.pragma(`table_info(${table})`).map((c) => c.name);
    if (cols.length && !cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  };

  if (tableSql(db, 'view_bill_invoices')) {
    if (!tableSql(db, 'view_bill_invoices').includes("'TRADING_LPS'")) {
      rebuildWithSql(db, 'view_bill_invoices', (sql) => sql.replace(/'BILATERAL_SLDC'(\s*)\)/, "'BILATERAL_SLDC','TRADING_LPS'$1)"));
      mustHave(db, 'view_bill_invoices', "'TRADING_LPS'", "'BILATERAL_SLDC'");
    }
    addCol('view_bill_invoices', 'parent_invoice_id', 'TEXT');
    addCol('view_bill_invoices', 'lps_period', 'TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_view_bill_parent ON view_bill_invoices(parent_invoice_id)');
    // A bill is charged a month's surcharge once: a second live LPS bill for the
    // same bill and month is refused by the database, not only by the screen.
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_view_bill_lps_month ON view_bill_invoices(parent_invoice_id, lps_period)
             WHERE bill_type = 'TRADING_LPS' AND status = 'ACTIVE'`);
  }

  if (tableSql(db, 'trading_debit_credit_notes')) {
    if (!tableSql(db, 'trading_debit_credit_notes').includes("'REBATE'")) {
      rebuildWithSql(db, 'trading_debit_credit_notes', (sql) => sql.replace(/'DSM_ADJUSTMENT'(\s*),(\s*)'OTHER'/, "'DSM_ADJUSTMENT',$1'REBATE',$2'OTHER'"));
      mustHave(db, 'trading_debit_credit_notes', "'REBATE'", "'DSM_ADJUSTMENT'");
    }
    addCol('trading_debit_credit_notes', 'source_payment_id', 'TEXT');
  }
}
