#!/usr/bin/env node
/**
 * IEX Alpha (UAT) test bids through the Front Office API: run this ON the
 * whitelisted server (49.50.97.173), beside iex-window.mjs.
 *
 *   node iex-order.mjs                 shows the bids it would place, sends nothing
 *   node iex-order.mjs --send          places them
 *
 * UAT only. There is no flag for LIVE: the tool refuses unless IEX_ENVIRONMENT
 * is UAT, and every host it posts to is an alpha* host.
 *
 * For each segment it places two single bids at the minimum quantity, a buy
 * from the E1 portfolio and a sell from the other (N1) portfolio, over the same blocks,
 * priced across the whole band so that they match:
 *   buy   0.1 MW at any price up to the cap     (Price 0 .. cap, +qty)
 *   sell  0.1 MW at any price from 0            (Price 0 .. cap, -qty)
 *
 *   --only=RTM,DAM,GDAM,HPDAM   segments (default all four)
 *   --mw=0.1                    quantity per block
 *   --from=12:00 --to=14:00     blocks (RTM: today's sessions 25-28; others: tomorrow)
 *   --cap=<Rs/MWh>              top of the price ladder; default the segment's UpperDPR
 *                               (IEX rejects a curve that stops short of it: HPDAM 20000)
 *   --buy=<portfolio> --sell=<portfolio>   default: the E1… portfolio, and the other one (N1… in UAT)
 *   --gdam-sell-type=Hydro      GDAM sell category: Solar, Non-Solar or Hydro
 *   --side=B or --side=S        only the buy or only the sell (to resend one side)
 *   --env=<path>                as for iex-window.mjs
 *
 * Every block is checked against the segment's Product Master first: a block
 * the exchange does not list as active, or an RTM session that differs from
 * the one the master gives, stops that segment before anything is sent.
 *
 * Quantities and prices are sent scaled by the Asset Master's OrderQtyDecimal
 * and OrderPriceDecimal (IEX: 10.0 MW at decimal 10 is sent as 100). The token
 * is never printed or saved. Every request and answer goes to iex-order-*.json.
 */
import { writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOSTS, bookPath, datesIn, areasIn, isoOf, parseArgs, readEnv, describe } from './iex-window.mjs';

