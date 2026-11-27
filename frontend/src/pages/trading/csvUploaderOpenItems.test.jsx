import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// The Charges Uploader asks which exchange the file is from; a loaded upload can
// be withdrawn with a reason by the desk only; the Exchange Charges Register
// shows what the uploads loaded, by month and exchange.

const state = vi.hoisted(() => ({ user: { role: 'TRADING_USER' }, withdrawn: [], chargesParams: [] }));
const UPLOAD = {
  id: 'UPL-1', upload_kind: 'CHARGES', exchange: 'IEX', start_date: '2026-10-01', end_date: '2026-10-31',
  filename: 'iex-oct.csv', row_count: 3, rows_replaced: 0, status: 'PROCESSED', created_at: '2026-11-02 10:00:00',
};
vi.mock('../../api/client.js', () => {
  const api = {
    csvUploads: {
      meta: () => Promise.resolve({ charges_types: ['Exchange Fee'], exchanges: ['IEX', 'PXIL', 'HPX'], upload_types: [], rldcs: [], templates: {} }),
      list: () => Promise.resolve([UPLOAD]),
      withdraw: (id, reason) => {
        state.withdrawn.push({ id, reason });
        return Promise.resolve({ upload: { ...UPLOAD, status: 'CANCELLED' }, rows_removed: 3 });
      },
      charges: (params) => {
        state.chargesParams.push(params);
        return Promise.resolve({
          month: params.month, exchange: params.exchange || null, exchanges: ['IEX', 'PXIL', 'HPX'],
          lines: [{ id: 'XCL-1', upload_id: 'UPL-1', charge_date: '2026-10-02', exchange: 'IEX', portfolio_id: 'N1HP0PTC0850', client_name: 'NDMC', charge_head: 'Exchange Fee', amount_inr: 1234.5, filename: 'iex-oct.csv', uploaded_at: '2026-11-02 10:00:00' }],
          totals: [{ exchange: 'IEX', portfolio_id: 'N1HP0PTC0850', client_name: 'NDMC', charge_head: 'Exchange Fee', days: 1, amount_inr: 1234.5 }],
          total_inr: 1234.5,
          uploads: [{ upload_id: 'UPL-1', bills: [{ invoice_no: 'SJVN/EXCHANGE/OA/1' }] }],
        });
      },
    },
  };
  return { api, default: api };
});
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));

const ChargesUploader = (await import('./ChargesUploader.jsx')).default;
const Register = (await import('./ExchangeChargesRegister.jsx')).default;

let host, root;
beforeEach(() => {
  state.withdrawn = [];
  state.chargesParams = [];
  state.user = { role: 'TRADING_USER' };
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

describe('Charges Uploader', () => {
  it('asks for the exchange from a dropdown, and says so when it is left out', async () => {
    await render(<ChargesUploader />);
    const sel = document.querySelector('select[name="exchange"]');
    expect([...sel.options].map((o) => o.value)).toEqual(['', 'IEX', 'PXIL', 'HPX']);
    await click(byText('button', /Upload File/));
    expect(document.body.textContent).toMatch(/Choose the exchange the charges are from/);
  });

  it('withdraws an upload only with a reason, and sends that reason', async () => {
    await render(<ChargesUploader />);
    await click(byText('button', /^Withdraw$/));
    await click(byText('button', /Withdraw upload/));
    expect(document.body.textContent).toMatch(/at least 10 characters/);
    expect(state.withdrawn).toEqual([]);
    await click(byText('button', /^OK$|Close|Got it/) || document.querySelector('[role="alertdialog"] button'));
    await setValue(document.querySelector('textarea[name="reason"]'), 'Loaded the September file by mistake');
    await click(byText('button', /Withdraw upload/));
    expect(state.withdrawn).toEqual([{ id: 'UPL-1', reason: 'Loaded the September file by mistake' }]);
    expect(document.body.textContent).toMatch(/3 rows it loaded were removed/);
  });

  it('offers no withdraw to a role that only reads', async () => {
    state.user = { role: 'FINANCE_USER' };
    await render(<ChargesUploader />);
    expect(byText('button', /^Withdraw$/)).toBeUndefined();
    expect(document.body.textContent).toMatch(/uploaded by the trading desk/);
  });
});

describe('Exchange Charges Register', () => {
  it('lists the month by portfolio and day, with the bills priced off each upload', async () => {
    await render(<Register />);
    expect(state.chargesParams[0].month).toMatch(/^\d{4}-\d{2}$/);
    expect(document.body.textContent).toMatch(/N1HP0PTC0850/);
    expect(document.body.textContent).toMatch(/SJVN\/EXCHANGE\/OA\/1/);
    expect(document.body.textContent).toMatch(/total ₹1,234\.50/);
    await setValue(document.querySelector('select[name="exchange"]'), 'PXIL');
    expect(state.chargesParams.at(-1).exchange).toBe('PXIL');
  });
});
