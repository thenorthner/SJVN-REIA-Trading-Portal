import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lpsForDelay, LPS_BASE_RATE_PCT } from './LatePaymentSurchargeLadder3D.jsx';

// MoP LPS Rules 2022: base = SBI 1-yr MCLR + 5%, +0.5% per successive month
// of delay, never more than 3% above base.
describe('LPS ladder rate', () => {
  it('charges the base rate in the first month of delay', () => {
    const r = lpsForDelay(36500000, 30);
    expect(r.ratePct).toBe(LPS_BASE_RATE_PCT);
    expect(r.amount).toBe(Math.round(36500000 * 0.15 * 30 / 365));
  });

  it('steps 0.5% a month and keeps earlier months at their own rate', () => {
    const r = lpsForDelay(36500000, 45);
    expect(r.ratePct).toBe(15.5);
    const expected = 36500000 * (0.15 * 30 + 0.155 * 15) / 365;
    expect(r.amount).toBe(Math.round(expected));
  });

  it('never goes more than 3% above the base rate', () => {
    expect(lpsForDelay(1000, 30 * 12).ratePct).toBe(18);
    expect(lpsForDelay(1000, 30 * 30).ratePct).toBe(18);
  });

  it('no longer states the wrong MCLR + 350 bps rule', () => {
    const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'LatePaymentSurchargeLadder3D.jsx'), 'utf8');
    expect(src).not.toMatch(/350\s*(bps|basis)/i);
    expect(src).toMatch(/MCLR\) \+ 5%/);
  });
});
