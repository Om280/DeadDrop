# 02 · Critique of the current implementation

Everything here describes **what is on screen today** (commit a5ea34e plus the uncommitted Phase 1 and 2 work), seen in the
screenshots in `screens/`. File names are given as `state@width`, e.g. `04@1440` = `screens/04-generated-answer--1440x900.png`.

Verdict in one line: **a competent dark developer tool that looks like every other dark developer tool.** The engineering under it
(grounded answers, stated/inferred claims, verbatim extracts, local models) is unusual and careful; the interface hides that behind
a generic graphite-and-cyan skin, a narrow centred column and a pile of 11 px mono labels.

Each item: **Problem** → **Why it matters** → **Do instead.** Severity: **S1** breaks trust or comprehension, **S2** clearly hurts
use or quality, **S3** polish.

---

## A. Composition and layout

**A1 · S2 · The landing page is a void.** (`01@1920`, `02@1440`)
- Problem: the heading, field, recent searches and folder sit in a ~720 px column; at 1920×1080 about 40% of the window is empty
  and the content floats at the top third with nothing anchoring it.
- Why: empty space without structure reads as "nothing here yet", not calm. The landing is also the only place the app can show what
  the library contains, and it shows one folder row.
- Do instead: an editorial front page. The search field on a baseline grid, beneath it a register of the library (counts by type, last
  indexed, latest additions), recent questions as a numbered index, and Explore's topics as a typographic list. Use the width with
  columns, not with a wider single block.

**A2 · S2 · Left edges do not line up.** (`04@1440`, `06@1440`)
- Problem: the back arrow sits at x≈252, the search field at ≈275, the answer block at ≈288, result rows at ≈240, the "ANSWER" label at
  ≈288 but the tabs' pill at ≈288 with its text at ≈298.
- Why: four nearly-equal edges look like mistakes. Swiss layouts depend on one hard left edge.
- Do instead: one content gutter. Everything in the reading column starts at the same x; affordances such as the back arrow hang in the margin.

**A3 · S2 · Panel widths are fixed, not proportional.** (`04@1920`, `04@1280`)
- Problem: at 1920 there is a ~415 px dead gap between the 760 px answer column and the 420 px preview. At 1280 the same preview squeezes
  the answer to ~560 px and the comparison table wraps cell text onto three lines.
- Why: the answer is the primary reading surface; it should get the space, and the preview should yield.
- Do instead: a 12-column grid with a reading measure of 62–72 ch for prose and tables allowed to break wider. The preview is a resizable
  panel (320–560 px) that becomes an overlay sheet below 1360 px. Spec in `03-art-direction.md` §5.

**A4 · S3 · The top bar carries almost nothing.** (`01`–`13`)
- Problem: a 44 px bar holds the word "Search" in grey and, in dev, an amber "Dev bridge · local Node core" chip.
- Why: wasted vertical space on every screen, and the amber chip is the loudest thing on the landing page.
- Do instead: fold the page title into the content's own heading. Runtime and index status move into a quiet status line at the bottom
  of the sidebar (where index status already is). The dev chip becomes ash text.

**A5 · S3 · The sidebar is a list of things that do not exist.** (`09@1440`, every screen)
- Problem: Library lists All files, Documents, Images, Code, Recent; the Library page then says "Browsing by type is not built yet".
  The index summary says "1 folder · 8 files" while the folder row on the landing says "9 files" (`02@1440`).
- Why: a navigation entry that leads to an apology is worse than no entry. Mismatched counts undermine a product whose pitch is accuracy.
- Do instead: navigation is Search · Explore · Library · Collections, with types as filters inside Library. Ship an entry only when its
  page works. Reconcile the two counts (indexed vs. found on disk) and label them as such.

## B. Typography

**B1 · S2 · No typographic voice.** (`01`, `04`)
- Problem: every heading is Geist semibold; "What do you remember?" and "Comparison of Forward Bias and Reverse Bias" look like
  form titles.
- Why: the brief asks for editorial, research-reading quality; the current type says "settings dialog".
- Do instead: Instrument Serif for display and answer headings (400 only, which suits it), Geist for UI and body, Geist Mono for
  numbers, paths and metadata. Scale in `03-art-direction.md` §4.

**B2 · S2 · The type scale is ad hoc.** (CSS inventory)
- Problem: 32 declarations of `font-size: 11px`, plus 10, 10.5, 11.5, 12, 13.5, 14, 15, 16, 22 and 28 px. Half-pixel sizes render
  differently across Windows DPI settings.
