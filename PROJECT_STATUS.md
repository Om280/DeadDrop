# DeadDrop — Project status

Last updated: 2026-11-25 (0.2 phase 2: local generative answers)

## 0.2 — Local knowledge intelligence (in progress)
Plan, runtime evaluation and the graph data model: [docs/ROADMAP-0.2.md](docs/ROADMAP-0.2.md).

| Phase | State |
|---|---|
| 1. Answer pipeline: evidence, verbatim extract, concepts, coverage, grounding check, generator interface, answer panel with clickable citations | **Done locally, not committed** |
| 2. Local generative model: model manager, hardware recommendations, grounded generation, verification, answer styles | **Done locally, not committed.** Measured with Qwen2.5-1.5B (see below) |
| 3. Concept layer (migration 3: mentions, edges with provenance, topics) | Not started |
| 4. Explore (global graph) · 5. Search redesign · 6. PDF preview · 7. OCR · 8. Watcher, Library, Collections · 9. Polish | Not started |

Phase 1 verification: 142 tests pass (24 new: answer pipeline, grounding, concepts, answer panel).
Type-check and build are clean. With the real BGE model, answers take 60–180 ms. Live in the dev bridge, a citation click selected the source and opened it in the preview.
Known gaps: answers are extractive only until phase 2; concept extraction is lexical, so it can be noisy
(e.g. "current flows"); citation clicks set the page, but the original PDF page isn't rendered until phase 6.

### Phase 2 verification (2026-11-25)
- `npm test`: **205 passed**, 3 skipped (the opt-in real-model tests).
  - 56 LLM unit tests with a deterministic fake engine: modes, context packing, schema, every grounding rule, injection screening, verifier, truncation retry, cancellation, jobs, manager states, hardware recommendations, and no remote providers.
  - 5 UI tests for the generated answer.
- Opt-in real-model tests (`DEADDROP_LLM_TEST=1`): offline generation, injection resistance, unload and reload. **6 of 6 consecutive passes** after adding the injection screen; before it, 1 failure in 4.
- Real-model evaluation (`core/scripts/llm-eval.ts`):
  - The answers were correct: "0.7 V", forward and reverse bias, page replacement.
  - Abstained on "capital of France".
  - Fabricated quotes about FIFO were rejected.
  - Speed: see ARCHITECTURE.md §5b.
- Live in the dev bridge:
  - Settings listed the models with hardware fit (RTX 3050 detected as dedicated).
  - Selecting the installed model worked.
  - A comparison question produced a validated table and stated claims in 24.7 s, including the first load.
  - A beginner explanation took 7.2 s.
