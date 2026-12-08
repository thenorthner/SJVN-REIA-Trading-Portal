/**
 * Indian Energy Exchange (IEX) Front Office API integration.
 *
 * Spec: docs/Technical Document for FO API/ — IEX_DAM_API 2.2, GDAM 2.0,
 * HPDAM 2.0, RTM 2.0. The four products share one URL grammar; only the
 * leading path segment changes.
 *
 * Two pulls matter here and they are different things:
 *   portfolioschedulereport — what OUR portfolios actually cleared -> bid_blocks
 *   pqresults               — the market clearing price/qty        -> market_rates
 *
 * Bid submission is deliberately not wired to the live API: it moves real money
 * and needs a controlled test window. It stays in stub mode and refuses to
 * pretend otherwise.
 *
 * UNITS: IEX quotes prices in Rs/MWh. Everything in this platform — bid
 * price_per_unit, cleared_price, the CERC margin caps, the exposure formula —
 * is Rs/kWh. Every price crossing this boundary is converted once, here.
 *
 * SCALING: the API sends quantities and prices as flat integers that must be
 * divided by the decimal factor from the Asset Master. That factor IS the
 * divisor, not an exponent — the spec defines it as "1 : 0 Decimal Place,
 * 10 : 1 Decimal Place, 100 : 2 Decimal Place", and its worked example reads
 * "Order Display Quantity = 10.0 and Order Quantity Decimal = 10 then at API
 * Order Quantity value should be 100". So 100 / 10 = 10.0.
 *
 * DATES: the API takes and returns delivery dates as epoch SECONDS at UTC
 * midnight. IEX confirmed this by worked example on 08-09-2026: delivery date
 * T+1 came back as 1788912000, which is exactly divisible by 86400 and reads
 * as 2026-09-09T00:00:00Z. It is NOT IST midnight — that would have been
 * 1788892200, and using it would address the neighbouring trading day.
 * resolveDeliveryDate() still prefers the exchange's own value ("use the values
 * returned by the respective APIs without any modification or recalculation",
 * per IEX); the UTC-midnight computation is only the offline fallback.
 *
 * CODE LISTS (from the per-segment documents, confirmed by IEX 25-09-2026):
 * markettimedetails `Market` is 1 for the main market boundary and then the
 * segment — 2 DAM, 4 RTM, 5 GDAM, 6 HPDAM; `Status` is S start, E end, N not
 * started. Refusals are not statuses: a bad path parameter comes back as HTTP
 * 200 carrying a bare JSON string such as "Invalid Bid Area Id" — 200 means the
 * request reached IEX, not that it was accepted — so every caller here checks
 * for a string before reading fields off an object.
 *
 * HOSTS: there is no single base URL. IEX serves each segment from its own
 * host and appends the same {product}/api/v2/... path grammar to it — their
 * own example is
 *   GET https://alphaidamapi.iexindia.com/dam/api/v2/deliverydates/USER,PARTICIPANT
 * DAM and GDAM share the iDAM host; RTM, HPDAM and REC each have their own.
 *
 * SCALING (confirmed by IEX 08-09-2026): results — including the Portfolio
 * Schedule Report — are scaled by the TRADE decimals, and in UAT that factor is
 * 100 ("Quantity or Price must be divided by 100 to get the exact quantity in
 * MW and Price in Rs/MWh").
 *
 * CAUTION for whoever wires bid submission: IEX states the SUBMIT side uses a
 * different factor from the RESULT side — "while submitting bid order Quantity
 * (MW) x 10, e.g. 5.3 MW -> 53" against divide-by-100 when reading results.
 * That asymmetry is a silent 10x waiting to happen. Submission must read its
 * own factor from the Asset Master order decimals, never reuse the trade ones.
 * IEX wrote the whole round trip out on 25-09-2026 and it confirms both halves:
 * submit 5.3 MW as 53 (x OrderQtyDecimal 10) and a price of 4500 as 4500
 * (x OrderPriceDecimal 1); read a trade quantity of 530 as 5.3 MW and a trade
 * price of 450000 as Rs 4500/MWh (/ 100 on both).
 *
 * TOKEN: valid for six months from issue, renewed by mail 15 days before it
 * lapses. There is no login or refresh endpoint — IEX confirmed none exists.
 * The one-hour expiry on the first UAT token was, in IEX's words, a typo, so
 * the JWT `exp` claim is treated as advisory here rather than as a gate. IEX
 * declined to reissue the UAT token (25-09-2026): the production token will be
 * system-generated and will carry its true validity, so `exp` only becomes
 * worth trusting at cutover. It also stays the only warning we get, because the
 * gateway answers ANY wrong header value — an expired token included — with the
 * same 401 "UnAuthorized User" (IEX, 25-09-2026). A 401 does not say which of
 * the three headers it disliked.
 *
 * UAT CLEARING IS MANUAL (IEX, 25-09-2026). Nothing on Alpha clears to a
 * schedule, RTM included, so pqresults and publishinfo stay empty until IEX run
 * a final calculation for a window we ask for in advance. Sixteen days of empty
 * results was the environment, not our parsing. Once they do run it, results are
 * published to every member whether or not it bid, and Alpha carries no
 * settlement obligation — so test bids there are safe. The first cleared window
 * is 04-12-2026: RTM delivery 12:00-14:00 (sessions 25 to 28), then the final
 * calculation for DAM, GDAM and HPDAM around 17:00 (IEX, 01-12-2026).
 *
 * UAT RESULTS ARE NOT MARKET FACTS. Once Alpha clears, its answers look exactly
 * like real ones, so nothing read from UAT is written into market_rates (which
 * price forecasts and DSM charges read) or onto a bid (which bills read). See
 * writesMarketFacts().
 *
 * BID TICKS (IEX, 01-12-2026): a bid quantity carries at most one decimal and a
 * bid price none, in Rs/MWh — so at most three decimals in our Rs/kWh.
 *
 * BID SUBMISSION (placeOrder) sends single bids for DAM, GDAM, HPDAM and RTM
 * only when the server's IEX_ORDER_SUBMIT names the environment it is connected
 * to (UAT or LIVE); otherwise nothing leaves the platform. ESCerts has no
 * client. REC/EC is a separate module, iexRecService.js.
 */
import db from '../db/index.js';
import { getParam } from '../mastersService.js';

/** IEX product code -> URL path segment, per the per-product API documents. */
const PRODUCT_PATH = { DAM: 'dam', GDAM: 'gdam', RTM: 'rtm', HPDAM: 'hpdam' };

export const SUPPORTED_PRODUCTS = Object.keys(PRODUCT_PATH);

/**
 * The spec fixes the response timeout for every API at 40 seconds. Overridable
 * so the abort path can actually be exercised — a timeout nobody has ever seen
 * fire is a guess, not a guarantee — and so ops can tighten it if the exchange
 * turns out to hang for the full 40s under load.
 *
 * Read per request rather than captured at import: every other setting in this
 * module is resolved at call time, and a value frozen at module load cannot be
 * changed without a restart.
 */
const requestTimeoutMs = () => {
  const v = Number(envOrParam('IEX_TIMEOUT_MS', 'iex_timeout_ms', ''));
  return Number.isFinite(v) && v > 0 ? v : 40_000;
};

/**
 * IEX allow 4 requests per second (IEX, 25-09-2026). No documented error says
 * "you went too fast", so exceeding it is not something the client would find
 * out about in a way anyone could read — it spaces its own calls instead. This
 * is not hypothetical traffic: one schedule-report pull is a call per bid area,
 * the bid and trade books page, and a day's sync touches several segments.
 *
 * 0 disables the gate. Tests set it so that a suite does not spend a quarter of
 * a second per stubbed call.
 */
const maxRequestsPerSec = () => {
  // Unset must mean 4, not 0: Number('') is 0, and 0 turns the gate off — the
  // default would have been "no limit" in exactly the case it exists for.
  const raw = String(envOrParam('IEX_MAX_REQUESTS_PER_SEC', 'iex_max_requests_per_sec', '')).trim();
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) && v >= 0 ? v : 4;
};

/**
 * Hold a caller until its request is allowed to leave.
 *
 * One queue for the whole process, because the limit is the exchange's and not
 * one report's: two pulls running at once have to share it. Only the departure
 * is serialised — a slow response never blocks the next request's slot.
 *
 * Exported so the REC/EC client spends from the same budget; both talk to IEX
 * as the same member.
 */
let rateChain = Promise.resolve();
let lastSentAt = 0;
export function resetRateGate() { rateChain = Promise.resolve(); lastSentAt = 0; }
export function awaitRequestSlot() {
  const perSec = maxRequestsPerSec();
  if (!perSec) return Promise.resolve();
  const minGapMs = 1000 / perSec;
  rateChain = rateChain.then(async () => {
    const wait = lastSentAt + minGapMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastSentAt = Date.now();
  });
  return rateChain;
}

/**
 * Per-segment hosts, as supplied by IEX on 08-09-2026. There is no single base
 * URL: each segment answers on its own host, with the usual {product}/api/v2/
 * path appended. DAM and GDAM share the iDAM host.
 *
 * A blank means IEX has not supplied that host — asking for one is better than
 * guessing at a name that looks plausible and silently fails. The production
 * REC host was the one gap; IEX filled it in on 25-09-2026.
 */
export const PRODUCT_HOSTS = {
  UAT: {
    DAM: 'https://alphaidamapi.iexindia.com/',
    GDAM: 'https://alphaidamapi.iexindia.com/',
    HPDAM: 'https://alphahpdamapi.iexindia.com/',
    RTM: 'https://alphartmapi.iexindia.com/',
    REC: 'https://alpharecapi.iexindia.com/',
  },
  LIVE: {
    DAM: 'https://idamapi.iexindia.com/',
    GDAM: 'https://idamapi.iexindia.com/',
    HPDAM: 'https://hpdamapi.iexindia.com/',
    RTM: 'https://rtmapi.iexindia.com/',
    REC: 'https://recapi.iexindia.com/',
  },
};

