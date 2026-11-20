/**
 * One beneficiary written more than one way.
 *
 * The Regional Energy Account and Delhi SLDC call the Delhi licensee TPDDL;
 * Nathpa Jhakri's sheets keep that and Rampur's print "TATA POWER DELHI
 * DISTRIBUTION" in full. Nothing in the data says they are the same party, so
 * every place that matches a name is told once, here.
 *
 * Found by building a deployment from an empty database: the month's energy
 * was entered under one name and the sheet written from the account listed the
 * beneficiary under the other, so the bill was refused — "scheduled energy was
 * given for TATA POWER DELHI DISTRIBUTION, which is not a beneficiary of this
 * station" — and then, once the names matched, refused again for being given
 * twice.
 */
import { describe, it, expect } from 'vitest';
import { canonicalKey, sameParty, nameKey } from '../src/services/hydroBeneficiaryNames.js';
import { beneficiaryEnergyFromAccount } from '../src/services/hydroReaEnergy.js';

describe('the names one beneficiary is known by', () => {
  it('reads the Delhi licensee under either name', () => {
    expect(sameParty('TPDDL', 'TATA POWER DELHI DISTRIBUTION')).toBe(true);
    expect(sameParty('tpddl', 'Tata Power Delhi Dis')).toBe(true);
  });

  it('reads Jammu & Kashmir however it is spaced', () => {
    expect(sameParty('J&K', 'J & K')).toBe(true);
    expect(sameParty('J&K', 'JAMMU AND KASHMIR')).toBe(true);
  });

  it('keeps genuinely different beneficiaries apart', () => {
    expect(sameParty('BSES RAJDHANI POWER', 'BSES YAMUNA POWER')).toBe(false);
    expect(sameParty('AJMER VVNL', 'JAIPUR VVNL')).toBe(false);
    expect(sameParty('CHANDIGARH', 'HARYANA')).toBe(false);
  });

  it('still matches on letters and digits alone where no name is listed', () => {
    expect(canonicalKey('Chandigarh')).toBe(nameKey('CHANDIGARH'));
    expect(sameParty('Ajmer V.V.N.L.', 'AJMER VVNL')).toBe(true);
  });
});

describe("a state's energy where the sheet and the account spell a party differently", () => {
  const SHEET = [
    { beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_excl_free: 1.333587 },
    // The sheet written from the account carries the account's name for it.
    { beneficiary_name: 'TPDDL', parent_state: 'DELHI', pct_excl_free: 0.217078 },
  ];
  const D2 = { DELHI: 18.769225 };
  const stateOf = (r) => String(r.parent_state || r.beneficiary_name).toUpperCase();

  it('finds the figure the desk entered under the other name', () => {
    const { energy, problems } = beneficiaryEnergyFromAccount(SHEET, D2, {
      stateOf,
      fixed: { 'BSES RAJDHANI POWER': 1640217.5, 'TATA POWER DELHI DISTRIBUTION': 236705.0 },
    });
    expect(problems).toEqual([]);
    expect(energy['BSES RAJDHANI POWER']).toBe(1640217.5);
    expect(energy.TPDDL).toBe(236705.0);
  });

  it('divides the state on the allocation when nothing was entered', () => {
    const { energy } = beneficiaryEnergyFromAccount(SHEET, D2, { stateOf });
    expect(energy['BSES RAJDHANI POWER'] + energy.TPDDL).toBeCloseTo(1876922.5, 1);
    expect(energy.TPDDL).not.toBe(236705.0);
  });
});
