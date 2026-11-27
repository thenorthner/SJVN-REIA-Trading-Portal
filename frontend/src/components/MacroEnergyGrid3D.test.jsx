import React, { act } from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import MacroEnergyGrid3D, { flowFromContracts } from './MacroEnergyGrid3D.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The REIA contract flow used to draw a typed-in roster of named developers and
// DISCOMs, an "LC covered" tag on each, a fixed +Rs 0.07/kWh margin and a
// "Live Pass-Through Synced" badge, whatever the contracts said. It now draws
// the active PPAs and PSAs it is handed.
const CONTRACTS = [
  { id: 1, contract_type: 'PPA', status: 'ACTIVE', contract_no: 'PPA/REIA/SOLAR/001', seller_name: 'Sunrise Solar Pvt Ltd', project_type: 'Solar', capacity_mw: 50, tariff_per_unit: 2.88 },
  { id: 2, contract_type: 'PSA', status: 'ACTIVE', contract_no: 'PSA/REIA/DISCOM/001', buyer_name: 'Punjab State Power Corporation Ltd', project_type: 'Solar', capacity_mw: 30, tariff_per_unit: 2.95, trading_margin_per_mwh: 70, payment_security_type: 'LC' },
  { id: 3, contract_type: 'PSA', status: 'ACTIVE', contract_no: 'PSA/REIA/DISCOM/002', buyer_name: 'Haryana Power Purchase Centre', project_type: 'Solar', capacity_mw: 20, tariff_per_unit: null, trading_margin_per_mwh: null },
  { id: 4, contract_type: 'PPA', status: 'TERMINATED', contract_no: 'PPA/OLD/1', seller_name: 'Old Developer', capacity_mw: 999, tariff_per_unit: 3 },
];

let host;
let root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const render = (el) => act(() => root.render(el));

describe('MacroEnergyGrid3D — the flow is the contracts on record', () => {
  it('shows no invented developers, DISCOMs, LC tags, margin or live badge', () => {
    render(<MacroEnergyGrid3D contracts={[]} />);
    const t = host.textContent;
    for (const fake of ['Adani', 'ReNew', 'Greenko', 'PSPCL (Punjab)', 'NDMC', 'RUVNL', 'LC COVERED', '0.07', 'Live Pass-Through Synced', 'Est.']) {
      expect(t).not.toContain(fake);
    }
    expect(t).toContain('No active PPAs on record');
    expect(t).toContain('No active PSAs on record');
    expect(t).toContain('not set on any PSA');
  });

  it('draws each active PPA as a generator and each active PSA as a buyer', () => {
    render(<MacroEnergyGrid3D contracts={CONTRACTS} />);
    const t = host.textContent;
    expect(t).toContain('Sunrise Solar Pvt Ltd');
    expect(t).toContain('PPA/REIA/SOLAR/001');
    expect(t).toContain('Punjab State Power Corporation Ltd');
    expect(t).toContain('30 MW (60%)');
    expect(t).toContain('20 MW (40%)');
    expect(t).toContain('Active Generators (1)');
    expect(t).toContain('Buyers under PSA (2)');
    expect(t).toContain('50 MW sold');
    expect(t).not.toContain('Old Developer');
    // The security tag only where the PSA records one.
    expect(Array.from(host.querySelectorAll('span')).filter((s) => s.textContent === 'LC').length).toBe(1);
  });

  it('a single contract on a side draws a finite conduit (no divide-by-zero)', () => {
    render(<MacroEnergyGrid3D contracts={CONTRACTS.slice(0, 2)} />);
    for (const path of host.querySelectorAll('path')) {
      expect(path.getAttribute('d')).not.toContain('NaN');
    }
  });

  it('the tariff view says when a tariff is not set rather than crashing', () => {
    render(<MacroEnergyGrid3D contracts={CONTRACTS} />);
    const btn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.includes('Revenue & Margin'));
    act(() => btn.click());
    expect(host.textContent).toContain('₹2.88/u');
    expect(host.textContent).toContain('tariff not set');
  });
});

describe('flowFromContracts', () => {
  it('weights the trading margin by PSA capacity over the PSAs that carry one (Rs/MWh -> Rs/kWh)', () => {
    const f = flowFromContracts(CONTRACTS);
    expect(f.marginPerUnit).toBeCloseTo(0.07, 6);
    expect(f.psaMw).toBe(50);
  });

  it('gives no margin when no PSA carries one', () => {
    expect(flowFromContracts([CONTRACTS[0]]).marginPerUnit).toBeNull();
    expect(flowFromContracts(null).generators).toEqual([]);
  });
});