/**
 * Post-trade (Clearing & Settlement back office) — a different system entirely,
 * and IEX mean it (25-09-2026): C&S needs a token of its OWN, the Front Office
 * token does not work there, and it is not IP-whitelisted at all — valid
 * credentials from any host are enough. That last part makes the token worth
 * guarding: whoever holds it can read our settlement from anywhere.
 *
 * On 01-12-2026 IEX issued the LIVE C&S token, because UAT holds little data
 * and the API is GET only. So C&S runs against production while the Front
 * Office is still on UAT, and its environment is its own setting
 * (iex_cns_environment, default LIVE), never IEX_ENVIRONMENT's: following the
 * Front Office would have sent a production credential to the UAT host.
 * No client yet — the updated document IEX attached that day is the one to
 * build from, not the v2.0 of December 2024 in docs/.
 */
export const CNS_HOSTS = {
  UAT: 'https://alphawebportal.iexindia.com/',
  LIVE: 'https://energx.iexindia.com/',
};

/** Rs/MWh (exchange) -> Rs/kWh (this platform). */
export const mwhToKwhPrice = (rsPerMwh) => Number(rsPerMwh) / 1000;

function envOrParam(envKey, paramKey, fallback = '') {
  if (process.env[envKey]) return process.env[envKey];
  try {
    const v = getParam(paramKey, null);
    if (v != null && v !== '') return String(v);
  } catch { /* masters may not be ready at boot */ }
  return fallback;
}

/**
 * Expiry of the issued token, read from the JWT itself.
 *
 * The exchange hands over an opaque credential; it happens to be a JWT whose
 * `exp` we can read without verifying the signature (we are not the verifier —
 * IEX is). Knowing the expiry lets a desk see "the token died at 15:21" instead
 * of a wall of 401s that reads like an exchange outage.
 *
 * Returns null for anything that is not a readable JWT — an opaque token is
 * valid, it just cannot be introspected.
 */
export function readTokenExpiry(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!Number.isFinite(Number(payload?.exp))) return null;
    return Number(payload.exp);
  } catch {
    return null;
  }
}

export function getIexConfig() {
  const token = envOrParam('IEX_API_TOKEN', 'iex_api_token', '');
  const loginUserId = envOrParam('IEX_LOGIN_USER_ID', 'iex_login_user_id', '');
  const participantId = envOrParam('IEX_PARTICIPANT_ID', 'iex_participant_id', '');
  // 'ALL' is the spec's wildcard for the portfolio only; for the bid area it
  // means "every area in the bid area master" (see fetchClearedResults).
  const bidAreaId = envOrParam('IEX_BID_AREA_ID', 'iex_bid_area_id', 'ALL');
  const portfolioId = envOrParam('IEX_PORTFOLIO_ID', 'iex_portfolio_id', 'ALL');
  const environment = envOrParam('IEX_ENVIRONMENT', 'iex_environment', 'UAT').toUpperCase();
  const enabled = String(envOrParam('IEX_ENABLED', 'iex_enabled', 'false')) === 'true';
  // A single override still wins over the per-segment table — it is how you
  // point the whole client at a mock or at a host IEX moves without notice.
  const baseUrlOverride = envOrParam('IEX_BASE_URL', 'iex_base_url', '');
  // IEX says the token lasts six months and that the one-hour expiry on the
  // first UAT token was a typo, so a stale `exp` no longer blocks a request by
  // default. Set this to re-arm the hard refusal if their claim proves wrong.
  const enforceTokenExpiry = String(envOrParam('IEX_ENFORCE_TOKEN_EXPIRY', 'iex_enforce_token_expiry', 'false')) === 'true';

  const tokenExpiresAt = readTokenExpiry(token);
  const tokenExpired = tokenExpiresAt != null && tokenExpiresAt * 1000 <= Date.now();

  const cnsEnvironment = envOrParam('IEX_CNS_ENVIRONMENT', 'iex_cns_environment', 'LIVE').toUpperCase();

  const hosts = PRODUCT_HOSTS[environment] || {};
  const baseUrlFor = (product) => baseUrlOverride || hosts[product] || '';

  return {
    enabled,
    // The host no longer has to be configured — IEX has published it, so a
    // token and a user id are all that stand between us and a live call.
    live: enabled && !!token && !!loginUserId,
    token, loginUserId, participantId, bidAreaId, portfolioId, environment,
    baseUrlOverride, baseUrlFor, hosts,
    cnsEnvironment,
    cnsBaseUrl: CNS_HOSTS[cnsEnvironment] || '',
    // From the environment only. A masters parameter is on a screen, and this
    // token works from any machine.
    cnsTokenPresent: !!process.env.IEX_CNS_API_TOKEN,
    enforceTokenExpiry,
    tokenExpiresAt,
    tokenExpiresAtIso: tokenExpiresAt ? new Date(tokenExpiresAt * 1000).toISOString() : null,
    tokenExpired,
  };
}

/**
 * Whether what this connection reads may be recorded as fact.
 *
 * Only production may. Alpha trades at test prices between test bids, some of
 * them ours; on 04-12-2026 its first clearing would have been pulled by the
 * afternoon forecast job and filed as that day's observed price, replacing a
 * loaded exchange price file and pricing DSM charges.
 */
export const writesMarketFacts = (cfg = getIexConfig()) => cfg.environment === 'LIVE';

/**
 * Headers every IEX request carries.
 *
 * The spec's header table names the token field `Authentication`, but the UAT
 * gateway rejects that with 401 "UnAuthorized User!" and accepts the same
 * token under the standard `Authorization` header (verified from the
 * whitelisted server on 22-Sep-2026: every other variant, including a
 * garbage token, got the same 401).
 */
function iexHeaders(cfg) {
  return {
    Authorization: `Bearer ${cfg.token}`,
    UserId: cfg.loginUserId,
    ParticipantId: cfg.participantId || '',
    'Content-Type': 'application/json',
  };
}

/**
 * Turn an upstream error body into something a desk can act on.
 *
 * Gateways answer with HTML, and dumping "<!DOCTYPE html><html><head>..." into
 * an operator's face says nothing. 403 in particular is THE expected failure
 * for this integration — IEX only serves whitelisted IPs — so it gets named
 * rather than left as a status code to look up.
 */
function describeHttpError(status, body) {
  const text = String(body || '').trim();
  const isHtml = /^<(!doctype|html)/i.test(text);
  const title = isHtml ? (text.match(/<title>([^<]*)<\/title>/i)?.[1] || '').trim() : '';
  const detail = isHtml ? (title || `${text.length} bytes of HTML`) : text.slice(0, 300);
  if (status === 403) {
    return `HTTP 403 (${detail}) — most likely this host is not whitelisted for the calling IP. IEX only serves requests from the IP registered with them.`;
  }
  if (status === 401) {
    return `HTTP 401 (${detail}) — the token was rejected. Check that it is current and issued for this environment.`;
  }
  return `HTTP ${status}: ${detail}`;
}

/**
 * One GET against the exchange.
 *
 * An expired token is refused before the call rather than after: firing it
 * would return a 401 that is indistinguishable from a credential being revoked
 * or the exchange being down, and the desk would chase the wrong problem.
 */
