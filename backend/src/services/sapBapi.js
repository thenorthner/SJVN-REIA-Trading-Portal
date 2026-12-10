/**
 * SAP BAPI client for REIA's own documents: bill booking, debit and credit
 * notes, adjustments and payments (services/reiaSapDocuments.js).
 *
 * The SAP team puts a REST wrapper in front of the function modules; this
 * module posts JSON to it and reads the BAPI's own answer back:
 *
 *   POST <SAP_BAPI_URL>/AccDocumentPost   BAPI_ACC_DOCUMENT_POST
 *   POST <SAP_BAPI_URL>/Clearing          POSTING_INTERFACE_CLEARING
 *
 * The answer is { RETURN: [{ TYPE, MESSAGE }], OBJ_KEY }. OBJ_KEY is SAP's
 * document key: BELNR (10) + BUKRS (4) + GJAHR (4). Any RETURN line of type
 * E or A means SAP refused the document, and nothing was posted.
 *
 * Configured from the environment only (backend/.env):
 *   SAP_BAPI_ENABLED   true to call SAP at all
 *   SAP_BAPI_URL       the wrapper's root
 *   SAP_BAPI_USER / SAP_BAPI_PASSWORD / SAP_BAPI_CLIENT, the BAPI system's
 *                      own login; each falls back to SAP_USER / SAP_PASSWORD /
 *                      SAP_CLIENT (shared with services/sapOdata.js). This is
 *                      the portal's technical user: a document is entered
 *                      under its sender's own SAP user ID (users.sap_user_id)
 *   SAP_BAPI_DOC_TYPES optional JSON overriding the SAP document types
 *   SAP_BAPI_POSTING   optional JSON of the account assignments SAP wants on
 *                      each line (cost centre, business place, TDS), see bapiPosting()
 *
 * There is no stub mode: without configuration every call fails with
 * `notConfigured`, so a screen never shows a document number SAP did not give.
 * A call that got no answer fails with `noAnswer`: SAP may hold the document.
 */

export const TIMEOUT_MS = 30000;

// SAP's standard document types, until the SAP team names REIA's own
// (decided 27-Nov-2026, see the design note). Vendor first, then customer.
// A vendor's debit note is KG like its credit note (SAP team, 30-Nov-2026).
const DEFAULT_DOC_TYPES = {
  BILL: { VENDOR: 'KR', CUSTOMER: 'DR' },
  DEBIT_NOTE: { VENDOR: 'KG', CUSTOMER: 'DR' },
  CREDIT_NOTE: { VENDOR: 'KG', CUSTOMER: 'DG' },
  ADJUSTMENT: { VENDOR: 'AB', CUSTOMER: 'AB' },
  PAYMENT: { VENDOR: 'KZ', CUSTOMER: 'DZ' },
};

// The BAPI service runs in its own system and client (EDQ 900 for testing),
// while SAP_USER / SAP_PASSWORD / SAP_CLIENT drive the OData services on EDS.
// SAP_BAPI_USER / SAP_BAPI_PASSWORD / SAP_BAPI_CLIENT set the BAPI's own;
// each one left out falls back to the shared value.
const own = (bapiVar, sharedVar) => String(process.env[bapiVar] || process.env[sharedVar] || '');

/**
 * An officer's SAP user ID as SAP keeps it (USR02-BNAME): at most 12
 * characters, upper case, letters, digits and . _ - @ &. Empty gives null;
 * anything else is refused with a message for the person typing it.
 *
 * SAP_BAPI_USER / SAP_USER is the portal's own login to SAP, a technical
 * (system) user from SAP Basis. A document goes in under the SAP user ID of
 * the officer who sends it (DOCUMENTHEADER.USERNAME, SAP's "entered by"),
 * never under that login (9-Dec-2026).
 */
