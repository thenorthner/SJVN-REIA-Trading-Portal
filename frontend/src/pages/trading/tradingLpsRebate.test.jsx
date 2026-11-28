import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// Trading bills, 28-Nov-2026: no "Whether LPS" switch on Generate Bill; the
// contract's LPS is a yearly base rate and its rebate a share of the energy
// value; View Bills shows LPS accrued and billed per bill, lists the LPS bills,
// and the desk raises a month's LPS bills from a preview.

const state = vi.hoisted(() => ({ user: { role: 'TRADING_USER' }, raised: [], previewed: [] }));
const PARENT = {
  id: 'VBI-1', invoice_no: 'SJVN/ENERGY/NDMC/202608/1', bill_type: 'BILATERAL_ENERGY', client_name: 'NDMC',
  invoice_amount: 100000, invoice_date: '2026-08-24', invoice_due_date: '2026-08-31', status: 'ACTIVE',
  outstanding: 100000, billed_amount: 100000, lps_accrued: 2049, lps_billed: 986,
};
const LPS = {
  id: 'VBI-2', invoice_no: 'SJVN/LPS/NDMC/202610/1', bill_type: 'TRADING_LPS', client_name: 'NDMC',
  invoice_amount: 986, invoice_date: '2026-10-02', invoice_due_date: '2026-10-09', status: 'ACTIVE',
  outstanding: 986, billed_amount: 986, lps_accrued: null, lps_billed: null,
  parent_invoice_id: 'VBI-1', parent_invoice_no: PARENT.invoice_no, parent_bill_type: 'BILATERAL_ENERGY', lps_period: '2026-09',
};
const PREVIEW = {
  period: '2026-10', as_of: '2026-10-31', total: 1063, overstated: [], already_billed: [],
  rows: [
    { invoice_id: 'VBI-1', invoice_no: PARENT.invoice_no, bill_type: 'BILATERAL_ENERGY', client_name: 'NDMC', due_date: '2026-08-31',
      days_overdue: 61, base_pct: 12, rate_pct: 13, rate_source: 'CONTRACT', lps_amount: 1063, gst_amount: 0, total: 1063, gst_treatment: 'Exempt (HSN 2716)' },
    { invoice_id: 'VBI-9', invoice_no: 'SJVN/EXCHANGE/X/1', bill_type: 'EXCHANGE_ENERGY', client_name: 'X', due_date: '2026-09-10',
      days_overdue: 51, base_pct: 15, rate_pct: 15.5, rate_source: 'MASTERS', lps_amount: 500, gst_amount: 0, total: 500, gst_treatment: 'Exempt (HSN 2716)' },
  ],
};
vi.mock('../../api/client.js', () => {
  const api = {
    viewBillInvoices: {
      list: () => Promise.resolve([PARENT, LPS]),
      get: (id) => Promise.resolve(id === 'VBI-1'
        ? { ...PARENT, payments: [], standing: { outstanding: 100000 }, lps_days_overdue: 89, lps_bills: [{ id: 'VBI-2', invoice_no: LPS.invoice_no, invoice_amount: 986, lps_period: '2026-09', status: 'ACTIVE' }],
          rebate: { pct: 2, energy_value: 90000, amount: 1800, eligible: false, reason: 'Not yet paid in full' } }
        : { ...LPS, payments: [] }),
      lpsPreview: (period) => { state.previewed.push(period); return Promise.resolve(PREVIEW); },
      raiseLps: (body) => { state.raised.push(body); return Promise.resolve({ raised: [{ id: 'VBI-3' }], total: 1063, skipped: [] }); },
    },
    tradingNotes: { list: () => Promise.resolve([]), reference: () => Promise.resolve({ reason_codes: ['RATE_REVISION', 'REBATE', 'OTHER'] }) },
    billing: { meta: () => Promise.resolve({ bill_types: [] }), clients: () => Promise.resolve([]), contracts: () => Promise.resolve([]) },
  };
  return { api, default: api };
});
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));

const Ledger = (await import('./ViewBillInvoiceLedger.jsx')).default;
const { endedMonths, lpsRateText, LPS_LEDGERS } = await import('./ViewBillInvoiceLedger.jsx');
const BillGenerationForm = (await import('./BillGenerationForm.jsx')).default;
const terms = await import('../../lib/tradingContractTerms.jsx');

