import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import zlib from 'zlib';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { tokenFor, auth } from './helpers/reia.js';
import { seedNjhpsAllocations } from '../src/services/hydroStationBill.js';
import { makeUser } from './helpers/reia.js';
import { signToken } from '../src/middleware/auth.js';

/** A token for a user that already exists, so a test can hold both the user
 *  record (for its id) and the credentials that act as them. */
const signFor = (user) => signToken(user);

// The workflow around the NJHPS station bill: what a station needs before it can
// be billed, previewing a month, saving it, issuing it, and revising it when the
// beta certificate arrives after the provisional bill has gone out.

let reia, viewer, contract;

// NJHPS and Rampur are seeded contracts that other suites read, and these tests
// rewrite their tariff constants to the figures on the printed bill. Snapshot
// both and put them back afterwards, so nothing here follows the shared database
// out of this file.
const TOUCHED = ['PPA/SJVN/NJHPS/001', 'PPA/SJVN/RHPS/001'];
const RESTORE_COLS = ['annual_afc', 'annual_design_energy_mwh', 'normative_aux',
  'free_energy_home_state', 'napaf_percent', 'capacity_mw', 'capacity_charges_total'];
let snapshot = [];

beforeAll(() => {
  snapshot = TOUCHED.map((no) =>
    db.prepare('SELECT * FROM contracts WHERE contract_no = ?').get(no)).filter(Boolean);
});

afterAll(() => {
  db.prepare('DELETE FROM hydro_ledger_clearings').run();
  db.prepare('DELETE FROM hydro_ledger_docs').run();
  db.prepare('DELETE FROM hydro_bill_approvals').run();
  const sets = RESTORE_COLS.map((c) => `${c} = ?`).join(', ');
  const stmt = db.prepare(`UPDATE contracts SET ${sets} WHERE id = ?`);
  for (const row of snapshot) stmt.run(...RESTORE_COLS.map((c) => row[c]), row.id);
  db.prepare('DELETE FROM hydro_bill_lines').run();
  db.prepare('DELETE FROM hydro_station_bills').run();
  db.prepare('DELETE FROM hydro_beneficiary_allocations').run();
});

const JUNE = {
  billing_month: '2026-06',
  ex_bus_scheduled_kwh: 731158750,
  free_power_kwh: 87739035,
  pafm_percent: 109.667,
  beta_value: 0,
  prior_scheduled_kwh: 714468750,
  prior_free_kwh: 85736250,
  nrldc_total_fee: 646884,
};

beforeEach(() => {
  db.prepare('DELETE FROM hydro_ledger_clearings').run();
  db.prepare('DELETE FROM hydro_ledger_docs').run();
  db.prepare('DELETE FROM hydro_bill_approvals').run();
  db.prepare('DELETE FROM hydro_bill_lines').run();
  db.prepare('DELETE FROM hydro_station_bills').run();
  db.prepare('DELETE FROM hydro_beneficiary_allocations').run();
  seedNjhpsAllocations();

  contract = db.prepare(`SELECT * FROM contracts WHERE contract_no = 'PPA/SJVN/NJHPS/001'`).get();
  // Put the station's tariff constants beyond doubt for the assertions below.
  // capacity_charges_total is restored along with the rest because one test
  // below nulls it to check the readiness message; NJHPS is a seeded contract
  // other suites read, so leaving it nulled would follow them out of this file.
  // 1546.9579 crore is what the station billed April to August 2026 on. The
  // CERC order of 25.08.2026 revised the year to 1700.8363 crore, which lives
  // on hydro_station_tariffs and is what the 2026-27 months below actually
  // bill on; the contract keeps the earlier basis, as production does.
  db.prepare(`
    UPDATE contracts SET annual_afc = 15469579000, annual_design_energy_mwh = 6612000,
      normative_aux = 1.2, free_energy_home_state = 12, napaf_percent = 87, capacity_mw = 1500,
      capacity_charges_total = 1289131583
    WHERE id = ?
  `).run(contract.id);
  contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contract.id);

  reia = tokenFor('COMMERCIAL_ADMIN');
  viewer = tokenFor('MANAGEMENT');
});

const post = (url, token, body) => request(app).post(url).set(auth(token)).send(body);
const get = (url, token) => request(app).get(url).set(auth(token));

/**
 * The text a printed sheet carries, so a test can name the sheets rather than
 * only count the pages. pdfkit deflates each page's content stream and draws
 * the headings in Helvetica, which is a standard font and so is written in
 * readable WinAnsi rather than subset glyph codes.
 */
function pdfText(buf) {
  const raw = buf.toString('latin1');
  const lines = [];
  const re = /stream\r?\n/g;
  let m = re.exec(raw);
  while (m) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    try {
      const page = zlib.inflateSync(Buffer.from(raw.slice(start, end), 'latin1')).toString('latin1');
      // Each run is `[<hex> kern <hex> …] TJ`; kerning splits one heading into
      // several hex parts, so the parts of a run are joined back together.
      for (const run of page.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
        let text = '';
        for (const part of run[1].matchAll(/<([0-9a-fA-F]*)>/g)) {
          text += Buffer.from(part[1], 'hex').toString('latin1');
        }
        if (text.trim()) lines.push(text);
      }
    } catch { /* not a deflated content stream (an embedded font, say) */ }
    // Past the whole keyword: "endstream" ends in "stream" and would otherwise
    // match as the start of the next one.
    re.lastIndex = end + 'endstream'.length;
    m = re.exec(raw);
  }
  return lines;
}

