import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

// In production IEX keep no central view of a member's bids. These two tabs are
// how the desk checks that what it placed is what the exchange holds.

const iex = vi.hoisted(() => ({ status: vi.fn(), pqResults: vi.fn(), bidBook: vi.fn(), trades: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: { iex }, default: { iex } }));
const IexIntegration = (await import('./IexIntegration.jsx')).default;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const row = { order_id: 7, portfolio_id: 'N2DL0SJVN0001', session: 25, from_period: '12:00', to_period: '12:15', side: 'SELL', kind: 'SINGLE' };
const status = (over) => ({ mode: 'IEX', environment: 'UAT', hosts: {}, token_present: true, records_results: false, ...over });

let root; let host;
async function open(tabLabel) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter><IexIntegration /></MemoryRouter>); });
  if (tabLabel) {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === tabLabel);
    await act(async () => { button.click(); });
  }
  return host.textContent;
}

beforeEach(() => {
  iex.status.mockResolvedValue(status());
  iex.pqResults.mockResolvedValue({ periods: [] });
  iex.bidBook.mockResolvedValue({ bids: [{ ...row, steps: [{ mw: -5.3, price_rs_per_kwh: 4.5 }], executed_mw: 5.3, status: 'Rejected', error: 'Invalid Price' }] });
  iex.trades.mockResolvedValue({ trades: [{ ...row, trade_id: 91, mw: 5.3, price_rs_per_kwh: 4.5 }] });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('IEX Integration', () => {
  it('shows what the exchange holds for a bid, its refusal included', async () => {
    const text = await open('Our bids at IEX');
    expect(text).toMatch(/-5\.3 at 4\.5/);
    expect(text).toContain('Rejected: Invalid Price');
    expect(iex.bidBook).toHaveBeenCalledWith(expect.objectContaining({ product: 'DAM', date: expect.any(String) }));
  });

  it('shows our trades', async () => {
    const text = await open('Our trades at IEX');
    expect(text).toContain('91');
    expect(text).toContain('N2DL0SJVN0001');
    expect(text).toContain('Sell');
  });

  it('says UAT results are not kept', async () => {
    expect(await open()).toContain('Connected to IEX UAT.');
  });

  it('says nothing of it in production', async () => {
    iex.status.mockResolvedValue(status({ environment: 'LIVE', records_results: true }));
    const text = await open();
    expect(text).toContain('Live IEX (LIVE)');
    expect(text).not.toContain('Connected to IEX UAT.');
  });
});
