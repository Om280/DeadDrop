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
| `tools/capture.mjs` | Screenshot harness (Chrome DevTools protocol, no new dependencies) | Tooling |
| `tools/contrast.mjs` | WCAG contrast check of the proposed palettes | Tooling |

## The five most important findings

1. **Trust signals contradict each other** (C2): an amber "Partial match" warning sits above claims labelled "Stated". Coverage and
   claim labels must be one system.
2. **The answer says everything twice** (D1): generated "stated" claims are followed by the same sentences as the quoted extract.
3. **A wrong table header** (D3): the comparison table labels its subject column with the topic. A correctness bug to the reader.
4. **Generic skin** (B1, C1): Geist-only headings and cyan for every purpose; nothing says "reading room" or "instrument".
5. **Layout does not use the window** (A1, A3): a 40% void on the landing, a 415 px dead gap at 1920, a squeezed answer at 1280.

## Figma status

- File `KeNuy80FXLpZMs0KVAYntF` exists with three pages (00 Design Direction, 01 Design System, 02 Screens), the Starter-plan limit.
- The account has a **View seat on a Starter plan** with a very small monthly MCP call budget (about 7 calls already used this cycle).
  No Figma write was attempted in this stage, so there is no write error to report.
- What is ready for Figma: `tokens.json` maps directly to two variable collections (colour with modes Archive/Obsidian; type, space,
  radius as number/string variables); the wireframes in `04-screens.md` give frame sizes and grid.
- Next steps, your choice:
  1. Upgrade to a Full/Dev seat (or Professional plan) and let me build the variables and the five screens in the existing file (estimated
     20–40 calls), or
  2. Import `tokens.json` yourself with a variables-import plugin and I build screens later, or
  3. Skip Figma: implement P1–P3 directly and review in the running app with re-captured screenshots (the plan's acceptance criteria do
     not depend on Figma).

## Decisions needed from you

- Approve the art direction (Archive light as default, terracotta Signal, Instrument Serif headings) or name changes.
- Approve adding `@fontsource/instrument-serif` (OFL-1.1) when implementation starts.
- Choose a Figma path (above).
- The Phase 1 and 2 work is still uncommitted; committing it first (P0) keeps the redesign reviewable.
