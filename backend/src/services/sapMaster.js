/**
 * A vendor's or customer's name as SAP's master holds it (ZCB_MASTER_SRV,
 * reading LFA1 / KNA1), so the person typing an SAP party number sees whose
 * it is before anything is booked under it.
 *
 * SEEN LIVE (EDS client 300, 30-Nov-2026): VendorSet('21') answers Lifnr
 * 0000000021, Name1, Name2, FullName (Name1 + Name2), Ort01 (city) and
 * Pstlz (PIN); a number SAP does not hold answers 404. Leading zeros may be
 * typed or left out.
 */
import { readEntity, sapConfig } from './sapOdata.js';
import { bapiConfig } from './sapBapi.js';

const SETS = { VENDOR: 'VendorSet', CUSTOMER: 'CustomerSet' };

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

const DEFAULT_PATH = '/sap/opu/odata/sap/ZCB_MASTER_SRV';
const where = (cfg) => `${new URL(cfg.url).host} client ${cfg.client || '(default)'}`;

/**
 * ZCB_MASTER_SRV on the system documents post to (SAP_BAPI_URL's host, the
 * BAPI's client and login), when that is not the system the master is read
 * from. EDQ 900, 7-Dec-2026: the check read EDS 300 and said "Vendor 1008239
 * is not in SAP" of a vendor EDQ posted to. Null when there is no such other
 * system.
 */
function postingMaster(master) {
  const bapi = bapiConfig();
  if (!bapi.ready) return null;
  let path = DEFAULT_PATH;
  try { if (master.url) path = new URL(master.url).pathname.replace(/\/+$/, ''); } catch { /* keep the default */ }
  const cfg = { url: `${new URL(bapi.url).origin}${path}`, client: bapi.client, user: bapi.user, password: bapi.password };
  if (master.ready && new URL(master.url).host === new URL(cfg.url).host && master.client === cfg.client) return null;
  return cfg;
}

function named(side, n, e, extra = {}) {
  return {
    side,
    party_no: String(e.Lifnr || e.Kunnr || n).replace(/^0+/, '') || '0',
    name: String(e.FullName || [e.Name1, e.Name2].filter(Boolean).join(' ')).trim(),
    city: e.Ort01 || null,
    pin: e.Pstlz || null,
    ...extra,
  };
}

export async function sapParty(side, no) {
  const set = SETS[side];
  if (!set) throw bad('side is VENDOR or CUSTOMER');
  const who = side === 'VENDOR' ? 'Vendor' : 'Customer';
  const n = String(no ?? '').trim();
  if (!/^\d{1,10}$/.test(n)) throw bad(`${who} No. is SAP's number: digits only, at most 10`);

  const master = sapConfig('MASTER');
  const posting = postingMaster(master);
  let postingTrouble = null;
  if (posting) {
    // The system SAP posts to is the one whose word counts.
    try {
      const e = await readEntity('MASTER', set, n, posting);
      if (!e) throw bad(`${who} ${n} is not in SAP (${where(posting)}, where documents post)`, 404);
      return named(side, n, e, { checked_in: where(posting) });
    } catch (err) {
      if (err.status === 404 && /is not in SAP/.test(err.message)) throw err;
      // That system does not serve the master (or did not answer): read the other one, and say so.
      postingTrouble = err.message;
    }
    if (!master.ready) throw bad(`Could not check ${who.toLowerCase()} ${n} in ${where(posting)}, where documents post: ${postingTrouble}`, 502);
  }
  const e = await readEntity('MASTER', set, n);
  if (!posting) {
    if (!e) throw bad(`${who} ${n} is not in SAP`, 404);
    return named(side, n, e);
  }
  const note = `checked in ${where(master)}; documents post to ${where(posting)}, whose master could not be read (${postingTrouble})`;
  // Not a refusal: only the system documents post to can say a number is not there.
  if (!e) {
    return {
      side, party_no: n.replace(/^0+/, '') || '0', name: null, found: false, checked_in: where(master),
      note: `${who} ${n} is not in the master of ${where(master)}, which is not where documents post (${where(posting)}); SAP checks the number when it posts`,
    };
  }
  return named(side, n, e, { checked_in: where(master), note });
}