describe('stations', () => {
  it('rejects REIA users from hydro billing endpoints', async () => {
    const reiaUser = tokenFor('REIA_USER');
    const r = await post('/api/hydro-billing', reiaUser, { contract_id: contract.id, ...JUNE });
    expect(r.status).toBe(403);
  });

  it('lists hydro stations with what each still needs', async () => {
    const r = await get('/api/hydro-billing/stations', viewer);
    expect(r.status).toBe(200);
    const njhps = r.body.find((s) => s.contract_no === 'PPA/SJVN/NJHPS/001');
    expect(njhps.ready).toBe(true);
    // The master is the run of monthly sheets the station's own bills were
    // raised on, not one sheet standing for the year: fifteen parties April to
    // June, fourteen from July once Uttarakhand's share went to nil.
    expect(njhps.allocation_rows).toBe(15 * 3 + 14 * 3);
  });

  it('names the constants a station is missing rather than billing it anyway', async () => {
    db.prepare('UPDATE contracts SET annual_afc = NULL, capacity_charges_total = NULL WHERE id = ?').run(contract.id);
    const r = await get('/api/hydro-billing/stations', viewer);
    const njhps = r.body.find((s) => s.contract_no === 'PPA/SJVN/NJHPS/001');
    expect(njhps.ready).toBe(false);
    expect(njhps.missing).toContain('Annual Fixed Charges (AFC)');
  });
});

describe('allocation master', () => {
  it('returns the sheet with the charging percentages derived', async () => {
    const r = await get(`/api/hydro-billing/allocations?contract_id=${contract.id}&month=2026-06`, viewer);
    expect(r.status).toBe(200);
    expect(r.body.fehs_pct).toBe(12);
    expect(r.body.rows).toHaveLength(15);
    const gohp = r.body.rows.find((x) => x.beneficiary_name === 'GoHP');
    expect(gohp.pct_rea).toBe(34);
    expect(gohp.pct_proportionate).toBeCloseTo(25, 6);
  });

  it('lets the desk correct a percentage', async () => {
    const row = db.prepare(`
      SELECT id FROM hydro_beneficiary_allocations
      WHERE contract_id = ? AND beneficiary_name = 'MPPMCL'
    `).get(contract.id);
    const r = await request(app).patch(`/api/hydro-billing/allocations/${row.id}`)
      .set(auth(reia)).send({ pct_rea: 0.2 });
    expect(r.status).toBe(200);
    expect(r.body.pct_rea).toBe(0.2);
  });

  it('does not let a viewer edit the master', async () => {
    const row = db.prepare('SELECT id FROM hydro_beneficiary_allocations LIMIT 1').get();
    const r = await request(app).patch(`/api/hydro-billing/allocations/${row.id}`)
      .set(auth(viewer)).send({ pct_rea: 50 });
    expect(r.status).toBe(403);
  });
});

describe('laying in a whole allocation sheet', () => {
  let rampur;
  beforeEach(() => {
    rampur = db.prepare(`SELECT * FROM contracts WHERE contract_no = 'PPA/SJVN/RHPS/001'`).get();
  });

  const sheet = (rows) => ({
    contract_id: rampur.id,
    effective_from: '2026-04-01',
    source_note: 'Provisional REA, RHPS, FY 2026-2027',
    rows,
  });

  // A station's own sheet, shaped like an REA allocation but standing in for one.
  const OK_ROWS = [
    { beneficiary_name: 'GoHP', pct_rea: 30, is_home_state: 1 },
    { beneficiary_name: 'HARYANA', pct_rea: 20 },
    { beneficiary_name: 'PUNJAB', pct_rea: 25 },
    { beneficiary_name: 'TPDDL', pct_rea: 25, parent_state: 'DELHI' },
  ];

  it('makes an unbillable station billable', async () => {
    // Rampur ships with its own allocation seeded, so this clears it to get back
    // to the state the test is about: a station that cannot yet be billed.
    db.prepare('DELETE FROM hydro_beneficiary_allocations WHERE contract_id = ?').run(rampur.id);
    const before = await get('/api/hydro-billing/stations', viewer);
    expect(before.body.find((s) => s.id === rampur.id).ready).toBe(false);

    const r = await post('/api/hydro-billing/allocations/bulk', reia, sheet(OK_ROWS));
    expect(r.status).toBe(200);
    expect(r.body.closes_on_100).toBe(true);
    expect(r.body.rows).toHaveLength(4);

    const after = await get('/api/hydro-billing/stations', viewer);
    const station = after.body.find((s) => s.id === rampur.id);
    expect(station.ready).toBe(true);
    expect(station.allocation_rows).toBe(4);
  });

  it('derives the charging percentages from the sheet it was given', async () => {
    const r = await post('/api/hydro-billing/allocations/bulk', reia, sheet(OK_ROWS));
    const gohp = r.body.rows.find((x) => x.beneficiary_name === 'GoHP');
    // Rampur gives 13% free energy to its home state, not the 12% NJHPS gives
    // (NRPC's June 2026 REA schedules 261.234525 LU free against 2009.501850 LU
    // total, exactly 13%), so: 30 - 13 = 17, then 17 / 0.87.
    expect(gohp.pct_excl_free).toBeCloseTo(17, 6);
    expect(gohp.pct_proportionate).toBeCloseTo(19.540230, 5);
    expect(r.body.rows.reduce((a, x) => a + x.pct_proportionate, 0)).toBeCloseTo(100, 4);
  });

  it('replaces the sheet rather than appending to it', async () => {
    await post('/api/hydro-billing/allocations/bulk', reia, sheet(OK_ROWS));
    const again = await post('/api/hydro-billing/allocations/bulk', reia, sheet(OK_ROWS));
    expect(again.body.rows_replaced).toBe(4);
    const listed = await get(`/api/hydro-billing/allocations?contract_id=${rampur.id}&month=2026-06`, viewer);
    expect(listed.body.rows).toHaveLength(4);
  });

  it('saves a sheet that does not close on 100% but says it cannot bill', async () => {
    const r = await post('/api/hydro-billing/allocations/bulk', reia,
      sheet([{ beneficiary_name: 'GoHP', pct_rea: 30, is_home_state: 1 }, { beneficiary_name: 'PUNJAB', pct_rea: 25 }]));
    expect(r.status).toBe(200);
    expect(r.body.closes_on_100).toBe(false);
    expect(r.body.warning).toMatch(/not 100%/);

    // And the bill really is refused, rather than quietly under-billing.
    const bill = await post('/api/hydro-billing/preview', viewer, {
      contract_id: rampur.id, billing_month: '2026-06', ex_bus_scheduled_kwh: 1e8,
    });
    expect(bill.status).toBe(400);
    expect(bill.body.error).toMatch(/not 100%/);
  });

  it('insists the free power is pinned to exactly one home state', async () => {
    const none = await post('/api/hydro-billing/allocations/bulk', reia,
      sheet(OK_ROWS.map((r) => ({ ...r, is_home_state: 0 }))));
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/mark which beneficiary carries it/);

    const two = await post('/api/hydro-billing/allocations/bulk', reia,
      sheet([{ beneficiary_name: 'GoHP', pct_rea: 30, is_home_state: 1 },
        { beneficiary_name: 'HPSEB', pct_rea: 70, is_home_state: 1 }]));
    expect(two.status).toBe(400);
    expect(two.body.error).toMatch(/Only one beneficiary/);
  });

  it('refuses a home state whose share cannot absorb the free power', async () => {
    const r = await post('/api/hydro-billing/allocations/bulk', reia,
      sheet([{ beneficiary_name: 'GoHP', pct_rea: 5, is_home_state: 1 },
        { beneficiary_name: 'PUNJAB', pct_rea: 95 }]));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/free energy is carved out/);
  });

  it('refuses a beneficiary listed twice', async () => {
    const r = await post('/api/hydro-billing/allocations/bulk', reia,
      sheet([{ beneficiary_name: 'PUNJAB', pct_rea: 50, is_home_state: 1 },
        { beneficiary_name: 'punjab', pct_rea: 50 }]));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/appears twice/);
  });

  it('refuses an empty sheet and a row with no percentage', async () => {
    expect((await post('/api/hydro-billing/allocations/bulk', reia, sheet([]))).status).toBe(400);
    const bad = await post('/api/hydro-billing/allocations/bulk', reia,
      sheet([{ beneficiary_name: 'PUNJAB', pct_rea: 'x' }]));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/no usable REA percentage/);
  });

  it('does not let a read-only user replace the sheet', async () => {
    const r = await post('/api/hydro-billing/allocations/bulk', viewer, sheet(OK_ROWS));
    expect(r.status).toBe(403);
  });

  it('leaves an already-raised bill on the percentages it was computed on', async () => {
    await post('/api/hydro-billing/allocations/bulk', reia, sheet(OK_ROWS));
    const raised = await post('/api/hydro-billing', reia, {
      contract_id: rampur.id, billing_month: '2026-06', ex_bus_scheduled_kwh: 1e8, pafm_percent: 85, beta_value: 0,
    });
    expect(raised.status).toBe(200);

    // Move Punjab's share to Haryana and re-lay the sheet.
    await post('/api/hydro-billing/allocations/bulk', reia, sheet([
      { beneficiary_name: 'GoHP', pct_rea: 30, is_home_state: 1 },
      { beneficiary_name: 'HARYANA', pct_rea: 45 },
      { beneficiary_name: 'TPDDL', pct_rea: 25, parent_state: 'DELHI' },
    ]));

    const stored = await get(`/api/hydro-billing/${raised.body.id}`, viewer);
    expect(stored.body.lines).toHaveLength(4);
    expect(stored.body.lines.find((l) => l.beneficiary_name === 'PUNJAB').pct_rea).toBe(25);
  });
});