const SEGMENTS = ['RTM', 'DAM', 'GDAM', 'HPDAM'];
const istDate = (plusDays = 0) => new Date(Date.now() + 19800000 + plusDays * 86400000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 15-minute periods from..to, as IEX writes them: "12:00".."12:15", last "24:00". */
export function periods(from, to) {
  const min = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  const hhmm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const a = min(from); const b = min(to);
  if (!(a >= 0 && b <= 1440 && b > a && a % 15 === 0 && b % 15 === 0)) throw new Error(`Blocks ${from}-${to} must be whole quarter-hours, from before to`);
  const out = [];
  for (let t = a; t < b; t += 15) out.push({ FromPeriodId: hhmm(t), ToPeriodId: hhmm(t + 15) });
  return out;
}

/**
 * Checks our blocks against the Product Master and returns the asset and the
 * RTM session of each, or a reason to stop. Rows count only when active.
 */
export function matchProducts(rows, blocks, assetIds) {
  const active = (rows || []).filter((r) => Number(r?.OperationStatus ?? 1) === 1);
  const sessions = {};
  let assetId = null;
  const missing = [];
  for (const b of blocks) {
    const hit = active.find((r) => r.FromPeriodId === b.FromPeriodId && r.ToPeriodId === b.ToPeriodId && (!assetIds.length || assetIds.includes(r.AssetId)));
    if (!hit) { missing.push(`${b.FromPeriodId}-${b.ToPeriodId}`); continue; }
    if (assetId && hit.AssetId !== assetId) return { error: `blocks belong to two assets (${assetId}, ${hit.AssetId})` };
    assetId = hit.AssetId;
    if (hit.SessionId != null) sessions[b.FromPeriodId] = Number(hit.SessionId);
  }
  if (missing.length) {
    const sample = active.slice(0, 4).map((r) => `${r.FromPeriodId}-${r.ToPeriodId}${r.SessionId != null ? ` s${r.SessionId}` : ''}`).join(', ');
    return { error: `the Product Master has no active ${missing.join(', ')} (it lists e.g. ${sample || 'nothing'})` };
  }
  return { assetId, sessions };
}

/** The price ladder for one side, scaled for the API. */
export function ladder(side, { mw, cap, qtyDec, priceDec }) {
  const q = Math.round(mw * qtyDec) * (side === 'B' ? 1 : -1);
  return [{ Price: 0, Quantity: q }, { Price: Math.round(cap * priceDec), Quantity: q }];
}

/** The POST body for one segment and side, per the four FO documents. */
export function orderBody(product, side, o) {
  const head = {
    DeliveryDate: o.epoch, AssetId: o.assetId, BidAreaId: o.portfolio.slice(0, 2).toUpperCase(),
    UserId: o.loginUserId, ParticipantId: o.participantId, PortfolioId: o.portfolio, InitiatedBy: o.loginUserId,
  };
  const pq = ladder(side, o);
  const blocks = periods(o.from, o.to);
  if (product === 'RTM') {
    // RTM groups blocks by half-hour session: 12:00-12:15 and 12:15-12:30 are session 25.
    const bySession = new Map();
    for (const p of blocks) {
      const [h, m] = p.FromPeriodId.split(':').map(Number);
      const own = Math.floor((h * 60 + m) / 30) + 1;
      const s = o.sessions?.[p.FromPeriodId] ?? own;
      if (s !== own) throw new Error(`RTM ${p.FromPeriodId}: the Product Master says session ${s}, we expected ${own}`);
      if (!bySession.has(s)) bySession.set(s, []);
      bySession.get(s).push({ ...p, BuySell: side, PQData: pq });
    }
    return { ...head, BidDetails: [...bySession].map(([Session, SessionDetails]) => ({ Session, SessionDetails })) };
  }
  if (product === 'GDAM') {
    return {
      ...head, BuySell: side, Type: side === 'B' ? 'Renewable Purchase' : o.gdamSellType,
      BidDetails: blocks.map((p) => ({ ...p, OCFOpted: 'N', PremiumDiscountPrice: 0, PQData: pq })),
    };
  }
  if (product === 'DAM') {
    return { ...head, BidDetails: blocks.map((p) => ({ ...p, BuySell: side, OCFOpted: 'N', PremiumDiscountPrice: 0, MaxOCFQty: 0, PQData: pq })) };
  }
  return { ...head, BidDetails: blocks.map((p) => ({ ...p, BuySell: side, PQData: pq })) }; // HPDAM
}

/** Where the entry goes: DAM and GDAM take single bids only on the OCF path. */
// "Request Submitted Successfully" only means IEX took the request: a bid can still
// be Rejected or Cancelled straight after (7-Dec: every sell and the HPDAM buy were).
// So say what the bid book holds, by portfolio, status and reason.
export function bookStatus(body) {
  const rows = [];
  (function walk(x) {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      const keys = Object.keys(x);
      if (keys.some((k) => /status/i.test(k)) && keys.some((k) => /portfolio/i.test(k))) rows.push(x);
      else Object.values(x).forEach(walk);
    }
  })(body);
  const pick = (r, re) => { const k = Object.keys(r).find((key) => re.test(key)); return k ? String(r[k] ?? '').trim() : ''; };
  const count = new Map();
  for (const r of rows) {
    const key = [pick(r, /^portfolio_?id$/i) || pick(r, /portfolio/i), pick(r, /status/i), (pick(r, /reject|reason/i) || pick(r, /^error$/i))].filter(Boolean).join(' | ');
    count.set(key, (count.get(key) || 0) + 1);
  }
  if (!rows.length) return ['bid book: no rows read; check it on the trade portal'];
  return [...count].map(([k, n]) => `${n} x ${k}`);
}

