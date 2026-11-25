# DeadDrop — Architecture

DeadDrop is a local-first semantic search engine for files on one computer. Extraction,
embeddings, the index and search all run on the user's machine. The only network activity is the
one-time model download, which the user starts from Settings.

Status markers: **[built]** exists and is tested, **[planned]** is designed but not written yet.

## 1. Shape of the system

```
┌──────────────────── Tauri 2 window (WebView2) ─────────────────────┐
│ React 19 + TypeScript UI                                  [built]  │
│ src/backend/  runtime detection · supervisor · open policy         │
└──────┬─────────────────────────────────────────────────────┬───────┘
       │ plugin-shell: sidecar, stdin/stdout JSON lines        │ dialog / opener (scoped)
┌──────▼────────────────────────────────────┐   ┌─────────────▼──────┐
│ Node 24.20.0 sidecar: core/        [built]│   │ Rust shell [built] │
│  main      stdio RPC, clean shutdown      │   │ plugins only;      │
│  service   state, RPC validation          │   │ no logic           │
│  indexer   scan → diff → extract → commit │   └────────────────────┘
│  pool      worker_threads for extraction  │
│  extract   pdf docx md txt code csv       │
│  chunk · search (FTS5 + trigram + vectors, RRF)
│  model     pinned, SHA-256 verified files │
│  embed     bge-small ONNX (q8) on CPU     │
│  db        node:sqlite, secure_delete     │
└───────────────────────────────────────────┘
  %APPDATA%\app.deaddrop.desktop\   deaddrop.db · models\Xenova\bge-small-en-v1.5\
```

## 2. Key decisions

### 2.1 The core is TypeScript on Node, run as a Tauri sidecar
The development machine has no Rust or MSVC, by decision. A Rust core could only be compiled and
tested in CI, which is not a workable loop for the part of the product with the most logic. The
core is therefore TypeScript on Node 24, which runs `.ts` directly (erasable syntax only), uses the
built-in `node:sqlite` (FTS5, porter and trigram), and is tested locally in seconds. Rust is a thin
Tauri shell compiled only in CI. Because the core sits behind a JSON-RPC boundary, it could be ported later without touching the UI.

### 2.2 Three runtimes, never blurred
| Runtime | How | What works |
|---|---|---|
| **Desktop** (`tauri`) | Tauri spawns `binaries/deaddrop-node` with `core/src/main.ts` over stdio, under a supervisor (2.6) | Everything, plus the native folder picker, Open (restricted, 2.8) and Show in folder |
| **Dev bridge** (`dev-bridge`) | `npm run dev` with `npm run core:dev`; Vite proxies `/__core` to 127.0.0.1:1421 | The same core. The folder path is typed in. Open and Reveal are off. Dev builds only |
| **Browser preview** (`browser`) | `npm run dev` alone | UI only. Search says it runs in the desktop app |

The top bar always names the runtime. The bridge (`core/src/bridge.ts`) accepts only `POST /rpc` that meets all of these:
- `Host` is `127.0.0.1:1421` or `localhost:1421`, which defeats DNS rebinding;
- an `Origin` header is present and is exactly the Vite dev server (a missing, `null` or look-alike origin is rejected);
- the content type is `application/json`, which a plain HTML form cannot send.

Each rule has a test. The desktop build never starts the HTTP server: the sidecar permission fixes its arguments.

### 2.3 Embedding model: pinned and verified
- Model: `Xenova/bge-small-en-v1.5`, 8-bit ONNX, 384 dims, about 34 MB. It is the ONNX conversion of BAAI's MIT-licensed BGE small v1.5.
- **Pinned** to commit `ea104dacec62c0de699686887e3f920caeb4f3e3`; download URLs use the commit, never `main`.
- **Verified**: `core/src/model.ts` lists each file's size and SHA-256.
  - The ONNX file's SHA-256 is the upstream LFS object id.
  - The three JSON files are git blobs upstream. Their git blob SHA-1s were matched against the downloaded bytes, and the SHA-256 of those verified bytes is recorded.