async function iexGet(cfg, product, path) {
  if (cfg.tokenExpired && cfg.enforceTokenExpiry) {
    throw new Error(`IEX token expired at ${cfg.tokenExpiresAtIso} — request not sent (iex_enforce_token_expiry is on). Obtain a fresh token from the exchange and update iex_api_token.`);
  }
  const base = cfg.baseUrlFor(product);
  if (!base) {
    throw new Error(`No IEX host is configured for ${product} in ${cfg.environment}. IEX has not published one — set iex_base_url to override.`);
  }
  const url = `${base.replace(/\/$/, '')}/${path}`;
  const timeoutMs = requestTimeoutMs();
  await awaitRequestSlot();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp;
  try {
    resp = await fetch(url, { method: 'GET', headers: iexHeaders(cfg), signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error(`IEX request timed out after ${timeoutMs / 1000}s: ${path}`);
    throw new Error(`IEX request failed (${path}): ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
  const text = await resp.text();
  if (!resp.ok) throw new Error(`IEX ${describeHttpError(resp.status, text)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`IEX returned a non-JSON body for ${path}: ${text.slice(0, 200)}`);
  }
}

/**
 * The refusal hiding inside a 200.
 *
 * IEX answer a bad path parameter with HTTP 200 and a bare JSON string —
 * "Invalid Bid Area Id" — and confirmed on 25-09-2026 that this is how the
 * gateway behaves for every member: the 200 says the request reached them, not
 * that they accepted it. Read as an object such a body has no fields, i.e. it
 * reads exactly like a delivery date with no data. That is the one confusion
 * worth writing code against, so every caller asks this first.
 */
const asRefusal = (data) => (typeof data === 'string' && data.trim() ? data.trim() : null);

function productPath(product) {
  const seg = PRODUCT_PATH[product];
  if (!seg) throw new Error(`IEX has no Front Office API for product ${product}. Supported: ${SUPPORTED_PRODUCTS.join(', ')}`);
  return seg;
}

/* ----------------------------------------------------------------- scaling */

/**
 * Undo the exchange's flat-integer encoding.
 *
 * `factor` is the Asset Master decimal value and is the divisor itself (1, 10,
 * 100). A missing or nonsensical factor divides by 1 rather than by zero or by
 * 10^100 — an unscaled number is wrong by a power of ten and must never be
 * produced silently, so callers get `factorUsed` back alongside the value.
 */
export const unscale = (raw, factor) => {
  const f = Number(factor);
  return Number(raw || 0) / (Number.isFinite(f) && f > 0 ? f : 1);
};

/**
 * Quantity/price decimal factors for a product, from the Asset Master. Cached
 * for the process — these track exchange configuration, not the request.
 *
 * Only successes are cached: caching a failure would pin the process to a bad
 * factor for its whole life.
 */
const decimalsCache = new Map();
export function clearDecimalsCache() { decimalsCache.clear(); }

export async function getDecimals(product) {
  if (decimalsCache.has(product)) return decimalsCache.get(product);
  const cfg = getIexConfig();
  if (!cfg.live) return { orderPrice: 1, orderQty: 1, tradePrice: 1, tradeQty: 1, source: 'DEFAULT' };

  let data;
  try {
    data = await iexGet(cfg, product, `${productPath(product)}/api/v2/master/assets/${cfg.loginUserId},${cfg.participantId}`);
  } catch (err) {
    // Do not silently assume 1 — an unscaled price is off by a power of ten.
    throw new Error(`Cannot read IEX Asset Master decimals for ${product}: ${err.message}`);
  }
  const refused = asRefusal(data);
  if (refused) throw new Error(`IEX refused the Asset Master request for ${product}: "${refused}" — scaling factors unknown, so no value is safe to report.`);
  const asset = (data?.AssetDetails || data?.Assets || [])[0];
  if (!asset) throw new Error(`IEX Asset Master returned no assets for ${product}; cannot determine scaling factors.`);

  const result = {
    orderPrice: Number(asset.OrderPriceDecimal) || 1,
    orderQty: Number(asset.OrderQtyDecimal) || 1,
    // Trade decimals govern executed values; fall back to the order factors
    // when the exchange omits them rather than defaulting to unscaled.
    tradePrice: Number(asset.TradePriceDecimal) || Number(asset.OrderPriceDecimal) || 1,
    tradeQty: Number(asset.TradeQtyDecimal) || Number(asset.OrderQtyDecimal) || 1,
    assetId: asset.AssetId ?? null,
    // The price band a bid's ladder must span (IEX refuses one that stops short
    // of UpperDPR: HPDAM "Incorrect Higher Price", 7-Dec), in Rs/MWh.
    lowerDpr: Number.isFinite(Number(asset.LowerDPR)) ? Number(asset.LowerDPR) : null,
    upperDpr: Number.isFinite(Number(asset.UpperDPR)) && Number(asset.UpperDPR) > 0 ? Number(asset.UpperDPR) : null,
    source: 'ASSET_MASTER',
  };
  decimalsCache.set(product, result);
  return result;
}

/* ------------------------------------------------------------------- dates */

/**
 * Epoch seconds at UTC midnight of an ISO date — the fallback, not the truth.
 *
 * IEX confirmed the convention with a worked example: T+1 came back as
 * 1788912000, exactly 20705 whole days since the epoch, i.e. 2026-09-09T00:00Z.
 * An IST midnight would have been 1788892200 and would address the wrong day.
 */
export const utcMidnightEpoch = (isoDate) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) throw new Error(`Delivery date must be YYYY-MM-DD, got "${isoDate}"`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 1000;
};

/** The calendar date an epoch-seconds delivery value denotes. */
export const epochToDate = (epochSeconds) =>
  new Date(Number(epochSeconds) * 1000).toISOString().slice(0, 10);

/**
 * Delivery dates the exchange is currently trading, with their own epoch values.
 */
export async function fetchDeliveryDates(product) {
  const cfg = getIexConfig();
  if (!cfg.live) return { ok: true, mode: 'STUB', dates: null, note: stubNote(cfg) };
  try {
    const data = await iexGet(cfg, product, `${productPath(product)}/api/v2/deliverydates/${cfg.loginUserId},${cfg.participantId}`);
    const refused = asRefusal(data);
    if (refused) return { ok: false, mode: 'IEX', error: `IEX refused the delivery date request: "${refused}"` };
    // The spec shows no envelope, and the segments differ on the live UAT
    // gateway (22-Sep-2026): RTM wraps T-1/T/T+1 in `DeliveryDates: [...]`,
    // while DAM, GDAM and HPDAM answer with one bare object for T+1.
    const rows = Array.isArray(data) ? data
      : data?.DeliveryDates || data?.DeliveryDateDetails
      || (data?.DeliveryDate != null ? [data] : []);
    const dates = rows.map((r) => ({
      delivery_date_id: r.DeliveryDateId ?? null,
      epoch_seconds: Number(r.DeliveryDate),
      iso_date: Number.isFinite(Number(r.DeliveryDate)) ? epochToDate(r.DeliveryDate) : null,
    }));
    return { ok: true, mode: 'IEX', dates };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message };
  }
}

/**
 * The epoch-seconds value the exchange itself uses for an ISO delivery date.
 *
 * Asking beats computing: the spec never states which midnight its seconds are
 * counted from, and a delivery date that is off by 5.5 hours silently returns
 * the wrong trading day. We only fall back to a computed UTC midnight when the
 * exchange cannot be asked, and the caller is told which of the two it got.
 */
export async function resolveDeliveryDate(product, isoDate) {
  const fallback = utcMidnightEpoch(isoDate);
  const listed = await fetchDeliveryDates(product);
  if (listed.ok && listed.dates) {
    const match = listed.dates.find((d) => d.iso_date === isoDate);
    if (match) return { epoch: match.epoch_seconds, source: 'EXCHANGE' };
    return {
      epoch: fallback,
      source: 'COMPUTED',
      warning: `${isoDate} is not in the exchange's open delivery dates for ${product} (${listed.dates.map((d) => d.iso_date).filter(Boolean).join(', ') || 'none returned'}); using a computed UTC midnight.`,
    };
  }
  return { epoch: fallback, source: 'COMPUTED', warning: listed.error ? `Delivery date list unavailable (${listed.error}); using a computed UTC midnight.` : undefined };
}

/* ----------------------------------------------------------------- reports */

const stubNote = (cfg) => {
  if (!cfg.enabled) return 'IEX not enabled (iex_enabled != true) — running in stub mode.';
  const missing = [
    !cfg.token && 'iex_api_token',
    !cfg.loginUserId && 'iex_login_user_id',
  ].filter(Boolean);
  return `IEX enabled but credentials incomplete (needs ${missing.join(', ')}) — running in stub mode.`;
};

/**
 * The expiry warning that rides along with a live response.
 *
 * Since a stale `exp` no longer blocks the call, it has to surface somewhere or
 * it may as well not be read at all. A 401 arriving next to this line is
 * self-explanatory; a 401 on its own is not.
 */
/**
 * What our portfolios actually cleared for a delivery date, block by block.
 *
 * The exchange nests this three deep:
 *   ReportDetails[]      one per asset / bid area / participant
 *     PeriodDetails[]    the time blocks, with the AREA's price and volume
 *       ScheduleDetails[]  our own portfolios' scheduled quantity
 *
 * AreaBuyQty/AreaSellQty are the whole bid area's volume, not ours — reading
 * them as SJVN's cleared quantity would overstate every settlement by orders
 * of magnitude. Our quantity is the sum of ScheduleDetails[].Quantity.
 * Prices come back converted to Rs/kWh.
 */
export async function fetchClearedResults(product, deliveryDate) {
  const cfg = getIexConfig();
  if (!PRODUCT_PATH[product]) {
    return { ok: false, error: `IEX results are not available for product ${product}` };
  }
  if (!cfg.live) return { ok: true, mode: 'STUB', blocks: null, note: stubNote(cfg) };

  try {
    const decimals = await getDecimals(product);
    const { epoch, source, warning } = await resolveDeliveryDate(product, deliveryDate);

    // 'ALL' is the spec's wildcard for PortfolioId only. The bid area must be a
    // real id — the gateway answers the literal 'ALL' with the JSON string
    // "Invalid Bid Area Id" (UAT, 22-Sep-2026) — and the ones worth asking for
    // are ours, not the whole master.
    const { areas, source: areaSource, note: areaSourceNote } = await scheduleBidAreas(product, cfg);
    const reports = [];
    const areasRefused = [];
    const areaNotes = areaSourceNote ? [areaSourceNote] : [];
    for (const area of areas) {
      const data = await iexGet(
        cfg, product,
        `${productPath(product)}/api/v2/portfolioschedulereport/${cfg.loginUserId},${cfg.participantId},${epoch},${area},${cfg.portfolioId}`,
      );
      // Per area, a refusal is recorded and the rest of the areas still run:
      // one bad area must not cost us the day's other twelve.
      const refused = asRefusal(data);
      if (refused) { areaNotes.push(`${area}: ${refused}`); areasRefused.push(area); continue; }
      for (const r of data?.ReportDetails || []) reports.push({ ...r, BidAreaId: r?.BidAreaId ?? area });
    }

    const blocks = [];
    for (const report of reports) {
      for (const period of report?.PeriodDetails || []) {
        const portfolios = (period?.ScheduleDetails || []).map((sd) => portfolioSchedule(sd, decimals.tradeQty));
        blocks.push({
          from_period: period.FromPeriodId,
          to_period: period.ToPeriodId,
          bid_area: report.BidAreaId ?? null,
          cleared_mw: portfolios.reduce((sum, pf) => sum + pf.mw, 0),
          cleared_price_rs_per_kwh: mwhToKwhPrice(unscale(period.AreaPrice, decimals.tradePrice)),
          area_buy_mw: unscale(period.AreaBuyQty, decimals.tradeQty),
          area_sell_mw: unscale(period.AreaSellQty, decimals.tradeQty),
          portfolios,
        });
      }
    }
    return {
      ok: true,
      mode: 'IEX',
      blocks,
      bid_areas_queried: areas,
      bid_area_source: areaSource,
      ...(areaNotes.length ? { area_notes: areaNotes } : {}),
      ...(areasRefused.length ? { areas_refused: areasRefused } : {}),
      delivery_date_epoch: epoch,
      delivery_date_source: source,
      scaling: { qty_factor: decimals.tradeQty, price_factor: decimals.tradePrice, source: decimals.source },
      warning,
    };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message };
  }
}

/**
 * One portfolio's scheduled quantity for a period.
 *
 * DAM, RTM and HPDAM put Quantity on the portfolio row. GDAM does not: its row
 * carries ScheduletypeDetails, one entry per category (Renewable Purchase,
 * Solar, Non-Solar, Hydro), and the quantities live there (GDAM document 12.22
 * and 12.23). Read the DAM way, everything we cleared in GDAM would have come
 * back as 0 MW with nothing to say it was wrong.
 */
function portfolioSchedule(row, factor) {
  const types = Array.isArray(row?.ScheduletypeDetails) ? row.ScheduletypeDetails : null;
  const sum = (key) => unscale(
    types ? types.reduce((a, t) => a + Number(t?.[key] || 0), 0) : row?.[key],
    factor,
  );
  return {
    portfolio_id: row?.PortfolioId,
    mw: sum('Quantity'),
    single_bid_mw: sum('SingleBidQty'),
    block_bid_mw: sum('BlockBidQty'),
    ...(types ? { types: types.map((t) => ({ type: t?.type ?? t?.Type ?? null, mw: unscale(t?.Quantity, factor) })) } : {}),
  };
}

const isAllAreas = (id) => !id || String(id).trim().toUpperCase() === 'ALL';

/**
 * Which bid areas a schedule-report pull should ask for.
 *
 * Ours, by preference. Every area in the master is the fallback and it is a poor
 * one: it worked, but eleven of the thirteen areas on UAT belong to other
 * members, so it spent a dozen calls out of a four-per-second budget to be told
 * nothing. The fallback stays because a report with an unexplained hole in it is
 * worse than a slow one — and it says in the response which of the two it did.
 */
