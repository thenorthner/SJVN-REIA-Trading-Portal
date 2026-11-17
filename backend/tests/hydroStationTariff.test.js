import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { tokenFor, auth } from './helpers/reia.js';
import { seedNjhpsAllocations } from '../src/services/hydroStationBill.js';

// A station's Annual Fixed Charges are approved by CERC year by year and get
// revised after bills have gone out on the earlier figure. NJHPS billed April
// to August 2026 on 1546.9579 crore, an energy charge rate of 1.345; the CERC
// order of 25.08.2026 in Petition 699/GT/2025 raised it to 1700.8363 crore,
// which makes the rate 1.479. Both figures are off the station's own bills —
// the Apr–Aug arrear pack prints them side by side, as billed against revised.

const COLS = ['annual_afc', 'annual_design_energy_mwh', 'normative_aux', 'free_energy_home_state',
  'napaf_percent', 'capacity_mw', 'capacity_charges_total', 'ecr_excess_rate'];
let snapshot;
let contract;
let reia;
let viewer;

// September 2026 as NRPC's provisional REA accounts it, with April–August carried.
const SEPTEMBER = {
  billing_month: '2026-09', ex_bus_scheduled_kwh: 877806250, free_power_kwh: 105336410,
  pafm_percent: 110, prior_scheduled_kwh: 3774151950, prior_free_kwh: 452897725,
};

