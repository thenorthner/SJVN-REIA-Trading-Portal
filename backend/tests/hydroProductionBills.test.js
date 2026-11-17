/**
 * The five real SJVN hydro bills, pinned.
 *
 * Every figure asserted here was parsed off a bill the Commercial & System
 * Operation Department actually issued for September 2026 and for the April to
 * August 2026 arrear pack — the NJHPS provisional bill, the RHPS revision
 * raised once β was certified, and the five-month arrear pack that restates
 * April to August on the AFC CERC revised by its order of 25.08.2026 in
 * Petition 699/GT/2025. `tests/fixtures/hydroProductionBills.json` is that
 * parse, unaltered; production is the authority and this file is where the
 * platform is held to it.
 *
 * What it drives is the engine itself — computeStationBill for the station
 * block, deriveAllocationColumns for the allocation sheet, allocateBeneficiaries
 * for the three beneficiary tables — so a change to any of them that moves a
 * rupee off a real bill fails here, naming the figure and the bill.
 *
 * One tolerance exists, on column D of a Rajasthan discom and the row that
 * closes the column behind it, and PRODUCTION_TRUTH section 5 records why: the
 * station's own sheet carries more precision upstream than the six-decimal REA
 * share it prints, so Jaipur's proportionate share prints 4.501754 where the
 * printed share scales to 4.501753. Every money figure is exact to the rupee.
 */
import fs from 'fs';
import { describe, it, expect } from 'vitest';
import {
  computeStationBill,
  deriveAllocationColumns,
  allocateBeneficiaries,
  DEFAULT_ECR_EXCESS_RATE,
} from '../src/services/hydroStationBill.js';

const PRODUCTION = JSON.parse(
  fs.readFileSync(new URL('./fixtures/hydroProductionBills.json', import.meta.url), 'utf8'),
);

/** The row every column of a hydro bill is balanced on — J & K, on both stations. */
const BALANCE_ROW = 'J & K';

/** A percentage the station carries to more decimals than its sheet prints. */
const PCT_TOLERANCE = 1e-6;

// ─────────────────────────────────────────────────────────────────────────────
// Reading the bills
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A running list of the figures that disagree with the bill, so one run reports
 * every broken figure rather than only the first, and says which bill it is on.
 */
function against(label) {
  const broken = [];
  return {
    is(figure, got, want, tolerance = 0) {
      if (!Number.isFinite(got)) {
        broken.push(`${label} · ${figure}: platform gave ${got}, bill says ${want}`);
        return;
      }
      // The difference is taken at twelve decimals so that a share the station
      // carries to more precision than it prints, out by exactly a millionth,
      // is not failed by the last bit of a double. A rupee is never affected.
      const out = Math.round((got - want) * 1e12) / 1e12;
      if (Math.abs(out) > tolerance) {
        broken.push(
          `${label} · ${figure}: platform gave ${got}, bill says ${want}`
          + ` (out by ${out}${tolerance ? `, tolerance ${tolerance}` : ''})`,
        );
      }
    },
    /** Money on a hydro bill is a whole rupee — there is no paisa anywhere on one. */
    rupees(figure, got) {
      if (!Number.isInteger(got)) broken.push(`${label} · ${figure}: ${got} is not a whole rupee`);
    },
    settle() {
      expect(broken, `figures that disagree with the real bill (${label})`).toEqual([]);
    },
  };
}

/** The contract constants a station bills on, as its own sheet states them. */
function contractOf(station) {
  return {
    annual_afc: station.A1,
    annual_design_energy_mwh: station.A2,
    normative_aux: station.A3,
    free_energy_home_state: station.A4,
    capacity_mw: station.A7,
    napaf_percent: station.A11,
    ecr_excess_rate: station.A13,
    project_type: 'Hydro',
  };
}

/**
 * The allocation master behind a bill, as the station holds it: column B of the
 * printed sheet per beneficiary, Delhi and Rajasthan already broken into the
 * discoms the station bills, and the two flags the engine reads — the home
 * state whose share free power is carved out of, and the row the station
 * balances its columns on.
 *
 * The sheet's own column D comes along as `printed_pct_proportionate`: it is
 * what the station billed on, and the money below is driven from it.
 */