async function scheduleBidAreas(product, cfg) {
  if (!isAllAreas(cfg.bidAreaId)) return { areas: [cfg.bidAreaId], source: 'CONFIG' };
  let ours = [];
  try {
    ours = await getOurBidAreaIds(product);
  } catch (err) {
    return {
      areas: await getBidAreaIds(product),
      source: 'BID_AREA_MASTER',
      note: `Could not read our own bid areas (${err.message}) — asked every area in the bid area master instead.`,
    };
  }
  if (ours.length) return { areas: ours, source: 'PORTFOLIO_MAPPING' };
  return {
    areas: await getBidAreaIds(product),
    source: 'BID_AREA_MASTER',
    note: 'User Portfolio Mapping returned no portfolios — asked every area in the bid area master instead.',
  };
}

/**
 * The bid areas that are actually ours.
 *
 * IEX, 25-09-2026: "First two chars of the portfolio id refer to the bid area
 * (e.g. N2DL0SJVN0001, Bid area id : N2)." There is no API that returns the
 * mapping directly — the User Portfolio Mapping master returns portfolios with
 * no area field, and the User Master carries BidAreaId: "" for a user login —
 * so the prefix IS the mapping.
 */
export async function getOurBidAreaIds(product) {
  const prefixes = (await getPortfolioIds(product))
    .map((id) => String(id).trim().slice(0, 2).toUpperCase())
    .filter((a) => /^[A-Z0-9]{2}$/.test(a));
  return [...new Set(prefixes)];
}

const portfolioCache = new Map();
export function clearPortfolioCache() { portfolioCache.clear(); }

/**
 * Our portfolio ids, from the User Portfolio Mapping master.
 *
 * The response nests them two deep (MappingDetails[] -> PortfoliosDetails[]),
 * and the spec names the id inside `UserId` — "User Id of Portfolio" — not
 * PortfolioId, so both are read. Cached per product on success only, like the
 * decimals: a failed lookup must not pin an empty list for the life of the
 * process and quietly narrow every later report to nothing.
 */
export async function getPortfolioIds(product) {
  if (portfolioCache.has(product)) return portfolioCache.get(product);
  const cfg = getIexConfig();
  const data = await iexGet(cfg, product, `${productPath(product)}/api/v2/master/userportfoliomapping/${cfg.loginUserId},${cfg.participantId}`);
  const refused = asRefusal(data);
  if (refused) throw new Error(`IEX refused the User Portfolio Mapping request for ${product}: "${refused}"`);
  const mappings = data?.MappingDetails || data?.UserPortfolioMappingDetails || (Array.isArray(data) ? data : []);
  const ids = [...new Set(
    mappings
      .flatMap((m) => m?.PortfoliosDetails || m?.PortfolioDetails || [])
      .map((pf) => pf?.PortfolioId ?? pf?.UserId ?? (typeof pf === 'string' ? pf : null))
      .filter(Boolean)
      .map(String),
  )];
  portfolioCache.set(product, ids);
  return ids;
}

const bidAreaCache = new Map();
export function clearBidAreaCache() { bidAreaCache.clear(); }

/**
 * Every bid area the exchange lists (13 on UAT: A1, A2, …) — the whole market,
 * not our areas. Used when we cannot establish our own; see scheduleBidAreas.
 * Cached per product on success only, like the decimals — a failed lookup must
 * not pin an empty list for the life of the process.
 */
export async function getBidAreaIds(product) {
  if (bidAreaCache.has(product)) return bidAreaCache.get(product);
  const cfg = getIexConfig();
  const data = await iexGet(cfg, product, `${productPath(product)}/api/v2/master/bidareas/${cfg.loginUserId},${cfg.participantId}`);
  const refused = asRefusal(data);
  if (refused) throw new Error(`IEX refused the Bid Area Master request for ${product}: "${refused}"`);
  const ids = [...new Set((data?.BidAreaDetails || []).map((a) => a?.BidAreaId).filter(Boolean))];
  if (!ids.length) throw new Error(`IEX bid area master returned no bid areas for ${product} — set iex_bid_area_id to a specific area.`);
  bidAreaCache.set(product, ids);
  return ids;
}

/**
 * Market clearing price/quantity for a delivery date — the market's own curve,
 * not our position. Feeds market_rates.
 *
 * PQDetails[] carries one entry per time block, each holding a BidAreaDetails[]
 * with a row per bid area. We take the configured bid area rather than the
 * first one the exchange happens to list; with 'ALL' configured there is no
 * single area to report, so every area comes back and the caller chooses.
 */
export async function fetchMarketPq(product, deliveryDate) {
  const cfg = getIexConfig();
  if (!PRODUCT_PATH[product]) return { ok: false, error: `No IEX PQ results for product ${product}` };
  if (!cfg.live) return { ok: true, mode: 'STUB', periods: null, note: stubNote(cfg) };

  try {
    const decimals = await getDecimals(product);
    const { epoch, source, warning } = await resolveDeliveryDate(product, deliveryDate);
    const data = await iexGet(
      cfg, product,
      `${productPath(product)}/api/v2/pqresults/${cfg.loginUserId},${cfg.participantId},${epoch}`,
    );
    const refused = asRefusal(data);
    if (refused) {
      return { ok: false, mode: 'IEX', error: `IEX refused the PQ results request: "${refused}"`, delivery_date_epoch: epoch };
    }

    const wantArea = String(cfg.bidAreaId || 'ALL').toUpperCase();
    const periods = (data?.PQDetails || []).map((p) => {
      const areas = p.BidAreaDetails || [];
      const chosen = wantArea === 'ALL'
        ? areas
        : areas.filter((a) => String(a.BidArea ?? a.BidAreaId ?? '').toUpperCase() === wantArea);
      const rows = chosen.map((a) => ({
        bid_area: a.BidArea ?? a.BidAreaId ?? null,
        mcp_rs_per_kwh: mwhToKwhPrice(unscale(a.Price, decimals.tradePrice)),
        buy_mw: unscale(a.BuyQty, decimals.tradeQty),
        sell_mw: unscale(a.SellQty, decimals.tradeQty),
      }));
      // A period's headline numbers: the single configured area, or the mean
      // price and total volume when every area is in scope.
      const prices = rows.map((r) => r.mcp_rs_per_kwh).filter(Number.isFinite);
      return {
        from_period: p.FromPeriodId,
        to_period: p.ToPeriodId,
        mcp_rs_per_kwh: prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null,
        buy_mw: rows.reduce((a, r) => a + (r.buy_mw || 0), 0),
        sell_mw: rows.reduce((a, r) => a + (r.sell_mw || 0), 0),
        areas: rows,
      };
    });
    return {
      ok: true,
      mode: 'IEX',
      periods,
      last_updated: data?.LastUpdatedTime ?? null,
      delivery_date_epoch: epoch,
      delivery_date_source: source,
      scaling: { qty_factor: decimals.tradeQty, price_factor: decimals.tradePrice, source: decimals.source },
      warning,
    };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message };
  }
}

/**
 * Where a segment answers publish info. RTM says `getpublishinfo` where DAM,
 * GDAM and HPDAM say `publishinfo` — which is all our 404 on RTM was. Section
 * 11.5 of the RTM document had it right; we had read the DAM path across all
 * four, and IEX confirmed the difference on 25-09-2026.
 */
export const publishInfoPath = (product) =>
  `${productPath(product)}/api/v2/${product === 'RTM' ? 'getpublishinfo' : 'publishinfo'}`;

/**
 * The exchange's own "results are out" signal.
 *
 * Asked whether to poll pqresults or wait for something, IEX pointed at this
 * (25-09-2026): read publish info, and pull the results when it changes. A row
 * carries the delivery date, the RTM session, Provisional or Final, a run count,
 * and an action — 'P' published, 'D' publication withdrawn. So a Final 'P' is
 * the trigger to pull, a 'D' is the signal that what we hold is no longer the
 * exchange's position, and RunCount tells a re-run from the first publication.
 *
 * On UAT this stays empty until IEX run a clearing by hand, so an empty list
 * here is not evidence of anything being wrong.
 */
export async function fetchPublishInfo(product) {
  const cfg = getIexConfig();
  if (!PRODUCT_PATH[product]) return { ok: false, error: `IEX publishes no results for product ${product}` };
  if (!cfg.live) return { ok: true, mode: 'STUB', entries: null, note: stubNote(cfg) };
  try {
    const data = await iexGet(cfg, product, `${publishInfoPath(product)}/${cfg.loginUserId},${cfg.participantId}`);
    const refused = asRefusal(data);
    if (refused) return { ok: false, mode: 'IEX', error: `IEX refused the publish info request: "${refused}"`, path: publishInfoPath(product) };
    const rows = data?.PublishInfo || data?.RTMPublishDetails || data?.PublishDetails
      || (Array.isArray(data) ? data : []);
    const stage = { P: 'PROVISIONAL', F: 'FINAL' };
    const action = { P: 'PUBLISHED', D: 'WITHDRAWN' };
    const entries = rows.map((r) => {
      const epoch = Number(r?.DeliveryDate);
      return {
        delivery_date_epoch: Number.isFinite(epoch) && epoch > 0 ? epoch : null,
        delivery_date: Number.isFinite(epoch) && epoch > 0 ? epochToDate(epoch) : null,
        // RTM publishes per session, the day-ahead segments per day. A session
        // is two 15-minute blocks, so 48 of them cover the day and session n
        // covers blocks 2n-1 and 2n — session 1 is 00:00-00:30 (IEX,
        // 25-09-2026). RTM clearing runs every 15 minutes but publishes in
        // half-hour sessions; the two numbers are not the same thing.
        session: r?.Session ?? null,
        stage: stage[r?.ProvisionalOrFinal] ?? r?.ProvisionalOrFinal ?? null,
        action: action[r?.Action] ?? r?.Action ?? null,
        run_count: r?.RunCount ?? null,
        last_updated: r?.LastUpdatedTime ?? null,
      };
    });
    return { ok: true, mode: 'IEX', entries, path: publishInfoPath(product) };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message, path: publishInfoPath(product) };
  }
}

