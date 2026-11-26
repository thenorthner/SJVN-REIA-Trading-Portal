# Frontend evaluation — 24 Nov 2026

Judged against two installed skills: **web-design-guidelines** (Vercel Web Interface Guidelines: accessibility, forms, motion, content and state) and **design-taste-frontend** (does it look deliberate or templated). Method: a grep sweep across all 368 frontend files (112k lines), a close read of the shared components (`ui.jsx`, `Login.jsx`, `ReiaDashboard.jsx`), and the running app checked in the browser at 1440×900 and 375×812 (public home, login, REIA dashboard, Billing & Invoicing, Generate Invoice modal).

## Verdict

**The engineering is sound; the craft is not finished yet.** The shared layer is careful: focus trap, Escape, a focus ring on every control, labelled fields, `scope="col"`, `aria-busy`, a reduced-motion kill switch, a 15 px type floor that holds on screen, `tabular-nums` on the body, and no horizontal overflow on mobile. The problems are in the screens built on that layer: important figures hidden under decoration, one modal size for every form, filters that don't survive a reload, and a lot of inline styling.

| Area | Grade | One line |
|---|---|---|
| Accessibility basics | B+ | Shared parts are strong; screens bypass them (clickable `<div>`s) |
| Forms | C+ | Labels fine; login has no autocomplete; no unsaved-changes guard |
| Layout / information hierarchy | C | Dashboard KPIs start 1,622 px down; invoice table needs sideways scrolling at 1440 px |
| Visual taste | C | Neon "3D engine" panels, eyebrow + badge on everything, colours that don't mean anything |
| Maintainability of styling | D | 6,736 inline `style={{}}`, 754 inline hex colours, 206 `!important` |
| Motion | B | Global reduced-motion rule; but 141 `transition: all` |
| i18n | C | Word-by-word translator makes mistakes like "Due Date" → "નિયત તારીખ તારીખ" |

---

## Top 10 fixes, highest return first

1. **REIA dashboard KPI tiles can't be used from the keyboard.** In the browser, 17 of the 19 tiles were wrappers like `<div onClick>` that Tab never reaches. `StatCard` already accepts `onClick` and handles Enter/Space, so passing `onClick` to it (and dropping the wrapper) fixes all of them.
   `src/pages/reia/ReiaDashboard.jsx:74-97`
2. **The dashboard buries its figures.** The decorative `MacroEnergyGrid3D` panel ("Central Intermediary Engine", "Zero-Balancing Pass-Through Synchronization", neon arrows) fills the first 1.8 screens. Pending approvals, disputes and overdue bills start at y = 1,622 px. Put the action KPIs first and move the diagram to a tab or remove it.
   `src/pages/reia/ReiaDashboard.jsx:65`
3. **The invoice table is wider than a desktop screen.** It measured 1,738 px against 1,064 px of room at a 1440 px viewport, so **Amount, Status and Due Date are off-screen** until you scroll sideways. Merge BFR into Contract, show Direction as an icon or short code, and pin Invoice No.
   `src/pages/reia/Invoices.jsx` (columns)
4. **Every modal opens at 90 vw × 90 vh.** The 3-field Generate Invoice form opened 1,296×810 px and was about 60 % empty. Size it to its content (`min(640px, 94vw)`, height auto) and keep 90 % for big viewers only.
   `src/components/ui.jsx:239-242`
5. **Clicking the backdrop closes a half-filled form.** That throws the data away with no warning. There are also 0 `beforeunload`/`useBlocker` guards in the app. Ignore backdrop clicks when the form has changes, or ask before closing.
   `src/components/ui.jsx:249`
6. **Filters and tabs aren't kept in the URL.** On Invoices, changing Status left the URL unchanged, so reload, Back and shared links lose the view. Only 24 uses of `useSearchParams` in the whole app. Sync the status, direction, period and tab to the query string on the list screens.
7. **The login form ignores password managers.** The email and password inputs have no `name` and no `autoComplete` (`username` / `current-password`), and spellcheck is on for the email.
   `src/pages/Login.jsx:313, 498`
