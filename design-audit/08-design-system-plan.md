# 08 · Design-system implementation plan

Approved direction: Editorial Computing (`03-art-direction.md`, `tokens.json`). Figma is skipped for now; this document plus
`tokens.json` is the specification, and the running app with captured screenshots is the review environment. `tokens.json` stays in
the W3C draft format so a future Figma import needs no rework.

Order of work: **correctness fixes (07)** → **foundation (F1–F4)** → **Search** → **Preview** → **Library** → **Explore** → **Settings**.
Each stage is one or more small commits; visual and functional changes go in separate commits wherever practical.

---

## 1. Theme tokens and theme switching

**Files:** `src/styles/tokens.css` (rewritten), `src/styles/base.css`, `index.html`, `src/lib/theme.ts` (new, small), `SettingsView.tsx`.

- `tokens.css` defines the semantic tokens from `tokens.json`:
  - `:root` and `:root[data-theme="archive"]` → Archive values;
  - `:root[data-theme="obsidian"]` → Obsidian;
  - `@media (prefers-color-scheme: dark) { :root:not([data-theme]) { … Obsidian … } }` for "System".
- **Aliases for migration.** The old names (`--color-bg-0…4`, `--color-line-1…3`, `--color-text-1…4`, `--color-signal*`, `--color-amber/red/green`,
  `--text-*`, `--radius-*`) are redefined as `var()` references to the new tokens in a clearly marked block, so every existing component
  renders correctly in both themes on day one. Each later stage replaces old names in the files it touches; the alias block is deleted
  when `grep` finds no remaining use (acceptance AC-T5 below).
- `--color-file-*` family colours are removed in the Search stage (file type becomes a mono label).
- **Switching** (`theme.ts`): `'system' | 'archive' | 'obsidian'`, stored with the existing `createPersistedStore` (localStorage). A
  six-line inline script in `index.html` reads the stored value and sets `data-theme` before first paint (no flash). "System" removes the
  attribute. `color-scheme` is set to match so native controls and scrollbars follow.
- Tauri: the native window background is fixed in `tauri.conf.json`; changing it per theme would need Rust. Instead `body` paints
  `--bg` on first paint. No Rust change.

## 2. Typography and local font loading

- Add `@fontsource/instrument-serif` 5.3.0 (OFL-1.1, approved). Import only `400.css` and `400-italic.css`, Latin subset, in `src/main.tsx`
  next to the existing Geist imports. Vite bundles the woff2 files into `dist`; no network request at runtime.
- Licence: `core/scripts/notices.ts` already collects UI production dependencies; regenerate THIRD_PARTY_NOTICES.md and confirm the OFL
  text for Instrument Serif appears (check in the commit).
- Fallbacks as in `03-art-direction.md` §4; `font-display: swap` (Fontsource default); `font-synthesis: none` on serif styles so no fake bold.
- Type tokens: `--t-display`, `--t-title`, `--t-heading`, `--t-reading`, `--t-quote`, `--t-body`, `--t-small`, `--t-caption`, `--t-micro` as
  `font` shorthands, plus helper classes in `base.css` (`.t-display`, `.t-caption`, …) for the few places a class is simpler than a rule.
- Base: `body` uses `--t-body`, `--ink` on `--bg`; `font-variant-numeric: tabular-nums` on `.mono` and tables;
  `text-rendering: optimizeLegibility` for serif only.
- Measured: font payload must stay ≤ 120 KB added (AC-P1).

## 3. Application shell and navigation

**Files:** `src/app/App.tsx`, `App.css`, `src/layout/Sidebar.tsx/.css`, `src/layout/Topbar.*` (removed), `src/brand/Wordmark`.