function allocationSheet(bill) {
  const parents = new Map(bill.alloc.map((r) => [r.name, r]));
  const delhi = new Map((bill.delhi || []).map((r) => [r.name, r]));
  const rajasthan = new Map((bill.raj || []).map((r) => [r.name, r]));
  return bill.breakup.map((row, i) => {
    const parent = parents.get(row.name);
    const discom = delhi.get(row.name) || rajasthan.get(row.name);
    if (!parent && !discom) {
      throw new Error(`${row.name} is billed on the breakup sheet but holds no allocation`);
    }
    return {
      sr_no: i + 1,
      beneficiary_name: row.name,
      parent_state: parent ? null : (delhi.has(row.name) ? 'DELHI' : 'RAJASTHAN'),
      pct_incl_free: parent ? parent.A : discom.incl,
      pct_rea: parent ? parent.B : discom.incl,
      // GoHP is the one row whose column C is not its column B: the free energy
      // to the home state is carved out of its own share.
      is_home_state: parent && parent.C !== parent.B ? 1 : 0,
      is_rounding_balance: row.name === BALANCE_ROW ? 1 : 0,
      printed_pct_proportionate: row.A,
    };
  });
}

/**
 * Every basis the five bills carry, flattened into one shape the money tests
 * loop over: the provisional bill, Rampur before and after β, and each arrear
 * month on the AFC first billed and on the revised one.
 */
function productionColumns() {
  const out = [];

  const nj = PRODUCTION.njhps_2026_09_provisional;
  out.push({
    label: 'NJHPS 2026-09 provisional',
    month: '2026-09',
    bill: nj,
    station: nj.station,
    fee: nj.nrldc.total,
    rows: nj.breakup.map((r, i) => ({
      name: r.name,
      saleableKwh: r.C,
      uptoKwh: r.D,
      excessKwh: r.E,
      capacity: r.B,
      energyUpto: r.F,
      energyExcess: r.G,
      energy: r.H,
      total: r.I,
      nrldc: nj.nrldc.rows[i].amount,
    })),
  });

  const rh = PRODUCTION.rhps_2026_09_beta_revision;
  const rhFee = rh.nrldc.total[1];
  const rhRows = (cols) => rh.breakup.map((r, i) => ({
    name: r.name,
    saleableKwh: r[cols.saleable],
    uptoKwh: r[cols.upto],
    excessKwh: r[cols.excess],
    capacity: r[cols.capacity],
    energyUpto: r[cols.energyUpto],
    energyExcess: r[cols.energyExcess],
    energy: r[cols.energy],
    total: null,
    nrldc: rh.nrldc.rows[i].C,
  }));
  out.push({
    label: 'RHPS 2026-09 as already billed',
    month: '2026-09',
    bill: rh,
    station: rh.station.A,
    fee: rhFee,
    rows: rhRows({
      saleable: 'C', upto: 'D', excess: 'E', capacity: 'B', energyUpto: 'F', energyExcess: 'G', energy: 'H',
    }),
  });
  out.push({
    label: 'RHPS 2026-09 with β certified',
    month: '2026-09',
    bill: rh,
    station: rh.station.B,
    fee: rhFee,
    rows: rhRows({
      saleable: 'K', upto: 'L', excess: 'M', capacity: 'J', energyUpto: 'N', energyExcess: 'O', energy: 'P',
    }),
  });

  for (const [month, pack] of Object.entries(PRODUCTION.njhps_2026_arrear_apr_aug.months)) {
    const fee = pack.nrldc.total[1];
    // The arrear sheet states the energy columns once and the money twice, so
    // both bases read the same kWh and their own capacity and energy columns.
    const packRows = (cols) => pack.breakup.map((r, i) => ({
      name: r.name,
      saleableKwh: r.B,
      uptoKwh: r.C,
      excessKwh: r.D,
      capacity: r[cols.capacity],
      energyUpto: r[cols.energyUpto],
      energyExcess: r[cols.energyExcess],
      energy: r[cols.energy],
      total: null,
      nrldc: pack.nrldc.rows[i].C,
    }));
    out.push({
      label: `NJHPS ${month} on the AFC first billed`,
      month,
      bill: pack,
      station: pack.station.A,
      fee,
      rows: packRows({ capacity: 'E', energyUpto: 'F', energyExcess: 'G', energy: 'H' }),
    });
    out.push({
      label: `NJHPS ${month} on the revised AFC`,
      month,
      bill: pack,
      station: pack.station.B,
      fee,
      rows: packRows({ capacity: 'I', energyUpto: 'J', energyExcess: 'K', energy: 'L' }),
    });
  }

  return out;
}

const COLUMNS = productionColumns();
const columnBy = (label) => {
  const found = COLUMNS.find((c) => c.label === label);
  if (!found) throw new Error(`no production column labelled "${label}"`);
  return found;
};

