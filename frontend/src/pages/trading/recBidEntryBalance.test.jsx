import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// The ESCert and REC bid entry screens used to start with an invented registry
// balance (4,250 / 85,000) that a sell was checked against before the server
// had said anything. They now start empty, show "—", and block a sell until
// the real balance has loaded — or say the call failed.

const state = vi.hoisted(() => ({ meta: null, metaFail: false, pending: null }));
const metaCall = () => {
  if (state.pending) return state.pending.promise;
  return state.metaFail ? Promise.reject(new Error('down')) : Promise.resolve(state.meta);
};
vi.mock('../../api/client.js', () => {
  const api = {
    tradingClients: { list: () => Promise.resolve([]) },
    rec: { reference: () => Promise.resolve({}) },
    escertOrders: { meta: metaCall, list: () => Promise.resolve([]), create: () => Promise.resolve({}) },
    recTrading: {
      bidsMeta: metaCall, listBids: () => Promise.resolve([]), inventory: () => Promise.resolve(null), createBid: () => Promise.resolve({}),
    },
  };
  return { api, default: api };
});

const EscertBidEntry = (await import('./EscertBidEntry.jsx')).default;
const RecBidEntry = (await import('./RecBidEntry.jsx')).default;

let host, root;
beforeEach(() => {
  state.meta = { price_band: null, registry_available: 1200 };
  state.metaFail = false;
  state.pending = null;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async (Comp) => {
  await act(async () => { root.render(<MemoryRouter><Comp /></MemoryRouter>); });
};
const chooseSell = async () => {
  const sell = [...host.querySelectorAll('input[type="radio"][name="side"]')].find((r) => r.parentElement.textContent.trim() === 'Sell');
  await act(async () => { sell.click(); });
};

describe.each([
  ['ESCert', EscertBidEntry, 'escert'],
  ['REC', RecBidEntry, 'rec'],
])('%s bid entry starting balance', (label, Comp, id) => {
  it('shows "—" and blocks Sell until the balance has loaded', async () => {
    let resolve;
    state.pending = { promise: new Promise((r) => { resolve = r; }) };
    await render(Comp);
    expect(host.querySelector(`[data-testid="${id}-registry-available"]`).textContent).toBe('—');
    expect(host.textContent).not.toMatch(/4,250|85,000/);
    await chooseSell();
    expect(host.querySelector(`[data-testid="${id}-sell-blocked"]`).textContent).toMatch(/Sell is blocked until/);
    expect(host.querySelector('button[type="submit"]').disabled).toBe(true);

    await act(async () => { resolve({ price_band: null, registry_available: 1200 }); });
    expect(host.querySelector(`[data-testid="${id}-registry-available"]`).textContent).toBe('1,200');
    expect(host.querySelector(`[data-testid="${id}-sell-blocked"]`)).toBeNull();
    expect(host.querySelector('button[type="submit"]').disabled).toBe(false);
  });

  it('says so when the balance call fails, and keeps Sell blocked', async () => {
    state.metaFail = true;
    await render(Comp);
    expect(host.querySelector(`[data-testid="${id}-registry-available"]`).textContent).toBe('—');
    expect(host.textContent).toMatch(/could not load/);
    await chooseSell();
    expect(host.querySelector(`[data-testid="${id}-sell-blocked"]`).textContent).toMatch(/Could not load the .* registry balance/);
  });
});
