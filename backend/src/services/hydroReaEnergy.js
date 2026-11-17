/**
 * Table D2 of the Regional Energy Account: what each beneficiary was actually
 * scheduled for the month.
 *
 * The energy charge on a hydro bill is each beneficiary's OWN scheduled energy
 * at the station's rate, not the station's energy divided by the allocation
 * percentages. The two are close but they are not the same figure, because the
 * percentages are a weighted average over the month while the energy was
 * scheduled block by block: on the October 2026 account Punjab's share of
 * Nathpa Jhakri's energy comes to 11.519580% against the 11.519872% Table C1
 * gives it, which is about seventeen hundred rupees of energy charge on that one
 * line. So the account's own column is what the bill is raised on, kept per
 * month, and the percentage split is only the fallback for a month whose account
 * has not been read yet.
 *
 * The account states the energy by state. A bill is raised on the parties inside
 * those states — Delhi through its licensees, Rajasthan through its discoms,
 * Himachal through GoHP and HPSEBL — so a state's energy is divided among its
 * own parties here exactly as the allocation sheet divides that state's
 * percentage, which is the only division either document recognises.
 */
import db from '../db/index.js';
import { newId } from '../util.js';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** kWh is carried to the tenth the account states. */
const kwh = (v) => Math.round(num(v) * 10) / 10;

/** A lakh unit is a hundred thousand kWh. */
export const LU_TO_KWH = 100000;

/**
 * The month's table D2 for a station, as held. Null when the month has none, so
 * the caller falls back to the percentage split as it did before this was kept.
 */
export function reaBeneficiaryEnergy(contractId, month) {
  const rows = db.prepare(`
    SELECT beneficiary_name, scheduled_kwh FROM hydro_rea_beneficiary_energy
    WHERE contract_id = ? AND period_month = ?
  `).all(contractId, month);
  if (!rows.length) return null;
  return Object.fromEntries(rows.map((r) => [r.beneficiary_name, num(r.scheduled_kwh)]));
}

/**
 * Keep the month's table D2, so every later draft of the month — a revision, a
 * final, the rebuild an arrear works from — bills the energy the month was
 * billed on rather than falling back to a percentage split.
 */
export function saveReaBeneficiaryEnergy(contractId, month, energy, { sourceNote = null, actor = null } = {}) {
  if (!energy || typeof energy !== 'object') return 0;
  const names = Object.keys(energy).filter((n) => Number.isFinite(Number(energy[n])));
  if (!names.length) return 0;
  const up = db.prepare(`
    INSERT INTO hydro_rea_beneficiary_energy
      (id, contract_id, period_month, beneficiary_name, scheduled_kwh, source_note, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (contract_id, period_month, beneficiary_name)
    DO UPDATE SET scheduled_kwh = excluded.scheduled_kwh, source_note = excluded.source_note,
      updated_at = datetime('now')
  `);
  const tx = db.transaction(() => {
    for (const n of names) up.run(newId('HRE'), contractId, month, n, num(energy[n]), sourceNote, actor);
  });
  tx();
  return names.length;
}

/**
 * Divide a total among weights so the parts add back to it exactly.
 *
 * The remainder of a tenth of a kWh goes on the largest share: the account
 * states a state's energy and the bill has to account for all of it.
 */
function split(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return weights.map(() => 0);
  const parts = weights.map((w) => kwh((num(total) * w) / sum));
  const residue = kwh(num(total) - parts.reduce((a, b) => a + b, 0));
  if (residue !== 0) {
    let big = 0;
    for (let i = 1; i < weights.length; i += 1) if (weights[i] > weights[big]) big = i;
    parts[big] = kwh(parts[big] + residue);
  }
  return parts;
}

/**
 * The account's state-wise energy, turned into the per-beneficiary kWh a bill
 * is raised on.
 *
 * `scheduledLu` is the account's own column, by state, in lakh units.
 * `sheetRows` is the allocation sheet in force for the month, each row carrying
 * `beneficiary_name`, its state, `pct_excl_free` and whether it is the home
 * state's own row.
 *
 * The home state's free power is a line of the account in its own right and is
 * billed to nobody, so it is left out: what is divided is the state's own
 * entitlement, between the home state's equity share and the state utility.
 * Everything is divided on column C — the allocation net of free power — which
 * for every state but the home state is the same as column B.
 */
export function beneficiaryEnergyFromAccount(sheetRows, scheduledLu, {
  stateOf, homeState = 'HIMACHAL PRADESH',
} = {}) {
  if (!scheduledLu || typeof scheduledLu !== 'object') return { energy: null, problems: ['the account states no energy by state'] };
  const problems = [];
  const energy = {};

  // The account names the free power after the station ("GOHP NJHEP", "GOHP
  // RAMPUR"); it is the home state's free energy, which no beneficiary is
  // billed for, and it is already inside the station's total.
  const states = Object.entries(scheduledLu)
    .filter(([name]) => !/^GOHP\b/i.test(String(name)))
    .map(([name, lu]) => [String(name).toUpperCase(), num(lu) * LU_TO_KWH]);

  const rows = sheetRows.map((r) => ({
    name: r.beneficiary_name,
    state: String((stateOf ? stateOf(r) : r.parent_state || r.beneficiary_name) || '').toUpperCase(),
    weight: num(r.pct_excl_free ?? r.pct_rea),
    home: Number(r.is_home_state) === 1,
  }));

  for (const [state, kWh] of states) {
    const members = rows.filter((r) => r.state === state);
    if (!members.length) {
      problems.push(`the account schedules ${(kWh / 1e6).toFixed(3)} MU to ${state}, which no party on the sheet is billed for`);
      continue;
    }
    if (members.length === 1) { energy[members[0].name] = kwh(kWh); continue; }
    const parts = split(kWh, members.map((m) => m.weight));
    members.forEach((m, i) => { energy[m.name] = parts[i]; });
  }

  for (const r of rows) {
    if (energy[r.name] == null) {
      problems.push(`${r.name} is on the sheet but the account schedules it no energy`);
      energy[r.name] = 0;
    }
  }
  // The home state's own row carries its equity share of the energy and not its
  // free power, which is why the columns add to the saleable energy and not to
  // the station's whole schedule.
  return { energy, problems, homeState };
}
