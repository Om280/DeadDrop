# 03 · Art direction: Editorial Computing

**Status: proposed design.** Nothing in this file is implemented. Machine-readable tokens: [`tokens.json`](tokens.json).
Contrast values below were computed with [`tools/contrast.mjs`](tools/contrast.mjs) (WCAG 2.x relative luminance).

## 1. The idea

> **DEADDROP — Information, recovered.**

DeadDrop reads your files and hands back evidence. The interface should feel like the **reading room of an archive**, run with the
discipline of a **scientific instrument**: quiet graphite and ink, one coral mark where it matters, and every number and source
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

**Decision (2026-11-25): Graphite.** The owner chose the neutral graphite + terracotta-coral palette (a Gemini proposal,
compared with the earlier Archive/Obsidian palette in `screens/graphite/decision/` before adoption). Type, layout and
components are unchanged; only colour moved. **Graphite** (dark) uses the supplied values; **Graphite Light** is a designed
counterpart (cool neutral paper, graphite ink), not an inversion. The theme follows the OS by default (System), with Light and
Dark in Settings.

Coral is a signal: the selected item, focus, and the one primary action per view. Data marks use a neutral slate so coral stays
meaningful. Text on solid coral is `#232426`, never white (4.98:1 vs 3.12:1).

Adjustments from the supplied values, all for contrast:
- Dark muted text `#8A8F94` → `#8E9398` (4.30 → 4.52 on elevated surfaces).
- Light needs two corals: `#D97757` for solid fills, `#A84B2A` for coral as text, focus and edges (`#D97757` reaches only
  2.8:1 on a light canvas). Hence the extra tokens `--signal-fill` and `--signal-hover`.
- Dark coral as text measures 4.49 on elevated surfaces, so it is never used for body text there (focus rings need 3:1).
- The supplied success/warning/error (`#4ADE80`, `#FACC15`, `#F87171`) are kept for dark; they are bright, so status text should
  stay short.

## 3. Colour tokens

Naming is semantic. The 0.1 names are aliased to these until the cleanup stage. Ratios computed from the shipped values.

### 3.1 Graphite Light

| Token | Hex | Role | Contrast |
|---|---|---|---|
| `--bg` | `#F5F5F4` | Canvas | — |
| `--surface` | `#EBEBE9` | Sidebar, preview panel | — |
| `--paper` | `#FFFFFF` | Elevated: menus, quotations, active segment | — |
| `--sunken` | `#E4E4E2` | Hover, control tracks | — |
| `--input` | `#FFFFFF` | Inputs | — |
| `--ink` | `#1E1F21` | Primary text | 15.1 on canvas, 16.5 elevated |
| `--ink-2` | `#4D5156` | Secondary text | 7.3 on canvas, 8.0 elevated |
| `--ash` | `#62666B` | Muted text, metadata | 5.3 on canvas, 5.8 elevated |
| `--rule` | `#DCDCDA` | Understated hairline | — |
| `--rule-strong` | `#80848A` | Interactive boundaries | 3.4 on canvas |
| `--signal` | `#A84B2A` | Coral as text, focus ring, selection edge | 5.2 on canvas, 4.7 sidebar |
| `--signal-fill` | `#D97757` | Solid coral: the one primary action | — |
| `--signal-hover` | `#E08668` | Primary action, hover | — |
| `--signal-ink` | `#232426` | Text on coral | 5.0 on coral |
| `--signal-wash` | `#F6E3DA` | Selected row / nav background | — |
| `--mineral` | `#4F5F69` | Data marks (neutral slate) | 6.1 on canvas, 6.6 elevated |
| `--mineral-wash` | `#E2E7EA` | Data-mark fills, chips | — |
| `--success` | `#166534` | Indexed, verified | 6.5 on canvas, 7.1 elevated |
| `--warning` | `#854D0E` | Partial coverage, removed claims | 6.3 on canvas, 6.9 elevated |
| `--error` | `#B91C1C` | Failed | 5.9 on canvas, 6.5 elevated |
| `--marker` | `#FBE7A6` | Search-term highlight | ink 13.4 |

### 3.2 Graphite (dark)

| Token | Hex | Role | Contrast |
|---|---|---|---|
| `--bg` | `#232426` | Canvas | — |
| `--surface` | `#1B1C1E` | Sidebar, preview panel | — |
| `--paper` | `#2A2C2E` | Elevated: menus, quotations, active segment | — |
| `--sunken` | `#2F3134` | Hover, control tracks | — |
| `--input` | `#1E1F21` | Inputs | — |
| `--ink` | `#ECEEED` | Primary text | 13.3 on canvas, 12.0 elevated |
| `--ink-2` | `#9CA0A4` | Secondary text | 5.9 on canvas, 5.3 elevated |
| `--ash` | `#8E9398` | Muted text, metadata | 5.0 on canvas, 4.5 elevated |
| `--rule` | `#3A3C40` | Understated hairline | — |
| `--rule-strong` | `#75797E` | Interactive boundaries | 3.5 on canvas |
| `--signal` | `#D97757` | Coral as text, focus ring, selection edge | 5.0 on canvas, 5.5 sidebar |
| `--signal-fill` | `#D97757` | Solid coral: the one primary action | — |
| `--signal-hover` | `#E08668` | Primary action, hover | — |
| `--signal-ink` | `#232426` | Text on coral | 5.0 on coral |
| `--signal-wash` | `#3D2D27` | Selected row / nav background | — |
| `--mineral` | `#9AA8B2` | Data marks (neutral slate) | 6.4 on canvas, 5.8 elevated |
| `--mineral-wash` | `#2E3438` | Data-mark fills, chips | — |
| `--success` | `#4ADE80` | Indexed, verified | 8.9 on canvas, 8.0 elevated |
| `--warning` | `#FACC15` | Partial coverage, removed claims | 10.1 on canvas, 9.2 elevated |
| `--error` | `#F87171` | Failed | 5.6 on canvas, 5.1 elevated |
| `--marker` | `#4A4024` | Search-term highlight | ink 8.8 |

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
| **Newsreader** (variable) | Display, page titles, answer headline, quotations (italic), empty-state questions | 450 display and titles, 500 headings, 400 italic | `@fontsource-variable/newsreader` 5.3.0 (installed), **OFL-1.1**. Replaced Instrument Serif on 2026-12-01, the owner's choice |
| **Geist** (variable) | UI, body, buttons, labels | 400, 500, 600 | `@fontsource-variable/geist` (installed), **OFL-1.1** |
| **Geist Mono** (variable) | Numbers, paths, sizes, timings, keys, citations | 400, 500 | `@fontsource-variable/geist-mono` (installed), **OFL-1.1** |

All three are bundled locally (no Google Fonts request at runtime; the app is offline). Their OFL notices go into
THIRD_PARTY_NOTICES.md through `core/scripts/notices.ts` (it already handles the Geist packages).

Fallback stacks:
- serif: `"Newsreader Variable", "Iowan Old Style", "Palatino Linotype", Georgia, serif`
- sans: `"Geist Variable", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`
- mono: `"Geist Mono Variable", "Cascadia Mono", Consolas, ui-monospace, monospace`

Hierarchy in serif comes from **size and italic**; its weights are set by the type tokens only, never faked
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
