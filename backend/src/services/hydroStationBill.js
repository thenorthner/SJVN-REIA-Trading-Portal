/**
 * NJHPS-style hydro station bill.
 *
 * The bill SJVN's Commercial & System Operation Department issues for a hydro
 * station is computed once for the whole station and then split across the
 * beneficiaries of that station. This module does both halves:
 *
 *   computeStationBill()      the A / C / E / EE blocks — the station's charges
 *   allocateBeneficiaries()   the beneficiary-wise breakup those charges split into
 *
 * The formulae are the ones printed on the bill itself (the May-2026 revision
 * bill spells each of them out beside its row), and they are CERC Tariff
 * Regulations 2024 for a hydro generating station:
 *
 *   A5   = DE x (100 - AUX) / 100                                      MWh
 *   A6   = DE x (100 - AUX) x (100 - FEHS) / 10000                     MWh
 *   A12  = AFC x 0.5 x 10 / { DE x (100 - AUX) x (100 - FEHS) }        Rs/kWh
 *   C2   = AFC x 0.5 x NDM / NDY x (PAFM / NAPAF)                      Rs
 *   C4   = 3% x beta x 0.5 x AFC / 12                                  Rs
 *   E3   = E1 - E2                                                     kWh
 *   E7   = cumulative saleable - annual saleable design energy         kWh
 *   EE1  = E8 x A12,   EE2 = E7 x A13                                  Rs
 *
 * Half of AFC is recovered through the capacity charge and half through the
 * energy charge, which is why 0.5 appears in both C2 and A12: deriving the ECR
 * from the same AFC is what keeps the two halves adding back to one AFC.
 *
 * Energy is in kWh throughout, matching the printed bill. Design energy (A2,
 * A5, A6) stays in MWh, also as printed.
 */
import db from '../db/index.js';
import { newId } from '../util.js';
import {
  daysInMonth, daysInYear, resolveAnnualAfc, PAFM_CAP_PCT,
} from './cercHydroBilling.js';
import { computeBetaFromAnnualAfc } from './betaFactor.js';
import { canonicalKey } from './hydroBeneficiaryNames.js';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * A hydro station bill is settled in whole rupees.
 *
 * The sheets print ".00" against every amount, but the amount itself never
 * carries paise: September 2026 states NJHPS's capacity charge as 883,760,005
 * where the formula gives 883,760,004.72, and its energy charge as
 * 1,142,482,893 against 1,142,482,893.36. Rampur's β incentive is printed
 * 9,807,548 on a raw 9,807,547.5. Rounding half up to the rupee is what
 * reproduces the issued bills.
 */
const money = (v) => Math.round(num(v));

/**
 * Rupees to the paisa — what `apportion` splits in unless a caller says
 * otherwise, so the thermal bill and the hydro claims keep the grain they had.
 */
const paise = (v) => Math.round(num(v) * 100) / 100;

/** kWh is printed to one decimal on the bill. */
const kwh = (v) => Math.round(num(v) * 10) / 10;

/** Allocation percentages carry six decimals on the REA sheet. */
const pct = (v) => Math.round(num(v) * 1e6) / 1e6;

/**
 * The financial year a billing month falls in. April starts the year, so
 * 2026-06 is FY 2026-2027 and 2027-03 is still FY 2026-2027 — which matters
 * because the annual design energy cap (A6) resets with the financial year.
 */