const MARKET_NAMES = { 1: 'MAIN', 2: 'DAM', 4: 'RTM', 5: 'GDAM', 6: 'HPDAM' };
const MARKET_STATUS = { S: 'STARTED', E: 'ENDED', N: 'NOT_STARTED' };
const clockOf = (epoch, offsetSeconds) => {
  const n = Number(epoch);
  return Number.isFinite(n) && n > 0 ? new Date((n + offsetSeconds) * 1000).toISOString().slice(0, 16).replace('T', ' ') : null;
};

/**
 * When each market's bidding opens and closes.
 *
 * A market or status code we do not know is passed through as the exchange sent
 * it: IEX confirmed the list on 01-12-2026 but said it can change with CERC
 * guidelines, and a dropped row reads like a market that is not open.
 *
 * StartTime and EndTime are seconds whose UTC clock reading IS Indian time,
 * the way delivery dates count from UTC midnight for an Indian day. IEX wrote
 * "UTC" on 04-12-2026, but the 7-Dec Alpha window settled it: RTM session 25
 * (delivery 12:00) came as 10:45-11:00 and a bid sent at 11:00:53 IST was refused
 * as "market already closed"; DAM came as 10:00-22:00, the portal's own closing
 * countdown. Adding 5:30 would put that close at 16:30. So start_ist is the
 * clock as sent; start_plus_0530 stays only as the rejected reading.
 */
export async function fetchMarketTimes(product) {
  const cfg = getIexConfig();
  if (!PRODUCT_PATH[product]) return { ok: false, error: `IEX has no market timetable for product ${product}` };
  if (!cfg.live) return { ok: true, mode: 'STUB', entries: null, note: stubNote(cfg) };
  try {
    const data = await iexGet(cfg, product, `${productPath(product)}/api/v2/markettimedetails/${cfg.loginUserId},${cfg.participantId}`);
    const refused = asRefusal(data);
    if (refused) return { ok: false, mode: 'IEX', error: `IEX refused the market time request: "${refused}"` };
    const rows = data?.MarketTimeDetails || (Array.isArray(data) ? data : []);
    const entries = rows.map((r) => ({
      delivery_date: Number(r?.DeliveryDate) > 0 ? epochToDate(r.DeliveryDate) : null,
      trading_date: Number(r?.TradingDate) > 0 ? epochToDate(r.TradingDate) : null,
      market: MARKET_NAMES[r?.Market] ?? r?.Market ?? null,
      session: r?.Session ?? null,
      status: MARKET_STATUS[r?.Status] ?? r?.Status ?? null,
      start_epoch: r?.StartTime ?? null,
      end_epoch: r?.EndTime ?? null,
      start_as_sent: clockOf(r?.StartTime, 0),
      end_as_sent: clockOf(r?.EndTime, 0),
      start_ist: clockOf(r?.StartTime, 0),
      end_ist: clockOf(r?.EndTime, 0),
      start_plus_0530: clockOf(r?.StartTime, 19800),
      end_plus_0530: clockOf(r?.EndTime, 19800),
    }));
    return { ok: true, mode: 'IEX', entries };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message };
  }
}

/**
 * Paths of the three view APIs a member verifies its own bids with. The
 * segments agree on the idea and on nothing else: GDAM adds a Type filter, RTM
 * a Session, and RTM's block book has its own order, its own names for the
 * filters and its own response key. Page and size 0,0 asks for everything,
 * which IEX accepted for production on 01-12-2026.
 */
export function bidBookPath(kind, product, { loginUserId, participantId, epoch }) {
  const seg = productPath(product);
  const head = [loginUserId, participantId, epoch, 'ALL', 'ALL']; // user, portfolio
  const rtm = product === 'RTM';
  const type = product === 'GDAM' ? ['ALL'] : [];
  const tail = {
    //       [session] period area status [type] exception order page size
    singlebid: [...(rtm ? [0] : []), 'ALL', 'ALL', 'ALL', ...type, 0, 0, 0, 0],
    blockbid: rtm
      // session period area status order side duplicates page size
      ? [0, 'ALL', 'ALL', 'ALL', 0, 'ALL', 'N', 0, 0]
      // from to side area status [type] duplicates order page size
      : ['ALL', 'ALL', 0, 'ALL', 'ALL', ...type, 'N', 0, 0, 0],
    //       [session] from to side area [type] trade order page size
    trades: [...(rtm ? [0] : []), 'ALL', 'ALL', 0, 'ALL', ...type, 0, 0, 0, 0],
  }[kind];
  if (!tail) throw new Error(`Unknown IEX book ${kind}`);
  return `${seg}/api/v2/${kind}/${[...head, ...tail].join(',')}`;
}

const SIDE = { B: 'BUY', S: 'SELL' };

async function readBook(kind, product, deliveryDate, keys) {
  const cfg = getIexConfig();
  const decimals = await getDecimals(product);
  const { epoch, source, warning } = await resolveDeliveryDate(product, deliveryDate);
  const data = await iexGet(cfg, product, bidBookPath(kind, product, { ...cfg, epoch }));
  const refused = asRefusal(data);
  if (refused) throw new Error(`IEX refused the ${product} ${kind} request: "${refused}"`);
  const rows = keys.map((k) => data?.[k]).find(Array.isArray) || [];
  return { rows, decimals, total: Number(data?.TotalRecord ?? rows.length), epoch, source, warning };
}

/** A page short of the total is a book with a hole in it, so it is said out loud. */
const shortNote = (label, got, total) => (total > got ? `${label}: the exchange holds ${total} row(s) and sent ${got}.` : null);

/**
 * Our own bids as the exchange holds them — single and block together.
 *
 * Orders are scaled by the ORDER decimals and what was executed by the TRADE
 * ones; in UAT those are 10 and 100 for quantity, and mixing them is a silent
 * ten times.
 */
export async function fetchBidBook(product, deliveryDate) {
  const cfg = getIexConfig();
  if (!PRODUCT_PATH[product]) return { ok: false, error: `IEX has no bid book for product ${product}` };
  if (!cfg.live) return { ok: true, mode: 'STUB', bids: null, note: stubNote(cfg) };
  try {
    const single = await readBook('singlebid', product, deliveryDate, ['SingleBidDetails', 'RTMSingleBidDetails']);
    const block = await readBook('blockbid', product, deliveryDate, ['BlockBidDetails', 'RTMBlockBidDetails']);
    const { decimals } = single;
    const price = (v) => (v == null ? null : mwhToKwhPrice(unscale(v, decimals.orderPrice)));
    const qty = (v) => (v == null ? null : unscale(v, decimals.orderQty));
    const common = (r, kind) => ({
      kind,
      order_id: r.OrderId ?? null,
      portfolio_id: r.PortfolioId ?? null,
      bid_area: r.BidAreaId ?? null,
      session: r.Session ?? null,
      from_period: r.FromPeriodId ?? null,
      to_period: r.ToPeriodId ?? null,
      side: SIDE[r.BuySell] ?? r.BuySell ?? null,
      status: r.OrderStatus ?? r.Status ?? null,
      error: r.Error ? String(r.Error) : null,
      executed_mw: unscale(r.TotalExecutedQty, decimals.tradeQty),
      traded_price_rs_per_kwh: r.TradePrice == null ? null : mwhToKwhPrice(unscale(r.TradePrice, decimals.tradePrice)),
      type: r.Type ?? r.type ?? null,
      steps: [],
    });
    const bids = [
      ...single.rows.map((r) => ({
        ...common(r, 'SINGLE'),
        // A single bid is a price ladder: each step is a price and a quantity,
        // a sell quantity negative.
        steps: (r.PQData || []).map((pq) => ({ price_rs_per_kwh: price(pq.Price), mw: qty(pq.Quantity) })),
      })),
      ...block.rows.map((r) => ({
        ...common(r, 'BLOCK'),
        steps: [{ price_rs_per_kwh: price(r.Price), mw: qty(r.Quantity) }],
      })),
    ];
    const notes = [shortNote('Single bids', single.rows.length, single.total), shortNote('Block bids', block.rows.length, block.total)].filter(Boolean);
    return {
      ok: true, mode: 'IEX', bids,
      ...(notes.length ? { note: notes.join(' ') } : {}),
      delivery_date_epoch: single.epoch, delivery_date_source: single.source, warning: single.warning,
    };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message };
  }
}

/** Our own trades on a delivery date, as the exchange holds them. */
export async function fetchTrades(product, deliveryDate) {
  const cfg = getIexConfig();
  if (!PRODUCT_PATH[product]) return { ok: false, error: `IEX has no trade book for product ${product}` };
  if (!cfg.live) return { ok: true, mode: 'STUB', trades: null, note: stubNote(cfg) };
  try {
    const { rows, decimals, total, epoch, source, warning } = await readBook('trades', product, deliveryDate, ['TradeDetails', 'RTMTradeDetails']);
    const trades = rows.map((r) => ({
      trade_id: r.TradeId ?? null,
      order_id: r.OrderId ?? null,
      portfolio_id: r.PortfolioId ?? null,
      bid_area: r.BidAreaId ?? null,
      session: r.Session ?? null,
      from_period: r.FromPeriodId ?? null,
      to_period: r.ToPeriodId ?? null,
      side: SIDE[r.BuySell] ?? r.BuySell ?? null,
      kind: { S: 'SINGLE', B: 'BLOCK' }[r.BidType] ?? r.BidType ?? null,
      type: r.Type ?? r.type ?? null,
      mw: unscale(r.TradeQuantity ?? r.TradeQty, decimals.tradeQty),
      price_rs_per_kwh: mwhToKwhPrice(unscale(r.TradePrice, decimals.tradePrice)),
    }));
    const note = shortNote('Trades', trades.length, total);
    return {
      ok: true, mode: 'IEX', trades, ...(note ? { note } : {}),
      scaling: { qty_factor: decimals.tradeQty, price_factor: decimals.tradePrice, source: decimals.source },
      delivery_date_epoch: epoch, delivery_date_source: source, warning,
    };
  } catch (err) {
    return { ok: false, mode: 'IEX', error: err.message };
  }
}

/**
 * A cheap round trip that proves credentials, whitelisting and base URL in one
 * call — the thing you run after the exchange says "your IP is whitelisted".
 */