8. **Colours on the dashboard don't mean anything.** "CERC Form-IV 2026-09 · SUBMITTED" is red even though it's done. Payables are orange and receivables green with no rule behind it. Two pairs of tiles show the same figure (Payables = Pending to Developers ₹6,49,71,734; Receivables = Pending from Buyers ₹8,91,16,039). Keep red/amber for "needs action" and drop the duplicate tiles.
9. **The translator works word by word.** "Due Date" becomes "નિયત તારીખ તારીખ" ("date date"), and headers come out half-translated ("ઇનવોઇસ No."). Translate whole phrases first, and only then single words.
   `src/gigw/translator.js:707`
10. **There are 141 `transition: all` rules.** List the properties explicitly (colour, background-color, border-color, box-shadow, transform).
    `src/gigw/gigw.css` (32), `src/styles.css:1463, 1485, 3105, 3124`, the `*-elite.css` files and the 3D components

---

## Web Interface Guidelines: rule-by-rule findings

### Accessibility
- `src/pages/reia/ReiaDashboard.jsx:74-97` — 17 tiles are `<div onClick>`, with no keyboard access.
- 48 `<div|span|td|tr|li onClick>` across the app. The most are in `ReiaDashboard.jsx` (17), `trading/InboxMailList.jsx` (5), `Mail.jsx` (4), `reia/PaymentSecurity.jsx` (3), `shared/CounterpartyHome.jsx`, `reia/VerificationQueue.jsx` and `reia/ContractCompliance.jsx` (2 each).
- `src/components/ui.jsx:598-639` — `Tab` has `role="tab"` but no `aria-controls`/`tabpanel` and no arrow-key navigation between tabs.
- ✓ The modal has `role="dialog"`, `aria-modal` and a labelled title; focus trap and focus return work.
- ✓ The icon close button has an `aria-label`; the decorative glyph is `aria-hidden`.
- ✓ Skip link exists; 293 `aria-label`, 209 live regions / status roles.

### Focus
- ✓ There is one global `:focus-visible` ring (`styles.css:551`). The 20-odd `outline: none` rules mostly come with a box-shadow ring instead.
- `src/dashboard-elite.css:276`, `src/gigw/gigw.css:2238` (`outline: none !important`), `gigw.css:2775`, `pages/public/PublicFeedback.css:115` — check that each of these has a replacement ring.

### Forms
- `src/pages/Login.jsx:313, 498` — no `name`, no `autoComplete`, spellcheck on for the email.
- Only 11 `autoComplete` and 3 `spellCheck` in 1,202 `<input>`s. Turn spellcheck off on IDs, GSTIN, PAN, invoice/contract numbers and email.
- 0 unsaved-changes guards (`beforeunload`/`useBlocker`).
- Billing-period `<input type="month">` shows `--------- ----` when empty in dark mode on Chromium (Invoices filter bar). Give it a placeholder label or default it to the current month.
- Status dropdown options show raw enum codes ("PENDING L2"). Use the same humanised labels that `Badge` uses.

### Animation
- 141 × `transition: all`.
- ✓ `gigw.css:2105` turns off every animation and transition under `prefers-reduced-motion`.

### Typography
- `src/components/ui.jsx:169`, `ProtectedRoute.jsx:10`, `seller/SellerInvoices.jsx:531`, `reia/Disputes.jsx:366`, `reia/Invoices.jsx:706` — `'Loading...'` → `'Loading…'` (26 of these in total, plus 59 other `...`).
- `src/components/ui.jsx:424` — the comment says minus sign (−₹8,000) but the code writes a hyphen `-`. Use `−` (U+2212).
- 0 `text-wrap: balance` on headings.
- ✓ `body { font-variant-numeric: tabular-nums }`; on screen, text below 13 px appeared only in 3 chrome elements (breadcrumb `/`, `⌘K`, badge count).