/**
 * Raise one basis of one bill through the engine.
 *
 * The allocation sheet's own column D is what the station billed on, so it is
 * what the charges are apportioned here — PRODUCTION_TRUTH section 5: the
 * platform holds the REA share to six decimals and the station holds it to
 * more, which moves one Rajasthan discom's column D by a millionth. The
 * engine's own derivation of the column is checked on its own below.
 */
function raise(column) {
  const derived = deriveAllocationColumns(allocationSheet(column.bill), column.station.A4);
  const allocations = derived.map((r) => ({ ...r, pct_proportionate: r.printed_pct_proportionate }));
  const bill = computeStationBill({
    contract: contractOf(column.station),
    periodMonth: column.month,
    exBusScheduledKwh: column.station.E1,
    freePowerKwh: column.station.E2,
    pafmPercent: column.station.C1,
    betaValue: column.station.C3 || null,
    priorScheduledKwh: column.station.E4 - column.station.E1,
    priorFreeKwh: column.station.E5 - column.station.E2,
    nrldcTotalFee: column.fee,
  });
  const beneficiaries = allocateBeneficiaries(bill, allocations, {
    scheduledEnergy: Object.fromEntries(column.rows.map((r) => [r.name, r.saleableKwh])),
  });
  return { derived, allocations, bill, beneficiaries };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1 & 2 & 3 — the station block and the beneficiary tables, every bill
// ─────────────────────────────────────────────────────────────────────────────

/** Row of the printed bill → the field the engine returns it in. */
const STATION_ROWS = [
  ['A1 annual fixed charges', 'a1_afc'],
  ['A2 annual design energy', 'a2_design_energy_mwh'],
  ['A3 auxiliary consumption', 'a3_aux_pct'],
  ['A4 free energy to home state', 'a4_fehs_pct'],
  ['A5 ex-bus design energy', 'a5_ex_bus_design_energy_mwh'],
  ['A6 ex-bus saleable design energy', 'a6_ex_bus_saleable_design_energy_mwh'],
  ['A7 installed capacity', 'a7_installed_capacity_mw'],
  ['A8 days in month', 'a8_days_in_month'],
  ['A9 days in year', 'a9_days_in_year'],
  ['A11 NAPAF', 'a11_napaf_pct'],
  ['A12 energy charge rate', 'a12_ecr'],
  ['A13 excess energy rate', 'a13_ecr_excess'],
  ['C1 PAFM', 'c1_pafm_pct'],
  ['C2 capacity charge', 'c2_capacity_charge'],
  ['C4 β incentive', 'c4_beta_incentive'],
  ['C5 total capacity charge', 'c5_total_capacity_charge'],
  ['E1 ex-bus scheduled energy', 'e1_ex_bus_scheduled_kwh'],
  ['E2 free power', 'e2_free_power_kwh'],
  ['E3 saleable scheduled energy', 'e3_saleable_scheduled_kwh'],
  ['E4 cumulative scheduled energy', 'e4_cum_scheduled_kwh'],
  ['E5 cumulative free power', 'e5_cum_free_power_kwh'],
  ['E6 cumulative saleable energy', 'e6_cum_saleable_kwh'],
  ['E7 energy beyond design energy', 'e7_excess_kwh'],
  ['E8 energy within design energy', 'e8_upto_design_kwh'],
  ['EE1 energy charge', 'ee1_energy_charge'],
  ['EE2 excess energy charge', 'ee2_excess_energy_charge'],
  ['TOTAL', 'total_charges'],
];

const MONEY_ROWS = ['A1', 'C2', 'C4', 'C5', 'EE1', 'EE2', 'TOTAL'];

describe('the station block of every bill issued', () => {
  it.each(COLUMNS.map((c) => [c.label, c]))('%s', (label, column) => {
    const bills = against(label);
    const { bill } = raise(column);
    for (const [row, field] of STATION_ROWS) {
      const printed = column.station[row.split(' ')[0]];
      if (printed == null) continue;
      bills.is(row, bill[field], printed);
      if (MONEY_ROWS.includes(row.split(' ')[0])) bills.rupees(row, bill[field]);
    }
    // TOTAL is the sum of the three charges the bill carries, and nothing else.
    bills.is(
      'TOTAL = C5 + EE1 + EE2',
      bill.total_charges,
      bill.c5_total_capacity_charge + bill.ee1_energy_charge + bill.ee2_excess_energy_charge,
    );
    bills.settle();
  });
});

describe('the beneficiary tables of every bill issued', () => {
  it.each(COLUMNS.map((c) => [c.label, c]))('%s', (label, column) => {
    const bills = against(label);
    const { bill, beneficiaries } = raise(column);

    expect(beneficiaries.map((b) => b.beneficiary_name)).toEqual(column.rows.map((r) => r.name));

    beneficiaries.forEach((got, i) => {
      const row = column.rows[i];
      bills.is(`${row.name} scheduled energy`, got.actual_scheduled_energy_kwh, row.saleableKwh);
      bills.is(`${row.name} saleable energy`, got.saleable_energy_kwh, row.saleableKwh);
      bills.is(`${row.name} energy within design energy`, got.energy_upto_design_kwh, row.uptoKwh);
      bills.is(`${row.name} energy beyond design energy`, got.energy_excess_kwh, row.excessKwh);
      bills.is(`${row.name} capacity charge`, got.capacity_charge, row.capacity);
      bills.is(`${row.name} energy charge within design energy`, got.energy_charge_upto, row.energyUpto);
      bills.is(`${row.name} energy charge beyond design energy`, got.energy_charge_excess, row.energyExcess);
      bills.is(`${row.name} energy charge`, got.energy_charge_total, row.energy);
      bills.is(`${row.name} NRLDC fee`, got.nrldc_fee, row.nrldc);
      if (row.total != null) bills.is(`${row.name} total charges`, got.total_charges, row.total);
      bills.rupees(`${row.name} capacity charge`, got.capacity_charge);
      bills.rupees(`${row.name} energy charge`, got.energy_charge_total);
      bills.rupees(`${row.name} NRLDC fee`, got.nrldc_fee);
      bills.rupees(`${row.name} total charges`, got.total_charges);
    });

    // The printed column total is the station's own figure, not the sum of the
    // rounded shares — which is the whole point of the residue rule below.
    const sum = (f) => beneficiaries.reduce((a, b) => a + f(b), 0);
    bills.is('capacity column total = C5', sum((b) => b.capacity_charge), bill.c5_total_capacity_charge);
    bills.is('energy column total = EE1 + EE2', sum((b) => b.energy_charge_total),
      bill.ee1_energy_charge + bill.ee2_excess_energy_charge);
    bills.is('NRLDC column total = the fee', sum((b) => b.nrldc_fee), column.fee);
    bills.is('energy column total = E3', sum((b) => b.saleable_energy_kwh), bill.e3_saleable_scheduled_kwh);
    bills.settle();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 1 — the allocation sheet of the September provisional bill
// ─────────────────────────────────────────────────────────────────────────────

describe('NJHPS 2026-09 provisional — the allocation sheet', () => {
  const column = columnBy('NJHPS 2026-09 provisional');
  const bill = column.bill;
  const fehs = bill.station.A4;

  it('derives columns A, B, C and D as the sheet prints them', () => {
    const bills = against('NJHPS 2026-09 allocation');
    const derived = deriveAllocationColumns(allocationSheet(bill), fehs);
    const parents = new Map(bill.alloc.map((r) => [r.name, r]));
    const discoms = new Map([...bill.delhi, ...bill.raj].map((r) => [r.name, r]));

    derived.forEach((row) => {
      const parent = parents.get(row.beneficiary_name);
      const discom = discoms.get(row.beneficiary_name);
      const printed = parent
        ? { A: parent.A, B: parent.B, C: parent.C, D: parent.D }
        : { A: discom.incl, B: discom.incl, C: discom.incl, D: discom.excl };
      bills.is(`${row.beneficiary_name} column A`, row.pct_incl_free, printed.A);
      bills.is(`${row.beneficiary_name} column B`, row.pct_rea, printed.B);
      bills.is(`${row.beneficiary_name} column C`, row.pct_excl_free, printed.C);
      // Column D is the one figure the station carries to more precision than
      // the share it prints; see PRODUCTION_TRUTH section 5. It lands on a
      // Rajasthan discom and, through the balancing rule, on J & K behind it.
      const tolerance = row.parent_state === 'RAJASTHAN' || row.is_rounding_balance ? PCT_TOLERANCE : 0;
      bills.is(`${row.beneficiary_name} column D`, row.pct_proportionate, printed.D, tolerance);
    });

    // The sheet's own totals: A and B on 100, C on 100 less the free energy,
    // D back on 100 because the whole capacity charge is apportioned on it.
    const total = (f) => Math.round(derived.reduce((a, r) => a + f(r), 0) * 1e6) / 1e6;
    bills.is('column A total', total((r) => r.pct_incl_free), 100, PCT_TOLERANCE);
    bills.is('column B total', total((r) => r.pct_rea), 100, PCT_TOLERANCE);
    bills.is('column C total', total((r) => r.pct_excl_free), 100 - fehs, PCT_TOLERANCE);
    bills.is('column D total', total((r) => r.pct_proportionate), 100, PCT_TOLERANCE);
    bills.settle();
  });

  it('carves the free energy out of the home state alone', () => {
    const bills = against('NJHPS 2026-09 allocation');
    const derived = deriveAllocationColumns(allocationSheet(bill), fehs);
    const gohp = derived.find((r) => r.beneficiary_name === 'GoHP');
    const hpseb = derived.find((r) => r.beneficiary_name === 'HPSEB');
    const printedGohp = bill.alloc.find((r) => r.name === 'GoHP');
    const printedHpseb = bill.alloc.find((r) => r.name === 'HPSEB');

    // GoHP's column B is the fixed 34.000000 the sheet carries every month,
    // its column C that less the 12% free energy, and its column D 25.000000.
    bills.is('GoHP column B', gohp.pct_rea, 34);
    bills.is('GoHP column C', gohp.pct_excl_free, 34 - fehs);
    bills.is('GoHP column D', gohp.pct_proportionate, 25);
    bills.is('GoHP column D as printed', printedGohp.D, 25);
    // HPSEB takes what is left of Himachal's own share once the Sale of Rights
    // is reallocated to it: column A nil, column B the remainder of GoHP's A.
    bills.is('HPSEB column A', hpseb.pct_incl_free, 0);
    const hpTotalLessFixed = Math.round((printedGohp.A - 34) * 1e6) / 1e6;
    bills.is('HPSEB column B', hpseb.pct_rea, hpTotalLessFixed);
    bills.is('HPSEB column B as printed', printedHpseb.B, hpTotalLessFixed);
    // And HPSEB is not the home state: no free energy comes out of its share.
    bills.is('HPSEB column C', hpseb.pct_excl_free, hpseb.pct_rea);
    bills.settle();
  });

  it('bills Delhi as its three discoms, two of them on a fixed share', () => {
    const bills = against('NJHPS 2026-09 Delhi');
    const derived = deriveAllocationColumns(allocationSheet(bill), fehs);
    const delhi = bill.alloc.find((r) => r.name === 'DELHI');
    const printed = new Map(bill.delhi.map((r) => [r.name, r]));
    const round6 = (v) => Math.round(v * 1e6) / 1e6;

    // TPDDL and BSES Yamuna hold the same share every month and BSES Rajdhani
    // takes the remainder of Delhi's — the "%age Share" column the sheet prints
    // beside them does not produce these figures and is not the basis.
    bills.is('TPDDL share of the station', printed.get('TPDDL').incl, 2.905400);
    bills.is('BSES Yamuna share of the station', printed.get('BSES YAMUNA POWER').incl, 2.405400);
    bills.is(
      'BSES Rajdhani share of the station',
      printed.get('BSES RAJDHANI POWER').incl,
      round6(delhi.A - 2.905400 - 2.405400),
    );
    bills.is(
      'Delhi discoms add back to Delhi',
      round6([...printed.values()].reduce((a, r) => a + r.incl, 0)),
      delhi.A,
    );
    for (const name of printed.keys()) {
      const row = derived.find((r) => r.beneficiary_name === name);
      bills.is(`${name} parent state`, row.parent_state === 'DELHI' ? 1 : 0, 1);
      bills.is(`${name} column B`, row.pct_rea, printed.get(name).incl);
      bills.is(`${name} column D`, row.pct_proportionate, printed.get(name).excl);
    }
    bills.settle();
  });

  it('bills Rajasthan as its three discoms, on the ratio between them', () => {
    const bills = against('NJHPS 2026-09 Rajasthan');
    const derived = deriveAllocationColumns(allocationSheet(bill), fehs);
    const rajasthan = bill.alloc.find((r) => r.name === 'RAJASTHAN');
    const round6 = (v) => Math.round(v * 1e6) / 1e6;

    for (const row of bill.raj) {
      // Ajmer 27.09 / Jaipur 38.22 / Jodhpur 34.69 of Rajasthan's own share.
      // Jaipur's is the share PRODUCTION_TRUTH section 5 records: the station
      // prints 3.961543 where the six-decimal state share scales to 3.961542.
      bills.is(`${row.name} share of Rajasthan`, row.incl, round6(rajasthan.A * row.share / 100), PCT_TOLERANCE);
      const got = derived.find((r) => r.beneficiary_name === row.name);
      bills.is(`${row.name} column B`, got.pct_rea, row.incl);
      bills.is(`${row.name} column D`, got.pct_proportionate, row.excl, PCT_TOLERANCE);
    }
    bills.is(
      'Rajasthan discoms add back to Rajasthan',
      round6(bill.raj.reduce((a, r) => a + r.incl, 0)),
      rajasthan.A,
    );
    bills.settle();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2 — RHPS September 2026, the β incentive and the differential column
// ─────────────────────────────────────────────────────────────────────────────

describe('RHPS 2026-09 — the revision raised once β was certified', () => {
  const rh = PRODUCTION.rhps_2026_09_beta_revision;
  const before = columnBy('RHPS 2026-09 as already billed');
  const after = columnBy('RHPS 2026-09 with β certified');

  it('pays the β incentive of 9,807,548 and nothing else changes', () => {
    const bills = against('RHPS 2026-09');
    const a = raise(before).bill;
    const b = raise(after).bill;

    bills.is('C3 β as already billed', a.c3_beta_factor ?? 0, rh.station.A.C3);
    bills.is('C4 incentive as already billed', a.c4_beta_incentive, 0);
    bills.is('C3 β certified', b.c3_beta_factor, rh.station.B.C3);
    // 3% x β x 0.5 x AFC / 12 on 7,846,038,000 is 9,807,547.5, and a hydro bill
    // carries whole rupees: the half rupee rounds up, as the bill prints it.
    bills.is('C4 β incentive', b.c4_beta_incentive, 9807548);
    bills.rupees('C4 β incentive', b.c4_beta_incentive);
    bills.is('C5 as already billed', a.c5_total_capacity_charge, rh.station.A.C5);
    bills.is('C5 with the incentive', b.c5_total_capacity_charge, rh.station.B.C5);
    bills.is('C5 = C2 + C4', b.c5_total_capacity_charge, b.c2_capacity_charge + b.c4_beta_incentive);
    bills.is('TOTAL before the incentive', a.total_charges, 936649688);
    bills.is('TOTAL after the incentive', b.total_charges, 946457236);
    bills.is('the incentive is the whole difference', b.total_charges - a.total_charges, 9807548);

    // Column C of the revision sheet is B less A, row by row.
    for (const [row, field] of STATION_ROWS) {
      const key = row.split(' ')[0];
      const printed = rh.station.C[key];
      if (printed == null) continue;
      const got = key === 'A12' || key === 'A13' || key === 'C1'
        ? Math.round((b[field] - a[field]) * 1000) / 1000
        : b[field] - a[field];
      bills.is(`column C ${row}`, got, printed);
    }
    bills.settle();
  });

  it('puts the incentive on the beneficiaries as the sheet does', () => {
    const bills = against('RHPS 2026-09 differential');
    const a = raise(before).beneficiaries;
    const b = raise(after).beneficiaries;

    rh.breakup.forEach((row, i) => {
      // Q = J - B (capacity), R = N - F (energy), S = Q + R.
      bills.is(`${row.name} capacity differential (Q)`, b[i].capacity_charge - a[i].capacity_charge, row.Q);
      bills.is(`${row.name} energy differential (R)`, b[i].energy_charge_upto - a[i].energy_charge_upto, row.R);
      bills.is(`${row.name} total differential (S)`, row.Q + row.R, row.S);
      bills.is(
        `${row.name} total differential from the platform`,
        (b[i].capacity_charge + b[i].energy_charge_total) - (a[i].capacity_charge + a[i].energy_charge_total),
        row.S,
      );
      bills.is(`${row.name} column I = column A`, row.I, row.A);
    });
    bills.is(
      'the differentials add to the incentive',
      rh.breakup.reduce((acc, r) => acc + r.S, 0),
      9807548,
    );
    bills.settle();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3 — the April to August arrear pack, month by month
// ─────────────────────────────────────────────────────────────────────────────

describe('NJHPS 2026-04 to 2026-08 — the arrear pack', () => {
  const pack = PRODUCTION.njhps_2026_arrear_apr_aug;
  const months = Object.keys(pack.months);

  it('restates each month on the AFC CERC revised it to', () => {
    const bills = against('NJHPS arrear pack');
    for (const month of months) {
      const printed = pack.months[month].station;
      const a = raise(columnBy(`NJHPS ${month} on the AFC first billed`)).bill;
      const b = raise(columnBy(`NJHPS ${month} on the revised AFC`)).bill;
      // The AFC first billed, 15,469,579,000 at an ECR of 1.345, and the one
      // CERC revised it to on 25.08.2026, 17,008,363,000 at 1.479.
      bills.is(`${month} AFC first billed`, a.a1_afc, 15469579000);
      bills.is(`${month} ECR first billed`, a.a12_ecr, 1.345);
      bills.is(`${month} AFC revised`, b.a1_afc, 17008363000);
      bills.is(`${month} ECR revised`, b.a12_ecr, 1.479);
      // Column C of each month's sheet: the arrear the pack claims.
      for (const [row, field] of STATION_ROWS) {
        const key = row.split(' ')[0];
        if (printed.C[key] == null) continue;
        const got = key === 'A12' || key === 'A13' || key === 'C1'
          ? Math.round((b[field] - a[field]) * 1000) / 1000
          : b[field] - a[field];
        bills.is(`${month} column C ${row}`, got, printed.C[key]);
      }
    }
    bills.settle();
  });

  it.each(months)('%s — the per-beneficiary arrear', (month) => {
    const bills = against(`NJHPS ${month} arrear`);
    const printed = pack.months[month];
    const a = raise(columnBy(`NJHPS ${month} on the AFC first billed`)).beneficiaries;
    const b = raise(columnBy(`NJHPS ${month} on the revised AFC`)).beneficiaries;

    printed.breakup.forEach((row, i) => {
      // M = I - E (capacity), N = J - F (energy), O = M + N.
      bills.is(`${row.name} capacity arrear (M)`, b[i].capacity_charge - a[i].capacity_charge, row.M);
      bills.is(`${row.name} energy arrear (N)`, b[i].energy_charge_upto - a[i].energy_charge_upto, row.N);
      bills.is(`${row.name} total arrear (O)`, row.M + row.N, row.O);
      bills.is(
        `${row.name} total arrear from the platform`,
        (b[i].capacity_charge + b[i].energy_charge_total) - (a[i].capacity_charge + a[i].energy_charge_total),
        row.O,
      );
      // Both bases bill the same energy: only the rate the AFC sets moved.
      bills.is(`${row.name} energy unchanged`, b[i].saleable_energy_kwh, a[i].saleable_energy_kwh);
    });

    const totals = printed.breakup_total;
    bills.is('capacity arrear column total', printed.breakup.reduce((x, r) => x + r.M, 0), totals[12]);
    bills.is('energy arrear column total', printed.breakup.reduce((x, r) => x + r.N, 0), totals[13]);
    bills.is('arrear column total', printed.breakup.reduce((x, r) => x + r.O, 0), totals[14]);
    bills.settle();
  });

  it('the financial-year summary is the sum of the monthly differentials', () => {
    const bills = against('NJHPS arrear FY summary');
    const summary = pack.summaries[0];
    for (const row of summary.rows) {
      let total = 0;
      months.forEach((month, i) => {
        const printed = pack.months[month].breakup.find((r) => r.name === row.name);
        if (!printed) return;
        bills.is(`${row.name} ${month}`, printed.O, row.months[i]);
        total += printed.O;
      });
      bills.is(`${row.name} financial-year arrear`, total, row.total);
    }
    bills.settle();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4 — the residue rule itself
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The residue each real bill carries: the printed column total less the sum of
 * the shares rounded one by one. Every one of them sits on J & K, and these are
 * the figures the station's own sheets add up to.
 */
const PRODUCTION_RESIDUES = {
  'NJHPS 2026-09 provisional': { capacity: 0, energy: -2, nrldc: 1 },
  'RHPS 2026-09 as already billed': { capacity: -2, energy: 1, nrldc: 0 },
  'RHPS 2026-09 with β certified': { capacity: -1, energy: 1, nrldc: 0 },
  'NJHPS 2026-04 on the AFC first billed': { capacity: 0, energy: 0, nrldc: -1 },
  'NJHPS 2026-04 on the revised AFC': { capacity: 1, energy: 0, nrldc: -1 },
  'NJHPS 2026-05 on the AFC first billed': { capacity: 1, energy: 0, nrldc: -1 },
  'NJHPS 2026-05 on the revised AFC': { capacity: -1, energy: -1, nrldc: -1 },
  'NJHPS 2026-06 on the AFC first billed': { capacity: -1, energy: 0, nrldc: -1 },
  'NJHPS 2026-06 on the revised AFC': { capacity: -1, energy: 1, nrldc: -1 },
  'NJHPS 2026-07 on the AFC first billed': { capacity: -1, energy: 1, nrldc: 0 },
  'NJHPS 2026-07 on the revised AFC': { capacity: 0, energy: 0, nrldc: 0 },
  'NJHPS 2026-08 on the AFC first billed': { capacity: -1, energy: 1, nrldc: -1 },
  'NJHPS 2026-08 on the revised AFC': { capacity: 0, energy: 0, nrldc: -1 },
};

describe('the rounding residue of every column', () => {
  it.each(COLUMNS.map((c) => [c.label, c]))('%s', (label, column) => {
    const bills = against(label);
    const { allocations, bill, beneficiaries } = raise(column);
    const expected = PRODUCTION_RESIDUES[label];
    const at = allocations.findIndex((r) => r.is_rounding_balance === 1);
    bills.is('the balancing row is J & K', allocations[at].beneficiary_name === BALANCE_ROW ? 1 : 0, 1);

    // What each row would be taken on its own, before anything is balanced:
    // the capacity charge on column D, the energy charge on that beneficiary's
    // own kWh at the printed rate, the NRLDC fee on column B.
    const naive = {
      capacity: allocations.map((r) => Math.round(bill.c5_total_capacity_charge * r.pct_proportionate / 100)),
      energy: column.rows.map((r) => Math.round(r.uptoKwh * bill.a12_ecr)
        + Math.round(r.excessKwh * bill.a13_ecr_excess)),
      nrldc: allocations.map((r) => Math.round(column.fee * r.pct_rea / 100)),
    };
    const printedTotal = {
      capacity: bill.c5_total_capacity_charge,
      energy: bill.ee1_energy_charge + bill.ee2_excess_energy_charge,
      nrldc: column.fee,
    };
    const engine = {
      capacity: beneficiaries.map((b) => b.capacity_charge),
      energy: beneficiaries.map((b) => b.energy_charge_total),
      nrldc: beneficiaries.map((b) => b.nrldc_fee),
    };
    const production = {
      capacity: column.rows.map((r) => r.capacity),
      energy: column.rows.map((r) => r.energy),
      nrldc: column.rows.map((r) => r.nrldc),
    };

    for (const col of ['capacity', 'energy', 'nrldc']) {
      const residue = printedTotal[col] - naive[col].reduce((a, b) => a + b, 0);
      // The residue the real bill carries, to the rupee.
      bills.is(`${col} residue`, residue, expected[col]);
      // On the bill, it is J & K that carries it and no one else.
      production[col].forEach((want, i) => {
        bills.is(
          `${col} residue placement on ${column.rows[i].name}`,
          want - naive[col][i],
          i === at ? expected[col] : 0,
        );
      });
      // And the platform has to place it the same way.
      engine[col].forEach((got, i) => {
        bills.is(
          `${col} from the platform less the share taken on its own, ${column.rows[i].name}`,
          got - naive[col][i],
          i === at ? expected[col] : 0,
        );
      });
      // Either way the column adds to the station's own figure.
      bills.is(`${col} column total`, engine[col].reduce((a, b) => a + b, 0), printedTotal[col]);
    }
    bills.settle();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// A13 — flat 1.300, on both stations
// ─────────────────────────────────────────────────────────────────────────────

describe('the rate energy beyond the design energy is billed at', () => {
  it('is a flat 1.300 on both stations, not the ECR', () => {
    const bills = against('A13');
    bills.is('the backstop rate', DEFAULT_ECR_EXCESS_RATE, 1.3);
    for (const label of ['NJHPS 2026-09 provisional', 'RHPS 2026-09 with β certified']) {
      const column = columnBy(label);
      bills.is(`${label} A13 as printed`, column.station.A13, 1.3);
      // With no rate on the contract the tariff order's own 1.300 stands — and
      // it is not a fallback to A12, which is 1.479 on one station and 2.425 on
      // the other.
      const withoutRate = computeStationBill({
        contract: { ...contractOf(column.station), ecr_excess_rate: null },
        periodMonth: column.month,
        exBusScheduledKwh: column.station.E1,
        freePowerKwh: column.station.E2,
        pafmPercent: column.station.C1,
        betaValue: column.station.C3 || null,
        priorScheduledKwh: column.station.E4 - column.station.E1,
        priorFreeKwh: column.station.E5 - column.station.E2,
        nrldcTotalFee: column.fee,
      });
      bills.is(`${label} A13 with no rate on the contract`, withoutRate.a13_ecr_excess, 1.3);
      bills.is(`${label} A13 is not A12`, withoutRate.a13_ecr_excess === withoutRate.a12_ecr ? 1 : 0, 0);
    }
    bills.settle();
  });
});
