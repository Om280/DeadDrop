# 09 · Product design roadmap (approved sequence)

Recorded 2026-11-26 from the owner's brief. **Each phase stops for review; the next starts only after approval. Nothing is pushed.**

Fixed for every phase: Graphite Light and Graphite Dark are permanent (no colour experiments); Instrument Serif (editorial
headings), Geist Sans (interface), Geist Mono (technical metadata); the tokens, 12-column grid and shared components of the
foundation. Avoid generic AI dashboards and chat UIs, cards everywhere, gradients and glows, decorative network graphics, arbitrary
rounded containers, and small type. Never replace working backend capabilities with fake UI, and never fabricate data.

Per-phase process: inspect the implementation → capture the running app → identify problems → propose the composition → implement →
capture 1920×1080, 1440×900 and 1280×800 in both themes → critique → refine (meaningful passes only) → regression tests →
separate commits → stop and report.

| Phase | Scope | Gate |
|---|---|---|
| 0 | Design-system foundation (tokens, themes, fonts, shell, grid, components, states, accessibility) | Under review |
| 1 | **Search**: a research-reading experience, not a chatbot. Question and search; generated answer (title, overview, hierarchy, measure, lists, tables, math, Stated/Inferred, coverage consistent with claims); editorial citations that open the source with page/section; secondary evidence column; concepts shown only as real data supports; ranked results easy to scan. States: empty landing, active search, loading answer, generated answer, no supporting evidence, partially covered, failed generation with quote fallback, cancelled, citation selected, comparison, long answer and scrolling | Stop after Search |
| 2 | **Document preview**: reading surface, header and metadata, page/section navigation and highlighting *only where the preview implementation supports them* (PDF, DOCX, Markdown, text per real capability), citation navigation, selection, search context, resizing, empty/unsupported states, focused reading mode | Stop after Preview |
| 3 | **Library**: editorial archive; listings, file types, metadata, indexing status, sort/filter, search and selection, recently indexed, empty/error states, folders and exclusions where implemented. Missing backend features are listed separately and need approval | Stop after Library |
| 4 | **Explore / knowledge atlas**: first inspect the concept and relationship data that exists; distinguish extracted concepts, co-occurrence, documents containing concepts, inferred and confirmed relationships; present the data model and the smallest reliable backend needed **before** substantial backend work; no hard-coded sample graphs; graph generation separate from the visual layer | Design + data model approval, then implementation |
| 5 | **Settings**: precise instrument configuration (appearance, theme, model manager with download/load/unload, hardware and recommendations, indexing, folders, privacy and storage, about); verify every action still works | Stop after Settings |
| 6 | **Product-wide refinement**: visual consistency, accessibility (contrast, keyboard, focus, screen-reader labels, High Contrast, text scaling), performance (search, resizing, large documents, long answers, graph rendering, model loading, React rendering), full journey in both themes (add folder → index → search → grounded answer → citations → source → concepts → relationships → settings), final captures, full tests, final report | Final |