### Content handling / layout
- Invoices table overflows at desktop size (1,738 / 1,064 px).
- Public home has about 150 px of empty black space above the compliance strip ("GIGW 3.0 & UX4G aligned").
- Dashboard section labels run together: "1. ACTIVE GENERATORS (4)520 MW POOL" (no space).
- ✓ No page-level horizontal overflow at 375 px.

### Navigation and state
- Filters and tabs are not in the URL (Invoices was checked live).
- ✓ Destructive actions use `AlertPopup`, not `window.confirm` (0 uses).

### Touch / theming
- 0 `touch-action: manipulation`, 0 `safe-area-inset`.
- ✓ `color-scheme` and `theme-color` meta tags are set; dark selects are explicitly styled.

### Images
- 16 `<img>` tags, of which only 3 have `width`/`height` and 1 has `loading="lazy"`. Add dimensions to the logos and hero images to stop layout shift.

### Styling maintainability (not a guideline rule, but it drives most of the above)
- 6,736 inline `style={{…}}` and 754 inline hex colours. The worst are `SettlementTrail.jsx` (98 hex), the `*3D.jsx` explainer components (35–69 each) and `ui.jsx:486` (`#10b981`). This is why dark mode, contrast and the type floor had to be fixed with 206 `!important` overrides (`styles.css:3693+`).
- 1,140 inline `fontSize` values below 14. The global floor hides most of them on screen today, but every new screen reintroduces them.

---

## Taste review (design-taste-frontend)

What reads as deliberate:
- The login page: two calm panes, one primary button, demo accounts tucked behind a single select.
- The government-blue key colour (`#162F6A`) used with restraint; Noto Sans; readable sizes.
- Empty states have an illustration and a sentence instead of a bare "No data".

What reads as templated or "AI-made":
- **Too many labels on every block.** The public home shows "BETA" three times above the fold (header chip, eyebrow, title chip). Every card has an uppercase eyebrow, an icon in a coloured square and a count badge ("5"). Pick one label per block.
- **Neon "engine" panels inside a billing tool.** The `MacroEnergyGrid3D`, `*Corridor3D`, `*Pipeline3D` and `*ArchitectureDoc3D` components (about 10 files, 800–900 lines each) use glow, dashed animated wires and marketing copy ("LIVE PASS-THROUGH SYNCED", "Central Intermediary Engine"). On a commercial desk they look like a pitch deck and push the actual work down. A tab label like "Settlement Trail & 3D Pipeline" tells users about the technique, not the content.
- **Identical KPI tiles, no hierarchy.** The dashboard has 19 tiles of the same size and weight in a ragged last row. Two or three should lead ("Needs your action: 0 approvals, 5 overdue"); the rest can sit in a compact strip or a table.
- **Emoji in the command palette categories** (`PortalSearchModal.jsx:28-196`: ⚡📈). Use the icon set the sidebar already uses.
- **Header actions:** five buttons at the same visual weight on Invoices, which stack into a block of buttons on mobile. Keep "Generate Invoice" as the primary button and put Arrear, Supplementary and Receive Payment in a "More" menu.
- **On mobile, the whole first screen is chrome.** The GIGW strip takes 240 of 812 px and the action buttons take the rest; the first invoice row appears after scrolling. Collapse the GIGW strip into a single "Accessibility" button below 768 px.

## Suggested order of work
1. Quick wins (about half a day): items 1, 7, 10 and the `Loading…`/`−` fixes. These are mechanical changes and safe.
2. Shared components (about 1 day): modal sizing plus the unsaved-changes guard (4, 5), `Tab` ARIA and arrow keys, a `useUrlFilters` hook for 6.
3. Screen design (2–3 days): dashboard order and tile hierarchy (2, 8), invoice table columns (3), mobile header.
4. Ongoing: move inline styles and hex colours into classes and tokens, one file at a time, starting with `SettlementTrail.jsx` and the 3D components.