- Remove the top bar; its two jobs move: the page title into each view's masthead, the runtime label into the sidebar status line.
- Sidebar (`--surface`, 232 px, one `--rule` on its right):
  - Wordmark "DEADDROP" set in Geist 600 caps with tracking, tagline omitted in the sidebar (it appears on the Search landing).
  - Primary nav: **Search**, **Library**, and **Explore** / **Collections** only once their pages exist (no entries that lead to an
    apology). Library type filters move into the Library page.
  - Selected item: `--signal-wash` background + 2 px `--signal` left edge. Hover: `--sunken`.
  - Bottom: status line (index state, file count, runtime/model) and Settings. The core-health banner keeps its current behaviour.
  - Collapsed rail (56 px, `Ctrl B` unchanged) with tooltips showing label and shortcut.
- Routes (`parseHash`) unchanged; `#/explore` and `#/collections` are added only with their stages.

## 4. Grid and responsive layout

- A `Page` layout primitive (`src/layout/Page.tsx`, ~30 lines): masthead (2 px ink rule, title in serif, optional meta on the right) and a
  12-column CSS grid body: `grid-template-columns: repeat(12, minmax(0, 1fr)); column-gap: var(--gutter)`, margins 40 px at ≥ 1440 px
  window width, 32 px below, `max-width: var(--content-max)` (1240 px).
- Reading measure: `.measure { max-width: 68ch }` for prose; tables may span.
- Preview panel: CSS variable `--preview-w` (default 400, 320–560) set by a drag handle with keyboard support (arrow keys ±16 px);
  stored per user. Docked at ≥ 1360 px; below it the panel is a right-side overlay sheet with a scrim, `Esc` closes, focus is trapped
  while open and returned on close.
- Breakpoints are window-width container queries on the workspace (`container-type: inline-size`), so the collapsed sidebar gives
  content the space.
- Verified at 1280×800, 1440×900, 1920×1080 (the three capture sizes) plus a 1100 px spot check.

## 5. Shared component language

Built once in `src/components/` and used by every screen; the dev fixtures page (`#/fixtures`) shows each in both themes and becomes
the visual regression page.

| Component | Replaces | Notes |
|---|---|---|
| `Button` (primary / secondary / quiet) | current `Button` variants | Primary = Signal fill, max one per view |
| `IconButton` | current | 32 px target, tooltip required (prop) |
| `SegmentedControl` | answer-mode tabs | single line; overflow → "More" menu; roving tabindex |
| `Masthead` | `Topbar` | in `Page` |
| `SectionLabel` | uppercase mono labels | Geist small caps (`--t-caption`) |
| `Rule` | ad-hoc borders | `--rule` / `--rule-strong` / masthead |
| `Citation` | boxed `[1]` chips | superscript mono, states in §6 |
| `SourceList` | answer sources row | numbered, journal style |
| `Quotation` | extract items | serif italic, 2 px ink left rule, source line |
| `ClaimLabel` | `gen-kind` | Quoted / Stated / Inferred vocabulary |
| `FileTypeLabel` | `FileGlyph` colours | mono extension (`PDF`) |
| `DataTable` | comparison table, details, model table | caption head, mono numerics right-aligned |
| `Chip` | concept bullets | `--mineral-wash`, pill |
| `MetaRow` | details table rows | label / mono value |
| `EmptyState` | dotted-grid empty state | serif line, reason, actions |
| `ProgressRule` | spinners / bars | 1–2 px ink rule, `role="progressbar"` |

Existing behaviour inside components (ARIA, keyboard handlers, `openPolicy`) is moved, not rewritten.

## 6. Interaction states

One table, applied everywhere:

| State | Treatment |
|---|---|
| Hover | background `--sunken` on rows and quiet controls; underline on text links; no colour change of text |
| Focus-visible | 2 px `--signal` outline, 2 px offset (`:focus-visible` only); never removed |
| Pressed | `transform: scale(0.98)` on buttons, 120 ms |
| Selected (nav, row, active citation) | `--signal-wash` background + 2 px `--signal` left edge (rows) or underline (citations) |
| Current source open in preview | its citations and source-list entry show the selected state |
| Disabled | `--ash` text, outline `--rule`, `cursor: not-allowed`, `aria-disabled` where it must stay focusable |
| Loading | `ProgressRule` under the masthead; skeleton rows only for results |
| Error | `--error` text with an explicit sentence; never colour alone |