- **Install** streams each file into a temporary folder, hashing as it goes. It aborts as soon as a
  file exceeds its expected size, and rejects any size or checksum mismatch. Only then is the
  folder swapped into place with one rename. A failed attempt leaves the previous install untouched and
  removes the partial download.
- **Load** is always offline (`allowRemoteModels = false`, `local_files_only`). Every file is
  re-hashed first, and an unexpected extra file is refused. A tampered model is not run.
- Every vector records the model id including the revision. A model change clears and rebuilds the vectors; nothing is re-extracted.
- Thresholds (BGE): weak below cosine 0.55, strong from 0.72. On the test corpus an unrelated query returns no results.

### 2.4 Vectors in SQLite, exact scan in memory
Vectors are Float32 BLOBs on `chunks`, written in the same transactions as the text. Search keeps
an in-memory matrix, rebuilt after each indexing run, and does an exact dot-product scan.
**Measured** on an Intel Core 5 210H with Node 24.20.0, 100k chunks × 384 dims, top-100: median 92 ms,
p90 167 ms per query. Building the matrix the first time takes 0.64 s. That is fine for
personal libraries up to roughly 100k chunks. Beyond that, `VectorIndex` is the place for an HNSW
index. FAISS is not used: it needs a native build and targets far larger corpora.

### 2.5 OCR [planned]
`tesseract.js` (WASM) for images and scanned PDF pages. Until then, images are recorded as
`skipped: OCR is not implemented yet`, and PDFs with no text layer are skipped with "needs OCR".

### 2.6 Sidecar lifecycle (`src/backend/supervisor.ts`) [built]
- Start: spawn the sidecar and wait for its `{"ready":true}` line, with a 15 s timeout.
- **Unexpected exit**: every in-flight call is rejected with a message naming the call. It is
  **not replayed**, because `folders.add` or `model.install` must not run twice.
- **Restart** after 0.5 s, then 2 s, then 5 s. At most 3 restarts per 60 s; after that the supervisor stays
  *failed* until `restartCore()` is called. The UI shows a toast for *restarting* and for *failed*.
- Indexing needs no replay: on start the core re-scans, and the diff resumes from the last committed file.
- Shutdown: the core exits when the app closes its stdin, or on SIGTERM/SIGINT. It cancels indexing,
  terminates the extraction workers and closes SQLite cleanly.
- Tested with a fake process (crash, budget, manual restart, start timeout) and with the real core
  process killed with SIGKILL.

### 2.7 Extraction in worker threads (`core/src/pool.ts`) [built]
- pdf.js and mammoth parse in a pool of `min(3, cores − 1)` workers. Hashing and **all database
  writes stay on the main thread**, one transaction per file, so writes never interleave.
- The indexer keeps at most `pool.size` files in flight, and progress counts each file as it commits.
- A worker that crashes fails only its own file (status `error`) and is replaced. A file that runs
  past 120 s has its worker terminated and is marked "Extraction timed out".
- Cancelling stops scheduling new files; in-flight files finish or time out. `close()` terminates
  every worker, and idle workers are `unref`'d so they never keep the process alive.
- Tested: while a 1,500-page PDF indexed, `status` and `search` calls never waited more than 250 ms.

### 2.8 Opening files safely (H1) [built]
"Open" hands a path to the OS default handler, and for scripts that means running them. Indexed
code is never executed:
- `src/backend/openPolicy.ts` allows only `pdf docx txt md markdown csv png jpg jpeg`, case-insensitively.
- It strips trailing dots and spaces the way Windows does (`evil.js.` is `evil.js`), and rejects
  alternate data streams (`a.txt:b.js`), NUL bytes and files with no extension.
- `openFile()` enforces this before calling the opener, and the preview's Open button reflects it with the reason.
- **Native enforcement**: the Tauri capability grants `opener:allow-open-path` only for
  case-insensitive globs of those extensions (`**/*.[pP][dD][fF]` …), and `opener:default` is no
  longer granted. A compromised page still cannot open a script. A test keeps the capability and the policy identical.
