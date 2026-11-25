# 04 · Screen-by-screen proposals

Each screen is labelled with three kinds of content:
- **[now]**: exists in the current implementation and is restyled.
- **[design]**: a new layout or presentation of data the app already has (UI work only).
- **[new]**: needs functionality that does not exist yet (core or data work). Cross-referenced to `05-functionality.md`.

Wireframes are at 1440×900 unless stated. Values in wireframes (sizes, counts, dates, recommendations) are illustrative, not measured. `│` marks grid edges; measurements follow `03-art-direction.md` §5.

---

## 1. Search: a research reading experience

### 1.1 Landing (replaces `01`, `02`)

```
┌ sidebar ─┬───────────────────────────────────────────────────────────────────────────┐
│ DEADDROP │ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ │ ← 2 px ink masthead rule
│          │ Information, recovered.                         Wed 25 Nov · 8 files     │ caption / micro
│ Search ▌ │                                                                           │
│ Explore  │ What do you remember?                                                     │ display serif
│ Library  │ ________________________________________________________________ Ctrl K  │ field: bottom rule only
│ Collect. │                                                                           │
│          │ RECENT QUESTIONS                      │ IN YOUR LIBRARY                   │ caption small caps
│          │ 01  Compare forward and reverse bias  │ 8 documents · 1 folder            │
│          │ 02  recipe for banana bread           │ PDF 3 · MD 4 · DOCX 1             │ mono counts
│          │ 03  …                                 │ Last indexed 2 min ago            │
│          │                                       │                                   │
│          │ TRY ASKING                            │ RECENTLY ADDED                    │
│          │ Summarise my notes on paging          │ pn-junction.md        25 Nov      │
│          │ Explain the depletion region simply   │ os-paging.pdf         24 Nov      │
│ ──────── │                                       │                                   │
│ Indexed  │                                       │                                   │
│ 8 · 2 m  │                                       │                                   │
│ Settings │                                       │                                   │
└──────────┴───────────────────────────────────────────────────────────────────────────┘
```

- Left column (cols 1–7): question in `--t-display`, the field, recent questions as a numbered index **[now: history store]**, example
  prompts **[now: `PROMPTS`]**.
- Right column (cols 9–12): library register. Counts by type **[now: `stats` table]**, last indexed **[now]**, recently added
  **[new M1: a `recentDocuments` RPC; the data exists in SQLite]**.
- The suggestions dropdown opens on focus with an empty field (critique F1) **[design]**.
- Browser-preview mode: a single ash line under the masthead, "Browser preview: search runs in the desktop app" **[design]**.

### 1.2 Results with answer (replaces `03`–`06`)

```
┌ sidebar ┬─────────────────────────────────────────────────────┬──────────────────┬ preview (≥1360) ┐
│         │ ← ______Compare forward bias and reverse bias______ │                  │                 │
│         │                                                     │                  │                 │
│         │ ANSWER · From 1 document · ●●○ partial coverage     │ SOURCES          │                 │
│         │ Forward and reverse bias                            │ 1 pn-junction.md │                 │
│         │ ───────────────────────────────────────────────     │   EEE · Sem 3    │                 │
│         │ Aspect      Forward bias      Reverse bias      ¹   │                  │                 │
│         │ Depletion   narrows           widens            ¹   │ CONCEPTS         │                 │
│         │ Current     flows easily      small leakage     ¹   │ (depletion reg.) │                 │
│         │                                                     │ (forward bias)   │                 │
│         │ │ “Under forward bias the depletion region narrows  │ (Zener diode)    │                 │
│         │ │  and current flows easily through the PN          │                  │                 │
│         │ │  junction.”                       pn-junction.md  │ METHOD           │                 │
│         │                                                     │ Qwen2.5 1.5B ·   │                 │
│         │ Inferred  A Zener diode exploits reverse breakdown… │ GPU · 13.7 s     │                 │
│         │                                                     │ 3 claims checked │                 │
│         │ Summary · Detailed · Simple · [Compare ▾]           │ 2 removed ▸      │                 │
│         │ ─────────────────────────────────────────────────── │                  │                 │
│         │ ALSO IN YOUR FILES                         3 files  │                  │                 │
│         │ MD  pn-junction.md     …depletion region narrows…   │                  │                 │
│         │ PDF semiconductors.pdf …                            │                  │                 │
└─────────┴─────────────────────────────────────────────────────┴──────────────────┴─────────────────┘
```

Structure, top to bottom, like a short research article:
1. **Byline** in `--t-caption`: "Answer · From 1 document · partial coverage", where the coverage phrase states what is missing
   ("no passage mentions breakdown voltage") **[new M3: coverage reason from the answer pipeline]**.
