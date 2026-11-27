/**
 * India's five regional grids, as the Open Access tables store them.
 *
 * The grid codes are the ones CERC, Grid India and the RLDCs use: NR, WR, SR,
 * ER and NER (the same list as frontend/src/lib/gridRegions.js). The rate
 * master's RLDC rows used to say EAST and NORTH where the ISTS corridors said
 * ER and NR, so a lookup for ER found no Eastern RLDC rate. Older names are
 * still accepted on the API and mapped here, so a client written against them
 * keeps working; they are never stored again.
 *
 * A region column in the rate master also holds a state (DELHI,
 * HIMACHAL_PRADESH) for STU and SLDC charges, and ALL for an all-India rate.
 * Those are not grid regions and pass through unchanged, upper-cased.
 */

export const GRID_REGIONS = ['NR', 'WR', 'SR', 'ER', 'NER'];

export const GRID_REGION_NAMES = {
  NR: 'Northern Region', WR: 'Western Region', SR: 'Southern Region', ER: 'Eastern Region', NER: 'North Eastern Region',
};

// Keys are compared after upper-casing and turning spaces and hyphens into '_'.
const LEGACY = {
  NORTH: 'NR', NORTHERN: 'NR', NORTHERN_REGION: 'NR',
  WEST: 'WR', WESTERN: 'WR', WESTERN_REGION: 'WR',
  SOUTH: 'SR', SOUTHERN: 'SR', SOUTHERN_REGION: 'SR',
  EAST: 'ER', EASTERN: 'ER', EASTERN_REGION: 'ER',
  NORTH_EAST: 'NER', NORTHEAST: 'NER', NORTH_EASTERN: 'NER', NORTHEASTERN: 'NER',
  NORTH_EASTERN_REGION: 'NER', NORTH_EAST_REGION: 'NER', NE: 'NER',
};

/** The legacy spellings, for a migration that rewrites stored rows. */
export const LEGACY_REGION_NAMES = Object.freeze({ ...LEGACY });

/**
 * A region as stored: a grid code for any spelling of a grid region, otherwise
 * the value upper-cased with spaces as '_' (a state, or ALL). Blank is ''.
 */
export function normaliseRegion(value) {
  if (value == null) return '';
  const key = String(value).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!key) return '';
  if (GRID_REGIONS.includes(key)) return key;
  return LEGACY[key] || key;
}

export const isGridRegion = (value) => GRID_REGIONS.includes(normaliseRegion(value));