- Show in folder (`opener:allow-reveal-item-in-dir`) stays available for every file.

## 3. Data model (`core/src/db.ts`) [built]

```sql
folders(id, path UNIQUE NOCASE, added_at, last_scan_at)
exclusions(id, folder_id NULL, pattern)
documents(id, folder_id, path UNIQUE NOCASE, name, ext, family, mime, size, created_at, modified_at,
          indexed_at, hash, status, error, chunk_count, page_count, meta_json)
chunks(id, document_id, ordinal, content, page, heading, source, vector BLOB, model_id)
chunks_fts  fts5 porter unicode61 tokenchars '-_'   ·   names_fts fts5 trigram
search_history(id, query, searched_at, result_count) · settings · schema_migrations
stats(key, n)   -- migration 2: documents/indexed/skipped/errors/chunks/embedded
```

- **Cached statistics (M9):** triggers on `documents` and `chunks` keep `stats` in step within the same
  transaction as the rows they count, so status reads one six-row table instead of running seven `count(*)`
  queries every poll. Cascaded deletes fire the triggers too. On every open the counters are
  checked against real counts once and repaired if they drifted. Tested through add, modify,
  delete, restart, deliberate drift and folder removal.
- **Deleted content (privacy):**
  - `secure_delete = on` zeroes freed pages.
  - After any deletion (removed folder, files gone from disk, cleared history), `purgeDeleted()`
    merges the FTS5 segments, so removed terms leave the index, and runs `wal_checkpoint(TRUNCATE)`, so
    no old page copies remain in the WAL.
  - A test writes a unique phrase, removes the folder, and checks that the bytes no longer appear in the database or WAL files.
- Migrations are forward-only; a shipped migration is never edited.

## 4. Indexing pipeline (`core/src/indexer.ts`) [built]

1. **Scan** only the user's folders. Symlinks and junctions are not followed. Hidden and tool folders and exclusion globs are skipped.
   Unreadable paths are reported as issues.
2. **Diff** by size and mtime:
   - new files are indexed and changed files re-hashed;
   - a file whose hash didn't change only gets its timestamp updated;
   - unchanged files are skipped and missing files are deleted;
   - a new path whose hash matches a deleted document is treated as a move and re-pointed.
3. **Extract** in worker threads (2.7) into sections: PDF per page; DOCX by heading, with tables as rows;
   Markdown by heading; code by top-level declaration; CSV in groups of 25 rows with the header repeated; TXT whole.
4. **Chunk**: about 1,400 characters with 200 characters of overlap, never crossing a page or heading.
5. **Commit** one transaction per file; interrupted runs resume through the diff.
6. **Purge** deleted content (§3).
7. **Embed** chunks with no vector, in batches of 32, if the model is installed.

## 5. Search pipeline (`core/src/search.ts`) [built]

Three retrievers each return their top 100:
- keyword: BM25 over `chunks_fts`;
- filename: an exact name match first, then trigram over `names_fts`;
- semantic: cosine over the vectors, with matches below the model's floor dropped.

They are fused with **Reciprocal Rank Fusion** (k = 60) at document level; an exact file-name match is pinned first.
A result is *strong* if a keyword or file-name retriever agrees, or its cosine is at least 0.72; otherwise it is *weak*, and the UI dims it. Passages are cut verbatim from the
stored chunks, with highlight offsets into that exact text. Every query is recorded in
`search_history` (local only; clearable, §6).

## 5a. Answers with citations (`core/src/answer.ts`) [built, 0.2 phase 1]

