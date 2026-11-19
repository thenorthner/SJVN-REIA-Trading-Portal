/**
 * The detail the issued sheets carry that the master did not hold.
 *
 * Comparing the platform's October 2026 Rampur bill against the one SJVN
 * issued, every figure on the station sheet agreed to the rupee and four things
 * below it did not. None of them was arithmetic; all four were data the
 * database had never been given:
 *
 *   - the name each beneficiary is printed under — "J&K", not "J & K", and on
 *     Rampur "TATA POWER DELHI DISTRIBUTION", not "TPDDL"
 *   - the serial the desk's own register gives each of them, which on Rampur
 *     runs 2..11 and then jumps to 15 and 17
 *   - each discom's published share of its state, which the state's sheet
 *     prints and which its scheduled energy is divided on
 *   - the split of a state's energy that only that state's own account states:
 *     Himachal's between GoHP and HPSEBL, Delhi's between its licensees
 *
 * and, at the foot of every sheet, the three officers a beneficiary with a
 * query is told to ring.
 *
 * Everything is idempotent: run it twice and the second run reports nothing to
 * do. It writes to whatever SJVN_DB_PATH points at, so point it at the
 * deployment's database.
 *
 *   SJVN_DB_PATH=/srv/sjvn/platform.db node src/scripts/applyHydroSheetDetail.mjs
 *
 * Pass --dry to see what it would change without changing it.
 */
import db from '../db/index.js';
import { newId } from '../util.js';

const DRY = process.argv.includes('--dry');
const say = [];
const note = (what) => { say.push(what); console.log(`  ${DRY ? 'would set' : 'set'} ${what}`); };

const NJHPS = 'PPA/SJVN/NJHPS/001';
const RHPS = 'PPA/SJVN/RHPS/001';
const contractOf = (no) => db.prepare('SELECT id, contract_no FROM contracts WHERE contract_no = ?').get(no);

const njhps = contractOf(NJHPS);
const rhps = contractOf(RHPS);
if (!njhps || !rhps) {
  console.error('Neither station is on this database — nothing to apply.');
  process.exit(1);
}

