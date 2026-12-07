# ADR-0026: Laboratory Graphite theme for both apps

Status: accepted (2026-12-07). Supersedes the Photon Matrix palette (briefly adopted the same day) and the palette of ADR-0011.

## Decision
- One theme, **Laboratory Graphite**, for File Butler and Content Factory. Brand colours: Graphite `#1A1D20`,
  Porcelain `#F4F5F6`, Laboratory Green `#A6C879` (primary actions, active tabs, selection, progress),
  Instrument Blue `#7395B5` (secondary actions, information, links, keyboard focus). Not made brighter.
- Hex values live only in `packages/design-system/suite-tokens.json`; `gen-tokens.mjs` emits
  `tokens.generated.css`. `laboratory-graphite.css` is the one shared theme layer, loaded after each app's CSS.
- Elevation, not decoration: recessed, canvas, secondary, elevated and hover surfaces; thin borders; radii 4–8 px.
- Glows are soft and static (green 0.10/0.18, blue 0.12/0.20), only on active controls, focus, hovered primary
  actions and status lights.
- Course colours stay WorkWork's and appear only on course elements.
- **Glass, restrained.** Matt asked for a sense of glassmorphism, following Design-Armoury's recipe (translucent fill,
  blur with a little saturation, hairline light edge, soft shadow). It is applied only to floating or framing
  surfaces: title bar, sidebar, status bar, dialogs, menus, popovers, toasts. Cards and tables stay matte. The canvas
  carries two faint tints of green and blue for the glass to frost. `prefers-reduced-transparency` and missing
  `backdrop-filter` fall back to solid surfaces.
- Logo: `packages/design-system/logo.svg` (orbit ring and nodes in blue, waveform in green, on graphite). The
  Windows icons are generated from it. The sparkle icon is gone from both apps (a pulse line replaces it).

## Contrast
Recorded in `suite-tokens.json`, verified by `gen-tokens.mjs --check`. Instrument Blue is 4.43:1 on elevated
surfaces, so blue *text* uses a lighter tint of it (`--support-text`); fills, borders and focus rings use the brand
blue. Muted text on hover surfaces is 4.39:1 and is never used for essential text there.

## Not found
Design-Armoury holds no toolbar notes (searched). The icon-rail sidebar note and the glass notes were applied.