2. **Headline** in `--t-title` serif **[now: generated title]**.
3. **Body**: table (subjects as column heads, critique D3 **[fix M5]**), then claims. A claim that is a near-verbatim quote is shown *as a
   quotation* (serif italic block with source) rather than as a "Stated" sentence followed by the same quote again
   **[new M4: claim→extract mapping]**. Inferred claims carry the margin label.
4. **Answer style** control under the answer, one line (critique D4) **[design]**.
5. **Margin column** (cols 9–12): numbered sources, concepts as chips that re-run the search (and later open Explore), method notes
   (model, backend, time, claims checked, removed statements expandable) **[now: all fields exist in the job result]**.
6. **Also in your files**: the document results list, restyled as journal-index rows **[now]**.

States:
- *Retrieving*: 1 px ink progress rule under the field; result skeleton rows.
- *Quoted answer ready, model writing*: the quotations show immediately (Phase 1 output); a line "Writing a summary with Qwen2.5 1.5B ·
  Stop" in ash replaces the headline until the generated answer arrives, then fades in as a block.
- *No model installed*: quotations only, with a quiet link "Get written answers: Settings → Language model".
- *Insufficient* (replaces `08`): serif `--t-heading` "Your files don't cover this.", one line on what was searched (folders, file count),
  and actions: search file names only, check excluded folders, add a folder **[design; "excluded folders" needs M7]**.

At 1280: the margin column folds under the answer as a two-column block; the preview becomes an overlay sheet.

## 2. Explore: an information atlas **[new: Phases 3–4]**

Today: does not exist (no route, no data). Requires the concept layer (M8) and graph APIs (M9).

```
┌ sidebar ┬──────────────────────────────────────────────────────────────────────────────────────┐
│         │ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ │
│         │ Explore                                                 214 concepts · 9 topics       │
│         │ ATLAS ─ Topics ─ Concepts ─ Documents         filter ________   [EEE ×] [Sem 3 ×]   │
│         │ ┌──────────────────────────────────────────────────┐ ┌──────────────────────────────┐ │
│         │ │                                                  │ │ TOPIC                        │ │
│         │ │   ( Semiconductors )        ( Operating systems )│ │ Semiconductors               │ │
│         │ │     ○ depletion region        ○ paging           │ │ 14 concepts · 4 documents    │ │
│         │ │     ○ forward bias ─────○ diode                  │ │                              │ │
│         │ │                                                  │ │ STRONGEST LINKS              │ │
│         │ │   ( Networks )                                   │ │ forward bias — depletion     │ │
│         │ │                                                  │ │   region · 6 passages        │ │
│         │ │  scale ├──┤ 10 documents                         │ │                              │ │
│         │ └──────────────────────────────────────────────────┘ │ EVIDENCE                     │ │
│         │                                                      │ “Under forward bias…” ¹      │ │
│         │                                                      └──────────────────────────────┘ │
└─────────┴──────────────────────────────────────────────────────────────────────────────────────┘
```

- An atlas, not a hairball: topics as labelled regions (circle packing, Mineral hairlines, serif labels), concepts as small ink dots
  with labels at legible zoom levels only, edges drawn only above the evidence threshold and only for the focused node.
- Instrument-style chrome: a scale bar, counts in mono, a legend that names exactly what an edge means ("appear together in ≥ 2 passages").
- Right panel (cols 9–12): the selected topic, concept or document, its strongest links and **the evidence** (quotations) behind each
  link. Every edge opens its passages.
- Keyboard: arrows move between neighbours, Enter focuses, Esc steps out; a list view of the same data for screen readers (AC-A4).

## 3. Library: an editorial archive (replaces `09`)

Today: "Browsing by type is not built yet." The data (documents, types, sizes, dates, folders) exists in SQLite; a listing RPC does not (M2).

```
┌ sidebar ┬──────────────────────────────────────────────────────────────────────────────────────┐
│         │ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ │
│         │ Library                                          8 documents · 41 MB · 1 folder      │
│         │ All · PDF 3 · Markdown 4 · Word 1 · Images 0      sort: Recently modified ▾  filter __ │
│         │                                                                                      │
│         │ NOVEMBER 2026 ─────────────────────────────────────────────────────────────────────  │
│         │ MD   pn-junction.md            EEE / Semester 3            487 B     25 Nov   ✓      │
│         │ PDF  os-paging.pdf             CS / Operating Systems      2.1 MB    24 Nov   ✓      │
│         │ DOCX lab-report.docx           EEE / Labs                  88 KB     20 Nov   ✓      │
│         │ OCTOBER 2026 ──────────────────────────────────────────────────────────────────────  │
│         │ PDF  scan-03.pdf               Scans                       4.4 MB    12 Oct   ⚠ no text │
└─────────┴──────────────────────────────────────────────────────────────────────────────────────┘
```

