// Checks the side quests' data the way the page reads it. Run after every edit:
//   node tools/trading-playbook/test-quests.mjs        exit 1 on any failure
// What each check guards is in TEST-PLAN.md (Layer 1).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// A quest's number is its progress key and its "Side quest N" name, so the
// order is pinned: add new quests at the end of QUESTS and here, never between.
export const PINNED = [
  'Client bid request', 'Pre-Trade Board', 'Exchange Bidding (ISET form)', 'Exchange Applications', 'PXIL order',
  'IEX connection', 'ESCert bid', 'REC bid', 'REC ledger', 'Bilateral Bidding',
  'NOAR wallet', 'OA rate master', 'OA calculator', 'DSM slabs', 'NOAR registry pull',
  'Settlement invoices', 'Bill of Supply', 'TDS register', 'Bank receipts', 'Charges upload',
  'RLDC schedule', 'Import ledger', 'Deviation register', 'Dashboards & MMR', 'Reports',
  'CEA reports', 'CERC calendar', 'Bulk communications', 'Role Powers', 'Audit trail',
];

// Each "Side quest N" / "Mission N" the text cites, by the words around it, and
// the quest or mission it must name. A citation not listed here fails, so a new
// one is checked once by hand and added.
const CITES = [];

// Words the trading playbook must never show: the other desks, demo log-ins, credentials.
const FORBIDDEN = /\bREIA\b|Generator Billing|Quick Demo Login|@sjvn\.in|Pass@|\bdemo123\b|\bpassword\b/i;

// Role words in a step's rules that say someone else can do the step too.
const ROLE_WORDS = [
  [/\bFinance\b/, 'F'], [/\bManagement\b/, 'G'], [/\bTrading Admin\b/, 'D'], [/\bdesk user\b|\bthe desk\b/i, 'T'],
  [/\bSJVN Admin\b|\badministrator\b/, 'A'], [/\bauditor\b/i, 'U'], [/\bclient maker\b/i, 'K'], [/\bclient checker\b/i, 'Q'],
];
// The desk user and the Trading Admin hold the same powers: neither is offered as the other's wrong answer.
const TWIN = { T:['D'], D:['T'] };

export function load(src = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8')) {
  const cut = (a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`index.html: cannot find ${a}`); return src.slice(i, j); };
  const data = cut('/* ───────────────────────── data: roles', '/* ───────────────────────── helpers');
  const kind = cut('const KIND = {};', 'const st =');
  const qx = cut('const QX = ', 'const POOL');
  // eslint-disable-next-line no-new-func
  return new Function(`${data}\n${kind}\n${qx}\nreturn { R, ROLE_ORDER, MISSIONS, MX, LIFE, QZONES, QUESTS, OTHERS, CPHASES, CYCLE, KIND, QX };`)();
}

