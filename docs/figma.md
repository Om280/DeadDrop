# Figma — DeadDrop Product Design

> **INTERNAL PROJECT DOCUMENTATION. Remove before any public release.**
> This file links to the owner's private Figma drafts and lists node IDs. It is fine in a private
> repository. Before the repository or a source archive is made public, delete this file (or
> replace the link) and check that the Figma file's sharing settings are still private.

File: https://www.figma.com/design/KeNuy80FXLpZMs0KVAYntF (personal drafts, Starter plan)

The Figma file mirrors `src/styles/tokens.css`. The variable `color/bg/0` has WEB code syntax
`var(--color-bg-0)`, and every other variable follows the same pattern. Change both together.

## Plan limits that shaped the file
- **Starter allows 3 pages**, so screens 02–06 are Sections on page `02 — Screens` instead of separate pages.
- Starter and View seats get very few Figma MCP calls a month, so the file was built in 2 successful write calls.

## Pages and node IDs
| Page | ID | Contents |
|---|---|---|
| 00 — Design Direction | 0:1 | Brand board `2:482`: mark, wordmark, app icon at 160/64/32, principles |
| 01 — Design System | 2:2 | `Design System` frame `2:51`: foundations, type ramp, icons, components |
| 02 — Screens | 2:3 | Section `02 — Search Workspace` `4:2`: Ready `4:3`, Empty library `4:193`; planned sections 03–06 (empty) |

## Variables (collection `DeadDrop`, mode `Dark`): 36
`color/bg/0–4`, `color/line/1–3`, `color/text/1–4`, `color/signal`, `color/signal-dim`, `color/signal-line`,
`color/signal-ink`, `color/amber|red|green`, `color/file/doc|pdf|image|code|data`, `space/1–14`, `radius/1–3`.
Every variable has explicit scopes and WEB code syntax.

## Styles
Text: Display, Title, Input, Body, Body Strong, Small, Mono, Label (Geist and Geist Mono). Effects: Overlay, Focus Ring.

## Components
| Component | ID | Variants and properties |
|---|---|---|
| Button | 2:211 | Variant=Primary/Secondary/Ghost × State=Default/Hover; Label |
| Kbd | 2:215 | Keys |
| Section Label | 2:220 | Text |
| Nav Item | 2:247 | State=Default/Hover/Active; Label; Icon (instance swap) |
| Search Field | 2:271 | State=Idle/Focused |
| Suggestion | 2:292 | State=Default/Highlighted; Query |
| File Glyph | 2:327 | Kind=PDF/Document/Image/Code/Data/Text |
| Retrieval Signal | 2:332 | Semantic / Keyword / Filename segments |
| Progress | 2:345 | State=Running/Paused/Complete |
| Result Row | 2:384 | State=Default/Selected |
| Tooltip | 2:390 | Text |
| Toast | 2:392 | Title, Body |
| Empty State | 2:402 | Coordinate-field illustration |
| Icon/* | 2:141–2:191 | Search, Files, FileText, Image, Code, Clock, Settings, FolderPlus, History, ArrowUpRight, FolderOpen, Lock |

Not built yet in Figma: Dialog, Dropdown, Filter controls and the Preview panel, plus screens 03–06.
These exist in code first (see `src/dev/Fixtures.tsx`) and can be pushed to Figma when the call budget allows.
