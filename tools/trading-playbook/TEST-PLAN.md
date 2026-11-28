# Power Trading Playbook: test plan

Scope: the 10 missions (`MISSIONS`, ids `m1`..`m10`), the 30 side quests (`QUESTS`, ids `q1`..`q30`),
the engine they play on, the Full cycle page (`CYCLE`), and the two shipped copies: the source
(`index.html`, also the hosted Artifact) and `Trading-Playbook-offline.html`.

There is no portal copy, on purpose: the beta portal must never show the trading desk, so nothing
is written under `frontend/public`. `ON_PORTAL` is therefore always false and no step links to a
screen or to the feedback form.

## Layer 1 — Structure and data (automated: `node tools/trading-playbook/test-quests.mjs`)

| # | Check | Why it matters |
|---|---|---|
| 1.1 | Quest order matches `PINNED`: ids are positional and are the progress keys | Inserting a quest renumbers the ones after it and breaks saved progress |
| 1.2 | Every quest has a zone from `QZONES`, short, name, screen, goal, start, end, ≥2 steps, `also` | A missing field renders "undefined" or crashes the view |
| 1.3 | Every step: `who` is a role, `alt` roles are real, not `X`, not `who`, no repeats | A bad key crashes `R[k].c` |
| 1.4 | `res` has `o` and either `t` or `text`; `f` only with `t` | Result line renders half-empty |
| 1.5 | Every status in `res`, `{STATUS}` tokens and lifecycles is known to `KIND`; backticks balanced | Unknown status renders uncoloured; an odd backtick leaks |
| 1.6 | A step's `block` never blocks its own actor (`who` / `alt`) | Self-contradiction |
| 1.7 | No "Side quest N" / "Mission N" in prose (`CITES` is empty) | Numbers go stale after a reorder |
| 1.8 | No other-desk or credential words: `REIA`, Generator Billing, demo log-ins, passwords | The page must not carry log-ins or the other desks |
| 1.9 | Quiz fairness: a role a rule says can also do the step is kept out of the options; the desk user and the Trading Admin are twins (`TWIN`) and never each other's wrong answer; one answer per step title | A right answer marked wrong |
| 1.11 | Full cycle: phases from `CPHASES`, real roles, unique path titles and exception `if`s, `see` ids exist; every mission and side quest is linked from a stage | A quest no stage reaches leaves a hole in the one-page picture |
| 1.12 | The Power Trading menu (`OTHERS`) lists every group of `frontend/src/config/tradingMenu.js`, in order; each id is played on that group (its screen, or a step's place, starts with the group); no mission or quest whose screen is in a group is left out | A menu group, or a quest for one, the board leaves out |

## Layer 2 — Labels against the code (automated: `node tools/trading-playbook/check-labels.mjs --all`)

Every button, refusal and status the playbook quotes is found in `frontend/src` or `backend/src`.
A button the code builds from a template (`New ${tab.short} Bid`) cannot be matched, so it is
described in words rather than quoted.

What a pass proves: the label exists somewhere in those folders, not that it is on the screen the
step names. The search covers every file, so a generic label (Approve, Save, View, Issue, Cancel,
Edit, Record) passes wherever it appears, and a refusal can pass through another module's copy of
the same words. Labels found in more than 3 files are counted in the summary and marked `ok*` with
`--all`; check those against their own screen by hand (Layer 3). A `Save` on Role Powers that the
screen only shows while nothing is chosen got through this way and was fixed on 27-Nov.

## Layer 3 — Roles and rules against the code (manual)

Who may do what is read from `requireRole` on each route and `ROLE_GROUPS` in
`backend/src/middleware/auth.js` (TRADING_ALL, TRADING_WRITE, TRADING_CHECKER), and from
`WriteOnly` / `useCanWrite` on the screens (which hide write buttons only from the read-only
platform roles, so Finance and Management see some buttons the server refuses them).

## Layer 4 — In the browser (automated: `e2e-quests.js` in the page)

Serve this folder on any local port, open `index.html` with storage cleared, then:
`await import('/e2e-quests.js?' + Date.now()).then((m) => m.run())`.

It plays every mission and every side quest: lanes, step cards, hand-offs, every drawer (log-in
line from `R[k].login`, sections, next line, step number), play-through with each switch dialog,
finish and XP; the board and the Power Trading menu rows; routing; keyboard play; players; Find
(every step of every mission and quest); My role for every role; print copies; the Full cycle
page, its filter and the end-to-end run. It returns `{ checked, failures }`.

## Results, 27-Nov-2026

| Layer | Run | Result |
|---|---|---|
| 1 | `test-quests.mjs` | 30 quests, 75 steps; 12 stages, 55 exceptions; all pass |
| 2 | `check-labels.mjs` | 255 labels (133 buttons, 94 refusals, 28 statuses); all found somewhere in the code, 24 of them generic (`ok*`) |
| 4 | `e2e-quests.js`, headless Chromium | 3,905 checks, all pass; no page errors; no horizontal scroll at 375px on any tab, light or dark |