export function financialYearOf(periodMonth) {
  const m = String(periodMonth || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const start = mo >= 4 ? y : y - 1;
  return `${start}-${start + 1}`;
}

/** The months of a financial year, in billing order, as YYYY-MM. */
export function monthsOfFinancialYear(fy) {
  const m = String(fy || '').match(/^(\d{4})-(\d{4})$/);
  if (!m) return [];
  const start = Number(m[1]);
  const out = [];
  for (let i = 0; i < 12; i += 1) {
    const mo = ((3 + i) % 12) + 1;
    const y = mo >= 4 ? start : start + 1;
    out.push(`${y}-${String(mo).padStart(2, '0')}`);
  }
  return out;
}

/**
 * Energy Charge Rate, Rs/kWh, rounded to the three decimals the bill prints.
 *
 * The rounding is not cosmetic: the bill states EE1 as E8 x A12, and A12 is the
 * three-decimal rate on its face. Billing on the unrounded rate instead moves
 * NJHPS's monthly energy charge by more than a lakh of rupees against the
 * issued bill, so the printed rate is the rate.
 */
export function computeEcr3(afc, designEnergyMwh, auxPct, fehsPct) {
  const denom = num(designEnergyMwh) * (100 - num(auxPct)) * (100 - num(fehsPct));
  if (!(num(afc) > 0) || !(denom > 0)) return null;
  return Math.round(((num(afc) * 0.5 * 10) / denom) * 1000) / 1000;
}

/**
 * Which row of a split carries the rounding residue.
 *
 * The station decides this, not the arithmetic: SJVN carries the residue of
 * every column of a hydro bill on J & K, which is why September's energy column
 * shows J & K 96,377,776 where its own kWh at the ECR round to 96,377,778. The
 * row is flagged in the allocation master and passed in, so the engine never
 * matches a beneficiary by name. With nothing flagged the residue falls on the
 * largest share, where it is proportionally smallest — what the thermal bill
 * and the claim splits still do.
 */
function residueRowOf(weights, balanceIndex) {
  if (Number.isInteger(balanceIndex) && balanceIndex >= 0 && balanceIndex < weights.length) {
    return balanceIndex;
  }
  let big = 0;
  for (let i = 1; i < weights.length; i += 1) if (weights[i] > weights[big]) big = i;
  return big;
}

/**
 * One share of `total`, worked out the way a sheet is: `total x weight / divisor`.
 *
 * Done in integers where both sides are exact, because the figure that matters
 * is often exactly half a rupee and binary arithmetic lands either side of it.
 * A whole-rupee total against a six-decimal percentage is the case on every
 * hydro bill, and there the product can run past what a double holds exactly, so
 * it is multiplied as a big integer and halved up at the end.
 */
function shareOf(total, weight, divisor) {
  const micro = Math.round(weight * 1e6);
  if (Number.isInteger(total) && Number.isInteger(divisor)
    && Math.abs(weight * 1e6 - micro) < 1e-6 && Math.abs(total) <= Number.MAX_SAFE_INTEGER) {
    const n = BigInt(total) * BigInt(micro);
    const d = BigInt(divisor) * 1000000n;
    // The whole part exactly, then the fraction from two small numbers — so a
    // share of a half is a half, and the caller's rounding decides it rather
    // than a bit lost in the multiplication.
    return Number(n / d) + Number(n % d) / Number(d);
  }
  return (total * weight) / divisor;
}

/**
 * Split `total` across `weights` so the parts sum to exactly `total`.
 *
 * Apportioning a bill by percentages that are themselves rounded to six
 * decimals leaves a residue of a rupee or two. Dropping it would mean the
 * beneficiary rows do not add up to the station's charge — the first thing
 * anyone checking the bill adds up — so one row takes it: `balanceIndex` when
 * the caller knows which, else the largest share.
 */
export function apportion(total, weights, round = paise, balanceIndex = null) {
  const w = weights.map(num);
  const rawSum = w.reduce((a, b) => a + b, 0);
  if (!(rawSum > 0)) return w.map(() => 0);
  // A set of percentages closes on a hundred, but fifteen six-decimal figures
  // added up in binary come to 100.00000000000001 — and dividing by that instead
  // of by a hundred turns a share of exactly half a rupee into one a hair under,
  // which then rounds the other way. GoHP's June 2026 capacity is 25% of
  // 89,38,40,894: half a rupee exactly, billed 22,34,60,224 and not …223. So a
  // sum that is a hundred to within a millionth is taken as a hundred.
  const sum = Math.abs(rawSum - 100) < 1e-6 ? 100 : rawSum;
  const parts = w.map((x) => round(shareOf(num(total), x, sum)));
  const residue = round(num(total) - parts.reduce((a, b) => a + b, 0));
  if (residue !== 0) {
    const at = residueRowOf(w, balanceIndex);
    parts[at] = round(parts[at] + residue);
  }
  return parts;
}

/**
 * Each beneficiary's own energy at a rate, trued up to the station's charge.
 *
 * The bill states the energy charge row by row as {that beneficiary's kWh} x
 * A12 — Chandigarh's 15,066,995 kWh at 1.479 is the 22,284,086 September
 * prints — rather than as a share of EE1. The two differ by a rupee or two
 * because the rate is the three-decimal printed one, and the column still has
 * to add back to EE1, so the difference goes on the balancing row.
 */
export function chargeOwnEnergy(total, energyKwh, rate, balanceIndex = null) {
  const own = energyKwh.map(num);
  const parts = own.map((e) => money(e * num(rate)));
  const residue = money(num(total) - parts.reduce((a, b) => a + b, 0));
  if (residue !== 0) {
    const at = residueRowOf(own, balanceIndex);
    parts[at] = money(parts[at] + residue);
  }
  return parts;
}

/**
 * Derive the charging percentages from the stored REA allocation.
 *
 * Only pct_rea (allocation sheet column B) is held in the master. The free
 * energy to the home state is carved out of the home state's own share, and
 * the remainder is scaled back up to 100% so it can apportion charges:
 *
 *   C = B, less FEHS for the home state          -> sums to 100 - FEHS
 *   D = C / (1 - FEHS/100)                       -> sums to 100
 *
 * On NJHPS with FEHS 12: GoHP's 34.000000 becomes 22.000000 and then 25.000000,
 * while Chandigarh's 1.714551 passes through to 1.948353.
 *
 * Column D has to close on exactly 100, because the whole capacity charge is
 * apportioned on it. Scaling each row by itself leaves it a millionth over or
 * short — Rampur's September sheet adds to 99.999999 that way — so the row the
 * station balances its columns on takes the difference, as it does on the
 * printed sheet, where J & K shows 8.632149 against the 8.632148 its own share
 * scales to.
 */
export function deriveAllocationColumns(rows, fehsPct) {
  const fehs = num(fehsPct);
  const retained = (100 - fehs) / 100;
  if (!(retained > 0)) throw new Error(`Free energy to home state is ${fehs}% — nothing is left to bill`);
  const out = rows.map((r) => {
    const b = num(r.pct_rea);
    const c = r.is_home_state ? b - fehs : b;
    if (c < 0) {
      throw new Error(
        `Home state ${r.beneficiary_name} holds ${b}% of the station but ${fehs}% free energy is carved out of it`,
      );
    }
    // Where the sheet states column D, bill on the figure the sheet prints.
    // Dividing C by the retained share reproduces it for all but a handful of
    // the discom rows, where the sixth decimal lands the other side of a tie —
    // and on Nathpa Jhakri that sixth decimal is nine rupees of capacity charge.
    const stated = num(r.pct_proportionate);
    return {
      ...r,
      pct_rea: pct(b),
      pct_excl_free: pct(c),
      pct_proportionate: stated > 0 ? pct(stated) : pct(c / retained),
      pct_proportionate_is_stated: stated > 0 ? 1 : 0,
    };
  });

  // A sheet that states its own column D already balances on 100, so the
  // balancing row is only worked out where the column was derived.
  const at = out.findIndex((r) => num(r.is_rounding_balance) === 1);
  if (at >= 0 && !out[at].pct_proportionate_is_stated) {
    const others = out.reduce((a, r, i) => (i === at ? a : a + r.pct_proportionate), 0);
    out[at] = { ...out[at], pct_proportionate: pct(100 - others) };
  }
  return out;
}

/**
 * The allocation master in force for a station on a given month, with the
 * charging percentages derived.
 */
export function getAllocations(contractId, periodMonth, fehsPct) {
  const asOf = `${periodMonth}-01`;
  const rows = db.prepare(`
    SELECT * FROM hydro_beneficiary_allocations
    WHERE contract_id = ? AND is_active = 1
      AND effective_from <= ?
      AND (effective_to IS NULL OR effective_to >= ?)
    ORDER BY COALESCE(sr_no, 9999), beneficiary_name
  `).all(contractId, asOf, asOf);
  return deriveAllocationColumns(rows, fehsPct);
}

/**
 * Energy billed for this station earlier in the same financial year.
 *
 * The cumulative rows E4 and E5 on the bill are running totals across the
 * financial year, and E7 — energy beyond the annual design energy — is only
 * meaningful against them. Reading them back off the issued bills is what keeps
 * a month from being billed as if it were the first of the year.
 *
 * Revisions are excluded: a revision restates a month that is already counted,
 * so adding it would count that month twice.
 */
export function priorCumulative(contractId, periodMonth, { excludeBillId = null } = {}) {
  const fy = financialYearOf(periodMonth);
  const months = monthsOfFinancialYear(fy).filter((m) => m < periodMonth);
  if (!months.length) return { scheduled: 0, free: 0, months: [] };
  const placeholders = months.map(() => '?').join(',');

  // The energy account for each earlier month of the year, the final one where
  // the month has been closed and the provisional one until then. The running
  // totals are the account's, not the platform's billing history: the September
  // 2026 bill carries 4,65,19,58,200 kWh against the year, which is April to
  // September of the account whatever has or has not been billed in between.
  const accounts = db.prepare(`
    SELECT period_month,
           energy_mwh * 1000 AS scheduled_kwh,
           free_energy_mwh * 1000 AS free_kwh
    FROM energy_data
    WHERE contract_id = ? AND period_month IN (${placeholders})
      AND COALESCE(status, '') <> 'SUPERSEDED'
    ORDER BY period_month, CASE data_type WHEN 'FINAL' THEN 0 ELSE 1 END
  `).all(contractId, ...months);
  const byMonth = new Map();
  for (const r of accounts) if (!byMonth.has(r.period_month)) byMonth.set(r.period_month, r);

  // A month with no account falls back to what it was billed on, so a station
  // whose earlier months were keyed in by hand still carries its year.
  const billed = db.prepare(`
    SELECT billing_month, e1_ex_bus_scheduled_kwh, e2_free_power_kwh
    FROM hydro_station_bills
    WHERE contract_id = ? AND status <> 'CANCELLED' AND bill_kind <> 'REVISION'
      AND billing_month IN (${placeholders})
      AND (? IS NULL OR id <> ?)
    ORDER BY billing_month, CASE bill_kind WHEN 'FINAL' THEN 0 ELSE 1 END, created_at
  `).all(contractId, ...months, excludeBillId, excludeBillId);
  for (const r of billed) {
    // One row per month, so a month billed provisionally and then finally is
    // counted once rather than twice.
    if (byMonth.has(r.billing_month)) continue;
    byMonth.set(r.billing_month, {
      period_month: r.billing_month,
      scheduled_kwh: num(r.e1_ex_bus_scheduled_kwh),
      free_kwh: num(r.e2_free_power_kwh),
    });
  }

  const used = [...byMonth.keys()].sort();
  return {
    scheduled: kwh(used.reduce((a, m) => a + num(byMonth.get(m).scheduled_kwh), 0)),
    free: kwh(used.reduce((a, m) => a + num(byMonth.get(m).free_kwh), 0)),
    months: used,
  };
}

// The availability cap lives with the other CERC constants, and both billing
// paths apply it; re-exported here because this is the module the bill run
// reads its tariff constants from.
export { PAFM_CAP_PCT };

/**
 * The rate energy beyond the annual design energy is billed at, Rs/kWh.
 *
 * It is not the ECR. Both stations print A13 = 1.300 on their September 2026
 * bills — Nathpa Jhakri against an ECR of 1.479 and Rampur against 2.425 —
 * because the excess rate comes off the tariff order rather than out of the
 * AFC. A station with its own rate on file bills on that; this is the backstop
 * for one that has not been given it yet.
 */
export const DEFAULT_ECR_EXCESS_RATE = 1.3;

const YEAR_TARIFF_FIELDS = ['annual_afc', 'ecr_excess_rate', 'napaf_percent', 'annual_design_energy_mwh', 'normative_aux'];

/** The tariff row on file for a station and the financial year a month falls in, if any. */
export function stationTariffFor(contractId, periodMonth) {
  if (!contractId) return null;
  return db.prepare('SELECT * FROM hydro_station_tariffs WHERE contract_id = ? AND financial_year = ?')
    .get(contractId, financialYearOf(periodMonth)) || null;
}

/**
 * The contract as it bills in a given month: its own constants, with the
 * financial year's figures over them where the year has any on file.
 */
export function contractForMonth(contract, periodMonth) {
  const year = stationTariffFor(contract?.id, periodMonth);
  if (!year) return contract;
  const out = { ...contract };
  for (const f of YEAR_TARIFF_FIELDS) if (year[f] != null) out[f] = year[f];
  return out;
}

/**
 * Compute the station's charges for one month.
 *
 * `contract` supplies the tariff constants (AFC, design energy, AUX, FEHS,
 * NAPAF, installed capacity). Everything that varies month to month — the
 * scheduled energy, the achieved availability, the certified beta — is passed
 * in, because it comes off the Regional Energy Account rather than the contract.
 */
export function computeStationBill({
  contract: contractAsHeld,
  periodMonth,
  exBusScheduledKwh,
  freePowerKwh,
  pafmPercent,
  betaValue,
  priorScheduledKwh = 0,
  priorFreeKwh = 0,
  ecrExcessOverride = null,
  nrldcTotalFee = 0,
  ursNrKwh = 0,
}) {
  // A month, not just four digits and two: "2026-13" used to go through and be
  // billed as a thirteenth month of the year.
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodMonth || ''))) {
    throw new Error(`billing_month must be YYYY-MM, got "${periodMonth}"`);
  }

  const contract = contractForMonth(contractAsHeld, periodMonth);
  const afc = resolveAnnualAfc(contract);
  const de = num(contract.annual_design_energy_mwh);
  const aux = num(contract.normative_aux);
  const fehs = num(contract.free_energy_home_state);
  const napaf = num(contract.napaf_percent) || 87;
  const ic = num(contract.capacity_mw) || null;

  if (!(afc > 0)) throw new Error('Contract has no Annual Fixed Charges (AFC) — set annual_afc before billing');
  if (!(de > 0)) throw new Error('Contract has no Annual Design Energy — set annual_design_energy_mwh before billing');
  if (!(napaf > 0)) throw new Error('Contract has no NAPAF — set napaf_percent before billing');

  const ndm = daysInMonth(periodMonth);
  const ndy = daysInYear(periodMonth);

  // ─── A block: the tariff constants and the rates that fall out of them ───
  const a5 = (de * (100 - aux)) / 100;
  const a6 = (de * (100 - aux) * (100 - fehs)) / 10000;
  const a12 = computeEcr3(afc, de, aux, fehs);
  if (a12 == null) throw new Error('Energy Charge Rate could not be derived — check AFC, design energy, AUX and FEHS');
  // Energy beyond the annual design energy has its own rate, taken in the order
  // the desk can override it: a rate keyed on this bill, then the financial
  // year's tariff row (already merged into `contract` above), then the
  // contract's own rate, then the tariff order's 1.300. Never A12 — both
  // stations bill the excess at 1.300 while their ECRs stand at 1.479 and 2.425.
  const a13 = ecrExcessOverride != null && ecrExcessOverride !== ''
    ? num(ecrExcessOverride)
    : (num(contract.ecr_excess_rate) > 0 ? num(contract.ecr_excess_rate) : DEFAULT_ECR_EXCESS_RATE);

  // ─── C block: capacity charges, inclusive of the beta incentive ───
  // PAFM defaults to NAPAF so a month whose availability has not yet been
  // certified bills at normative rather than at zero.
  // The REA publishes PAFM already capped; the cap is applied here too so a
  // figure keyed in by hand cannot bill availability beyond it.
  const pafm = Math.min(pafmPercent == null || pafmPercent === '' ? napaf : num(pafmPercent), PAFM_CAP_PCT);
  const c2 = money(afc * 0.5 * (ndm / ndy) * (pafm / napaf));
  const beta = computeBetaFromAnnualAfc(afc, betaValue, contract.project_type);
  const c4 = money(beta.incentive);
  const c5 = money(c2 + c4);

  // ─── E block: energy, this month and cumulative for the financial year ───
  const e1 = kwh(exBusScheduledKwh);
  // The REA states the free power actually accounted, and that figure is the
  // one every issued bill carries: September's NJHPS account gives 105,336,410
  // kWh where 12% of E1 is 105,336,750, and Rampur's 31,383,745 against
  // 31,383,622. So the contracted FEHS keeps a month draftable before the REA
  // carries that line, but a bill drafted on it is a few hundred rupees out by
  // construction, which is why the bill says so rather than hiding it.
  const e2Derived = freePowerKwh == null || freePowerKwh === '';
  const e2 = e2Derived ? kwh((e1 * fehs) / 100) : kwh(freePowerKwh);
  if (e2 > e1) throw new Error(`Free power (${e2} kWh) exceeds the energy scheduled for the month (${e1} kWh)`);
  const e3 = kwh(e1 - e2);

  // Un-requisitioned surplus — energy the station scheduled that no beneficiary
  // is billed for, because its supply was regulated. It comes off the saleable
  // energy before anything is charged on it; on a month with no regulation it is
  // zero and every figure below is exactly what it would have been without it.
  const urs = kwh(ursNrKwh);
  if (urs < 0) throw new Error('Un-requisitioned surplus cannot be negative');
  if (urs > e3) {
    throw new Error(`Un-requisitioned surplus (${urs} kWh) exceeds the saleable energy for the month (${e3} kWh)`);
  }
  const e3Billable = kwh(e3 - urs);

  const e4 = kwh(num(priorScheduledKwh) + e1);
  const e5 = kwh(num(priorFreeKwh) + e2);
  const e6 = kwh(e4 - e5);

  // Energy beyond the station's annual saleable design energy. The bill states
  // this as {cumulative saleable} - {annual saleable design energy}; capping it
  // at this month's saleable energy is what that means once the cap has already
  // been passed in an earlier month, when the whole of this month is beyond it.
  const annualSaleableKwh = a6 * 1000;
  const e7 = kwh(Math.min(e3Billable, Math.max(0, e6 - annualSaleableKwh)));
  const e8 = kwh(e3Billable - e7);

  // ─── EE block ───
  const ee1 = money(e8 * a12);
  const ee2 = money(e7 * a13);
  const total = money(c5 + ee1 + ee2);

  return {
    financial_year: financialYearOf(periodMonth),
    a1_afc: money(afc),
    a2_design_energy_mwh: de,
    a3_aux_pct: aux,
    a4_fehs_pct: fehs,
    a5_ex_bus_design_energy_mwh: Math.round(a5 * 1000) / 1000,
    a6_ex_bus_saleable_design_energy_mwh: Math.round(a6 * 1000) / 1000,
    a7_installed_capacity_mw: ic,
    a8_days_in_month: ndm,
    a9_days_in_year: ndy,
    a11_napaf_pct: napaf,
    a12_ecr: a12,
    a13_ecr_excess: a13,

    c1_pafm_pct: Math.round(pafm * 1000) / 1000,
    c2_capacity_charge: c2,
    c3_beta_factor: beta.beta,
    c4_beta_incentive: c4,
    c4_beta_note: beta.eligible ? `β ${beta.beta} — incentive payable` : beta.reason,
    c5_total_capacity_charge: c5,

    e1_ex_bus_scheduled_kwh: e1,
    e2_free_power_kwh: e2,
    e3_saleable_scheduled_kwh: e3,
    urs_nr_kwh: urs,
    // What the beneficiaries are actually billed on, once the regulated energy
    // is out. Equal to E3 whenever nothing was regulated.
    e3_billable_kwh: e3Billable,
    e4_cum_scheduled_kwh: e4,
    e5_cum_free_power_kwh: e5,
    e6_cum_saleable_kwh: e6,
    e7_excess_kwh: e7,
    e8_upto_design_kwh: e8,

    ee1_energy_charge: ee1,
    ee2_excess_energy_charge: ee2,
    total_charges: total,
    nrldc_total_fee: money(nrldcTotalFee),

    // Not persisted — the annual cap the E7/E8 split was made against, which is
    // worth showing on screen but is a restatement of A6.
    _annualSaleableKwh: annualSaleableKwh,
    // Not persisted — whether E2 was taken from the REA or derived from the
    // contracted FEHS. The derived figure is never the one the account states,
    // so a bill carrying it is a draft until the account is in.
    _e2IsDerived: e2Derived,
  };
}

