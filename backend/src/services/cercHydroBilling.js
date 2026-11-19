/**
 * CERC Hydro / PSP billing helpers (NJHPS-style Tariff Regulations 2024).
 *
 * Capacity (month): AFC * 0.5 * NDM/NDY * (PAFM / NAPAF)
 * ECR (Rs/kWh):     AFC * 0.5 * 10 / { DE_MWh * (100-AUX) * (100-FEHS) }
 * Beta incentive:   (pct * beta * sharing * AFC) / 12   (SJVN sharing default 0.5)
 *
 * Energy from REA is treated as ex-bus scheduled (E1); free power is carved out
 * for saleable energy — do NOT also subtract a rupee "FP deduction".
 *
 * This is the single-invoice path. It has no cumulative energy for the year, so
 * it cannot tell energy within the annual design energy from energy beyond it
 * and charges the month at the ECR throughout. Every month billed so far sits
 * well inside the cap (September's cumulative saleable energy was 4,093,724,065
 * kWh against 5,748,737,280), but a station that passes it is billed on the
 * station-bill path (hydroStationBill.js), which splits E7 from E8 and prices
 * the excess at A13.
 */
import { computeBetaFromAnnualAfc } from './betaFactor.js';

/**
 * Availability is paid for up to this and no further, whatever the station
 * achieved. The REA publishes PAFM already capped and both September bills
 * print C1 = 110 against NAPAF 87 and 83, so a figure keyed in or scraped
 * above the cap is a figure to cap, not to bill.
 */
export const PAFM_CAP_PCT = 110;

export function daysInMonth(periodMonth) {
  const m = String(periodMonth || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return 30;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return new Date(y, mo, 0).getDate();
}

// NDY is taken from the calendar year of the billing month. Every month of the
// five production bills prints A9 = 365 and 2026 is not a leap year, so nothing
// issued so far distinguishes this from taking it off the financial year — but
// in FY 2027-28 it would print 365 for April to December and 366 for January to
// March, and the twelve NDM/NDY would then not add to one AFC. Left as it is
// until the desk confirms which year CERC means; it is a decision, not an
// oversight.
/**
 * The days in the financial year a month falls in — NDY, which the capacity
 * charge is divided by.
 *
 * It is the financial year's count, not the calendar year's, and the two part
 * company around a leap February. 2027-28 runs from 1 April 2027 to 31 March
 * 2028 and holds 29 February 2028, so every month of it is divided by 366 —
 * including April to December 2027, which fall in a calendar year that is not
 * a leap year at all. 2028-29 holds February 2029 and is divided by 365, even
 * though it opens in a leap calendar year. Read off the calendar year instead,
 * a month of 2028-29 was divided by 366 and the station was short about a
 * quarter of a percent of its fixed charges for the year.
 *
 * No issued bill shows the difference: 2025-26 and 2026-27 both hold an
 * ordinary February and come to 365 either way.
 */
export function daysInYear(periodMonth) {
  const m = String(periodMonth || '').match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const y = m ? Number(m[1]) : now.getFullYear();
  const mo = m ? Number(m[2]) : now.getMonth() + 1;
  // The February inside the financial year is the one that decides it.
  const feb = (mo >= 4 ? y : y - 1) + 1;
  return ((feb % 4 === 0 && feb % 100 !== 0) || feb % 400 === 0) ? 366 : 365;
}

/** Resolve annual AFC: prefer annual_afc, else legacy capacity_charges_total * 12. */
export function resolveAnnualAfc(contract) {
  if (contract?.annual_afc != null && Number(contract.annual_afc) > 0) {
    return Number(contract.annual_afc);
  }
  if (contract?.capacity_charges_total != null && Number(contract.capacity_charges_total) > 0) {
    return Number(contract.capacity_charges_total) * 12;
  }
  return 0;
}

export function computeEcr(afc, designEnergyMwh, auxPct, fehsPct) {
  const de = Number(designEnergyMwh) || 0;
  const aux = Number(auxPct) || 0;
  const fehs = Number(fehsPct) || 0;
  const denom = de * (100 - aux) * (100 - fehs);
  if (!(afc > 0) || !(denom > 0)) return null;
  return Math.round(((afc * 0.5 * 10) / denom) * 1000) / 1000;
}

export function computeCercHydroBill({
  contract,
  periodMonth,
  exBusEnergyMwh,
  freePowerKwh,
  pafmPercent,
  betaValue,
}) {
  const afc = resolveAnnualAfc(contract);
  const aux = Number(contract.normative_aux) || 0;
  const fehs = Number(contract.free_energy_home_state) || 0;
  const napaf = Number(contract.napaf_percent) || 87;
  const de = Number(contract.annual_design_energy_mwh) || 0;
  const ndm = daysInMonth(periodMonth);
  const ndy = daysInYear(periodMonth);
  const pafm = Math.min(
    (pafmPercent != null && Number.isFinite(Number(pafmPercent))) ? Number(pafmPercent) : napaf,
    PAFM_CAP_PCT,
  );

  const useFullFormula = afc > 0 && de > 0;

  let capacityCharges = 0;
  let capacityLabel = 'Monthly Capacity Charge';
  if (afc > 0) {
    const ratio = (pafm / (napaf || 1));
    capacityCharges = Math.round(afc * 0.5 * (ndm / ndy) * ratio);
    capacityLabel = `Capacity Charge (AFC*0.5*${ndm}/${ndy}*PAFM ${pafm.toFixed(2)}/NAPAF ${napaf})`;
  } else if (contract.capacity_charges_total) {
    capacityCharges = Math.round(Number(contract.capacity_charges_total));
    capacityLabel = 'Monthly Capacity Charge (AFC/12 legacy)';
  }

  let ecr = computeEcr(afc, de, aux, fehs);
  if (ecr == null) ecr = Number(contract.tariff_per_unit) || 0;

  const e1 = Math.round((Number(exBusEnergyMwh) || 0) * 1000) / 1000;
  // The free power the REA accounted, when it is to hand, and not the
  // contracted percentage of E1. The two are never the same figure: September
  // gives NJHPS 105,336,410 kWh against the 105,336,750 that 12% of E1 comes
  // to, which is Rs 502 of energy charge on that month alone. The percentage
  // stays as the fallback for a month whose account has not reached the desk.
  const freeGiven = freePowerKwh != null && freePowerKwh !== '' && Number.isFinite(Number(freePowerKwh));
  const freeMwh = freeGiven
    ? Math.round(Number(freePowerKwh)) / 1000
    : Math.round((e1 * fehs / 100) * 1000) / 1000;
  const saleableMwh = Math.round((e1 - freeMwh) * 1000) / 1000;
  const energyCharges = Math.round(saleableMwh * 1000 * ecr);

  const beta = computeBetaFromAnnualAfc(afc, betaValue, contract.project_type);

  return {
    afc,
    aux,
    fehs,
    napaf,
    de,
    ndm,
    ndy,
    pafm,
    ecr,
    useFullFormula,
    capacityCharges,
    capacityLabel,
    e1,
    freeMwh,
    freePowerFromRea: freeGiven,
    saleableMwh,
    energyCharges,
    freePowerDeduction: 0,
    incentiveCharges: beta.incentive,
    beta,
  };
}
