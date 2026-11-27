import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// Open Access open items closed 26-Nov-2026, on the screens: a DSM rate is
// entered by one desk user and verified by another (no "verified" tick for the
// maker), a verified rate is revised from a date rather than edited, a rate
// master change waits for a second user, and a clearance typed on the client
// master carries its first day.

const state = vi.hoisted(() => ({
  user: { id: 'U-MAKER', name: 'Desk Maker', role: 'TRADING_USER' },
  slabs: [],
  proposals: [],
  calls: [],
}));

vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('../../api/client.js', () => {
  const rec = (name, value) => (...args) => { state.calls.push([name, ...args]); return Promise.resolve(value?.(...args)); };
  const api = {
    dsmSlabs: {
      list: () => Promise.resolve(state.slabs),
      readiness: () => Promise.resolve({ slabs: state.slabs.length, verified: 0, unverified: 1, revisions_pending: 1 }),
      update: rec('update', () => ({})),
      verify: rec('verify', () => ({})),
      sendBack: rec('sendBack', () => ({})),
      revise: rec('revise', () => ({})),
      create: rec('create', () => ({})),
      preview: rec('preview', () => ({})),
    },
    rateMaster: {
      list: () => Promise.resolve([]),
      meta: () => Promise.resolve({ categories: ['STU'], units: ['Rs/MWh'] }),
      proposals: () => Promise.resolve(state.proposals),
      approve: rec('approve', () => ({})),
      reject: rec('reject', () => ({})),
      withdraw: rec('withdraw', () => ({})),
    },
    tradingClients: {
      list: () => Promise.resolve([]),
      create: rec('createClient', () => ({})),
    },
  };
  return { api, default: api };
});

const DsmSlabMaster = (await import('./DsmSlabMaster.jsx')).default;
const { enteredByMe } = await import('./DsmSlabMaster.jsx');
const RateMaster = (await import('./RateMaster.jsx')).default;
const TradingClients = (await import('./TradingClients.jsx')).default;
const { nocDateProblems } = await import('./TradingClients.jsx');

const SLAB = {
  id: 'S1', slab_name: 'Under-injection, below band', deviation_side: 'UNDER', freq_from_hz: 49.0, freq_to_hz: 49.9,
  charge_basis: 'FLAT', charge_value: 300, settlement_sign: 1, effective_from: '2024-09-16', effective_to: null,
  is_verified: 0, is_active: 1, source_note: 'CERC DSM Regulations 2024', created_by: 'SYSTEM_SEED',
};

