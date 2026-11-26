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