/**
 * Each beneficiary's ex-bus saleable scheduled energy for the month.
 *
 * The authoritative figure is the Regional Energy Account's own table D2,
 * "Energy Scheduled To the Beneficiaries from CS Hydro Stations", which states
 * it per beneficiary rather than leaving it to be derived. Deriving it from the
 * allocation percentage instead lands a few thousand kWh out — on NJHPS for
 * June 2026 the REA gives Chandigarh 12,539,615 kWh where the percentage gives
 * 12,536,087, because a share rounded to six decimals is not the number the
 * energy was actually scheduled on.
 *
 * So the REA's figures are used whenever the desk supplies them, and the
 * percentage split remains the fallback for a month whose D2 is not to hand.
 *
 * Supplying them is all-or-nothing and has to add up to E3: a partly-keyed
 * column that silently derived the rest would tie to the station total while
 * being wrong beneficiary by beneficiary, which is precisely the failure this
 * exists to remove.
 */
function resolveActualEnergy(bill, allocations, weights, scheduledEnergy, balanceIndex) {
  if (!scheduledEnergy || Object.keys(scheduledEnergy).length === 0) {
    return apportion(bill.e3_saleable_scheduled_kwh, weights, kwh, balanceIndex);
  }

  // The REA and the allocation sheet do not always spell a beneficiary the same
  // way — "J & K" against "J&K", and
  // "Chandigarh" where it says "CHANDIGARH". Making the desk retype a pasted
  // column to match is how a figure lands on the wrong row, so a name that is
  // not an exact match is matched on its letters and digits alone. Two
  // beneficiaries that would read the same that way are never guessed between.
  // Matched on the letters and digits alone, and on the names one party is
  // known by: the account writes TPDDL where Rampur's sheet prints Tata Power
  // Delhi Distribution in full, and a month's energy entered under one of them
  // has to reach the beneficiary listed under the other.
  const exact = new Set(allocations.map((r) => r.beneficiary_name));
  const byKey = new Map();
  for (const r of allocations) {
    const k = canonicalKey(r.beneficiary_name);
    byKey.set(k, byKey.has(k) ? null : r.beneficiary_name); // null: more than one reads this way
  }

  const energy = {};
  const pastedAs = {};
  const strays = [];
  for (const [name, value] of Object.entries(scheduledEnergy)) {
    const match = exact.has(name) ? name : byKey.get(canonicalKey(name));
    if (match === null) {
      throw new Error(`"${name}" could be more than one beneficiary of this station — enter it exactly as the allocation names it`);
    }
    if (match === undefined) { strays.push(name); continue; }
    if (match in energy) {
      throw new Error(`Scheduled energy for ${match} was given twice, as "${pastedAs[match]}" and "${name}"`);
    }
    energy[match] = value;
    pastedAs[match] = name;
  }
  if (strays.length) {
    throw new Error(
      `Scheduled energy was given for ${strays.join(', ')}, which ${strays.length === 1 ? 'is not a beneficiary' : 'are not beneficiaries'} of this station`,
    );
  }

  const missing = allocations.filter((r) => energy[r.beneficiary_name] == null);
  if (missing.length) {
    throw new Error(
      `Scheduled energy is missing for ${missing.map((r) => r.beneficiary_name).join(', ')} — give the REA figure for every beneficiary, or none and let it be derived`,
    );
  }

  const values = allocations.map((r) => {
    const v = kwh(energy[r.beneficiary_name]);
    if (v < 0) throw new Error(`${r.beneficiary_name} has negative scheduled energy`);
    return v;
  });

  const total = kwh(values.reduce((a, b) => a + b, 0));
  const e3 = kwh(bill.e3_saleable_scheduled_kwh);
  if (Math.abs(total - e3) > 1) {
    throw new Error(
      `Scheduled energy totals ${total} kWh across the beneficiaries but the station's saleable energy for the month is ${e3} kWh — the two must agree`,
    );
  }
  return values;
}