- Type-check clean. Production build OK. Staged core 165.4 MB (49.8 MB before node-llama-cpp's CPU and Vulkan builds). Sidecar smoke test OK.

### Phase 2 limitations
- Only Qwen2.5-1.5B was downloaded and measured here. Phi-3.5-mini and Qwen2.5-7B are pinned and verified by hash at install but were not run on this machine.
- The first answer of a session pauses other core requests for 3–5 s while llama.cpp's native binding loads.
- Small models sometimes produce thin answers (one claim, or a removed table); the validators prefer omission to error.
- Installer size grows by roughly 110 MB uncompressed (the llama.cpp CPU and Vulkan builds). Compressed size is measured by CI.
- The verifier is the same small model: it is a conservative second check, not a guarantee.
- No Figma screens for Phase 2 (Starter call budget); the UI follows the existing tokens.

### Tracked follow-ups
| Id | What | Current behaviour | Proposed fix | Status |
|---|---|---|---|---|
| FU-1 | Comparison-table cell values are not validated for correctness | A cell is kept when its words are supported by the cited passage (the same lexical check as claims, at the *inferred* threshold) and passes the verifier. Headings, columns and rows are validated (3a520e3); the value in a cell is not. Seen live: "small" for forward-bias current, taken from "only a small leakage current flows" under reverse bias | Check each cell against the sentence(s) of its passage that mention *both* its subject and its aspect, and drop cells whose words come from a sentence about a different subject; add the verifier's per-cell verdicts | Open |
| FU-2 | Real-model tests needed `DEADDROP_LLM_DIR` to find the installed model | — | Fixed: default is the app's own `llmDir(<data dir>)` | Done |

- There is no Rust or MSVC on the development machine, by decision. The indexing and search core is TypeScript on
  Node 24.20.0 (a Tauri sidecar), developed and tested locally. Rust compilation and installers come from
  `.github/workflows/windows.yml` on a Windows runner.
- **Git:** not initialised, no remote, nothing pushed. Creating a private repository needs your approval.

## Phases

| Phase | State |
|---|---|
| 0: Environment and design | Done |
| 1: Desktop foundation | UI done; Tauri shell written; compiles only in CI (never run yet) |
| 2: Folder management | Done in core (exclusions have an API, no UI) |
| 3: Extraction | Done for PDF, DOCX, TXT, Markdown, code and CSV, now in worker threads. OCR not started |
| 4: Chunking and embeddings | Done; model pinned and SHA-256 verified |
| 5–6: Semantic and hybrid search | Done |
| 7: Preview | Passages, pages and metadata done. Open is restricted to safe types. Original-file rendering not started |
| 8: Incremental indexing | Diff, hash, moves, deletions and resume done. No live file watcher |
| 9: Advanced features | Not started |
| 10: Release | CI hardened and written, not run. No code signing. No licence chosen |

## Audit resolution

| Finding | Status | What changed |
|---|---|---|
| **H1** Open could run scripts | **Fixed** | `openPolicy.ts` allowlist (case-insensitive; blocks trailing-dot, ADS and NUL tricks), enforced in `openFile()`; Tauri opener scope narrowed to the same globs, `opener:default` removed; Open is disabled for code with the reason; Show in folder kept. 38 tests |
| M1 History not cleared in SQLite | **Fixed** | `history.clear` and `history.remove` RPCs; the UI clears localStorage **and** the core, then purges the file. Tests cover both stores and the file bytes |
| M2 Model unpinned and unverified | **Fixed** | Pinned commit `ea104dac…`; size and SHA-256 per file from upstream metadata; temp download, atomic swap, offline re-verification on every load. Tests cover tamper, oversize, unexpected files and rollback |
| M3 CI permissions and pins | **Fixed** | `contents: read`, `persist-credentials: false`, 7 action pins to API-verified SHAs with tag comments, 14-day artifact retention, timeouts |
| M4 No Cargo.lock | **Mitigated (bootstrap)** | CI generates it if missing and uploads the `cargo-lock` artifact; `--locked` is enforced once it's committed. **You must commit it after the first run** |
| M5 Installer bloat, wrong size doc | **Fixed** | Stubs remove sharp (and libvips) and onnxruntime-web; `stage.ts` copies only real runtime packages and prunes per-OS and GPU binaries. Measured: core **49.8 MB** (was 396.1 MB). The staged bundle passes the real-model smoke test |
| M6 LGPL binaries, no notices | **Fixed** | libvips no longer shipped. `THIRD_PARTY_NOTICES.md` is generated (57 packages plus Node, the model and the Rust crate list) and bundled; CI fails if it is stale. **The project's own LICENSE is your decision** |
| M7 No sidecar recovery | **Fixed** | Supervisor: ready handshake; in-flight calls rejected and never replayed; restarts with backoff (0.5/2/5 s, at most 3 per 60 s); a *failed* state; toasts. Tested with the real core killed |
| M8 Extraction blocked the event loop | **Fixed** | `worker_threads` pool (size min(3, cores − 1)); DB writes stay on the main thread; crash and timeout isolation; clean termination. Measured: no gap over 250 ms in status and search during a 1,500-page PDF |
| M9 Seven `count(*)` per poll | **Fixed** | Trigger-maintained `stats` table (migration 2), checked and repaired on open. Tests compare it with real counts |
| L1 plugin-shell in devDependencies | **Fixed** | Moved to dependencies |
| L2 .gitignore gaps | **Fixed** | `*.db*`, `*.sqlite*`, `*.onnx`, `models/`, `.download-*/`, `.env*` (except `.env.example`), `coverage`, `src-tauri/core-bundle`. `.gitattributes` added (LF) |
| L3 `.claude/launch.json` | **Reviewed** | Only `npm run dev` and `npm run core:dev`; no machine paths. Harmless to commit; your choice |
| L4 Floating Node version | **Fixed** | `.node-version` is 24.20.0; CI `node-version-file`; `engines` `>=24.20.0 <25` |
| L5–7 Dev bridge Host/Origin | **Fixed** | A missing or `null` Origin is rejected, plus look-alike origins, foreign hosts and non-JSON content types. 13 tests; live-verified (a form POST gets 403) |
| L8 Deleted text lingering | **Fixed** | `secure_delete`, FTS optimise and WAL truncate after deletions; byte-level test |
| L9 "15 ms per 100k" unmeasured | **Fixed** | Measured: median **92 ms**, p90 167 ms (Core 5 210H); docs corrected |
| L10 Lint warnings | **Fixed** (Date.now, Toaster) | `useNow()` hook; toast store split. Three older fast-refresh warnings remain (files exporting a helper beside a component) |
| L11 Pre-release onnxruntime-web | **Fixed** | Removed by the stub. transformers 4.3.2 still pins onnxruntime-node 1.30.0 (a stable release) |
| L12 Figma link | **Fixed** | `docs/figma.md` is marked internal, to remove before any public release |
| `npm audit` | **Not run** | It sends the dependency list to the registry; it needs your approval |

## Verified locally (2026-11-25)
- `npm run typecheck` (UI, tests, core): clean.
- `npx oxlint src core/src core/scripts core/test`: 0 errors, 3 warnings (older fast-refresh warnings).
- `npm test` (caches off): **118 passed, 0 failed, 0 skipped**, three runs in a row.
  - 47 core tests, including the real-model test (the verified model was already on disk; nothing was downloaded).
  - 71 UI and backend tests: open policy, supervisor (fake and real process), components and history.
- `npm run build`: OK (dist 476 KB; the dev fixtures are confirmed absent).
- Smoke tests with the real model:
  - source tree: OK;
  - **staged 49.8 MB bundle**: OK. Every passage embedded, the meaning-only query hit, and the PDF matched on page 2.
- `npm run core:e2e` with the real model: the right file first for all six example queries, 8–21 ms each; "recipe for banana bread" returned nothing.
- Dev bridge live:
  - the existing database migrated to schema 2;
  - the pinned model re-verified and loaded;
  - passages were re-embedded under the new model id;
  - the strict Origin check let the UI through and rejected a form POST.

## Not verified (needs CI or a person)
- The workflow has never run: no repository exists. YAML syntax wasn't machine-checked locally (no YAML parser installed).
- Rust compile, capabilities and CSP, sidecar spawning from the app, the restricted opener scope at runtime, installers,
  installed-layout smoke test, compressed installer size.
- Native folder picker, Open and Show in folder in the real app.

## Installer size (measured parts)
| Part | Size |
|---|---|
| Node.js runtime (`deaddrop-node.exe`) | 89.1 MB |
| Core runtime (`core-bundle`, staged and pruned) | 49.8 MB |
| UI (`dist`) | 0.5 MB |
| Tauri executable | not measurable locally (CI) |
| **Uncompressed payload, excluding the Tauri executable** | **≈ 139 MB** |
| The model (downloaded on request, not bundled) | 34.7 MB |

The compressed NSIS and MSI sizes will be in CI's `installer-sizes.txt`.

## Remaining limitations
- OCR is not implemented; there's no live file watcher; there are no library list views and no exclusions UI.
- Rust crate licence texts are not in THIRD_PARTY_NOTICES.md yet, only the per-crate list from CI.
- The MSI may hit long-path limits (fewer files now, but untested). NSIS is the primary installer.
- No code signing, so Windows SmartScreen will warn.
- The vector scan is exact: about 90 ms per query at 100k chunks. An ANN index is needed beyond that.
- In the dev bridge, the connection is decided at page load: start `core:dev` before the UI.

## Decisions for the owner
1. **A licence for DeadDrop itself** (none chosen; LICENSE intentionally absent).
2. Approve creating a **private** GitHub repository and pushing, then commit the `cargo-lock` artifact from the first run.
3. Approve running `npm audit` (it sends the dependency list to the npm registry).
4. Whether to commit `.claude/launch.json`.
5. Code signing for the installer (needs a certificate).