- Why: too many near-identical sizes flatten the hierarchy; nothing feels deliberately small or large.
- Do instead: 8 sizes from one ratio, as tokens, with no raw `font-size` in components (acceptance criterion AC-T1).

**B3 · S2 · Mono is overused for prose.** (`04@1440`, `11@1440`, `06@1440` details table)
- Problem: coverage warnings, metadata, model descriptions, the dev chip and the "1 passages · 1 document · 13.7 s" line are all mono,
  often letter-spaced uppercase at 10–11 px.
- Why: mono at that size is the hardest text in the app to read, and it is used for sentences people must read ("Partial match: read
  the sources before relying on this").
- Do instead: mono only for things that are literally code-like: numbers in tables, paths, hashes, file sizes, timings, keyboard keys.
  Sentences are always Geist.

**B4 · S2 · Raw Markdown leaks into passages.** (`06@1440` preview, `05@1440` result snippets)
- Problem: "## Forward bias" appears inline in passages and snippets.
- Why: it looks broken and makes the verbatim evidence harder to read.
- Do instead: strip heading markers in display (not in the stored text) and render the heading as a small-caps run-in label.

**B5 · S3 · Highlighting is heavy.** (`06@1440` preview)
- Problem: matched terms are bold *and* underlined *and* recoloured.
- Why: in a dense passage, three signals per word turn the paragraph into noise.
- Do instead: one signal: a marker-yellow background (`--marker`) with no weight change.

## C. Colour

**C1 · S2 · Cyan is doing every job.** (`04`, `06`, `11`)
- Problem: the active nav icon, citation chips, concept bullets, the "Found by" bars, progress, the focus ring and the primary button are all
  #46d5dc.
- Why: when one colour means "active", "link", "data", "progress" and "primary action" at once, it means nothing. It is also the
  generic "AI tool" colour the brief explicitly excludes.
- Do instead: a single Signal (terracotta) used *only* for the current selection and the one primary action per view. Citations use ink with
  a hairline; data marks use Mineral; progress uses ink.

**C2 · S1 · The coverage colour contradicts the claims.** (`04@1440`, `06@1440`)
- Problem: the answer header says, in amber, "Partial match: read the sources before relying on this", and directly beneath it three
  claims are labelled "STATED" and backed by an exact quote.
- Why: the two most important trust signals disagree on one screen. A user cannot tell which to believe.
- Do instead: coverage and claim support are one system: a coverage line with a plain-language explanation ("1 document matched; 3 of 3
  claims are quoted from it"), and per-claim marks using the same vocabulary. Partial coverage should describe *what is missing*, not
  warn generically. This needs a small core change (see `05-functionality.md` M3).

**C3 · S3 · Status colours are saturated neon.** (`02@1440` sidebar "Up to date" green bar, amber chip)
- Do instead: muted, warm status tones that pass 4.5:1 (tokens in `tokens.json`).

## D. Components

**D1 · S1 · The generated answer repeats the quoted extract.** (`06@1440`)
- Problem: three "STATED" claims are followed immediately by "What your files say, word for word", which shows the same three
  sentences again.
- Why: the user reads everything twice and cannot see what the model added.
- Do instead: when a claim is a near-verbatim quote, show it once, as a quotation with its source; the extract section shows only
  passages the generated answer did not use. Requires the answer payload to mark which extract sentences a claim covers (M4).

**D2 · S2 · Citation chips are noise.** (`04@1440`, `06@1440`)
- Problem: a boxed `[1]` follows every table cell and every sentence. With one source, nine identical chips say nothing.
- Why: citations should help you reach the source; nine identical ones teach you to ignore them.
- Do instead: superscript numerals in Geist Mono, hairline-underlined. In tables, cite per row in a gutter column. When the whole answer
  rests on one source, say so once in the byline and drop per-cell marks.

**D3 · S1 · The comparison table mislabels its first column.** (`04`, `06`)
- Problem: the subject column is headed "PN Junction" (the topic) and the subjects are "Forward Bias" and "Reverse Bias"; a third column
  repeats Forward Bias.
- Why: a wrong header on an evidence table is a correctness bug as far as the reader is concerned.
- Do instead: the attribute column is unlabelled or labelled "Aspect"; subjects are the column heads. Fix in `GeneratedAnswer` mapping
  and add a test (M5).

**D4 · S2 · Answer-mode tabs wrap.** (`04@1440`, `04@1280`)
- Problem: seven tabs (Auto … Topic overview) wrap onto two lines at 1440 and 1280; "Topic overview" orphans under "Auto".
- Do instead: a compact segmented control showing Auto plus the current mode, with the full list in a menu (keyboard: `M`). Or a
  single-line scroller. Never wrap.

**D5 · S2 · "Found by" bars are cryptic.** (`06@1440` preview details, `05` result rows)
- Problem: three tiny cyan bars with no labels.
- Do instead: a labelled micro-table: *words · meaning · name*, each a filled or empty mark with a tooltip that says what matched.

**D6 · S1 · Roadmap language in product UI.** (`06@1440`, `07@1440`)
- Problem: "Page preview is not available yet. Rendering of the original file arrives in phase 7."
- Why: users do not know what "phase 7" is; it makes the product look unfinished on purpose.
- Do instead: never show the roadmap. Until rendering exists, show the passage in context (previous and next chunks) and an **Open**
  button.

**D7 · S3 · The empty state is decorative.** (`08@1440`)
- Problem: a dotted grid with "x 10 y 04" coordinates and a viewfinder glyph above "No files match …".
- Why: the decoration has no meaning; the helpful part (try another phrasing) is in 12 px grey.
- Do instead: a typographic empty state: the question in serif, a one-line reason, and concrete next steps (search file names only,
  check excluded folders, add a folder).

**D8 · S2 · The model manager is a wall of mono.** (`11@1440`)
- Problem: the same GPU reason repeats for all three models; sizes mix GiB ("1.0 GB" from `formatBytes`) and decimal GB ("1.12 GB" in the
  catalog); the primary button is cyan.
- Do instead: a comparison table: one row per model with size, memory, measured speed and fit; the hardware summary stated once above
  it; one unit system (decimal GB, as Windows Explorer and Hugging Face show).

**D9 · S3 · Radii are inconsistent.** (CSS inventory: 3, 6, 10, 1 px, 50%, plus a hard-coded 10 px)
- Do instead: two radii: 2 px for controls, 0 for panels and tables (the editorial look is square), 999 px for pills only.

## E. Information design

**E1 · S2 · The answer has no hierarchy of trust.** (`04`)
- Problem: the table, stated claims, the "3 statements removed" note, timing and the quoted extract are all at similar weight.
- Do instead: a research-article structure: headline answer, then the evidence (quotations), then the model's synthesis, then method notes
  (timing, model, removed statements) as a footer in small type.

**E2 · S2 · Concepts are a bullet list with no function.** (`06@1440` bottom)
- Problem: seven cyan-bulleted terms that do nothing on click.
- Do instead: concepts become links into Explore (once it exists) and, until then, re-run the search with that term.

**E3 · S3 · Timing is shown as decoration.** ("65 ms", "13.7 s" in the header line)
- Do instead: keep it, but as method metadata in the footer.

## F. Interaction and desktop usability

**F1 · S2 · Focusing the field does not open suggestions.** (`02@1440`)
- Problem: the capture focused the field programmatically and no dropdown appeared, so `02` is visually identical to `01`. Suggestions open
  on typing or arrow keys only.
- Why: a user who clicks into the field gets no hint of recent questions or example prompts.
- Do instead: open on focus when the field is empty (recent + 3 prompts); close on Escape.

**F2 · S2 · No keyboard map is visible.** Ctrl K, Ctrl B and arrow navigation exist but only Ctrl K is shown.
- Do instead: a `?` overlay listing shortcuts; shortcut hints in menus.

**F3 · S3 · Collapsed sidebar is icons only, no tooltips.** (`13@1440`)
- Do instead: tooltips with the label and shortcut.

**F4 · S2 · Browser-preview copy is wrong.** (`91@1440`)
- Problem: the message says the index and search engine "live in the Rust core". The core is the Node sidecar; Rust is only the window shell.
- Why: inaccurate copy in a product that sells accuracy; it also only appears after a failed search.
- Do instead: correct the copy ("the DeadDrop core") and show the preview notice once, on the landing page, before the user types.

## G. What is already good (keep)

- The honesty model: stated / inferred / removed claims, verbatim extracts, abstention when evidence is missing.
- Fast, keyboard-first search with recent history.
- The preview's details table (type, size, dates, chunks, location) is the right content; it needs layout, not removal.
- Restraint in motion: almost nothing animates. Keep it that way.