function clean() {
  for (const t of ['hydro_station_tariffs', 'hydro_bill_approvals', 'hydro_bill_lines', 'hydro_station_bills', 'hydro_beneficiary_allocations']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
}

beforeAll(() => { snapshot = db.prepare(`SELECT * FROM contracts WHERE contract_no = 'PPA/SJVN/NJHPS/001'`).get(); });
afterAll(() => {
  clean();
  db.prepare(`UPDATE contracts SET ${COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
    .run(...COLS.map((c) => snapshot[c]), snapshot.id);
});

beforeEach(() => {
  clean();
  seedNjhpsAllocations();
  // clean() clears hydro_station_tariffs, so the station starts each test on
  // the contract's own basis: the 1546.9579 crore it billed Apr–Aug 2026 on.
  // ecr_excess_rate is nulled so A13 falls to the 1.300 both stations print.
  db.prepare(`
    UPDATE contracts SET annual_afc = 15469579000, annual_design_energy_mwh = 6612000, normative_aux = 1.2,
      free_energy_home_state = 12, napaf_percent = 87, capacity_mw = 1500, ecr_excess_rate = NULL
    WHERE contract_no = 'PPA/SJVN/NJHPS/001'
  `).run();
  contract = db.prepare(`SELECT * FROM contracts WHERE contract_no = 'PPA/SJVN/NJHPS/001'`).get();
  reia = tokenFor('COMMERCIAL_ADMIN');
  viewer = tokenFor('MANAGEMENT');
});

const post = (url, token, body) => request(app).post(url).set(auth(token)).send(body);
const get = (url, token) => request(app).get(url).set(auth(token));
const setYear = (body, token = reia) => post('/api/hydro-billing/tariffs', token, { contract_id: contract.id, financial_year: '2026-2027', ...body });

describe('a station\'s tariff for a financial year', () => {
  it('bills September 2026 on the revised AFC: rate 1.479, total Rs 202.62 crore', async () => {
    // On the as-billed basis: ECR 1.345, capacity 803,804,294 (C2 raw
    // 803,804,293.81) and energy 1,038,971,935 (772,469,840 kWh × 1.345).
    // A13 is 1.300 with nothing on the contract or the year, which is what
    // both stations print.
    const before = await post('/api/hydro-billing/preview', viewer, { contract_id: contract.id, ...SEPTEMBER });
    expect(before.body.bill.a12_ecr).toBe(1.345);
    expect(before.body.bill.a13_ecr_excess).toBe(1.3);
    expect(before.body.bill.total_charges).toBe(1842776229);

    // The year is given 1.301 for A13 — not a figure off any bill — so the
    // assertion below proves the preview reads the year's own rate rather than
    // merely agreeing with the 1.300 backstop. September passes no energy
    // beyond the design energy, so A13 moves no money either way.
    const set = await setYear({ annual_afc: 17008363000, ecr_excess_rate: 1.301, order_ref: 'CERC order dated 25.08.2026 in Petition 699/GT/2025' });
    expect(set.status).toBe(200);

    // The printed provisional bill for September 2026: capacity 883,760,005
    // (raw 883,760,004.72), energy 1,142,482,893 (raw 1,142,482,893.36),
    // Rs 2,026,242,898 in all. Money on a hydro bill is whole rupees, so the
    // raw paise are rounded away and the beneficiary lines add back exactly —
    // the residue sits on the J & K row.
    const r = await post('/api/hydro-billing/preview', viewer, { contract_id: contract.id, ...SEPTEMBER });
    expect(r.body.bill).toMatchObject({
      a1_afc: 17008363000,
      a12_ecr: 1.479,
      a13_ecr_excess: 1.301,
      c5_total_capacity_charge: 883760005,
      ee1_energy_charge: 1142482893,
      total_charges: 2026242898,
    });
    const sum = r.body.lines.reduce((a, l) => a + l.total_charges, 0);
    expect(sum).toBe(2026242898);
  });

  it('leaves another financial year on the contract\'s own figures', async () => {
    await setYear({ annual_afc: 17008363000 });
    // The master is seeded as the run of monthly sheets the station's own bills
    // were raised on, one per month of 2026-27. March 2026 has no sheet of its
    // own, so give it one: keep April's and backdate it, rather than backdating
    // all six months at once, which would have six sheets in force and total
    // 600%.
    db.prepare(`DELETE FROM hydro_beneficiary_allocations WHERE effective_from <> '2026-04-01'`).run();
    db.prepare(`UPDATE hydro_beneficiary_allocations SET effective_from = '2025-04-01', effective_to = NULL`).run();
    const march = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, ...SEPTEMBER, billing_month: '2026-03', prior_scheduled_kwh: 0, prior_free_kwh: 0,
    });
    expect(march.status, JSON.stringify(march.body)).toBe(200);
    expect(march.body.bill.financial_year).toBe('2025-2026');
    // 2026-2027 is the only year on file, so March falls back to the contract.
    expect(march.body.bill.a1_afc).toBe(15469579000);
  });

  it('says which bills of the year were raised on the earlier figure', async () => {
    const june = await post('/api/hydro-billing', reia, {
      contract_id: contract.id, billing_month: '2026-06', ex_bus_scheduled_kwh: 731158750, free_power_kwh: 87739035,
      pafm_percent: 109.667, prior_scheduled_kwh: 714468750, prior_free_kwh: 85736250,
    });
    const set = await setYear({ annual_afc: 17008363000 });
    expect(set.body.bills_on_other_figures).toEqual([
      { bill_no: june.body.bill_no, billing_month: '2026-06', status: 'DRAFT', a1_afc: 15469579000 },
    ]);
    // The bill already raised is not restated by the change — it stays on the
    // basis it was billed on, which is what the arrear pack reconciles against.
    const stored = await get(`/api/hydro-billing/${june.body.id}`, viewer);
    expect(stored.body.a1_afc).toBe(15469579000);
  });

  it('replaces the year\'s figure when set again, and lists the years on file', async () => {
    await setYear({ annual_afc: 15469579000 });
    await setYear({ annual_afc: 17008363000, order_ref: 'revised' });
    const list = await get(`/api/hydro-billing/tariffs?contract_id=${contract.id}`, viewer);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ financial_year: '2026-2027', annual_afc: 17008363000, order_ref: 'revised' });
  });

  it('refuses an AFC typed in crore, a malformed year, and a read-only role', async () => {
    expect((await setYear({ annual_afc: 1700.8363 })).body.error).toMatch(/rupees, not crore/);
    expect((await post('/api/hydro-billing/tariffs', reia, { contract_id: contract.id, financial_year: '2026-27', annual_afc: 17008363000 })).status).toBe(400);
    expect((await setYear({ annual_afc: 17008363000 }, viewer)).status).toBe(403);
  });
});

describe('plant availability', () => {
  it('is paid for up to 110% and no further', async () => {
    const at110 = await post('/api/hydro-billing/preview', viewer, { contract_id: contract.id, ...SEPTEMBER, pafm_percent: 110 });
    const at115 = await post('/api/hydro-billing/preview', viewer, { contract_id: contract.id, ...SEPTEMBER, pafm_percent: 115 });
    expect(at115.body.bill.c1_pafm_pct).toBe(110);
    expect(at115.body.bill.c2_capacity_charge).toBe(at110.body.bill.c2_capacity_charge);
  });
});
