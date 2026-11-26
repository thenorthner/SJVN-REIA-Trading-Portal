import { describe, it, expect, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({ api: {} }));

import { createFormProblems } from './Bilateral.jsx';
import { REGIONS, SLDCS, ALL_SLDCS, extraRegion, extraSldc, regionOfSldc } from '../../lib/gridRegions.js';

const row = (o = {}) => ({ id: 1, date_from: '', date_to: '', time_from: '', time_to: '', rate_type: '', rate: '', quantum: '', variation: '', ...o });

describe('Bilateral create form: what the create route requires', () => {
  it('lists every missing required field at once', () => {
    const problems = createFormProblems({ type_of_contract: 'Purchase Side', supplier_name: '', start_date: '', end_date: '', order_details: [row()] });
    expect(problems).toEqual([
      'Start Date Of Contract',
      'End Date Of Contract',
      'Supplier Name',
      'Order row 1: Rate (Rs./kWh)',
      'Order row 1: Quantum (MW)',
    ]);
  });

  it('asks for the procurer, not the supplier, on a sale', () => {
    const problems = createFormProblems({ type_of_contract: 'Sell Side', supplier_name: '', procurer_name: '', start_date: '2026-12-01', end_date: '2026-12-31', order_details: [row({ rate: '4.25', quantum: '50' })] });
    expect(problems).toEqual(['Procurer Name']);
  });

  it('passes a complete form and catches an end date before the start', () => {
    const ok = { type_of_contract: 'Purchase Side', supplier_name: 'Seller', start_date: '2026-12-01', end_date: '2026-12-31', order_details: [row({ rate: '4.25', quantum: '50' })] };
    expect(createFormProblems(ok)).toEqual([]);
    expect(createFormProblems({ ...ok, end_date: '2026-11-01' })).toHaveLength(1);
  });
});

describe('gridRegions', () => {
  it('has the five regional grids and an SLDC list for each', () => {
    expect(REGIONS.map((r) => r.code)).toEqual(['NR', 'WR', 'SR', 'ER', 'NER']);
    for (const r of REGIONS) expect(SLDCS[r.code].length).toBeGreaterThan(0);
    expect(regionOfSldc('Haryana')).toBe('NR');
    expect(regionOfSldc('West Bengal')).toBe('ER');
    expect(new Set(ALL_SLDCS).size).toBe(ALL_SLDCS.length);
  });

  it('keeps an old free-text value as an extra option rather than losing it', () => {
    expect(extraRegion('NR')).toBe('');
    expect(extraRegion('Northern')).toBe('Northern');
    expect(extraSldc('Delhi')).toBe('');
    expect(extraSldc('DTL Delhi')).toBe('DTL Delhi');
    expect(extraSldc('')).toBe('');
    // A padded value is kept exactly, so the extra option matches the select's value.
    expect(extraRegion(' NR ')).toBe(' NR ');
    expect(extraSldc('   ')).toBe('');
  });
});
