/**
 * Late Payment Surcharge on Power Trading bills (28-Nov-2026).
 *
 * The contract's "Late Payment Surcharge(LPS)(%)" used to be added to every
 * energy bill as a rupee lump sum equal to the number typed: 1.5 billed Rs 1.50,
 * on a bill that was not yet late. Under the Electricity (Late Payment Surcharge
 * and Related Matters) Rules, 2022 surcharge is earned only once a bill is
 * overdue, on what is unpaid of it, day by day:
 *
 *   - from the day after the due date (r.2(1)(h), r.3);
 *   - at the base rate for the first month, rising 0.5% for each successive
 *     month of default, never more than 3% above the base (r.2(1)(h) proviso);
 *   - the base rate being SBI's one-year MCLR on 1 April of the financial year
 *     plus 5% (r.2(1)(b)) — the masters' lps_base_rate_schedule / lps_annual_pct,
 *     exactly as the REIA desk reads it — unless the contract states its own
 *     yearly base rate, which then is the base.
 *
 * A day of default is priced as the REIA desk prices it (disputesConstants.
 * accruedLpsTimeline: same rate, step, cap, grace and day count). What differs
 * is what it runs on: View Bills invoices, their receipts (view_bill_payments,
 * a reversal being a linked negative row) and their trading notes — and, for a
 * buyer that is a distribution licensee, the Rules' order of adjustment (r.5):
 * what it pays goes to surcharge first, then to the longest overdue bill
 * (simulate below), not to the bill the remittance names.
 *
 * Surcharge is charged on its own bill (bill_type TRADING_LPS), one per bill per
 * month, linked to the bill it is charged on, as REIA raises its LPS-PSA bills:
 * the bill that was issued stays as it was issued.
 */
import db from '../db/index.js';
import { getParamNumber } from '../mastersService.js';
import { scheduledBaseRate } from './invoiceLps.js';
import { newId, genSjvnInvoiceNo } from '../util.js';
import { addresseeCode } from './billingRegister.js';
import { isWorkingDay, lpsCountsWorkingDaysOnly } from './workingCalendar.js';
import { SAC_TRADING_SERVICE, HSN_ELECTRICITY } from './tradingTaxProfile.js';

export const LPS_BILL_TYPE = 'TRADING_LPS';
// The bills whose payment is recorded against the bill on View Bills, so that
// what is unpaid of it past its due date is known: the three bilateral ledgers.
// Every exchange bill — energy, trading margin, open access — is settled out of
// the funds the client keeps with the desk (pay-in to the exchange is made from
// the client's pre-deposit, Trading Billing & Settlement); its ledger records no
// receipts, so counting surcharge on it would charge every one as never paid
// (decided 28-Nov-2026: exchange energy excluded until its ledger takes receipts).
export const LPS_BEARING_TYPES = ['BILATERAL_ENERGY', 'BILATERAL_OA', 'BILATERAL_SLDC'];
// A contract's LPS field is a yearly rate. SBI's MCLR + 5% has stayed between
// 12% and 15%; a figure above 30 is not a yearly rate (it is the rupee lump
// sum the old screen invited) and is not read as one.
export const MAX_CONTRACT_LPS_PCT = 30;
const GST_RATE = 0.18;

