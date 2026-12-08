#!/usr/bin/env node
/**
 * IEX capture tool: run this ON the whitelisted server (49.50.97.173).
 *
 *   node iex-window.mjs                  one capture of everything, all four segments and REC
 *   node iex-window.mjs --watch=5        again every 5 minutes, until Ctrl-C
 *
 * Alpha clears only when IEX run it by hand, so a cleared session is rare. This
 * keeps every answer exactly as the exchange sent it, so that a parser found to
 * be wrong later can be corrected against the real bytes, without asking IEX for
 * another window.
 *
 * Standalone: no npm packages, no database, no platform code. GETs only. It
 * places, changes and cancels nothing. The token is never printed and never
 * written; header values are not in the capture.
 *
 *   --env=<path>      read IEX_* from this .env (else ./.env, ./backend/.env, ../backend/.env)
 *   --date=<YYYY-MM-DD>  read this delivery date too, in every segment
 *   --only=RTM,DAM    only these (DAM, GDAM, HPDAM, RTM, REC)
 *   --watch=<min>     repeat; masters are read on the first pass only
 *   --out=<folder>    where captures go (default: this folder)
 *   --live            allow IEX_ENVIRONMENT=LIVE; otherwise the tool refuses
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

// The same hosts and paths as backend/src/services/iexService.js.
// backend/tests/iexWindowTool.test.js fails if the two copies drift apart.
export const HOSTS = {
  UAT: {
    DAM: 'https://alphaidamapi.iexindia.com/', GDAM: 'https://alphaidamapi.iexindia.com/',
    HPDAM: 'https://alphahpdamapi.iexindia.com/', RTM: 'https://alphartmapi.iexindia.com/',
    REC: 'https://alpharecapi.iexindia.com/',
  },
  LIVE: {
    DAM: 'https://idamapi.iexindia.com/', GDAM: 'https://idamapi.iexindia.com/',
    HPDAM: 'https://hpdamapi.iexindia.com/', RTM: 'https://rtmapi.iexindia.com/',
    REC: 'https://recapi.iexindia.com/',
  },
};

export function bookPath(kind, product, { loginUserId, participantId, epoch }) {
  const rtm = product === 'RTM';
  const type = product === 'GDAM' ? ['ALL'] : [];
  const session = rtm ? [0] : [];
  const tail = {
    singlebid: [...session, 'ALL', 'ALL', 'ALL', ...type, 0, 0, 0, 0],
    blockbid: rtm
      ? [0, 'ALL', 'ALL', 'ALL', 0, 'ALL', 'N', 0, 0]
      : ['ALL', 'ALL', 0, 'ALL', 'ALL', ...type, 'N', 0, 0, 0],
    trades: [...session, 'ALL', 'ALL', 0, 'ALL', ...type, 0, 0, 0, 0],
  }[kind];
  return `${product.toLowerCase()}/api/v2/${kind}/${[loginUserId, participantId, epoch, 'ALL', 'ALL', ...tail].join(',')}`;
}

export const isoOf = (epoch) => (Number(epoch) > 0 ? new Date(Number(epoch) * 1000).toISOString().slice(0, 10) : null);
const epochOf = (iso) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

/** Delivery dates in either shape IEX sends: a list (RTM) or one bare object (the rest). */
export function datesIn(body) {
  const rows = Array.isArray(body) ? body : body?.DeliveryDates || (body?.DeliveryDate != null ? [body] : []);
  return rows.map((r) => Number(r.DeliveryDate)).filter((n) => n > 0);
}

/** Our portfolios, then the bid areas their first two characters name. */
export function areasIn(body) {
  const ids = (body?.MappingDetails || []).flatMap((m) => m?.PortfoliosDetails || m?.PortfolioDetails || [])
    .map((p) => p?.PortfolioId ?? p?.UserId).filter(Boolean).map(String);
  return { portfolios: [...new Set(ids)], areas: [...new Set(ids.map((i) => i.slice(0, 2).toUpperCase()))] };
}

/** One line on what came back: rows, a refusal, or the error. */
export function describe(status, body, raw) {
  if (status == null) return `no answer: ${raw}`;
  if (status !== 200) return `HTTP ${status} ${String(raw).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)}`;
  if (typeof body === 'string') return `REFUSED: "${body}"`;
  if (body == null) return 'not JSON';
  const lists = Object.entries(body).filter(([, v]) => Array.isArray(v));
  return lists.length ? lists.map(([k, v]) => `${k}: ${v.length}`).join(', ') : `object: ${Object.keys(body).slice(0, 5).join(', ')}`;
}

export function parseArgs(argv) {
  const flags = {};
  for (const a of argv) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(a);
    if (!m) throw new Error(`Unknown argument ${a}`);
    flags[m[1]] = m[2] ?? true;
  }
  return flags;
}