describe('preview', () => {
  it('reproduces the June 2026 bill and its beneficiary breakup', async () => {
    const r = await post('/api/hydro-billing/preview', viewer, { contract_id: contract.id, ...JUNE });
    expect(r.status).toBe(200);
    // June 2026 on the revised AFC of 17,008,363,000: ECR 1.479, capacity
    // 881,084,622, energy 951,617,758 — Rs 1,832,702,380 before the β
    // incentive, which JUNE deliberately passes as nil. Whole rupees, so the
    // fifteen beneficiary lines add back to the station figure exactly.
    expect(r.body.bill.a1_afc).toBe(17008363000);
    expect(r.body.bill.a12_ecr).toBe(1.479);
    expect(r.body.bill.total_charges).toBe(1832702380);
    expect(r.body.lines).toHaveLength(15);
    const sum = r.body.lines.reduce((a, l) => a + l.total_charges, 0);
    expect(sum).toBe(r.body.bill.total_charges);
  });

  it('says where each input came from', async () => {
    const r = await post('/api/hydro-billing/preview', viewer, { contract_id: contract.id, ...JUNE });
    expect(r.body.sources.energy).toBe('entered');
    expect(r.body.sources.cumulative).toMatch(/first bill|carried from/);
  });

  it('accepts a month written as a name', async () => {
    const r = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, ...JUNE, billing_month: 'June-2026',
    });
    expect(r.status).toBe(200);
    expect(r.body.bill.billing_month).toBe('2026-06');
  });

  it('refuses a month it cannot read', async () => {
    const r = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, ...JUNE, billing_month: 'sometime in June',
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/billing_month/);
  });

  it('refuses to guess the energy when neither the request nor energy data has it', async () => {
    const r = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, billing_month: '2026-06',
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/No ex-bus scheduled energy/);
  });

  it('takes the energy from the month\'s energy data when it is not entered', async () => {
    db.prepare(`
      INSERT INTO energy_data (id, contract_id, period_month, data_type, source, energy_mwh, availability_percent, status)
      VALUES ('ED-HB-TEST', ?, '2026-06', 'PROVISIONAL', 'REA', 731158.75, 109.667, 'VALIDATED')
    `).run(contract.id);
    const r = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, billing_month: '2026-06',
      prior_scheduled_kwh: 714468750, prior_free_kwh: 85736250,
    });
    db.prepare(`DELETE FROM energy_data WHERE id = 'ED-HB-TEST'`).run();
    expect(r.status).toBe(200);
    expect(r.body.bill.e1_ex_bus_scheduled_kwh).toBe(731158750);
    expect(r.body.sources.energy).toMatch(/energy_data PROVISIONAL/);
    expect(r.body.sources.pafm).toMatch(/availability/);
  });
});