export function run({ src, log = console.log } = {}) {
  const D = load(src);
  const { R, MISSIONS, QZONES, QUESTS, KIND, QX } = D;
  const fails = [];
  const fail = (at, msg) => fails.push(`${at}: ${msg}`);
  const zones = new Set(QZONES.map(([z]) => z));
  // Shown plain on purpose: a version an amendment retired, a document KYC does not ask for.
  ['AMENDED', 'NOT_APPLICABLE'].forEach((x) => { KIND[x] = KIND[x] || 'plain'; });
  const roles = new Set(Object.keys(R));
  const str = (v) => typeof v === 'string' && v.trim().length > 0;

  // 1.1 order
  QUESTS.forEach((q, i) => { if (q.short !== PINNED[i]) fail(`q${i + 1}`, `is “${q.short}”, pinned as “${PINNED[i] ?? '(nothing)'}” — quests are added at the end only`); });
  if (QUESTS.length < PINNED.length) fail('QUESTS', `has ${QUESTS.length}, ${PINNED.length} pinned`);
  if (QUESTS.length > PINNED.length) fail('QUESTS', `has ${QUESTS.length}; pin the new quest at the end of PINNED`);

  const prose = [];
  QUESTS.forEach((q, qi) => {
    const at = `q${qi + 1} ${q.short}`;
    // 1.2 fields
    if (!zones.has(q.zone)) fail(at, `zone “${q.zone}” is not in QZONES`);
    ['short', 'name', 'screen', 'goal', 'start', 'end'].forEach((k) => { if (!str(q[k])) fail(at, `missing ${k}`); });
    if (!Array.isArray(q.steps) || q.steps.length < 2) fail(at, 'needs at least two steps');
    if (!Array.isArray(q.also) || !q.also.length) fail(at, 'missing also');
    prose.push(...[q.goal, q.start, q.end, ...(q.also || [])].map((t) => [at, t]));
    q.steps.forEach((s, i) => {
      const sa = `${at} · step ${i + 1} “${s.t}”`;
      // 1.3 roles
      if (!roles.has(s.who)) fail(sa, `who “${s.who}” is not a role`);
      if (s.alt) {
        if (!Array.isArray(s.alt) || !s.alt.length) fail(sa, 'alt must be a non-empty list');
        else {
          s.alt.forEach((k) => { if (!roles.has(k) || k === 'X') fail(sa, `alt “${k}” is not a human role`); });
          if (s.alt.includes(s.who)) fail(sa, 'alt repeats who');
          if (new Set(s.alt).size !== s.alt.length) fail(sa, 'alt has repeats');
        }
      }
      if (!str(s.t)) fail(sa, 'missing title');
      if (s.who !== 'X' && !str(s.where)) fail(sa, 'missing where');
      ['press', 'fill', 'rules', 'refuse'].forEach((k) => {
        if (s[k] !== undefined && (!Array.isArray(s[k]) || !s[k].length || !s[k].every(str))) fail(sa, `${k} must be a list of words`);
      });
      ['opt', 'noquiz'].forEach((k) => { if (s[k] !== undefined && s[k] !== true) fail(sa, `${k} must be true or absent`); });
      // 1.4 result
      if (s.res) {
        if (!str(s.res.o)) fail(sa, 'result has no object');
        if (!s.res.t === !s.res.text) fail(sa, 'result needs exactly one of t / text');
        if (s.res.f && !s.res.t) fail(sa, 'result has f without t');
        [s.res.f, s.res.t].filter(Boolean).forEach((x) => { if (!KIND[x]) fail(sa, `status ${x} has no colour in KIND`); });
      }
      // 1.6 block never blocks the actor
      if (s.block) {
        const head = s.block.split(':')[0];
        const blocked = ROLE_WORDS.filter(([re]) => re.test(head)).map(([, k]) => k);
        [s.who, ...(s.alt || [])].forEach((k) => { if (blocked.includes(k)) fail(sa, `blocks ${R[k].short}, who does this step`); });
      }
      prose.push(...[s.t, s.where, s.block, ...(s.fill || []), ...(s.rules || []), ...(s.refuse || [])].filter(Boolean).map((t) => [sa, t]));
      // 1.9 quiz fairness
      const qx = QX[`${q.id ?? 'q' + (qi + 1)}:${i}`];
      if (s.who !== 'X' && !s.noquiz && qx !== 'skip') {
        const not = new Set([s.who, ...(s.alt || []), ...(qx || []), ...(TWIN[s.who] || [])]);
        // "Finance can …", "The maker or Finance can …", "The buyer asks the same way."
        (s.rules || []).forEach((r) => {
          ROLE_WORDS.forEach(([re, k]) => {
            const says = new RegExp(`${re.source}(?:\\s+(?:or|and)\\s+[A-Z]?\\w+)?\\s+(?:can\\b(?!not)|\\w+ the same way|\\w+ too\\b|\\w+ as well\\b)`, re.flags);
            if (says.test(r) && !not.has(k)) fail(sa, `quiz may offer ${R[k].short} as wrong, but the rule says “${r}”`);
          });
        });
      }
    });
  });

  // 1.9 one question, one answer: the quiz asks "Whose move" by a step's title,
  // so a title that two roles own, here or in a mission, cannot be answered.
  const owners = new Map();
  const ask = (s, key, where) => {
    if (s.who === 'X' || s.noquiz || QX[key] === 'skip') return;
    const o = owners.get(s.t) || new Map();
    o.set(s.who, [...(o.get(s.who) || []), where]); owners.set(s.t, o);
  };
  MISSIONS.forEach((m) => m.steps.forEach((s, i) => ask(s, `${m.n}:${i}`, `Mission ${m.n}.${i + 1}`)));
  QUESTS.forEach((q, qi) => q.steps.forEach((s, i) => ask(s, `q${qi + 1}:${i}`, `Q${qi + 1}.${i + 1}`)));
  owners.forEach((o, t) => { if (o.size > 1) fail('quiz', `“${t}” is asked with ${o.size} answers: ${[...o].map(([k, w]) => `${R[k].short} (${w.join(', ')})`).join('; ')}`); });

  // 1.5 every status the page colours, in missions and lifecycles too
  MISSIONS.forEach((m) => m.steps.forEach((s, i) => [s.res?.f, s.res?.t].filter(Boolean).forEach((x) => { if (!KIND[x]) fail(`Mission ${m.n}.${i + 1}`, `status ${x} has no colour in KIND`); })));
  D.LIFE.forEach((l) => l.tracks.forEach((tr) => [...tr.main.map((n) => n.s), ...(tr.br || []).flatMap((b) => [b.f, b.t])]
    .filter((x) => /^[A-Z_]+$/.test(x)).forEach((x) => { if (!KIND[x]) fail(`Lifecycle ${l.name}`, `status ${x} has no colour in KIND`); })));

  // 1.5 tokens, 1.7 citations, 1.8 wording
  const books = { q: QUESTS, m: MISSIONS };
  const allProse = [...prose, ...MISSIONS.flatMap((m) => [m.goal, ...(m.also || []), ...m.steps.flatMap((s) => [...(s.rules || []), ...(s.fill || [])])].filter(Boolean).map((t) => [`Mission ${m.n}`, t]))];
  allProse.forEach(([at, t]) => {
    if (((t.match(/`/g) || []).length) % 2) fail(at, `odd backtick in “${t}”`);
    [...t.matchAll(/\{([A-Z][A-Z0-9_]*)\}/g)].forEach(([, x]) => { if (!KIND[x]) fail(at, `{${x}} has no colour in KIND`); });
    if (FORBIDDEN.test(t)) fail(at, `other-desk or credential word in “${t}”`);
    [...t.matchAll(/(Side quest|Mission) (\d+)/g)].forEach(([whole]) => {
      const rule = CITES.find(([re]) => re.test(t) && t.match(re)[1] && whole.endsWith(' ' + t.match(re)[1]));
      if (!rule) { fail(at, `“${whole}” is not in CITES: check it by hand and add it`); return; }
      const [re, k, want] = rule; const n = Number(t.match(re)[1]); const got = books[k][n - 1];
      if (!got || got.short !== want) fail(at, `“${whole}” names ${got ? `“${got.short}”` : 'nothing'}, the text means “${want}”`);
    });
  });
  QUESTS.forEach((q, qi) => [q.name, q.short, q.screen].forEach((t) => { if (FORBIDDEN.test(t)) fail(`q${qi + 1}`, `other-desk word in “${t}”`); }));

  // 1.11 the full cycle: phases, roles, links, and the same wording rules
  const phases = new Set(D.CPHASES.map(([p]) => p));
  const ids = new Set([...MISSIONS.map((m) => 'm' + m.n), ...QUESTS.map((q, i) => 'q' + (i + 1))]);
  const ifs = new Set(); const titles = new Set();
  D.CYCLE.forEach((c, ci) => {
    const at = `Cycle ${ci + 1} (${c.t})`;
    if (!phases.has(c.phase)) fail(at, `phase ${c.phase} is not in CPHASES`);
    if (!str(c.t) || !str(c.ends)) fail(at, 'needs t and ends');
    if (!Array.isArray(c.see) || !c.see.length) fail(at, 'needs at least one mission or quest to play it');
    (c.see || []).forEach((id) => { if (!ids.has(id)) fail(at, `see ${id} is no mission or quest`); });
    if (!c.path?.length) fail(at, 'needs a normal path');
    if (!c.edges?.length) fail(at, 'needs its exceptions');
    (c.path || []).forEach(([k, t, how], i) => {
      if (!roles.has(k)) fail(`${at} step ${i + 1}`, `who ${k} is not a role`);
      if (!str(t) || !str(how)) fail(`${at} step ${i + 1}`, 'needs a title and what happens');
      if (titles.has(t)) fail(`${at} step ${i + 1}`, `the title “${t}” is used twice: the play-through would not tell them apart`);
      titles.add(t);
    });
    (c.edges || []).forEach((e, i) => {
      if (!str(e.if) || !str(e.then)) fail(`${at} exception ${i + 1}`, 'needs if and then');
      if (ifs.has(e.if)) fail(`${at} exception ${i + 1}`, `“${e.if}” is listed twice`);
      ifs.add(e.if);
    });
    [c.t, c.ends, ...(c.path || []).flatMap(([, t, how]) => [t, how]), ...(c.edges || []).flatMap((e) => [e.if, e.then, e.refuse])].filter(Boolean).forEach((t) => {
      if (((t.match(/`/g) || []).length) % 2) fail(at, `odd backtick in “${t}”`);
      [...t.matchAll(/\{([A-Z][A-Z0-9_]*)\}/g)].forEach(([, x]) => { if (!KIND[x]) fail(at, `{${x}} has no colour in KIND`); });
      if (FORBIDDEN.test(t)) fail(at, `other-desk or credential word in “${t}”`);
      // The cycle links to missions and quests by id; a number in its text would go stale.
      if (/(Side quest|Mission) \d+/.test(t)) fail(at, `“${t}” names a mission or quest by number: link it in see`);
    });
  });
  // Every mission and side quest is reached from the cycle.
  ids.forEach((id) => { if (!D.CYCLE.some((c) => c.see.includes(id))) fail(id, 'no stage of the full cycle links to it'); });

  // 1.12 the Power Trading menu: every group of frontend/src/config/tradingMenu.js,
  // in its order, each with the missions and quests played there and none left out.
  const menuSrc = fs.readFileSync(path.join(HERE, '../../frontend/src/config/tradingMenu.js'), 'utf8');
  const tm = menuSrc.slice(menuSrc.indexOf('export const TRADING_MENU'), menuSrc.indexOf('export const pendingScreens'));
  const menu = [...tm.matchAll(/group: '([^']+)'/g)].map((x) => x[1]);
  if (!menu.length) fail('Power Trading menu', 'cannot read the groups in tradingMenu.js');
  if (D.OTHERS.map(([l]) => l).join(' | ') !== menu.join(' | ')) fail('Power Trading menu', `lists ${D.OTHERS.map(([l]) => l).join(', ')}; the menu has ${menu.join(', ')}`);
  const byId = (id) => (id[0] === 'm' ? MISSIONS[Number(id.slice(1)) - 1] : QUESTS[Number(id.slice(1)) - 1]);
  const playedOn = (b, label) => b.screen.includes(`Power Trading › ${label} ›`) || b.steps.some((s) => String(s.where || '').startsWith(`${label} ›`));
  D.OTHERS.forEach(([label, ids]) => {
    if (!ids.length) fail(`Power Trading menu ${label}`, 'has no mission or quest');
    ids.forEach((id) => {
      const b = /^[mq]\d+$/.test(id) ? byId(id) : null;
      if (!b) fail(`Power Trading menu ${label}`, `${id} is no mission or side quest`);
      else if (!playedOn(b, label)) fail(`Power Trading menu ${label}`, `${id} “${b.short}” is played on ${b.screen}`);
    });
    [...MISSIONS.map((m, i) => ['m' + (i + 1), m]), ...QUESTS.map((q, i) => ['q' + (i + 1), q])].forEach(([id, b]) => {
      if (b.screen.includes(`Power Trading › ${label} ›`) && !ids.includes(id)) fail(`Power Trading menu ${label}`, `leaves out ${id} “${b.short}”, played on that screen`);
    });
  });

  const steps = QUESTS.reduce((a, q) => a + q.steps.length, 0);
  log(`Checked ${QUESTS.length} side quests, ${steps} steps; the full cycle, ${D.CYCLE.length} stages, ${D.CYCLE.reduce((a, c) => a + c.edges.length, 0)} exceptions.`);
  if (!fails.length) { log('All passed.'); return 0; }
  log(`\n${fails.length} failed:\n`);
  fails.forEach((f) => log('  ' + f));
  return fails.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(run() ? 1 : 0);
}
