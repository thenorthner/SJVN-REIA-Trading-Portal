/**
 * IEX Clearing & Settlement (C&S) reports, per "IEX C&S API 4.1 For Members".
 *
 * Read-only. Five reports the desk needs to reconcile what IEX settled:
 * Daily Obligation (DOR), Portfolio Schedule, Daily Margin Summary,
 * RTM Bank Reconciliation and REC/EC Obligation.
 *
 * The C&S token is a LIVE production token that works from any IP, so it is
 * read from the server's environment only (IEX_CNS_API_TOKEN) — never from
 * Masters, never logged, never returned to the browser.
 *
 * Header name: the document says `Authentication: Bearer …`; the FO gateway
 * wanted `Authorization`. IEX_CNS_AUTH_HEADER picks one (default Authorization);
 * on a 401 with the default we retry once under `Authentication`.
 */
import { getIexConfig, awaitRequestSlot } from './iexService.js';

export const CNS_MARKETS = { DAM: 1, RTM: 5, GDAM: 6, HPDAM: 7 };

export const CNS_REPORTS = {
  dor: { path: 'cns/api/idamrtm/v1/dor', title: 'Daily Obligation (DOR)', listKey: 'DOR' },
  schedule: { path: 'cns/api/idamrtm/v1/schedule', title: 'Portfolio Schedule', listKey: 'PortfolioSchedule' },
  margin: { path: 'cns/api/idamrtm/v1/dailymargin', title: 'Daily Margin Summary', listKey: 'DMS' },
  'bank-recon': { path: 'cns/api/idamrtm/v1/bankreconciliation', title: 'RTM Bank Reconciliation', listKey: 'RTMBR', rtmOnly: true },
  'rec-obligation': { path: 'cns/api/ec/v1/ecobligation', title: 'REC/EC Obligation', listKey: 'ECObligation', noMarket: true },
};

/** Messages from section 24 of the document, so a code reads as words. */
export const CNS_ERRORS = {
  'CNSAPI-500': 'Invalid From Date', 'CNSAPI-501': 'Invalid To Date',
  'CNSAPI-502': 'Date range too long', 'CNSAPI-503': 'To Date must be on or after From Date',
  'CNSAPI-504': 'Invalid Participant/Group ID', 'CNSAPI-505': 'Invalid Portfolio ID',
  'CNSAPI-506': 'Portfolio ID longer than 20 characters', 'CNSAPI-507': 'Only JSON or EXCEL report type',
  'CNSAPI-508': 'Invalid token', 'CNSAPI-509': 'Token expired',
  'CNSAPI-511': "Only '-' allowed in dates", 'CNSAPI-512': 'To Date is after today',
  'CNSAPI-401': 'Unauthorised user', 'CNSAPI-513': 'Invalid report type',
  'CNSAPI-514': 'Schedule type must be 1 (Participant) or 2 (Portfolio)',
  'CNSAPI-515': 'Invalid date filter type', 'CNSAPI-516': 'WithISTS must be 0 or 1',
  'CNSAPI-517': 'Excel download failed', 'CNSAPI-518': 'Invalid market', 'CNSAPI-519': 'Invalid duration',
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-04 -> 04-Dec-2026 */
export function toCnsDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const mon = MON[Number(m[2]) - 1];
  return mon ? `${m[3]}-${mon}-${m[1]}` : null;
}

export function cnsConfig() {
  const cfg = getIexConfig();
  const token = process.env.IEX_CNS_API_TOKEN || '';
  const header = (process.env.IEX_CNS_AUTH_HEADER || 'Authorization').trim();
  return {
    baseUrl: cfg.cnsBaseUrl, environment: cfg.cnsEnvironment,
    loginUserId: process.env.IEX_CNS_LOGIN_USER_ID || cfg.loginUserId,
    participantId: process.env.IEX_CNS_PARTICIPANT_ID || cfg.participantId,
    portfolioId: process.env.IEX_CNS_PORTFOLIO_ID || 'ALL',
    token, header, headerFixed: !!process.env.IEX_CNS_AUTH_HEADER,
  };
}

/** Builds the query exactly as the document writes it: `&&` between params. */
export function buildCnsUrl(c, report, q) {
  const spec = CNS_REPORTS[report];
  const parts = [`FromDate=${q.fromDate}`, `ToDate=${q.toDate}`, `PortfolioId=${encodeURIComponent(q.portfolioId)}`, 'ReportType=JSON'];
  if (!spec.noMarket) parts.push(`Market=${q.market}`);
  if (report === 'dor') parts.push(`WithISTS=${q.withIsts}`);
  if (report === 'schedule') parts.push(`ScheduleType=${q.scheduleType}`);
  return `${c.baseUrl.replace(/\/$/, '')}/${spec.path}?${parts.join('&&')}`;
}

