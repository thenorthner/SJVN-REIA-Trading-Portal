import { describe, it, expect } from 'vitest';
import { normaliseRegion, regionLabel, RATE_REGION_GROUPS } from './gridRegions.js';

// Open Access region names were EAST / NORTH in one table and ER / NR in the
// next (OA open item, closed 26-Nov-2026).
describe('grid region codes', () => {
  it('maps every spelling of a region to NR / WR / SR / ER / NER', () => {
    expect(['EAST', 'Eastern', 'eastern region', 'ER'].map(normaliseRegion)).toEqual(['ER', 'ER', 'ER', 'ER']);
    expect(['NORTH', 'North-East', 'NE', 'west', 'Southern'].map(normaliseRegion)).toEqual(['NR', 'NER', 'NER', 'WR', 'SR']);
    expect(['Himachal Pradesh', 'ALL', '', null].map(normaliseRegion)).toEqual(['HIMACHAL_PRADESH', 'ALL', '', '']);
  });

  it('reads a stored region as words', () => {
    expect(regionLabel('EAST')).toBe('ER — Eastern Region');
    expect(regionLabel('HIMACHAL_PRADESH')).toBe('Himachal Pradesh');
    expect(regionLabel('ALL')).toBe('All-India');
    expect(regionLabel(null)).toBe('');
  });

  it('offers each stored value once, grid regions as codes', () => {
    const values = RATE_REGION_GROUPS.flatMap((g) => g.options.map((o) => o.value));
    expect(new Set(values).size).toBe(values.length);
    expect(values).toEqual(expect.arrayContaining(['ALL', 'NR', 'WR', 'SR', 'ER', 'NER', 'DELHI', 'WEST_BENGAL']));
    expect(values).not.toContain('EAST');
  });
});
