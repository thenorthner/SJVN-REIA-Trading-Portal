/**
 * Put the figures the issued hydro bills were raised on into a database.
 *
 * The code knows how to bill a hydro station; what it cannot know is what CERC
 * approved, what NRPC certified and where each beneficiary's post goes. Those
 * live as data, and a database that has not been given them bills the right
 * arithmetic on the wrong numbers. This puts them in:
 *
 *   - the annual fixed charges for 2026-27, as billed and as revised
 *   - the excess-energy rate both stations print, 1.300
 *   - the allocation sheet for each month, with the column D the sheet prints
 *   - the beta factors NRPC certified
 *   - table D2 of each account, so the energy charge is each beneficiary's own
 *   - the postal block each beneficiary's documents are addressed to
 *
 * Everything is taken from the bills SJVN actually issued, kept as the fixture
 * `tests/fixtures/hydroProductionBills.json`, and everything is idempotent: run
 * it twice and the second run reports nothing to do. It writes to whatever
 * SJVN_DB_PATH points at, so point it at the deployment's database.
 *
 *   SJVN_DB_PATH=/srv/sjvn/platform.db node src/scripts/applyHydroProductionData.mjs
 *
 * Pass --dry to see what it would change without changing it.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db/index.js';
import { newId } from '../util.js';
import { seedNjhpsAllocations } from '../services/hydroStationBill.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY = process.argv.includes('--dry');
const FIXTURE = path.join(__dirname, '../../tests/fixtures/hydroProductionBills.json');

if (!fs.existsSync(FIXTURE)) {
  console.error(`The issued bills' figures are not here: ${FIXTURE}`);
  process.exit(1);
}
const G = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

const NJHPS = 'PPA/SJVN/NJHPS/001';
const RHPS = 'PPA/SJVN/RHPS/001';
const FY = '2026-2027';

const say = [];
// Each line names what the run is about, so it reads the same whether the run
// is writing or only saying what it would write.
const note = (s) => { say.push(s); console.log(`  ${DRY ? 'to do' : 'done'}: ${s}`); };
const contract = (no) => db.prepare('SELECT * FROM contracts WHERE contract_no = ?').get(no);

/** The run only touches a station this database actually carries. */
const stations = [NJHPS, RHPS].map((no) => ({ no, row: contract(no) })).filter((s) => s.row);
if (!stations.length) {
  console.error('Neither Nathpa Jhakri nor Rampur is on this database — nothing to apply.');
  process.exit(1);
}

// ── 1. the tariff for the financial year ────────────────────────────────────
//
// Nathpa Jhakri billed April to August on 1546.9579 crore and was revised to
// 1700.8363 crore by the CERC order of 25.08.2026 in Petition 699/GT/2025 for
// the 2024-29 period. The contract carries the figure the months went out on;
// the year's own row carries the revision, so a month already issued still
// rebuilds on the basis it was issued on.
const TARIFFS = {
  [NJHPS]: {
    contract_afc: 15469579000,
    year_afc: 17008363000,
    order_ref: 'CERC order dated 25.08.2026 in Petition no 699/GT/2025 of NJHPS for the period 2024-29',
  },
  [RHPS]: { contract_afc: 7846038000, year_afc: 7846038000, order_ref: 'CERC tariff order for the period 2024-29' },
};
const EXCESS_RATE = 1.3;

