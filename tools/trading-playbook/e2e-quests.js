// Plays every mission and side quest in the page, as a person would, and checks what it shows
// against the playbook's own data (TEST-PLAN.md, Layer 4). In the browser, on the
// playbook page with fresh storage:
//   await import('/e2e-quests.js?' + Date.now()).then((m) => m.run())
// Returns { checked, failures: [...] }. It leaves every mission and quest marked done.
export async function run({ src } = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const fails = []; let checked = 0;
  const ok = (cond, msg) => { checked++; if (!cond) fails.push(msg); };
  // Waits for what it clicks: a hidden pane runs the page's timers late.
  const need = async (sel, root = document) => {
    for (let k = 0; k < 60; k++) { const el = $(sel, root); if (el) return el; await sleep(50); }
    throw new Error(`${sel} never appeared, at ${location.hash} “${txt($('h1'))}”`);
  };
  const click = async (el) => { (typeof el === 'string' ? await need(el) : el).click(); await sleep(30); };
  const key = async (k) => { document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); await sleep(30); };
  const route = async (h) => { if (location.hash !== h) location.hash = h; await sleep(80); };

  // The page's data, read the way check-labels.mjs and test-quests.mjs read it.
  // The page's own script is the truth; a fetched index.html can be a cached, older one.
  src = src || $$('script').map((s) => s.textContent).join('\n');
  if (!src.includes('data: roles')) src = await (await fetch(`${$('script[src]')?.src || 'index.html'}?${Date.now()}`, { cache: 'no-store' })).text();
  const cut = (a, b) => { const i = src.indexOf(a); return src.slice(i, src.indexOf(b, i)); };
  // eslint-disable-next-line no-new-func
  const D = new Function(`${cut('/* ───────────────────────── data: roles', '/* ───────────────────────── helpers')}\nreturn { R, ROLE_ORDER, MISSIONS, QUESTS, QZONES, CYCLE, OTHERS };`)();
  const { R, ROLE_ORDER, MISSIONS, QUESTS, QZONES, CYCLE, OTHERS } = D;
  const byId = (id) => (id[0] === 'm' ? MISSIONS[Number(id.slice(1)) - 1] : QUESTS[Number(id.slice(1)) - 1]);
  // There is no portal copy; a page served under /trading-playbook/ would link each step.
  const PORTAL = /\/trading-playbook\//.test(location.pathname);
  const plain = (s) => String(s).replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\{([A-Z][A-Z0-9_]*)\}/g, (m, t) => t.replace(/_/g, ' '));
  // A drawer section's words after its heading; a hand-off's words without its badge.
  const body = (x) => (x ? x.textContent.slice($('h4', x).textContent.length).replace(/\s+/g, ' ').trim() : '');
  const bare = (el) => { const c = el.cloneNode(true); c.querySelectorAll('.rb').forEach((e) => e.remove()); return txt(c); };
  // Who is logged in before step i: the last person to act, automatic steps passing over.
  const human = (q, i) => { for (let k = i - 1; k >= 0; k--) if (q.steps[k].who !== 'X') return q.steps[k].who; return null; };
  const logins = (q) => q.steps.filter((s, i) => s.who !== 'X' && human(q, i) !== s.who).length;
  const KEY = 'trading-playbook-v1';
  const stored = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  const errors = [];
  const onErr = (e) => errors.push(String(e.message || e.reason || e));
  window.addEventListener('error', onErr); window.addEventListener('unhandledrejection', onErr);

  let xp = 0;
  const BOOKS = [...MISSIONS.map((q, qi) => ({ q, qi, kind:'Mission', L:MISSIONS })), ...QUESTS.map((q, qi) => ({ q, qi, kind:'Quest', L:QUESTS }))];
  for (const { q, qi, kind, L } of BOOKS) {
    const isQ = kind === 'Quest';
    const n = qi + 1; const id = (isQ ? 'q' : 'm') + n; const at = `${isQ ? 'Q' : 'M'}${n} ${q.short}`;
    const code = `${isQ ? 'Q' : 'M'}${n}`; const doneKey = isQ ? id : String(n);
    await route('#' + id);
    // The lanes
    ok(txt($('h1')) === q.name, `${at}: heading “${txt($('h1'))}”`);
    const zone = isQ ? 'Side quest · ' + QZONES.find(([z]) => z === q.zone)[1] : (q.zone === 'setup' ? 'One-time setup' : 'Every delivery day and month');
    ok(txt($('.mhead .eyebrow')) === `${zone} · ${kind} ${n} of ${L.length}`, `${at}: eyebrow “${txt($('.mhead .eyebrow'))}”`);
    const stats = $$('.mstat b').map(txt);
    ok(stats[0] === String(q.steps.length), `${at}: says ${stats[0]} steps, has ${q.steps.length}`);
    ok(stats[1] === String(logins(q)), `${at}: says ${stats[1]} log-ins, a person logs in ${logins(q)} times`);
    ok(stats[2] === String(q.steps.filter((s) => s.block).length), `${at}: wrong-role blocks ${stats[2]}`);
    const players = [...new Set(q.steps.map((s) => s.who))];
    ok($$('.lhead').length === players.length, `${at}: ${$$('.lhead').length} lanes for ${players.length} players`);
    ok($$('.step').length === q.steps.length, `${at}: ${$$('.step').length} step cards`);
    const hands = q.steps.filter((s, i) => i && q.steps[i - 1].who !== s.who);
    ok($$('.hand').length === hands.length, `${at}: ${$$('.hand').length} hand-offs, expected ${hands.length}`);
    $$('.hand .pill').forEach((p, k) => {
      const i = q.steps.indexOf(hands[k]); const s = q.steps[i]; const before = human(q, i);
      const want = s.who === 'X' ? 'Automatic' : before === s.who ? `Back to ${R[s.who].short}` : before ? `Log out, log in as ${R[s.who].short}` : `Log in as ${R[s.who].short}`;
      ok(bare(p) === want, `${at}: hand-off before step ${i + 1} reads “${bare(p)}”, expected “${want}”`);
    });
    const chips = $$('.mnav .chip');
    ok(chips.length === L.length && chips[qi]?.getAttribute('aria-current') === 'true', `${at}: chip nav`);
    ok(!!$(isQ ? '.mnav [data-go="quests"]' : '.mnav [data-go="cycle"]'), `${at}: no way back`);
    ok(JSON.stringify($$('.mfoot .alist li').map(txt)) === JSON.stringify(q.also.map((a) => plain(a).replace(/\s+/g, ' '))), `${at}: “Also on this desk” reads ${JSON.stringify($$('.mfoot .alist li').map(txt))}`);

    // Every step's drawer
    for (const [i, s] of q.steps.entries()) {
      const sa = `${at} step ${i + 1}`;
      await click(`.step[data-step="${id}:${i}"]`);
      const d = $('#drawer');
      ok(d.classList.contains('open'), `${sa}: drawer did not open`);
      ok(txt($('h2', d)) === plain(s.t).replace(/\s+/g, ' '), `${sa}: drawer title “${txt($('h2', d))}”`);
      ok(txt($('.d-top small', d)).startsWith(`${isQ ? 'Side quest' : 'Mission'} ${n} · step ${i + 1} of ${q.steps.length}`), `${sa}: drawer counter`);
      const sec = Object.fromEntries($$('.dsec', d).map((x) => [txt($('h4', x)), x]));
      const before = human(q, i);
      const hint = s.who === 'X' ? 'No log-in: the platform does this on its own.' : R[s.who].login;
      const login = s.who === 'X' ? hint : before === s.who ? 'Same log-in as the step before.' : `${before ? `Log out of ${R[before].short}. ` : ''}${hint}`;
      ok(body(sec['Log-in']) === login, `${sa}: log-in reads “${body(sec['Log-in'])}”, expected “${login}”`);
      ok(!!sec.Where === !!s.where, `${sa}: Where section`);
      ok($$('.ui', sec.Press || d.ownerDocument.createElement('i')).length === (s.press || []).length, `${sa}: Press buttons`);
      ok($$('li', sec['Fill in'] || document.createElement('i')).length === (s.fill || []).length, `${sa}: Fill in items`);
      ok(!!sec.Result === !!s.res, `${sa}: Result section`);
      ok($$('li', sec['What the platform applies'] || document.createElement('i')).length === (s.rules || []).length, `${sa}: rules`);
      ok($$('.quote', sec['If it refuses, you see'] || document.createElement('i')).length === (s.refuse || []).length, `${sa}: refusals`);
      ok(!!sec['Blocked for the wrong role'] === !!s.block, `${sa}: block section`);
      Object.entries(s.lists || {}).forEach(([h, items]) => ok($$('li', sec[h] || document.createElement('i')).length === items.length, `${sa}: list “${h}”`));
      const sid = sec['Something wrong with this step?'];
      ok(txt($('code', sid || document.createElement('i'))) === `${code}.${i + 1}`, `${sa}: step number “${txt($('code', sid || document.createElement('i')))}”`);
      const go = $('.golink', sec.Where || document.createElement('i')); const report = $('.golink', sid || document.createElement('i'));
      if (PORTAL) {
        ok(!go || /^\/[a-z]/.test(go.getAttribute('href')), `${sa}: screen link “${go?.getAttribute('href')}”`);
        ok(s.who !== 'X' || !go, `${sa}: an automatic step has a screen link`);
        ok(!!report && report.getAttribute('href').startsWith('/feedback?from=') && report.getAttribute('href').includes(encodeURIComponent(`${code}.${i + 1}`)), `${sa}: report link “${report?.getAttribute('href')}”`);
      } else ok(!go && !report, `${sa}: the offline copy links to a portal it does not have`);
      const next = q.steps[i + 1];
      const nextWant = next ? `${next.who !== s.who ? (next.who === 'X' ? 'The platform takes over: ' : `Hand over to ${R[next.who].name}: `) : 'Same person: '}${plain(next.t)}`
        : isQ ? (n < QUESTS.length ? `Quest complete. Next side quest: ${QUESTS[n].name}.` : 'That was the last side quest. The board shows which are still open.')
        : (n < MISSIONS.length ? `Mission complete. Next mission: ${MISSIONS[n].name}.` : 'The month is filed. The next delivery day starts again at the bid.');
      ok(body(sec.Next) === nextWant.replace(/\s+/g, ' '), `${sa}: Next reads “${body(sec.Next)}”, expected “${nextWant}”`);
      const [pv, nx] = $$('.dnav .btn', d);
      ok(pv.disabled === (i === 0) && nx.disabled === !next, `${sa}: previous/next buttons`);
      if (next) { await click(nx); ok(txt($('h2', d)) === plain(next.t).replace(/\s+/g, ' '), `${sa}: “Next step →” opened “${txt($('h2', d))}”`); }
      await key('Escape');
      ok(!d.classList.contains('open'), `${sa}: Escape did not close the drawer`);
    }

    // Play it through
    await click(`[data-play="${id}"]`);
    ok(document.body.classList.contains('playing'), `${at}: play did not start`);
    let switches = 0;
    for (let i = 0; i < q.steps.length; i++) {
      const hud = $('#hud');
      ok(!hud.hidden && txt($('.hud-txt small', hud)).startsWith(`Step ${i + 1} of ${q.steps.length}`), `${at}: HUD at step ${i + 1} reads “${txt($('.hud-txt small', hud))}”`);
      ok($(`.step[data-step="${id}:${i}"]`).classList.contains('cur'), `${at}: step ${i + 1} not highlighted`);
      const last = i === q.steps.length - 1;
      ok(txt($('[data-hud="next"]')) === (last ? 'Finish' : 'Next →'), `${at}: HUD button at step ${i + 1}`);
      await click('[data-hud="next"]');
      if (last) break;
      const to = q.steps[i + 1].who; const from = human(q, i + 1);
      const sw = $('#switch'); const expect = to !== 'X' && from !== to;
      ok(!sw.hidden === expect, `${at}: switch dialog ${sw.hidden ? 'missing' : 'shown'} before step ${i + 2}`);
      if (!sw.hidden) {
        switches++;
        ok(txt($('h3', sw)) === `${from ? 'Log out, then log in' : 'Log in'} as ${R[to].name}`, `${at}: switch reads “${txt($('h3', sw))}”`);
        ok(from ? txt($('.sw-from', sw)).endsWith(R[from].short) : !$('.sw-from', sw), `${at}: switch logs out of “${txt($('.sw-from', sw))}”, expected ${from ? R[from].short : 'nobody'}`);
        await click($('[data-sw="go"]', sw));
        ok(sw.hidden, `${at}: Continue did not close the switch`);
      }
    }
    const wantSw = q.steps.filter((s, i) => i && s.who !== 'X' && human(q, i) !== s.who).length;
    ok(switches === wantSw, `${at}: ${switches} switch dialogs, expected ${wantSw}`);
    const fin = $('#switch');
    ok(!fin.hidden && txt($('.eyebrow', fin)) === `${isQ ? 'Side quest' : 'Mission'} ${n} complete`, `${at}: finish dialog`);
    const gain = q.steps.length * 10;
    ok(txt($('.sw-hint', fin)) === `${q.steps.length} steps, ${logins(q)} log-ins. Marking it done adds ${gain} XP.`, `${at}: finish reads “${txt($('.sw-hint', fin))}”`);
    await click($('[data-sw="done"]', fin));
    xp += gain;
    ok(stored().done?.[doneKey] === true, `${at}: not saved as done under ${doneKey}`);
    const nx = L[n];
    ok(nx ? txt($('h1')) === nx.name : !!$(isQ ? '.sq' : '.mapbox'), `${at}: after “Mark done” the page shows “${txt($('h1'))}”`);
    ok(!document.body.classList.contains('playing') && $('#hud').hidden, `${at}: play mode left on`);
    ok($('#xp .xp-n')?.textContent.startsWith(`${xp} /`), `${at}: XP reads “${txt($('#xp .xp-n'))}”, expected ${xp}`);
  }

  // The board
  await route('#quests');
  ok($$('.sqc').length === QUESTS.length, `board: ${$$('.sqc').length} cards`);
  ok(JSON.stringify($$('h2.side-h').map(txt)) === JSON.stringify(['The Power Trading menu', ...QZONES.map(([, l]) => l)]), `board: headings ${$$('h2.side-h').map(txt)}`);
  ok($$('.sqc.done').length === QUESTS.length, `board: ${$$('.sqc.done').length} marked done`);
  ok(txt($('.lede')).includes(`${QUESTS.length} of ${QUESTS.length} done`), 'board: done count');
  QZONES.forEach(([z], k) => {
    const grid = $$('.sq')[k]; const want = QUESTS.filter((q) => q.zone === z).map((q) => q.name);
    ok(JSON.stringify($$('h3', grid).map(txt)) === JSON.stringify(want), `board: zone ${z} lists ${$$('h3', grid).map(txt)}`);
  });
  // The Others menu: the sidebar's screens in order, each with its quests' Play chips
  ok(JSON.stringify($$('.om-row b').map(txt)) === JSON.stringify(OTHERS.map(([l]) => l)), `Others menu: rows ${$$('.om-row b').map(txt)}`);
  OTHERS.forEach(([label, ids], k) => {
    const chips = $$('.chip', $$('.om-row')[k]);
    ok(JSON.stringify(chips.map((c) => c.dataset.play)) === JSON.stringify(ids), `Others menu ${label}: plays ${chips.map((c) => c.dataset.play)}`);
    chips.forEach((c, j) => ok(txt(c) === byId(ids[j]).short && c.classList.contains('done'), `Others menu ${label}: chip “${txt(c)}”`));
  });
  for (const [label, ids] of OTHERS) {
    await route('#quests'); await click(`.om [data-play="${ids[0]}"]`); await sleep(60);
    const q = byId(ids[0]);
    ok(location.hash === `#${ids[0]}` && txt($('h1')) === q.name && document.body.classList.contains('playing') && txt($('.hud-txt b')) === plain(q.steps[0].t),
      `Others menu ${label}: Play opened ${location.hash} “${txt($('h1'))}” at “${txt($('.hud-txt b'))}”`);
    await key('Escape');
  }
  await route('#quests');
  // Toggle one back to not done from its own page
  await route('#q3'); await click('[data-done="q3"]');
  ok(stored().done?.q3 === false && txt($('[data-done="q3"]')).includes('Mark as done'), 'Mark as done does not toggle back');
  await click('[data-done="q3"]');

  // Routing
  const last = `#q${QUESTS.length}`;
  for (const [h, want] of [['#q0', 'quests'], [`#q${QUESTS.length + 1}`, 'quests'], ['#q999', 'quests'], ['#qx', 'map'], [last, 'last']]) {
    await route(h);
    const cur = $('#tabs [aria-current="page"]')?.dataset.go;
    ok(cur === (want === 'last' ? 'quests' : want) && (want !== 'last' || txt($('h1')) === QUESTS[QUESTS.length - 1].name), `route ${h} lands on ${cur} “${txt($('h1'))}”`);
  }
  await route('#q5'); await route('#q6'); history.back(); await sleep(150);
  ok(txt($('h1')) === QUESTS[4].name, `back from q6 shows “${txt($('h1'))}”`);

  // Keyboard play
  await route('#q1'); await click('[data-play="q1"]');
  await key('ArrowRight'); await sleep(60);
  ok(!$('#switch').hidden, 'keyboard: → did not bring the switch for the client checker');
  await key('Enter');
  ok($('#switch').hidden && txt($('.hud-txt small')).startsWith('Step 2 of'), 'keyboard: Enter on the switch did not continue');
  await key('ArrowLeft');
  ok(txt($('.hud-txt small')).startsWith('Step 1 of'), 'keyboard: ← did not step back');
  await key('Escape');
  ok($('#hud').hidden && !document.body.classList.contains('playing'), 'keyboard: Escape did not stop play');

  // Players: each role's side quests
  await route('#players');
  for (const k of ROLE_ORDER) {
    const card = $('#p-' + k); const want = QUESTS.filter((q) => q.steps.some((s) => s.who === k || (s.alt || []).includes(k)));
    const chips = $$('details summary', card).find((x) => txt(x).startsWith('Side quests'));
    ok(want.length ? chips && txt(chips) === `Side quests (${want.length})` : !chips, `players: ${R[k].short} lists ${chips ? txt(chips) : 'no'} side quests, expected ${want.length}`);
  }
  const chip = $('#p-F [data-go^="q"]'); const target = chip?.dataset.go;
  if (chip) { await click(chip); ok(location.hash === '#' + target, `players: chip went to ${location.hash}`); }

  // Find a step: every step is found by its own title and its quest's name, and opens.
  await route('#find');
  // The box is drawn afresh with the view, so it is looked up each time.
  const search = async (v) => { const box = await need('#fd-q'); box.value = v; box.dispatchEvent(new Event('input', { bubbles: true })); await sleep(20); };
  for (const { q, qi, kind } of BOOKS) {
    const pre = kind === 'Quest' ? 'q' : 'm';
    for (const [i, s] of q.steps.entries()) {
      await search(`${plain(s.t)} ${q.short}`);
      ok(!!$(`[data-find="${pre}${qi + 1}:${i}"]`), `find: “${plain(s.t)}” (${pre.toUpperCase()}${qi + 1}.${i + 1}) is not among the results`);
    }
  }
  await search('Make a role');
  await click('[data-find="q29:1"]'); await sleep(60);
  ok(location.hash === '#q29' && txt($('#drawer h2')) === plain(QUESTS[28].steps[1].t), `find: a result opened ${location.hash} “${txt($('#drawer h2'))}”`);
  await key('Escape');
  await route('#find'); await search('zzzz qqqq');
  ok(!!$('#fd-out .empty') && !$('#fd-out [data-find]'), 'find: nonsense found something');
  await search('');
  // My steps: each role lists exactly its own steps, and lights them in the lanes.
  const mine = (k) => [...MISSIONS, ...QUESTS].reduce((a, m) => a + m.steps.filter((s) => s.who === k || (s.alt || []).includes(k)).length, 0);
  for (const k of ROLE_ORDER) {
    await click(`[data-me="${k}"]`);
    ok(txt($('.fd-sum')).startsWith(`${mine(k)} step`) && $$('#fd-out [data-find]').length === mine(k), `my steps: ${R[k].short} lists “${txt($('.fd-sum'))}”, ${$$('#fd-out [data-find]').length} items, expected ${mine(k)}`);
  }
  await click('[data-me="A"]'); await route('#q29');
  const adminSteps = QUESTS[28].steps.filter((s) => s.who === 'A' || (s.alt || []).includes('A')).length;
  ok(!!$('.lanes.mine') && $$('.cell.me').length === adminSteps, `my steps: q29 lights ${$$('.cell.me').length} of Admin’s ${adminSteps} steps`);
  ok(stored().me === 'A', 'my steps: the role was not saved');
  await click('.me-bar-m [data-me=""]');
  ok(!$('.lanes.mine') && stored().me === '', 'my steps: “Show everyone’s” did not clear it');
  // Print: the printed copy writes out every step.
  await route('#m6');
  ok(!!$('[data-print]') && $$('.print-only .pr-step').length === MISSIONS[5].steps.length, `print: ${$$('.print-only .pr-step').length} steps in the printed copy of mission 6`);
  await route('#q26');
  ok($$('.print-only .pr-step').length === QUESTS[25].steps.length, 'print: quest 26');
  // "/" goes to the search, ready to type.
  await route('#map'); await key('/'); await sleep(60);
  ok(location.hash === '#find' && document.activeElement?.id === 'fd-q', `keyboard: / went to ${location.hash}, focus on ${document.activeElement?.id}`);

  // Full cycle: every stage, step and exception on one page; the filter finds each exception; links play.
  await route('#cycle');
  ok($('#tabs [aria-current="page"]')?.dataset.go === 'cycle', 'cycle: the Full cycle tab is not lit');
  const stages = $$('.cy-st');
  ok(stages.length === CYCLE.length, `cycle: ${stages.length} stages shown, ${CYCLE.length} in the data`);
  CYCLE.forEach((c, i) => {
    const el = stages[i]; const at = `cycle ${i + 1} (${c.t})`;
    if (!el) return;
    ok(txt($('h2', el)) === c.t, `${at}: titled “${txt($('h2', el))}”`);
    ok($$('.cy-path li', el).length === c.path.length && $$('.cy-edges li', el).length === c.edges.length, `${at}: ${$$('.cy-path li', el).length} steps, ${$$('.cy-edges li', el).length} exceptions`);
    ok(JSON.stringify($$('.cy-see [data-go]', el).map((b) => b.dataset.go)) === JSON.stringify(c.see), `${at}: play links ${$$('.cy-see [data-go]', el).map((b) => b.dataset.go)}`);
    ok($$('.cy-edges li', el).every((li, k) => txt($('b', li)) === plain(c.edges[k].if) && (!c.edges[k].refuse || txt($('.quote', li)) === `“${c.edges[k].refuse}”`)), `${at}: an exception or its refusal reads differently`);
    ok(!/`|\{[A-Z_]+\}|undefined/.test(el.textContent), `${at}: raw markup on the page`);
  });
  const cyq = async (v) => { const box = await need('#cy-q'); box.value = v; box.dispatchEvent(new Event('input', { bubbles: true })); await sleep(15); };
  for (const [i, c] of CYCLE.entries()) {
    for (const e of c.edges) {
      await cyq(plain(e.if));
      ok($$(`#cy-${i + 1} .cy-edges b`).some((b) => txt(b) === plain(e.if)), `cycle filter: “${plain(e.if)}” is not found in stage ${i + 1}`);
    }
  }
  await cyq('zzzz qqqq');
  ok(!$$('.cy-st').length && !!$('#cy-out .empty'), 'cycle filter: nonsense found something');
  await cyq('');
  ok($$('.cy-edges li').length === CYCLE.reduce((a, c) => a + c.edges.length, 0), 'cycle filter: clearing it does not bring every exception back');
  await click('[data-cy="12"]'); await sleep(80);
  // The last stage cannot rise higher than the page's end allows.
  ok(Math.abs($('#cy-12').getBoundingClientRect().top - 120) < 30 || Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2, `cycle: the stage chip scrolled stage 12 to ${Math.round($('#cy-12').getBoundingClientRect().top)}`);
  await click('#cy-12 [data-go="q29"]');
  ok(location.hash === '#q29' && txt($('h1')) === QUESTS[28].name, `cycle: a play link went to ${location.hash}`);
  history.back(); await sleep(150);
  ok(location.hash === '#cycle' && $$('.cy-st').length === CYCLE.length, 'cycle: back did not return to the cycle');
  for (const k of ['T', 'F', 'K']) {
    await route('#find'); await click(`[data-me="${k}"]`); await route('#cycle');
    const want = CYCLE.reduce((a, c) => a + c.path.filter(([w]) => w === k).length, 0);
    ok($$('.cy-path.mine').length === CYCLE.length && $$('.cy-path li.me').length === want, `cycle: ${R[k].short} lights ${$$('.cy-path li.me').length} steps, expected ${want}`);
  }
  await click('.me-bar-m [data-me=""]');
  ok(!$('.cy-path.mine'), 'cycle: “Show everyone’s” did not clear it');
  await route('#map');
  await click('.cy-cta [data-go="cycle"]');
  ok(location.hash === '#cycle', 'cycle: the map’s link does not open it');
  // Play the full cycle end to end, from the map's button: a switch at every change of
  // log-in, the stage named in the bar, each step's drawer with its stage's exceptions.
  const RUN = CYCLE.flatMap((c, ci) => c.path.map(([who, t, how]) => ({ who, t, how, stage:ci })));
  await route('#map'); await click('.cy-cta [data-play="run"]');
  ok(location.hash === '#cycle' && document.body.classList.contains('playing'), `run: the map's Play went to ${location.hash}`);
  let runSw = 0;
  for (const [i, s] of RUN.entries()) {
    const at = `run step ${i + 1} (${plain(s.t)})`;
    ok($('[data-step="run:' + i + '"]')?.classList.contains('cur'), `${at}: not lit on the page`);
    ok(txt($('.hud-txt b')) === plain(s.t) && txt($('.hud-txt small')).startsWith(`Stage ${s.stage + 1} of ${CYCLE.length}: ${CYCLE[s.stage].t} · Step ${i + 1} of ${RUN.length} · ${R[s.who].name}`), `${at}: the bar reads “${txt($('.hud-txt small'))}” “${txt($('.hud-txt b'))}”`);
    ok($$('.hud-dots span').length === CYCLE.length && $$('.hud-dots span.on').length === 1 && $$('.hud-dots span.past').length === s.stage, `${at}: the bar's stage marks`);
    if (i % 7 === 0 || i === RUN.length - 1) {
      await click('[data-hud="info"]');
      const d = $('#drawer'); const secs = Object.fromEntries($$('.dsec', d).map((x) => [txt($('h4', x)), x]));
      ok(txt($('h2', d)) === plain(s.t) && body(secs['What happens']) === plain(s.how), `${at}: drawer title or What happens`);
      const eh = `If it goes differently at this stage (${CYCLE[s.stage].edges.length})`;
      ok(!!secs[eh] && $$('li', secs[eh]).length === CYCLE[s.stage].edges.length, `${at}: drawer lists ${secs[eh] ? $$('li', secs[eh]).length : 'no'} exceptions`);
      ok(JSON.stringify($$('[data-go]', secs['Play this stage step by step'] || d).map((b) => b.dataset.go)) === JSON.stringify(CYCLE[s.stage].see), `${at}: drawer play links`);
      await key('Escape');
    }
    await click('[data-hud="next"]');
    const sw = $('#switch'); const from = (() => { for (let k = i; k >= 0; k--) if (RUN[k].who !== 'X') return RUN[k].who; return null; })();
    const nx = RUN[i + 1];
    if (nx) {
      const expect = nx.who !== 'X' && from !== nx.who;
      ok(!sw.hidden === expect, `${at}: switch dialog ${sw.hidden ? 'missing' : 'shown'} before step ${i + 2}`);
      if (expect) { runSw++; ok(txt($('h3', sw)).endsWith(R[nx.who].name), `${at}: switch to “${txt($('h3', sw))}”`); await click($('[data-sw="go"]', sw)); }
    }
  }
  const runLogins = RUN.filter((s, i) => s.who !== 'X' && (() => { for (let k = i - 1; k >= 0; k--) if (RUN[k].who !== 'X') return RUN[k].who; return null; })() !== s.who).length;
  ok(runSw === runLogins - 1, `run: ${runSw} switch dialogs, expected ${runLogins - 1}`);
  const fin = $('#switch');
  ok(!fin.hidden && txt($('.eyebrow', fin)) === 'Full cycle complete' && txt($('.sw-hint', fin)) === `${RUN.length} steps, ${runLogins} log-ins. Marking it done adds ${RUN.length * 10} XP.`, `run: finish reads “${txt($('.eyebrow', fin))}” “${txt($('.sw-hint', fin))}”`);
  await click($('[data-sw="done"]', fin));
  ok(stored().done?.run === true && location.hash === '#cycle' && !document.body.classList.contains('playing'), 'run: not saved as done, or play left on');
  ok(txt($('.cy-act-n')).endsWith('played ✓'), 'run: the page does not say it was played');
  await click('[data-step="run:20"]');
  ok(txt($('#drawer h2')) === plain(RUN[20].t) && txt($('#drawer .d-top small')).startsWith(`Full cycle · stage ${RUN[20].stage + 1} of`), 'run: a step on the page does not open its drawer');
  await key('Escape');
  await route('#run');
  ok(location.hash === '#cycle' || $('#tabs [aria-current="page"]')?.dataset.go === 'cycle', 'run: #run does not land on the cycle');

  window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onErr);
  ok(!errors.length, `page errors: ${errors.join(' | ')}`);
  return { checked, failures: fails };
}
