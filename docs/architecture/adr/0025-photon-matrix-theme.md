# ADR-0025: Photon Matrix theme for both apps

Status: accepted (2026-12-07). Supersedes the palette in ADR-0011; the rest of that ADR stands.

## Decision
- One theme, **Photon Matrix**, for File Butler and Content Factory: near-black matte surfaces,
  lime (`#9EEB46`) for primary actions, active navigation, selection, progress and success, blue
  (`#6699FF`) for secondary actions, information, links and keyboard focus.
- Hex values live only in `packages/design-system/suite-tokens.json`. `gen-tokens.mjs` emits
  `tokens.generated.css` (`--sds-*` colours and the semantic `--bg`, `--surface`, `--accent`,
  `--support`, `--focus`, `--danger`, `--caution`, `--glow-*` variables, dark and light).
- `packages/design-system/photon-matrix.css` is the one shared theme layer, loaded after each
  app's own CSS. App CSS uses variables only.
- Course colours (Chemistry, Physics, Geology) still come from WorkWork's tokens and are used only
  on course elements. App controls stay Photon Matrix whichever course is selected.
- Glows are localised and static (active nav, primary buttons, focus, important states); no
  pulsing. Transitions are 150 ms; `prefers-reduced-motion` turns them off.
- No glass, backdrop blur, film grain or decorative gradients.

## Status colours
The palette has no red or amber, so the values Content Factory already used (`#E07A5F`, `#E0A43A`)
became `danger` and `caution` tokens. They always appear with an icon and words.

## Light theme
Kept working. Lime and blue are fills and borders only (they fail as text on light surfaces);
text mixes with obsidian. Contrast pairs are recorded in `suite-tokens.json` and verified by
`gen-tokens.mjs --check`.

## Consequences
Chemistry stays WorkWork's orange so it does not clash with the lime accent. Design-Armoury was
not consulted directly in this change.