for (const { no, row } of stations) {
  const t = TARIFFS[no];
  if (Number(row.annual_afc) !== t.contract_afc || Number(row.ecr_excess_rate) !== EXCESS_RATE) {
    note(`${no} on the contract — AFC ${t.contract_afc.toLocaleString('en-IN')} and excess rate ${EXCESS_RATE}`);
    if (!DRY) {
      db.prepare("UPDATE contracts SET annual_afc = ?, ecr_excess_rate = ?, updated_at = datetime('now') WHERE id = ?")
        .run(t.contract_afc, EXCESS_RATE, row.id);
    }
  }
  const year = db.prepare('SELECT * FROM hydro_station_tariffs WHERE contract_id = ? AND financial_year = ?').get(row.id, FY);
  if (!year || Number(year.annual_afc) !== t.year_afc || Number(year.ecr_excess_rate) !== EXCESS_RATE) {
    note(`${no} for ${FY} — AFC ${t.year_afc.toLocaleString('en-IN')} and excess rate ${EXCESS_RATE}`);
    if (!DRY) {
      if (year) {
        db.prepare(`UPDATE hydro_station_tariffs SET annual_afc = ?, ecr_excess_rate = ?, order_ref = ?,
          updated_at = datetime('now') WHERE id = ?`).run(t.year_afc, EXCESS_RATE, t.order_ref, year.id);
      } else {
        db.prepare(`INSERT INTO hydro_station_tariffs (id, contract_id, financial_year, annual_afc,
            ecr_excess_rate, napaf_percent, annual_design_energy_mwh, normative_aux, order_ref, updated_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PRODUCTION_DATA')`)
          .run(newId('HST'), row.id, FY, t.year_afc, EXCESS_RATE, row.napaf_percent,
            row.annual_design_energy_mwh, row.normative_aux, t.order_ref);
      }
    }
  }
}

// ── 2. the allocation sheet for each month ──────────────────────────────────
//
// The seed lays down the run of monthly sheets the stations' own bills were
// raised on and skips any month a desk has already entered.
if (!DRY) {
  const added = seedNjhpsAllocations();
  if (added) note(`${added} allocation row(s) laid down across the monthly sheets`);
} else {
  note('any monthly allocation sheet that is missing');
}

// Column D as the sheet prints it. Dividing column C by the retained share
// reproduces it for all but a few discom rows, where the sixth decimal lands
// the other side of a tie — nine rupees of capacity charge on Nathpa Jhakri.
const SHEETS = [
  ...Object.entries(G.njhps_2026_arrear_apr_aug.months).map(([m, x]) => ({
    no: NJHPS, month: m, rows: x.breakup.map((r) => ({ name: r.name, d: r.A, kwh: r.C })),
  })),
  { no: NJHPS, month: '2026-09', rows: G.njhps_2026_09_provisional.breakup.map((r) => ({ name: r.name, d: r.A, kwh: r.D })) },
  { no: RHPS, month: '2026-09', rows: G.rhps_2026_09_beta_revision.breakup.map((r) => ({ name: r.name, d: r.A, kwh: r.D })) },
];

let dSet = 0;
for (const s of SHEETS) {
  const row = contract(s.no);
  if (!row) continue;
  for (const r of s.rows) {
    const held = db.prepare(`SELECT id, pct_proportionate FROM hydro_beneficiary_allocations
      WHERE contract_id = ? AND beneficiary_name = ? AND effective_from = ? AND is_active = 1`)
      .get(row.id, r.name, `${s.month}-01`);
    if (!held || Number(held.pct_proportionate) === r.d) continue;
    dSet += 1;
    if (!DRY) {
      db.prepare("UPDATE hydro_beneficiary_allocations SET pct_proportionate = ?, updated_at = datetime('now') WHERE id = ?")
        .run(r.d, held.id);
    }
  }
}
if (dSet) note(`the printed column D on ${dSet} allocation row(s)`);

// ── 3. the beta factors NRPC certified ──────────────────────────────────────
const BETAS = [
  { no: NJHPS, month: '2026-05', beta: 1.0, on: '2026-06-19', note: 'NRPC Average Monthly Frequency Response Performance — May 2026' },
  { no: NJHPS, month: '2026-06', beta: 0.6, on: '2026-07-01', note: 'Revised REA dated 01.07.2026' },
  { no: NJHPS, month: '2026-07', beta: 0.33, on: '2026-08-03', note: 'REA Amendment dated 03.08.2026' },
  { no: RHPS, month: '2026-09', beta: 1.0, on: '2026-10-19', note: 'Revised REA dated 19.10.2026' },
];
let betaSet = 0;
for (const b of BETAS) {
  const row = contract(b.no);
  if (!row) continue;
  const held = db.prepare('SELECT id, beta_value FROM station_beta WHERE contract_id = ? AND period_month = ?').get(row.id, b.month);
  if (held && Number(held.beta_value) === b.beta) continue;
  betaSet += 1;
  if (!DRY) {
    const code = b.no.includes('NJHPS') ? 'NJHPS' : 'RHPS';
    if (held) db.prepare("UPDATE station_beta SET beta_value = ?, certified_on = ?, notes = ?, updated_at = datetime('now') WHERE id = ?").run(b.beta, b.on, b.note, held.id);
    else {
      db.prepare(`INSERT INTO station_beta (id, contract_id, period_month, beta_value, station_code,
          station_name, source, certified_on, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, 'NRPC', ?, ?, 'PRODUCTION_DATA')`)
        .run(`BETA-${code}-${b.month}`, row.id, b.month, b.beta, code,
          code === 'NJHPS' ? 'NATHPA JHAKRI' : 'RAMPUR', b.on, b.note);
    }
  }
}
if (betaSet) note(`${betaSet} certified beta factor(s)`);