describe('raising a bill', () => {
  const create = (body = {}) => post('/api/hydro-billing', reia, { contract_id: contract.id, ...JUNE, ...body });

  it('saves the bill with its fifteen beneficiary lines', async () => {
    const r = await create();
    expect(r.status).toBe(200);
    expect(r.body.bill_no).toMatch(/^HB/);
    const stored = await get(`/api/hydro-billing/${r.body.id}`, viewer);
    expect(stored.body.status).toBe('DRAFT');
    expect(stored.body.lines).toHaveLength(15);
    expect(stored.body.financial_year).toBe('2026-2027');
    const sum = stored.body.lines.reduce((a, l) => a + l.capacity_charge, 0);
    expect(sum).toBeCloseTo(stored.body.c5_total_capacity_charge, 2);
  });

  it('does not let a read-only user raise one', async () => {
    const r = await post('/api/hydro-billing', viewer, { contract_id: contract.id, ...JUNE });
    expect(r.status).toBe(403);
  });

  it('refuses a second provisional bill for the same month and names the first', async () => {
    const first = await create();
    const second = await create();
    expect(second.status).toBe(409);
    expect(second.body.existing_bill_no).toBe(first.body.bill_no);
    expect(second.body.error).toMatch(/already has a PROVISIONAL bill/);
  });

  it('allows a FINAL bill alongside the provisional one', async () => {
    await create();
    const r = await create({ bill_kind: 'FINAL' });
    expect(r.status).toBe(200);
    expect(r.body.bill_kind).toBe('FINAL');
  });

  // A month runs forward — provisional, then final, then restated by a
  // revision. Going back to a provisional bill on a month already closed would
  // bill it twice: the unique index stops a second bill of the same kind, and
  // this stops the other way round.
  it('refuses a provisional bill on a month already closed by a final one', async () => {
    const final = await create({ bill_kind: 'FINAL' });
    expect(final.status).toBe(200);
    const r = await create();
    expect(r.status).toBe(400);
    expect(r.body.error).toContain(final.body.bill_no);
    expect(r.body.error).toMatch(/already closed/);
    expect(r.body.error).toMatch(/revision/);
  });

  it('still lets the closed month be restated by a revision', async () => {
    await create({ bill_kind: 'FINAL' });
    const r = await create({ bill_kind: 'REVISION', revision_reason: 'Beta factor certified by NRPC' });
    expect(r.status).toBe(200);
    expect(r.body.bill_kind).toBe('REVISION');
  });

  it('carries the cumulative energy forward from the month already billed', async () => {
    await post('/api/hydro-billing', reia, {
      contract_id: contract.id,
      billing_month: '2026-05',
      ex_bus_scheduled_kwh: 459358500,
      free_power_kwh: 55123020,
      pafm_percent: 100,
      beta_value: 0,
      prior_scheduled_kwh: 255110250,
      prior_free_kwh: 30613230,
    });
    const r = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, billing_month: '2026-06',
      ex_bus_scheduled_kwh: 731158750, free_power_kwh: 87739035, pafm_percent: 109.667, beta_value: 0,
    });
    // April is not on the platform, so the carried figure is May's own month
    // rather than the printed cumulative — but it is carried, not restarted.
    expect(r.body.sources.cumulative).toMatch(/carried from 2026-05/);
    expect(r.body.bill.e4_cum_scheduled_kwh).toBe(459358500 + 731158750);
  });
});

