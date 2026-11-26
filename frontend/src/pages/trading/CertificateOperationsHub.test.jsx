import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

// The hub used to invent its bid book with Math.random() while rec_bids,
// escert_orders and the REC ledger sat in the database unread, and its Submit
// button told the trader nothing had been sent. Both registers are real.

const state = vi.hoisted(() => ({
  recBids: [], escertOrders: [], inventory: null, escertMeta: null, calls: [], fail: null,
}));
// The screen reads the desk's active portfolio from context.
vi.mock('../../context/PortfolioContext.jsx', () => ({
  usePortfolios: () => ({ activeId: 'N1HP0PTC0850', portfolios: [] }),
  // A plain select over two portfolio codes, so the filter can be driven.
  PortfolioSelect: ({ id, name, value, onChange, includeAll }) => (
    <select id={id} name={name} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)}>
      {includeAll && <option value="">-- All Portfolios --</option>}
      <option value="N1HP0PTC0850">N1HP0PTC0850</option>
      <option value="PF-EXEC-77">PF-EXEC-77</option>
      <option value="TCL-CLIENT-9">TCL-CLIENT-9</option>
    </select>
  ),
}));
vi.mock('../../api/client.js', () => {
  const api = {
    rec: { reference: () => Promise.resolve({ price_bands: { REC: { floor: 1000, forbearance: 1500 } } }) },
    recTrading: {
      listBids: () => Promise.resolve(state.recBids),
      inventory: () => Promise.resolve(state.inventory),
      createBid: (body) => { state.calls.push(['rec', body]); return state.fail ? Promise.reject(state.fail) : Promise.resolve({ id: 'RB-1' }); },
    },
    escertOrders: {
      list: () => Promise.resolve(state.escertOrders),
      meta: () => Promise.resolve(state.escertMeta),
      create: (body) => { state.calls.push(['escert', body]); return state.fail ? Promise.reject(state.fail) : Promise.resolve({ id: 'EO-1' }); },
    },
  };
  return { api, default: api };
});

// The export writes a workbook; capture what it was handed instead of a file.
const xlsx = vi.hoisted(() => ({ sheets: [], files: [] }));
vi.mock('xlsx', () => ({
  utils: {
    aoa_to_sheet: (rows) => { xlsx.sheets.push(rows); return { rows }; },
    book_new: () => ({}),
    book_append_sheet: () => {},
  },
  writeFile: (_wb, name) => { xlsx.files.push(name); },
}));

const CertificateOperationsHub = (await import('./CertificateOperationsHub.jsx')).default;

const REC_BID = {
  id: 'RB-9', portfolio_code: 'N1HP0PTC0850', entity_name: 'SJVN Limited', exchange: 'IEX',
  rec_type: 'Non-Solar REC', side: 'Sell', quantity: 500, price: 1100, status: 'APPROVED',
  trade_date: '2026-09-10', created_at: '2026-09-09 10:00:00',
};

