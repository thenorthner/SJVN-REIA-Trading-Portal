/**
 * India's five regional grids and the State / UT load despatch centres in each.
 *
 * Stored values follow what the bilateral tables already hold: a region is its
 * code ('NR', 'WR', ...) and an SLDC is the state or UT name ('Haryana',
 * 'West Bengal', ...), the same text the ISET contract report prints as the
 * seller / buyer state.
 */

export const REGIONS = [
  { code: 'NR', name: 'Northern Region' },
  { code: 'WR', name: 'Western Region' },
  { code: 'SR', name: 'Southern Region' },
  { code: 'ER', name: 'Eastern Region' },
  { code: 'NER', name: 'North Eastern Region' },
];

/** SLDCs by region. DVC runs its own SLDC in the Eastern Region. */
export const SLDCS = {
  NR: ['Chandigarh', 'Delhi', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Ladakh', 'Punjab', 'Rajasthan', 'Uttar Pradesh', 'Uttarakhand'],
  WR: ['Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Goa', 'Gujarat', 'Madhya Pradesh', 'Maharashtra'],
  SR: ['Andhra Pradesh', 'Karnataka', 'Kerala', 'Puducherry', 'Tamil Nadu', 'Telangana'],
  ER: ['Bihar', 'DVC', 'Jharkhand', 'Odisha', 'Sikkim', 'West Bengal'],
  NER: ['Arunachal Pradesh', 'Assam', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Tripura'],
};

/** Every SLDC, flat. */
export const ALL_SLDCS = Object.values(SLDCS).flat();

/** The region an SLDC sits in, or '' when it is not in the list. */
export function regionOfSldc(sldc) {
  const hit = Object.entries(SLDCS).find(([, list]) => list.includes(sldc));
  return hit ? hit[0] : '';
}

/**
 * A stored value that is not in the fixed list (free text from before the
 * field became a dropdown). Returned so the form can keep it as an extra,
 * selected option rather than silently blanking it.
 */
// The raw value is compared and returned (not a trimmed copy), so the extra
// option's value is exactly the select's value and stays selected.
export function extraRegion(value) {
  const v = value == null ? '' : String(value);
  return v.trim() && !REGIONS.some((r) => r.code === v) ? v : '';
}

export function extraSldc(value) {
  const v = value == null ? '' : String(value);
  return v.trim() && !ALL_SLDCS.includes(v) ? v : '';
}

// Older spellings the Open Access tables used to hold (the RLDC rows said EAST
// and NORTH where ISTS said ER and NR). The backend maps them the same way
// (backend/src/services/gridRegions.js); they are shown and sent as the code.
const LEGACY_REGIONS = {
  NORTH: 'NR', NORTHERN: 'NR', NORTHERN_REGION: 'NR',
  WEST: 'WR', WESTERN: 'WR', WESTERN_REGION: 'WR',
  SOUTH: 'SR', SOUTHERN: 'SR', SOUTHERN_REGION: 'SR',
  EAST: 'ER', EASTERN: 'ER', EASTERN_REGION: 'ER',
  NORTH_EAST: 'NER', NORTHEAST: 'NER', NORTH_EASTERN: 'NER', NORTHEASTERN: 'NER',
  NORTH_EASTERN_REGION: 'NER', NORTH_EAST_REGION: 'NER', NE: 'NER',
};

/**
 * A region as the rate master stores it: a grid code for any spelling of a
 * grid region, otherwise upper case with spaces as '_' (a state such as
 * HIMACHAL_PRADESH, or ALL). Blank stays ''.
 */
export function normaliseRegion(value) {
  if (value == null) return '';
  const key = String(value).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!key) return '';
  if (REGIONS.some((r) => r.code === key)) return key;
  return LEGACY_REGIONS[key] || key;
}

/** How a stored region reads: "ER — Eastern Region", "Himachal Pradesh", "All-India". */
export function regionLabel(value) {
  const code = normaliseRegion(value);
  if (!code) return '';
  if (code === 'ALL') return 'All-India';
  const grid = REGIONS.find((r) => r.code === code);
  if (grid) return `${grid.code} — ${grid.name}`;
  const state = ALL_SLDCS.find((s) => s.toUpperCase().replace(/[\s-]+/g, '_') === code);
  return state || code.replace(/_/g, ' ');
}

/**
 * The fixed list a rate's region is picked from: all-India, the five grid
 * regions (ISTS corridors and RLDCs), and the states (STU and SLDC charges),
 * each with the value the rate master stores.
 */
export const RATE_REGION_GROUPS = [
  { label: 'All-India', options: [{ value: 'ALL', label: 'All-India' }] },
  { label: 'Grid region (ISTS corridor, RLDC)', options: REGIONS.map((r) => ({ value: r.code, label: `${r.code} — ${r.name}` })) },
  {
    label: 'State (STU, SLDC)',
    options: [...ALL_SLDCS].filter((s) => s !== 'DVC').sort().map((s) => ({ value: s.toUpperCase().replace(/[\s-]+/g, '_'), label: s })),
  },
];
