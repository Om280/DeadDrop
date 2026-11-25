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

### Fix
1. **Give coverage a reason, computed deterministically in `answer.ts`** (no model):
   ```ts
   coverage: 'sufficient' | 'partial' | 'insufficient'
   coverageDetail: {
     documents: number            // distinct documents in the kept evidence
     strongPassages: number       // existing `strong`
     missingTerms: string[]       // query content terms (stemmed, stop words and task words such as
                                  // compare/explain/summarise removed) that occur in no kept passage
     reason: 'multiple-sources' | 'single-source' | 'missing-terms' | 'weak-matches' | 'none'
   }
   ```
   `reason` precedence: `none` (insufficient) → `missing-terms` (any missing) → `weak-matches` (`strongPassages === 0`) →
   `single-source` (`documents === 1`) → `multiple-sources`.
2. **Coverage speaks about the question, claims speak about sentences.** The UI copy is derived from `reason`, never a generic warning:
   - `single-source`: "From 1 document." (neutral ink, **not** a warning: one good source is not a defect.)
   - `missing-terms`: "Your files don't mention *breakdown voltage*." (warning tone; names the gap.)
   - `weak-matches`: "Only loosely related passages were found." (warning tone.)
   - `multiple-sources`: "From 3 documents."
3. **Reconciliation rule after generation** (pure function in the UI, `answerTrust(answer, generation)`):
   - Warning tone is allowed only for `missing-terms` and `weak-matches`.
   - With `weak-matches`, a generated claim may not be shown as *Stated* unless it is a near-verbatim quotation (C2's threshold);
     otherwise it is downgraded to *Inferred* in display. This removes the contradiction from the other direction: a weak retrieval
     cannot sit under confident labels.
4. The method footer keeps the raw numbers (passages, documents, time) for anyone who wants them.

### Tests
- `answer.test.ts`: one strong document answering exactly → `reason: 'single-source'`, `missingTerms: []`.
- `answer.test.ts`: a question naming a term absent from the corpus → `missing-terms` listing that term.
- `AnswerPanel.test.tsx`: `single-source` with all-stated claims renders no warning-tone element; `weak-matches` with a paraphrased
  "stated" claim renders it as Inferred.
- Invariant test over a table of (reason × claim kinds): a warning-tone coverage line and a *Stated* label never co-occur unless the claim
  is a quotation.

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
   row headers keep `scope="row"`. Cells the files do not cover keep the existing "not in your files" text.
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

1. C3 (core + small UI header change), 2. C1 (core detail + UI copy), 3. C2 (UI merge). One commit each, all tests green, then a capture of
states 04–06 to confirm on screen. Only then does the visual work (08-design-system-plan.md) begin.