## 7. Accessibility and contrast

- `tools/contrast.mjs` becomes a unit test (`design-audit/tools` → `src/styles/contrast.test.ts`) that reads `tokens.json` and asserts the
  pairs we actually use: body text ≥ 4.5:1, UI boundaries and large text ≥ 3:1, in both themes. `--sunken` is exempt from body text by rule.
- Keyboard: every existing shortcut kept (`Ctrl K`, `Ctrl B`, arrows in the combobox, `Esc`); new: `?` shortcuts overlay, arrow keys on the
  preview resize handle and segmented control.
- Screen readers: masthead titles are `h1`; answer sections are labelled regions; claim labels are text, not colour; tables have
  `scope`; the overlay preview is a `dialog` with `aria-modal`.
- `prefers-reduced-motion`: existing zero-duration override kept; transforms removed.
- Windows High Contrast (`forced-colors: active`): rules and focus rings use `CanvasText`/`Highlight`; spot check once per stage.
- Text zoom: layouts verified at 125% (common Windows scaling) during capture.

## 8. Preserving Phase 1 and 2 functionality

- Everything in `05-functionality.md` §1 is the regression list. Each stage runs `npm test`, `npm run typecheck`, `npm run lint`,
  `npm run build` before commit.
- No changes to the RPC contract in visual commits. Data changes (07 fixes, M1–M15) are separate commits with their own tests.
- UI tests that assert on class names or copy are updated in the same commit as the change, never deleted; tests asserting behaviour
  (citation opens preview, Stop cancels, abstention never calls the model, injection note) must pass unchanged.
- A smoke script of the live dev bridge (the capture harness) runs the real flow: search → quoted answer → generated answer → citation →
  preview → settings model manager.

## 9. Stage gates (every major stage)

1. Implement.
2. Capture: `node design-audit/tools/capture.mjs all` at 1920×1080, 1440×900 and 1280×800, **in both themes** (the harness gains a
   theme argument in F1), into `design-audit/screens/<stage>/`.
3. Compare against the spec: a checklist per stage (§10) plus the relevant acceptance criteria in `06-implementation-plan.md`.
4. Critique the captures in writing (`design-audit/reviews/<stage>.md`: what is off, why, fix) and make at least one refinement pass.
   Re-capture after each pass.
5. Regression: tests, type-check, lint, build, the live smoke flow.
6. Commit visual work and functional work separately; captures of the final pass are committed with the review note.

## 10. Stages and their checklists

| Stage | Scope | Done when |
|---|---|---|
| **F1 Tokens & themes** | §1, §2, theme setting, harness theme argument | App renders in both themes with aliases; fonts local; contrast test green; no visual regressions beyond the palette and type |
| **F2 Shell** | §3, §4 (`Page`, grid, preview panel, overlay sheet) | No top bar; one left edge per column; no dead gap > 2 columns at 1920; answer ≥ 600 px at 1280 |
| **F3 Components** | §5, §6 on the fixtures page | Every component shown in all states, both themes |
| **S Search** | landing, results, answer article, margin column, citations, trust vocabulary, empty/insufficient states | AC-S1–S6; captures 01–08 reviewed |
| **P Preview** | sheet layout, cited passage, labelled "Found by", no roadmap copy, Markdown markers stripped | captures 06–07 reviewed |
| **L Library** | register layout; needs M2 (`documents.list`) as its own functional commit first | Real list, grouped, filters in page |
| **E Explore** | needs M8–M9 (roadmap phases 3–4); design spec in `04-screens.md` §2 | Separate plan when the concept layer lands |
| **T Settings** | sections, model manager table, units (M14), theme control, exclusions (M7) | captures 10–11 reviewed |
| **Cleanup** | remove aliases and remaining raw sizes/colours | AC-T1, AC-T2, AC-T5 |

Additional acceptance criterion: **AC-T5** the alias block is gone and `grep -rE "--color-(bg|line|text|signal|amber|red|green|file)" src`
returns nothing.