- An archive register: grouped by month (or by folder, a toggle), with run-in month headers on a rule, mono columns for size and date,
  a status mark (indexed, skipped with reason, error).
- Type filters move from the sidebar into this header (critique A5). Selecting a row opens the same preview sheet as Search.
- "Skipped" files show their reason (no text, too large, unsupported, excluded) **[new M2 exposes the existing skip reasons]**.
- Collections (sidebar) **[new M10]**: user-made sets of documents and saved answers; the same register layout.

## 4. Document preview (replaces `06`, `07`)

```
┌ preview sheet (paper) ───────────────────────┐
│ MD · EEE / Semester 3                     ✕  │ micro
│ pn-junction.md                               │ title serif
│ [Open]  Show in folder                       │ primary is the only signal fill
│ ──────────────────────────────────────────── │
│ CITED PASSAGE  ¹                             │
│ ▌ Forward bias                               │ run-in heading (no "##")
│ ▌ Under forward bias the depletion region    │ signal-wash left bar for the cited span
│ ▌ narrows and current flows easily…          │ marker highlight for query terms
│                                              │
│ BEFORE / AFTER                               │ neighbouring chunks, ash, collapsible
│ ──────────────────────────────────────────── │
│ ABOUT THIS FILE                              │
│ Type        Markdown        Size    487 B    │ 2-column details, mono values
│ Modified    25 Nov 2026     Chunks  1        │
│ Found by    words ● meaning ● name ○         │ labelled (critique D5)
│ Location    D:\Projects\…\pn-junction.md     │ path middle-truncated, full on hover/copy
└──────────────────────────────────────────────┘
```

- No "phase 7" copy (D6). Until page rendering lands, the preview shows the cited passage in context (neighbouring chunks
  **[new M6: a `chunkContext` RPC]**). When pdf.js rendering arrives (roadmap phase 6), the passage block is replaced by the page with the
  span highlighted.
- Matching passages: one highlight treatment (marker), Markdown heading markers stripped for display (B4).
- Resizable from its left edge (320–560 px) **[design]**; overlay sheet under 1360 px.

## 5. Settings and model manager (replaces `10`, `11`)

```
┌ sidebar ┬───────────────────────────────────────────────────────────────────────┐
│         │ Settings                                                              │
│         │ General · Folders · Search model · Language model · Privacy · About   │ in-page index, sticky
│         │ ───────────────────────────────────────────────────────────────────── │
│         │ LANGUAGE MODEL                                                        │
│         │ Your computer: 16 GB RAM · Intel Core 5 210H · RTX 3050 6 GB · N GB free │
│         │ Recommended: Phi-3.5 mini — fits in GPU memory.                       │ one sentence, once
│         │                                                                       │
│         │         Model            Download  Memory   Speed here   Licence      │
│         │ ● In use Qwen2.5 1.5B    1.12 GB   ~2 GB    90 tok/s GPU  Apache-2.0  [Remove] │
│         │ ○        Phi-3.5 mini    2.39 GB   ~3.5 GB  not measured  MIT        [Download] │
│         │ ○        Qwen2.5 7B      4.68 GB   ~6.5 GB  not measured  Apache-2.0 [Download] │
│         │                                                                       │
│         │ Downloads come from a pinned Hugging Face revision and are verified   │
│         │ (SHA-256) before use. Nothing is sent anywhere.                       │
└─────────┴───────────────────────────────────────────────────────────────────────┘
```

- A comparison table instead of three stacked cards; the hardware reason stated once (D8). One unit system: decimal GB (`formatBytes`
  changes from GiB, or the catalog switches; pick decimal and test it).
- Download progress inline in the row: a 2 px ink bar with mono "412 / 1,117 MB · 18 MB/s · Cancel".
- Folders section: a register (path, file count indexed vs found, last scan, Remove) **[now]**, plus exclusions **[new M7]**.
- Theme: System / Archive / Obsidian **[new: theme setting, UI-only]**.
- Privacy section states plainly what touches the network (only the two downloads), mirroring ARCHITECTURE.md.

## 6. Global

- Sidebar collapsed (`13`): 56 px rail, tooltips with labels and shortcuts (F3).
- Toasts: bottom-left above the status line, paper background, ink text, one line, no colour unless error.
- Shortcuts overlay `?` (F2).
- Dev fixtures page (`12`) stays dev-only and becomes the visual regression page for the new components (AC-V2).
