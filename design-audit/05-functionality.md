# 05 · Functionality: what must be preserved, what is missing

## 1. Must be preserved through the redesign (current implementation)

The redesign changes presentation only. Every item below keeps working, keeps its tests, and keeps its keyboard path.

**Search**
- Hybrid search (keywords, file names, meaning) via the `search` RPC; results list with snippets, highlights, file type, path, date.
- Search history: recent queries, remove one, clear all (`history.remove`, `history.clear`); `HISTORY_LIMIT`.
- Suggestions combobox (`SearchField`, `buildSuggestions`, `PROMPTS`): ARIA combobox roles, arrow keys, Enter, Escape.
- Shortcuts: `Ctrl K` focuses search (`FOCUS_SEARCH_EVENT`), `Ctrl B` toggles the sidebar, back arrow returns to the landing.

**Answers (0.2 phases 1–2)**
- Phase 1 `answer` RPC: evidence set, verbatim quoted extract, concepts, coverage (sufficient / partial / insufficient); abstention never calls the model.
- Phase 2 generation (`generate.start/get/cancel`): answer styles (Auto, Summary, Detailed, Explain simply, Compare, Across documents,
  Topic overview), comparison tables, stated / inferred labels, removed-statement count and list, "re-check unavailable" state, Stop,
  job reuse and cancellation, KaTeX math via `RichText`.
- Citations open the source in the preview at the cited location (`initialPage` / passage).
- The quoted answer appears before the generated one; the app is fully usable with no language model.

**Preview**
- Matching passages with highlights; Open (guarded by `openPolicy` / `checkOpen`, H1), Show in folder; details (type, size, modified,
  indexed, chunks, found by, location).

**Library and index**
- Add folder flow (`addFolderFlow`, dialog plugin), remove folder, index start/cancel, status polling (`useStatusPolling`), index state in the
  sidebar, `documents.problems` (skipped files and reasons), `exclusions.add`.

**Settings**
- Folders; embedding model install (`model.install`, pinned and verified); language model manager (`llm.*`: status, install with progress,
  cancel, verify, select, load, unload, remove; hardware recommendation; measured speed).

**Runtime**
- Three runtimes (Tauri, dev bridge, browser preview) with correct capability gating (`isDesktop`, `Capability`).
- Core supervisor: restart with backoff and the health banner (`onCoreHealth`, `restartCore`).
- Toasts (`Toaster`, `toastStore`).
- Accessibility already present: focus-visible rings, ARIA labels on icon buttons, reduced-motion handling in existing CSS.

**Constraints that also bind the design**
- No network fonts or assets at runtime (offline app; fonts bundled from npm packages).
- No telemetry, no remote services, nothing that sends file content anywhere.

## 2. Missing functionality that the proposed designs depend on

| Id | Needed for | What is missing | Size | Depends on |
|---|---|---|---|---|
| **M1** | Search landing: "Recently added" | A `documents.recent` RPC (n newest by indexed or modified date). The data is in SQLite | S | — |
| **M2** | Library register | A `documents.list` RPC: paging, sort (modified, name, size), filter by type and folder, with status. Skip reasons already exist via `documents.problems` and are merged in | M | — |
| **M3** | Answer byline: coverage *reason* | The answer pipeline returns a short machine-made reason with coverage (e.g. matched docs count, query terms with no passage). Deterministic, no model | S | — |
| **M4** | Show near-verbatim claims once, as quotations | Generation result marks which quoted-extract sentences each claim covers (the validator already computes overlap with passages) | S | — |
| **M5** | Correct comparison table header (critique D3) | Fix the subject/attribute mapping in `GeneratedAnswer`; add a test with two subjects and a topic | S | — (bug) |
| **M6** | Preview: passage in context | A `chunks.context` RPC: previous and next chunk of a cited chunk | S | — |
| **M7** | Exclusions in Settings, "check excluded folders" | `exclusions.list` and `exclusions.remove` (only `exclusions.add` exists) | S | — |
| **M8** | Explore, concept links | Concept layer (roadmap phase 3, migration 3): concepts, mentions, edges with evidence, topics | L | — |
| **M9** | Explore atlas | Graph query RPCs (topics, neighbourhood, edge evidence) and a canvas renderer | L | M8 |
| **M10** | Collections | Storage and RPCs for user collections of documents and saved answers | M | M2 |
| **M11** | Theme setting | Persisted theme preference (System / Archive / Obsidian), applied before first paint | S | — (UI only) |
| **M12** | Page rendering in preview | pdf.js rendering (roadmap phase 6) | L | — |
| **M13** | Suggestions on focus (critique F1) | Open the dropdown when the empty field is focused | S | — (UI only) |
| **M14** | Unit consistency (critique D8) | One byte-unit convention (decimal GB) across `formatBytes` and the catalog, with a test | S | — |
| **M15** | Index count mismatch (critique A5) | Show "indexed" and "found" counts distinctly; investigate why the landing shows 9 and the sidebar 8 (likely one skipped file) | S | — |

Size: S ≈ under a day, M ≈ 1–3 days, L ≈ a roadmap phase.

Designs that work with **no** new functionality: the new tokens and type, shell (no top bar), Search results layout and margin column,
citation style, trust vocabulary, preview layout (without M6 context), model manager table, empty states, sidebar, toasts, motion.