const err = (status, message) => Object.assign(new Error(message), { status });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const rupees = (n) => Math.round(Number(n) || 0);
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dayDate = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
const monthEndIso = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const addDays = (iso, n) => new Date(dayDate(iso).getTime() + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((dayDate(b) - dayDate(a)) / 86400000);

/** The contract a bill was raised under: its LPS and rebate terms, and its side. */
export function contractTermsOf(row) {
  if (row?.bilateral_id) {
    const c = db.prepare('SELECT late_payment_surcharge, rebate FROM bilateral_transactions WHERE id = ?').get(row.bilateral_id);
    return c ? { kind: 'BILATERAL', lps: c.late_payment_surcharge, rebate: c.rebate, side: null } : null;
  }
  if (row?.exchange_contract_id) {
    const c = db.prepare('SELECT late_payment_surcharge, rebate, side FROM exchange_contracts WHERE id = ?').get(row.exchange_contract_id);
    return c ? { kind: 'EXCHANGE', lps: c.late_payment_surcharge, rebate: c.rebate, side: c.side } : null;
  }
  return null;
}

/**
 * The yearly base rate the contract states, or null where it states none.
 * Blank and 0 both mean none: the Rules make surcharge payable on every overdue
 * bill, so a contract cannot set it to nothing, and the desk's seeded contracts
 * carry 0 for "not filled in".
 */
export function contractLpsPct(terms) {
  const v = Number(terms?.lps);
  return Number.isFinite(v) && v > 0 && v <= MAX_CONTRACT_LPS_PCT ? v : null;
}

/** The LPS terms for a bill: the contract's base rate, else the masters'. */
export function tradingLpsTerms(row) {
  const terms = contractTermsOf(row);
  const own = contractLpsPct(terms);
  const masterPct = getParamNumber('lps_annual_pct', 15);
  return {
    annualPct: own ?? masterPct,
    baseRateOn: own != null ? null : scheduledBaseRate(masterPct),
    graceDays: getParamNumber('trading_lps_grace_days', 0),
    monthlyStepPct: getParamNumber('lps_monthly_step_pct', 0.5),
    stepCapPct: getParamNumber('lps_step_cap_pct', 3),
    rate_source: own != null ? 'CONTRACT' : 'MASTERS',
    // The old screen's rupee figure, kept to say why it was not used.
    ignored_contract_value: own == null && Number(terms?.lps) > MAX_CONTRACT_LPS_PCT ? Number(terms.lps) : null,
  };
}

/**
 * Whether a bill earns surcharge at all. Only a bill paid by receipt on View
 * Bills (LPS_BEARING_TYPES) — so not an LPS bill (no surcharge on surcharge) —
 * not a cancelled bill, not one with no due date or nothing owed on it, not a
 * Seller-side exchange bill (proceeds SJVN pays the client, not a receivable),
 * and only a bill the platform raised itself (from a settlement, or under a
 * contract). A hand-entered bill — the ISET ledger transcribed as samples, or
 * a bill keyed in after the fact — has no receipt history the platform can
 * vouch for, so no surcharge is worked out on it (lpsNotComputedReason).
 */
export function bearsLps(row) {
  if (!row || row.status !== 'ACTIVE' || !LPS_BEARING_TYPES.includes(row.bill_type)) return false;
  if (!row.invoice_due_date || !(Number(row.invoice_amount) > 0)) return false;
  if (!platformRaised(row)) return false;
  const terms = contractTermsOf(row);
  if (terms?.side === 'Seller') return false;
  return true;
}

/** Raised by the platform from a settlement or under a contract, not keyed in by hand. */
export function platformRaised(row) {
  return row?.generated_from === 'SETTLEMENT' || !!row?.bilateral_id || !!row?.exchange_contract_id;
}

/** Why a bill that is of a surcharge-bearing type shows no surcharge, or null. */
export function lpsNotComputedReason(row) {
  if (!row || row.status !== 'ACTIVE' || !LPS_BEARING_TYPES.includes(row.bill_type)) return null;
  if (!platformRaised(row)) return 'Not computed: a hand-entered bill, whose receipts the platform did not record from its issue';
  return null;
}

// ── What surcharge runs on ──────────────────────────────────────────────────

const OLD_LPS_LINE = /^Late payment surcharge/i;
// A credit note that corrects the bill as issued — its rate or its deviation
// charge was wrong — means that part was never owed, so it counts from the
// due date, as REIA counts a revised-REA or dispute credit (invoiceLps.js
// FROM_DUE_DATE). Any other credit (a fee adjustment, a commercial or goodwill
// credit, "other") is a concession given on its own date.
const CORRECTIVE_CREDIT_REASONS = new Set(['RATE_REVISION', 'DSM_ADJUSTMENT']);
// A note raised for surcharge is not principal: no surcharge on surcharge.
const SURCHARGE_NOTE = /surcharge|\bLPS\b/i;

/**
 * The principal of a bill: its amount, less a "Late payment surcharge" lump
 * sum the old bill screens could add to it (a bill raised before 28-Nov-2026);
 * that line was surcharge, and surcharge earns none.
 */
export function oldLpsLineOf(row) {
  let items = null;
  try { items = JSON.parse(row.breakup_json || 'null')?.line_items; } catch { items = null; }
  return Array.isArray(items)
    ? r2(items.filter((l) => OLD_LPS_LINE.test(String(l?.description || ''))).reduce((t, l) => t + (Number(l.amount) || 0), 0))
    : 0;
}
export function principalOf(row) {
  return r2((Number(row.invoice_amount) || 0) - oldLpsLineOf(row));
}

const creditDays = (row) => (row.invoice_date && row.invoice_due_date
  ? Math.max(0, daysBetween(row.invoice_date, row.invoice_due_date)) : 0);

/**
 * The amounts surcharge runs on for a bill: the bill itself, and each approved
 * debit note on it (a rate revision, a DSM correction, a fee adjustment is
 * principal owed for the supply), due on its issue date plus the bill's own
 * credit period, as REIA dates a supplementary bill.
 */
function principalItems(row) {
  const due = String(row.invoice_due_date).slice(0, 10);
  const items = [{
    key: row.id, bill_id: row.id, label: row.invoice_no, amount: principalOf(row),
    start: String(row.invoice_date || due).slice(0, 10), due,
  }];
  // The old lump sum stays owed as it was billed — surcharge, so it earns none,
  // and a licensee's payment clears it with the surcharge, first.
  const oldLps = oldLpsLineOf(row);
  if (oldLps > 0) {
    items.push({ key: `${row.id}:old-lps`, bill_id: row.id, label: `${row.invoice_no} (LPS line)`, amount: oldLps, start: items[0].start, due, noAccrue: true });
  }
  const debits = db.prepare(`
    SELECT id, note_no, amount, reason_code, reason, COALESCE(issued_date, substr(approved_at, 1, 10), substr(created_at, 1, 10)) AS d
    FROM trading_debit_credit_notes
    WHERE view_bill_invoice_id = ? AND note_type = 'DEBIT' AND status IN ('ISSUED', 'SETTLED')
  `).all(row.id);
  for (const n of debits) {
    if (SURCHARGE_NOTE.test(String(n.reason || '')) || !(Number(n.amount) > 0) || !n.d) continue;
    items.push({ key: `${row.id}:${n.id}`, bill_id: row.id, label: n.note_no, amount: r2(n.amount), start: n.d, due: addDays(n.d, creditDays(row)) });
  }
  return items;
}

/**
 * What a client has paid on a bill, each on its date: a receipt and the TDS
 * deducted from it (deducted counts as paid). A reversed receipt paid no cash
 * — a bounced cheque or a credit that was never this client's — so its cash
 * and the reversal's drop out together; but where Finance kept the TDS (it is
 * in the client's TDS return, keep_tds), that TDS stands as paid on the
 * receipt's date, as the bill's outstanding counts it.
 */
function receiptsOn(rowId) {
  const rows = db.prepare(`
    SELECT p.id, p.amount, COALESCE(p.tds_deducted, 0) AS tds, p.payment_date AS date,
      r.id AS rev_id, COALESCE(r.tds_deducted, 0) AS rev_tds
    FROM view_bill_payments p
    LEFT JOIN view_bill_payments r ON r.reverses_payment_id = p.id
    WHERE p.view_bill_invoice_id = ? AND p.reverses_payment_id IS NULL
  `).all(rowId);
  const out = [];
  for (const p of rows) {
    const amount = p.rev_id ? r2(Number(p.tds) + Number(p.rev_tds)) : r2(Number(p.amount) + Number(p.tds));
    if (amount > 0) out.push({ amount, date: p.date, bill_id: rowId });
  }
  return out;
}

/**
 * Credit notes on a bill, each with the date it counts from:
 *  - a corrective credit (CORRECTIVE_CREDIT_REASONS), from the due date;
 *  - a prompt-payment REBATE, from the receipt that earned it — whether
 *    approved yet or still a draft: the client may hold the rebate back when it
 *    pays (tradingRebate.rebateStatus), so the held-back part was never late.
 *    A rejected or cancelled rebate drops out and the surcharge comes back;
 *  - any other approved credit, from its own issue date.
 */
function creditsOn(row) {
  const due = String(row.invoice_due_date).slice(0, 10);
  const notes = db.prepare(`
    SELECT n.amount, n.reason_code, n.status,
      COALESCE(n.issued_date, substr(n.approved_at, 1, 10), substr(n.created_at, 1, 10)) AS d,
      p.payment_date AS earned_on
    FROM trading_debit_credit_notes n
    LEFT JOIN view_bill_payments p ON p.id = n.source_payment_id
    WHERE n.view_bill_invoice_id = ? AND n.note_type = 'CREDIT'
      AND (n.status IN ('ISSUED', 'SETTLED') OR (n.reason_code = 'REBATE' AND n.status = 'DRAFT'))
  `).all(row.id);
  const out = [];
  for (const n of notes) {
    let date;
    if (n.reason_code === 'REBATE') date = n.earned_on || due;
    else if (CORRECTIVE_CREDIT_REASONS.has(n.reason_code)) date = n.d && n.d < due ? n.d : due;
    else date = n.d || due;
    if (Number(n.amount) > 0) out.push({ amount: r2(n.amount), date: String(date).slice(0, 10), bill_id: row.id });
  }
  return out;
}

// ── Whose payments are adjusted LPS first ───────────────────────────────────

/**
 * The trading client a bill is addressed to, and whether it is a distribution
 * licensee. The LPS Rules 2022 (r.5, adjustment towards late payment surcharge) govern what a
 * distribution licensee pays a generating company or trading licensee: every
 * payment goes first to surcharge, then to the monthly charges, the longest
 * overdue bill first — whatever the remittance says it is for. For any other
 * buyer (an open-access consumer, a trader) the Rules do not apply and the
 * contract governs: a receipt recorded against a bill pays that bill.
 */
export function buyerOf(row) {
  const name = String(row?.client_name || '').trim();
  const contractClient = row?.bilateral_id
    ? db.prepare('SELECT client_id FROM bilateral_transactions WHERE id = ?').get(row.bilateral_id)?.client_id
    : row?.exchange_contract_id
      ? db.prepare('SELECT client_id FROM exchange_contracts WHERE id = ?').get(row.exchange_contract_id)?.client_id
      : null;
  const c = db.prepare(`
    SELECT id, client_type FROM trading_clients WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))
    ORDER BY (id = ?) DESC, (status = 'ACTIVE') DESC, created_at DESC LIMIT 1
  `).get(name, contractClient || '');
  return { key: name.toLowerCase(), client_id: c?.id || null, licensee: c?.client_type === 'DISCOM' };
}

/** The bills of a buyer that earn surcharge, and its LPS bills (whose receipts it pays with too). */
function buyerBills(buyerKey) {
  const all = db.prepare(`
    SELECT * FROM view_bill_invoices WHERE status = 'ACTIVE' AND LOWER(TRIM(client_name)) = ?
  `).all(buyerKey);
  return { bearing: all.filter(bearsLps), lpsBills: all.filter((b) => b.bill_type === LPS_BILL_TYPE) };
}

/**
 * A receipt on an LPS bill, as surcharge paid: net of the GST share of that
 * bill (GST on surcharge is tax, not surcharge).
 */
function lpsBillReceipts(lpsBill) {
  const total = Number(lpsBill.invoice_amount) || 0;
  const share = total > 0 ? Math.max(0, total - (Number(lpsBill.gst_amount) || 0)) / total : 1;
  return receiptsOn(lpsBill.id).map((p) => ({ ...p, amount: r2(p.amount * share) }));
}

// ── The accrual ─────────────────────────────────────────────────────────────

const DAY = 86400000;
const dayMs = (iso) => dayDate(iso).getTime();
const msIso = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * Surcharge on a set of bills, day by day, to `asOfIso`.
 *
 *  - Each principal item (a bill, a debit note on it) earns from the day after
 *    its due date, on what of it is unpaid, at the base rate of the FY the day
 *    falls in (or the contract's), +monthlyStepPct for each 30 days of default,
 *    capped at base + stepCapPct — the REIA accrual (accruedLpsTimeline),
 *    applied per item. A payment dated D counts from D+1.
 *  - Grace: an item settled within the grace days earns nothing; once later
 *    than that, it earns from the day after its due date.
 *  - lpsFirst (a distribution licensee, LPS Rules r.5): the money paid is one
 *    pool, adjusted first to surcharge earned and unpaid, then to principal,
 *    the longest overdue first. Otherwise each bill's receipts pay its own
 *    principal, the bill before its notes.
 *
 * Returns per bill: lps earned, lps paid by the adjustment, principal unpaid,
 * days of default, the last day's base and rate, and the day log for bands.
 */
function simulate(bills, { receipts, lpsFirst, asOfIso }) {
  const end = dayMs(asOfIso);
  const workingOnly = lpsCountsWorkingDaysOnly();
  const items = [];
  const credits = [];
  const termsOf = new Map();
  for (const b of bills) {
    const terms = tradingLpsTerms(b);
    termsOf.set(b.id, terms);
    for (const it of principalItems(b)) {
      items.push({
        ...it, startMs: dayMs(it.start), dueMs: dayMs(it.due), principal: 0, added: false,
        charged: 0, pending: 0, payable: 0, paid: 0, base: null, rate: null, log: [], terms,
      });
    }
    credits.push(...creditsOn(b));
  }
  // The principal of an item exists from its start; a payment before that is held.
  items.sort((a, b) => a.dueMs - b.dueMs || a.startMs - b.startMs);
  const events = [
    ...receipts.map((p) => ({ kind: 'PAY', amount: p.amount, on: dayMs(p.date), bill_id: p.bill_id })),
    ...credits.map((c) => ({ kind: 'CREDIT', amount: c.amount, on: dayMs(c.date), bill_id: c.bill_id })),
  ].sort((a, b) => a.on - b.on);
  if (!items.length) return new Map();
  const first = Math.min(...items.map((i) => Math.min(i.startMs, i.dueMs)), ...events.map((e) => e.on));

  let pool = 0;            // money paid not yet adjusted (an advance)
  const poolOf = new Map(); // per bill, where receipts pay their own bill
  let ev = 0;
  const applyPrincipal = (list, amount, { skipClaims = false } = {}) => {
    let left = amount;
    for (const it of list) {
      if (left <= 0.005) break;
      if (!it.added || it.principal <= 0.005 || (skipClaims && it.noAccrue)) continue;
      const take = Math.min(left, it.principal);
      it.principal -= take;
      left -= take;
    }
    return left;
  };
  const applyLps = (list, amount) => {
    let left = amount;
    // Surcharge billed on the old bills as a lump sum, then surcharge earned.
    left = applyPrincipal(list.filter((i) => i.noAccrue), left);
    for (const it of list) {
      if (left <= 0.005) break;
      const owed = it.payable - it.paid;
      if (owed <= 0.005) continue;
      const take = Math.min(left, owed);
      it.paid += take;
      left -= take;
    }
    return left;
  };

  for (let t = first + DAY; t <= end; t += DAY) {
    // Principal comes into being on its start date.
    for (const it of items) if (!it.added && it.startMs < t) { it.added = true; it.principal = it.amount; }
    // Payments and credits dated before today.
    while (ev < events.length && events[ev].on < t) {
      const e = events[ev++];
      if (e.kind === 'CREDIT') {
        // A credit note reduces its own bill; what it leaves over is money in hand.
        const own = items.filter((i) => i.bill_id === e.bill_id);
        for (const it of own) if (!it.added && it.startMs <= e.on) { it.added = true; it.principal = it.amount; }
        const left = applyPrincipal(own, e.amount);
        if (lpsFirst) pool += left; else poolOf.set(e.bill_id, (poolOf.get(e.bill_id) || 0) + left);
      } else if (lpsFirst) pool += e.amount;
      else poolOf.set(e.bill_id, (poolOf.get(e.bill_id) || 0) + e.amount);
    }
    // Adjust the money in hand.
    if (lpsFirst) {
      if (pool > 0.005) pool = applyLps(items, pool);
      if (pool > 0.005) pool = applyPrincipal(items, pool, { skipClaims: true });
    } else {
      for (const [billId, amt] of poolOf) {
        if (amt > 0.005) poolOf.set(billId, applyPrincipal(items.filter((i) => i.bill_id === billId), amt));
      }
    }
    // A day of default on each overdue item.
    for (const it of items) {
      if (it.noAccrue || !it.added || it.dueMs >= t || it.principal <= 0.005) continue;
      if (workingOnly && !isWorkingDay(new Date(t), null)) continue;
      it.charged += 1;
      const step = Math.min((it.terms.monthlyStepPct || 0) * Math.floor((it.charged - 1) / 30), it.terms.stepCapPct || 0);
      const base = it.terms.baseRateOn ? it.terms.baseRateOn(t) : it.terms.annualPct;
      const rate = r6(base + step);
      const amt = (it.principal * rate) / 100 / 365;
      it.base = base;
      it.rate = rate;
      it.log.push({ t, base, rate, principal: it.principal, amt });
      if (it.charged <= (it.terms.graceDays || 0)) it.pending += amt;
      else { it.payable += it.pending + amt; it.pending = 0; }
    }
  }

  const out = new Map();
  for (const b of bills) {
    const own = items.filter((i) => i.bill_id === b.id);
    const main = own[0] && own.find((i) => i.key === b.id);
    const counted = own.filter((i) => i.charged > (i.terms.graceDays || 0));
    const lpsExact = counted.reduce((t, i) => t + i.payable, 0);
    const last = [...own].filter((i) => i.rate != null).sort((x, y) => (y.log.at(-1)?.t || 0) - (x.log.at(-1)?.t || 0))[0];
    const terms = termsOf.get(b.id);
    out.set(b.id, {
      lps: Math.round(lpsExact),
      lps_exact: lpsExact,
      lps_paid: r2(counted.reduce((t, i) => t + i.paid, 0)),
      base: r2(own.reduce((t, i) => t + (i.added && !i.noAccrue ? i.principal : 0), 0)),
      days_overdue: main?.charged || 0,
      annual_pct: last?.base ?? (terms.baseRateOn ? terms.baseRateOn(end) : terms.annualPct),
      effective_pct: last?.rate ?? null,
      items: own.map((i) => ({ key: i.key, label: i.label, counted: i.charged > (i.terms.graceDays || 0), log: i.log })),
    });
  }
  return out;
}

const r6 = (n) => Math.round(n * 1e6) / 1e6;

/**
 * Rate bands in a window: consecutive days on one item at one rate on one
 * principal, with what they earned. What the LPS bill shows of how it was
 * worked out.
 */
export function lpsBands(result, fromIso, toIso) {
  const from = dayMs(fromIso);
  const to = dayMs(toIso);
  const bands = [];
  for (const it of result?.items || []) {
    if (!it.counted) continue;
    let cur = null;
    for (const d of it.log) {
      if (d.t < from || d.t > to) continue;
      const principal = Math.round(d.principal);
      if (cur && cur.rate_pct === d.rate && cur.principal === principal && cur._last === d.t - DAY) {
        cur.days += 1; cur.to = msIso(d.t); cur._amt += d.amt; cur._last = d.t;
      } else {
        if (cur) bands.push(cur);
        cur = { on: it.label, from: msIso(d.t), to: msIso(d.t), days: 1, base_pct: d.base, rate_pct: d.rate, principal, _amt: d.amt, _last: d.t };
      }
    }
    if (cur) bands.push(cur);
  }
  return bands.map(({ _amt, _last, ...b }) => ({ ...b, amount: r2(_amt) }));
}

/**
 * Surcharge on every bill of the buyer this bill belongs to, as of a date.
 * `cache` (a Map) lets a screen listing many bills work each buyer out once.
 */
function buyerResult(row, asOfIso, cache) {
  const buyer = buyerOf(row);
  const ck = `${buyer.key}|${asOfIso}`;
  if (cache?.has(ck)) return cache.get(ck);
  const { bearing, lpsBills } = buyerBills(buyer.key);
  let results = new Map();
  if (buyer.licensee) {
    const receipts = [...bearing.flatMap((b) => receiptsOn(b.id)), ...lpsBills.flatMap(lpsBillReceipts)];
    results = simulate(bearing, { receipts, lpsFirst: true, asOfIso });
  } else {
    for (const b of bearing) {
      const one = simulate([b], { receipts: receiptsOn(b.id), lpsFirst: false, asOfIso });
      results.set(b.id, one.get(b.id));
    }
  }
  const out = { buyer, results, adjustment: buyer.licensee ? 'LPS_RULES_R5' : 'PER_BILL' };
  if (cache) cache.set(ck, out);
  return out;
}

/** Surcharge a bill has earned from its due date to `asOfIso` (inclusive). */
export function tradingLpsAsOf(row, asOfIso = istToday(), cache = null) {
  const none = { lps: 0, days_overdue: 0, base: 0, annual_pct: null, effective_pct: null, rate_source: null, lps_paid: 0, adjustment: null };
  if (!bearsLps(row)) return none;
  const terms = tradingLpsTerms(row);
  const g = buyerResult(row, asOfIso, cache);
  const t = g.results.get(row.id);
  if (!t) return none;
  return { ...t, rate_source: terms.rate_source, ignored_contract_value: terms.ignored_contract_value, adjustment: g.adjustment };
}

/** The live LPS bills charged on a bill, and the surcharge (net of GST) they demand. */
export function lpsBilledOn(rowId) {
  const r = db.prepare(`
    SELECT COALESCE(SUM(invoice_amount - COALESCE(gst_amount, 0)), 0) AS billed, MAX(lps_period) AS last_period, COUNT(*) AS n
    FROM view_bill_invoices WHERE parent_invoice_id = ? AND bill_type = ? AND status = 'ACTIVE'
  `).get(rowId, LPS_BILL_TYPE);
  return { billed: r2(r.billed), last_period: r.last_period || null, count: r.n };
}

/**
 * LPS accrued to today and LPS billed so far, for the View Bills screens; for
 * a distribution licensee also what is left of the bill's principal once its
 * payments are adjusted as the Rules order (surcharge first, oldest bill
 * first), which can differ from the receipts recorded against it.
 */
export function lpsPosition(row, asOfIso = istToday(), cache = null) {
  if (row.bill_type === LPS_BILL_TYPE) return { lps_accrued: null, lps_billed: null };
  const billed = lpsBilledOn(row.id);
  const notComputed = lpsNotComputedReason(row);
  if (notComputed) return { lps_accrued: null, lps_billed: billed.billed, lps_days_overdue: 0, lps_note: notComputed };
  const accrued = row.status === 'ACTIVE' ? tradingLpsAsOf(row, asOfIso, cache) : { lps: 0 };
  return {
    lps_accrued: r2(accrued.lps), lps_billed: billed.billed, lps_days_overdue: accrued.days_overdue || 0,
    lps_adjustment: accrued.adjustment || null,
    lps_principal_unpaid: accrued.adjustment === 'LPS_RULES_R5' ? r2(accrued.base) : null,
    lps_paid_by_adjustment: accrued.adjustment === 'LPS_RULES_R5' ? r2(accrued.lps_paid) : null,
  };
}

/**
 * How the parent bill was taxed, which the surcharge follows. Interest or a
 * late fee for delayed payment is part of the value of the supply it is
 * charged on (CGST Act s.15(2)(d)), so it takes that supply's tax:
 *  - on an energy bill (electricity, HSN 2716, exempt) the surcharge is exempt,
 *    and where the bill also carried a taxable margin, the margin's share of
 *    the surcharge is taxed, in proportion;
 *  - on a fee bill (open access, SLDC consent: a service, SAC 996111 on the
 *    platform's own lines, taxable by default) it bears 18%, or is zero-rated
 *    on the same ground and LUT as the bill was. A fee bill is never electricity:
 *    one that carried no GST and states no ground is still a taxable service,
 *    and its surcharge is taxed (the bill's own omission is not carried over).
 */
export const ENERGY_BILL_TYPES = ['BILATERAL_ENERGY', 'EXCHANGE_ENERGY'];
export function lpsTaxShare(parent) {
  const gst = Number(parent.gst_amount) || 0;
  const value = (Number(parent.invoice_amount) || 0) - gst;
  const energy = !parent.bill_type || ENERGY_BILL_TYPES.includes(parent.bill_type);
  if (value <= 0) return { taxable_share: 0, charge_gst: false, ground: null, ref: null };
  if (parent.gst_exemption_ground) {
    return { taxable_share: 1, charge_gst: false, ground: parent.gst_exemption_ground, ref: parent.gst_exemption_ref || null };
  }
  if (!energy) return { taxable_share: 1, charge_gst: true, ground: null, ref: null };
  if (gst > 0) return { taxable_share: Math.min(1, (gst / GST_RATE) / value), charge_gst: true, ground: null, ref: null };
  return { taxable_share: 0, charge_gst: false, ground: null, ref: null };
}

/** The bands as one line of text, for the LPS bill's basis column. */
function bandsBasis(bands) {
  if (!bands.length) return 'surcharge, % a year';
  const inr0 = (n) => Math.round(n).toLocaleString('en-IN');
  const parts = bands.slice(0, 6).map((b) => `${b.days} d @ ${b.rate_pct}% on ₹${inr0(b.principal)}`);
  return `${parts.join('; ')}${bands.length > 6 ? `; +${bands.length - 6} more` : ''}`;
}

function priceLps(parent, amount, label, basis = 'surcharge, % a year') {
  const tax = lpsTaxShare(parent);
  const taxablePart = rupees(amount * tax.taxable_share);
  const exemptPart = rupees(amount) - taxablePart;
  const lines = [];
  if (exemptPart) lines.push({ description: label, basis, quantity: null, rate: null, amount: exemptPart, gst_taxable: false, code: HSN_ELECTRICITY });
  if (taxablePart) {
    lines.push({
      description: exemptPart ? `${label} — on the taxable part of the bill` : label,
      basis, quantity: null, rate: null, amount: taxablePart, gst_taxable: true, code: SAC_TRADING_SERVICE,
    });
  }
  const gst = tax.charge_gst ? rupees(taxablePart * GST_RATE) : 0;
  return { lines, gst, subtotal: rupees(amount), total: rupees(amount) + gst, ground: tax.ground, ref: tax.ref };
}

/**
 * Per overdue bill, the surcharge earned to the end of `period` (YYYY-MM) and
 * not yet charged on an LPS bill. A month is billed once it is over. A bill
 * already charged for this month or a later one is shown, not offered again;
 * one whose LPS bills now demand more than it has earned (a credit note
 * counted back to the due date) is listed apart for Finance.
 */
export function tradingLpsPreview(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || ''))) throw err(400, 'period must be the month, YYYY-MM');
  if (period >= istToday().slice(0, 7)) throw err(400, `${period} has not ended; surcharge is billed for a month once it is over`);
  const asOf = monthEndIso(period);
  const bills = db.prepare(`
    SELECT * FROM view_bill_invoices
    WHERE status = 'ACTIVE' AND bill_type <> ? AND invoice_due_date IS NOT NULL AND invoice_due_date < ?
    ORDER BY invoice_due_date, invoice_no
  `).all(LPS_BILL_TYPE, asOf);
  const rows = [];
  const already = [];
  const overstated = [];
  const cache = new Map();
  for (const b of bills) {
    if (!bearsLps(b)) continue;
    const accrued = tradingLpsAsOf(b, asOf, cache);
    const billed = lpsBilledOn(b.id);
    const unbilled = rupees((Number(accrued.lps) || 0) - billed.billed);
    if (billed.last_period && billed.last_period >= period) {
      if (unbilled >= 1 || billed.last_period === period) already.push({ invoice_id: b.id, invoice_no: b.invoice_no, last_period: billed.last_period });
      continue;
    }
    if (unbilled <= -1) {
      overstated.push({ invoice_id: b.id, invoice_no: b.invoice_no, accrued: accrued.lps, billed: billed.billed, excess: -unbilled });
      continue;
    }
    if (unbilled < 1) continue;
    const from = billed.last_period ? addDays(monthEndIso(billed.last_period), 1) : addDays(String(b.invoice_due_date).slice(0, 10), 1);
    const label = `Late payment surcharge on ${b.invoice_no} (due ${String(b.invoice_due_date).slice(0, 10)}), ${from} to ${asOf} — Electricity (LPS and Related Matters) Rules, 2022`;
    // How it was worked out in this window: each run of days at one rate on one
    // principal. The base is the one of the FY each day fell in.
    const bands = lpsBands(accrued, from, asOf);
    const rates = bands.map((x) => x.rate_pct);
    const basePcts = [...new Set(bands.map((x) => x.base_pct))];
    const priced = priceLps(b, unbilled, label, bandsBasis(bands));
    rows.push({
      invoice_id: b.id, invoice_no: b.invoice_no, bill_type: b.bill_type, client_name: b.client_name,
      due_date: String(b.invoice_due_date).slice(0, 10), days_overdue: accrued.days_overdue,
      base_pct: basePcts.length ? basePcts[basePcts.length - 1] : accrued.annual_pct,
      base_pcts: basePcts.length ? basePcts : [accrued.annual_pct],
      rate_pct: accrued.effective_pct,
      rate_min_pct: rates.length ? Math.min(...rates) : accrued.effective_pct,
      rate_max_pct: rates.length ? Math.max(...rates) : accrued.effective_pct,
      bands, adjustment: accrued.adjustment, rate_source: accrued.rate_source,
      ignored_contract_value: accrued.ignored_contract_value ?? null,
      accrued_to_month_end: accrued.lps, billed_before: billed.billed, outstanding_principal: r2(accrued.base),
      lps_amount: priced.subtotal, gst_amount: priced.gst, total: priced.total, from, to: asOf,
      gst_treatment: priced.gst ? 'GST 18%' : priced.ground ? `Zero-rated (${priced.ground})` : priced.lines.some((l) => l.gst_taxable) ? 'Taxable, GST not charged' : 'Exempt (HSN 2716)',
      _priced: priced,
    });
  }
  return {
    period, as_of: asOf,
    rows: rows.map(({ _priced, ...r }) => r),
    already_billed: already,
    overstated,
    total: rupees(rows.reduce((t, r) => t + r.total, 0)),
    _priced: new Map(rows.map((r) => [r.invoice_id, r._priced])),
  };
}

