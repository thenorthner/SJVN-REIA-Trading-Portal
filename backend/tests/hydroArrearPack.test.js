/**
 * The arrear pack SJVN issued for Nathpa Jhakri, FY 2025-26.
 *
 * CERC's order of 25.08.2026 in Petition 699/GT/2025 moved the station's annual
 * fixed charges from 14,615,741,000 to 15,775,874,000 for the tariff period
 * 2024-29, and the desk restated all twelve months of 2025-26 on it. The pack
 * sets each month out three ways — as it was billed under the order of
 * 31.03.2026 (column A), as the new order makes it (column B), and the
 * difference (C = B - A).
 *
 * `tests/fixtures/hydroArrearPackNjhps2025.json` is that pack, read off the
 * issued document. Both of its columns are inputs here and outputs too: given
 * each month's AFC, design energy, auxiliary consumption, free power, NAPAF,
 * availability, certified beta and scheduled energy, the engine has to arrive
 * at the rates, the capacity charge, the energy split and the totals the
 * document prints — on both bases, and at the differential between them.
 *
 * It is worth pinning because this pack exercises three things no monthly bill
 * on file does: a beta factor that was actually certified (May, July and
 * December carry β = 1.000, June 0.410, September 0.670, October 0.370), a
 * month whose whole energy sits beyond the annual design energy so that EE1 is
 * nil and EE2 carries the bill, and the excess-energy rate changing with the
 * order — the ECR itself under the old one, the flat 1.300 under the new.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { computeStationBill } from '../src/services/hydroStationBill.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/hydroArrearPackNjhps2025.json'), 'utf8'));

const MONTH_NO = {
  January: '01', February: '02', March: '03', April: '04', May: '05', June: '06',
  July: '07', August: '08', September: '09', October: '10', November: '11', December: '12',
};

// The two orders the pack sets side by side. Under the earlier one the rate for
// energy beyond the design energy was the ECR itself; the later one sets the
// flat 1.300 the current bills carry.
const BASES = [
  { col: 0, label: 'as billed under the order of 31.03.2026', afc: 14615741000, excess: 'ecr' },
  { col: 1, label: 'as the order of 25.08.2026 makes it', afc: 15775874000, excess: 1.3 },
];

const raise = (row, basis, periodMonth) => {
  const at = (code) => Number(row[code]?.[basis.col]);
  return computeStationBill({
    contract: {
      annual_afc: basis.afc,
      annual_design_energy_mwh: at('A2'),
      normative_aux: at('A3'),
      free_energy_home_state: at('A4'),
      napaf_percent: at('A11'),
      capacity_mw: at('A7'),
      project_type: 'Hydro',
    },
    periodMonth,
    exBusScheduledKwh: at('E1'),
    freePowerKwh: at('E2'),
    pafmPercent: at('C1'),
    betaValue: at('C3'),
    priorScheduledKwh: at('E4') - at('E1'),
    priorFreeKwh: at('E5') - at('E2'),
    ecrExcessOverride: basis.excess === 'ecr' ? at('A12') : basis.excess,
  });
};

const FIELDS = [
  ['A5', 'a5_ex_bus_design_energy_mwh'],
  ['A6', 'a6_ex_bus_saleable_design_energy_mwh'],
  ['A8', 'a8_days_in_month'],
  ['A9', 'a9_days_in_year'],
  ['A12', 'a12_ecr'],
  ['A13', 'a13_ecr_excess'],
  ['C2', 'c2_capacity_charge'],
  ['C4', 'c4_beta_incentive'],
  ['C5', 'c5_total_capacity_charge'],
  ['E3', 'e3_saleable_scheduled_kwh'],
  ['E6', 'e6_cum_saleable_kwh'],
  ['E7', 'e7_excess_kwh'],
  ['E8', 'e8_upto_design_kwh'],
  ['EE1', 'ee1_energy_charge'],
  ['EE2', 'ee2_excess_energy_charge'],
  ['TOTAL', 'total_charges'],
];

describe('the arrear pack issued for Nathpa Jhakri, FY 2025-26', () => {
  it('covers all twelve months of the year', () => {
    expect(Object.keys(PACK)).toHaveLength(12);
  });

  it.each(Object.keys(PACK))('%s', (label) => {
    const row = PACK[label];
    const [mon, year] = label.split(',');
    const periodMonth = `${year}-${MONTH_NO[mon]}`;
    const wrong = [];
    for (const basis of BASES) {
      const bill = raise(row, basis, periodMonth);
      for (const [code, field] of FIELDS) {
        const want = Number(row[code]?.[basis.col]);
        if (!Number.isFinite(want)) continue;
        const got = Number(bill[field]);
        if (Math.abs(got - want) > 0.0005) {
          wrong.push(`${code} ${basis.label}: engine ${got}, pack ${want}`);
        }
      }
    }
    // And the movement the pack is raised for.
    const movement = Number(row.TOTAL[1]) - Number(row.TOTAL[0]);
    if (Math.abs(movement - Number(row.TOTAL[2])) > 0.5) {
      wrong.push(`C = B - A: ${movement} against the pack's ${row.TOTAL[2]}`);
    }
    expect(wrong, `${label} disagrees with the issued pack`).toEqual([]);
  });

  it('bills the beta incentive the months that earned one', () => {
    // 3% x beta x 0.5 x AFC / 12, on the hydro rate — a thermal station's 1%
    // would give a third of it, and nothing on file before this pack had a
    // certified beta to catch that with.
    const may = raise(PACK['May,2025'], BASES[0], '2025-05');
    expect(may.c3_beta_factor).toBe(1);
    expect(may.c4_beta_incentive).toBe(18269676);
    const june = raise(PACK['June,2025'], BASES[0], '2025-06');
    expect(june.c4_beta_incentive).toBe(7490567);
    // And nothing where none was certified.
    expect(raise(PACK['April,2025'], BASES[0], '2025-04').c4_beta_incentive).toBe(0);
  });

  it('carries the whole month on the excess rate once the year is past its design energy', () => {
    const jan = raise(PACK['January,2026'], BASES[1], '2026-01');
    expect(jan.e8_upto_design_kwh).toBe(0);
    expect(jan.ee1_energy_charge).toBe(0);
    expect(jan.e7_excess_kwh).toBe(180336200);
    expect(jan.ee2_excess_energy_charge).toBe(234437060);
  });
});
