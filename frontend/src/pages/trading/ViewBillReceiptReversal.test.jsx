import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// A receipt on a View Bills invoice is reversed by Finance with a reason — a
// bounced cheque, a wrong UTR — never deleted. And the Generate Bill form
// charges GST unless a zero-rating ground is given.

const state = vi.hoisted(() => ({ user: { role: 'FINANCE_USER' }, reversed: [] }));
const ROW = {
  id: 'VBI-1', invoice_no: 'SJVN/BILAT/SLDC/NDMC/202609/77', bill_type: 'BILATERAL_SLDC', client_name: 'NDMC',
  invoice_amount: 5900, invoice_date: '2026-09-05', status: 'ACTIVE', outstanding: 800, billed_amount: 5900,
};
const FULL = {
  ...ROW,
  standing: { billed: 5900, received: 5000, tds: 100, outstanding: 800 },
  reversal_reasons: { BOUNCED_CHEQUE: 'Cheque bounced / dishonoured', WRONG_UTR: 'Wrong UTR' },
  payments: [{ id: 'VBP-1', amount: 5000, tds_deducted: 100, payment_date: '2026-09-20', bank_name: 'SBI', reference: 'CHQ 004512' }],
};
vi.mock('../../api/client.js', () => {
  const api = {
    viewBillInvoices: {
      list: () => Promise.resolve([ROW]),
      get: () => Promise.resolve(FULL),
      reversePayment: (id, pid, body) => { state.reversed.push({ id, pid, body }); return Promise.resolve({ standing: { outstanding: 5900 } }); },
    },
    tradingNotes: { list: () => Promise.resolve([]), reference: () => Promise.resolve({ reason_codes: [] }) },
  };
  return { api, default: api };
});
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));

const Ledger = (await import('./ViewBillInvoiceLedger.jsx')).default;
const { gstProblems } = await import('./BillGenerationForm.jsx');

let host, root;
beforeEach(() => {
  state.reversed = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async (props = {}) => {
  await act(async () => { root.render(<MemoryRouter><Ledger billType="BILATERAL_SLDC" title="SLDC" {...props} /></MemoryRouter>); });
};
const click = async (el) => { await act(async () => { el.click(); }); };
const setValue = async (el, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};
const byText = (sel, re) => [...document.querySelectorAll(sel)].find((b) => re.test(b.textContent));

describe('receipt reversal', () => {
  it('lets Finance reverse a receipt, asking why first', async () => {
    await render();
    await click(byText('button', /^View$/));
    await click(byText('button', /^Reverse$/));
    // Submitting with no reason is stopped by a popup, and nothing is sent.
    await click(byText('button', /Reverse receipt/));
    expect(document.body.textContent).toMatch(/Pick why the receipt is being reversed/);
    expect(state.reversed).toHaveLength(0);
    await click(byText('button', /^OK$|Close|Got it/) || document.querySelector('.alert-popup-actions button'));
    await setValue(document.querySelector('select[name="reason_code"]'), 'BOUNCED_CHEQUE');
    await setValue(document.querySelector('textarea[name="reason"]'), 'Cheque 004512 returned, memo 12-Oct');
    await click(byText('button', /Reverse receipt/));
    expect(state.reversed).toHaveLength(1);
    expect(state.reversed[0].pid).toBe('VBP-1');
    expect(state.reversed[0].body.reason_code).toBe('BOUNCED_CHEQUE');
  });

  it('offers no Reverse to the desk', async () => {
    state.user = { role: 'TRADING_USER' };
    await render();
    await click(byText('button', /^View$/));
    expect(byText('button', /^Reverse$/)).toBeUndefined();
    state.user = { role: 'FINANCE_USER' };
  });

  // The link follows FINANCE_CONFIRM (the API's group) through actsAs, so a
  // role made on Role Powers that works as Finance draws it too, and no one
  // outside the group does — the desk and management only read receipts.
  it.each([
    ['Finance', { role: 'FINANCE_USER' }, true],
    ['a made role acting as Finance', { role: 'CUSTOM_FIN_CLERK', roles: ['CUSTOM_FIN_CLERK', 'FINANCE_USER'] }, true],
    ['an additional charge held for Finance', { role: 'FINANCE_USER', real_role: 'TRADING_USER' }, true],
    ['the trading desk', { role: 'TRADING_USER' }, false],
    ['the trading admin', { role: 'TRADING_ADMIN' }, false],
    ['management', { role: 'MANAGEMENT' }, false],
    ['a made role acting as management', { role: 'CUSTOM_VIEWER', roles: ['CUSTOM_VIEWER', 'MANAGEMENT'] }, false],
  ])('Reverse for %s: %s', async (_who, user, shown) => {
    state.user = user;
    try {
      await render();
      await click(byText('button', /^View$/));
      expect(!!byText('button', /^Reverse$/)).toBe(shown);
    } finally {
      state.user = { role: 'FINANCE_USER' };
    }
  });

  it('offers Payment Details to the desk and Finance, not to management', async () => {
    const offered = async (user) => {
      state.user = user;
      act(() => root.unmount());
      root = createRoot(host);
      await render({ showPaymentColumns: true });
      return !!byText('button', /^Payment Details$/);
    };
    try {
      expect(await offered({ role: 'TRADING_USER' })).toBe(true);
      expect(await offered({ role: 'FINANCE_USER' })).toBe(true);
      expect(await offered({ role: 'CUSTOM_FIN_CLERK', roles: ['CUSTOM_FIN_CLERK', 'FINANCE_USER'] })).toBe(true);
      expect(await offered({ role: 'MANAGEMENT' })).toBe(false);
    } finally {
      state.user = { role: 'FINANCE_USER' };
    }
  });
});

describe('Generate Bill GST', () => {
  it('needs nothing while GST is on, and a ground plus LUT reference when it is off', () => {
    expect(gstProblems({ bill_type: 'TRADING_MARGIN', gst_applicable: true })).toEqual([]);
    expect(gstProblems({ bill_type: 'BILATERAL_ENERGY', gst_applicable: false })).toEqual([]);
    expect(gstProblems({ bill_type: 'TRADING_MARGIN', gst_applicable: false, gst_exemption_ground: '', gst_exemption_ref: '' })).toHaveLength(2);
    expect(gstProblems({ bill_type: 'TRADING_MARGIN', gst_applicable: false, gst_exemption_ground: 'SEZ_LUT', gst_exemption_ref: 'AD0201260001234' })).toEqual([]);
  });
});
