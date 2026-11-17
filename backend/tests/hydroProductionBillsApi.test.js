import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { makeUser } from './helpers/reia.js';
import { signToken } from '../src/middleware/auth.js';
import { seedNjhpsAllocations } from '../src/services/hydroStationBill.js';

// Billing a month end to end, through the API, against the bills SJVN actually
// issued for September 2026 and for the arrear pack of April to August.
//
// The engine is checked figure by figure in hydroProductionBills.test.js. This
// suite exists because two defects got past that one: the engine was fed the
// account's own per-beneficiary energy while the API derived it from the
// allocation percentages instead, and the share of a total was divided by the
// float sum of the percentages (100.00000000000001) rather than by a hundred,
// which turned a share of exactly half a rupee into one a hair under. Neither
// shows up until a bill is drafted the way the desk drafts it.
const GOLD = JSON.parse(fs.readFileSync(
  path.join(import.meta.dirname, 'fixtures/hydroProductionBills.json'), 'utf8',
));

const NJHPS = 'PPA/SJVN/NJHPS/001';
const RHPS = 'PPA/SJVN/RHPS/001';

let token;
let snapshot = [];
const RESTORE = ['annual_afc', 'ecr_excess_rate', 'annual_design_energy_mwh', 'normative_aux',
  'free_energy_home_state', 'napaf_percent', 'capacity_mw', 'capacity_charges_total'];

const contractId = (no) => db.prepare('SELECT id FROM contracts WHERE contract_no = ?').get(no).id;

/** The month's account: the station's energy, its free power and its PAFM. */
function putAccount(no, month, { e1, e2, pafm }) {
  const id = contractId(no);
  db.prepare('DELETE FROM energy_data WHERE contract_id = ? AND period_month = ?').run(id, month);
  db.prepare(`
    INSERT INTO energy_data (id, contract_id, period_month, data_type, source, energy_mwh,
      free_energy_mwh, availability_percent, status)
    VALUES (?, ?, ?, 'FINAL', 'REA', ?, ?, ?, 'VALIDATED')
  `).run(`ED-${no.slice(-8)}-${month}`, id, month, e1 / 1000, e2 / 1000, pafm);
}

/** Table D2 of the account: what each beneficiary was scheduled. */
function putTableD2(no, month, rows) {
  const id = contractId(no);
  db.prepare('DELETE FROM hydro_rea_beneficiary_energy WHERE contract_id = ? AND period_month = ?')
    .run(id, month);
  const ins = db.prepare(`
    INSERT INTO hydro_rea_beneficiary_energy
      (id, contract_id, period_month, beneficiary_name, scheduled_kwh, source_note)
    VALUES (?, ?, ?, ?, ?, 'REA Table D2')
  `);
  rows.forEach((r, i) => ins.run(`HRE-${no.slice(-8)}-${month}-${i}`, id, month, r.name, r.kwh));
}

/** The financial year's AFC, as the CERC order sets it. */
function putYearTariff(no, fy, { afc, excess = 1.3 }) {
  const id = contractId(no);
  db.prepare('DELETE FROM hydro_station_tariffs WHERE contract_id = ? AND financial_year = ?').run(id, fy);
  const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(id);
  db.prepare(`
    INSERT INTO hydro_station_tariffs (id, contract_id, financial_year, annual_afc, ecr_excess_rate,
      napaf_percent, annual_design_energy_mwh, normative_aux, order_ref, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'TEST')
  `).run(`HST-${no.slice(-8)}-${fy}`, id, fy, afc, excess, c.napaf_percent,
    c.annual_design_energy_mwh, c.normative_aux,
    'CERC order dated 25.08.2026 in Petition no 699/GT/2025');
}

const preview = (no, month, body = {}) => request(app)
  .post('/api/hydro-billing/preview')
  .set('Authorization', `Bearer ${token}`)
  .send({ contract_id: contractId(no), billing_month: month, ...body });

beforeAll(() => {
  token = signToken(makeUser('COMMERCIAL_ADMIN', { email: 'hydro.production.api@example.com' }));
  snapshot = [NJHPS, RHPS].map((no) => db.prepare('SELECT * FROM contracts WHERE contract_no = ?').get(no))
    .filter(Boolean);
  seedNjhpsAllocations();
});

afterAll(() => {
  const sets = RESTORE.map((c) => `${c} = ?`).join(', ');
  const stmt = db.prepare(`UPDATE contracts SET ${sets} WHERE id = ?`);
  for (const row of snapshot) stmt.run(...RESTORE.map((c) => row[c]), row.id);
});