// ── 1. the names the sheets print ───────────────────────────────────────────
//
// Every issued sheet of both stations writes Jammu & Kashmir as "J&K". The
// Rampur sheets write Tata Power Delhi Distribution in full where the Nathpa
// Jhakri ones use TPDDL, so the rename is per station and not global.
const NAME_TABLES = [
  ['hydro_beneficiary_allocations', 'beneficiary_name', true],
  ['hydro_rea_beneficiary_energy', 'beneficiary_name', true],
  ['hydro_bill_lines', 'beneficiary_name', false],
];
function rename(from, to, contractId, { keepContact = false } = {}) {
  let touched = 0;
  for (const [table, col, hasContract] of NAME_TABLES) {
    const where = hasContract
      ? `${col} = ? AND contract_id = ?`
      : `${col} = ? AND bill_id IN (SELECT id FROM hydro_station_bills WHERE contract_id = ?)`;
    const n = db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get(from, contractId).n;
    if (!n) continue;
    touched += n;
    if (DRY) continue;
    try {
      db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${where}`).run(to, from, contractId);
    } catch (e) {
      // A row under the new name is already there — a sheet written from an
      // account before the register was corrected leaves one behind. The
      // corrected name is the one that counts, so the stale row goes.
      if (!/UNIQUE/i.test(String(e.message))) throw e;
      db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(from, contractId);
      console.log(`    (dropped ${n} stale "${from}" row(s) from ${table}; "${to}" already held them)`);
    }
  }
  // The address book is keyed on the name a document prints, so it follows the
  // rename. Where the old name is still printed — Nathpa Jhakri goes on calling
  // Tata Power Delhi Distribution "TPDDL" — the entry is copied rather than
  // moved, so that both documents have somewhere to post to.
  const held = db.prepare('SELECT * FROM hydro_beneficiary_contacts WHERE beneficiary_key = ?').get(from.toUpperCase());
  if (held && !db.prepare('SELECT 1 FROM hydro_beneficiary_contacts WHERE beneficiary_key = ?').get(to.toUpperCase())) {
    touched += 1;
    if (!DRY) {
      if (keepContact) {
        db.prepare(`INSERT INTO hydro_beneficiary_contacts (beneficiary_key, beneficiary_name, email, address_block, updated_by)
          VALUES (?, ?, ?, ?, 'SHEET_DETAIL')`).run(to.toUpperCase(), to, held.email || '', held.address_block || null);
      } else {
        db.prepare(`UPDATE hydro_beneficiary_contacts SET beneficiary_key = ?, beneficiary_name = ?,
          updated_at = datetime('now') WHERE beneficiary_key = ?`).run(to.toUpperCase(), to, from.toUpperCase());
      }
    }
  }
  if (touched) note(`"${from}" to read "${to}" (${touched} row(s))`);
}
rename('J & K', 'J&K', njhps.id);
rename('J & K', 'J&K', rhps.id);
rename('TPDDL', 'TATA POWER DELHI DISTRIBUTION', rhps.id, { keepContact: true });

// ── 2. the serial each sheet numbers its beneficiaries with ─────────────────
//
// Read off the issued allocation sheets. A state billed as one entitlement
// carries one serial across its discoms, because the sheet prints the state on
// that one line and sets the discoms out on a sheet of its own.
const SERIALS = {
  [NJHPS]: {
    CHANDIGARH: 1,
    TPDDL: 2, 'BSES RAJDHANI POWER': 2, 'BSES YAMUNA POWER': 2,
    GoHP: 3, HPSEB: 4, HARYANA: 5, 'J&K': 6, PUNJAB: 7, MPPMCL: 8,
    'AJMER VVNL': 9, 'JAIPUR VVNL': 9, 'JODHPUR VVNL': 9,
    UTTARAKHAND: 10, 'UTTAR PRADESH': 11,
  },
  [RHPS]: {
    CHANDIGARH: 2, GoHP: 3, HPSEB: 4, HARYANA: 5, 'J&K': 6, PUNJAB: 7, MPPMCL: 8,
    'AJMER VVNL': 9, 'JAIPUR VVNL': 9, 'JODHPUR VVNL': 9,
    UTTARAKHAND: 10, 'UTTAR PRADESH': 11,
    'BSES RAJDHANI POWER': 15, 'TATA POWER DELHI DISTRIBUTION': 17,
  },
};

// ── 3. each discom's published share of its state ───────────────────────────
//
// The state's own sheet prints these, and the state's scheduled energy is
// divided on them. Where a state has none, its parties hold their shares in
// their own right and the allocation sheet lists them directly — which is why
// Rampur prints a Rajasthan sheet and no Delhi one.
const SHARES = {
  [NJHPS]: {
    'AJMER VVNL': 27.090, 'JAIPUR VVNL': 38.220, 'JODHPUR VVNL': 34.690,
    TPDDL: 30.680, 'BSES RAJDHANI POWER': 43.920, 'BSES YAMUNA POWER': 25.400,
  },
  [RHPS]: { 'AJMER VVNL': 27.090, 'JAIPUR VVNL': 38.220, 'JODHPUR VVNL': 34.690 },
};

for (const [contractNo, contract] of [[NJHPS, njhps], [RHPS, rhps]]) {
  let srs = 0;
  let shares = 0;
  const rows = db.prepare(
    'SELECT id, beneficiary_name, sr_no, pct_state_share FROM hydro_beneficiary_allocations WHERE contract_id = ?',
  ).all(contract.id);
  for (const r of rows) {
    const wantSr = SERIALS[contractNo][r.beneficiary_name];
    if (wantSr != null && Number(r.sr_no) !== wantSr) {
      srs += 1;
      if (!DRY) db.prepare("UPDATE hydro_beneficiary_allocations SET sr_no = ?, updated_at = datetime('now') WHERE id = ?").run(wantSr, r.id);
    }
    const wantShare = SHARES[contractNo][r.beneficiary_name];
    if (wantShare != null && Number(r.pct_state_share) !== wantShare) {
      shares += 1;
      if (!DRY) db.prepare("UPDATE hydro_beneficiary_allocations SET pct_state_share = ?, updated_at = datetime('now') WHERE id = ?").run(wantShare, r.id);
    }
  }
  if (srs) note(`the sheet serial on ${srs} ${contract.contract_no} allocation row(s)`);
  if (shares) note(`the published state share on ${shares} ${contract.contract_no} allocation row(s)`);
}

// ── 4. the officers at the foot of every sheet ──────────────────────────────
const OFFICERS = [
  { slot: 1, name: 'Mr. Nishant Thakur', designation: 'DEPUTY GENERAL MANAGER', phone: '0177-2660067', mobile: '9418026454' },
  { slot: 2, name: 'Mr. Munish Kumar', designation: 'DEPUTY GENERAL MANAGER', phone: '0177-2660211', mobile: '9418476965' },
  { slot: 3, name: 'Mr. Aman Katoch', designation: 'GENERAL MANAGER', phone: '0177-2660214', mobile: '9418140470' },
];
for (const contract of [njhps, rhps]) {
  let n = 0;
  for (const o of OFFICERS) {
    const held = db.prepare('SELECT name, designation, phone, mobile FROM hydro_station_officers WHERE contract_id = ? AND slot = ?')
      .get(contract.id, o.slot);
    if (held && held.name === o.name && held.designation === o.designation
      && held.phone === o.phone && held.mobile === o.mobile) continue;
    n += 1;
    if (!DRY) {
      db.prepare(`INSERT INTO hydro_station_officers (id, contract_id, slot, name, designation, phone, mobile, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'SHEET_DETAIL')
        ON CONFLICT (contract_id, slot) DO UPDATE SET name = excluded.name, designation = excluded.designation,
          phone = excluded.phone, mobile = excluded.mobile, updated_at = datetime('now')`)
        .run(newId('HSO'), contract.id, o.slot, o.name, o.designation, o.phone, o.mobile);
    }
  }
  if (n) note(`${n} discrepancy contact(s) for ${contract.contract_no}`);
}

// ── 5. the splits only a state's own account states ─────────────────────────
//
// The regional account stops at the state. How Himachal's energy divides
// between GoHP and HPSEBL, and Delhi's between its licensees, is in those
// states' own accounts, and nothing in the regional one reproduces it — on this
// month Delhi's 18.769225 LU divides 87.389 / 12.611 where the capacity
// allocation would divide it 85.995 / 14.005. These are the figures the issued
// bill was raised on, and they are held as ACCOUNT so that no later sync
// replaces them with a derivation that cannot reach them.
const ACCOUNT_ENERGY = [
  {
    contract: RHPS,
    month: '2026-10',
    note: 'Rampur HPS provisional bill, Provisional REA dated 03.11.2026; Himachal and Delhi splits per those states\' own accounts',
    energy: {
      GoHP: 31612854.4,
      HPSEB: 3404253.1,
      'BSES RAJDHANI POWER': 1640217.5,
      'TATA POWER DELHI DISTRIBUTION': 236705.0,
    },
  },
];
for (const row of ACCOUNT_ENERGY) {
  const contract = contractOf(row.contract);
  if (!contract) continue;
  let n = 0;
  for (const [name, kwh] of Object.entries(row.energy)) {
    const held = db.prepare(
      'SELECT scheduled_kwh, source FROM hydro_rea_beneficiary_energy WHERE contract_id = ? AND period_month = ? AND beneficiary_name = ?',
    ).get(contract.id, row.month, name);
    if (held && Number(held.scheduled_kwh) === kwh && held.source === 'ACCOUNT') continue;
    n += 1;
    if (!DRY) {
      db.prepare(`INSERT INTO hydro_rea_beneficiary_energy
        (id, contract_id, period_month, beneficiary_name, scheduled_kwh, source, source_note, created_by)
        VALUES (?, ?, ?, ?, ?, 'ACCOUNT', ?, 'SHEET_DETAIL')
        ON CONFLICT (contract_id, period_month, beneficiary_name) DO UPDATE SET
          scheduled_kwh = excluded.scheduled_kwh, source = 'ACCOUNT',
          source_note = excluded.source_note, updated_at = datetime('now')`)
        .run(newId('HRE'), contract.id, row.month, name, kwh, row.note);
    }
  }
  if (n) note(`${n} party(ies) of ${contract.contract_no} ${row.month} to the energy their own state's account gives them`);
}

console.log(say.length
  ? `\n${say.length} change(s) ${DRY ? 'are needed; nothing was written.' : 'applied.'}`
  : '\nEverything is already as the issued sheets have it — nothing to do.');
