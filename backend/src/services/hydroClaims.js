/**
 * Claims a hydro station raises besides its monthly energy bill.
 *
 * Two kinds, and they are shaped quite differently:
 *
 *   ADDITIONAL  auxiliary consumption beyond the normative allowance, foreign
 *               exchange rate variation, and similar tariff-order items. They
 *               accrue month by month as entries and are then claimed together
 *               on one bill, apportioned across the beneficiaries the same way
 *               capacity charges are — because they are a cost of the station,
 *               not of any one party's energy.
 *
 *   TCS         tax collected at source. Charged on money actually received
 *               from one beneficiary, so it is never apportioned: the claim is
 *               against that beneficiary alone and carries the receipt it was
 *               computed on.
 *
 * Both become rows in hydro_station_bills so they inherit the whole lifecycle
 * already built around it — approval, release, print, despatch, ledger posting
 * and payment — rather than growing a parallel one that would drift from it.
 */
import { isRealDay } from './realDay.js';
import db from '../db/index.js';
import { newId, genInvoiceNo } from '../util.js';
import { getAllocations, apportion, financialYearOf } from './hydroStationBill.js';
import { nextStationDocNo, stationDocName } from './hydroDocNo.js';

/**
 * A claim is billed in whole rupees.
 *
 * The real claim invoices carry no paise: the sixteen of 11.09.2026 print
 * 52,600,602.00 of arrear and 5,085,568.00 of interest for Chandigarh, and the
 * sixteen arrears add to exactly 2,975,067,609 — whole rupees throughout, as
 * the station bill is. The paise this kept were paise the desk never billed.
 */
const money = (v) => Math.round(Number(v) || 0);

/** Money received, on the other hand, is whatever the beneficiary actually paid. */
const paise = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** The desk's day. IST, not UTC, or a claim raised in the evening is dated yesterday. */
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * The date a claim invoice is dated, which is also the date its number is drawn
 * against: all sixteen of the September invoices are dated 11.09.2026 and
 * numbered in the 2026-27 run, whatever day the desk sat down to raise them.
 */
function claimInvoiceDate(billDate) {
  if (billDate == null || billDate === '') return istToday();
  if (!isRealDay(billDate)) {
    throw Object.assign(new Error('bill_date must be a date (YYYY-MM-DD) that exists'), { status: 400 });
  }
  if (billDate > istToday()) {
    throw Object.assign(new Error(`A claim cannot be dated ${billDate}, after today`), { status: 400 });
  }
  return billDate;
}

export const CHARGE_TYPES = ['AUX_CONSUMPTION', 'WATER_CHARGES', 'SECURITY_EXPENSES', 'CAPITAL_SPARES', 'FERV', 'OTHER'];

export const CHARGE_TYPE_LABELS = {
  AUX_CONSUMPTION: 'Auxiliary consumption beyond the normative allowance',
  WATER_CHARGES: 'Water charges (allowed outside the AFC)',
  SECURITY_EXPENSES: 'Security expenses (allowed outside the AFC)',
  CAPITAL_SPARES: 'Capital spares consumed (allowed outside the AFC)',
  FERV: 'Foreign exchange rate variation',
  OTHER: 'Other charges permitted by the tariff order',
};

// The CERC Tariff Regulations let a coal station claim water charges, security
// expenses and capital spares outside its AFC; its auxiliary consumption is in
// the ECR norm, not a charge. A coal station had only the hydro list
// (Thermal QA run 16).
export function chargeTypesFor(vertical) {
  return vertical === 'THERMAL'
    ? CHARGE_TYPES.filter((t) => t !== 'AUX_CONSUMPTION')
    : CHARGE_TYPES.filter((t) => t !== 'WATER_CHARGES');
}

/**
 * A bill number from the old per-prefix series, free so the UNIQUE index cannot
 * bite on insert.
 *
 * Nothing in here draws from it any more — a claim is numbered on the station's
 * own running series (hydroDocNo.js), which is what the beneficiaries see. It
 * stays while the arrear route still numbers its bill HAR/2026/000001.
 */
export function freeBillNo(prefix) {
  let no = genInvoiceNo(prefix);
  for (let i = 0; i < 10 && db.prepare('SELECT 1 FROM hydro_station_bills WHERE bill_no = ?').get(no); i += 1) {
    no = genInvoiceNo(prefix);
  }
  return no;
}

/**
 * The row the rounding residue lands on.
 *
 * Apportioning on percentages that are themselves rounded to six decimals
 * leaves a rupee or two over, and production always puts it on the same
 * beneficiary — J & K on both NJHPS and RHPS, in all twenty-one beneficiary
 * tables in the September pack, even where it is not the largest share. So the
 * row is marked in the allocation master and read from there; where no row
 * carries the mark, apportion falls back to the largest share as before.
 */
function balanceIndexOf(allocations) {
  const at = allocations.findIndex((a) => Number(a.is_rounding_balance) === 1);
  return at < 0 ? null : at;
}

