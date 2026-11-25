# Review · Design-system foundation (F1–F3)

Commits: 9e5cd52 (tokens, themes, fonts), e60cda4 (components, states), 860d425 (shell, preview), 66ad746 (refinement pass),
plus the final layout fix in the commit that adds this note. Captures: `screens/foundation/`, 13 states × 2 themes × 3 sizes
(78 PNGs, `index-all-archive.json`, `index-all-obsidian.json`), real dev-bridge app with the real Qwen2.5 1.5B model.

## What the foundation covers, and what it does not yet
Done: tokens and both themes, pre-paint theme selection, local Instrument Serif, type scale, 12-column `Page`/`grid12`, shell and
navigation, the shared components, interaction states, contrast test, resizable and overlay preview.
Not done by design (next stages): the Search, Preview, Library and Settings *screens* still use their 0.1 layouts on the new tokens
(through aliases). So the captures show the new palette, type, shell and states, but old screen composition.

## Refinement passes (what the captures showed, what changed)
| Pass | Seen in captures | Change |
|---|---|---|
| 1 | Blank page | Vite had cached an empty read of a file written mid-save; re-saved. Not a code fault |
| 2 | Terracotta concept bullets, citation boxes, "Found by" bars, Privacy bullets, "Recommended" label: the 0.1 accent alias pointed at Signal | Old accent → Mineral; old accent line → strong rule. Signal now only on selection, focus and primary action (AC-A2) |
| 2 | Section labels ("INDEX", "FOLDERS") about 8 px tall | Geist has no small-caps glyphs, so they were synthesized. Captions are uppercase 12 px with 0.06em tracking |
| 2 | Fixtures page scrolled the whole window (sidebar cut off) | Grid rows bounded (`minmax(0,1fr)`), `#root` clips overflow |
| 3 | Segmented control stretched to full width in Settings | `align-self: flex-start` |
| 4 | At 1280 the answer text column measured ≈ 548 px (AC-L2 needs ≥ 600) | Reading reserve raised from 640 to 720 px; the preview yields first (328 px at 1280). Measured 620 px after |

## Checks against the specification
- Contrast (AC-A1): `contrast.test.ts` passes in both themes against the shipped CSS.
- Focus (AC-A3): one 2 px Signal ring everywhere (`:focus-visible`); keyboard: segmented control arrows, preview resize arrows/Home/End.
- No remote fonts (AC-P2): no Google Fonts or remote `@import` in `src`, `index.html` or `dist`; woff2 total 67 KB (AC-P1 ≤ 120 KB).
- Theme before first paint: `public/theme-init.js` sets `data-theme` before CSS and the app load; captures were taken with the theme
  set before any script ran.
- Feature flow in captures: search → quoted answer → generated answer (table with Aspect heading, stated claims) → citation click →
  preview at the cited passage → Settings model manager with the installed model and Unload/Remove actions.

## Deviations from the approved spec (and why)
1. `--rule-strong` darkened to `#857D6A` / `#706A60`: the approved values measured 2.3 and 2.0 against the background, below the
   3:1 needed for control boundaries. tokens.json and 03-art-direction.md updated.
2. Captions are uppercase, not small caps (see pass 2).
3. Preview docking is decided by space (a 720 px reading reserve), not the fixed 1360 px breakpoint. At 1280 the preview stays docked
   at 328 px; it becomes a sheet below about 1270 px of window width (sidebar expanded).
4. The narrow-window sheet is non-modal (no scrim, no focus trap): arrow keys in the results list drive the preview, and a modal
   trap would break that. Esc and the close button dismiss it; a new search does not open it automatically.
5. The segmented control does not yet move overflow into a "More" menu; it scrolls horizontally instead. The 7 answer styles
   still use the old tab row and still wrap at 1440/1280; both are Search-stage work.
6. Only Search and Library are in the sidebar; library type filters moved into the Library page. Explore and Collections are added when
   their pages exist.
7. The migration aliases map `--text-mono` to 12 px mono (the scale's mono size is 11 px) so 0.1 screens do not shrink before they are
   redesigned. Raw `font-size` declarations in 0.1 screen CSS remain (AC-T1 is a cleanup-stage criterion).

## Remaining issues seen in the captures (owned by later stages)
- Search: answer headline still Geist bold; tabs wrap; boxed citation numbers; Markdown `##` in passages; dead gap of ≈ 430 px between
  results and preview at 1920 (AC-L4) because the 0.1 results column is capped at 796 px.
- Preview: "Page preview is not available yet… phase 7" copy (critique D6); dotted placeholder; cryptic "Found by" bars.
- Library: still the "not built yet" empty state (needs M2).
- Settings: model manager still the 0.1 card layout; GPU reason repeated per model.
- Index status bar is a full-width success-green rule when idle: reads as progress; revisit with the sidebar status line.
