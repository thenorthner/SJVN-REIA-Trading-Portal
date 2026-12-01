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
import { readEntity } from './sapOdata.js';

const SETS = { VENDOR: 'VendorSet', CUSTOMER: 'CustomerSet' };

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export async function sapParty(side, no) {
  const set = SETS[side];
  if (!set) throw bad('side is VENDOR or CUSTOMER');
  const who = side === 'VENDOR' ? 'Vendor' : 'Customer';
  const n = String(no ?? '').trim();
  if (!/^\d{1,10}$/.test(n)) throw bad(`${who} No. is SAP's number: digits only, at most 10`);
  const e = await readEntity('MASTER', set, n);
  if (!e) throw bad(`${who} ${n} is not in SAP`, 404);
  return {
    side,
    party_no: String(e.Lifnr || e.Kunnr || n).replace(/^0+/, '') || '0',
    name: String(e.FullName || [e.Name1, e.Name2].filter(Boolean).join(' ')).trim(),
    city: e.Ort01 || null,
    pin: e.Pstlz || null,
  };
}
