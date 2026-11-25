# 01 · Screenshot index (current implementation)

Real captures of the running app (dev UI on :1420 + dev-bridge core on :1421), headless Chrome at device scale 1, sRGB, made with
[`tools/capture.mjs`](tools/capture.mjs). Corpus: the test files in `.deaddrop-dev/sample-files` (8 indexed). Language model:
Qwen2.5-1.5B Q4_K_M on Vulkan. Only dark theme exists today. Machine-readable lists: `screens/index-all.json`, `screens/index-nocore.json`.

File pattern: `screens/<state>--<W>x<H>.png`, each state at **1920x1080**, **1440x900** and **1280x800**.

| # | State | What it shows | Notes for the critique |
|---|---|---|---|
| 01 | `01-search-landing` | Search home: heading, field, recent searches, indexed folder | A1 void, A4 top bar, B1 |
| 02 | `02-search-suggestions` | Field focused | **Looks identical to 01**: focus does not open suggestions (F1) |
| 03 | `03-results-answer-loading` | Results with quoted answer; generated answer writing | — |
| 04 | `04-generated-answer` | Generated answer: comparison table, stated claims, citations, preview open | C2, D1–D4, A3 |
| 05 | `05-quoted-extract-and-results` | Scrolled: quoted extract, concepts, sources, result rows | B4, D5, E2 |
| 06 | `06-citation-preview` | After a citation click: preview at the cited passage | D1, D6, B5 |
| 07 | `07-preview-details` | Preview scrolled: unavailable-original block and details | D5, D6 |
| 08 | `08-search-insufficient` | A question the files do not cover | D7 |
| 09 | `09-library-all` | Library → All files | "not built yet" (A5) |
| 10 | `10-settings-top` | Settings: folders, embedding model | — |
| 11 | `11-settings-model-manager` | Language model manager with hardware fit | D8 |
| 12 | `12-dev-fixtures` | Dev-only fixtures page (sample data) | Not user-facing |
| 13 | `13-sidebar-collapsed` | Sidebar collapsed (Ctrl B) | F3 |
| 90 | `90-browser-preview-landing` | No core: browser preview landing (1440, 1280 only) | — |
| 91 | `91-browser-preview-search-unavailable` | No core: search explains it runs in the desktop app | F4 (wrong "Rust core" copy) |
| 92 | `92-browser-preview-settings` | No core: settings without model manager | — |

Totals: 13 states × 3 viewports = 39, plus 3 no-core states × 2 viewports = 6. **45 PNGs.**

**Not captured because they do not exist:** Explore, Collections, a Library list, a light theme, page rendering in the preview.
**Not captured, exists:** download-in-progress in the model manager (would require starting a multi-GB download), the core-restart banner,
toasts in context (the fixtures page shows them with sample data).

Reproduce:

```powershell
node design-audit/tools/capture.mjs all
```

```powershell
node design-audit/tools/capture.mjs nocore 1440x900,1280x800
```

The first needs both dev servers running; the second needs only the UI server. The script never touches files outside `design-audit/screens`.
