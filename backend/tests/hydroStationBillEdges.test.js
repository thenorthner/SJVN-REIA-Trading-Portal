/**
 * The edges of a hydro station bill — the cases no month billed so far has
 * reached, and which the issued bills therefore cannot settle.
 *
 * Each of these was found by driving the engine past where the real months go:
 * into a leap financial year, into a month with nothing scheduled, to each
 * boundary of the beta factor, and past the annual design energy.
 */
import { describe, it, expect } from 'vitest';
import { computeStationBill } from '../src/services/hydroStationBill.js';
import { daysInYear } from '../src/services/cercHydroBilling.js';

const NJHPS = {
  annual_afc: 17008363000,
  annual_design_energy_mwh: 6612000,
  normative_aux: 1.2,
  free_energy_home_state: 12,
  napaf_percent: 87,
  capacity_mw: 1500,
  project_type: 'Hydro',
};
const BASE = {
  contract: NJHPS,
  exBusScheduledKwh: 1_000_000_000,
  freePowerKwh: 120_000_000,
  pafmPercent: 90,
  betaValue: 0,
};
const bill = (over) => computeStationBill({ ...BASE, periodMonth: '2026-06', ...over });

describe('the days in the financial year the capacity charge is divided by', () => {
  // NDY is the financial year's count, not the calendar year's, and the two
  // part company around a leap February. Read off the calendar year, a month
  // of 2028-29 was divided by 366 and the station was short about a quarter of
  // a percent of its fixed charges for the year.
  it('counts the February inside the financial year, not the calendar one', () => {
    // 2027-28 runs 1 Apr 2027 – 31 Mar 2028 and holds 29 February 2028.
    expect(daysInYear('2027-04')).toBe(366);
    expect(daysInYear('2027-12')).toBe(366);
    expect(daysInYear('2028-02')).toBe(366);
    expect(daysInYear('2028-03')).toBe(366);
    // 2028-29 opens in a leap calendar year but holds February 2029.
    expect(daysInYear('2028-04')).toBe(365);
    expect(daysInYear('2029-01')).toBe(365);
  });

  it('leaves every year the issued bills were raised in at 365', () => {
    for (const m of ['2025-04', '2026-01', '2026-04', '2026-10', '2027-03']) {
      expect(daysInYear(m), m).toBe(365);
    }
  });

  it('divides February 2028 by 366 and its own 29 days', () => {
    const b = bill({ periodMonth: '2028-02' });
    expect(b.a8_days_in_month).toBe(29);
    expect(b.a9_days_in_year).toBe(366);
    expect(b.financial_year).toBe('2027-2028');
  });
});

describe('a month at the edge of what it can be given', () => {
  it('refuses a thirteenth month', () => {
    expect(() => bill({ periodMonth: '2026-13' })).toThrow(/billing_month must be YYYY-MM/);
    expect(() => bill({ periodMonth: '2026-00' })).toThrow(/billing_month must be YYYY-MM/);
  });

  it('bills the capacity charge on a month that was scheduled nothing', () => {
    const b = bill({ exBusScheduledKwh: 0, freePowerKwh: 0 });
    expect(b.e3_saleable_scheduled_kwh).toBe(0);
    expect(b.ee1_energy_charge).toBe(0);
    // The fixed charges are payable on availability, not on what was taken.
    expect(b.c2_capacity_charge).toBeGreaterThan(0);
  });

  it('pays nothing for a month the station was not available', () => {
    expect(bill({ pafmPercent: 0 }).c2_capacity_charge).toBe(0);
  });

  it('pays half the annual fixed charges, pro rata, at exactly the norm', () => {
    expect(bill({ pafmPercent: 87 }).c2_capacity_charge)
      .toBe(Math.round(17008363000 * 0.5 * (30 / 365)));
  });
});

describe('the beta factor at each of its boundaries', () => {
  const incentive = (betaValue) => bill({ betaValue }).c4_beta_incentive;
  const full = Math.round((0.03 * 0.5 * 17008363000) / 12);

  it('pays nothing at or below the floor of 0.30', () => {
    expect(incentive(0.30)).toBe(0);
    expect(incentive(0.1)).toBe(0);
  });

  it('pays just above the floor, and in full at 1', () => {
    expect(incentive(0.31)).toBe(Math.round((0.03 * 0.31 * 0.5 * 17008363000) / 12));
    expect(incentive(1)).toBe(full);
  });

  it('pays nothing for a beta outside nought to one, or none at all', () => {
    expect(incentive(1.4)).toBe(0);
    expect(incentive(-0.2)).toBe(0);
    expect(incentive(null)).toBe(0);
  });

  it('pays the hydro three per cent, not the thermal one', () => {
    const thermalRate = computeStationBill({
      ...BASE, periodMonth: '2026-06', betaValue: 1, contract: { ...NJHPS, project_type: 'Thermal' },
    }).c4_beta_incentive;
    expect(full).toBe(thermalRate * 3);
  });
});

describe('a year already past its annual design energy', () => {
  it('charges the whole month at the excess rate and nothing at the ECR', () => {
    const b = bill({ priorScheduledKwh: 7_000_000_000, priorFreeKwh: 840_000_000 });
    expect(b.e7_excess_kwh).toBe(b.e3_saleable_scheduled_kwh);
    expect(b.e8_upto_design_kwh).toBe(0);
    expect(b.ee1_energy_charge).toBe(0);
    expect(b.ee2_excess_energy_charge).toBe(Math.round(b.e7_excess_kwh * b.a13_ecr_excess));
  });
});

describe('a station that gives its home state no free power', () => {
  it('has nothing carved out of its saleable design energy', () => {
    const b = bill({ contract: { ...NJHPS, free_energy_home_state: 0 } });
    expect(b.a6_ex_bus_saleable_design_energy_mwh).toBe(b.a5_ex_bus_design_energy_mwh);
  });
});
