# Review · Design-system foundation, final (Graphite)

Date: 2026-11-26. Captures: `screens/foundation-final/`, 15 states × Graphite Light/Dark × 1920×1080, 1440×900, 1280×800
(90 PNGs, `index-all-light.json`, `index-all-dark.json`), the running app with the real Qwen2.5 1.5B model.
Historical references are untouched: `screens/` (0.1 audit), `screens/foundation/` (Archive/Obsidian), `screens/graphite/`
(adoption captures) and `screens/graphite/decision/` (palette comparison sheets).

## Completion checklist (source of truth: the running app)

| Area (08-design-system-plan.md) | Status | Notes |
|---|---|---|
| §1 Theme tokens, Light/Dark/System, pre-paint selection | **Done** (earlier) | `tokens.css`, `public/theme-init.js`, `src/lib/theme.ts`, Settings › Appearance |
| §1 Migration aliases removed | Partial, by design | 209 uses of 0.1 names remain in screens scheduled for redesign; removed in cleanup (AC-T5) |
| §2 Local fonts, licences, fallbacks, no faux bold | **Done** (earlier) | Instrument Serif 400/italic bundled; OFL text in THIRD_PARTY_NOTICES.md; 67 KB woff2 |
| §2 Type scale with 11 px minimum | **Done** (this stage) | 10/10.5/11.5 px declarations removed; render audit finds no visible text below 11 px |
| §2 Only token sizes in CSS (AC-T1) | Partial, by design | 38 raw `font-size` declarations remain in 0.1 screen CSS (Search, Preview, Settings); all ≥ 11 px |
| §3 Shell: no top bar, sidebar, status line, collapsed rail | **Done**; refined | Rail mark fixed; calm index state (dot, no permanent bar) |
| §4 12-column grid and `Page` | Done for Settings/Library | Search adopts it in Phase 1 |
| §4 Resizable preview, overlay below the reading reserve | **Done** (earlier) | Keyboard: arrows, Home/End; non-modal sheet (documented deviation) |
| §5 Shared components | **Done**; adoption partial | All 16 built and shown on `#/fixtures`; Search/Preview adopt them in their phases. SegmentedControl "More" overflow menu: missing (needed by Search) |
| §6 Interaction states | **Done**; refined | Search field focus glow replaced by a 1 px Signal edge |
| §7 Contrast | **Done** | `contrast.test.ts` both themes |
| §7 Focus, keyboard | **Done** (this stage) | Focus ring verified (state 15); `?` shortcuts overlay added (state 14) |
| §7 Windows High Contrast | **Done** (this stage) | Selection, buttons, field, highlights and selected radios use system colours (verified with forced-colors emulation) |
| §7 125 % scaling | **Done** (this stage) | Checked at 1536×864 (1920×1080 at 125 %) |
| §8 Phase 1–2 functionality preserved | **Done** | Full suite, real-model tests, e2e, render audit |
| Shape: three radii (AC-T3) | Partial, by design | Legacy: `1px` ×1, `50%` ×2, old `--radius-*` aliases ×16 (all resolve to 0 or 2 px) |

## Refinement passes (from real captures)
| Pass | Problem seen | Change | Commit |
|---|---|---|---|
| 1 | Brand mark vanished in the collapsed rail (flex shrink) | Mark never shrinks | e5cd178 |
| 1 | Idle index showed a full-width bright-green bar that read as progress | State dot + quiet text; bar only while indexing | e5cd178 |
| 1 | Search field focus drew a 3 px glow (excluded by the art direction) | 1 px Signal edge | e5cd178 |
| 1 | Dark masthead rule in full ink was the loudest element on screen | `--rule-heavy`: ink in Light, `#9CA0A4` in Dark | e5cd178 |
| 1 | Settings at 1920 used fixed 240+640 px columns, leaving a dead right third | Settings on the 12-column grid (3 + 7) | e5cd178 |
| 1 | Legacy 10–10.5 px labels below the type minimum | Raised to 11 px (11.5 → 12) | e5cd178 |
| 1 | Shortcuts not discoverable | `?` overlay (native modal dialog) | b3e52da |
| 2 | High Contrast: selection, buttons and field outlines vanished (backgrounds and box-shadows are removed) | System-colour outlines | f1b02f0 |
| 2 | High Contrast: highlighted search terms invisible (MarkText on Canvas); selected answer style unmarked | `mark` in Mark/MarkText; outline on any selected radio | this commit series |

## Verification
- Full suite 234 passed (3 opt-in skipped in the plain run); real-model tests 3 passed; contrast 5 passed; type-check clean;
  lint 4 warnings, all pre-existing; production build OK; core e2e OK.
- `tools/audit-render.mjs` (dark and light, 1440): 7 states (landing, results with generated answer, citation + preview,
  library, settings + model manager, shortcuts overlay, fixtures): **no text below 11 px, no unnamed controls, no duplicate ids,
  no console errors or exceptions**.
- Before/after sheets: `screens/foundation-final/before-after/` (5 states × 3 sizes; 0.1 | Graphite Dark | Graphite Light).
- 125 %: `screens/foundation-final/verify-125pct/` (states 04, 06, 11, 15). High Contrast: `verify-high-contrast/` (04, 06, 10, 13–15).

## Remaining limitations (owned by later phases)
- Search (Phase 1): answer headline in Geist bold, tabs wrap at 1440/1280, boxed citations, Markdown `##` in passages, ≈430 px gap at
  1920, landing void, "statements removed" in bright warning yellow.
- Preview (Phase 2): "phase 7" copy and dotted placeholder; unlabelled "Found by" bars.
- Library (Phase 3): "not built yet" state; "next UI step" copy.
- Settings (Phase 5): model manager card layout, repeated GPU reason, mono-heavy metadata.
- Legacy CSS inventory above (font sizes, radii, aliases) is removed in the cleanup that follows the screen phases.
