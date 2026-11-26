import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';

// PXIL order summary: Place Bid shows only where it applies, any other status
// is said in words; the sort column and direction live in the URL.

const state = vi.hoisted(() => ({ orders: [], canWrite: true }));
vi.mock('../../api/client.js', () => {
  const api = {
    pxilOrders: {
      list: () => Promise.resolve(state.orders),
      placeBid: () => Promise.resolve({}),
    },
  };
  return { api, default: api };
});
vi.mock('../../lib/deskAccess.js', () => ({ useCanWrite: () => state.canWrite }));

const PxilOrderSummary = (await import('./PxilOrderSummary.jsx')).default;

let host, root, loc;
function LocationProbe() { loc = useLocation(); return null; }

beforeEach(() => {
  state.orders = [];
  state.canWrite = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async () => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={['/trading/pxil/orders']}><PxilOrderSummary /><LocationProbe /></MemoryRouter>);
  });
};

const order = (id, status, ref) => ({
  id, status, reference_no: ref, product_code: 'RTM', order_type: 'Normal', quantity: 10, price: 4,
  delivery_date_from: '2026-11-20', delivery_date_to: '2026-11-21', from_time: '00:00', to_time: '24:00',
  side: 'Seller', created_at: '2026-11-19 10:00:00',
});

describe('PXIL order summary', () => {
  it('offers Place Bid only on a CREATED order and names any other status', async () => {
    state.orders = [order('P1', 'CREATED', 'REF/1'), order('P2', 'CANCELLED', 'REF/2')];
    await render();
    const buttons = [...host.querySelectorAll('button')].filter((b) => b.textContent === 'Place Bid');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].disabled).toBe(false);
    const status = host.querySelectorAll('[data-testid="pxil-order-status"]');
    expect(status).toHaveLength(1);
    expect(status[0].textContent).toBe('Cancelled');
  });

  it('tells a read-only viewer the status of a CREATED order instead of an empty cell', async () => {
    state.canWrite = false;
    state.orders = [order('P1', 'CREATED', 'REF/1')];
    await render();
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Place Bid')).toBe(false);
    const status = host.querySelectorAll('[data-testid="pxil-order-status"]');
    expect(status).toHaveLength(1);
    expect(status[0].textContent).toBe('Created');
  });

  it('keeps a new sort column and its direction in the URL together', async () => {
    state.orders = [order('P1', 'CREATED', 'REF/1')];
    await render();
    const th = [...host.querySelectorAll('th[aria-sort]')].find((h) => h.getAttribute('aria-sort') === 'none');
    await act(async () => { th.querySelector('button').click(); });
    const params = new URLSearchParams(loc.search);
    expect(params.get('sort')).toBeTruthy();
    expect(params.get('sort')).not.toBe('created_at');
    expect(params.get('dir')).toBe('asc');
    expect(th.getAttribute('aria-sort')).toBe('ascending');
  });
});