export async function checkConnectivity(product = 'DAM') {
  const cfg = getIexConfig();
  if (!cfg.live) return { ok: false, mode: 'STUB', reachable: false, note: stubNote(cfg) };
  const started = Date.now();
  try {
    const data = await iexGet(cfg, product, `${productPath(product)}/api/v2/businessconfig/${cfg.loginUserId},${cfg.participantId}`);
    return {
      ok: true,
      mode: 'IEX',
      reachable: true,
      product,
      base_url: cfg.baseUrlFor(product),
      elapsed_ms: Date.now() - started,
      business_date: data?.BusinessDate ?? null,
      business_date_iso: Number.isFinite(Number(data?.BusinessDate)) ? epochToDate(data.BusinessDate) : null,
    };
  } catch (err) {
    return {
      ok: false, mode: 'IEX', reachable: false, product,
      base_url: cfg.baseUrlFor(product),
      elapsed_ms: Date.now() - started,
      error: err.message,
    };
  }
}

/**
 * Clearing outcome for a bid.
 *
 * Live: the exchange's own schedule report. Stub: a deterministic clearing
 * against a notional market price — blocks priced at or above it clear at that
 * price, the rest do not. Deterministic on purpose; random results would write
 * numbers that look real, differ every run, and cannot be reconciled.
 *
 * Prices returned are Rs/kWh, matching bid_blocks.
 */
export async function getTradeResult(bid) {
  const cfg = getIexConfig();
  if (cfg.live) return liveTradeResult(bid, cfg);
  const note = stubNote(cfg);

  // ── Stub ──
  const notionalMcp = 4.10; // Rs/kWh — a plausible clearing price for the day.
  const blocks = (bid.blocks || []).map((b) => {
    const clears = Number(b.price_per_unit) >= notionalMcp;
    return {
      time_block: b.time_block,
      cleared_mw: clears ? Number(b.quantum_mw) : 0,
      cleared_price_rs_per_kwh: clears ? notionalMcp : null,
    };
  });
  return {
    success: true,
    mode: 'STUB',
    blocks,
    message: `Stub clearing at a notional MCP of Rs ${notionalMcp}/kWh — bids at or above it clear. ${note}`,
  };
}

const failed = (message) => ({ success: false, mode: 'IEX', message });

/**
 * Where a delivery date stands in publish info: FINAL, PROVISIONAL, WITHDRAWN,
 * or NONE when the exchange lists nothing for it. `session` is RTM's. A date is
 * listed once per run, so the newest run is the one that counts.
 */
export function publishState(entries, deliveryDate, session = null) {
  const rows = (entries || []).filter((e) => e.delivery_date === deliveryDate
    && (session == null || Number(e.session) === session));
  if (!rows.length) return 'NONE';
  const newest = rows.reduce((a, b) => {
    const t = (e) => [Number(e.last_updated) || 0, Number(e.run_count) || 0];
    const [at, ar] = t(a); const [bt, br] = t(b);
    return bt > at || (bt === at && br >= ar) ? b : a;
  });
  if (newest.action === 'WITHDRAWN') return 'WITHDRAWN';
  return newest.stage === 'FINAL' ? 'FINAL' : 'PROVISIONAL';
}

/**
 * The 15-minute blocks one of our bid blocks covers. The desk writes them as
 * "18:00-18:15", or as "Block-73" in the bulk template. A numbered RTM block is
 * refused: an RTM block here is a half-hour, so the number could mean either.
 */
export function bidBlockPeriods(label, product) {
  const s = String(label ?? '').trim();
  const span = /^(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})$/.exec(s);
  if (span) return periodBlocks(span[1], span[2]);
  const n = /^block[\s-]*(\d{1,2})$/i.exec(s);
  if (n && product !== 'RTM' && Number(n[1]) >= 1 && Number(n[1]) <= 96) return [Number(n[1])];
  return [];
}

/**
 * Our cleared quantity, matched to the bid by portfolio and by time.
 *
 * The report covers every portfolio and area we hold, and this used to pair its
 * rows with the bid's blocks by position: block 1 of the first area went to the
 * bid's first block, whatever hour and portfolio that bid was for. It also read
 * an empty report as "nothing cleared" and rejected the bid, when an empty
 * report is what the exchange sends before it has published.
 */
async function liveTradeResult(bid, cfg) {
  const { product, delivery_date: date } = bid;
  if (!PRODUCT_PATH[product]) return failed(`IEX results are not available for product ${product}`);
  if (!writesMarketFacts(cfg) && String(envOrParam('IEX_RECORD_UAT_RESULTS', 'iex_record_uat_results', 'false')) !== 'true') {
    return failed('This server is connected to IEX UAT, where clearing is a test. A test result is not recorded on a bid; read it under IEX Integration. (iex_record_uat_results=true allows it on a test database.)');
  }

  // Every one of our blocks must name its time before the exchange is asked.
  const ours = (bid.blocks || []).map((b) => ({ block: b, periods: bidBlockPeriods(b.time_block, product) }));
  const unread = ours.filter((o) => !o.periods.length).map((o) => o.block.time_block);
  if (unread.length) return failed(`Cannot tell which time ${unread.join(', ')} stands for, so the exchange's result cannot be matched to it. Record the result by hand.`);

  const publish = await fetchPublishInfo(product);
  if (!publish.ok) return failed(`Cannot tell whether results are published: ${publish.error}`);
  const sessions = product === 'RTM' ? [...new Set(ours.flatMap((o) => o.periods).map((n) => Math.ceil(n / 2)))] : [null];
  const state = new Map(sessions.map((sn) => [sn, publishState(publish.entries, date, sn)]));
  for (const [sn, st] of state) {
    const where = `${product} ${date}${sn == null ? '' : ` session ${sn}`}`;
    if (st === 'PROVISIONAL') return failed(`Results for ${where} are still provisional. Sync once the exchange publishes the final run.`);
    if (st === 'WITHDRAWN') return failed(`The exchange has withdrawn its results for ${where}. Sync once it publishes again.`);
  }

  const live = await fetchClearedResults(product, date);
  if (!live.ok) return failed(live.error);

  const contract = bid.contract_id
    ? db.prepare('SELECT portfolio_id, side FROM exchange_contracts WHERE id = ?').get(bid.contract_id)
    : null;
  const seen = [...new Set(live.blocks.flatMap((r) => r.portfolios.map((p) => p.portfolio_id)).filter(Boolean))];
  let portfolio = contract?.portfolio_id || (cfg.portfolioId !== 'ALL' ? cfg.portfolioId : null);
  if (!portfolio && seen.length === 1) [portfolio] = seen;
  if (!portfolio) return failed(`This bid names no portfolio${seen.length ? ` and the exchange reports ${seen.join(', ')}` : ''}. File it under its exchange contract, or record the result by hand.`);
  const area = portfolio.slice(0, 2).toUpperCase();
  const refusedAreas = live.areas_refused || [];
  if (refusedAreas.includes(area) || (refusedAreas.length && refusedAreas.length === live.bid_areas_queried.length)) {
    return failed(`IEX refused the schedule report: ${(live.area_notes || []).join('; ')}`);
  }
  if (!seen.includes(portfolio)) {
    let known;
    try { known = await getPortfolioIds(product); } catch (err) { return failed(`Cannot check portfolio ${portfolio}: ${err.message}`); }
    if (!known.includes(portfolio)) return failed(`Portfolio ${portfolio} is not one of ours at the exchange (${known.join(', ') || 'none listed'}). Correct it on the exchange contract.`);
  }

  const side = String(bid.bid_type || contract?.side || '').toUpperCase();

  // The schedule report gives a sell as a positive quantity, like a buy (IEX,
  // 04-12-2026), so it cannot say which side a portfolio cleared. If the same
  // portfolio also has a bid on the other side over any of our blocks, the
  // report's figure could be either, and it is not ours to split.
  if (side) {
    const want = side.startsWith('BUY') ? 'SELL' : 'BUY';
    const others = db.prepare(`
      SELECT b.id, bb.time_block FROM bids b
      JOIN bid_blocks bb ON bb.bid_id = b.id
      LEFT JOIN exchange_contracts c ON c.id = b.contract_id
      WHERE b.id <> ? AND b.product = ? AND b.delivery_date = ? AND c.portfolio_id = ?
        AND UPPER(COALESCE(b.bid_type, c.side, '')) LIKE ?
        AND b.status IN ('SUBMITTED','CLEARED','PARTIALLY_CLEARED')`)
      .all(bid.id ?? '', product, date, portfolio, `${want}%`);
    const mineBlocks = new Set(ours.flatMap((o) => o.periods));
    const clash = others.filter((o) => bidBlockPeriods(o.time_block, product).some((n) => mineBlocks.has(n)));
    if (clash.length) {
      return failed(`Portfolio ${portfolio} also has a ${want.toLowerCase()} bid over the same time (${[...new Set(clash.map((o) => o.time_block))].join(', ')}). The exchange's schedule report gives both sides as positive quantities, so it cannot be split between them; record the result by hand.`);
    }
  }

  // block number (1-96) -> what this portfolio cleared in it
  const cleared = new Map();
  for (const r of live.blocks) {
    const mine = r.portfolios.filter((p) => p.portfolio_id === portfolio);
    if (!mine.length) continue;
    const mw = mine.reduce((sum, p) => sum + p.mw, 0);
    for (const n of periodBlocks(r.from_period, r.to_period)) {
      const had = cleared.get(n);
      cleared.set(n, { mw: (had?.mw || 0) + mw, price: r.cleared_price_rs_per_kwh });
    }
  }

  const blocks = [];
  for (const { block, periods } of ours) {
    let mw = 0;
    let value = 0;
    for (const n of periods) {
      const hit = cleared.get(n);
      // No row is "cleared nothing" only once the final run is out. Without
      // one, it is a result we have not been given.
      if (!hit) {
        if (state.get(product === 'RTM' ? Math.ceil(n / 2) : null) === 'FINAL') continue;
        return failed(`The exchange has not published ${product} ${date} for ${block.time_block} yet. Publish info lists nothing for it.`);
      }
      // A sell is negative on a bid but positive in the schedule report (IEX,
      // 04-12-2026), so the report's quantity is read by size. Which side it
      // is comes from the bid; the other-side check above keeps that safe.
      mw += Math.abs(hit.mw);
      value += Math.abs(hit.mw) * hit.price;
    }
    const avg = mw / periods.length;
    if (avg > Number(block.quantum_mw) + 1e-6) {
      return failed(`Portfolio ${portfolio} cleared ${avg} MW in ${block.time_block}, more than this bid's ${block.quantum_mw} MW. The portfolio has another bid there, which the report does not separate; record the result by hand.`);
    }
    blocks.push({
      time_block: block.time_block,
      cleared_mw: avg,
      cleared_price_rs_per_kwh: mw > 0 ? value / mw : null,
    });
  }
  return {
    success: true,
    mode: writesMarketFacts(cfg) ? 'IEX' : 'IEX_UAT',
    blocks,
    portfolio_id: portfolio,
    warning: live.warning,
    message: 'Results pulled from the IEX schedule report.',
  };
}