describe('the September 2026 bills, drafted through the API', () => {
  it('reproduces the NJHPS provisional bill to the rupee, line by line', async () => {
    const want = GOLD.njhps_2026_09_provisional;
    putYearTariff(NJHPS, '2026-2027', { afc: want.station.A1 });
    putAccount(NJHPS, '2026-09', { e1: want.station.E1, e2: want.station.E2, pafm: want.station.C1 });
    putTableD2(NJHPS, '2026-09', want.breakup.map((r) => ({ name: r.name, kwh: r.D })));
    // April to August of the account, so the year's cumulative rows are the
    // bill's own: E4 is 4,65,19,58,200 kWh and not only September's.
    for (const [m, x] of Object.entries(GOLD.njhps_2026_arrear_apr_aug.months)) {
      putAccount(NJHPS, m, { e1: x.station.B.E1, e2: x.station.B.E2, pafm: x.station.B.C1 });
    }

    const res = await preview(NJHPS, '2026-09', { nrldc_total_fee: want.nrldc.total });
    expect(res.status, JSON.stringify(res.body).slice(0, 500)).toBe(200);
    const b = res.body.bill;

    expect(b.a12_ecr).toBe(want.station.A12);
    expect(b.a13_ecr_excess).toBe(want.station.A13);
    expect(b.a5_ex_bus_design_energy_mwh).toBeCloseTo(want.station.A5, 3);
    expect(b.a6_ex_bus_saleable_design_energy_mwh).toBeCloseTo(want.station.A6, 3);
    expect(b.c1_pafm_pct).toBe(want.station.C1);
    expect(b.c2_capacity_charge).toBe(want.station.C2);
    expect(b.c5_total_capacity_charge).toBe(want.station.C5);
    expect(b.e3_saleable_scheduled_kwh).toBe(want.station.E3);
    expect(b.e4_cum_scheduled_kwh).toBe(want.station.E4);
    expect(b.e5_cum_free_power_kwh).toBe(want.station.E5);
    expect(b.e6_cum_saleable_kwh).toBe(want.station.E6);
    expect(b.e7_excess_kwh).toBe(want.station.E7);
    expect(b.e8_upto_design_kwh).toBe(want.station.E8);
    expect(b.ee1_energy_charge).toBe(want.station.EE1);
    expect(b.ee2_excess_energy_charge).toBe(want.station.EE2);
    expect(b.total_charges).toBe(want.station.TOTAL);

    const lines = res.body.lines;
    expect(lines.map((l) => l.beneficiary_name).sort())
      .toEqual(want.breakup.map((r) => r.name).sort());
    for (const g of want.breakup) {
      const l = lines.find((x) => x.beneficiary_name === g.name);
      expect(l.pct_proportionate, `${g.name} column D`).toBe(g.A);
      expect(l.capacity_charge, `${g.name} capacity charge`).toBe(g.B);
      expect(l.saleable_energy_kwh, `${g.name} scheduled energy`).toBe(g.D);
      expect(l.energy_charge_total, `${g.name} energy charge`).toBe(g.F);
      expect(l.total_charges, `${g.name} total`).toBe(g.B + g.F);
    }
    // The columns add back to the station's own figures, with the residue on the
    // row the sheet balances on.
    expect(lines.reduce((a, l) => a + l.capacity_charge, 0)).toBe(want.station.C5);
    expect(lines.reduce((a, l) => a + l.energy_charge_total, 0)).toBe(want.station.EE1);

    for (const g of want.nrldc.rows) {
      const l = lines.find((x) => x.beneficiary_name === g.name);
      expect(l.pct_rea, `${g.name} column B`).toBe(g.pct);
      expect(l.nrldc_fee, `${g.name} NRLDC fee`).toBe(g.amount);
    }
    expect(lines.reduce((a, l) => a + l.nrldc_fee, 0)).toBe(want.nrldc.total);
  });

  it('reproduces the RHPS bill on both bases, before and after the beta incentive', async () => {
    const { A, B } = GOLD.rhps_2026_09_beta_revision.station;
    putYearTariff(RHPS, '2026-2027', { afc: A.A1 });
    putAccount(RHPS, '2026-09', { e1: A.E1, e2: A.E2, pafm: A.C1 });
    putTableD2(RHPS, '2026-09', GOLD.rhps_2026_09_beta_revision.breakup
      .map((r) => ({ name: r.name, kwh: r.D })));
    db.prepare('DELETE FROM station_beta WHERE contract_id = ? AND period_month = ?')
      .run(contractId(RHPS), '2026-09');

    // Before NRPC certifies beta there is no incentive, and the bill is column A.
    const before = await preview(RHPS, '2026-09', { nrldc_total_fee: 284780 });
    expect(before.status, JSON.stringify(before.body).slice(0, 400)).toBe(200);
    expect(before.body.bill.c2_capacity_charge).toBe(A.C2);
    expect(before.body.bill.c4_beta_incentive).toBe(0);
    expect(before.body.bill.ee1_energy_charge).toBe(A.EE1);
    expect(before.body.bill.total_charges).toBe(A.TOTAL);

    // Certified at 1.00, the incentive is 98,07,548 and the bill is column B;
    // the difference is column C of the revision sheet, the incentive alone.
    const after = await preview(RHPS, '2026-09', { nrldc_total_fee: 284780, beta_value: 1 });
    expect(after.status, JSON.stringify(after.body).slice(0, 400)).toBe(200);
    expect(after.body.bill.c3_beta_factor).toBe(1);
    expect(after.body.bill.c4_beta_incentive).toBe(B.C4);
    expect(after.body.bill.c5_total_capacity_charge).toBe(B.C5);
    expect(after.body.bill.total_charges).toBe(B.TOTAL);
    expect(after.body.bill.total_charges - before.body.bill.total_charges)
      .toBe(GOLD.rhps_2026_09_beta_revision.station.C.TOTAL);
  });
});