export function readEnv(flags) {
  const found = (flags.env ? [String(flags.env)] : ['.env', 'backend/.env', '../backend/.env']).map((p) => resolve(p)).find(existsSync);
  const file = {};
  if (found) {
    for (const line of readFileSync(found, 'utf8').split(/\r?\n/)) {
      const m = /^\s*(IEX_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) file[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  }
  return { path: found, get: (k) => process.env[k] || file[k] || '' };
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const env = readEnv(flags);
  const environment = (env.get('IEX_ENVIRONMENT') || 'UAT').toUpperCase();
  const token = env.get('IEX_API_TOKEN');
  const loginUserId = env.get('IEX_LOGIN_USER_ID');
  const participantId = env.get('IEX_PARTICIPANT_ID');
  console.log(`Settings: ${env.path || 'no .env found; the process environment only'}`);
  const missing = [['IEX_API_TOKEN', token], ['IEX_LOGIN_USER_ID', loginUserId], ['IEX_PARTICIPANT_ID', participantId]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Missing ${missing.join(', ')}. If the platform keeps them in Masters, set them for this window: $env:IEX_API_TOKEN = "..."`);
  if (!HOSTS[environment]) throw new Error(`IEX_ENVIRONMENT is ${environment}; it must be UAT or LIVE.`);
  if (environment === 'LIVE' && !flags.live) throw new Error('IEX_ENVIRONMENT is LIVE. Add --live if production is really what you mean to read.');
  if (flags.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(flags.date))) throw new Error('--date must be YYYY-MM-DD');
  const watch = flags.watch ? Number(flags.watch) : 0;
  if (flags.watch && !(watch >= 1)) throw new Error('--watch is in minutes, at least 1');
  const only = flags.only ? String(flags.only).toUpperCase().split(',') : ['DAM', 'GDAM', 'HPDAM', 'RTM', 'REC'];
  const out = resolve(String(flags.out || '.'));
  mkdirSync(out, { recursive: true });

  let last = 0;
  const call = async (log, product, name, path, userHeader = 'UserId') => {
    // IEX allow four a second for the member, and the platform on this server
    // spends from the same four. Two a second leaves it room.
    const wait = last + 500 - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const entry = { product, name, path, at: new Date().toISOString(), status: null, body: null };
    let raw = '';
    try {
      const resp = await fetch(HOSTS[environment][product] + path, {
        headers: { Authorization: `Bearer ${token}`, [userHeader]: loginUserId, ParticipantId: participantId, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(40000),
        redirect: 'error', // the token goes to IEX's host and nowhere it points
      });
      entry.status = resp.status;
      raw = await resp.text();
      try { entry.body = JSON.parse(raw); } catch { entry.text = raw.slice(0, 2000); }
    } catch (err) { raw = err.message; entry.error = err.message; }
    log.push(entry);
    console.log(`  ${product.padEnd(5)} ${name.padEnd(34)} ${describe(entry.status, entry.body, raw)}`);
    return entry;
  };

  const areasOf = {};
  for (let pass = 1; ; pass += 1) {
    const log = [];
    const started = new Date();
    console.log(`\nPass ${pass}, ${environment}, ${new Date(started.getTime() + 19800000).toISOString().slice(0, 19).replace('T', ' ')} IST`);
    for (const product of only.filter((p) => p !== 'REC')) {
      const seg = product.toLowerCase();
      const who = `${loginUserId},${participantId}`;
      const get = (name, p = name) => call(log, product, name, `${seg}/api/v2/${p}/${who}`);
      if (pass === 1) {
        await get('businessconfig');
        await get('assets', 'master/assets');
        await get('products', product === 'RTM' ? 'products' : 'master/products'); // RTM has no master/ here
      }
      // Retried on every pass until it answers: without our areas there is no
      // schedule report, and that is the thing this window is for.
      if (!areasOf[product]?.areas.length) {
        areasOf[product] = areasIn((await get('portfolio mapping', 'master/userportfoliomapping')).body);
        console.log(`        portfolios ${areasOf[product].portfolios.join(', ') || 'none'}`);
      }
      await get('markettimedetails');
      await get('publishinfo', product === 'RTM' ? 'getpublishinfo' : 'publishinfo');
      const listed = datesIn((await get('deliverydates')).body);
      // RTM lists yesterday, today and tomorrow; today is the one being traded.
      const wanted = product === 'RTM' ? listed.filter((e) => isoOf(e) === istToday()) : listed;
      if (flags.date) wanted.push(epochOf(flags.date));
      for (const epoch of [...new Set(wanted)]) {
        const d = isoOf(epoch);
        await call(log, product, `pqresults ${d}`, `${seg}/api/v2/pqresults/${who},${epoch}`);
        for (const area of areasOf[product].areas) {
          await call(log, product, `schedule ${d} ${area}`, `${seg}/api/v2/portfolioschedulereport/${who},${epoch},${area},ALL`);
        }
        for (const kind of ['singlebid', 'blockbid', 'trades']) {
          await call(log, product, `${kind} ${d}`, bookPath(kind, product, { loginUserId, participantId, epoch }));
        }
      }
    }
    if (pass === 1 && only.includes('REC')) {
      // IEX say UserId on every call; the REC document says LoginUserId. Ask both.
      const who = `${loginUserId},${participantId}`;
      const named = {};
      for (const header of ['LoginUserId', 'UserId']) {
        named[header] = (await call(log, 'REC', `businessconfig, ${header} header`, `rec/api/v2/businessconfig/${who}`, header)).status;
      }
      const works = Object.keys(named).find((h) => named[h] === 200);
      if (works) await call(log, 'REC', `products, ${works} header`, `rec/api/v2/master/products/${who}`, works);
    }
    const file = join(out, `iex-capture-${environment.toLowerCase()}-${started.toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(file, JSON.stringify({ environment, started: started.toISOString(), participantId, calls: log }, null, 1), { mode: 0o600 });
    console.log(`Saved ${log.length} answers to ${file}`);
    if (!watch) break;
    await sleep(watch * 60000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
