# 07 · Three correctness fixes (before visual implementation)

These are **correctness bugs**, not styling. Each is fixed in core or answer logic with tests, in its own commit, **before** the
Search redesign. The redesign then renders the corrected data. Code references are to commit a4ac8c7.

---

## C1 · Coverage must not contradict the claim labels

### What happens
`04@1440`: the header says *"Partial match: read the sources before relying on this"* (amber), and below it every claim is
labelled **Stated** and backed by an exact quote.

### Root cause
Two independent measures share one vocabulary of trust:
- **Coverage** (`core/src/answer.ts:292-295`) measures *retrieval strength*: it is `partial` unless there are two strong sources, or one strong
  source whose best sentence clears `strongCosine`. One short Markdown file about PN junctions is therefore "partial" even when it answers
  the question exactly.
- **Stated / Inferred** (`synthesize.ts` validation) measures *support for one sentence*: lexical overlap with its cited passage.

`AnswerPanel.tsx:5-8` turns `partial` into a generic warning that reads as a verdict on the whole answer, including claims the validator
has just confirmed.

### Fix (revised 2026-11-25 after review)

Two principles from the review:
- **Retrieval is not proof of absence.** Search returns the best passages it found; it never checks every sentence of every file for
  every meaning. So the app never says "your files don't contain X". It says "No supporting evidence was found in the indexed
  documents" (or "…for *X*…").
- **Document count does not decide coverage.** One document can answer a question completely; three documents can each touch it and
  still leave part unanswered. Coverage is judged from the evidence that is relevant to the question.

**Query-level coverage** (does the evidence address the question?) and **claim-level support** (is this sentence backed by its
passage?) stay separate concepts with separate wording. Coverage never comments on claims, and claim labels never comment on the question.

1. **Coverage from the question's aspects, not from counts** (`answer.ts`, deterministic, no model):
   - *Aspects*: the query's content terms (stop words and task words such as compare, explain, summarise, difference, happen removed),
     stemmed.
   - *Unmatched aspects*: aspects that occur in none of the relevant evidence passages.
   - *Focus*: whether the evidence addresses the question as a whole: the best relevant sentence is a clear semantic match
     (`strongCosine`), or one passage contains at least half of the aspects together.
   - `insufficient` = no relevant evidence. `partial` = some aspect unmatched, or no focused evidence. `sufficient` = every aspect matched
     and focused evidence. The number of documents and passages is not an input.
   - The result carries `coverageDetail: { reason: 'covered' | 'unmatched-terms' | 'loose-matches' | 'no-evidence', unmatched: string[] }`.
2. **Wording** (`AnswerPanel.tsx`), about the question only:
   - `covered`: "Grounded in 3 passages" (the count is information, not a verdict).
   - `unmatched-terms`: "Partly covered: no supporting evidence was found for “breakdown voltage” in the indexed documents".
   - `loose-matches`: "Partly covered: the closest passages match the question only loosely".
   - `no-evidence`: "No supporting evidence was found in the indexed documents". The same wording replaces "Nothing in your indexed files
     matches this question", "Your indexed files do not contain enough relevant material" and the table's "not in your files" cell
     (which becomes "no evidence found").
3. Claim labels (Stated / Inferred) are unchanged: they are computed per sentence against the cited passage and remain correct whatever the
   coverage. The old generic warning "read the sources before relying on this" is removed, because it made coverage read as a verdict on
   the claims.
4. The method footer keeps the raw numbers.

### Tests
- One document whose passages contain every aspect of the question → `sufficient` (a single source can be complete).
- Two documents that both match but leave an aspect unmatched → `partial` with that aspect in `unmatched` (several sources can be
  incomplete).
- Task words ("compare", "explain", "what happens") never appear in `unmatched`.
- No evidence → `insufficient`, `reason: 'no-evidence'`, note uses the "No supporting evidence was found" wording.
- UI: `partial` with `unmatched-terms` names the terms; no rendered coverage line contains "do not cover", "don't contain" or "not in your
  files"; the old "read the sources before relying" text is gone.

---

## C2 · Generated claims and quotations must not repeat each other

### What happens
`06@1440`: three Stated claims, then "What your files say, word for word" repeats the same three sentences.