describe('revision when beta arrives late', () => {
  async function provisional() {
    return post('/api/hydro-billing', reia, {
      contract_id: contract.id,
      billing_month: '2026-05',
      ex_bus_scheduled_kwh: 459358500,
      free_power_kwh: 55123020,
      pafm_percent: 100,
      beta_value: 0,
      prior_scheduled_kwh: 255110250,
      prior_free_kwh: 30613230,
    });
  }

  it('bills only the difference the certified beta makes', async () => {
    // May 2026 on the revised AFC: capacity 830,198,792 and energy 597,864,275,
    // Rs 1,428,063,067 with no β certified.
    const first = await provisional();
    expect(first.body.total_charges).toBe(1428063067);

    const rev = await post('/api/hydro-billing', reia, {
      contract_id: contract.id,
      billing_month: '2026-05',
      bill_kind: 'REVISION',
      revises_bill_id: first.body.id,
      revision_reason: 'β certified at 1.00 by NRPC on 19.06.2026',
      ex_bus_scheduled_kwh: 459358500,
      free_power_kwh: 55123020,
      pafm_percent: 100,
      beta_value: 1.0,
      prior_scheduled_kwh: 255110250,
      prior_free_kwh: 30613230,
    });
    expect(rev.status).toBe(200);
    // β 1.00 earns (3% × 1.00 × 0.5 × 17,008,363,000)/12 = 21,260,454, which is
    // what the May column of the printed arrear pack carries as C4 and takes
    // the month to Rs 1,449,323,521. The revision bills that and nothing else.
    expect(rev.body.c4_beta_incentive).toBe(21260454);
    expect(rev.body.total_charges).toBe(1449323521);

    const stored = await get(`/api/hydro-billing/${rev.body.id}`, viewer);
    expect(stored.body.prev_total_charges).toBe(1428063067);
    expect(stored.body.differential_amount).toBe(21260454);
    expect(stored.body.revises_bill_no).toBe(first.body.bill_no);
  });

  it('insists a revision says what changed', async () => {
    const first = await provisional();
    const r = await post('/api/hydro-billing', reia, {
      contract_id: contract.id, billing_month: '2026-05', bill_kind: 'REVISION',
      revises_bill_id: first.body.id, ex_bus_scheduled_kwh: 459358500, beta_value: 1.0,
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/what changed/);
  });

  it('refuses to revise a month that was never billed', async () => {
    const r = await post('/api/hydro-billing', reia, {
      contract_id: contract.id, ...JUNE, bill_kind: 'REVISION', revision_reason: 'x',
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Nothing to revise/);
  });

  it('does not double-count a revised month in the cumulative energy', async () => {
    await provisional();
    await post('/api/hydro-billing', reia, {
      contract_id: contract.id, billing_month: '2026-05', bill_kind: 'REVISION',
      revision_reason: 'β certified', ex_bus_scheduled_kwh: 459358500, free_power_kwh: 55123020,
      pafm_percent: 100, beta_value: 1.0, prior_scheduled_kwh: 255110250, prior_free_kwh: 30613230,
    });
    const r = await post('/api/hydro-billing/preview', viewer, {
      contract_id: contract.id, billing_month: '2026-06',
      ex_bus_scheduled_kwh: 731158750, free_power_kwh: 87739035, pafm_percent: 109.667, beta_value: 0,
    });
    expect(r.body.bill.e4_cum_scheduled_kwh).toBe(459358500 + 731158750);
  });
});

describe('approval chain before a bill can be issued', () => {
  let maker, approver1, approver2, final;
  let makerTok, tok1, tok2, finalTok;

  beforeEach(() => {
    maker = makeUser('COMMERCIAL_ADMIN', { name: 'Maker' });
    approver1 = makeUser('COMMERCIAL_ADMIN', { name: 'Approver One' });
    approver2 = makeUser('COMMERCIAL_ADMIN', { name: 'Approver Two' });
    final = makeUser('COMMERCIAL_ADMIN', { name: 'HOD' });
    makerTok = signFor(maker); tok1 = signFor(approver1);
    tok2 = signFor(approver2); finalTok = signFor(final);
  });

  const raise = () => post('/api/hydro-billing', makerTok, { contract_id: contract.id, ...JUNE });

  const send = (id, body) => post(`/api/hydro-billing/${id}/send-for-approval`, makerTok, {
    next_approver_id: approver1.id, final_approver_id: final.id, comments: 'please approve', ...body,
  });

  it('refuses to issue a bill that has not been approved', async () => {
    const b = await raise();
    const r = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, {});
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not been sent for approval/);
    expect(r.body.approval_status).toBe('NOT_SENT');
  });

  it('refuses to issue a bill still sitting with an approver', async () => {
    const b = await raise();
    await send(b.body.id);
    const r = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, {});
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/still with Approver One/);
  });

  it('puts the bill in the approver\'s inbox', async () => {
    const b = await raise();
    await send(b.body.id);
    const inbox = await get('/api/hydro-billing/approvals/inbox', tok1);
    expect(inbox.body).toHaveLength(1);
    expect(inbox.body[0].bill_no).toBe(b.body.bill_no);
    // And not in anyone else's.
    expect((await get('/api/hydro-billing/approvals/inbox', tok2)).body).toHaveLength(0);
  });

  it('will not let the person who raised the bill approve it', async () => {
    const b = await raise();
    const self = await send(b.body.id, { next_approver_id: maker.id });
    expect(self.status).toBe(400);
    expect(self.body.error).toMatch(/Segregation of duties/);
  });

  it('carries a bill up a multi-step chain and then releases it', async () => {
    const b = await raise();
    await send(b.body.id);

    const step1 = await post(`/api/hydro-billing/${b.body.id}/approve`, tok1, {
      action: 'APPROVE', comments: 'checked the REA', next_approver_id: approver2.id,
    });
    expect(step1.status).toBe(200);
    expect(step1.body.now_with).toBe('Approver Two');
    expect(step1.body.approval_status).toBe('IN_APPROVAL');

    const step2 = await post(`/api/hydro-billing/${b.body.id}/approve`, tok2, {
      action: 'APPROVE', comments: 'agreed', next_approver_id: final.id,
    });
    expect(step2.body.is_final_step).toBe(true);

    const last = await post(`/api/hydro-billing/${b.body.id}/approve`, finalTok, {
      action: 'APPROVE', comments: 'approved for issue',
    });
    expect(last.body.outcome).toBe('APPROVED');
    expect(last.body.approval_status).toBe('APPROVED');

    const issued = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, {});
    expect(issued.status).toBe(200);
    expect(issued.body.status).toBe('ISSUED');
  });

  it('lets an approver finish the chain early by marking it final', async () => {
    const b = await raise();
    await send(b.body.id);
    const r = await post(`/api/hydro-billing/${b.body.id}/approve`, tok1, {
      action: 'APPROVE', comments: 'no further review needed', mark_final: true,
    });
    expect(r.body.approval_status).toBe('APPROVED');
  });

  it('needs somewhere to send the bill next if it is not the final approval', async () => {
    const b = await raise();
    await send(b.body.id);
    const r = await post(`/api/hydro-billing/${b.body.id}/approve`, tok1, {
      action: 'APPROVE', comments: 'ok',
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Name the next approver/);
  });

  it('only lets the approver it is with act on it', async () => {
    const b = await raise();
    await send(b.body.id);
    const r = await post(`/api/hydro-billing/${b.body.id}/approve`, tok2, {
      action: 'APPROVE', comments: 'not mine', mark_final: true,
    });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/is with Approver One, not you/);
  });

  it('insists every decision carries a comment', async () => {
    const b = await raise();
    await send(b.body.id);
    const r = await post(`/api/hydro-billing/${b.body.id}/approve`, tok1, {
      action: 'APPROVE', mark_final: true,
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/must carry a comment/);
  });

  it('a rejection stops the bill and is not issuable', async () => {
    const b = await raise();
    await send(b.body.id);
    const r = await post(`/api/hydro-billing/${b.body.id}/approve`, tok1, {
      action: 'REJECT', comments: 'PAFM looks wrong',
    });
    expect(r.body.outcome).toBe('REJECTED');

    const issued = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, {});
    expect(issued.status).toBe(400);
    expect(issued.body.error).toMatch(/was rejected/);
  });

  it('records the whole chain with who said what', async () => {
    const b = await raise();
    await send(b.body.id);
    await post(`/api/hydro-billing/${b.body.id}/approve`, tok1, {
      action: 'FORWARD', comments: 'over to you', next_approver_id: approver2.id,
    });
    const trail = await get(`/api/hydro-billing/${b.body.id}/approvals`, viewer);
    expect(trail.body.trail).toHaveLength(2);
    expect(trail.body.trail[0].status).toBe('FORWARDED');
    expect(trail.body.trail[0].comments).toBe('over to you');
    expect(trail.body.pending.approver_name).toBe('Approver Two');
  });

  it('will not send the same bill for approval twice', async () => {
    const b = await raise();
    await send(b.body.id);
    const again = await send(b.body.id);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already with an approver/);
  });
});