let host, root;
beforeEach(() => {
  state.user = { role: 'TRADING_USER' };
  state.raised = [];
  state.previewed = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async (el) => { await act(async () => { root.render(<MemoryRouter>{el}</MemoryRouter>); }); };
const click = async (el) => { await act(async () => { el.click(); }); };
const setValue = async (el, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};
const byText = (sel, re) => [...document.querySelectorAll(sel)].find((b) => re.test(b.textContent));
const submitLps = () => [...document.querySelectorAll('button[type="submit"]')].find((b) => /LPS bill/.test(b.textContent));

describe('Generate Bill', () => {
  it('has no "Whether LPS" switch', async () => {
    await render(<BillGenerationForm />);
    expect(document.body.textContent).not.toMatch(/Whether LPS/);
    expect(document.querySelector('input[name="lps"]')).toBeNull();
  });
});

describe('the contract\'s LPS and rebate terms', () => {
  it('reads LPS as a yearly base rate and the rebate as a percentage, both optional', () => {
    expect(terms.LPS_LABEL).toBe('Late Payment Surcharge (LPS) base rate (% a year)');
    expect(terms.REBATE_LABEL).toBe('Prompt-payment rebate (% of energy value)');
    expect(terms.contractTermProblems({ late_payment_surcharge: '', rebate: '' })).toEqual([]);
    expect(terms.contractTermProblems({ late_payment_surcharge: '13.5', rebate: '1.5' })).toEqual([]);
    expect(terms.contractTermProblems({ late_payment_surcharge: '5000', rebate: '25' })).toHaveLength(2);
  });

  it('opens a popup when a field is left holding a figure the API refuses', async () => {
    const seen = [];
    const Harness = () => {
      const [form, setForm] = React.useState({ late_payment_surcharge: '', rebate: '' });
      return <terms.ContractTermFields form={form} set={(k, v) => setForm((f) => ({ ...f, [k]: v }))} onProblem={(m) => seen.push(m)} />;
    };
    await render(<Harness />);
    expect(document.body.textContent).toMatch(/Late Payment Surcharge \(LPS\) base rate \(% a year\)/);
    expect(document.body.textContent).toMatch(/Prompt-payment rebate \(% of energy value\)/);
    const lps = document.querySelector('input[name="late_payment_surcharge"]');
    await setValue(lps, '5000');
    await act(async () => { lps.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(seen[0]).toMatch(/yearly rate from 0 to 30/);
  });
});

describe('View Bills and LPS', () => {
  it('shows LPS accrued and billed per bill, and the LPS bill beside its parent', async () => {
    await render(<Ledger billType="BILATERAL_ENERGY" title="Energy" showPaymentColumns />);
    const heads = [...document.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads.some((h) => /LPS Accrued/.test(h))).toBe(true);
    expect(heads.some((h) => /LPS Billed/.test(h))).toBe(true);
    const rows = [...document.querySelectorAll('tbody tr')].map((tr) => tr.textContent);
    expect(rows.find((t) => t.includes(PARENT.invoice_no) && !t.includes('LPS bill'))).toMatch(/2,049.*986/);
    expect(rows.find((t) => t.includes(LPS.invoice_no))).toMatch(new RegExp(`LPS bill on ${PARENT.invoice_no.replace(/\//g, '\\/')}, Sep 2026`));
  });

  it('shows what a bill has earned, its LPS bills and its rebate in the View popup', async () => {
    await render(<Ledger billType="BILATERAL_ENERGY" title="Energy" showPaymentColumns />);
    await click([...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === `View ${PARENT.invoice_no}`));
    expect(document.body.textContent).toMatch(/Accrued to today: ₹2,049 · 89 days overdue/);
    expect(document.body.textContent).toMatch(/Billed on LPS bills: ₹986/);
    expect(document.body.textContent).toMatch(/Prompt-payment rebate: 2% of energy ₹90,000 = ₹1,800 — Not yet paid in full/);
  });

  it('raises a month\'s LPS bills from a preview of this ledger\'s overdue bills', async () => {
    await render(<Ledger billType="BILATERAL_ENERGY" title="Energy" showPaymentColumns />);
    await click(byText('button', /^Raise LPS bills$/));
    const month = document.querySelector('select[name="lps_period"]');
    const options = [...month.querySelectorAll('option')].map((o) => o.value).filter(Boolean);
    expect(options).toEqual(endedMonths());
    await setValue(month, '2026-10');
    expect(state.previewed).toEqual(['2026-10']);
    // Only this ledger's bill is offered; the exchange bill belongs to another ledger.
    expect(document.body.textContent).toMatch(/12 → 13/);
    expect(document.body.textContent).not.toMatch(/SJVN\/EXCHANGE\/X\/1/);
    // Nothing ticked: a popup, and nothing raised.
    const box = document.querySelector('input[name="lps_VBI-1"]');
    await click(box);
    await click(submitLps());
    expect(document.body.textContent).toMatch(/Tick at least one bill/);
    expect(state.raised).toHaveLength(0);
    await click(document.querySelector('.alert-popup-actions button') || byText('button', /^OK$/));
    await click(document.querySelector('input[name="lps_VBI-1"]'));
    expect(submitLps().textContent).toBe('Raise 1 LPS bill');
    await click(submitLps());
    expect(state.raised).toEqual([{ period: '2026-10', invoice_ids: ['VBI-1'] }]);
  });

  it('offers no Raise LPS bills to Finance or where the ledger takes no receipts', async () => {
    state.user = { role: 'FINANCE_USER' };
    await render(<Ledger billType="BILATERAL_ENERGY" title="Energy" showPaymentColumns />);
    expect(byText('button', /^Raise LPS bills$/)).toBeUndefined();
    state.user = { role: 'TRADING_USER' };
    await render(<Ledger billType="TRADING_MARGIN" title="Margin" />);
    expect(byText('button', /^Raise LPS bills$/)).toBeUndefined();
  });

  it('offers no Raise LPS bills on an exchange energy ledger, even where it shows receipts', async () => {
    await render(<Ledger billType="EXCHANGE_ENERGY" title="DAM Energy" showPaymentColumns />);
    expect(byText('button', /^Raise LPS bills$/)).toBeUndefined();
    expect(LPS_LEDGERS).toEqual(['BILATERAL_ENERGY', 'BILATERAL_OA', 'BILATERAL_SLDC']);
  });

  it('shows each FY\'s base rate and the range of rates charged', () => {
    expect(lpsRateText({ base_pcts: [13.85, 13.7], rate_min_pct: 13.7, rate_max_pct: 14.2, rate_pct: 14.2 })).toBe('13.85 / 13.7 → 13.7–14.2');
    expect(lpsRateText({ base_pct: 12, rate_pct: 13 })).toBe('12 → 13');
    expect(lpsRateText({ base_pcts: [12], rate_min_pct: 12, rate_max_pct: 12 })).toBe('12 → 12');
  });

  it('says a hand-entered bill\'s surcharge is not computed, and shows a licensee\'s principal after the Rules\' adjustment', async () => {
    const hand = { ...PARENT, id: 'VBI-7', invoice_no: 'ISET/7', lps_accrued: null, lps_billed: 0, lps_note: 'Not computed: a hand-entered bill, whose receipts the platform did not record from its issue' };
    const listSpy = vi.spyOn((await import('../../api/client.js')).api.viewBillInvoices, 'list').mockResolvedValue([PARENT, hand]);
    const getSpy = vi.spyOn((await import('../../api/client.js')).api.viewBillInvoices, 'get').mockResolvedValue({
      ...PARENT, payments: [], standing: { outstanding: 100000 }, lps_bills: [], lps_adjustment: 'LPS_RULES_R5', lps_principal_unpaid: 15386.3,
    });
    await render(<Ledger billType="BILATERAL_ENERGY" title="Energy" showPaymentColumns />);
    const rows = [...document.querySelectorAll('tbody tr')].map((tr) => tr.textContent);
    expect(rows.find((t) => t.includes('ISET/7'))).toMatch(/Not computed/);
    await click([...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === `View ${PARENT.invoice_no}`));
    expect(document.body.textContent).toMatch(/Principal unpaid after the Rules' order of adjustment \(surcharge first, oldest bill first\): ₹15,386.3/);
    listSpy.mockRestore();
    getSpy.mockRestore();
  });

  it('lists the months that are over, newest first', () => {
    expect(endedMonths(3, new Date(2026, 10, 28))).toEqual(['2026-10', '2026-09', '2026-08']);
    expect(endedMonths(2, new Date(2027, 0, 5))).toEqual(['2026-12', '2026-11']);
  });
});