### Root cause
The quoted extract (Phase 1, `answer.ts:297-321`) and the generated claims (Phase 2) are produced independently from the same passages.
With a single short source, a small model copies the sentences, the validator rightly marks them Stated (≥ 60% overlap), and the UI
(`AnswerPanel.tsx:95-110`) renders both lists in full.

### Fix
A pure, tested function `mergeEvidence(extract, statements)` in `src/features/search/` (the data is already all in the UI):
1. Normalise both sides (lower case, content words, stemmed with the same light stemmer used in core; a small shared helper).
2. A statement **quotes** an extract sentence when they share a citation and either the statement is a near-substring of it or their
   content-word Jaccard is ≥ 0.7.
3. Output:
   - a quoting statement is rendered **once, as the quotation** (the verbatim extract text, serif italic, with its citation); its Stated
     label becomes *Quoted*;
   - consumed extract sentences are removed from the extract section;
   - if the extract section is empty after merging, it is not rendered;
   - non-quoting statements are unchanged.
4. Applies to overview, claims and conclusion alike. Comparison table cells are short phrases and are not merged.

The core result is not changed: both lists remain available (tests, export, future "show all quotations").

### Tests
- The exact fixture from the screenshot: 3 extract sentences, 3 near-identical stated claims → 3 quotations, 0 extract items, no
  heading "word for word".
- A paraphrase below the threshold stays a claim and its extract sentence stays.
- No visible sentence (normalised) appears twice anywhere in the rendered answer (DOM-level assertion in `AnswerPanel.test.tsx`).

---

## C3 · Comparison tables need correct subject and attribute headings

### What happens
`04@1440`: columns *PN Junction · Forward Bias · Reverse Bias* for the question "Compare forward bias and reverse bias". "PN Junction" is
the topic, not a compared subject; its cells copy Forward Bias ("narrowed", "easily through the PN junction"). The attribute column has no
heading (`GeneratedAnswer.tsx:159`, an empty `<th />`).

### Root cause
- The grammar (`synthesize.ts:116-131`) lets the model invent 2–3 free-text subjects; validation (`:339-343`) only checks that subjects
  are distinct and that every cell names one of them. The topic passes both checks.
- No check that a column carries information of its own.
- The UI leaves the header cell for attributes empty.

### Fix
1. **Subjects from the question when it names them.** `subjectsFromQuery(q)` parses the common forms: *compare A and/with/to B (and C)*,
   *A vs/versus B*, *difference(s) between A and B*, *A or B*. When it returns 2–3 subjects, the grammar's `subjects` items and each cell's
   `subject` become an **enum** of exactly those strings (the same technique as the evidence-id enum), so the model cannot add the topic.
2. **In every case**, validation drops a subject whose filled cells all duplicate another subject's cell in the same row (it carries no
   information of its own), then requires ≥ 2 subjects. In the screenshot this alone removes "PN Junction".
3. **Rows**: drop rows with fewer than 2 filled cells (nothing compared); de-duplicate aspects case-insensitively; an aspect may not equal a
   subject name.
4. **Headings**: the first header cell reads **Aspect** (`<th scope="col">`); subject headers use the casing from the question when parsed;
   row headers keep `scope="row"`. Cells without evidence read "no evidence found" (see C1).
5. A table dropped by these rules is reported like today: "Comparison table: … " in the removed list, with the specific reason.

### Tests (`llm.test.ts`, fake engine)
- `subjectsFromQuery` on 10 phrasings (including "Compare forward bias and reverse bias" → `["forward bias", "reverse bias"]`) and 5 that
  must return nothing.
- The schema for a parsed query contains the subject enum.
- The screenshot's raw model output (PN Junction + Forward + Reverse) → a 2-subject table without PN Junction.
- A row with one filled cell is dropped; a table left with one subject is removed with a reason.
- `GeneratedAnswer.test.tsx`: the first header reads "Aspect" and every header cell has a `scope`.

---

## Order and commits

1. C1 (core coverage + UI wording), 2. C2 (UI merge), 3. C3 (core validation + table header). One commit each, all tests green, then a capture of
states 04–06 to confirm on screen. Only then does the visual work (08-design-system-plan.md) begin.
