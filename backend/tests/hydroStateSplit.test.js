/**
 * How a state's scheduled energy is divided among the parties inside it.
 *
 * The regional account stops at the state: it gives Himachal one figure, Delhi
 * one, Rajasthan one. Who inside those states gets what is settled two ways,
 * and the October 2026 Rampur bill SJVN issued is the oracle for both.
 *
 *   - Rajasthan divides on the shares its own sheet publishes — 27.090 /
 *     38.220 / 34.690 — multiplied straight out. Normalising the rounded
 *     six-decimal allocation column instead moves four tenths of a kWh between
 *     Jaipur and Jodhpur, and a rupee of energy charge with it.
 *   - Himachal and Delhi divide on figures only those states' own accounts
 *     state, which nothing in the regional account reproduces: Delhi's
 *     18.769225 LU went 87.389 / 12.611 to BSES Rajdhani and Tata Power Delhi
 *     where the capacity allocation would have sent it 85.995 / 14.005, sixty-
 *     three thousand rupees the other way. Those are entered, held as ACCOUNT,
 *     and a derivation must leave them alone.
 */
import { describe, it, expect } from 'vitest';
import { beneficiaryEnergyFromAccount } from '../src/services/hydroReaEnergy.js';

// The Rampur allocation sheet in force for October 2026, as the issued bill
// prints it: column C, the published state share, and the state each party
// belongs to in the account.
const SHEET = [
  { beneficiary_name: 'CHANDIGARH', parent_state: null, pct_excl_free: 0.697799 },
  { beneficiary_name: 'GoHP', parent_state: 'HIMACHAL PRADESH', pct_excl_free: 26.100000, is_home_state: 1 },
  { beneficiary_name: 'HPSEB', parent_state: 'HIMACHAL PRADESH', pct_excl_free: 2.810000 },
  { beneficiary_name: 'HARYANA', parent_state: null, pct_excl_free: 4.150000 },
  { beneficiary_name: 'AJMER VVNL', parent_state: 'RAJASTHAN', pct_excl_free: 3.052917, pct_state_share: 27.090 },
  { beneficiary_name: 'JAIPUR VVNL', parent_state: 'RAJASTHAN', pct_excl_free: 4.307216, pct_state_share: 38.220 },
  { beneficiary_name: 'JODHPUR VVNL', parent_state: 'RAJASTHAN', pct_excl_free: 3.909402, pct_state_share: 34.690 },
  { beneficiary_name: 'BSES RAJDHANI POWER', parent_state: 'DELHI', pct_excl_free: 1.333587 },
  { beneficiary_name: 'TATA POWER DELHI DISTRIBUTION', parent_state: 'DELHI', pct_excl_free: 0.217078 },
];

// Table D2 of the October 2026 account, in lakh units, for the states above.
const D2 = {
  CHANDIGARH: 8.461775,
  'HIMACHAL PRADESH': 350.171075,
  HARYANA: 50.272100,
  RAJASTHAN: 136.496800,
  DELHI: 18.769225,
  'GOHP RAMPUR': 157.455825,
};

const stateOf = (r) => String(r.parent_state || r.beneficiary_name).toUpperCase();
const split = (fixed) => beneficiaryEnergyFromAccount(SHEET, D2, { stateOf, fixed });

describe("a state's scheduled energy, divided as the issued bill divides it", () => {
  it('gives a state with one party the whole of its energy', () => {
    const { energy } = split(null);
    expect(energy.CHANDIGARH).toBe(846177.5);
    expect(energy.HARYANA).toBe(5027210.0);
  });

  it("divides Rajasthan on its discoms' published shares, as the bill prints them", () => {
    const { energy } = split(null);
    expect(energy['AJMER VVNL']).toBe(3697698.3);
    expect(energy['JAIPUR VVNL']).toBe(5216907.7);
    expect(energy['JODHPUR VVNL']).toBe(4735074.0);
    // The three add back to the state's own figure, to the tenth.
    const total = energy['AJMER VVNL'] + energy['JAIPUR VVNL'] + energy['JODHPUR VVNL'];
    expect(Math.round(total * 10) / 10).toBe(13649680.0);
  });

  it('would not reach those three on the allocation column alone', () => {
    const noShares = SHEET.map(({ pct_state_share, ...r }) => r);
    const { energy } = beneficiaryEnergyFromAccount(noShares, D2, { stateOf });
    expect(energy['JAIPUR VVNL']).not.toBe(5216907.7);
  });

  it("keeps the figures a state's own account states, and bills on them", () => {
    const { energy } = split({
      GoHP: 31612854.4,
      HPSEB: 3404253.1,
      'BSES RAJDHANI POWER': 1640217.5,
      'TATA POWER DELHI DISTRIBUTION': 236705.0,
    });
    expect(energy.GoHP).toBe(31612854.4);
    expect(energy.HPSEB).toBe(3404253.1);
    expect(energy['BSES RAJDHANI POWER']).toBe(1640217.5);
    expect(energy['TATA POWER DELHI DISTRIBUTION']).toBe(236705.0);
  });

  it('divides what is left of a state when only some of its parties are stated', () => {
    const { energy } = split({ HPSEB: 3404253.1 });
    expect(energy.HPSEB).toBe(3404253.1);
    expect(energy.GoHP).toBe(31612854.4); // the remainder of Himachal's 350.171075 LU
  });

  it("says so when the entered figures do not add to the state's own", () => {
    const { problems } = split({ GoHP: 1, HPSEB: 2 });
    expect(problems.join(' ')).toMatch(/HIMACHAL PRADESH but the figures entered for its parties add to/);
  });

  it("leaves the home state's free power out: it is billed to nobody", () => {
    const { energy } = split(null);
    const billed = Object.values(energy).reduce((a, b) => a + b, 0);
    // Everything divided here is the saleable side of the account; the
    // 157.455825 LU of free power named after the station is not in it.
    expect(Math.round(billed * 10) / 10)
      .toBe(Math.round((Object.entries(D2)
        .filter(([n]) => !/^GOHP\b/i.test(n))
        .reduce((a, [, lu]) => a + lu, 0)) * 1e5 * 10) / 10);
  });
});