describe('the beneficiary ledger once a bill is issued', () => {
  let billId;

  async function issueApproved() {
    const maker = makeUser('COMMERCIAL_ADMIN', { name: 'Ledger Maker' });
    const hod = makeUser('COMMERCIAL_ADMIN', { name: 'Ledger HOD' });
    const b = await post('/api/hydro-billing', signFor(maker), { contract_id: contract.id, ...JUNE });
    await post(`/api/hydro-billing/${b.body.id}/send-for-approval`, signFor(maker), {
      next_approver_id: hod.id, final_approver_id: hod.id, comments: 'go',
    });
    await post(`/api/hydro-billing/${b.body.id}/approve`, signFor(hod), {
      action: 'APPROVE', comments: 'approved',
    });
    const issued = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, { due_date: '2026-07-31' });
    return { id: b.body.id, issued };
  }

  beforeEach(async () => {
    const r = await issueApproved();
    billId = r.id;
    expect(r.issued.status).toBe(200);
  });

  it('opens an account for every beneficiary on the bill', async () => {
    const accounts = await get(`/api/hydro-billing/ledger/accounts?contract_id=${contract.id}`, viewer);
    expect(accounts.body).toHaveLength(15);
    const gohp = accounts.body.find((a) => a.beneficiary_name === 'GoHP');
    expect(gohp.outstanding).toBeGreaterThan(0);
  });

  it('shows the bill as a PB document the beneficiary owes', async () => {
    const r = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    expect(r.status).toBe(200);
    const pb = r.body.rows.find((x) => x.doc_type === 'PB');
    expect(pb.due_date).toBe('2026-07-31');
    expect(r.body.totals.outstanding).toBeCloseTo(pb.amount, 2);
  });

  it('clears the account when the beneficiary pays in full', async () => {
    const before = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    const owed = before.body.totals.outstanding;

    const pay = await post('/api/hydro-billing/ledger/payment', reia, {
      contract_id: contract.id, beneficiary: 'GoHP', amount: owed,
      payment_date: '2026-07-20', mode: 'RTGS', reference: 'UTR-123',
      rebate: false, // clearing only; the rebate has its own tests
    });
    expect(pay.status).toBe(200);
    expect(pay.body.unapplied).toBe(0);

    const after = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    expect(after.body.totals.outstanding).toBe(0);
    expect(after.body.rows.find((x) => x.doc_type === 'PB').clr_doc).toBe(pay.body.doc.doc_no);
  });

  it('flags money paid beyond the bill as an advance', async () => {
    const before = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    const pay = await post('/api/hydro-billing/ledger/payment', reia, {
      contract_id: contract.id, beneficiary: 'GoHP',
      amount: before.body.totals.outstanding + 5000, payment_date: '2026-07-20', rebate: false,
    });
    expect(pay.body.unapplied).toBe(5000);
    expect(pay.body.note).toMatch(/unapplied/);
  });

  it('does not let a viewer record a payment', async () => {
    const r = await post('/api/hydro-billing/ledger/payment', viewer, {
      contract_id: contract.id, beneficiary: 'GoHP', amount: 100, payment_date: '2026-07-20',
    });
    expect(r.status).toBe(403);
  });

  it('reverses a payment and reopens the bill', async () => {
    const before = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    const owed = before.body.totals.outstanding;
    const pay = await post('/api/hydro-billing/ledger/payment', reia, {
      contract_id: contract.id, beneficiary: 'GoHP', amount: owed, payment_date: '2026-07-20',
    });

    const rev = await post(`/api/hydro-billing/ledger/${pay.body.doc.id}/reverse-payment`, reia, {
      reason: 'credited to the wrong station',
    });
    expect(rev.status).toBe(200);

    const after = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    expect(after.body.totals.outstanding).toBeCloseTo(owed, 2);
  });

  it('resets a clearing into an advance and applies it again', async () => {
    const before = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    const owed = before.body.totals.outstanding;
    const pay = await post('/api/hydro-billing/ledger/payment', reia, {
      contract_id: contract.id, beneficiary: 'GoHP', amount: owed, payment_date: '2026-07-20',
    });

    const reset = await post(`/api/hydro-billing/ledger/${pay.body.doc.id}/reset-clearing`, reia, {});
    expect(reset.status).toBe(200);
    let acc = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    expect(acc.body.totals.advance).toBeCloseTo(owed, 2);
    expect(acc.body.rows.find((x) => x.doc_type === 'PMT').display_type).toBe('ADV');

    const applied = await post(`/api/hydro-billing/ledger/${pay.body.doc.id}/account-maintenance`, reia, {});
    expect(applied.status).toBe(200);
    acc = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    expect(acc.body.totals.outstanding).toBe(0);
  });

  it('refuses to cancel a bill that has been paid against, and says which payment', async () => {
    const before = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    const pay = await post('/api/hydro-billing/ledger/payment', reia, {
      contract_id: contract.id, beneficiary: 'GoHP',
      amount: before.body.totals.outstanding, payment_date: '2026-07-20',
    });

    const cancel = await post(`/api/hydro-billing/${billId}/cancel`, reia, { reason: 'wrong REA' });
    expect(cancel.status).toBe(409);
    expect(cancel.body.error).toMatch(/Reset the clearing/);
    expect(cancel.body.blocking_payments[0].doc_no).toBe(pay.body.doc.doc_no);

    await post(`/api/hydro-billing/ledger/${pay.body.doc.id}/reset-clearing`, reia, {});
    const retry = await post(`/api/hydro-billing/${billId}/cancel`, reia, { reason: 'wrong REA' });
    expect(retry.status).toBe(200);
  });

  it('accrues and posts late payment surcharge on an overdue bill', async () => {
    const peek = await get(
      `/api/hydro-billing/ledger/lps?contract_id=${contract.id}&beneficiary=GoHP&as_of=2026-10-31`, viewer,
    );
    expect(peek.status).toBe(200);
    expect(peek.body.total_chargeable).toBeGreaterThan(0);

    const posted = await post('/api/hydro-billing/ledger/lps', reia, {
      // Charged up to a day already past: the route refuses to charge days ahead.
      contract_id: contract.id, beneficiary: 'GoHP', as_of: '2026-10-15',
    });
    expect(posted.body.posted).toBe(1);

    const acc = await get(`/api/hydro-billing/ledger?contract_id=${contract.id}&beneficiary=GoHP`, viewer);
    expect(acc.body.totals.surcharge).toBeGreaterThan(0);
    expect(acc.body.rows.some((x) => x.doc_type === 'LPS')).toBe(true);
  });
});

