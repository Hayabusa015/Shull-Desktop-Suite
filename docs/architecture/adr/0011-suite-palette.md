# ADR-0011: Suite identity palette

**Status:** Accepted · 2026-11-26 · Decided by Matthew Shull (palette image at Phase 1 kickoff). Resolves Phase 0 Q4.

## Decision
The Shull Desktop Suite has its own identity palette: **Ink `#1C1C1C`**, **Paper `#F8F7F4`**, **Sand `#D6BFA6`** and **Sage `#A5B68D`**. It is written once, in `packages/design-system/suite-tokens.json`. It replaces the provisional Signal Green in ADR-0010.

## Scope and the one-place rule
- This is the suite's *app chrome* identity. Screen only. It doesn't touch printed teaching documents.
- **Course colours aren't redefined here.** Course accents (Chemistry Energy Orange, Physics Quantum Gold, Geology Terra Teal) are still generated from WorkWork `brand/tokens.json` and appear only where a course is shown: course chips, tree markers and row accents.
- Surface steps (cards, hover, borders) are `color-mix()` blends of Ink and Paper. No further hex values get invented.

## Contrast (computed)
| Pair | Ratio | Use |
|---|---|---|
| Ink / Paper | 15.91 | body text, both themes |
| Ink / Sand | 9.63 | Sand text on dark; Ink text on Sand buttons |
| Ink / Sage | 7.85 | Sage text on dark; Ink text on Sage fills |
| Paper / Sand | 1.65 | **Not for text.** Light theme uses Sand as a fill or border only |
| Paper / Sage | 2.03 | **Not for text.** Same rule |

## Typography
The reference image uses a Roboto-like grotesk. The suite keeps Archivo / Archivo Narrow (WorkWork `brand/fonts`, OFL), which has the same condensed-heading character and keeps one family across SHULL screens and print.