/**
 * Raise the month's LPS bills: one per overdue bill picked (all, if none is
 * named), each in the register as a bill of its own, numbered in the LPS series
 * with the addressee's code, due after the parent's own credit period.
 */
export function raiseTradingLpsBills({ period, invoiceIds = null, actorName = null }) {
  const preview = tradingLpsPreview(period);
  const only = Array.isArray(invoiceIds) && invoiceIds.length ? new Set(invoiceIds) : null;
  const invoiceDate = istToday();
  const raised = [];
  const skipped = [];
  for (const r of preview.rows) {
    if (only && !only.has(r.invoice_id)) continue;
    const parent = db.prepare('SELECT * FROM view_bill_invoices WHERE id = ?').get(r.invoice_id);
    const priced = preview._priced.get(r.invoice_id);
    const credit = parent.invoice_date && parent.invoice_due_date ? Math.max(0, daysBetween(parent.invoice_date, parent.invoice_due_date)) : 7;
    const id = newId('VBI');
    // Numbered after the month it bills, as every bill in the series is.
    const invoiceNo = genSjvnInvoiceNo('LPS', addresseeCode(parent.client_name) || parent.client_name, `${period}-01`);
    const breakup = {
      line_items: priced.lines,
      lps: {
        parent_invoice_id: parent.id, parent_invoice_no: parent.invoice_no, period, from: r.from, to: r.to,
        due_date: r.due_date, days_overdue: r.days_overdue, base_pct: r.base_pct, base_pcts: r.base_pcts,
        rate_pct: r.rate_pct, rate_min_pct: r.rate_min_pct, rate_max_pct: r.rate_max_pct, bands: r.bands,
        adjustment: r.adjustment, rate_source: r.rate_source,
        accrued_to_month_end: r.accrued_to_month_end, billed_before: r.billed_before,
        rule: 'Electricity (Late Payment Surcharge and Related Matters) Rules, 2022 — base rate, +0.5% per month of default, capped at base +3%',
      },
      warnings: [],
    };
    try {
      db.prepare(`
        INSERT INTO view_bill_invoices (
          id, bill_type, client_name, invoice_no, invoice_amount, invoice_date, invoice_due_date,
          supply_from_date, supply_to_date, invoice_generated_on, remarks, status,
          bilateral_id, exchange_contract_id, gst_amount, breakup_json, settlement_basis, generated_from,
          bilateral_buyer, gst_exemption_ground, gst_exemption_ref, parent_invoice_id, lps_period
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, 'FINAL', 'SETTLEMENT', ?, ?, ?, ?, ?)
      `).run(
        id, LPS_BILL_TYPE, parent.client_name, invoiceNo, priced.total, invoiceDate, addDays(invoiceDate, credit),
        r.from, r.to, new Date().toISOString().slice(0, 16).replace('T', ' '),
        `Late payment surcharge on ${parent.invoice_no} for ${period}${actorName ? ` — raised by ${actorName}` : ''}`,
        parent.bilateral_id || null, parent.exchange_contract_id || null, priced.gst, JSON.stringify(breakup),
        parent.bilateral_buyer || null, priced.ground, priced.ref, parent.id, period,
      );
    } catch (e) {
      // Only the one-a-month index means "already charged"; any other clash
      // (an invoice number taken) is a fault to see, not a bill to skip.
      if (/UNIQUE/i.test(e.message) && /parent_invoice_id/.test(e.message)) {
        skipped.push({ invoice_no: parent.invoice_no, reason: `already charged for ${period}` });
        continue;
      }
      throw e;
    }
    raised.push({ id, invoice_no: invoiceNo, parent_invoice_no: parent.invoice_no, lps_amount: priced.subtotal, gst_amount: priced.gst, total: priced.total });
  }
  return { period, raised, skipped, total: rupees(raised.reduce((t, x) => t + x.total, 0)) };
}