/* ------------------------------------------------------------ bid placement */

/**
 * Whether this server may send bids, and to which environment.
 *
 * From the environment only, never a masters screen: placing an order spends a
 * member's money, so it is a decision taken on the server. IEX_ORDER_SUBMIT must
 * name the environment the connection points at (UAT or LIVE); a server set to
 * UAT whose IEX_ENVIRONMENT is later switched to LIVE sends nothing until the
 * flag is changed too. Unset or "off": bids are not sent.
 */
export function orderSubmitMode(cfg = getIexConfig()) {
  const want = String(process.env.IEX_ORDER_SUBMIT || 'off').trim().toUpperCase();
  if (!cfg.live) return { send: false, mode: 'STUB', note: stubNote(cfg) };
  if (want === 'OFF' || want === '') {
    return { send: false, mode: 'OFF', note: 'Sending bids through the IEX API is switched off on this server (IEX_ORDER_SUBMIT). Place the bid on the IEX trading portal; its result is synced as usual.' };
  }
  if (want !== cfg.environment) {
    return { send: false, mode: 'OFF', note: `IEX_ORDER_SUBMIT is ${want} but this server is connected to IEX ${cfg.environment}, so the bid was not sent. Both must name the same environment.` };
  }
  return { send: true, mode: cfg.environment };
}

/** Where a single bid is posted. DAM and GDAM take single bids on the OCF path (7-Dec). */
export const orderPath = (product) => `${productPath(product)}/api/v2/singlebid${product === 'DAM' || product === 'GDAM' ? '/ocf' : ''}`;

const periodId = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const near = (a, b) => Math.abs(a - b) < 1e-6;

/**
 * The price ladder for one block of a limit bid, in the exchange's scaled units.
 *
 * Our bid is one price and one quantity a block: a buy takes the quantity at
 * any price up to its limit, a sell offers it at any price from its limit up.
 * IEX reads a single bid as a curve joined point to point, which must run from
 * the bottom of the band to the top (UpperDPR) or it is refused, so:
 *   buy  q up to P, nothing from one rupee above:  (lo,q) (P,q) (P+1,0) (hi,0)
 *   sell nothing up to one rupee below P, q from P: (lo,0) (P-1,0) (P,-q) (hi,-q)
 * A limit at the edge of the band is the flat ladder that was placed on 7-Dec.
 * A sell quantity is negative on a bid (IEX documents).
 */
export function orderLadder(side, { mw, priceRsMwh, lowerDpr = 0, upperDpr, qtyDec = 1, priceDec = 1 }) {
  const q = Math.round(mw * qtyDec);
  const lo = Math.round(lowerDpr * priceDec);
  const hi = Math.round(upperDpr * priceDec);
  const p = Math.round(priceRsMwh * priceDec);
  const step = Math.max(1, Math.round(priceDec));
  const pts = [];
  if (side === 'B') {
    if (p >= hi) pts.push([lo, q], [hi, q]);
    else {
      pts.push([lo, q]);
      if (p > lo) pts.push([p, q]);
      pts.push([p + step, 0]);
      if (p + step < hi) pts.push([hi, 0]);
    }
  } else {
    if (p <= lo) pts.push([lo, -q], [hi, -q]);
    else {
      pts.push([lo, 0]);
      if (p - step > lo) pts.push([p - step, 0]);
      pts.push([p, -q]);
      if (p < hi) pts.push([hi, -q]);
    }
  }
  return pts.map(([Price, Quantity]) => ({ Price, Quantity }));
}

/**
 * Our bid's blocks as the exchange's 15-minute periods, each with its quantity
 * and Rs/MWh price, or the reasons it cannot be sent as it stands. Checks the
 * exchange's ticks (a quantity carries at most one decimal and a price none, in
 * Rs/MWh; IEX 01-12-2026) and the price band.
 */
export function orderPeriods(product, blocks, { lowerDpr = 0, upperDpr } = {}) {
  const errors = [];
  const out = new Map();
  for (const b of blocks || []) {
    const label = b.time_block;
    const periods = bidBlockPeriods(label, product);
    if (!periods.length) { errors.push(`${label}: not a time the exchange can be sent (use HH:MM-HH:MM)`); continue; }
    const mw = Number(b.quantum_mw);
    const rsMwh = Number(b.price_per_unit) * 1000;
    if (!(mw > 0)) { errors.push(`${label}: quantity must be above 0 MW`); continue; }
    if (!near(Math.round(mw * 10) / 10, mw)) errors.push(`${label}: ${mw} MW has more than one decimal, which IEX does not take`);
    if (!Number.isFinite(rsMwh) || rsMwh < 0) errors.push(`${label}: price is not a number`);
    else if (!near(Math.round(rsMwh), rsMwh)) errors.push(`${label}: Rs ${b.price_per_unit}/kWh is not a whole Rs/MWh (IEX prices carry no decimals)`);
    else if (upperDpr != null && (rsMwh < lowerDpr || rsMwh > upperDpr)) errors.push(`${label}: Rs ${Math.round(rsMwh)}/MWh is outside the exchange's band ${lowerDpr}-${upperDpr}`);
    for (const n of periods) {
      if (out.has(n)) errors.push(`${periodId((n - 1) * 15)}: in two of this bid's blocks`);
      out.set(n, { n, mw: Math.round(mw * 10) / 10, rsMwh: Math.round(rsMwh) });
    }
  }
  if (!out.size && !errors.length) errors.push('the bid has no blocks');
  return { periods: [...out.values()].sort((a, c) => a.n - c.n), errors };
}

/**
 * The POST body for one bid, per the four Front Office documents and as the
 * 7-Dec UAT bids were accepted: header, then one row per 15-minute period with
 * its own ladder. RTM groups the periods by half-hour session (12:00-12:30 is
 * session 25). GDAM carries the side and the category in the header.
 */
export function buildOrderBody(product, side, o) {
  const head = {
    DeliveryDate: o.epoch, AssetId: o.assetId, BidAreaId: String(o.portfolio).slice(0, 2).toUpperCase(),
    UserId: o.loginUserId, ParticipantId: o.participantId, PortfolioId: o.portfolio, InitiatedBy: o.loginUserId,
  };
  const rows = o.periods.map((p) => ({
    n: p.n,
    FromPeriodId: periodId((p.n - 1) * 15),
    ToPeriodId: periodId(p.n * 15),
    PQData: orderLadder(side, { mw: p.mw, priceRsMwh: p.rsMwh, lowerDpr: o.lowerDpr, upperDpr: o.upperDpr, qtyDec: o.qtyDec, priceDec: o.priceDec }),
  }));
  const strip = ({ n, ...r }) => r;
  if (product === 'RTM') {
    const bySession = new Map();
    for (const r of rows) {
      const sn = Math.ceil(r.n / 2);
      if (!bySession.has(sn)) bySession.set(sn, []);
      bySession.get(sn).push({ ...strip(r), BuySell: side });
    }
    return { ...head, BidDetails: [...bySession].map(([Session, SessionDetails]) => ({ Session, SessionDetails })) };
  }
  if (product === 'GDAM') {
    return {
      ...head, BuySell: side, Type: side === 'B' ? 'Renewable Purchase' : o.gdamSellType,
      BidDetails: rows.map((r) => ({ ...strip(r), OCFOpted: 'N', PremiumDiscountPrice: 0 })),
    };
  }
  if (product === 'DAM') {
    return { ...head, BidDetails: rows.map((r) => ({ ...strip(r), BuySell: side, OCFOpted: 'N', PremiumDiscountPrice: 0, MaxOCFQty: 0 })) };
  }
  return { ...head, BidDetails: rows.map((r) => ({ ...strip(r), BuySell: side })) }; // HPDAM
}

/**
 * The exchange's own word on what we just sent, from its single bid book.
 * "Request Submitted Successfully" only means IEX took the request; on 7-Dec a
 * bid was then Rejected (a closed RTM session, a portfolio not mapped, a ladder
 * short of the band) and the reason sat in the row's Error. Rows are ours when
 * they carry our portfolio and side and were entered after we sent (OrderEntryTime
 * is IST read as UTC seconds, like every IEX clock).
 */
export function readOrderBook(rows, { portfolio, side, sentAtIst, periods }) {
  const want = new Set(periods.map((n) => periodId((n - 1) * 15)));
  const mine = (rows || []).filter((r) => r?.PortfolioId === portfolio && r?.BuySell === side
    && Number(r?.OrderEntryTime ?? r?.OrderTime ?? 0) >= sentAtIst - 5
    && (!r?.FromPeriodId || want.has(r.FromPeriodId)));
  const orders = mine.map((r) => ({
    order_id: r.OrderId ?? null,
    period: r.FromPeriodId && r.ToPeriodId ? `${r.FromPeriodId}-${r.ToPeriodId}` : null,
    status: String(r.OrderStatus ?? r.Status ?? '').trim() || null,
    error: r.Error ? String(r.Error).trim() : null,
  }));
  const refused = orders.filter((x) => /reject|cancel/i.test(x.status || ''));
  return {
    orders,
    all_refused: orders.length > 0 && refused.length === orders.length,
    refused,
    reasons: [...new Set(refused.map((x) => x.error).filter(Boolean))],
  };
}

