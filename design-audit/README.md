# DeadDrop design audit · Stage 1: visual audit and art direction

**DEADDROP — Information, recovered.**

Status (2026-11-25): audit and proposal complete. **No application code, CSS, components or tokens were changed.** Nothing committed.

| File | Contents | Kind |
|---|---|---|
| [01-screenshot-index.md](01-screenshot-index.md) | 45 real screenshots of the current app at 1920, 1440 and 1280 | Current implementation |
| [02-critique.md](02-critique.md) | 29 problems in 6 areas plus what to keep, each with problem, why, do instead, severity | Current implementation |
| [03-art-direction.md](03-art-direction.md) | Editorial Computing: principles, Archive/Obsidian colour tokens with contrast, type system, layout grid, components, motion | Proposed design |
| [tokens.json](tokens.json) | The same tokens, machine-readable (W3C draft format, Figma-variable ready: 2 modes) | Proposed design |
| [04-screens.md](04-screens.md) | Search, Explore, Library, Preview, Settings/model manager: wireframes and states, each element tagged now/design/new | Proposed design |
| [05-functionality.md](05-functionality.md) | What must be preserved; 15 missing pieces (M1–M15) the designs depend on | New functionality required |
| [06-implementation-plan.md](06-implementation-plan.md) | Phased React plan (P0–P5) and 22 measurable acceptance criteria | Plan |
| [07-correctness.md](07-correctness.md) | Root causes and fixes for the three answer correctness bugs (coverage vs labels, repetition, table headings) | Fixes required before visual work |
| [08-design-system-plan.md](08-design-system-plan.md) | Approved implementation plan: tokens and themes, fonts, shell, grid, components, states, accessibility, stage gates | Plan |
| `tools/capture.mjs` | Screenshot harness (Chrome DevTools protocol, no new dependencies) | Tooling |
| `tools/contrast.mjs` | WCAG contrast check of the proposed palettes | Tooling |

## The five most important findings

1. **Trust signals contradict each other** (C2): an amber "Partial match" warning sits above claims labelled "Stated". Coverage and
   claim labels must be one system.
2. **The answer says everything twice** (D1): generated "stated" claims are followed by the same sentences as the quoted extract.
3. **A wrong table header** (D3): the comparison table labels its subject column with the topic. A correctness bug to the reader.
4. **Generic skin** (B1, C1): Geist-only headings and cyan for every purpose; nothing says "reading room" or "instrument".
5. **Layout does not use the window** (A1, A3): a 40% void on the landing, a 415 px dead gap at 1920, a squeezed answer at 1280.

## Decisions (2026-11-25)

- Art direction approved: Instrument Serif / Geist / Geist Mono, 12-column grid, editorial composition.
- Colour: **Graphite** (neutral graphite + terracotta-coral) adopted on 2026-11-25, replacing Archive/Obsidian; see 03-art-direction.md §2.
- Instrument Serif approved, bundled locally (OFL-1.1).
- Figma skipped for now: this folder and `tokens.json` are the specification; the running app and its captures are the review
  environment. File `KeNuy80FXLpZMs0KVAYntF` is left unchanged; no Starter-plan calls are spent.
- Phase 1 and 2 committed (a4ac8c7) before design work; the audit committed separately.
