/**
 * One beneficiary, more than one name.
 *
 * The same party is written differently by the documents that mention it. The
 * Regional Energy Account and Delhi SLDC call the Delhi licensee TPDDL, Nathpa
 * Jhakri's sheets keep that, and Rampur's print "TATA POWER DELHI
 * DISTRIBUTION" in full. Jammu & Kashmir is "J&K" on every issued sheet and
 * "J & K" in older records. Nothing in the data says these are the same party,
 * so every place that matches a name has to be told — and told once, here,
 * rather than each guessing for itself:
 *
 *   - the allocation sheet written from an account keeps the name the register
 *     prints, instead of taking the account's;
 *   - the scheduled energy the desk enters for a month finds its beneficiary;
 *   - the address book answers to either spelling.
 *
 * A name not listed here is only ever matched on its own letters and digits,
 * which is what tells "CHANDIGARH" and "Chandigarh" apart from each other but
 * not from a genuinely different party.
 */

/** Each group is one party; the first name is the one it is keyed under. */
export const SAME_PARTY = [
  ['TPDDL', 'TATA POWER DELHI DISTRIBUTION', 'TATA POWER DELHI DIS', 'TATA POWER DELHI'],
  ['J&K', 'J & K', 'JAMMU AND KASHMIR', 'JAMMU & KASHMIR'],
  ['BSES RAJDHANI POWER', 'BSES RAJDHANI', 'BRPL'],
  ['BSES YAMUNA POWER', 'BSES YAMUNA', 'BYPL'],
];

/** A name reduced to its letters and digits: "J & K" and "J&K" both give JK. */
export const nameKey = (n) => String(n ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const ALIAS = new Map();
for (const group of SAME_PARTY) {
  for (const n of group) ALIAS.set(nameKey(n), nameKey(group[0]));
}

/** The key a name shares with every other name of the same party. */
export const canonicalKey = (n) => ALIAS.get(nameKey(n)) || nameKey(n);

/** Whether two names are the same beneficiary written two ways. */
export const sameParty = (a, b) => canonicalKey(a) === canonicalKey(b);