/**
 * The columns a claim bill has to fill that only a monthly bill really uses.
 *
 * A claim has no availability, no design energy and no energy charge rate, and
 * saying so with zeroes is honest: bill_kind already says what the row is, and
 * the printed claim never shows the A, C or E blocks.
 */
export function emptyBillBlocks(contract) {
  return {
    a1_afc: 0, a2_design_energy_mwh: 0, a3_aux_pct: 0,
    a4_fehs_pct: Number(contract.free_energy_home_state) || 0,
    a5_ex_bus_design_energy_mwh: 0, a6_ex_bus_saleable_design_energy_mwh: 0,
    a7_installed_capacity_mw: contract.capacity_mw ?? null,
    a8_days_in_month: 0, a9_days_in_year: 0, a11_napaf_pct: 0,
    a12_ecr: 0, a13_ecr_excess: 0,
    c1_pafm_pct: 0, c2_capacity_charge: 0, c3_beta_factor: null,
    c4_beta_incentive: 0, c4_beta_note: null, c5_total_capacity_charge: 0,
    e1_ex_bus_scheduled_kwh: 0, e2_free_power_kwh: 0, e3_saleable_scheduled_kwh: 0,
    e4_cum_scheduled_kwh: 0, e5_cum_free_power_kwh: 0, e6_cum_saleable_kwh: 0,
    e7_excess_kwh: 0, e8_upto_design_kwh: 0, urs_nr_kwh: 0,
    ee1_energy_charge: 0, ee2_excess_energy_charge: 0, nrldc_total_fee: 0,
  };
}

export const INSERT_BILL = `
  INSERT INTO hydro_station_bills (
    id, bill_no, contract_id, station_name, billing_month, financial_year,
    bill_kind, rea_reference, revision_reason,
    a1_afc, a2_design_energy_mwh, a3_aux_pct, a4_fehs_pct,
    a5_ex_bus_design_energy_mwh, a6_ex_bus_saleable_design_energy_mwh,
    a7_installed_capacity_mw, a8_days_in_month, a9_days_in_year, a11_napaf_pct,
    a12_ecr, a13_ecr_excess,
    c1_pafm_pct, c2_capacity_charge, c3_beta_factor, c4_beta_incentive, c4_beta_note,
    c5_total_capacity_charge,
    e1_ex_bus_scheduled_kwh, e2_free_power_kwh, e3_saleable_scheduled_kwh,
    e4_cum_scheduled_kwh, e5_cum_free_power_kwh, e6_cum_saleable_kwh,
    e7_excess_kwh, e8_upto_design_kwh, urs_nr_kwh,
    ee1_energy_charge, ee2_excess_energy_charge, total_charges, nrldc_total_fee,
    prepared_by, created_by
  ) VALUES (
    @id, @bill_no, @contract_id, @station_name, @billing_month, @financial_year,
    @bill_kind, @rea_reference, @revision_reason,
    @a1_afc, @a2_design_energy_mwh, @a3_aux_pct, @a4_fehs_pct,
    @a5_ex_bus_design_energy_mwh, @a6_ex_bus_saleable_design_energy_mwh,
    @a7_installed_capacity_mw, @a8_days_in_month, @a9_days_in_year, @a11_napaf_pct,
    @a12_ecr, @a13_ecr_excess,
    @c1_pafm_pct, @c2_capacity_charge, @c3_beta_factor, @c4_beta_incentive, @c4_beta_note,
    @c5_total_capacity_charge,
    @e1_ex_bus_scheduled_kwh, @e2_free_power_kwh, @e3_saleable_scheduled_kwh,
    @e4_cum_scheduled_kwh, @e5_cum_free_power_kwh, @e6_cum_saleable_kwh,
    @e7_excess_kwh, @e8_upto_design_kwh, @urs_nr_kwh,
    @ee1_energy_charge, @ee2_excess_energy_charge, @total_charges, @nrldc_total_fee,
    @prepared_by, @created_by
  )
`;

/**
 * A claim's beneficiary line.
 *
 * The amount is neither a capacity charge nor an energy charge, so it is not
 * written into either — that would make it add up twice for anything summing
 * the two. It goes in total_charges and, under the code the printed invoice
 * argues it in, in adjustment_amount (AE1) with the interest beside it (IN1).
 * The two are separate because they are separately claimed: the arrear follows
 * from the revised tariff, the interest from how long the money was held, and a
 * beneficiary disputes one without disputing the other.
 *
 * Named parameters, because a positional list of twenty-four columns is a
 * miscount waiting to happen.
 */
const INSERT_LINE = `
  INSERT INTO hydro_bill_lines (
    id, bill_id, sr_no, beneficiary_name, beneficiary_id, parent_state,
    pct_incl_free, pct_rea, pct_excl_free, pct_proportionate,
    capacity_charge, saleable_energy_kwh, energy_upto_design_kwh, energy_excess_kwh,
    actual_scheduled_energy_kwh, deducted_scheduled_energy_kwh, is_regulated,
    energy_charge_upto, energy_charge_excess, energy_charge_total, nrldc_fee,
    adjustment_amount, interest_amount, total_charges
  ) VALUES (
    @id, @bill_id, @sr_no, @beneficiary_name, @beneficiary_id, @parent_state,
    @pct_incl_free, @pct_rea, @pct_excl_free, @pct_proportionate,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    @adjustment_amount, @interest_amount, @total_charges
  )
`;

