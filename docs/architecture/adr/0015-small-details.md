# ADR-0015: Small details: icons, the nav, and how controls press and load

**Status:** Accepted, 2026-11-27. File Butler 0.2.3.

## Context
Matt asked for the details most people don't notice: the small icons, the nav menu, and how buttons press and load. The source for design is Design-Armoury (Phase 0 rule). These notes and catalog entries were used:
`vault/Loved/collapsible-icon-rail-sidebar`, `frosted-glassmorphism`, `glass-folder-cards`, `settigation-motion-with-restraint`, and the catalog entries for Phosphor, Motion and glace.

## Decisions
1. **One icon family: Phosphor** (`@phosphor-icons/react` 2.1.10, MIT). Lucide is removed. Components import icons only from `src/lib/icons.tsx`, so the family can change in one place.
   - Weight rule: *regular* when idle, *duotone* when active, *bold* for tiny glyphs in filled dots.
   - Folders are a tinted fill under a crisp outline. Phosphor's own duotone shades only the tab.
2. **Motion** (`motion` 12.43.0, MIT) is used for layout animation only:
   - the gliding highlight on the top tabs, and the one shared by sidebar rows and links
   - the badge and count pop
   - the toast's enter and exit

   Everything else is CSS. `<MotionConfig reducedMotion="user">` plus the existing reduced-motion media query turn all of it off when Windows asks.
3. **Icon rail.** Ctrl+B, or the new toggle beside "Library", folds the sidebar to 78 px. Labels blur out first and then the column narrows (0.45 s). Counts shrink to dots. The active icon stays duotone.
4. **Tooltips** come from one layer at the app root, so panels can't clip them. A tip appears only when it adds something: the label is hidden, or the text is truncated. The first tip waits 450 ms; neighbours then appear at once ("warm").
5. **Press and load.**
   - A press goes down in 70 ms and springs back.
   - `AsyncButton`: a spinner appears only if the action takes over 120 ms, then a check draws itself. The label stays in place, hidden, so the width never changes. Re-entry is blocked, so a double-click can't run an action twice.
   - It is used for File it, Confirm, Switch profile and the integrity check.
6. **Glass.**
   - an alpha-only SVG grain, so it adds no colour
   - a 1 px light edge, brightest along the top
   - tiles lean on a spring when hovered; thumbnails zoom slightly
   - folder tiles fan out two sheets of paper
   - thumbnails shimmer only if slow, then blur up
   - rows and tiles enter in a short stagger only when a folder opens, never while scrolling (`translate` keyframes, so virtual rows keep their position)

## Not adopted
- **glace:** too young to depend on; the same effects are built with Motion and CSS.
- **Liquid-glass refraction:** kept frosted only; refraction can be revisited for one showpiece later.
- **Animated row reordering on sort:** it fights the virtualised list. Revisit with Phase 3's Duplicates view.

## Constraints kept
- No colour literals: every new colour is a token mix.
- Both themes.
- Accessible names unchanged; 24 UI acceptance tests, two of them new for this work.
