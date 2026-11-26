import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// DAM bid history: the dead filters and the dead Excel/Export File pair are
// gone; one "Export to Excel" writes the filtered history rows. Create Bid:
// one template link, no unread 24/50/96 radios, no hard-coded SJVN contact
// rows, and the T-GNA cap utilisation shows a breach instead of capping at 100.

const state = vi.hoisted(() => ({ bids: [], clients: [], clearance: null, written: [] }));

vi.mock('xlsx', async (orig) => {
  const real = await orig();
  return {
    ...real,
    writeFile: (wb, name) => {
      state.written.push({ name, rows: real.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]) });
    },
  };
});
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'PT_TRADER' } }) }));
vi.mock('../../context/PortfolioContext.jsx', () => ({ PortfolioSelect: () => null, usePortfolios: () => ({ portfolios: [] }) }));
vi.mock('../../components/WriteOnly.jsx', () => ({ default: ({ children }) => children }));
vi.mock('../../components/DocumentManager.jsx', () => ({ DocumentManager: () => null }));
vi.mock('../../components/BidForecastPanel.jsx', () => ({ default: () => null }));
vi.mock('../../components/DayAheadGateBanner.jsx', () => ({ default: () => null }));
vi.mock('../../components/RtmSessionBanner.jsx', () => ({ default: () => null }));
vi.mock('../../api/client.js', () => {
  const api = {
    bids: {
      list: () => Promise.resolve(state.bids),
      funds: () => Promise.resolve(null),
      downloadBulkTemplate: () => Promise.resolve(new Blob(['x'])),
    },
    tradingClients: { list: () => Promise.resolve(state.clients) },
    standingClearance: {
      get: () => Promise.resolve(state.clearance),
      check: () => Promise.resolve({ ok: true }),
    },
  };
  return { api, default: api };
});

const Bids = (await import('./Bids.jsx')).default;

const bid = (over) => ({
  id: 'B1', client_id: 'C1', client_name: 'Naitwar Mori HPS', exchange: 'IEX', product: 'DAM',
  delivery_date: '2026-11-20', type: 'Sell', structure: 'Single', revision_no: 1,
  approval_status: 'APPROVED', status: 'CLEARED', blocks: [{ time_block: 1, quantum_mw: 10 }], ...over,
});

let host, root;
beforeEach(() => {
  state.bids = [bid({}), bid({ id: 'B2', delivery_date: '2026-11-21' }), bid({ id: 'B3', status: 'DRAFT' })];
  state.clients = [{ id: 'C1', name: 'Naitwar Mori HPS', client_type: 'GENERATOR' }];
  state.clearance = null;
  state.written = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async (props, url = '/') => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[url]}><Bids product="DAM" {...props} /></MemoryRouter>);
  });
};
const button = (label) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
const setField = async (el, value) => {
  await act(async () => {
    const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};

describe('DAM bid history', () => {
  it('has no unwired filters and exports the filtered history rows', async () => {
    await render({ externalView: 'HISTORY' }, '/?delivery=2026-11-20');
    expect(host.querySelector('#bids-submission-date')).toBeNull();
    expect(host.querySelector('#bids-bid-type')).toBeNull();
    expect(host.querySelector('#bids-bid')).toBeNull();
    expect(host.querySelector('#bids-bid-source')).toBeNull();
    expect([...host.querySelectorAll('button')].some((b) => /EXCEL v|Export File/.test(b.textContent))).toBe(false);
    expect(button('Export File')).toBeUndefined();

    await act(async () => { button('Export to Excel').click(); });
    expect(state.written).toHaveLength(1);
    expect(state.written[0].name).toBe('DAM_bid_history_2026-11-20.xlsx');
    // Only the decided bid on the applied delivery date: not B2 (other day), not B3 (draft).
    expect(state.written[0].rows.map((r) => r['Bid Ref'])).toEqual(['B1']);
  });
});

describe('Create DAM bid', () => {
  beforeEach(() => {
    state.clearance = {
      state: 'RENEWAL_DUE', days_left: 5, client_id: 'C1', client_name: 'Naitwar Mori HPS',
      tgna_approved_mw: 50, periphery_loss_percent: 0,
    };
  });

  it('shows one template link, no renewal buttons, no invented contact rows, and the real cap utilisation', async () => {
    await render({ externalView: 'CREATE' });
    expect(host.querySelector('input[name="blockGranularity"]')).toBeNull();
    expect(button('Download template')).toBeTruthy();
    expect(button('24 blocks')).toBeUndefined();

    await setField(host.querySelector('#bids-create-portfolio'), 'C1');
    // The renewal banner itself is up; only the dead buttons are gone.
    expect(host.textContent).toMatch(/bidding continues/);
    expect(host.textContent).not.toMatch(/Trigger Renewal Declaration|Submit Renewal NOW/);

    await act(async () => { button('View Profile').click(); });
    expect(host.textContent).not.toMatch(/8894300943|Tick Value|SHAKTI SADAN|Contact Person Name/);
    await act(async () => { button('Close').click(); });

    await setField(host.querySelector('input[name="quantum_mw_0"]'), '60');
    const util = host.querySelector('[data-testid="bid-cap-utilisation"]');
    expect(util.textContent).toMatch(/120\.0% Utilized — over the cap/);
    expect(util.getAttribute('style')).toMatch(/var\(--red-strong\)/);
  });

  it('shows a contact row only when the client record carries that field', async () => {
    state.clients = [{ id: 'C1', name: 'Naitwar Mori HPS', client_type: 'GENERATOR', mobile: '9000000001' }];
    await render({ externalView: 'CREATE' });
    await setField(host.querySelector('#bids-create-portfolio'), 'C1');
    await act(async () => { button('View Profile').click(); });
    expect(host.textContent).toMatch(/Mobile No\.1:9000000001/);
    expect(host.textContent).not.toMatch(/Contact Person Name|Full Address|Zip Code/);
  });
});
