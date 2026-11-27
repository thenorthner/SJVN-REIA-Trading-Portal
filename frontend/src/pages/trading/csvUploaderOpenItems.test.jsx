import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// The Charges Uploader asks which exchange the file is from; a loaded upload can
// be withdrawn with a reason by the desk only; the Exchange Charges Register
// shows what the uploads loaded, by month and exchange.

const state = vi.hoisted(() => ({ user: { role: 'TRADING_USER' }, withdrawn: [], chargesParams: [], created: [] }));
const RLDC_UPLOAD = {
  id: 'UPL-R1', upload_kind: 'RLDC_SCHEDULE', reading_date: '2026-10-05', revision_no: '1', upload_type: 'Implemented Schedule',
  filename: 'nrldc-05oct.csv', row_count: 7, rows_replaced: 0, rows_matched: 2, status: 'PROCESSED', created_at: '2026-11-02 10:00:00',
  unmatched_approvals: [
    { approval_no: 'NR/MACTH/2026/2', rows: 2, reason: 'NO_DEAL' },
    { approval_no: 'NR/DUP/2026/1', rows: 3, reason: 'SEVERAL_DEALS' },
  ],
};
const UPLOAD = {
  id: 'UPL-1', upload_kind: 'CHARGES', exchange: 'IEX', start_date: '2026-10-01', end_date: '2026-10-31',
  filename: 'iex-oct.csv', row_count: 3, rows_replaced: 0, status: 'PROCESSED', created_at: '2026-11-02 10:00:00',
};
vi.mock('../../api/client.js', () => {
  const api = {
    csvUploads: {
      meta: () => Promise.resolve({ charges_types: ['Exchange Fee'], exchanges: ['IEX', 'PXIL', 'HPX'], upload_types: ['Implemented Schedule'], rldcs: [], templates: { RLDC_SCHEDULE: { columns: ['approval_no', 'time_block'], required: ['approval_no'], target: 'Implemented Schedule reports' } } }),
      list: (params) => Promise.resolve(params?.kind === 'RLDC_SCHEDULE' ? [RLDC_UPLOAD] : [UPLOAD]),
      create: (form, file) => {
        state.created.push({ form, file });
        return Promise.resolve({ ...RLDC_UPLOAD, filename: file.name });
      },
      withdraw: (id, reason) => {
        state.withdrawn.push({ id, reason });
        return Promise.resolve({ upload: { ...UPLOAD, status: 'CANCELLED' }, rows_removed: 3, rows_restored: 2, rows_not_restored: 0 });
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
const RldcUploader = (await import('./RldcScheduleUploader.jsx')).default;

let host, root;
beforeEach(() => {
  state.withdrawn = [];
  state.chargesParams = [];
  state.created = [];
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
    expect(document.body.textContent).toMatch(/3 rows it loaded were removed\. 2 rows it had replaced are back\./);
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

describe('RLDC Schedule Uploader', () => {
  it('lists how many rows matched an SJVN approval and the approval numbers that did not', async () => {
    await render(<RldcUploader />);
    const text = document.body.textContent;
    expect(text).toMatch(/SJVN Approvals/);
    expect(text).toMatch(/2 of 7 matched/);
    expect(text).toMatch(/Not SJVN's, not billed: NR\/MACTH\/2026\/2 \(2 rows\); NR\/DUP\/2026\/1 \(3 rows, on more than one SJVN deal\)/);
    expect(text).toMatch(/Rows of other traders' approvals are loaded but never billed/);
    expect(text).toMatch(/withdraw the newest upload first|comes back if this upload is withdrawn/);
    // 2 matched + 5 unmatched = all 7 in force: nothing replaced by a later upload.
    expect(text).not.toMatch(/replaced by a later upload/);
  });

  it('says how many rows a later revision replaced, rather than calling them unmatched', async () => {
    const saved = { ...RLDC_UPLOAD };
    Object.assign(RLDC_UPLOAD, { rows_matched: 0, unmatched_approvals: [] });
    try {
      await render(<RldcUploader />);
      const text = document.body.textContent;
      expect(text).toMatch(/0 of 7 matched/);
      expect(text).toMatch(/7 replaced by a later upload/);
    } finally {
      Object.assign(RLDC_UPLOAD, saved);
    }
  });

  it('after an upload, warns with the unmatched approval numbers', async () => {
    await render(<RldcUploader />);
    await setValue(document.querySelector('input[name="reading_date"]'), '2026-10-05');
    await setValue(document.querySelector('input[name="revision_no"]'), '1');
    await setValue(document.querySelector('select[name="upload_type"]'), 'Implemented Schedule');
    const input = document.querySelector('input[type="file"]');
    const f = new File(['approval_no,time_block,mw\nNR/1,1,5\n'], 'nrldc-05oct.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [f] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await click(byText('button', /Upload File/));
    expect(state.created).toHaveLength(1);
    const text = document.body.textContent;
    expect(text).toMatch(/2 of 7 rows matched an SJVN bilateral approval and can be billed/);
    expect(text).toMatch(/correct the approval number on the deal/);
  });
});