let host, root;
beforeEach(() => {
  state.recBids = [REC_BID];
  state.escertOrders = [];
  state.inventory = { held_qty: 1200, committed_qty: 500, sellable_qty: 700 };
  state.escertMeta = { registry_available: 4250, rec_types: ['ESCERT'] };
  state.calls = [];
  state.fail = null;
  xlsx.sheets = [];
  xlsx.files = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async (props = {}) => {
  await act(async () => { root.render(<CertificateOperationsHub defaultTab="REC" {...props} />); });
};
const button = (label) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
const clickText = async (label) => { await act(async () => { button(label).click(); }); };
const setField = async (el, value) => {
  await act(async () => {
    const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};

describe('certificate operations hub', () => {
  it('shows the desk’s own bids and its real certificate position', async () => {
    await render();
    expect(host.textContent).toMatch(/N1HP0PTC0850/);
    expect(host.textContent).toMatch(/Non-Solar REC/);
    // Held, committed and what is actually sellable — not an invented 800/400.
    expect(host.textContent).toMatch(/1,200 units/);
    expect(host.textContent).toMatch(/700 units/);
    expect(host.textContent).toMatch(/Held less what is already committed/);
    // The price band comes from master data.
    expect(host.textContent).toMatch(/₹1,000 – ₹1,500/);
  });

  it('says plainly which views have nothing behind them', async () => {
    await render();
    await clickText('Registry Holdings');
    expect(host.textContent).toMatch(/national REC\/ESCert registry/);
    await clickText('Clearing Obligations');
    expect(host.textContent).toMatch(/RPO obligation records come from the state filings/);
  });

  it('raises a REC bid into the desk’s book instead of telling the trader nothing happened', async () => {
    await render();
    await clickText('Create New Bid');
    const numbers = [...host.querySelectorAll('input[type="number"]')];
    await setField(numbers[0], '100');   // quantity
    await setField(numbers[1], '1100');  // price, inside the master band
    await clickText('Save');             // the form's own submit, which confirms
    await clickText('Raise Bid');

    expect(state.calls.length).toBeGreaterThan(0);
    expect(state.calls[0][0]).toBe('rec');
    expect(state.calls[0][1]).toMatchObject({ exchange: 'IEX', side: 'Buy', rec_type: 'Non-Solar REC' });
  });

  it('will not offer to sell more than is sellable', async () => {
    state.inventory = { held_qty: 100, committed_qty: 90, sellable_qty: 10 };
    await render();
    await clickText('Create New Bid');
    const selects = [...host.querySelectorAll('select')];
    const side = selects.find((sel) => [...sel.options].some((o) => o.value === 'Sell'));
    await setField(side, 'Sell');
    const numbers = [...host.querySelectorAll('input[type="number"]')];
    await setField(numbers[0], '50');
    await setField(numbers[1], '1100');
    await clickText('Save');
    expect(host.textContent).toMatch(/Only 10 certificate\(s\) are sellable/);
    expect(state.calls).toEqual([]);
  });

  it('reads ESCerts from their own register, and labels a configured holding', async () => {
    state.escertOrders = [{
      id: 'EO-2', portfolio_code: 'ESC-PF-1', entity_name: 'SJVN Limited', exchange: 'PXIL',
      rec_type: 'PAT Cycle 2', side: 'Buy', quantity: 200, price: 1450, status: 'SUBMITTED',
      created_at: '2026-09-11 09:00:00',
    }];
    await render({ defaultTab: 'ESCERT' });
    expect(host.textContent).toMatch(/ESC-PF-1/);
    expect(host.textContent).toMatch(/PAT Cycle 2/);
    expect(host.textContent).toMatch(/4,250 units/);
    expect(host.textContent).toMatch(/Configured figure — the platform has no ESCert register/);
  });

  it('says the book is empty rather than showing invented rows', async () => {
    state.recBids = [];
    await render();
    expect(host.textContent).toMatch(/No REC bid has been raised yet/);
  });

  it('narrows the bid book by status, date and search, and exports what is shown', async () => {
    state.recBids = [
      REC_BID,
      { ...REC_BID, id: 'RB-10', portfolio_code: 'PF-EXEC-77', status: 'EXECUTED', trade_date: '2026-10-02' },
    ];
    await render();
    const rows = () => host.querySelectorAll('tbody tr').length;
    expect(rows()).toBe(2);

    const status = host.querySelector('select[name="status"]');
    expect(status.options[0].textContent).toBe('All');
    await setField(status, 'EXECUTED');
    expect(rows()).toBe(1);
    expect(host.querySelector('tbody').textContent).toMatch(/PF-EXEC-77/);
    expect(host.querySelector('tbody').textContent).not.toMatch(/N1HP0PTC0850/);

    await setField(status, 'ALL');
    await setField(host.querySelector('input[name="to_date"]'), '2026-09-30');
    expect(rows()).toBe(1);
    expect(host.querySelector('tbody').textContent).not.toMatch(/PF-EXEC-77/);

    await setField(host.querySelector('input[name="to_date"]'), '');
    await setField(host.querySelector('input[name="search"]'), 'exec-77');
    expect(rows()).toBe(1);

    await clickText('Export to Excel');
    expect(xlsx.files).toHaveLength(1);
    const sheet = xlsx.sheets[0];
    expect(sheet).toHaveLength(2); // header + the one row on screen
    expect(sheet[1]).toContain('PF-EXEC-77');
  });

  it('narrows the bid book by portfolio, and keeps the date range to the bid book', async () => {
    state.recBids = [
      REC_BID,
      { ...REC_BID, id: 'RB-10', portfolio_code: 'PF-EXEC-77', trade_date: '2026-10-02' },
    ];
    await render();
    const rows = () => host.querySelectorAll('tbody tr').length;
    expect(rows()).toBe(2);

    const portfolio = host.querySelector('select[name="portfolio"]');
    await setField(portfolio, 'PF-EXEC-77');
    expect(rows()).toBe(1);
    expect(host.querySelector('tbody').textContent).toMatch(/PF-EXEC-77/);
    expect(host.querySelector('tbody').textContent).not.toMatch(/N1HP0PTC0850/);

    await setField(portfolio, '');
    expect(rows()).toBe(2);

    expect(host.querySelector('input[name="from_date"]')).not.toBeNull();
    for (const view of ['Registry Holdings', 'Clearing Obligations', 'Commercial Tax Ledger & Invoices']) {
      await clickText(view);
      expect(host.querySelector('input[name="from_date"]')).toBeNull();
      expect(host.querySelector('input[name="to_date"]')).toBeNull();
    }
    await clickText('Bid Management');
    expect(host.querySelector('input[name="from_date"]')).not.toBeNull();
  });

  it('finds a bid by the trading client the Portfolio filter names, not only by its exchange portfolio code', async () => {
    state.recBids = [
      REC_BID,
      { ...REC_BID, id: 'RB-11', portfolio_code: 'IEXNDMC123', client_id: 'TCL-CLIENT-9' },
    ];
    await render();
    await setField(host.querySelector('select[name="portfolio"]'), 'TCL-CLIENT-9');
    expect(host.querySelectorAll('tbody tr').length).toBe(1);
    expect(host.querySelector('tbody').textContent).toMatch(/IEXNDMC123/);
  });

  it('offers only the exchanges a bid actually goes to, and no dead Edit/Delete', async () => {
    await render();
    expect(host.querySelectorAll('tbody tr').length).toBe(1);
    expect(host.querySelector('[aria-label^="Edit"], [title^="Edit"]')).toBeNull();
    expect(host.querySelector('[aria-label^="Delete"], [title^="Delete"]')).toBeNull();
    expect([...host.querySelectorAll('th')].map((th) => th.textContent)).not.toContain('Modify');
    await clickText('Create New Bid');
    const exchange = host.querySelector('select[name="exchange"]:not(#certificateoperationshub-exchange)');
    expect([...exchange.options].map((o) => o.value)).toEqual(['IEX', 'PXIL']);
  });
});