// ─────────────────────────────────────────────────────────────────────────────
// Additional charges
// ─────────────────────────────────────────────────────────────────────────────

/** Record a charge the station will claim later. */
export function addCharge({
  contractId, chargeType, periodMonth, amount, remarks = null, createdBy = null,
}) {
  const thermal = db.prepare('SELECT project_type FROM contracts WHERE id = ?').get(contractId)?.project_type === 'Thermal';
  const allowed = chargeTypesFor(thermal ? 'THERMAL' : 'HYDRO');
  if (!allowed.includes(chargeType)) {
    throw Object.assign(new Error(`charge_type must be one of ${allowed.join(', ')} for this station`), { status: 400 });
  }
  // A real month, and one that has begun: 2026-13 and next March were taken.
  const thisMonth = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodMonth || ''))) {
    throw Object.assign(new Error('period_month must be YYYY-MM'), { status: 400 });
  }
  if (periodMonth > thisMonth) {
    throw Object.assign(new Error(`${periodMonth} has not begun — a charge is recorded for the month it arose in`), { status: 400 });
  }
  const amt = money(amount);
  // A negative entry is how a credit is issued — an over-charge in an earlier
  // month is netted off the next claim rather than reversed out of a paid bill.
  if (!Number.isFinite(amt) || amt === 0) {
    throw Object.assign(new Error('amount must be a non-zero figure'), { status: 400 });
  }

  const id = newId('HAC');
  db.prepare(`
    INSERT INTO hydro_additional_charges
      (id, contract_id, charge_type, period_month, amount, remarks, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, contractId, chargeType, periodMonth, amt, remarks, createdBy);
  return db.prepare('SELECT * FROM hydro_additional_charges WHERE id = ?').get(id);
}

/** Entries not yet claimed on a bill, oldest month first. */
export function unclaimedCharges(contractId, { upToMonth = null } = {}) {
  const rows = db.prepare(`
    SELECT * FROM hydro_additional_charges
    WHERE contract_id = ? AND claimed_bill_id IS NULL
      AND (? IS NULL OR period_month <= ?)
    ORDER BY period_month, created_at
  `).all(contractId, upToMonth, upToMonth);
  return rows.map((r) => ({ ...r, charge_type_label: CHARGE_TYPE_LABELS[r.charge_type] }));
}

/**
 * Claim the outstanding entries on a bill of their own.
 *
 * The total is apportioned on the same proportionate percentage the capacity
 * charge uses: these are costs of running the station, so they fall where the
 * station's fixed costs fall rather than following anybody's energy.
 */
export function claimAdditionalCharges({
  contract, billingMonth, chargeIds = null, billDate = null, remarks = null,
  preparedBy = null, createdBy = null,
}) {
  if (!/^\d{4}-\d{2}$/.test(String(billingMonth || ''))) {
    throw Object.assign(new Error('billing_month must be YYYY-MM'), { status: 400 });
  }
  let entries = unclaimedCharges(contract.id, { upToMonth: billingMonth });
  if (chargeIds?.length) {
    const wanted = new Set(chargeIds);
    entries = entries.filter((e) => wanted.has(e.id));
    const missing = chargeIds.filter((id) => !entries.some((e) => e.id === id));
    if (missing.length) {
      throw Object.assign(
        new Error(`${missing.length} of the entries asked for are already claimed or do not belong to this station`),
        { status: 400 },
      );
    }
  }
  if (!entries.length) {
    throw Object.assign(
      new Error(`${contract.contract_no} has no unclaimed additional charges up to ${billingMonth}`),
      { status: 400 },
    );
  }

  const total = money(entries.reduce((a, e) => a + Number(e.amount), 0));
  if (total === 0) {
    throw Object.assign(
      new Error('The selected entries net to zero — there is nothing to claim'),
      { status: 400 },
    );
  }

  const allocations = getAllocations(contract.id, billingMonth, Number(contract.free_energy_home_state) || 0);
  if (!allocations.length) {
    throw Object.assign(new Error('No beneficiary allocation is in force for this station and month'), { status: 400 });
  }
  const shares = apportion(
    total,
    allocations.map((a) => Number(a.pct_proportionate)),
    money,
    balanceIndexOf(allocations),
  );

  const id = newId('HSB');
  const invoiceDate = claimInvoiceDate(billDate);
  const billNo = nextStationDocNo(contract, invoiceDate);
  const blocks = emptyBillBlocks(contract);
  const byType = entries.reduce((m, e) => {
    m[e.charge_type] = money((m[e.charge_type] || 0) + Number(e.amount));
    return m;
  }, {});
  const summary = Object.entries(byType)
    .map(([t, v]) => `${CHARGE_TYPE_LABELS[t]}: ${v}`)
    .join('; ');

  db.transaction(() => {
    db.prepare(INSERT_BILL).run({
      id,
      bill_no: billNo,
      contract_id: contract.id,
      station_name: stationDocName(contract, contract.station_name || contract.contract_no),
      billing_month: billingMonth,
      financial_year: financialYearOf(billingMonth),
      bill_kind: 'ADDITIONAL',
      rea_reference: null,
      revision_reason: remarks || summary,
      ...blocks,
      total_charges: total,
      prepared_by: preparedBy,
      created_by: createdBy,
    });
    // Set apart from INSERT_BILL, which the monthly and arrear routes share:
    // adding a column to it would oblige every one of their callers to hand
    // over an invoice date they have no business inventing.
    db.prepare('UPDATE hydro_station_bills SET bill_date = ? WHERE id = ?').run(invoiceDate, id);

    const insertLine = db.prepare(INSERT_LINE);
    allocations.forEach((a, i) => {
      insertLine.run({
        id: newId('HBL'),
        bill_id: id,
        sr_no: a.sr_no || i + 1,
        beneficiary_name: a.beneficiary_name,
        beneficiary_id: a.beneficiary_id || null,
        parent_state: a.parent_state || null,
        pct_incl_free: a.pct_incl_free ?? null,
        pct_rea: a.pct_rea,
        pct_excl_free: a.pct_excl_free,
        pct_proportionate: a.pct_proportionate,
        adjustment_amount: shares[i],
        interest_amount: 0,
        total_charges: shares[i],
      });
    });

    const mark = db.prepare(
      `UPDATE hydro_additional_charges SET claimed_bill_id = ?, claimed_at = datetime('now'),
       updated_at = datetime('now') WHERE id = ?`,
    );
    for (const e of entries) mark.run(id, e.id);
  })();

  return {
    id,
    bill_no: billNo,
    bill_date: invoiceDate,
    bill_kind: 'ADDITIONAL',
    billing_month: billingMonth,
    total_charges: total,
    entries_claimed: entries.length,
    by_charge_type: byType,
    lines: allocations.length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Arrear and the interest on it, one invoice per beneficiary
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The arrear a late tariff order leaves behind, claimed beneficiary by
 * beneficiary with the interest beside it.
 *
 * CERC's order of 25.08.2026 in Petition 699/GT/2025 raised NJHPS's AFC for a
 * period reaching back to April 2024. The bills for those months had long gone
 * out and been paid, so the desk did not reopen them: on 11.09.2026 it raised
 * sixteen invoices, SJVN/2627/01/123 to /138, one per beneficiary, each for that
 * beneficiary's arrear and the interest on the money SJVN had been without.
 *
 * Both figures are given, not worked out here. The arrear is the differential
 * the arrear bill established month by month, and the interest runs over
 * financial years the platform holds nothing for — 2024-25 and 2025-26 — so
 * there is nothing to derive it from and no honest way to pretend otherwise.
 * What this does is hold them against the right beneficiary, number each
 * invoice on the station's own series and date them all the same day.
 */

/** Every month from `from` to `to`, inclusive, as YYYY-MM. */
function monthsBetween(from, to) {
  const out = [];
  let [y, m] = String(from).split('-').map(Number);
  const [ty, tm] = String(to).split('-').map(Number);
  // An arrear runs over a period, not a lifetime; a hundred months is already
  // more than eight years of it.
  for (let i = 0; i < 120 && (y < ty || (y === ty && m <= tm)); i += 1) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export function claimArrearWithInterest({
  contract, billingMonth, billDate = null, orderReference,
  arrearFromMonth, arrearToMonth, beneficiaries,
  remarks = null, preparedBy = null, createdBy = null,
}) {
  if (!/^\d{4}-\d{2}$/.test(String(billingMonth || ''))) {
    throw Object.assign(new Error('billing_month must be YYYY-MM'), { status: 400 });
  }
  for (const [field, value] of [['arrear_from_month', arrearFromMonth], ['arrear_to_month', arrearToMonth]]) {
    if (!/^\d{4}-\d{2}$/.test(String(value || ''))) {
      throw Object.assign(new Error(`${field} must be YYYY-MM`), { status: 400 });
    }
  }
  if (arrearFromMonth > arrearToMonth) {
    throw Object.assign(new Error(`The arrear period runs from ${arrearFromMonth} to ${arrearToMonth}, which is backwards`), { status: 400 });
  }
  // The order is printed on the face of every invoice — it is the whole answer
  // to "why am I being billed for April 2024 in September 2026" — so a claim
  // without it is not despatchable.
  const citation = String(orderReference || '').trim();
  if (citation.length < 10) {
    throw Object.assign(
      new Error('Give the order the arrear arises from (at least 10 characters) — it is printed on every invoice'),
      { status: 400 },
    );
  }
  if (!Array.isArray(beneficiaries) || !beneficiaries.length) {
    throw Object.assign(new Error('Give the arrear and interest per beneficiary — there is one invoice each'), { status: 400 });
  }

  const invoiceDate = claimInvoiceDate(billDate);
  // An arrear reaches back over the months it restates, and a beneficiary that
  // has since dropped off the sheet still has arrear to be invoiced for: in
  // September 2026 Uttarakhand held none of Nathpa Jhakri, yet it was invoiced
  // for the period from April 2024. So the parties are taken from every sheet
  // the arrear period touches, not from the month the claim is raised in.
  const fehs = Number(contract.free_energy_home_state) || 0;
  const seen = new Map();
  for (const m of monthsBetween(arrearFromMonth, arrearToMonth).concat(billingMonth)) {
    let rows = [];
    try { rows = getAllocations(contract.id, m, fehs); } catch { rows = []; }
    for (const r of rows) {
      const key = String(r.beneficiary_name).trim().toUpperCase();
      if (!seen.has(key)) seen.set(key, r);
    }
  }
  // A beneficiary whose share predates the sheets this platform holds — the
  // arrear of 11.09.2026 reaches back to April 2024, two financial years before
  // the first sheet here — is still owed an invoice. Where the station has
  // billed it before, or carries an account for it, that is share enough: the
  // arrear and the interest are given figures, and no percentage is applied to
  // them.
  //
  // A party the desk has written a postal address for counts too. NDMC is on
  // the September 2026 pack and on no sheet here: Delhi SLDC's account splits
  // Delhi between TPDDL, BSES Rajdhani and BSES Yamuna now, and NDMC's share is
  // older than anything this platform holds. Putting its address in the desk's
  // own book is the deliberate act that says it is a real counterparty of this
  // station; a name with none of the three is refused, so a typo cannot be
  // invoiced.
  const known = db.prepare(`
    SELECT DISTINCT beneficiary_name, beneficiary_id FROM hydro_bill_lines l
    JOIN hydro_station_bills b ON b.id = l.bill_id WHERE b.contract_id = ?
    UNION
    SELECT DISTINCT beneficiary_name, beneficiary_id FROM hydro_ledger_docs WHERE contract_id = ?
    UNION
    SELECT beneficiary_name, NULL FROM hydro_beneficiary_contacts
    WHERE TRIM(COALESCE(address_block, '')) <> ''
  `).all(contract.id, contract.id);
  for (const r of known) {
    const key = String(r.beneficiary_name).trim().toUpperCase();
    if (!seen.has(key)) seen.set(key, { ...r, sr_no: null, off_sheet: true });
  }

  const allocations = [...seen.values()];
  if (!allocations.length) {
    throw Object.assign(new Error('No beneficiary allocation is in force for this station over the arrear period'), { status: 400 });
  }

  const claims = beneficiaries.map((b) => {
    const name = String(b.beneficiary_name || '').trim();
    const alloc = allocations.find((a) => String(a.beneficiary_name).trim().toUpperCase() === name.toUpperCase());
    if (!alloc) {
      throw Object.assign(new Error(
        `${name || '(unnamed)'} is not a beneficiary of ${contract.contract_no}: it is on no sheet from `
        + `${arrearFromMonth} to ${arrearToMonth}, has never been billed by the station, holds no `
        + 'account on it and has no address in the desk\'s book — so there is nothing to raise an '
        + 'arrear against. Add its address under the beneficiary contacts if it is one.',
      ), { status: 400 });
    }
    const adjustment = money(b.arrear_amount);
    const interest = money(b.interest_amount);
    if (adjustment === 0) {
      throw Object.assign(new Error(`${alloc.beneficiary_name} has no arrear to claim — leave it out rather than invoicing it for nothing`), { status: 400 });
    }
    if (interest < 0) {
      throw Object.assign(new Error(`Interest cannot be negative (${alloc.beneficiary_name})`), { status: 400 });
    }
    return { alloc, adjustment, interest, total: adjustment + interest };
  });

  const twice = claims.map((c) => c.alloc.beneficiary_name).filter((n, i, all) => all.indexOf(n) !== i);
  if (twice.length) {
    throw Object.assign(new Error(`${twice[0]} appears twice — one invoice per beneficiary`), { status: 400 });
  }

  const blocks = emptyBillBlocks(contract);
  const invoices = [];
  db.transaction(() => {
    for (const claim of claims) {
      const id = newId('HSB');
      const billNo = nextStationDocNo(contract, invoiceDate);
      db.prepare(INSERT_BILL).run({
        id,
        bill_no: billNo,
        contract_id: contract.id,
        station_name: stationDocName(contract, contract.station_name || contract.contract_no),
        billing_month: billingMonth,
        financial_year: financialYearOf(billingMonth),
        bill_kind: 'ADDITIONAL',
        rea_reference: citation,
        revision_reason: remarks || `Arrear and interest for ${arrearFromMonth} to ${arrearToMonth} — ${citation}`,
        ...blocks,
        total_charges: claim.total,
        prepared_by: preparedBy,
        created_by: createdBy,
      });
      db.prepare(`
        UPDATE hydro_station_bills
        SET bill_date = ?, arrear_from_month = ?, arrear_to_month = ?
        WHERE id = ?
      `).run(invoiceDate, arrearFromMonth, arrearToMonth, id);

      db.prepare(INSERT_LINE).run({
        id: newId('HBL'),
        bill_id: id,
        sr_no: claim.alloc.sr_no || invoices.length + 1,
        beneficiary_name: claim.alloc.beneficiary_name,
        beneficiary_id: claim.alloc.beneficiary_id || null,
        parent_state: claim.alloc.parent_state || null,
        pct_incl_free: claim.alloc.pct_incl_free ?? null,
        // A party whose share is older than any sheet here carries none: the
        // invoice is an arrear and an interest figure, and no percentage is
        // applied to either. Nil rather than null, so the column still adds up.
        pct_rea: claim.alloc.pct_rea ?? 0,
        pct_excl_free: claim.alloc.pct_excl_free ?? 0,
        pct_proportionate: claim.alloc.pct_proportionate ?? 0,
        adjustment_amount: claim.adjustment,
        interest_amount: claim.interest,
        total_charges: claim.total,
      });
      invoices.push({
        id,
        bill_no: billNo,
        beneficiary_name: claim.alloc.beneficiary_name,
        arrear_amount: claim.adjustment,
        interest_amount: claim.interest,
        total_charges: claim.total,
      });
    }
  })();

  return {
    bill_date: invoiceDate,
    billing_month: billingMonth,
    arrear_from_month: arrearFromMonth,
    arrear_to_month: arrearToMonth,
    order_reference: citation,
    invoices,
    arrear_total: invoices.reduce((a, i) => a + i.arrear_amount, 0),
    interest_total: invoices.reduce((a, i) => a + i.interest_amount, 0),
    total_charges: invoices.reduce((a, i) => a + i.total_charges, 0),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Supplementary bills
// ─────────────────────────────────────────────────────────────────────────────

export const SUPPLEMENTARY_REASONS = {
  CHANGE_IN_LAW: 'Change in Law',
  TAXES_DUTIES: 'Taxes, duties, cess (e.g. water cess)',
  BETA_INCENTIVE: 'Beta incentive certified after the bill',
  PART_LOAD_COMPENSATION: 'Compensation for part-load operation and start-ups (IEGC)',
  FUEL_COST_ADJUSTMENT: 'Fuel cost adjustment on final coal bills / grade slippage',
  TARIFF_ORDER_ITEM: 'Item allowed by a CERC tariff order',
  OMITTED_ITEM: 'Item omitted from the monthly bill',
  OTHER: 'Other',
};

// β is a hydro station's incentive; part-load compensation and the fuel cost
// adjustment are a coal station's. Each desk is offered its own (Thermal QA run 3).
const HYDRO_ONLY = ['BETA_INCENTIVE'];
const THERMAL_ONLY = ['PART_LOAD_COMPENSATION', 'FUEL_COST_ADJUSTMENT'];

/** The reasons a station of this vertical may bill a supplementary for. */
export function supplementaryReasonsFor(vertical) {
  const leave = vertical === 'THERMAL' ? HYDRO_ONLY : THERMAL_ONLY;
  return Object.fromEntries(Object.entries(SUPPLEMENTARY_REASONS).filter(([k]) => !leave.includes(k)));
}

/**
 * A one-off amount billed on top of a month: something the monthly bill could
 * not carry — a change in law, a cess, an item a tariff order allowed later.
 *
 * Apportioned across the month's beneficiaries the way the station's fixed
 * costs are, or raised on one beneficiary alone when the cost is theirs. It is
 * a bill of its own and goes through approval, issue, ledger and payment like
 * every other. Something billed too much is corrected with a credit note, not
 * with a negative supplementary bill.
 */
export function createSupplementaryBill({
  contract, billingMonth, amount, reason, particulars, beneficiaryName = null,
  orderReference = null, preparedBy = null, createdBy = null,
}) {
  if (!/^\d{4}-\d{2}$/.test(String(billingMonth || ''))) {
    throw Object.assign(new Error('billing_month must be YYYY-MM'), { status: 400 });
  }
  const total = money(amount);
  if (!(total > 0)) {
    throw Object.assign(new Error('A supplementary bill is for an amount greater than zero — to give money back, raise a credit note'), { status: 400 });
  }
  const allowed = supplementaryReasonsFor(contract?.project_type === 'Thermal' ? 'THERMAL' : 'HYDRO');
  if (!allowed[reason]) {
    throw Object.assign(new Error(`reason must be one of ${Object.keys(allowed).join(', ')} for this station`), { status: 400 });
  }
  const what = String(particulars || '').trim();
  if (what.length < 10) {
    throw Object.assign(new Error('Say what the supplementary bill is for (at least 10 characters) — it is printed on the bill'), { status: 400 });
  }

  // A supplementary bill sits on top of a month already billed: not a month
  // still to come, nor one with no issued bill (Hydro QA run 3).
  const thisMonth = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
  if (billingMonth > thisMonth) {
    throw Object.assign(new Error(`${billingMonth} is still to come — a supplementary bill is raised on a month already billed`), { status: 400 });
  }
  const billed = db.prepare(`
    SELECT bill_no FROM hydro_station_bills WHERE contract_id = ? AND billing_month = ? AND status = 'ISSUED'
      AND bill_kind IN ('PROVISIONAL', 'FINAL', 'REVISION') LIMIT 1
  `).get(contract.id, billingMonth);
  if (!billed) {
    throw Object.assign(new Error(`${contract.contract_no} has no issued bill for ${billingMonth} — raise the month's bill first; a supplementary bill adds to it`), { status: 400 });
  }
  const allocations = getAllocations(contract.id, billingMonth, Number(contract.free_energy_home_state) || 0);
  if (!allocations.length) {
    throw Object.assign(new Error('No beneficiary allocation is in force for this station and month'), { status: 400 });
  }
  let rows;
  let shares;
  if (beneficiaryName) {
    const key = String(beneficiaryName).trim().toUpperCase();
    const one = allocations.find((a) => String(a.beneficiary_name).trim().toUpperCase() === key);
    if (!one) throw Object.assign(new Error(`${beneficiaryName} is not a beneficiary of this station in ${billingMonth}`), { status: 400 });
    rows = [one];
    shares = [total];
  } else {
    rows = allocations;
    shares = apportion(
      total,
      allocations.map((a) => Number(a.pct_proportionate)),
      money,
      balanceIndexOf(allocations),
    );
  }

  const id = newId('HSB');
  const invoiceDate = istToday();
  const billNo = nextStationDocNo(contract, invoiceDate);
  db.transaction(() => {
    db.prepare(INSERT_BILL).run({
      id,
      bill_no: billNo,
      contract_id: contract.id,
      station_name: stationDocName(contract, contract.station_name || contract.contract_no),
      billing_month: billingMonth,
      financial_year: financialYearOf(billingMonth),
      bill_kind: 'SUPPLEMENTARY',
      rea_reference: orderReference || null,
      revision_reason: `${SUPPLEMENTARY_REASONS[reason]} — ${what}`,
      ...emptyBillBlocks(contract),
      total_charges: total,
      prepared_by: preparedBy,
      created_by: createdBy,
    });
    db.prepare('UPDATE hydro_station_bills SET bill_date = ? WHERE id = ?').run(invoiceDate, id);
    const insertLine = db.prepare(INSERT_LINE);
    rows.forEach((a, i) => {
      insertLine.run({
        id: newId('HBL'),
        bill_id: id,
        sr_no: a.sr_no || i + 1,
        beneficiary_name: a.beneficiary_name,
        beneficiary_id: a.beneficiary_id || null,
        parent_state: a.parent_state || null,
        pct_incl_free: a.pct_incl_free ?? null,
        pct_rea: a.pct_rea,
        pct_excl_free: a.pct_excl_free,
        pct_proportionate: beneficiaryName ? 100 : a.pct_proportionate,
        adjustment_amount: shares[i],
        interest_amount: 0,
        total_charges: shares[i],
      });
    });
  })();
  return {
    id, bill_no: billNo, bill_date: invoiceDate, bill_kind: 'SUPPLEMENTARY', billing_month: billingMonth,
    total_charges: total, beneficiaries: rows.length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// TCS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tax collected at source on money received from one beneficiary.
 *
 * The applicable amount defaults to what was received, because that is the
 * usual basis; where the tariff order makes only part of a receipt liable, the
 * desk states that part and the rate applies to it alone.
 */
export function computeTcs({ amountReceived, tcsApplicableAmount, tcsRatePct }) {
  // The receipt keeps its paise: it is money that actually moved and has to
  // match the bank. Only the tax SJVN claims on it is billed in whole rupees.
  const received = paise(amountReceived);
  const base = tcsApplicableAmount == null || tcsApplicableAmount === ''
    ? received : paise(tcsApplicableAmount);
  const rate = Number(tcsRatePct);

  if (!(received > 0)) throw Object.assign(new Error('amount_received must be a positive figure'), { status: 400 });
  if (!(base > 0)) throw Object.assign(new Error('The TCS applicable amount must be a positive figure'), { status: 400 });
  if (base > received) {
    throw Object.assign(
      new Error(`The TCS applicable amount (${base}) cannot exceed the amount received (${received})`),
      { status: 400 },
    );
  }
  if (!Number.isFinite(rate) || rate <= 0 || rate > 100) {
    throw Object.assign(new Error('tcs_rate_pct must be between 0 and 100'), { status: 400 });
  }
  return { amount_received: received, tcs_applicable_amount: base, tcs_rate_pct: rate, tcs_amount: money((base * rate) / 100) };
}

/** Raise a TCS claim against one beneficiary, as its own bill. */
export function claimTcs({
  contract, beneficiaryName, billingMonth, paymentDate = null,
  amountReceived, tcsApplicableAmount = null, tcsRatePct,
  remarks = null, preparedBy = null, createdBy = null,
}) {
  if (!beneficiaryName) throw Object.assign(new Error('beneficiary is required'), { status: 400 });
  if (!/^\d{4}-\d{2}$/.test(String(billingMonth || ''))) {
    throw Object.assign(new Error('billing_month must be YYYY-MM'), { status: 400 });
  }

  // The beneficiary has to be one of this station's, or the claim lands on an
  // account that will never see it.
  const allocations = getAllocations(contract.id, billingMonth, Number(contract.free_energy_home_state) || 0);
  const alloc = allocations.find((a) => a.beneficiary_name === beneficiaryName);
  if (!alloc) {
    throw Object.assign(
      new Error(`${beneficiaryName} is not a beneficiary of ${contract.contract_no} for ${billingMonth}`),
      { status: 400 },
    );
  }

  const calc = computeTcs({ amountReceived, tcsApplicableAmount, tcsRatePct });
  // The payment the tax is collected on: a real day, not ahead, and claimed once.
  if (paymentDate != null && paymentDate !== '') {
    if (!isRealDay(paymentDate)) {
      throw Object.assign(new Error('payment_date must be a date (YYYY-MM-DD)'), { status: 400 });
    }
    if (paymentDate > istToday()) throw Object.assign(new Error(`The payment date ${paymentDate} is after today`), { status: 400 });
  }
  const twin = db.prepare(`
    SELECT b.bill_no FROM hydro_tcs_claims t JOIN hydro_station_bills b ON b.id = t.bill_id
    WHERE t.contract_id = ? AND t.beneficiary_name = ? AND COALESCE(t.payment_date, '') = COALESCE(?, '')
      AND ABS(t.amount_received - ?) < 0.005 AND b.status <> 'CANCELLED'
  `).get(contract.id, beneficiaryName, paymentDate || null, calc.amount_received);
  if (twin) {
    throw Object.assign(new Error(`TCS on this payment (₹${calc.amount_received.toLocaleString('en-IN')} from ${beneficiaryName}${paymentDate ? ` on ${paymentDate}` : ''}) is already claimed on ${twin.bill_no}`), { status: 409 });
  }

  const id = newId('HSB');
  const invoiceDate = istToday();
  const billNo = nextStationDocNo(contract, invoiceDate);
  const blocks = emptyBillBlocks(contract);

  db.transaction(() => {
    db.prepare(INSERT_BILL).run({
      id,
      bill_no: billNo,
      contract_id: contract.id,
      station_name: stationDocName(contract, contract.station_name || contract.contract_no),
      billing_month: billingMonth,
      financial_year: financialYearOf(billingMonth),
      bill_kind: 'TCS',
      rea_reference: paymentDate ? `Against payment received ${paymentDate}` : null,
      revision_reason: remarks
        || `TCS at ${calc.tcs_rate_pct}% on ${calc.tcs_applicable_amount} received from ${beneficiaryName}`,
      ...blocks,
      total_charges: calc.tcs_amount,
      prepared_by: preparedBy,
      created_by: createdBy,
    });
    db.prepare('UPDATE hydro_station_bills SET bill_date = ? WHERE id = ?').run(invoiceDate, id);

    // One line only: TCS is not apportioned, so the claim shows the one party
    // it is against rather than the whole station.
    db.prepare(INSERT_LINE).run({
      id: newId('HBL'),
      bill_id: id,
      sr_no: 1,
      beneficiary_name: beneficiaryName,
      beneficiary_id: alloc.beneficiary_id || null,
      parent_state: alloc.parent_state || null,
      pct_incl_free: alloc.pct_incl_free ?? null,
      pct_rea: alloc.pct_rea,
      pct_excl_free: alloc.pct_excl_free,
      pct_proportionate: alloc.pct_proportionate,
      adjustment_amount: calc.tcs_amount,
      interest_amount: 0,
      total_charges: calc.tcs_amount,
    });

    db.prepare(`
      INSERT INTO hydro_tcs_claims
        (id, contract_id, bill_id, beneficiary_name, beneficiary_id, period_month,
         payment_date, amount_received, tcs_applicable_amount, tcs_rate_pct, tcs_amount,
         remarks, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newId('HTC'), contract.id, id, beneficiaryName, alloc.beneficiary_id || null,
      billingMonth, paymentDate, calc.amount_received, calc.tcs_applicable_amount,
      calc.tcs_rate_pct, calc.tcs_amount, remarks, createdBy,
    );
  })();

  return { id, bill_no: billNo, bill_date: invoiceDate, bill_kind: 'TCS', beneficiary_name: beneficiaryName, ...calc };
}

/** TCS claimed on a station, newest first. */
export function listTcsClaims(contractId, { periodMonth = null } = {}) {
  return db.prepare(`
    SELECT t.*, b.bill_no, b.status, b.approval_status
    FROM hydro_tcs_claims t
    LEFT JOIN hydro_station_bills b ON b.id = t.bill_id
    WHERE t.contract_id = ? AND (? IS NULL OR t.period_month = ?)
    ORDER BY t.created_at DESC
  `).all(contractId, periodMonth, periodMonth);
}