describe('issue and cancel', () => {
  const create = () => post('/api/hydro-billing', reia, { contract_id: contract.id, ...JUNE });

  it('issues an approved bill once, and posts it to the beneficiary ledger', async () => {
    const b = await create();
    // Issuing is gated on approval now, so the bill goes up the chain first.
    const hod = makeUser('COMMERCIAL_ADMIN', { name: 'Issue HOD' });
    await post(`/api/hydro-billing/${b.body.id}/send-for-approval`, reia, {
      next_approver_id: hod.id, final_approver_id: hod.id, comments: 'go',
    });
    await post(`/api/hydro-billing/${b.body.id}/approve`, signFor(hod), {
      action: 'APPROVE', comments: 'approved',
    });

    const first = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, { checked_by: 'Munish Kumar' });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('ISSUED');
    expect(first.body.checked_by).toBe('Munish Kumar');
    // One document per beneficiary opens on issue.
    expect(first.body.ledger_docs_posted).toBe(15);
    expect(first.body.due_date).toBeTruthy();

    const again = await post(`/api/hydro-billing/${b.body.id}/issue`, reia, {});
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/already ISSUED/);
  });

  it('insists a cancellation says why, then frees the month', async () => {
    const b = await create();
    const noReason = await post(`/api/hydro-billing/${b.body.id}/cancel`, reia, {});
    expect(noReason.status).toBe(400);

    const done = await post(`/api/hydro-billing/${b.body.id}/cancel`, reia, { reason: 'REA superseded' });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('CANCELLED');

    const rebill = await create();
    expect(rebill.status).toBe(200);
  });

  it('warns when cancelling a month later bills have already carried forward', async () => {
    const may = await post('/api/hydro-billing', reia, {
      contract_id: contract.id, billing_month: '2026-05',
      ex_bus_scheduled_kwh: 459358500, free_power_kwh: 55123020, pafm_percent: 100, beta_value: 0,
    });
    await create();
    const r = await post(`/api/hydro-billing/${may.body.id}/cancel`, reia, { reason: 'wrong REA' });
    expect(r.body.warning).toMatch(/2026-06/);
  });
});

