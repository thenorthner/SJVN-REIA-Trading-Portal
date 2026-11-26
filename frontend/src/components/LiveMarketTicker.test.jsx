import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import LiveMarketTicker from './LiveMarketTicker.jsx';

const payload = {
  latest_date: '2026-11-25', prev_date: '2026-11-24', total_volume_mw: 1200,
  rates: [{ exchange: 'IEX', product: 'DAM', mcp_rate: 4.5, diff: 0.2, volume_mw: 1200 }],
};

let host;
let root;
const track = () => host.querySelector('.market-ticker-track');
const viewport = () => host.querySelector('.market-ticker-viewport');
const pauseBtn = () => host.querySelector('.ticker-ctrl-btn');

describe('LiveMarketTicker pause (WCAG 2.2.2)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<LiveMarketTicker />); await Promise.resolve(); await Promise.resolve(); });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it('has no pulsing live dot', () => {
    expect(host.querySelector('.ticker-pulse-dot')).toBeNull();
  });

  it('a manual Pause stays paused after the pointer or focus leaves the strip', () => {
    act(() => { pauseBtn().click(); });
    expect(track().className).toContain('is-paused');
    expect(pauseBtn().getAttribute('aria-label')).toBe('Resume ticker scrolling');
    act(() => {
      viewport().dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
      viewport().dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      viewport().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      viewport().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(track().className).toContain('is-paused');
    act(() => { pauseBtn().click(); });
    expect(track().className).not.toContain('is-paused');
  });

  it('a hover pause without a Pause press resumes when the pointer leaves', () => {
    act(() => { viewport().dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); });
    expect(track().className).toContain('is-paused');
    act(() => { viewport().dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
    expect(track().className).not.toContain('is-paused');
  });
});
