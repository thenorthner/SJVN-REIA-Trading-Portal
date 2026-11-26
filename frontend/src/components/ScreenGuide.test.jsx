import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import ScreenGuide from './ScreenGuide.jsx';
import FlowReveal from './FlowReveal.jsx';
import { CYCLE, SCREENS, screenGuide, stepOf } from '../reiaFlow.js';
import { OTHER_DESKS_RE } from '../reiaBeta.js';
import { setSimpleView, setGuideClosed } from '../lib/simpleView.js';

let host;
let root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setSimpleView(true);
});

const at = (path) => act(() => root.render(<MemoryRouter key={path} initialEntries={[path]}><ScreenGuide /></MemoryRouter>));

describe('ScreenGuide', () => {
  it('lights the screen’s step and explains it on a first visit', () => {
    setGuideClosed('/reia/invoices', false);
    at('/reia/invoices');
    const here = host.querySelector('.cycle-step.here');
    expect(here.textContent).toContain('Bill');
    expect(host.querySelectorAll('.cycle-step.done')).toHaveLength(3);
    expect(host.querySelector('.sg-purpose').textContent).toMatch(/bills/);
    expect(host.querySelector('.sg-next').getAttribute('href')).toBe('/reia/payment-monitoring');
    expect(host.querySelector('.sg-learn').getAttribute('href')).toBe('/reia-playbook/index.html#m6');
  });

  it('folds away when closed and stays folded for that screen only', () => {
    setGuideClosed('/reia/contracts', false);
    at('/reia/contracts');
    act(() => host.querySelector('.sg-hide').click());
    expect(host.querySelector('.sg-panel')).toBeNull();
    expect(host.querySelector('.sg-toggle').getAttribute('aria-expanded')).toBe('false');
    at('/reia/energy-data');
    expect(host.querySelector('.sg-panel')).not.toBeNull();
    setGuideClosed('/reia/contracts', false);
  });

  it('keeps a closed guide for the tab without cookie consent, and forgets it on withdrawal', async () => {
    const { GUIDE_KEY } = await import('../lib/simpleView.js');
    const { FUNCTIONAL_KEYS } = await import('../gigw/CookieConsent.jsx');
    localStorage.clear(); sessionStorage.clear();
    setGuideClosed('/reia/disputes', true);
    expect(JSON.parse(sessionStorage.getItem(GUIDE_KEY))).toContain('/reia/disputes');
    expect(localStorage.getItem(GUIDE_KEY)).toBeNull();
    expect(FUNCTIONAL_KEYS).toEqual(expect.arrayContaining(['sjvn_simple_view', 'sjvn_guide_closed']));
    setGuideClosed('/reia/disputes', false);
  });

  it('shows the Company Users guide only to the roles that may open it', () => {
    at('/reia/company-users');
    expect(host.innerHTML).toBe('');
  });

  it('renders nothing on a screen without a guide', () => {
    at('/hydro-thermal');
    expect(host.innerHTML).toBe('');
  });
});

describe('reiaFlow content', () => {
  it('every cycle step points at a screen that has a guide on that step', () => {
    for (const s of CYCLE) expect(screenGuide(s.to)?.step).toBe(s.n);
  });

  it('keeps each guide short: one purpose line and at most three to-dos', () => {
    for (const [path, g] of Object.entries(SCREENS)) {
      expect(g.purpose.length, path).toBeLessThan(140);
      expect(g.todo.length, path).toBeLessThanOrEqual(3);
      if (g.next) expect(SCREENS[g.next.to] || g.next.to.startsWith('/reia'), path).toBeTruthy();
    }
  });

  it('says nothing about the other desks (REIA beta)', () => {
    const text = JSON.stringify({ CYCLE, SCREENS });
    expect(text).not.toMatch(OTHER_DESKS_RE);
  });

  it('numbers sidebar links by their step', () => {
    expect(stepOf('/reia/payment-security')).toBe(2);
    expect(stepOf('/reia')).toBeNull();
    expect(stepOf('/hydro-thermal')).toBeNull();
  });
});

describe('FlowReveal', () => {
  const show = () => act(() => root.render(<FlowReveal label="Show the flow"><div className="diagram">D</div></FlowReveal>));

  it('waits to be asked in Simple view, and mounts the diagram only then', () => {
    setSimpleView(true);
    show();
    expect(host.querySelector('.diagram')).toBeNull();
    act(() => host.querySelector('.flow-reveal-btn').click());
    expect(host.querySelector('.diagram')).not.toBeNull();
  });

  it('shows the diagram straight away in Full view', () => {
    setSimpleView(false);
    show();
    expect(host.querySelector('.flow-reveal-btn')).toBeNull();
    expect(host.querySelector('.diagram')).not.toBeNull();
  });
});
