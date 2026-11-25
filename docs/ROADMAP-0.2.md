# DeadDrop 0.2: from file search to local knowledge intelligence

**Find it. Understand it. Connect it.**

This document assesses the 0.1 codebase against the 0.2 vision and lays out the plan. Each phase
ends in something usable and tested; the app stays shippable throughout. Nothing here changes the
privacy model: everything runs locally, and the only network use is a model download the user starts.

## 1. What 0.1 gives us (reuse)

| 0.1 asset | Role in 0.2 |
|---|---|
| Core sidecar (Node 24, JSON-RPC, supervisor, worker pool) | Hosts retrieval, synthesis, the graph builder and the generative runtime, all behind the same RPC boundary |
| Chunks with page, heading and character spans (SQLite) | **The citation unit.** Every claim points at `chunk id + span`, which resolves to a file and page |
| Hybrid retrieval (BM25, trigram, BGE vectors, RRF) | First stage of every answer; unchanged |
| Pinned, SHA-256-verified model installer (`model.ts`) | Reused, unchanged in approach, for the generative model and OCR data |
| `stats` triggers, secure delete, incremental diff | Graph tables follow the same rules: persisted, updated per document, purged on delete |
| Design tokens, brand and component kit | Basis for the art-direction pass; the tokens stay, the layouts change |

## 2. What must change

| Gap | Change |
|---|---|
| Search returns documents only | A new `answer` pipeline turns the same retrieval into an evidence set with citations, then synthesises from it |
| No notion of concepts | A **concept layer**: extracted terms per chunk, persisted, with evidence pointers |
| No relationships | **Concept edges** with provenance (the chunks where both appear) and a confidence score |
| Navigation: Search / Library types | Search · Explore · Library · Collections · Settings |
| Preview shows passages only | pdf.js page rendering in the webview, jumping to the cited page |
| Images and scanned PDFs skipped | OCR (tesseract.js, WASM) in the worker pool |
| Re-scan only on start | `fs.watch` (recursive on Windows) feeding the existing diff, debounced |

> **Phase 2 outcome (implemented).** Runtime: node-llama-cpp 3.22.3, as planned. Model tiers changed after a licence
> review: **Qwen2.5-3B-Instruct is under the non-commercial "Qwen Research" licence**, and Llama-3.2-3B carries extra
> community-licence terms, so the balanced tier is **Phi-3.5-mini-instruct (MIT, 3.8B, 2.39 GB)**. Light: Qwen2.5-1.5B
> (Apache-2.0, 1.12 GB). Quality: Qwen2.5-7B (Apache-2.0, 4.68 GB in 2 parts). All Q4_K_M. Measured numbers are in
> ARCHITECTURE.md §5b; the estimates below are superseded where measured.

## 3. The generative model: runtime evaluation

Requirements: local, offline after download, Windows CPU first with optional GPU, quantised,
verified downloads, no compulsory service, and nothing multi-gigabyte in the installer.

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **node-llama-cpp** (llama.cpp bindings, GGUF) | Runs inside the existing Node sidecar. Prebuilt Windows binaries for CPU and Vulkan (no CUDA toolkit needed). Best CPU throughput for quantised models. Streaming, JSON-schema grammars, context reuse | Adds about 30–60 MB of native binaries per platform (pruned at staging); each model is a separate GGUF download | **Chosen** |
| transformers.js generative (ONNX, already installed) | No new native dependency | 2–4× slower than llama.cpp on CPU for 1–3B models; fewer quantised instruct models; no grammar-constrained output | Fallback only |
| Ollama / LM Studio | Easy model management | A separate install and service: violates "no compulsory external service" | Optional integration later, never required |
| ONNX Runtime GenAI / DirectML | Good on some GPUs | Windows GPU only; heavier distribution; less mature from Node | Not now |
| Remote APIs | — | Violates local-first | Excluded |

**Model tiers** (GGUF Q4_K_M; offered in Settings, recommended from detected RAM and VRAM):

| Tier | Model | Download | RAM in use | Typical CPU speed* | When |
|---|---|---|---|---|---|
| Light | Qwen2.5-1.5B-Instruct | ~1.0 GB | ~2 GB | ~15–25 tok/s | ≤ 8 GB RAM |
| **Default** | Qwen2.5-3B-Instruct or Llama-3.2-3B-Instruct | ~2.0 GB | ~3.5 GB | ~8–14 tok/s | 16 GB RAM |
| Quality | Qwen2.5-7B-Instruct | ~4.7 GB | ~6.5 GB (or VRAM) | ~3–6 tok/s CPU, much faster on GPU | 32 GB RAM or a 6 GB+ GPU |

\*Planning estimates for a modern laptop CPU; to be **measured** on this machine before the tiers ship.
The concrete revisions and SHA-256 values will be pinned exactly as for BGE (`model.ts`), taken
from upstream LFS metadata, never typed by hand.

Expected behaviour: the model loads lazily on first use (a few seconds). Retrieval and the
extractive answer show **immediately**, and the generated answer streams in after them. The model is
unloaded after 10 minutes idle to return its RAM. Settings shows the size, a recommended tier, a
download with progress, a verify step, remove, and replace.

## 4. Answer architecture (built first)

```
query ─► hybrid retrieval (unchanged) ─► evidence set ─► synthesiser ─► grounding check ─► Answer
                                         ≤ 8 chunks, ≤ 3 per doc,    extractive (always)
                                         chunk-level RRF             or generative (optional)
```