// ── 4. table D2 of each account ─────────────────────────────────────────────
let d2 = 0;
for (const s of SHEETS) {
  const row = contract(s.no);
  if (!row) continue;
  for (const r of s.rows) {
    const held = db.prepare('SELECT id, scheduled_kwh FROM hydro_rea_beneficiary_energy WHERE contract_id = ? AND period_month = ? AND beneficiary_name = ?')
      .get(row.id, s.month, r.name);
    if (held && Number(held.scheduled_kwh) === r.kwh) continue;
    d2 += 1;
    if (!DRY) {
      db.prepare(`INSERT INTO hydro_rea_beneficiary_energy (id, contract_id, period_month,
          beneficiary_name, scheduled_kwh, source_note, created_by)
        VALUES (?, ?, ?, ?, ?, ?, 'PRODUCTION_DATA')
        ON CONFLICT (contract_id, period_month, beneficiary_name)
        DO UPDATE SET scheduled_kwh = excluded.scheduled_kwh, updated_at = datetime('now')`)
        .run(newId('HRE'), row.id, s.month, r.name, r.kwh, `REA for ${s.month}, Table D2`);
    }
  }
}
if (d2) note(`the account's own energy for ${d2} beneficiary-month(s)`);

// ── 5. where each beneficiary's post goes ───────────────────────────────────
//
// The sixteen invoices of 11.09.2026 carry the block each beneficiary is
// addressed by, in the order the breakup prints them.
const ADDRESS_ORDER = ['CHANDIGARH', 'TPDDL', 'BSES RAJDHANI POWER', 'BSES YAMUNA POWER', 'GoHP',
  'HPSEB', 'HARYANA', 'J & K', 'PUNJAB', 'MPPMCL', 'AJMER VVNL', 'JAIPUR VVNL', 'JODHPUR VVNL',
  'UTTARAKHAND', 'UTTAR PRADESH', 'NDMC'];
const key = (n) => String(n || '').trim().toUpperCase();
let addr = 0;
ADDRESS_ORDER.forEach((name, i) => {
  const block = G.njhps_individual_additional_claims[i]?.address?.join('\n');
  if (!block) return;
  const held = db.prepare('SELECT beneficiary_key, email, address_block FROM hydro_beneficiary_contacts WHERE beneficiary_key = ?').get(key(name));
  if (held && String(held.address_block || '') === block) return;
  addr += 1;
  if (!DRY) {
    db.prepare(`INSERT INTO hydro_beneficiary_contacts (beneficiary_key, beneficiary_name, email, address_block, updated_by)
      VALUES (?, ?, ?, ?, 'PRODUCTION_DATA')
      ON CONFLICT (beneficiary_key) DO UPDATE SET address_block = excluded.address_block,
        beneficiary_name = excluded.beneficiary_name, updated_at = datetime('now')`)
      .run(key(name), name, held?.email || '', block);
  }
});
if (addr) note(`the postal block for ${addr} beneficiary(ies)`);

console.log(say.length
  ? `\n${say.length} change(s) ${DRY ? 'are needed; nothing was written.' : 'applied.'}`
  : '\nEverything is already as the issued bills have it — nothing to do.');