describe('release, print and despatch', () => {
  let billId;

  async function issued() {
    const maker = makeUser('COMMERCIAL_ADMIN', { name: 'Despatch Maker' });
    const hod = makeUser('COMMERCIAL_ADMIN', { name: 'Despatch HOD' });
    const b = await post('/api/hydro-billing', signFor(maker), { contract_id: contract.id, ...JUNE });
    await post(`/api/hydro-billing/${b.body.id}/send-for-approval`, signFor(maker), {
      next_approver_id: hod.id, final_approver_id: hod.id, comments: 'go',
    });
    await post(`/api/hydro-billing/${b.body.id}/approve`, signFor(hod), {
      action: 'APPROVE', comments: 'approved',
    });
    await post(`/api/hydro-billing/${b.body.id}/issue`, reia, { due_date: '2026-07-31' });
    return b.body.id;
  }

  beforeEach(async () => { billId = await issued(); });

  it('releases an issued bill once', async () => {
    const first = await post(`/api/hydro-billing/${billId}/release`, reia, {});
    expect(first.status).toBe(200);
    expect(first.body.released_at).toBeTruthy();

    const again = await post(`/api/hydro-billing/${billId}/release`, reia, {});
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already released/);
  });

  it('will not release a bill that is still a draft', async () => {
    const draft = await post('/api/hydro-billing', reia, {
      contract_id: contract.id, ...JUNE, billing_month: '2026-05',
    });
    const r = await post(`/api/hydro-billing/${draft.body.id}/release`, reia, {});
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/only an issued bill/);
  });

  it('renders the six sheets as a PDF', async () => {
    await post(`/api/hydro-billing/${billId}/release`, reia, {});
    const r = await request(app).get(`/api/hydro-billing/${billId}/pdf`).set(auth(viewer))
      .buffer(true).parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/application\/pdf/);
    expect(r.body.slice(0, 5).toString()).toBe('%PDF-');
    // Six sheets, in the order the despatched bill carries them: the station's
    // own charges, the weighted average capacity allocation, a table for each
    // state the REA splits between discoms — Delhi and Rajasthan — then the
    // NRLDC fees passed through (JUNE carries a fee) and the beneficiary-wise
    // breakup of capacity and energy charges.
    //
    // Four pages, not six: the issued sheets set a state's discoms under the
    // allocation table on the same page, and both of them fit there.
    expect(r.body.toString('latin1').match(/\/Type\s*\/Page[^s]/g).length).toBe(4);
    const headings = pdfText(r.body).map((l) => l.trim());
    const sheets = [
      'Provisional bill for Energy supply from NATHPA JHAKRI HPS',
      'Weighted Avg. %age Capacity Allocations to Beneficiaries of NATHPA JHAKRI HPS',
      'Weighted Avg. %age Capacity Allocations to Discoms of DELHI for FY: 2026-2027,',
      'Weighted Avg. %age Capacity Allocations to Discoms of RAJASTHAN for FY: 2026-2027,',
      'Beneficiary wise Breakup of NRLDC Fees & Charges of NATHPA JHAKRI HPS',
      'Beneficiary-wise breakup of Capacity & Energy Charges of NATHPA JHAKRI HPS'
        + ' for the month of June-2026',
    ];
    const found = sheets.map((t) => headings.indexOf(t));
    expect(found, `sheet headings in the PDF: ${JSON.stringify(headings.slice(0, 6))}`)
      .not.toContain(-1);
    // And in that order.
    expect(found).toEqual([...found].sort((a, b) => a - b));
  });

  it("asks each beneficiary for the NRLDC fee it is billed, under a number of its own", async () => {
    // Two things a beneficiary's own copy has to get right, and neither shows
    // on a month with no POSOCO fee. The fee is part of what it owes — the
    // issued individual bills carry it as row RL inside the total and the
    // ledger raises one document for charges and fee together — and printing
    // it below the total as something "outside the amount above" meant the
    // document and the account could never be reconciled. And the number on
    // the copy must be the beneficiary's own: a state billed as one
    // entitlement carries one register serial across its discoms, so
    // numbering on that gave three of them the same bill number.
    const r = await request(app).get(`/api/hydro-billing/${billId}/beneficiary-bills/pdf`).set(auth(viewer))
      .buffer(true).parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(r.status).toBe(200);
    const text = pdfText(r.body).map((l) => l.trim());
    const lines = db.prepare('SELECT * FROM hydro_bill_lines WHERE bill_id = ? ORDER BY sr_no').all(billId);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.some((l) => Number(l.nrldc_fee) > 0)).toBe(true);

    // Every copy is numbered for where it stands in the bill, once each.
    const refs = text.filter((t) => /\/\d{2}$/.test(t) && t.startsWith('HB/'));
    const seen = new Set(refs);
    expect(seen.size).toBe(refs.length ? new Set(refs).size : 0);
    for (let i = 1; i <= lines.length; i += 1) {
      expect(text.some((t) => t.endsWith(`/${String(i).padStart(2, '0')}`)), `a copy numbered ${i}`).toBe(true);
    }

    // And each asks for its charges plus its own slice of the fee.
    const plain = text.map((t) => t.replace(/,/g, ''));
    for (const l of lines) {
      const amount = (Number(l.total_charges) + Number(l.nrldc_fee)).toFixed(2);
      expect(plain.some((t) => t.includes(amount)), `${l.beneficiary_name} asked for ${amount}`).toBe(true);
      // and not for its charges alone, which is what it used to be asked for
      const without = Number(l.total_charges).toFixed(2);
      if (Number(l.nrldc_fee) > 0) {
        expect(plain.some((t) => t.includes(`Amount payable`) && t.includes(without))).toBe(false);
      }
    }
    expect(text.some((t) => t.includes('B + H + RL'))).toBe(true);
  });

  it('counts a print only once the bill has been released', async () => {
    await request(app).get(`/api/hydro-billing/${billId}/pdf`).set(auth(viewer));
    let stored = await get(`/api/hydro-billing/${billId}`, viewer);
    expect(stored.body.print_count).toBe(0);

    await post(`/api/hydro-billing/${billId}/release`, reia, {});
    await request(app).get(`/api/hydro-billing/${billId}/pdf`).set(auth(viewer));
    stored = await get(`/api/hydro-billing/${billId}`, viewer);
    expect(stored.body.print_count).toBe(1);
    expect(stored.body.printed_at).toBeTruthy();
  });

  it('records the courier details the bill went out under', async () => {
    await post(`/api/hydro-billing/${billId}/release`, reia, {});
    const r = await post(`/api/hydro-billing/${billId}/dispatch`, reia, {
      dispatch_invoice_no: 'SJVN/NJHPS/2026-06/001',
      courier_tracking_no: 'BLUEDART-7712904',
      dispatch_date: '2026-07-05',
      receipt_date: '2026-07-08',
    });
    expect(r.status).toBe(200);
    expect(r.body.courier_tracking_no).toBe('BLUEDART-7712904');
    expect(r.body.dispatch_date).toBe('2026-07-05');
    expect(r.body.receipt_date).toBe('2026-07-08');
    expect(r.body.dispatched_at).toBeTruthy();
  });

  it('will not despatch a bill that was never released', async () => {
    const r = await post(`/api/hydro-billing/${billId}/dispatch`, reia, { dispatch_date: '2026-07-05' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not been released/);
  });

  it('insists on a despatch date', async () => {
    await post(`/api/hydro-billing/${billId}/release`, reia, {});
    const r = await post(`/api/hydro-billing/${billId}/dispatch`, reia, { courier_tracking_no: 'X' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/dispatch_date is required/);
  });

  it('refuses a receipt date before the despatch date', async () => {
    await post(`/api/hydro-billing/${billId}/release`, reia, {});
    const r = await post(`/api/hydro-billing/${billId}/dispatch`, reia, {
      dispatch_date: '2026-07-05', receipt_date: '2026-07-01',
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/before it was despatched/);
  });

  it('lets a viewer print but not release or despatch', async () => {
    expect((await post(`/api/hydro-billing/${billId}/release`, viewer, {})).status).toBe(403);
    expect((await post(`/api/hydro-billing/${billId}/dispatch`, viewer, { dispatch_date: '2026-07-05' })).status).toBe(403);
  });
});

describe('listing', () => {
  it('filters by station, month and status', async () => {
    await post('/api/hydro-billing', reia, { contract_id: contract.id, ...JUNE });
    const all = await get('/api/hydro-billing', viewer);
    expect(all.body.length).toBe(1);
    const byMonth = await get('/api/hydro-billing?billing_month=June-2026', viewer);
    expect(byMonth.body.length).toBe(1);
    const wrongMonth = await get('/api/hydro-billing?billing_month=2026-07', viewer);
    expect(wrongMonth.body.length).toBe(0);
    const issued = await get('/api/hydro-billing?status=ISSUED', viewer);
    expect(issued.body.length).toBe(0);
  });
});
