# ADR-0010: UI built from WorkWork tokens through the Design-Armoury process

**Status:** Proposed · 2026-11-26

- **Tokens:** `packages/design-system/tokens.generated.css` is generated from `suite-tokens.json` (chrome) and WorkWork `brand/tokens.json` (course accents) with a `--check` drift test in CI. No hex value is hand-written anywhere in this repo. Course accents are scoped by `data-course`, as SHULL OS does, so a Chemistry row can't wear the Geology accent. Text uses each course's `*Deep` variant on light surfaces.
- **App accent:** suite palette Sand + Sage on Ink/Paper (ADR-0011, superseding the provisional Signal Green).
- **Type:** Archivo / Archivo Narrow (bundled, OFL). Condensed for headings, regular for reading, tabular figures in lists.
- **Components:** React Aria Components (headless, accessible, Apache-2.0, in the catalog) styled with our tokens. Lucide icons (ISC, in the catalog). Not a stock component kit, to avoid the generic dashboard look. A virtualized list (TanStack Virtual) handles 10k+ rows.
- **Shell:** collapsible icon rail (Design-Armoury `Loved/collapsible-icon-rail-sidebar`: labels fade first, then the rail narrows over about 0.45 s, the active marker slides, and the state is remembered). Top bar holds the profile switcher, search and the backup status pill. Collapsible right preview panel.
- **Glass:** native Windows 11 **Mica** on the window background (Tauri `window-vibrancy`). Frosted surfaces only on the preview panel and command palette. Solid fallback when the user has reduced transparency set, and on Windows 10.
- **Motion:** this is a calm tool, so it gets the least motion. Short fade-and-rise on panel entry, a soft spring on drag-drop landing, nothing looping. `prefers-reduced-motion` is honoured.
- **Themes:** dark default, light available, following the system setting unless overridden.
- **Process:** Phase 1 UI goes through Design-Armoury's blueprint, build and Inspector cycle. The Inspector, not the builder, signs off.