let host, root;
beforeEach(() => {
  state.user = { id: 'U-MAKER', name: 'Desk Maker', role: 'TRADING_USER' };
  state.slabs = [];
  state.proposals = [];
  state.calls = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = async (El) => {
  await act(async () => { root.render(<MemoryRouter><El /></MemoryRouter>); });
};
const buttons = () => [...document.body.querySelectorAll('button')];
const button = (re) => buttons().find((b) => re.test(b.getAttribute('aria-label') || b.textContent));
const click = async (el) => { await act(async () => { el.click(); }); };
const setValue = async (el, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const submit = async (form) => { await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };

describe('DSM slab screen: maker-checker', () => {
  it('offers the maker no verified tick, and no Verify on a rate they entered', async () => {
    state.slabs = [{ ...SLAB, rate_entered_by: 'Desk Maker', rate_entered_by_id: 'U-MAKER' }];
    await render(DsmSlabMaster);
    expect(button(/^Verify the rate/)).toBeUndefined();
    await click(button(/Correct rate/));
    expect(document.body.querySelector('input[name="is_verified"]')).toBeNull();
    await submit(document.body.querySelector('input[name="charge_value"]').closest('form'));
    const update = state.calls.find((c) => c[0] === 'update');
    expect(update[2]).not.toHaveProperty('is_verified');
  });

  it('lets another desk user verify or send back, with a reason', async () => {
    state.slabs = [{ ...SLAB, rate_entered_by: 'Someone Else', rate_entered_by_id: 'U-OTHER' }];
    await render(DsmSlabMaster);
    await click(button(/^Verify the rate/));
    expect(state.calls.find((c) => c[0] === 'verify')[1]).toBe('S1');
    await click(button(/^Send back the rate/));
    const form = document.body.querySelector('input[name="return_reason"]').closest('form');
    await submit(form);
    expect(state.calls.find((c) => c[0] === 'sendBack')).toBeUndefined();
    expect(document.body.textContent).toMatch(/Say what does not match the notification/);
  });

  it('revises a verified rate from a later date instead of editing it', async () => {
    state.slabs = [{ ...SLAB, is_verified: 1, verified_by: 'Desk Checker' }];
    await render(DsmSlabMaster);
    expect(button(/Correct rate/)).toBeUndefined();
    await click(button(/^Revise the rate/));
    await setValue(document.body.querySelector('input[name="revision_charge_value"]'), '350');
    await setValue(document.body.querySelector('input[name="revision_effective_from"]'), '2024-01-01');
    await setValue(document.body.querySelector('input[name="revision_source_note"]'), 'CERC (DSM) Amendment 2026');
    const form = document.body.querySelector('input[name="revision_charge_value"]').closest('form');
    await submit(form);
    expect(state.calls.find((c) => c[0] === 'revise')).toBeUndefined();
    expect(document.body.textContent).toMatch(/has to start after/);
  });

  it('hides Revise on a version that already has a revision after it', async () => {
    state.slabs = [
      { ...SLAB, is_verified: 1 },
      { ...SLAB, id: 'S2', supersedes_id: 'S1', version_no: 2, effective_from: '2026-10-01', charge_value: 350, rate_entered_by_id: 'U-OTHER', rate_entered_by: 'Someone Else' },
    ];
    await render(DsmSlabMaster);
    expect(buttons().filter((b) => /^Revise the rate/.test(b.getAttribute('aria-label') || ''))).toHaveLength(0);
    expect(document.body.textContent).toMatch(/Revision v2 awaiting check/);
    expect(document.body.textContent).toMatch(/Revisions awaiting check/);
  });

  it('reads who entered a rate by id, and by name only for an older row', () => {
    const me = { id: 'U1', name: 'A' };
    expect(enteredByMe({ rate_entered_by_id: 'U1' }, me)).toBe(true);
    expect(enteredByMe({ rate_entered_by_id: 'U2', rate_entered_by: 'A' }, me)).toBe(false);
    expect(enteredByMe({ created_by: 'A' }, me)).toBe(true);
    expect(enteredByMe({ created_by: 'SYSTEM_SEED' }, me)).toBe(false);
  });
});

describe('rate master screen: proposals', () => {
  const P = { id: 'P1', kind: 'REVISION', charge_name: 'Delhi STU', region: 'DELHI', rate_value: 400, effective_from: '2026-06-01', note: 'DERC 5/2026', proposed_by: 'Desk Maker', proposed_by_id: 'U-MAKER', status: 'PENDING' };

  it('shows the maker Withdraw on their own proposal, never Approve', async () => {
    state.proposals = [P];
    await render(RateMaster);
    expect(document.body.textContent).toMatch(/Waiting for approval \(1\)/);
    expect(button(/^Approve Delhi STU/)).toBeUndefined();
    await click(button(/^Withdraw the proposal/));
    expect(state.calls.find((c) => c[0] === 'withdraw')[1]).toBe('P1');
  });

  it('lets another desk user approve', async () => {
    state.proposals = [P];
    state.user = { id: 'U-CHECK', name: 'Desk Checker', role: 'TRADING_USER' };
    await render(RateMaster);
    await click(button(/^Approve Delhi STU/));
    expect(state.calls.find((c) => c[0] === 'approve')[1]).toBe('P1');
  });

  it('gives a read-only role nothing to decide', async () => {
    state.proposals = [P];
    state.user = { id: 'U-MGMT', name: 'Mgmt', role: 'MANAGEMENT' };
    await render(RateMaster);
    expect(button(/^Approve Delhi STU/)).toBeUndefined();
    expect(button(/^Withdraw the proposal/)).toBeUndefined();
  });
});

describe('client master: clearance dates', () => {
  it('asks for both dates or neither, in order', () => {
    expect(nocDateProblems({})).toEqual([]);
    expect(nocDateProblems({ noc_valid_till: '2027-03-31' }).join(' ')).toMatch(/NOC Valid From/);
    expect(nocDateProblems({ noc_valid_from: '2026-04-01' }).join(' ')).toMatch(/NOC Valid Till/);
    expect(nocDateProblems({ noc_valid_from: '2027-04-01', noc_valid_till: '2027-03-31' }).join(' ')).toMatch(/cannot be before/);
  });

  it('sends the first day with the expiry, and stops an expiry alone before the server does', async () => {
    await render(TradingClients);
    await click(buttons().find((b) => /Onboard Client/.test(b.textContent)));
    await setValue(document.body.querySelector('input[name="name"]'), 'Probe Discom');
    await setValue(document.body.querySelector('input[name="noc_valid_till"]'), '2027-03-31');
    const form = document.body.querySelector('input[name="name"]').closest('form');
    await submit(form);
    expect(state.calls.find((c) => c[0] === 'createClient')).toBeUndefined();
    expect(document.body.textContent).toMatch(/clearance counts from its first day/);
    await setValue(document.body.querySelector('input[name="noc_valid_from"]'), '2026-04-01');
    await submit(form);
    expect(state.calls.find((c) => c[0] === 'createClient')[1]).toMatchObject({ noc_valid_from: '2026-04-01', noc_valid_till: '2027-03-31' });
  });
});

describe('rate master screen: rejections', () => {
  it('shows the maker why a rate was rejected, and keeps decided proposals out of the queue', async () => {
    state.proposals = [
      { id: 'P2', kind: 'NEW', charge_name: 'Rajasthan STU', region: 'RAJASTHAN', rate_value: 250, effective_from: '2026-11-01', proposed_by: 'Desk Maker', proposed_by_id: 'U-MAKER', status: 'REJECTED', decided_by: 'Desk Checker', decision_note: 'Order is for 2025-26' },
      { id: 'P3', kind: 'NEW', charge_name: 'Punjab STU', region: 'PUNJAB', rate_value: 260, effective_from: '2026-11-01', proposed_by: 'Desk Maker', proposed_by_id: 'U-MAKER', status: 'APPROVED' },
    ];
    await render(RateMaster);
    expect(document.body.textContent).toMatch(/Order is for 2025-26/);
    expect(document.body.textContent).not.toMatch(/Waiting for approval/);
  });
});
