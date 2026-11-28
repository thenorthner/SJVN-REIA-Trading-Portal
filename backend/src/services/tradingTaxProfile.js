// The one place the Power Trading bills read SJVN's own tax particulars and the
// GST rules for a trading bill from.
//
// Supplier particulars (CGST Rule 46(a)/(b)/(d)): SJVN's name, address, GSTIN
// and PAN. They are not typed here: the GSTIN and CIN are the ones in
// SJVN_PARTICULARS (util.js), which the REIA and hydro bills already print, and
// the PAN is the ten characters inside that GSTIN (a GSTIN is state code + PAN +
// entity + Z + check digit), so the two can never disagree.
//
// HSN / SAC per line (Rule 46(g)):
//   - Electricity, and what rides on it (DSM, late payment surcharge, rebate on
//     the energy bill), is HSN 2716 — exempt (Notification 2/2017-CT(Rate),
//     entry 104). Printed at eight digits, the same code the REIA bills and the
//     Bill of Supply form already use.
//   - The desk's own service — the trading margin, the client registration and
//     application fees, and the open-access / SLDC / exchange charges it
//     recovers on its bills — is SAC 996111, "services provided for a fee,
//     commission or contract basis on wholesale trade". 9969xx (996912 is
//     electricity distribution) was not used: distribution by a utility is an
//     exempt service, so printing it beside 18% GST would contradict the tax on
//     the same line. No SAC was used anywhere in the repo before this.
import { SJVN_PARTICULARS } from '../util.js';

export const GST_RATE = 0.18;
export const HSN_ELECTRICITY = '27160000';
export const SAC_TRADING_SERVICE = '996111';

export const SJVN_SUPPLIER = Object.freeze({
  name: 'SJVN Limited',
  address: SJVN_PARTICULARS.office,
  gstin: SJVN_PARTICULARS.gstin,
  pan: SJVN_PARTICULARS.gstin.slice(2, 12),
  cin: SJVN_PARTICULARS.cin,
});

/**
 * The only grounds on which a taxable trading bill may go out without GST.
 * Both are zero-rated supplies (IGST Act s.16(1)) made under a Letter of
 * Undertaking (s.16(3)(a), CGST Rule 96A), so the bill must carry the LUT
 * reference and the endorsement Rule 46 requires. Anything else — "client asked",
 * "PSU", "government" — is not a ground: the margin is a taxable service.
 */
export const GST_EXEMPTION_GROUNDS = Object.freeze({
  SEZ_LUT: {
    label: 'Supply to an SEZ unit or developer under LUT (IGST Act s.16(1)(b))',
    endorsement: 'SUPPLY MEANT FOR SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS UNDER LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX',
  },
  EXPORT_LUT: {
    label: 'Export of service under LUT (IGST Act s.16(1)(a))',
    endorsement: 'SUPPLY MEANT FOR EXPORT UNDER LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX',
  },
});

const isOff = (v) => v === false || v === 'false' || v === 0 || v === '0';

/**
 * Whether GST is charged on a bill's taxable lines, and on what ground it is
 * not. GST applies unless the caller turns it off AND states a ground from
 * GST_EXEMPTION_GROUNDS with its LUT reference. A bill with nothing taxable on
 * it (an all-energy bill) needs no ground: there is nothing to exempt.
 *
 * Throws with a reason the desk can act on when the switch is off without a
 * ground.
 */
export function resolveGst(options = {}, taxableBase = 0) {
  if (!isOff(options.gst_applicable) || !(Math.abs(taxableBase) > 0)) {
    return { applicable: true, ground: null, ref: null };
  }
  const ground = String(options.gst_exemption_ground || '').trim().toUpperCase();
  if (!GST_EXEMPTION_GROUNDS[ground]) {
    throw new Error(`GST at 18% applies to the trading margin and fee lines. To bill without it, give gst_exemption_ground (${Object.keys(GST_EXEMPTION_GROUNDS).join(' or ')}) and the LUT reference`);
  }
  const ref = String(options.gst_exemption_ref || '').trim();
  if (ref.length < 5) {
    throw new Error('Give the LUT reference (ARN) the zero-rated supply is made under, as gst_exemption_ref');
  }
  return { applicable: false, ground, ref };
}

/** The HSN or SAC a bill line is printed with. */
export function lineCode(billType, l) {
  // An LPS bill's line takes the code of the supply it is surcharge on (CGST
  // s.15(2)(d)): electricity's where the parent was energy, the service's where
  // the parent's lines were taxable. The line says which (services/tradingLps.js).
  if (billType === 'TRADING_LPS') {
    return l?.gst_taxable ? { kind: 'SAC', code: SAC_TRADING_SERVICE } : { kind: 'HSN', code: HSN_ELECTRICITY };
  }
  const energyBill = billType === 'BILATERAL_ENERGY' || billType === 'EXCHANGE_ENERGY';
  if (energyBill && !l?.gst_taxable) return { kind: 'HSN', code: HSN_ELECTRICITY };
  return { kind: 'SAC', code: SAC_TRADING_SERVICE };
}

const OWN_NAMES = new Set([
  'SJVN', 'SJVNL', 'SJVNLIMITED', 'SJVNLTD',
  'SATLUJJALVIDYUTNIGAM', 'SATLUJJALVIDYUTNIGAMLIMITED', 'SATLUJJALVIDYUTNIGAMLTD',
]);

/**
 * SJVN itself. SJVN is the trader on every one of these bills, so it is never
 * its own client: a name that is SJVN is not a party to bill. Its subsidiaries
 * (SJVN Green Energy Ltd …) are separate legal persons and are not matched.
 */
export function isOwnEntity(name) {
  const key = String(name || '').toUpperCase().replace(/[^A-Z]/g, '');
  return OWN_NAMES.has(key);
}

/** The first of the names that is a real counterparty — not blank, not SJVN. */
export function counterpartyName(...names) {
  for (const n of names) {
    if (n && String(n).trim() && !isOwnEntity(n)) return String(n).trim();
  }
  return null;
}
