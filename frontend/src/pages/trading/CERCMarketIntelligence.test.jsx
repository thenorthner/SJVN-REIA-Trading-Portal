import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

// When the month list cannot be loaded the screen says so and offers a retry;
// it used to invent "2026-01" and carry on as if that month existed.
const state = vi.hoisted(() => ({ fail: true, calls: 0 }));
vi.mock('../../api/client', () => {
  const api = {
    cercMarket: {
      getPeriods: () => { state.calls += 1; return state.fail ? Promise.reject(new Error('Network down')) : Promise.resolve(['2026-02']); },
      getSummary: () => Promise.resolve(null),
      getPrices: () => Promise.resolve([]),
      getDailyTrend: () => Promise.resolve([]),
      getVolumes: () => Promise.resolve([]),
      getDsm: () => Promise.resolve(null),
      getRec: () => Promise.resolve([]),
      triggerFetch: () => Promise.resolve({}),
    },
  };
  return { default: api, api };
});
vi.mock('recharts', () => {
  const Stub = ({ children }) => <div>{children}</div>;
  const names = ['ComposedChart', 'LineChart', 'Line', 'Bar', 'XAxis', 'YAxis', 'CartesianGrid', 'Tooltip', 'Legend', 'ResponsiveContainer', 'BarChart', 'Cell', 'LabelList'];
  return Object.fromEntries(names.map((n) => [n, Stub]));
});

import CERCMarketIntelligence from './CERCMarketIntelligence.jsx';

let host, root;
beforeEach(() => { state.fail = true; state.calls = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('CERC market intelligence month list', () => {
  it('says the months could not be loaded instead of inventing 2026-01, and retries', async () => {
    await act(async () => { root.render(<CERCMarketIntelligence />); });
    await flush();
    expect(host.querySelector('[data-testid="cerc-periods-error"]').textContent).toMatch(/could not be loaded/);
    expect(host.textContent).not.toMatch(/2026-01/);
    expect(host.querySelectorAll('#cerc-mmc-period option').length).toBe(0);

    state.fail = false;
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry');
    await act(async () => { retry.click(); });
    await flush();
    expect(state.calls).toBe(2);
    expect(host.querySelector('[data-testid="cerc-periods-error"]')).toBeNull();
    expect(host.querySelector('#cerc-mmc-period').value).toBe('2026-02');
  });
});