export function cleanSapUserId(v) {
  const id = String(v ?? '').trim().toUpperCase();
  if (!id) return null;
  if (!/^[A-Z0-9][A-Z0-9._\-@&]{0,11}$/.test(id)) {
    throw Object.assign(new Error('SAP user ID is the officer\'s SAP login name: at most 12 letters or digits (. _ - @ & allowed), e.g. RSHARMA'), { status: 400 });
  }
  return id;
}

/** This database's mark in SAP references: four letters or digits, as SDOC is. Shared with the bill table. */
export function portalRefCode() {
  const c = String(process.env.SAP_PORTAL_REF_CODE || '').trim().toUpperCase();
  return /^[A-Z0-9]{4}$/.test(c) ? c : null;
}

export function bapiConfig() {
  const url = String(process.env.SAP_BAPI_URL || '').trim().replace(/\/+$/, '');
  const user = own('SAP_BAPI_USER', 'SAP_USER').trim();
  const password = own('SAP_BAPI_PASSWORD', 'SAP_PASSWORD');
  const client = own('SAP_BAPI_CLIENT', 'SAP_CLIENT').trim();
  const enabled = String(process.env.SAP_BAPI_ENABLED || '').toLowerCase() === 'true';
  const missing = [];
  if (!enabled) missing.push('SAP_BAPI_ENABLED=true');
  if (!url) missing.push('SAP_BAPI_URL');
  if (!user) missing.push('SAP_BAPI_USER (or SAP_USER)');
  if (!password) missing.push('SAP_BAPI_PASSWORD (or SAP_PASSWORD)');
  // Every database numbers its register from SDOC/…/000001, and SAP refuses
  // a reference it already holds by answering with the document it holds. So
  // each database that posts marks its references with its own code, or one
  // database's bill would be taken for another's (Mac and SAP PC, EDQ 900,
  // 8-Dec-2026).
  if (!portalRefCode()) missing.push("SAP_PORTAL_REF_CODE (four letters or digits, this database's own)");
  return { url, user, password, client, ready: missing.length === 0, missing };
}

/**
 * The SAP document type for a kind and side. SAP_BAPI_DOC_TYPES may give a
 * kind as one type for both sides ("AB") or per side ({ VENDOR, CUSTOMER }).
 * A value that does not parse is ignored rather than sent.
 */
export function docTypes() {
  const out = JSON.parse(JSON.stringify(DEFAULT_DOC_TYPES));
  let extra = null;
  try { extra = JSON.parse(process.env.SAP_BAPI_DOC_TYPES || 'null'); } catch { extra = null; }
  if (extra && typeof extra === 'object') {
    for (const [kind, v] of Object.entries(extra)) {
      if (!out[kind]) continue;
      if (typeof v === 'string') out[kind] = { VENDOR: v, CUSTOMER: v };
      else if (v && typeof v === 'object') out[kind] = { ...out[kind], ...v };
    }
  }
  return out;
}

export function docTypeFor(kind, side) {
  return docTypes()[kind]?.[side] || null;
}

const code = (v) => (v == null ? '' : String(v).trim().toUpperCase());

/**
 * The account assignments the SAP team gave for REIA vendor postings
 * (8-Dec-2026, replacing the HP02/1001 of their 6-Nov FB60 test), from
 * SAP_BAPI_POSTING:
 *
 *   { "BUS_ACT": "RFBU",
 *     "COSTCENTER": { "761001": "1040000000", "765814": "1040000000" },  per GL number or TMG gl_type
 *     "PROFIT_CTR": { "562401": "1040", "562403": "1040" },             where SAP wants no cost centre
 *     "VENDOR": { "BUSINESSPLACE": "DL07", "SECTIONCODE": "1040", "PROFIT_CTR": "1040" },
 *     "TDS": { "WT_TYPE": "Q4", "WT_CODE": "Q4" } }
 *
 * BUS_ACT defaults to RFBU (an FI posting). Every other value is sent only
 * when set: SAP's own masters are the place for these, not a guess here.
 * TDS goes on a vendor's bill and debit note; SAP works out the amount from
 * the base.
 * A value that does not parse is ignored rather than sent.
 */