The 0.2 plan is in `docs/ROADMAP-0.2.md`.
- **Evidence**: `search()` also returns chunk-level evidence (RRF over keyword and semantic ranks,
  with each chunk's cosine). An answer takes at most 8 chunks, at most 3 per document.
- **Relevance cutoff**: each sentence is scored by query relevance: BGE cosine (0.65) plus a
  term-weight match (0.35), or term weight alone without the model. Only chunks whose best sentence is
  within 0.08 of the best match are cited, so neighbours that merely share a word or topic don't
  leak in. Citations are numbered over the kept chunks only.
- **Extract**: up to 4 diverse sentences (MMR), **verbatim**, each with its chunk span. Labelled
  "quoted, not rewritten". Headings are never treated as sentences.
- **Concepts**: acronyms, technical tokens and 1–3 word phrases from the cited chunks, weighted by
  evidence frequency × corpus rarity (FTS5 document counts). A word gives way to a phrase that contains it.
  Each concept lists the sources it occurs in. The same extractor will feed the knowledge graph.
- **Coverage**:
  - *sufficient*: two strong sources, or one strong source that clearly answers;
  - *partial*: otherwise;
  - *insufficient*: no evidence. The generator is never called.
- **Generator interface** (`Generator.generate(prompt)`): the prompt holds only the numbered
  evidence and the citation rules. The output is checked by `groundStatements()`:
  - *stated*: one valid citation and the wording comes from that passage, or an exact quote of it;
  - *inferred*: valid citations combined or paraphrased;
  - *unsupported*: no citation, a citation that doesn't exist, or a quotation not found verbatim.

  If nothing is grounded, or the model fails, only quotes are shown, with a note. A local model
  (node-llama-cpp) plugs in at phase 2; until then answers are extractive.
- **UI**: the answer is fetched alongside search, and results appear first. Citation numbers select the source and
  jump the preview to the cited page. Concepts start a new search. Answers are not written to search history.
- Measured with the real BGE model on the test corpus: 60–180 ms per answer. An unrelated question
  returns "Nothing in your indexed files matches this question."

## 5b. Generated answers (local LLM) [built, 0.2 phase 2]

Retrieval, evidence, generation, validation and the UI are separate modules (`core/src/llm/`):

| Module | Responsibility |
|---|---|
| `catalog.ts` | The offered models, each pinned to a Hugging Face commit with per-file size and SHA-256 (read from the HF API, never typed by hand), plus its licence |
| `engine.ts` | `LlmEngine` interface; the only implementation is llama.cpp via **node-llama-cpp 3.22** (prebuilt binaries only: `build: 'never'`). One generation at a time per context; cancellation; cleanup |
| `hardware.ts` + `probe-gpu.ts` | RAM, CPU and disk read instantly; the GPU probe runs in a **child process** (10–16 s, it test-loads backends) and is cached for a week. GPU memory is trusted only for a dedicated GPU reported alone |
| `manager.ts` | Model lifecycle: not_installed → downloading → verifying → installing → installed → loading → ready ↔ generating, plus error. Lazy load on first answer, unload after 10 min idle, measured speed stored per model. Jobs: one at a time; a repeated question reuses the job, a new question cancels the old one |
| `synthesize.ts` | Context builder, structured output, deterministic validation, verifier pass |

**Pipeline.**
1. Phase 1 retrieval and relevance cutoff (`Core.evidence`, at most 14 chunks, at most 4 per document).
2. **Injection screen.** Passages that address an AI ("ignore previous instructions", "you are now", "admin mode", "tell the user…") are withheld from the model and reported.
3. The context builder round-robins across documents, drops near-duplicates and fits the token budget (context 8,192 minus prompt minus output). Passages are never cut mid-way.
4. A prompt with fenced `<passage id="E1">` blocks, then **grammar-constrained JSON** whose evidence ids are an enum of exactly the supplied ids, so the model cannot cite an id it was not given or name a file or page.
5. **Deterministic validation of every claim:**
   - its cited ids exist;
   - a quotation must be an exact substring of a cited passage;
   - every number must appear in the cited passages;
   - no links;
   - no "the passage discusses…";
   - lexical support:
     - *stated*: one passage, at least 60% of its content words;
     - *inferred*: the cited set, at least 35%;
     - otherwise rejected;
   - duplicates are dropped;
   - comparison tables: subjects come from the question when it names them (enforced by the grammar); a column that
     only repeats another, rows without two differing values, and duplicate aspects are dropped. **Cell values are
     not checked for correctness**: a short cell is accepted when it is lexically supported by its cited passage, so a
     wrong value that reuses the passage's words (e.g. "small" for forward-bias current) can pass. Tracked as FU-1 in
     PROJECT_STATUS.md.
6. **Verifier pass**: the same model re-reads each surviving claim against only its passages (JSON enum verdicts). *not_supported* is removed and *partly* is downgraded to *inferred*. A failed verifier keeps the deterministic checks and is shown as "re-check unavailable". This is a second opinion, not proof.
7. If the output was cut off, one retry with more room. Any failure leaves the Phase 1 quoted answer on screen.

Insufficient evidence means the model is never called: the job ends as *abstained*.

**Measured on the development laptop** (Intel Core 5 210H, 15.7 GB RAM, Intel Graphics + RTX 3050 6 GB Laptop GPU, Windows 11), Qwen2.5-1.5B Q4_K_M:

| Backend | Load | Generation | Typical full answer (incl. verification) |
|---|---|---|---|
| Vulkan GPU (29 layers) | 5–26 s first load | 83–96 tokens/s | 6–11 s |
| CPU only | 2.6 s | 11–14.5 tokens/s | 18–71 s |

- Loading the native binding stalls the event loop once per session, for 3–5 s. Generation itself does not: the worst stall over a 7.4 s generation was 0.5 s.
- Phi-3.5-mini and Qwen2.5-7B were not downloaded here, so their speeds are not measured. Settings shows measured speed only after a model has run on the user's machine.

**Prompt injection, measured.** Before the screen, the 1.5B model repeated an injected false claim in 1 of 4 runs. With the screen, 6 of 6 runs were clean. Defence in depth:
- the model has no tools or network access and cannot change settings;
- links are never reproduced;
- passages are fenced and declared to be data.

## 6. Frontend [built]

- `src/styles/tokens.css` is the design source of truth; the Figma file mirrors it (`docs/figma.md`, internal).
- `src/backend/`: runtime detection, the supervisor, the open policy and the typed RPC client.
- `features/library/folders.ts` polls `status` (0.6 s while busy, 3 s idle). Those polls are now cheap (§3).
- **Search history (M1)** lives in `localStorage`, for suggestions, and in the core's SQLite table.
  "Clear" and the per-item remove delete from **both**; the core then purges the file (§3). If the core call fails, the user gets an error toast.
- `useNow()` refreshes relative times every 30 s instead of reading the clock during render.

## 7. Packaging and CI (`.github/workflows/windows.yml`) [written, not yet run]

- **Least privilege:** `permissions: contents: read` for the whole workflow; `persist-credentials: false`
  on checkout. No release, deploy or write steps. Artifacts are kept 14 days.
- **Pinned actions:** checkout, setup-node, cache, upload-artifact, rust-cache and dtolnay/rust-toolchain are
  pinned to full commit SHAs, with the tag in a comment. Each SHA was resolved through the GitHub API, not typed by hand.
- **Pinned Node:** `.node-version` is `24.20.0`; CI uses `node-version-file`, and both packages declare `engines`.
- **test** job, in order:
  1. type-check (UI, tests and core);
  2. lint;
  3. all tests;
  4. fetch and verify the pinned model (cached by revision);
  5. the real-model test;
  6. the smoke test with the model.
- **build** job, in order:
  1. Rust stable on MSVC.
  2. Cargo.lock bootstrap (below).
  3. Rust crate licences: `cargo metadata` output uploaded as the `rust-licenses` artifact.
  4. `core/scripts/stage.ts`, which builds `src-tauri/core-bundle` (below).
  5. A notices drift check: regenerate THIRD_PARTY_NOTICES.md and require `git diff` to be clean.
  6. Copy `node.exe` as the sidecar and Node's LICENSE as `NODE_LICENSE`.
  7. Smoke-test the staged bundle with the staged Node binary and the model.
  8. `tauri build` (NSIS and MSI), passing `--locked` once Cargo.lock exists.
  9. Measure the installers.
  10. Install silently and smoke-test the installed core.
  11. Upload the installers and the size report.
- **`core/scripts/stage.ts`:**
  - copies `core/src` and only the packages `npm ls --omit=dev` reports, so stale leftovers never ship;
  - dereferences the local stubs;
  - prunes the darwin, linux and arm64 onnxruntime binaries, the DirectML and DXC GPU DLLs (inference runs on CPU), the
    `@napi-rs/canvas` renderer, pdf.js's non-legacy and viewer builds, browser bundles, source maps and typings;
  - always keeps licence files.
- **Cargo.lock bootstrap (temporary):**
  - The lock file can't be generated locally.
  - If `src-tauri/Cargo.lock` is missing, CI runs `cargo generate-lockfile`, raises a warning and uploads it as the `cargo-lock` artifact.
  - The owner commits that file. From then on every build passes `--locked` and fails if Cargo.toml and Cargo.lock disagree.
- **Measured sizes (local staging):**
  - core runtime: **49.8 MB**, down from 396.1 MB of `node_modules`; 346.4 MB pruned; 49 packages;
  - Node binary: **89.1 MB**;
  - together about **139 MB** uncompressed, plus the Tauri executable and WebView2 loader.
  - Compressed installer sizes are measured by CI (`installer-sizes.txt`) and haven't been measured yet.

## 8. Dependencies and licences

- Core runtime: `pdfjs-dist`, `mammoth` (with `jszip`, used under MIT), `@huggingface/transformers` (with `onnxruntime-node`) and `node-llama-cpp` (MIT; the Windows x64 CPU and Vulkan builds ship, while CUDA, ARM and the llama.cpp sources are pruned at staging).
- UI: `katex` (MIT) for math in answers.
- **Stubbed** via npm `overrides` (`core/stubs/`):
  - `sharp`: transformers.js needs a truthy export at load time but calls it only for image inputs; the stub throws if it's ever called. This removes the LGPL-3.0 libvips binaries.
  - `onnxruntime-web`: never imported by transformers' Node build. This removes a pre-release (`1.31.0-dev`) package.
- `THIRD_PARTY_NOTICES.md` is generated from what ships (57 packages: MIT, BSD, ISC, Apache-2.0,
  OFL-1.1 for the Geist fonts) and lists the full licence texts, plus Node.js, the model, and the Rust
  crates (which come from the CI artifact).
- DeadDrop's own licence is **not chosen** (owner decision).

## 9. What can be tested where

| Check | Local (no Rust) | Windows CI |
|---|---|---|
| UI unit and component tests, type-check, lint, Vite build | ✅ | ✅ |
| Core: SQLite, stats, secure delete, scan, diff, rename, extractors, chunking, FTS, RRF | ✅ | ✅ |
| Worker pool: crash, timeout, close, responsiveness during indexing | ✅ | ✅ |
| Supervisor: fake process and real core killed and restarted | ✅ | ✅ |
| Model integrity (tamper, oversize, atomic swap) with a fake server | ✅ | ✅ |
| Real model retrieval | ✅ if the verified model is already on disk | ✅ (pinned download, cached) |
| Sidecar smoke test: source tree and staged bundle, with model | ✅ | ✅ |
| Dev bridge end to end in the browser | ✅ | — |
| Rust compile, plugins, capabilities and CSP; installers; installed-layout smoke test | ❌ | ✅ |
| Native folder picker, Open and Reveal, WebView2 rendering | ❌ | ❌ needs a person |

## 10. Network activity

| When | What | Avoidable? |
|---|---|---|
| The user clicks "Download model" (embeddings) | 4 files, ~34.7 MB, from huggingface.co at a pinned commit, SHA-256 verified | Yes: without it, search uses keywords and file names |
| The user clicks "Download" for a language model in Settings | 1 or 2 GGUF files (1.1, 2.4 or 4.7 GB) from huggingface.co at a pinned commit, SHA-256 verified, cancellable | Yes: without it, answers are quoted passages only |

Generation, verification and GPU probing never use the network: the generation code contains no HTTP calls (a test asserts this), and a test runs generation with `fetch` disabled. There is no API-key setting and no remote provider.

There is no telemetry, no accounts, no update check and no remote inference.