async function iexPost(cfg, product, path, body) {
  if (cfg.tokenExpired && cfg.enforceTokenExpiry) {
    throw new Error(`IEX token expired at ${cfg.tokenExpiresAtIso} — bid not sent (iex_enforce_token_expiry is on).`);
  }
  const base = cfg.baseUrlFor(product);
  if (!base) throw new Error(`No IEX host is configured for ${product} in ${cfg.environment}.`);
  const timeoutMs = requestTimeoutMs();
  await awaitRequestSlot();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp;
  try {
    resp = await fetch(`${base.replace(/\/$/, '')}/${path}`, {
      method: 'POST', headers: iexHeaders(cfg), body: JSON.stringify(body), signal: controller.signal, redirect: 'error',
    });
  } catch (err) {
    // A timeout is not a refusal: the exchange may hold the bid. Say so.
    if (err?.name === 'AbortError') throw new Error(`IEX did not answer within ${timeoutMs / 1000}s. The bid may or may not be with the exchange: check its bid book under IEX Integration before sending again.`);
    throw new Error(`Could not reach IEX: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
  const text = await resp.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  return { status: resp.status, ok: resp.ok, data, text };
}

const orderSleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Submit a bid to the exchange.
 *
 * Without a live connection it records a stub receipt, as before, so the
 * internal workflow can be exercised. With one, it sends only when
 * orderSubmitMode() allows, and only what the exchange can take as it is: a
 * DAM, GDAM, HPDAM or RTM single bid on an IEX contract whose portfolio IEX
 * maps to us, for a delivery date the exchange has open, every block a whole
 * quarter-hour at the exchange's ticks and inside its band. Anything else is
 * refused before a byte is sent.
 *
 * Returns { success, mode: 'STUB'|'UAT'|'LIVE', receiptRef, message, orders,
 * warnings } or { success: false, mode, message, reasons } when the exchange
 * refused it. Throws when it was not sent.
 */
export async function placeOrder(bid) {
  const cfg = getIexConfig();
  const gate = orderSubmitMode(cfg);
  if (gate.mode === 'STUB') {
    return {
      success: true,
      mode: 'STUB',
      receiptRef: `IEX-STUB-${bid.id}-${Date.now()}`,
      message: `Recorded as submitted without contacting the exchange. ${gate.note}`,
    };
  }
  if (!gate.send) throw new Error(gate.note);

  const product = String(bid.product || '').toUpperCase();
  if (String(bid.exchange || 'IEX').toUpperCase() !== 'IEX') throw new Error(`This bid is for ${bid.exchange}; only IEX bids are sent through this connection.`);
  if (!PRODUCT_PATH[product]) throw new Error(`IEX takes ${SUPPORTED_PRODUCTS.join(', ')} bids through its API; ${product} has no Front Office API. Place it on the IEX portal.`);

  const contract = bid.contract_id
    ? db.prepare('SELECT portfolio_id, side FROM exchange_contracts WHERE id = ?').get(bid.contract_id)
    : null;
  const portfolio = String(contract?.portfolio_id || '').trim();
  if (!portfolio) throw new Error('This bid is not filed under an exchange contract with a portfolio, so it cannot be sent. Link it to its contract first.');
  const sideWord = String(bid.bid_type || contract?.side || '').toUpperCase();
  const side = sideWord.startsWith('BUY') ? 'B' : sideWord.startsWith('SELL') ? 'S' : null;
  if (!side) throw new Error('This bid does not say whether it is a buy or a sell, so it cannot be sent.');

  const known = await getPortfolioIds(product);
  if (!known.includes(portfolio)) throw new Error(`IEX does not map portfolio ${portfolio} to us for ${product} (it lists ${known.join(', ') || 'none'}). Correct the exchange contract.`);

  const dec = await getDecimals(product);
  if (dec.upperDpr == null) throw new Error(`The ${product} Asset Master gives no upper price (UpperDPR), so a ladder the exchange accepts cannot be built.`);
  const lowerDpr = dec.lowerDpr ?? 0;
  const { periods, errors } = orderPeriods(product, bid.blocks, { lowerDpr, upperDpr: dec.upperDpr });
  if (errors.length) throw new Error(`Not sent. ${errors.join('; ')}.`);

  const date = await resolveDeliveryDate(product, bid.delivery_date);
  if (date.source !== 'EXCHANGE') throw new Error(`Not sent. ${date.warning || `IEX does not have ${bid.delivery_date} open for ${product}.`}`);

  const body = buildOrderBody(product, side, {
    epoch: date.epoch, assetId: dec.assetId || 'INDIA', portfolio, loginUserId: cfg.loginUserId, participantId: cfg.participantId,
    periods, lowerDpr, upperDpr: dec.upperDpr, qtyDec: dec.orderQty, priceDec: dec.orderPrice,
    gdamSellType: String(envOrParam('IEX_GDAM_SELL_TYPE', 'iex_gdam_sell_type', 'Hydro')),
  });

  const sentAtIst = Math.floor(Date.now() / 1000) + 19800;
  const res = await iexPost(cfg, product, orderPath(product), body);
  const said = res.data && typeof res.data === 'object' ? res.data : null;
  const refusal = asRefusal(res.data);
  if (!res.ok || refusal || !said || String(said.Status || '').toLowerCase() !== 'success') {
    const why = refusal || said?.StatusMessage || said?.Message || (res.ok ? res.text.slice(0, 200) : describeHttpError(res.status, res.text));
    return { success: false, mode: gate.mode, message: `IEX refused the bid: ${why}`, reasons: [why] };
  }
  const receiptRef = said.TransactionId ? String(said.TransactionId) : `IEX-${gate.mode}-${bid.id}-${Date.now()}`;

  // Then read what the exchange made of it.
  const delay = Number(process.env.IEX_ORDER_BOOK_DELAY_MS ?? 1500);
  if (delay > 0) await orderSleep(delay);
  let book = null;
  let bookNote = null;
  try {
    const { rows } = await readBook('singlebid', product, bid.delivery_date, ['SingleBidDetails', 'RTMSingleBidDetails']);
    book = readOrderBook(rows, { portfolio, side, sentAtIst, periods: periods.map((p) => p.n) });
  } catch (err) {
    bookNote = `The bid book could not be read just now (${err.message}); check it under IEX Integration.`;
  }
  if (book?.all_refused) {
    return {
      success: false, mode: gate.mode, receiptRef, orders: book.orders, reasons: book.reasons,
      message: `IEX took the request (${receiptRef}) and then rejected the bid: ${book.reasons.join('; ') || 'no reason given; read it on the trade portal'}.`,
    };
  }
  const warnings = [];
  if (bookNote) warnings.push(bookNote);
  else if (!book.orders.length) warnings.push('The bid book shows nothing for it yet; check it under IEX Integration in a minute.');
  if (book?.refused.length) warnings.push(`IEX rejected ${book.refused.map((x) => x.period).filter(Boolean).join(', ')}: ${book.reasons.join('; ') || 'no reason given'}. The rest stands.`);
  const statuses = book ? [...new Set(book.orders.map((x) => x.status).filter(Boolean))].join(', ') : '';
  return {
    success: true, mode: gate.mode, receiptRef, orders: book?.orders || [], warnings,
    message: `Sent to IEX ${gate.mode === 'UAT' ? 'UAT (test market)' : ''}`.trim() + ` as ${receiptRef}${statuses ? `; the bid book shows ${statuses}` : ''}.`,
  };
}

const periodMinutes = (id) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(id ?? '').trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v <= 1440 ? v : null;
};

/**
 * The 15-minute blocks (1–96) a PQ period covers, from its FromPeriodId and
 * ToPeriodId ("18:00" → "18:15"). A period ending at "00:00" closes the day. A
 * period wider than one block is spread over every block in it at its price,
 * so a day's shape is never missing the part a period did not name one by one.
 */
export function periodBlocks(from, to) {
  const a = periodMinutes(from);
  let b = periodMinutes(to);
  if (a == null || b == null) return [];
  if (b <= a) b = 1440;
  if (a % 15 || b % 15) return [];
  const out = [];
  for (let m = a; m < b; m += 15) out.push(m / 15 + 1);
  return out;
}

const blockStart = (block) => {
  const mins = (block - 1) * 15;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
};

/**
 * Land a delivery date's clearing prices in market_rates, one row per block, so
 * analytics and price forecasting run on the exchange's own curve. It used to
 * keep one row with the plain mean of the periods — which lost the intraday
 * shape a block-wise forecast needs, and weighted a 2 a.m. block the same as the
 * evening peak. Re-running a date replaces everything held for it.
 *
 * The pqresults feed is IEX's, so what it writes is IEX's too.
 */
export async function syncMarketRates(product, deliveryDate) {
  const exchange = 'IEX';
  const res = await fetchMarketPq(product, deliveryDate);
  if (!res.ok) return { ok: false, error: res.error, mode: res.mode };
  if (res.periods && !writesMarketFacts()) {
    return {
      ok: true, mode: 'IEX_UAT', rows_written: 0, periods: res.periods.length,
      note: `Connected to IEX UAT: ${res.periods.length} period(s) read and none kept. Test prices are not market prices.`,
    };
  }
  if (!res.periods) return { ok: true, mode: 'STUB', rows_written: 0, note: res.note };

  const blocks = new Map();
  for (const p of res.periods) {
    if (!Number.isFinite(p.mcp_rs_per_kwh)) continue;
    for (const b of periodBlocks(p.from_period, p.to_period)) {
      blocks.set(b, { price: p.mcp_rs_per_kwh, volume: Number.isFinite(p.sell_mw) ? p.sell_mw : null });
    }
  }
  if (!blocks.size) return { ok: true, mode: res.mode, rows_written: 0, note: 'No priced periods returned.' };

  const { newId } = await import('../util.js');
  const round4 = (v) => Math.round(v * 10000) / 10000;
  db.transaction(() => {
    db.prepare('DELETE FROM market_rates WHERE exchange = ? AND product = ? AND rate_date = ?')
      .run(exchange, product, deliveryDate);
    const insert = db.prepare(`
      INSERT INTO market_rates (id, exchange, product, rate_date, time_block, mcp_rate, volume_mw, data_source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'IEX_API')
    `);
    for (const [b, v] of [...blocks.entries()].sort((x, y) => x[0] - y[0])) {
      insert.run(newId('MKT'), exchange, product, deliveryDate, blockStart(b), round4(v.price), v.volume == null ? null : round4(v.volume));
    }
  })();

  const prices = [...blocks.values()];
  const volume = prices.reduce((a, v) => a + (v.volume > 0 ? v.volume : 0), 0);
  const avg = volume > 0
    ? prices.reduce((a, v) => a + v.price * (v.volume > 0 ? v.volume : 0), 0) / volume
    : prices.reduce((a, v) => a + v.price, 0) / prices.length;
  return {
    ok: true,
    mode: res.mode,
    rows_written: blocks.size,
    periods: res.periods.length,
    avg_rs_per_kwh: Math.round(avg * 100) / 100,
    warning: res.warning,
  };
}