export function bapiPosting() {
  let raw = null;
  try { raw = JSON.parse(process.env.SAP_BAPI_POSTING || 'null'); } catch { raw = null; }
  const cfg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  // Keyed by TMG GL type (PURCHASE) or by GL number (761001); a GL number
  // wins, since what SAP asks for follows the account. EDQ 900, 9-Dec-2026:
  // an account that is a cost element (761001, 765814) wants a cost centre;
  // one that is not (562401, 562403) refuses one and wants a profit centre.
  const byLine = (obj) => {
    const out = {};
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const [key, val] of Object.entries(obj)) if (code(val)) out[String(key).toUpperCase()] = code(val);
    }
    return out;
  };
  const costCenters = byLine(cfg.COSTCENTER);
  const profitCenters = byLine(cfg.PROFIT_CTR);
  const vendor = {};
  for (const k of ['BUSINESSPLACE', 'SECTIONCODE', 'PROFIT_CTR']) if (code(cfg.VENDOR?.[k])) vendor[k] = code(cfg.VENDOR[k]);
  const tds = code(cfg.TDS?.WT_TYPE) && code(cfg.TDS?.WT_CODE) ? { WT_TYPE: code(cfg.TDS.WT_TYPE), WT_CODE: code(cfg.TDS.WT_CODE) } : null;
  return { busAct: code(cfg.BUS_ACT) || 'RFBU', costCenters, profitCenters, vendor, tds };
}

/** The CO assignment on a GL line: its cost centre, else its profit centre; by GL number first, then GL type. */
export function glAssignment(posting, line) {
  const pick = (map) => map?.[String(line.gl_code || '').replace(/^0+/, '')] ?? map?.[String(line.gl_type || '').toUpperCase()];
  const cc = pick(posting.costCenters);
  if (cc) return { COSTCENTER: cc };
  const pc = pick(posting.profitCenters);
  return pc ? { PROFIT_CTR: pc } : {};
}

// What a network error code means, for the person reading the message.
const NET_ERRORS = {
  ECONNREFUSED: 'nothing answers on that port',
  ENOTFOUND: 'host name not found',
  EAI_AGAIN: 'host name not found (DNS)',
  ETIMEDOUT: 'the connection timed out',
  UND_ERR_CONNECT_TIMEOUT: 'the connection timed out',
  ECONNRESET: 'the connection was cut',
  UND_ERR_SOCKET: 'the connection was cut',
  EHOSTUNREACH: 'no network route to the host',
};