- **Evidence**: chunks ranked by chunk-level RRF over the keyword and semantic ranks. Each is
  numbered `[n]`, with document, page or heading, and the exact chunk text.
- **Extractive synthesiser** (no model needed): splits the evidence into sentences, scores them by
  query relevance (BGE cosine when the model is installed, BM25-style term weights always), and picks a
  diverse 3–5 with MMR. Every sentence is **verbatim** from a cited chunk. It is labelled as quoted, not written.
- **Generative synthesiser** (optional): gets only the numbered evidence and must cite `[n]` after every claim.
- **Grounding check** (applied to generated text, sentence by sentence):
  - It cites evidence that exists, and it overlaps strongly with one cited passage or quotes it exactly: **stated**.
  - It cites several passages, or paraphrases loosely: **inferred**.
  - It cites nothing, cites a number that doesn't exist, or contains a quotation not found verbatim: **unsupported**. These are shown struck through.
- **Coverage**:
  - *sufficient*: at least 2 strong evidence chunks;
  - *partial*: weak matches only;
  - *insufficient*: no evidence. The UI says "Your files don't cover this" and never asks the model.
- **Concepts**: key terms from the evidence (technical tokens, acronyms, multi-word phrases), weighted
  by evidence frequency × corpus rarity (FTS5 document counts), each with the evidence that contains it.
  The same extractor feeds the knowledge graph.

## 5. Knowledge graph architecture

Persisted in SQLite (migration 3), built incrementally, never at search time.

```sql
concepts(id, label, norm UNIQUE, kind ('term'|'acronym'|'phrase'|'entity'), df, created_at)
concept_mentions(concept_id, chunk_id, count, PRIMARY KEY(concept_id, chunk_id))  -- evidence
concept_edges(a, b, kind ('cooccurs'|'defines'|'part_of'|'related'), weight, evidence_chunks JSON,
              PRIMARY KEY(a, b, kind))
topics(id, label, size) · topic_members(topic_id, concept_id, centrality)
document_links(src_doc, dst_doc, kind ('shares_concepts'|'similar'|'references'), weight, evidence JSON)
```

- **Mentions** are written in the same transaction as a document's chunks, and deleted with them.
  Removing a file removes its evidence; edges whose evidence goes to zero are dropped.
- **Edges**:
  - *cooccurs*: the two concepts appear in the same chunk in at least 2 distinct chunks, weighted by PMI.
  - *defines* and *part_of*: pattern extraction ("X is a Y", "X consists of", a heading hierarchy); with a generative model installed, an optional pass that must cite its chunk.
  - Every edge keeps its evidence chunk ids; edges below the evidence threshold are not shown.
- **Topics**: Leiden or Louvain community detection on the concept graph, recomputed in the background
  after indexing (incremental for small changes). Each topic is labelled by its most central concepts.
- **Document links**: shared rare concepts plus vector similarity of document centroids, each with an explanation ("both
  discuss *depletion region* and *forward bias*").
- **Layout**: no global force-directed hairball. Explore shows topics as clusters (a circle-packing
  or hierarchical layout); opening a topic shows its concepts in a radial or layered layout with edges
  above the threshold; focus mode shows a node's 1-hop neighbourhood. Rendering on canvas
  (Sigma.js on graphology, or a small custom WebGL/canvas renderer) for thousands of nodes; zoom, pan,
  search, filters and keyboard focus.

## 6. Phases

| # | Deliverable | Acceptance |
|---|---|---|
| **1** | **Answer pipeline**: evidence, extractive synthesis, concepts, coverage, the grounding check and the generator interface. The answer panel in Search, with clickable citations that jump to the page | Tests: verbatim citations, correct page and document mapping, the insufficient path, grounding classification on fixed generator outputs. Works with no generative model |
| 2 ✅ | **Generative model** (done): node-llama-cpp in the sidecar; model manager (tiers, hardware check, pinned and verified GGUF, progress, remove); streaming answers | Measured latency per tier on this machine; a grounding test with a real small model; the app is fully usable without it |
| 3 | **Concept layer** (migration 3): mentions, edges with provenance, topics; incremental | Edges disappear when their evidence is deleted; stats stay consistent; a corpus test with known relations |
| 4 | **Explore**: global graph (topics, concepts, documents), search, filters, focus, evidence panel | Readable at 2k concepts; 60 fps pan and zoom; every edge opens its evidence |
| 5 | **Search workspace redesign**: answer, concepts, citations, passages, related documents, a mini graph | Design review against the art direction; motion review (Emil skills) |
| 6 | **Preview**: pdf.js page rendering, page jumps, highlighted spans; images; text with highlights | Citation click opens the exact page |
| 7 | **OCR**: tesseract.js in workers for images and textless PDF pages, `source='ocr'` | OCR corpus test; the UI labels OCR text |
| 8 | **File monitoring**, library browsing, exclusions UI, duplicates (by hash), Collections | A watch test: create, modify, rename and delete reflected within seconds |
| 9 | Polish: performance at 10k+ documents, accessibility, signing, docs | Benchmarks recorded |

## 7. Risks

- **Model quality on CPU**: 1–3B models are good at grounded summaries but weak at deep reasoning.
  The UI states what is quoted, inferred and unsupported, and the extractive answer is always shown first.
- **Concept noise**: term extraction without a model is noisy. Mitigation: corpus-rarity weighting,
  evidence thresholds, stop phrases, and a user "hide concept" action.
- **Installer size**: node-llama-cpp binaries are pruned per platform; models are never bundled.
