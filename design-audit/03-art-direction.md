# 03 · Art direction: Editorial Computing

**Status: proposed design.** Nothing in this file is implemented. Machine-readable tokens: [`tokens.json`](tokens.json).
Contrast values below were computed with [`tools/contrast.mjs`](tools/contrast.mjs) (WCAG 2.x relative luminance).

## 1. The idea

> **DEADDROP — Information, recovered.**

DeadDrop reads your files and hands back evidence. The interface should feel like the **reading room of an archive**, run with the
discipline of a **scientific instrument**: quiet paper, black ink, one red pencil mark where it matters, and every number and source
accounted for.

Three references, and what each contributes:

| Reference | What we take | What we leave |
|---|---|---|
| Swiss / International style | One hard left edge, a strict grid, flush-left ragged-right text, hierarchy by size and position rather than boxes | Poster-scale type everywhere |
| Editorial (scholarly journals, good newspapers' long reads) | Serif headlines, a measured reading column, footnotes and marginalia, numbered sources, a byline of method | Decorative drop caps, ornaments |
| Scientific instruments & information visualisation (lab equipment labels, Tufte, Bertin) | Labelled scales, small multiples, data-ink economy, mono numerals in tables | Skeuomorphism, glow, gauges |

Rules that follow from it:
1. **Hierarchy by type and space, not by containers.** Hairline rules divide; cards are the exception.
2. **One accent with one meaning.** Signal (terracotta) marks *the current selection and the single primary action*. Nothing else.
3. **Sources are first-class typography.** Citations look like footnotes in a journal, not like buttons.
4. **Mono is for measurements.** Numbers, sizes, paths, timings, hashes, keys. Never sentences.
5. **Honesty is visible.** Quoted, stated, inferred and removed are a typographic system (§6.4), not colours alone.
6. **No glow, no gradients, no blur, no cyan, no violet, no electric blue.** Shadows only on things that float (menus, sheets).

## 2. Themes

**Archive (light) is the primary theme**: warm paper, near-black ink. **Obsidian (dark)** is a true companion, not an inversion:
warm black, bone ink, a lighter terracotta. The theme follows the OS by default with a manual override in Settings.

## 3. Colour tokens

Naming is semantic. During migration the old names (`--color-bg-0` …) are aliased to these (see `06-implementation-plan.md` P1).

### 3.1 Archive (light)

| Token | Hex | Role | Contrast notes |
|---|---|---|---|
| `--bg` | `#F3EFE6` | Window background (Archive paper) | — |
| `--surface` | `#EAE4D8` | Sidebar, table header band, selected row | ink 14.4, ash 5.0 |
| `--sunken` | `#E0D9CA` | Inputs, segmented-control track | **controls only**: ash 4.1, signal 4.1 fail body-text 4.5 |
| `--paper` | `#FBF8F2` | Raised reading surfaces: preview sheet, menus, quotation blocks | ink 17.2 |
| `--ink` | `#17150F` | Primary text | 15.9 on bg |
| `--ink-2` | `#4A453B` | Secondary text | 8.3 on bg |
| `--ash` | `#655F53` | Tertiary text, metadata, captions | 5.5 on bg (AA body) |
| `--rule` | `#D3CBBA` | Hairline dividers (decorative, not a control boundary) | 1.4 on bg |
| `--rule-strong` | `#857D6A` | Table head rule, control outlines | 3.6 on bg (≥ 3:1 for control boundaries). Amended in implementation from #A79E8B (2.3) |
| `--signal` | `#B3401C` | Terracotta: current selection, one primary action, focus ring | 5.0 on bg; 4.1 on sunken (UI only) |
| `--signal-ink` | `#FBF8F2` | Text on signal fill | 5.4 |
| `--signal-wash` | `#F2DCD0` | Selected nav item / active citation background | — |
| `--mineral` | `#46645E` | Data marks: retrieval signals, charts, graph edges, concept chips | 5.6 on bg |
| `--mineral-wash` | `#DCE3DE` | Mineral fills (bars, chip backgrounds) | — |
| `--success` | `#3B6B35` | Indexed, verified, complete | 5.5 on bg |
| `--warning` | `#7A520A` | Partial coverage, indexing, stale | 6.0 on bg |
| `--error` | `#A1281B` | Failed, removed claims | 6.5 on bg |
| `--marker` | `#F1DFAE` | Search-term highlight background (ink text) | ink on marker 13.8 |

### 3.2 Obsidian (dark)

| Token | Hex | Role | Contrast notes |
|---|---|---|---|
| `--bg` | `#121110` | Window | — |
| `--surface` | `#1A1917` | Sidebar, table head band | — |
| `--sunken` | `#232220` | Inputs, tracks | ash 4.4 (controls only) |
| `--paper` | `#1C1B18` | Preview sheet, menus, quotation blocks | ink 14.4 |
| `--ink` | `#EEEAE1` | Primary text | 15.7 on bg |
| `--ink-2` | `#B7B1A5` | Secondary | 8.8 |
| `--ash` | `#8C8679` | Tertiary | 5.2 |
| `--rule` | `#2F2D29` | Hairlines | 1.4 |
| `--rule-strong` | `#706A60` | Strong rules, control outlines | 3.6 on bg, ≥ 3.0 on paper. Amended from #4A463F (2.0) |
| `--signal` | `#E07246` | Terracotta, lifted for dark | 6.0 |
| `--signal-ink` | `#121110` | Text on signal | 6.0 |
| `--signal-wash` | `#3A2219` | Selected backgrounds | — |
| `--mineral` | `#8FB2A9` | Data marks | 8.2 |
| `--mineral-wash` | `#1F2A27` | Mineral fills | — |
| `--success` | `#7FBA76` | — | 8.3 |
| `--warning` | `#DCA545` | — | 8.5 |
| `--error` | `#E8765F` | — | 6.5 |
| `--marker` | `#4A3E1C` | Highlight background | ink on marker 8.8 |

Ratios are against `--bg` unless noted. All text/background pairs used for body text pass **4.5:1** in both themes; pairs marked "controls only" pass the 3:1 non-text and large-text
threshold and must not carry body text.

### 3.3 Semantic states (both themes, built from the base tokens)

| State | Treatment |
|---|---|
| Search-term highlight | `--marker` background, ink text, no bold, no underline |
| Citation (resting) | Geist Mono 11/1 superscript, `--ink-2`, 1 px `--rule-strong` underline |
| Citation (hover/focus) | `--signal` text and underline; the cited passage in the preview gets a `--signal-wash` left bar |
| Citation (active: its source is open) | `--signal-wash` background |
| Evidence: quoted (verbatim) | Serif italic in a `--paper` block with a 2 px `--ink` left rule |
| Claim: stated | Body text, margin label "Stated" in ash small caps |
| Claim: inferred | Body text, margin label "Inferred" in `--warning`, dotted underline under the claim |
| Claim: removed | Listed in the method footer, struck through in `--ash`, label in `--error` |
| Coverage: sufficient / partial / insufficient | Plain sentence in the byline; a 3-step mark (●●● / ●●○ / ●○○) in `--mineral` |
| Focus ring | 2 px `--signal` outline, 2 px offset, on every interactive element |
| Selected row / nav | `--signal-wash` background, 2 px `--signal` left edge |
| Disabled | `--ash` text, no outline, `cursor: not-allowed` |

File-family colours are retired; the file type is shown as a mono extension label (`PDF`, `DOCX`, `MD`).

## 4. Typography

| Family | Use | Weights | Source & licence |
|---|---|---|---|
| **Instrument Serif** | Display, page titles, answer headline, quotations (italic), empty-state questions | 400, 400 italic (the only cuts that exist) | `@fontsource/instrument-serif` 5.3.0, **OFL-1.1**. Not installed yet |
| **Geist** (variable) | UI, body, buttons, labels | 400, 500, 600 | `@fontsource-variable/geist` (installed), **OFL-1.1** |
| **Geist Mono** (variable) | Numbers, paths, sizes, timings, keys, citations | 400, 500 | `@fontsource-variable/geist-mono` (installed), **OFL-1.1** |

All three are bundled locally (no Google Fonts request at runtime; the app is offline). Their OFL notices go into
THIRD_PARTY_NOTICES.md through `core/scripts/notices.ts` (it already handles the Geist packages).

Fallback stacks:
- serif: `"Instrument Serif", "Iowan Old Style", "Palatino Linotype", Georgia, serif`
- sans: `"Geist Variable", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`
- mono: `"Geist Mono Variable", "Cascadia Mono", Consolas, ui-monospace, monospace`

Because Instrument Serif has only one weight, hierarchy in serif comes from **size and italic only**; never fake bold it
(`font-synthesis: none` on serif elements).

### 4.1 Scale (8 steps + one fluid display)

| Token | px / line-height | Family · weight | Use |
|---|---|---|---|
| `--t-display` | `clamp(40px, 2.6vw + 10px, 60px)` / 1.02, tracking −0.01em | Serif 400 | Landing question, page titles (Library, Explore) |
| `--t-title` | 28 / 1.12 | Serif 400 | Answer headline, document title in preview, section openers |
| `--t-heading` | 21 / 1.24 | Serif 400 | Sub-sections in answers, empty-state lines |
| `--t-reading` | 16 / 1.6 | Sans 400 | Answer prose, claims, passages, quotations (serif italic 17/1.55) |
| `--t-body` | 14 / 1.5 | Sans 400; 500 for emphasis | UI text, result titles, table cells, settings |
| `--t-small` | 13 / 1.45 | Sans 400 | Result snippets, secondary lines, buttons |
| `--t-caption` | 12 / 1.4 | Sans 500, small caps (`font-variant-caps: all-small-caps`, +0.04em) | Section labels, margin labels ("Stated") |
| `--t-micro` | 11 / 1.3 | Mono 400, tabular | Citations, timings, sizes, keyboard keys. Minimum size in the app |

No other sizes. No half pixels. Mono always with `font-variant-numeric: tabular-nums`. Uppercase letter-spaced mono labels are retired
in favour of Geist small caps.

## 5. Layout system

### 5.1 Shell

```
┌─────────────┬─────────────────────────────────────────────────────────┬───────────────┐
│ Sidebar     │ Workspace (12-col grid)                                 │ Preview sheet │
│ 232 px      │ margins 40 px (≥1440) · 32 px (<1440) · gutter 24 px    │ 400 px        │
│ (56 col-    │                                                         │ 320–560,      │
│ lapsed)     │                                                         │ resizable     │
│             │                                                         │               │
│ status line │                                                         │               │
└─────────────┴─────────────────────────────────────────────────────────┴───────────────┘
```

- **No top bar.** The page title is part of the content. The window's own title bar is the OS's.
- **Sidebar** (`--surface`): wordmark, primary nav (Search, Explore, Library, Collections), then Settings; at the bottom a two-line status:
  index state and runtime (`Indexed · 8 files · 2 min ago` / `Model: Qwen2.5 1.5B · GPU`). Divided from the workspace by a single `--rule`.
- **Preview sheet** (`--paper`): docked at ≥ 1360 px window width; below that it becomes an overlay sheet from the right (with a scrim) so
  the reading column never drops below 600 px.

### 5.2 Grid and measures

- 12 columns, 24 px gutters, inside the margins above. Content max width **1240 px** (landing, Library, Explore); centred only when wider.
- Reading measure: prose **max 68ch** (≈ 680 px at 16 px). Tables and figures may span the full grid.
- Search results layout (≥ 1440): answer in columns 1–8, a **margin column** 9–12 for sources, concepts and method notes (marginalia). At
  1280 the margin column folds below the answer.
- Baseline: 4 px. Spacing tokens keep the existing convention `--space-N` = N × 4 px: 1, 2, 3, 4, 6, 8, 12, 16, 24 (4 … 96 px).
- One left edge per column: every element in a column starts at its x; icons and back arrows hang outside it in the margin.

### 5.3 Dividers, depth and shape

- Rules: 1 px `--rule` between sections; 1 px `--rule-strong` under table heads and above footers; a 2 px `--ink` rule only above the
  page title (the "masthead" rule).
- Radii: `--r-0` 0 for panels, tables, sheets and quotations; `--r-1` 2 px for inputs and buttons; `--r-pill` 999 px for chips only.
- Shadow: one token, `--shadow-float: 0 1px 0 var(--rule), 0 12px 32px -12px rgb(23 21 15 / .18)` (dark: alpha .5), for menus and the
  overlay sheet only.

## 6. Component language

### 6.1 Controls
- **Search field**: no box. A 1 px `--rule-strong` bottom rule that becomes 2 px `--ink` on focus; 21 px serif placeholder on the landing,
  16 px sans in results. Shortcut hint `Ctrl K` as a `--t-micro` key at the right.
- **Buttons**: *Primary* (one per view): `--signal` fill, `--signal-ink` text, 2 px radius, 32 px high. *Secondary*: 1 px `--rule-strong`
  outline, ink text. *Quiet*: text only with an underline on hover. Icons are 16 px, 1.5 px stroke (Lucide, already used).
- **Segmented control** (answer style): `--sunken` track, the active segment in `--paper` with ink text. One line, never wraps; overflow goes
  to a "More" menu.
- **Chips** (concepts, filters): pill, `--mineral-wash` background, ink text, 24 px high.

### 6.2 Lists and tables
- Result row: mono extension label (`PDF`) in a 40 px gutter, title in `--t-body` 500, path in `--t-micro` ash, snippet in `--t-small` with
  marker highlights, right-aligned metadata (date, size) in mono. 1 px rule between rows, no cards.
- Tables: head row `--t-caption` small caps over a `--rule-strong` rule; numbers right-aligned in mono; row hover `--surface`.

### 6.3 Citations and sources
- Inline citation: superscript mono numeral (`¹`) with underline (§3.3). Several: `¹ ³`. In tables: one citation column at the right edge.
- Source list (margin column): numbered like journal references: `1  pn-junction.md — EEE / Semester 3 · p. 2`.
- One source for the whole answer: the byline says "From 1 document", and per-claim marks are hidden (toggle "Show citations").

### 6.4 Trust vocabulary (answers)
- **Quoted**: the file's words, serif italic in a quotation block with the source beneath.
- **Stated**: the model's sentence, closely supported by one passage. Margin label "Stated".
- **Inferred**: supported across passages. Margin label "Inferred" in `--warning` plus a dotted underline.
- **Removed**: listed in the method footer ("2 statements removed: not found in your files"), expandable.
- The coverage sentence and these labels must never disagree (critique C2).

### 6.5 Motion
- Durations: `--d-fast` 120 ms (hover, press), `--d-base` 180 ms (menus, segmented control), `--d-slow` 240 ms (sheet in/out).
- Easing: the existing `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for enter and exit (exits at 0.75× the duration); no ease-in in UI.
- Animate only `opacity` and `transform`. The generated answer fades in as a block (no typewriter effect, no per-word streaming jitter).
- Loading: a 1 px ink progress rule under the masthead, not spinners; skeletons only for result rows.
- `prefers-reduced-motion: reduce`: all durations 0 except opacity fades (≤ 120 ms).