describe('the arrear pack of April to August 2026', () => {
  const OLD_AFC = 15469579000;
  const NEW_AFC = 17008363000;
  const months = Object.keys(GOLD.njhps_2026_arrear_apr_aug.months).sort();

  beforeAll(() => {
    for (const [m, x] of Object.entries(GOLD.njhps_2026_arrear_apr_aug.months)) {
      putAccount(NJHPS, m, { e1: x.station.B.E1, e2: x.station.B.E2, pafm: x.station.B.C1 });
      putTableD2(NJHPS, m, x.breakup.map((r) => ({ name: r.name, kwh: r.C })));
    }
  });

  it.each(months)('bills %s on the AFC the month was first billed on', async (month) => {
    const want = GOLD.njhps_2026_arrear_apr_aug.months[month].station.A;
    putYearTariff(NJHPS, '2026-2027', { afc: OLD_AFC });
    const fee = GOLD.njhps_2026_arrear_apr_aug.months[month].nrldc.total[1];
    const res = await preview(NJHPS, month, { nrldc_total_fee: fee, beta_value: want.C3 });
    expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(200);
    expect(res.body.bill.a1_afc).toBe(OLD_AFC);
    expect(res.body.bill.c4_beta_incentive).toBe(want.C4);
    expect(res.body.bill.c5_total_capacity_charge).toBe(want.C5);
    expect(res.body.bill.a12_ecr).toBe(want.A12);
    expect(res.body.bill.c2_capacity_charge).toBe(want.C2);
    expect(res.body.bill.ee1_energy_charge).toBe(want.EE1);
    expect(res.body.bill.total_charges).toBe(want.TOTAL);
    for (const g of GOLD.njhps_2026_arrear_apr_aug.months[month].breakup) {
      const l = res.body.lines.find((x) => x.beneficiary_name === g.name);
      expect(l.capacity_charge, `${g.name} capacity`).toBe(g.E);
      expect(l.energy_charge_total, `${g.name} energy`).toBe(g.F);
    }
  });

  it.each(months)('restates %s on the AFC the CERC order approved', async (month) => {
    const want = GOLD.njhps_2026_arrear_apr_aug.months[month].station.B;
    putYearTariff(NJHPS, '2026-2027', { afc: NEW_AFC });
    const fee = GOLD.njhps_2026_arrear_apr_aug.months[month].nrldc.total[1];
    const res = await preview(NJHPS, month, { nrldc_total_fee: fee, beta_value: want.C3 });
    expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(200);
    expect(res.body.bill.a12_ecr).toBe(want.A12);
    expect(res.body.bill.c4_beta_incentive).toBe(want.C4);
    expect(res.body.bill.c5_total_capacity_charge).toBe(want.C5);
    expect(res.body.bill.c2_capacity_charge).toBe(want.C2);
    expect(res.body.bill.ee1_energy_charge).toBe(want.EE1);
    expect(res.body.bill.total_charges).toBe(want.TOTAL);
    for (const g of GOLD.njhps_2026_arrear_apr_aug.months[month].breakup) {
      const l = res.body.lines.find((x) => x.beneficiary_name === g.name);
      expect(l.capacity_charge, `${g.name} capacity`).toBe(g.I);
      expect(l.energy_charge_total, `${g.name} energy`).toBe(g.J);
      // The differential the pack prints is the difference of the two bases.
      expect(g.I - g.E, `${g.name} capacity differential`).toBe(g.M);
      expect(g.J - g.F, `${g.name} energy differential`).toBe(g.N);
    }
  });

  it('comes to the differential the pack carries for the year', () => {
    const summary = GOLD.njhps_2026_arrear_apr_aug.summaries[0];
    for (const row of summary.rows) {
      const perMonth = months.map((m) => GOLD.njhps_2026_arrear_apr_aug.months[m].breakup
        .find((b) => b.name === row.name)?.O ?? 0);
      expect(perMonth, `${row.name} month by month`).toEqual(row.months.slice(0, months.length));
      expect(perMonth.reduce((a, b) => a + b, 0), `${row.name} year`).toBe(row.total);
    }
  });
});