/**
 * Split the station's charges across its beneficiaries.
 *
 * Charges are apportioned on the proportionate percentage (column D), which is
 * the allocation net of free power scaled back to 100%. NRLDC fees are split on
 * the REA percentage (column B) instead: those fees are levied on the station's
 * whole capacity allocation, free power included, so the home state carries its
 * full share of them.
 */
export function allocateBeneficiaries(bill, allocations, { deductions = null, scheduledEnergy = null } = {}) {
  if (!allocations.length) throw new Error('No beneficiary allocation is in force for this station and month');

  const totalD = allocations.reduce((a, r) => a + num(r.pct_proportionate), 0);
  const totalB = allocations.reduce((a, r) => a + num(r.pct_rea), 0);
  // A percentage set that does not close on 100 would silently under- or
  // over-bill the station, so it is refused rather than normalised away.
  if (Math.abs(totalD - 100) > 0.01) {
    throw new Error(`Beneficiary allocations total ${totalD.toFixed(6)}% of charges, not 100% — fix the allocation master`);
  }
  if (Math.abs(totalB - 100) > 0.01) {
    throw new Error(`REA allocations total ${totalB.toFixed(6)}%, not 100% — fix the allocation master`);
  }

  const w = allocations.map((r) => num(r.pct_proportionate));
  const wRea = allocations.map((r) => num(r.pct_rea));

  // The row the station balances its columns on, flagged in the allocation
  // master — J & K on both stations. -1, when no row carries the flag, leaves
  // every residue on the largest share as it was before.
  const balanceIndex = allocations.findIndex((r) => num(r.is_rounding_balance) === 1);

  const capacity = apportion(bill.c5_total_capacity_charge, w, money, balanceIndex);
  const nrldc = apportion(bill.nrldc_total_fee, wRea, money, balanceIndex);

  // ─── Regulation of power ───
  // Each beneficiary's entitlement on its share is the ACTUAL SCHEDULED ENERGY
  // of the exclusion screen; what is withheld from a regulated beneficiary is
  // the DEDUCTED SCHEDULED ENERGY, and what is left is what it is billed for.
  const urs = kwh(bill.urs_nr_kwh ?? 0);
  const actual = resolveActualEnergy(bill, allocations, w, scheduledEnergy, balanceIndex);
  const deducted = allocations.map((r) => kwh(deductions?.[r.beneficiary_name] ?? 0));

  const deductedTotal = kwh(deducted.reduce((a, b) => a + b, 0));
  // The two figures the desk is told to reconcile: what was taken off the
  // regulated beneficiaries has to be exactly the surplus the REA reports, or
  // the station is billing for energy it did not allocate to anyone.
  if (Math.abs(deductedTotal - urs) > 0.1) {
    throw new Error(
      `Deducted scheduled energy totals ${deductedTotal} kWh but the un-requisitioned surplus is ${urs} kWh — the two must agree before the bill can be raised`,
    );
  }
  for (let i = 0; i < allocations.length; i += 1) {
    if (deducted[i] < 0) {
      throw new Error(`${allocations[i].beneficiary_name} has a negative deduction`);
    }
    if (deducted[i] > actual[i] + 0.1) {
      throw new Error(
        `${allocations[i].beneficiary_name} was scheduled ${actual[i]} kWh but ${deducted[i]} kWh is being deducted from it`,
      );
    }
  }

  // What is left after the deduction is what carries the energy charge, so the
  // billed column adds to the station's own billable energy rather than to E3.
  // With nothing regulated this is the entitlement unchanged, so one expression
  // covers both cases.
  const saleable = actual.map((a, i) => kwh(a - deducted[i]));
  const upto = apportion(bill.e8_upto_design_kwh, saleable, kwh, balanceIndex);
  const excess = apportion(bill.e7_excess_kwh, saleable, kwh, balanceIndex);

  // Each beneficiary's own energy at the station's rate, each band at its own
  // rate, trued up so the columns add back to EE1 and EE2. When a band carries
  // no energy every row of it is zero, which is what the bills print for the
  // excess band — none of the seven months billed so far has passed the annual
  // design energy.
  const chargeUpto = chargeOwnEnergy(bill.ee1_energy_charge, upto, bill.a12_ecr, balanceIndex);
  const chargeExcess = chargeOwnEnergy(bill.ee2_excess_energy_charge, excess, bill.a13_ecr_excess, balanceIndex);

  return allocations.map((r, i) => {
    const energyTotal = money(chargeUpto[i] + chargeExcess[i]);
    return {
      sr_no: r.sr_no || i + 1,
      beneficiary_name: r.beneficiary_name,
      beneficiary_id: r.beneficiary_id || null,
      parent_state: r.parent_state || null,
      pct_incl_free: r.pct_incl_free == null ? null : pct(r.pct_incl_free),
      pct_rea: r.pct_rea,
      pct_excl_free: r.pct_excl_free,
      pct_proportionate: r.pct_proportionate,
      capacity_charge: capacity[i],
      actual_scheduled_energy_kwh: actual[i],
      deducted_scheduled_energy_kwh: deducted[i],
      is_regulated: deducted[i] > 0 ? 1 : 0,
      saleable_energy_kwh: saleable[i],
      energy_upto_design_kwh: upto[i],
      energy_excess_kwh: excess[i],
      energy_charge_upto: chargeUpto[i],
      energy_charge_excess: chargeExcess[i],
      energy_charge_total: energyTotal,
      nrldc_fee: nrldc[i],
      total_charges: money(capacity[i] + energyTotal),
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Seed
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The NJHPS beneficiary allocation, month by month through FY 2026-2027.
 *
 * The sheet moves every month, because the Regional Energy Account it is drawn
 * from does: by July Uttarakhand's share of the station was nil and Punjab's had
 * grown by as much, and in September Uttarakhand had dropped off the account
 * altogether. So the master is seeded as the run of monthly sheets the station's
 * own bills were raised on — the April bill is headed "as per REA dated
 * 01.05.2026", June's "as per Revised REA dated 01.07.2026", August's "as per
 * REA Amendment dated 03.08.2026" — and not as one sheet standing for the year.
 *
 * pct_incl_free is column A of the sheet and pct_rea column B: the same figures
 * except for Himachal, where the share of Sale of Rights is reallocated to
 * HPSEB, which is why April shows GoHP 36.976546 in column A against 34.000000
 * in column B and HPSEB nil against 2.976546. Delhi and Rajasthan are held as
 * their discoms, since that is who the station bills: TPDDL and BSES Yamuna
 * carry fixed shares and BSES Rajdhani takes what is left of Delhi's.
 *
 * J & K carries is_rounding_balance, because that is the row the issued sheets
 * put the rounding residue on — in the capacity, energy and NRLDC columns alike.
 */
const NJHPS_SHEETS = [
  // 2026-04: A 100.000000, B 100.000000, 15 parties
  ['2026-04-01', '2026-04-30', [
    { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.711940, pct_rea: 1.711940, pct_proportionate: 1.945386 },
    { sr_no: 2, beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_incl_free: 2.905400, pct_rea: 2.905400, pct_proportionate: 3.301591 },
    { sr_no: 3, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 6.269807, pct_rea: 6.269807, pct_proportionate: 7.124781 },
    { sr_no: 4, beneficiary_name: 'BSES YAMUNA POWER', parent_state: 'DELHI', pct_incl_free: 2.405400, pct_rea: 2.405400, pct_proportionate: 2.733409 },
    { sr_no: 5, beneficiary_name: 'GoHP', pct_incl_free: 36.976546, pct_rea: 34.000000, pct_proportionate: 25.000000, is_home_state: 1 },
    { sr_no: 6, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.976546, pct_proportionate: 3.382439 },
    { sr_no: 7, beneficiary_name: 'HARYANA', pct_incl_free: 4.270000, pct_rea: 4.270000, pct_proportionate: 4.852273 },
    { sr_no: 8, beneficiary_name: 'J&K', pct_incl_free: 8.688484, pct_rea: 8.688484, pct_proportionate: 9.873277, is_rounding_balance: 1 },
    { sr_no: 9, beneficiary_name: 'PUNJAB', pct_incl_free: 10.130000, pct_rea: 10.130000, pct_proportionate: 11.511364 },
    { sr_no: 10, beneficiary_name: 'MPPMCL', pct_incl_free: 0.175009, pct_rea: 0.175009, pct_proportionate: 0.198874 },
    { sr_no: 11, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.042442, pct_rea: 3.042442, pct_proportionate: 3.457321 },
    { sr_no: 12, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 4.292438, pct_rea: 4.292438, pct_proportionate: 4.877770 },
    { sr_no: 13, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.895988, pct_rea: 3.895988, pct_proportionate: 4.427259 },
    { sr_no: 14, beneficiary_name: 'UTTARAKHAND', pct_incl_free: 0.506546, pct_rea: 0.506546, pct_proportionate: 0.575620 },
    { sr_no: 15, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 14.730000, pct_rea: 14.730000, pct_proportionate: 16.738636 },
  ]],
  // 2026-05: A 100.000000, B 100.000000, 15 parties
  ['2026-05-01', '2026-05-31', [
    { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.711940, pct_rea: 1.711940, pct_proportionate: 1.945386 },
    { sr_no: 2, beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_incl_free: 2.905400, pct_rea: 2.905400, pct_proportionate: 3.301591 },
    { sr_no: 3, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 6.269807, pct_rea: 6.269807, pct_proportionate: 7.124781 },
    { sr_no: 4, beneficiary_name: 'BSES YAMUNA POWER', parent_state: 'DELHI', pct_incl_free: 2.405400, pct_rea: 2.405400, pct_proportionate: 2.733409 },
    { sr_no: 5, beneficiary_name: 'GoHP', pct_incl_free: 36.470000, pct_rea: 34.000000, pct_proportionate: 25.000000, is_home_state: 1 },
    { sr_no: 6, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.470000, pct_proportionate: 2.806818 },
    { sr_no: 7, beneficiary_name: 'HARYANA', pct_incl_free: 5.536364, pct_rea: 5.536364, pct_proportionate: 6.291323 },
    { sr_no: 8, beneficiary_name: 'J&K', pct_incl_free: 7.844242, pct_rea: 7.844242, pct_proportionate: 8.913911, is_rounding_balance: 1 },
    { sr_no: 9, beneficiary_name: 'PUNJAB', pct_incl_free: 10.130000, pct_rea: 10.130000, pct_proportionate: 11.511364 },
    { sr_no: 10, beneficiary_name: 'MPPMCL', pct_incl_free: 0.175009, pct_rea: 0.175009, pct_proportionate: 0.198874 },
    { sr_no: 11, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.973830, pct_rea: 2.973830, pct_proportionate: 3.379353 },
    { sr_no: 12, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 4.195637, pct_rea: 4.195637, pct_proportionate: 4.767769 },
    { sr_no: 13, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.808128, pct_rea: 3.808128, pct_proportionate: 4.327418 },
    { sr_no: 14, beneficiary_name: 'UTTARAKHAND', pct_incl_free: 0.844243, pct_rea: 0.844243, pct_proportionate: 0.959367 },
    { sr_no: 15, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 14.730000, pct_rea: 14.730000, pct_proportionate: 16.738636 },
  ]],
  // 2026-06: A 100.000000, B 100.000000, 15 parties
  ['2026-06-01', '2026-06-30', [
    { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.714551, pct_rea: 1.714551, pct_proportionate: 1.948353 },
    { sr_no: 2, beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_incl_free: 2.905400, pct_rea: 2.905400, pct_proportionate: 3.301591 },
    { sr_no: 3, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 5.851416, pct_rea: 5.851416, pct_proportionate: 6.649336 },
    { sr_no: 4, beneficiary_name: 'BSES YAMUNA POWER', parent_state: 'DELHI', pct_incl_free: 2.405400, pct_rea: 2.405400, pct_proportionate: 2.733409 },
    { sr_no: 5, beneficiary_name: 'GoHP', pct_incl_free: 36.470000, pct_rea: 34.000000, pct_proportionate: 25.000000, is_home_state: 1 },
    { sr_no: 6, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.470000, pct_proportionate: 2.806818 },
    { sr_no: 7, beneficiary_name: 'HARYANA', pct_incl_free: 5.750689, pct_rea: 5.750689, pct_proportionate: 6.534874 },
    { sr_no: 8, beneficiary_name: 'J&K', pct_incl_free: 7.423054, pct_rea: 7.423054, pct_proportionate: 8.435290, is_rounding_balance: 1 },
    { sr_no: 9, beneficiary_name: 'PUNJAB', pct_incl_free: 11.356856, pct_rea: 11.356856, pct_proportionate: 12.905518 },
    { sr_no: 10, beneficiary_name: 'MPPMCL', pct_incl_free: 0.172814, pct_rea: 0.172814, pct_proportionate: 0.196380 },
    { sr_no: 11, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.810239, pct_rea: 2.810239, pct_proportionate: 3.193453 },
    { sr_no: 12, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.964832, pct_rea: 3.964832, pct_proportionate: 4.505492 },
    { sr_no: 13, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.598641, pct_rea: 3.598641, pct_proportionate: 4.089364 },
    { sr_no: 14, beneficiary_name: 'UTTARAKHAND', pct_incl_free: 0.846108, pct_rea: 0.846108, pct_proportionate: 0.961486 },
    { sr_no: 15, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 14.730000, pct_rea: 14.730000, pct_proportionate: 16.738636 },
  ]],
  // 2026-07: A 100.000000, B 100.000000, 14 parties
  ['2026-07-01', '2026-07-31', [
    { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.716292, pct_rea: 1.716292, pct_proportionate: 1.950332 },
    { sr_no: 2, beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_incl_free: 2.905400, pct_rea: 2.905400, pct_proportionate: 3.301591 },
    { sr_no: 3, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 5.853903, pct_rea: 5.853903, pct_proportionate: 6.652163 },
    { sr_no: 4, beneficiary_name: 'BSES YAMUNA POWER', parent_state: 'DELHI', pct_incl_free: 2.405400, pct_rea: 2.405400, pct_proportionate: 2.733409 },
    { sr_no: 5, beneficiary_name: 'GoHP', pct_incl_free: 36.470000, pct_rea: 34.000000, pct_proportionate: 25.000000, is_home_state: 1 },
    { sr_no: 6, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.470000, pct_proportionate: 2.806818 },
    { sr_no: 7, beneficiary_name: 'HARYANA', pct_incl_free: 5.752865, pct_rea: 5.752865, pct_proportionate: 6.537347 },
    { sr_no: 8, beneficiary_name: 'J&K', pct_incl_free: 7.423675, pct_rea: 7.423675, pct_proportionate: 8.435993, is_rounding_balance: 1 },
    { sr_no: 9, beneficiary_name: 'PUNJAB', pct_incl_free: 12.206011, pct_rea: 12.206011, pct_proportionate: 13.870467 },
    { sr_no: 10, beneficiary_name: 'MPPMCL', pct_incl_free: 0.171351, pct_rea: 0.171351, pct_proportionate: 0.194717 },
    { sr_no: 11, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.785446, pct_rea: 2.785446, pct_proportionate: 3.165280 },
    { sr_no: 12, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.929853, pct_rea: 3.929853, pct_proportionate: 4.465742 },
    { sr_no: 13, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.566892, pct_rea: 3.566892, pct_proportionate: 4.053286 },
    { sr_no: 14, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 14.812912, pct_rea: 14.812912, pct_proportionate: 16.832855 },
  ]],
  // 2026-08: A 100.000000, B 100.000000, 14 parties
  ['2026-08-01', '2026-08-31', [
    { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.716292, pct_rea: 1.716292, pct_proportionate: 1.950332 },
    { sr_no: 2, beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_incl_free: 2.905400, pct_rea: 2.905400, pct_proportionate: 3.301591 },
    { sr_no: 3, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 5.853903, pct_rea: 5.853903, pct_proportionate: 6.652163 },
    { sr_no: 4, beneficiary_name: 'BSES YAMUNA POWER', parent_state: 'DELHI', pct_incl_free: 2.405400, pct_rea: 2.405400, pct_proportionate: 2.733409 },
    { sr_no: 5, beneficiary_name: 'GoHP', pct_incl_free: 36.470000, pct_rea: 34.000000, pct_proportionate: 25.000000, is_home_state: 1 },
    { sr_no: 6, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.470000, pct_proportionate: 2.806818 },
    { sr_no: 7, beneficiary_name: 'HARYANA', pct_incl_free: 5.752865, pct_rea: 5.752865, pct_proportionate: 6.537347 },
    { sr_no: 8, beneficiary_name: 'J&K', pct_incl_free: 7.423675, pct_rea: 7.423675, pct_proportionate: 8.435994, is_rounding_balance: 1 },
    { sr_no: 9, beneficiary_name: 'PUNJAB', pct_incl_free: 12.206011, pct_rea: 12.206011, pct_proportionate: 13.870467 },
    { sr_no: 10, beneficiary_name: 'MPPMCL', pct_incl_free: 0.171351, pct_rea: 0.171351, pct_proportionate: 0.194717 },
    { sr_no: 11, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.807906, pct_rea: 2.807906, pct_proportionate: 3.190802 },
    { sr_no: 12, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.961543, pct_rea: 3.961543, pct_proportionate: 4.501754 },
    { sr_no: 13, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.595654, pct_rea: 3.595654, pct_proportionate: 4.085970 },
    { sr_no: 14, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 14.730000, pct_rea: 14.730000, pct_proportionate: 16.738636 },
  ]],
  // 2026-09: A 100.000000, B 100.000000, 14 parties
  ['2026-09-01', null, [
    { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.716292, pct_rea: 1.716292, pct_proportionate: 1.950332 },
    { sr_no: 2, beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_incl_free: 2.905400, pct_rea: 2.905400, pct_proportionate: 3.301591 },
    { sr_no: 3, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 5.853903, pct_rea: 5.853903, pct_proportionate: 6.652163 },
    { sr_no: 4, beneficiary_name: 'BSES YAMUNA POWER', parent_state: 'DELHI', pct_incl_free: 2.405400, pct_rea: 2.405400, pct_proportionate: 2.733409 },
    { sr_no: 5, beneficiary_name: 'GoHP', pct_incl_free: 36.470000, pct_rea: 34.000000, pct_proportionate: 25.000000, is_home_state: 1 },
    { sr_no: 6, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.470000, pct_proportionate: 2.806818 },
    { sr_no: 7, beneficiary_name: 'HARYANA', pct_incl_free: 5.752865, pct_rea: 5.752865, pct_proportionate: 6.537347 },
    { sr_no: 8, beneficiary_name: 'J&K', pct_incl_free: 7.423675, pct_rea: 7.423675, pct_proportionate: 8.435994, is_rounding_balance: 1 },
    { sr_no: 9, beneficiary_name: 'PUNJAB', pct_incl_free: 12.206011, pct_rea: 12.206011, pct_proportionate: 13.870467 },
    { sr_no: 10, beneficiary_name: 'MPPMCL', pct_incl_free: 0.171351, pct_rea: 0.171351, pct_proportionate: 0.194717 },
    { sr_no: 11, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.807906, pct_rea: 2.807906, pct_proportionate: 3.190802 },
    { sr_no: 12, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.961543, pct_rea: 3.961543, pct_proportionate: 4.501754 },
    { sr_no: 13, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.595654, pct_rea: 3.595654, pct_proportionate: 4.085970 },
    { sr_no: 14, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 14.730000, pct_rea: 14.730000, pct_proportionate: 16.738636 },
  ]],
];

const NJHPS_SOURCE = {
  '2026-04-01': 'REA dated 01.05.2026, NJHPS, April 2026',
  '2026-05-01': 'REA dated 01.06.2026, NJHPS, May 2026',
  '2026-06-01': 'Revised REA dated 01.07.2026, NJHPS, June 2026',
  '2026-07-01': 'REA Amendment dated 03.08.2026, NJHPS, July 2026',
  '2026-08-01': 'Provisional REA dated 01.09.2026, NJHPS, August 2026',
  '2026-09-01': 'Final REA, NJHPS, September 2026',
};

const RHPS_AUGUST = [
  { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.091914, pct_rea: 1.091914 },
  { sr_no: 2, beneficiary_name: 'GoHP', pct_incl_free: 41.910000, pct_rea: 39.100000, is_home_state: 1 },
  { sr_no: 3, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.810000 },
  { sr_no: 4, beneficiary_name: 'HARYANA', pct_incl_free: 5.514893, pct_rea: 5.514893 },
  { sr_no: 5, beneficiary_name: 'J&K', pct_incl_free: 7.509969, pct_rea: 7.509969, is_rounding_balance: 1 },
  { sr_no: 6, beneficiary_name: 'PUNJAB', pct_incl_free: 7.530850, pct_rea: 7.530850 },
  { sr_no: 7, beneficiary_name: 'MPPMCL', pct_incl_free: 0.157719, pct_rea: 0.157719 },
  { sr_no: 8, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.813236, pct_rea: 2.813236 },
  { sr_no: 9, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.969063, pct_rea: 3.969063 },
  { sr_no: 10, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.602479, pct_rea: 3.602479 },
  { sr_no: 11, beneficiary_name: 'UTTARAKHAND', pct_incl_free: 10.580000, pct_rea: 10.580000 },
  { sr_no: 12, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 13.760000, pct_rea: 13.760000 },
  { sr_no: 13, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 1.559877, pct_rea: 1.559877 },
];

/**
 * Rampur's September sheet, off the bill that was revised when NRPC certified
 * beta: Uttarakhand at 10.580000 where August had it lower, and the same thirteen
 * parties otherwise.
 */
const RHPS_SEPTEMBER = [
  { sr_no: 1, beneficiary_name: 'CHANDIGARH', pct_incl_free: 1.091914, pct_rea: 1.091914, pct_proportionate: 1.255074 },
  { sr_no: 2, beneficiary_name: 'GoHP', pct_incl_free: 41.910000, pct_rea: 39.100000, pct_proportionate: 30.000000, is_home_state: 1 },
  { sr_no: 3, beneficiary_name: 'HPSEB', pct_incl_free: 0.000000, pct_rea: 2.810000, pct_proportionate: 3.229885 },
  { sr_no: 4, beneficiary_name: 'HARYANA', pct_incl_free: 5.514893, pct_rea: 5.514893, pct_proportionate: 6.338957 },
  { sr_no: 5, beneficiary_name: 'J&K', pct_incl_free: 7.509969, pct_rea: 7.509969, pct_proportionate: 8.632149, is_rounding_balance: 1 },
  { sr_no: 6, beneficiary_name: 'PUNJAB', pct_incl_free: 7.530850, pct_rea: 7.530850, pct_proportionate: 8.656149 },
  { sr_no: 7, beneficiary_name: 'MPPMCL', pct_incl_free: 0.157719, pct_rea: 0.157719, pct_proportionate: 0.181286 },
  { sr_no: 8, beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 2.813236, pct_rea: 2.813236, pct_proportionate: 3.233605 },
  { sr_no: 9, beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.969063, pct_rea: 3.969063, pct_proportionate: 4.562141 },
  { sr_no: 10, beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_incl_free: 3.602479, pct_rea: 3.602479, pct_proportionate: 4.140780 },
  { sr_no: 11, beneficiary_name: 'UTTARAKHAND', pct_incl_free: 10.580000, pct_rea: 10.580000, pct_proportionate: 12.160920 },
  { sr_no: 12, beneficiary_name: 'UTTAR PRADESH', pct_incl_free: 13.760000, pct_rea: 13.760000, pct_proportionate: 15.816092 },
  { sr_no: 13, beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_incl_free: 1.559877, pct_rea: 1.559877, pct_proportionate: 1.792962 },
];

const RHPS_SHEETS = [
  ['2026-04-01', '2026-08-31', RHPS_AUGUST],
  ['2026-09-01', null, RHPS_SEPTEMBER],
];


const RHPS_SOURCE = {
  '2026-04-01': 'Provisional REA, RHPS, FY 2026-2027 — weighted average capacity allocation '
    + 'including 26.1% equity and 13% free power, after allocating the SoR share to HPSEB',
  '2026-09-01': 'Final REA, RHPS, September 2026',
};

/**
 * Lay out the two stations' allocation masters.
 *
 * Idempotent on (contract, beneficiary, effective_from), so a desk that has
 * corrected a percentage never has it reset on restart, and a month the desk has
 * already entered itself is left exactly as the desk left it.
 */
export function seedNjhpsAllocations() {
  return seedStationAllocations('PPA/SJVN/NJHPS/001', NJHPS_SHEETS, NJHPS_SOURCE)
    + seedStationAllocations('PPA/SJVN/RHPS/001', RHPS_SHEETS, RHPS_SOURCE);
}

/**
 * A discom's published share of its own state, as that state's sheet prints it.
 *
 * It is a standing figure rather than a monthly one — Rajasthan has divided
 * 27.090 / 38.220 / 34.690 across every sheet seen — so it is held here beside
 * the sheets rather than repeated on each of their rows. Two things read it:
 * the "%age Share" column of the state's own sheet, and the division of that
 * state's scheduled energy between its discoms.
 *
 * A state with no entry here is one whose parties hold their shares in their
 * own right, and whose beneficiaries the allocation sheet therefore lists
 * directly instead of folding into a state row — Delhi on Rampur, where the
 * issued sheet names BSES Rajdhani and Tata Power Delhi Distribution and prints
 * no Delhi sheet at all.
 */
const STATE_SHARES = {
  'PPA/SJVN/NJHPS/001': {
    'AJMER VVNL': 27.090, 'JAIPUR VVNL': 38.220, 'JODHPUR VVNL': 34.690,
    TPDDL: 30.680, 'BSES RAJDHANI POWER': 43.920, 'BSES YAMUNA POWER': 25.400,
  },
  'PPA/SJVN/RHPS/001': { 'AJMER VVNL': 27.090, 'JAIPUR VVNL': 38.220, 'JODHPUR VVNL': 34.690 },
};

function seedStationAllocations(contractNo, sheets, sourceNotes) {
  const contract = db.prepare('SELECT id FROM contracts WHERE contract_no = ?').get(contractNo);
  if (!contract) return 0;
  const shares = STATE_SHARES[contractNo] || {};

  const exists = db.prepare(`
    SELECT 1 FROM hydro_beneficiary_allocations
    WHERE contract_id = ? AND beneficiary_name = ? AND effective_from = ? LIMIT 1
  `);
  const insert = db.prepare(`
    INSERT INTO hydro_beneficiary_allocations
      (id, contract_id, beneficiary_name, parent_state, sr_no, pct_incl_free, pct_rea,
       pct_proportionate, pct_state_share, is_home_state, is_rounding_balance, effective_from,
       effective_to, source_note, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYSTEM_SEED')
  `);

  let added = 0;
  const tx = db.transaction(() => {
    for (const [effectiveFrom, effectiveTo, rows] of sheets) {
      for (const a of rows) {
        if (exists.get(contract.id, a.beneficiary_name, effectiveFrom)) continue;
        insert.run(
          newId('HBA'), contract.id, a.beneficiary_name, a.parent_state || null, a.sr_no,
          a.pct_incl_free, a.pct_rea, a.pct_proportionate ?? null,
          shares[a.beneficiary_name] ?? null,
          a.is_home_state ? 1 : 0, a.is_rounding_balance ? 1 : 0,
          effectiveFrom, effectiveTo, sourceNotes[effectiveFrom] || null,
        );
        added += 1;
      }
    }
  });
  tx();
  return added;
}
