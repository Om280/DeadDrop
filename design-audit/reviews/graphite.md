# Review · Graphite palette adoption (2026-11-26)

Decision: the owner adopted the neutral graphite + terracotta-coral palette after an isolated preview
(`screens/graphite/decision/`: 2×2 sheets, previous Archive/Obsidian on the left, Graphite on the right, 5 states × 3 sizes).
Only colour changed; type, layout, components and behaviour are as in the foundation stage.

Captures of the adopted palette: `screens/graphite/`, 13 states × Light/Dark × 1920/1440/1280 (78 PNGs), running app with the real model.

## What changed
- `tokens.css`: Graphite Light and Graphite (dark) replace Archive and Obsidian; theme ids are now `light` / `dark` (System default
  unchanged). A stored `archive`/`obsidian` choice falls back to System.
- New tokens: `--input`, `--signal-fill`, `--signal-hover`. The primary button uses fill + hover with `#232426` text; the search
  field uses `--input`.
- Settings › Appearance: System / Light / Dark.
- Contrast test updated: coral is checked as text on canvas and sidebar (≥ 4.5), and as a focus ring everywhere (≥ 3).

## Adjustments to the supplied values (contrast)
- Dark muted text `#8A8F94` → `#8E9398` (4.30 → 4.52 on elevated surfaces).
- Light coral split: `#D97757` fill, `#A84B2A` text/focus/edges; light success `#166534` and warning `#854D0E` (the first-draft
  `#15803D`/`#A16207` fell to 4.1–4.2 on the sidebar).

## Seen in the captures
- Coral appears only on the selected nav item, the selected result edge, focus and the one primary button. Data marks are slate.
- The supplied dark status colours are bright: the green index bar and the yellow "statements removed" line draw the eye. Kept as
  supplied; revisit if they compete with content in the Search redesign.
