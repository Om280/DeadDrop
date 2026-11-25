# 06 · Implementation plan and acceptance criteria

**Nothing in this plan has been started.** Each phase is a separate change, reviewed in the running app against the screenshots in
`screens/` (re-captured with `tools/capture.mjs`) before the next begins. Phases P1–P5 are UI-only; they do not wait on the core work.

## Phases

### P0 · Preconditions (before any UI change)
- Phase 1 and 2 work committed (with your approval), so the redesign is reviewable as its own diff.
- Add `@fontsource/instrument-serif` 5.3.0 (OFL-1.1) as a dependency (needs your approval: new npm dependency). Regenerate
  THIRD_PARTY_NOTICES.md.
- Extend `tools/capture.mjs` with both themes and a fixed seed corpus so before/after captures are comparable.

### P1 · Tokens and theming (foundation)
- Rewrite `src/styles/tokens.css` with the semantic tokens from `tokens.json`: `:root` = Archive, `[data-theme="obsidian"]` and
  `@media (prefers-color-scheme: dark)` = Obsidian.
- Keep the old names as aliases (`--color-bg-0: var(--bg)` …) so every component keeps rendering; remove aliases in P5.
- Type tokens (`--t-*` as font shorthand or size/line-height pairs), spacing, radii, motion. Font-face imports in `base.css`.
- Theme setting (M11): store in the persisted store; set `data-theme` before first paint (inline script in `index.html`).
- Exit: app renders in both themes with no component changes; no raw hex outside `tokens.css` (AC-T2).

### P2 · Shell
- Remove `Topbar`; page titles move into views. Sidebar: new nav (Search, Explore, Library, Collections shown only when implemented),
  status line, collapsed rail with tooltips.
- Workspace grid (12 columns), margins, measure; resizable preview with docking breakpoint 1360 px and overlay sheet below.
- Exit: AC-L1–L4.

### P3 · Search
- Landing (two columns, numbered recent questions, library register using `stats`; "Recently added" hidden until M1).
- Search field restyle; suggestions on focus (M13).
- Results: answer article structure, margin column, citation superscripts, trust vocabulary, one-line answer-style control,
  insufficient/empty states, method footer. Fix the table header (M5) with a test.
- Exit: AC-S1–S6, existing `GeneratedAnswer` and `AnswerPanel` tests updated and passing.

### P4 · Preview, Settings, model manager
- Preview sheet layout, stripped Markdown markers, single highlight, labelled "Found by", no roadmap copy.
- Settings in-page index; model manager comparison table; byte units (M14) with a test.

### P5 · Library and cleanup
- Library register once M2 exists (until then: the list of folders and `documents.problems`, not an apology).
- Remove token aliases and every remaining raw `font-size`; delete file-family colours; motion audit (Emil skills: review-animations).

### Core work (parallel, separate approvals): M1–M4, M6, M7 small RPCs; then roadmap phase 3 (M8) → Explore (M9) → Collections (M10).

## Acceptance criteria (measurable)

**Tokens and type**
- **AC-T1** No `font-size` declarations outside `tokens.css`; every text style uses one of the 9 type tokens. Check:
  `grep -rn "font-size" src --include=*.css | grep -v tokens.css` returns nothing.
- **AC-T2** No hex or `rgb(` colour literals outside `tokens.css`. Same grep for `#[0-9a-fA-F]{3,6}` and `rgb(`.
- **AC-T3** Exactly three radii in use (0, 2 px, 999 px).
- **AC-T4** Mono is not used on any element whose text contains a sentence (manual review list in the PR).

**Colour and accessibility**
- **AC-A1** Every text/background pair used for body text ≥ 4.5:1 and every UI boundary or large text ≥ 3:1 in both themes
  (`tools/contrast.mjs` extended to the final token pairs, run in CI as a unit test).
- **AC-A2** Signal appears at most once per view as a fill (the primary action), plus selection and focus. Verified on every captured state.
- **AC-A3** Every interactive element reachable by keyboard with a visible 2 px focus ring; no keyboard traps; existing ARIA tests pass.
- **AC-A4** Explore has a list alternative exposing the same topics, concepts and evidence to screen readers.
- **AC-A5** `prefers-reduced-motion` removes all transforms; verified by an emulated capture.

**Layout**
- **AC-L1** At 1280×800, 1440×900 and 1920×1080, in both themes: no horizontal scroll, no wrapped tabs or segmented controls, no text
  clipped (captures reviewed side by side with `screens/`).
- **AC-L2** The answer column is never narrower than 600 px; prose lines never exceed 72 characters.
- **AC-L3** All elements in a column share one left edge (±0 px), checked in DevTools on captures 03–06 equivalents.
- **AC-L4** At 1920×1080, no horizontal dead gap wider than 2 grid columns between content and preview.

**Search and answers**
- **AC-S1** A claim that duplicates a quoted-extract sentence appears once on screen (test with the forward/reverse-bias fixture).
- **AC-S2** The coverage byline and the claim labels never contradict (test: partial coverage with stated claims renders a reason, not a
  generic warning).
- **AC-S3** With one source, the answer shows no per-claim citation marks by default and states "From 1 document".
- **AC-S4** The comparison table's column heads are the compared subjects (unit test, M5).
- **AC-S5** No string containing "phase" (roadmap language) in any user-visible copy (grep over `src/**/*.tsx` excluding tests and `dev/`).
- **AC-S6** Time from Enter to the quoted answer on screen unchanged from today (± 10%) on the dev corpus.

**Performance and safety**
- **AC-P1** Bundle size increase from fonts ≤ 120 KB (woff2, Latin subsets only).
- **AC-P2** No network request at runtime other than the two explicit model downloads (existing test plus a check that no font URL is remote).
- **AC-P3** All existing tests pass (205 + updated UI tests); type-check clean; production build OK.