export const entryPath = (product) => `${product.toLowerCase()}/api/v2/singlebid${product === 'DAM' || product === 'GDAM' ? '/ocf' : ''}`;

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const env = readEnv(flags);
  const environment = (env.get('IEX_ENVIRONMENT') || 'UAT').toUpperCase();
  if (environment !== 'UAT') throw new Error(`IEX_ENVIRONMENT is ${environment}. This tool places test bids on UAT only.`);
  const token = env.get('IEX_API_TOKEN');
  const loginUserId = env.get('IEX_LOGIN_USER_ID');
  const participantId = env.get('IEX_PARTICIPANT_ID');
  const missing = [['IEX_API_TOKEN', token], ['IEX_LOGIN_USER_ID', loginUserId], ['IEX_PARTICIPANT_ID', participantId]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Missing ${missing.join(', ')}. Set them for this window: $env:IEX_API_TOKEN = "..."`);
  const send = !!flags.send;
  const only = flags.only ? String(flags.only).toUpperCase().split(',') : SEGMENTS;
  const bad = only.filter((p) => !SEGMENTS.includes(p));
  if (bad.length) throw new Error(`Unknown segment ${bad.join(', ')}`);
  const mw = Number(flags.mw ?? 0.1);
  if (!(mw > 0) || Math.round(mw * 10) !== mw * 10) throw new Error('--mw must be positive, with at most one decimal');
  const capFlag = flags.cap === undefined ? null : Number(flags.cap);
  if (capFlag !== null && (!(capFlag > 0) || !Number.isInteger(capFlag))) throw new Error('--cap is whole Rs/MWh');
  const from = String(flags.from || '12:00'); const to = String(flags.to || '14:00');
  periods(from, to);
  const gdamSellType = String(flags['gdam-sell-type'] || 'Hydro');
  if (!['Solar', 'Non-Solar', 'Hydro'].includes(gdamSellType)) throw new Error('--gdam-sell-type is Solar, Non-Solar or Hydro');
  const sides = flags.side ? [String(flags.side).toUpperCase()] : ['B', 'S'];
  if (!sides.every((x) => x === 'B' || x === 'S')) throw new Error('--side is B or S');

  let last = 0;
  const log = [];
  const call = async (product, name, path, body) => {
    const host = HOSTS.UAT[product];
    if (!/^https:\/\/alpha/.test(host)) throw new Error(`Refusing a non-alpha host ${host}`);
    const wait = last + 500 - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const entry = { product, name, path, method: body ? 'POST' : 'GET', request: body ?? null, at: new Date().toISOString(), status: null, body: null };
    let raw = '';
    try {
      const resp = await fetch(host + path, {
        method: entry.method,
        headers: { Authorization: `Bearer ${token}`, UserId: loginUserId, ParticipantId: participantId, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(40000),
        redirect: 'error',
      });
      entry.status = resp.status;
      raw = await resp.text();
      try { entry.body = JSON.parse(raw); } catch { entry.text = raw.slice(0, 2000); }
    } catch (err) { raw = err.message; entry.error = err.message; }
    log.push(entry);
    const said = entry.body && typeof entry.body === 'object' && 'Status' in entry.body
      ? `${entry.body.Status}: ${entry.body.StatusMessage ?? ''} ${entry.body.TransactionId ? `(Txn ${entry.body.TransactionId})` : ''}`
      : describe(entry.status, entry.body, raw);
    console.log(`  ${product.padEnd(5)} ${name.padEnd(30)} ${said}`);
    return entry;
  };

  console.log(`${send ? 'SENDING' : 'DRY RUN (add --send to place)'}: UAT, ${mw} MW per block, ${from}-${to}, ladder 0..${capFlag ?? 'UpperDPR'} Rs/MWh`);
  for (const product of only) {
    const seg = product.toLowerCase();
    const who = `${loginUserId},${participantId}`;
    const assets = (await call(product, 'assets', `${seg}/api/v2/master/assets/${who}`)).body?.AssetDetails || [];
    if (!assets.length) { console.log(`  ${product}: no asset in the Asset Master, skipped`); continue; }
    const prodPath = `${seg}/api/v2/${product === 'RTM' ? 'products' : 'master/products'}/${who}`;
    const pm = await call(product, `products (${prodPath.split('/').slice(0, 4).join('/')})`, prodPath);
    const products = pm.body?.ProductDetails || [];
    let match;
    if (pm.status !== 200 || !products.length) {
      // The master could not be read: go on with our own blocks and sessions
      // (12:00 = session 25, as IEX confirmed). IEX refuses a wrong one by message.
      console.log(`        Product Master not readable here; using our own blocks and sessions`);
      match = { assetId: assets[0].AssetId, sessions: {} };
    } else {
      match = matchProducts(products, periods(from, to), assets.map((a) => a.AssetId));
      if (match.error) { console.log(`  ${product}: ${match.error}. Skipped, nothing sent`); continue; }
    }
    const asset = assets.find((a) => a.AssetId === match.assetId) || assets[0];
    const qtyDec = Number(asset.OrderQtyDecimal) || 1; const priceDec = Number(asset.OrderPriceDecimal) || 1;
    console.log(`        asset ${asset.AssetId}, qty x${qtyDec}, price x${priceDec}, QtyTick ${asset.QtyTick ?? '?'}, DPR ${asset.LowerDPR ?? '?'}..${asset.UpperDPR ?? '?'}`);
    const cap = capFlag ?? (Number(asset.UpperDPR) || (product === 'HPDAM' ? 20000 : 10000));
    const { portfolios } = areasIn((await call(product, 'portfolio mapping', `${seg}/api/v2/master/userportfoliomapping/${who}`)).body);
    const buy = String(flags.buy || portfolios.find((p) => /^E1/i.test(p)) || '');
    const sell = String(flags.sell || portfolios.find((p) => p !== (flags.buy || portfolios.find((q) => /^E1/i.test(q)))) || '');
    if (!buy || !sell) { console.log(`  ${product}: portfolios ${portfolios.join(', ') || 'none'}; pass --buy and --sell. Skipped`); continue; }
    const wantIso = product === 'RTM' ? istDate(0) : istDate(1);
    const epoch = datesIn((await call(product, 'deliverydates', `${seg}/api/v2/deliverydates/${who}`)).body).find((e) => isoOf(e) === wantIso);
    if (!epoch) { console.log(`  ${product}: IEX does not list delivery ${wantIso} now (closed or not open yet). Skipped`); continue; }
    for (const [side, portfolio] of [['B', buy], ['S', sell]].filter(([x]) => sides.includes(x))) {
      let body;
      try {
        body = orderBody(product, side, { epoch, assetId: asset.AssetId, portfolio, loginUserId, participantId, mw, cap, qtyDec, priceDec, from, to, gdamSellType, sessions: match.sessions });
      } catch (err) { console.log(`  ${product}: ${err.message}. Skipped, nothing sent`); break; }
      if (!send) {
        log.push({ product, name: `would post ${side}`, path: entryPath(product), request: body });
        console.log(`  ${product.padEnd(5)} would ${side === 'B' ? 'BUY ' : 'SELL'} ${portfolio} for ${wantIso}: ${body.BidDetails.length} rows to ${entryPath(product)}`);
        continue;
      }
      await call(product, `${side === 'B' ? 'buy' : 'sell'} ${portfolio}`, entryPath(product), body);
    }
    if (send) {
      const book = await call(product, `single bid book ${wantIso}`, bookPath('singlebid', product, { loginUserId, participantId, epoch }));
      for (const line of bookStatus(book.body)) console.log(`        ${line}`);
    }
  }
  const file = join(resolve('.'), `iex-order-uat-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ environment, sent: send, participantId, calls: log }, null, 1), { mode: 0o600 });
  console.log(`Saved to ${file}`);
}

// Compared case-blind: on Windows the drive letter can differ in case, and a
// silent mismatch would make the script exit having done nothing.
if (process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