function fail(message, status = 502, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function requireConfig() {
  const cfg = bapiConfig();
  if (!cfg.ready) {
    throw fail(`SAP BAPI is not configured on this server: set ${cfg.missing.join(', ')} in backend/.env`, 400, { notConfigured: true });
  }
  return cfg;
}

function urlFor(cfg, path) {
  const u = new URL(`${cfg.url}/${path}`);
  if (cfg.client) u.searchParams.set('sap-client', cfg.client);
  return u.toString();
}

/** The messages of a BAPI RETURN table, joined for a person to read. */
export function returnText(ret = []) {
  return (Array.isArray(ret) ? ret : [ret])
    .filter(Boolean)
    .map((r) => String(r.MESSAGE || '').trim())
    .filter(Boolean)
    .join('; ');
}

/** OBJ_KEY split into SAP's document number, company code and year. */
export function splitObjKey(objKey) {
  const k = String(objKey || '').trim();
  if (k.length < 18) return null;
  const belnr = k.slice(0, 10).trim();
  const bukrs = k.slice(10, 14).trim();
  const gjahr = k.slice(14, 18).trim();
  if (!belnr || !/^\d{4}$/.test(gjahr)) return null;
  return { belnr, bukrs, gjahr };
}

/**
 * One call to the wrapper. Resolves { ok, docNo, companyCode, fiscalYear,
 * messages, response } once SAP has answered, whether it posted or refused.
 * Rejects with `noAnswer` when the request went out and nothing usable came
 * back: SAP may have posted it, so the caller must not send it again blind.
 */
async function call(path, payload) {
  const cfg = requireConfig();
  const host = new URL(cfg.url).host;
  let res;
  try {
    res = await fetch(urlFor(cfg, path), {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.user}:${cfg.password}`).toString('base64')}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const code = err.cause?.code;
    const why = err.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000}s` : (NET_ERRORS[code] || code || err.message);
    // No answer is not a refusal: the document may have reached SAP all the same.
    throw fail(`Could not reach SAP at ${host}: ${why}`, 502, { noAnswer: true });
  }
  // A refused login or authorisation is refused before anything is posted.
  if (res.status === 401) throw fail('SAP refused the user or password (HTTP 401)');
  if (res.status === 403) throw fail('SAP user is not authorised for this BAPI (HTTP 403)');

  let text;
  try {
    text = await res.text();
  } catch (err) {
    throw fail(`SAP at ${host} cut the answer short: ${err.message}`, 502, { noAnswer: true });
  }
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  // The wrapper may put the BAPI's export under a `d` envelope (OData style).
  if (body && body.d && typeof body.d === 'object') body = body.d;

  if (!body || (!('RETURN' in body) && !('OBJ_KEY' in body))) {
    if (res.status >= 500 || !res.ok) {
      // A gateway error page: whether the BAPI ran behind it is not known.
      throw fail(`SAP answered HTTP ${res.status} without a BAPI result: ${String(text).slice(0, 200)}`, 502, { noAnswer: true });
    }
    throw fail(`SAP answered without a BAPI result: ${String(text).slice(0, 200)}`, 502, { noAnswer: true });
  }

  const ret = Array.isArray(body.RETURN) ? body.RETURN : (body.RETURN ? [body.RETURN] : []);
  const errors = ret.filter((r) => ['E', 'A'].includes(String(r?.TYPE || '').toUpperCase()));
  if (errors.length) {
    return { ok: false, messages: returnText(errors), response: body };
  }
  const key = splitObjKey(body.OBJ_KEY);
  if (!key) {
    // Neither refused nor numbered: the posting cannot be told from the answer.
    throw Object.assign(fail(`SAP answered without a document number (OBJ_KEY "${body.OBJ_KEY ?? ''}")`, 502, { noAnswer: true }), { response: body });
  }
  return {
    ok: true,
    docNo: key.belnr,
    companyCode: key.bukrs,
    fiscalYear: key.gjahr,
    messages: returnText(ret),
    response: body,
  };
}

/** Post one accounting document (BAPI_ACC_DOCUMENT_POST). */
export function postDocument(payload) {
  return call('AccDocumentPost', payload);
}

/** Clear open items and post the new one in their place (POSTING_INTERFACE_CLEARING). */
export function clearDocuments(payload) {
  return call('Clearing', payload);
}

/**
 * Reverse one posted document, FB08 (POSTING_INTERFACE_START → _REVERSE_DOC →
 * _END), with reason 01 and no posting date: SAP takes the original's (SAP
 * team, 9-Dec-2026). For a document nothing has cleared. Resolves with the
 * reversal document; a document already reversed is answered W with the
 * reversal it holds (BKPF-STBLG), so a call with no answer is sent again safely.
 */
export function reverseDocument(payload) {
  return call('Reverse', payload);
}

/**
 * Reset a clearing and reverse it, as FBRA's "reset and reverse" does: the
 * wrapper resets it (POSTING_INTERFACE_RESET_CLEAR, skipped if done already),
 * then reverses its AB by FB08, reason 01, no posting date. What it cleared is
 * open again. Resolves with the clearing's reversal document; one already reversed
 * is answered W with the reversal it holds.
 */
export function resetClearing(payload) {
  return call('ResetClearing', payload);
}