function validate(report, p) {
  const spec = CNS_REPORTS[report];
  if (!spec) return `report must be one of: ${Object.keys(CNS_REPORTS).join(', ')}`;
  const fromDate = toCnsDate(p.from);
  const toDate = toCnsDate(p.to || p.from);
  if (!fromDate || !toDate) return 'from/to must be YYYY-MM-DD';
  if ((p.to || p.from) < p.from) return 'to must be on or after from';
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  if ((p.to || p.from) > today) return 'to cannot be after today (IEX refuses it: CNSAPI-512)';
  const marketName = spec.rtmOnly ? 'RTM' : String(p.market || 'DAM').toUpperCase();
  if (!spec.noMarket && !CNS_MARKETS[marketName]) return `market must be one of: ${Object.keys(CNS_MARKETS).join(', ')}`;
  const portfolioId = String(p.portfolioId || '').trim();
  if (portfolioId.length > 20 && !portfolioId.includes(',')) return 'portfolioId is longer than 20 characters';
  return {
    fromDate, toDate, market: CNS_MARKETS[marketName], marketName,
    withIsts: String(p.withIsts) === '0' ? 0 : 1,
    scheduleType: String(p.scheduleType) === '1' ? 1 : 2,
    portfolioId,
  };
}

/** Reads a C&S error code out of a body, wherever IEX put it. */
export function cnsErrorText(status, body) {
  const text = String(body || '');
  const code = text.match(/CNSAPI-\d{3}/)?.[0];
  if (code && code !== 'CNSAPI-200') return `${code}: ${CNS_ERRORS[code] || 'see C&S doc section 24'}`;
  if (status === 401) return 'HTTP 401 — the C&S token was rejected (check IEX_CNS_API_TOKEN on the server).';
  if (status === 403) return 'HTTP 403 — IEX refused this caller.';
  return `HTTP ${status}: ${text.slice(0, 300)}`;
}

/**
 * Fetches one report. Returns { ok, mode, report, rows, raw, note } — `rows`
 * is the report's main list (DOR, DMS, …) so the screen can count it; `raw`
 * keeps the whole body because the nesting differs per market.
 */
export async function fetchCnsReport(report, params = {}) {
  const q = validate(report, params);
  if (typeof q === 'string') return { ok: false, mode: 'INPUT', error: q };
  const c = cnsConfig();
  const spec = CNS_REPORTS[report];
  if (!c.token || !c.baseUrl) {
    return { ok: true, mode: 'STUB', report, title: spec.title, rows: [], raw: null,
      note: 'IEX_CNS_API_TOKEN is not set in the server .env — nothing was asked of IEX.' };
  }
  q.portfolioId = q.portfolioId || c.portfolioId;
  const url = buildCnsUrl(c, report, q);
  const call = async (headerName) => {
    await awaitRequestSlot();
    const headers = { Accept: 'application/json', LoginUserId: c.loginUserId, ParticipantId: c.participantId, [headerName]: `Bearer ${c.token}` };
    const res = await fetch(url, { method: 'GET', headers });
    return { res, body: await res.text() };
  };
  let res; let body;
  try {
    ({ res, body } = await call(c.header));
    if (res.status === 401 && !c.headerFixed && c.header === 'Authorization') ({ res, body } = await call('Authentication'));
  } catch (err) {
    return { ok: false, mode: 'IEX', report, error: `Could not reach IEX C&S: ${err.message}` };
  }
  if (!res.ok) return { ok: false, mode: 'IEX', report, error: cnsErrorText(res.status, body) };
  let json;
  try { json = JSON.parse(body); } catch { return { ok: false, mode: 'IEX', report, error: `IEX C&S sent non-JSON: ${body.slice(0, 200)}` }; }
  const inner = json?.Data ?? json?.data ?? json;
  const code = JSON.stringify(json).match(/CNSAPI-\d{3}/)?.[0];
  if (code && code !== 'CNSAPI-200') return { ok: false, mode: 'IEX', report, error: cnsErrorText(res.status, body) };
  const rows = Array.isArray(inner?.[spec.listKey]) ? inner[spec.listKey] : (Array.isArray(inner) ? inner : []);
  return {
    ok: true, mode: 'IEX', report, title: spec.title, environment: c.environment,
    query: { from: q.fromDate, to: q.toDate, market: spec.noMarket ? null : q.marketName, portfolioId: q.portfolioId },
    rows, raw: json,
    note: rows.length ? null : 'IEX answered with no rows for this range.',
  };
}
