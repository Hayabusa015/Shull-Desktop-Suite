# ADR-0013: Interface redesign and interaction model

**Status:** Accepted · 2026-11-26 · Requested by Matthew Shull with a reference mockup ("responsive to the click, scrolling should be smooth … drag and drop files when applicable").

## Layout (follows the mockup)
Custom title bar (brand, top tabs: Files, Inbox, Revisions, Backup, Activity, Rules, Settings; Ctrl+K search; window controls), a sidebar (profile, course-icon library tree, Favorites, Recent, Duplicates, Recycle Bin, Sync & Backup card), a Files workspace (breadcrumbs, folder/unit header, Resources, Unit Overview and Revisions tabs, list/grid, details panel) and a status bar. The window is frameless; closing it hides to the tray (ADR-0001).

## Honesty rules for the mockup's elements
The mockup shows version numbers, backup checkmarks, "Backed up", "Current (v5)" and a "Generate" button. File Butler shows **only what is true now**:
- Rev column, Revisions tab, Compare/Restore: honest empty states until Phase 3.
- Backup column, Backup tab, Sync card, status bar: "Not backed up" / "Google Drive: not set up" until Phase 4.
- **Generate** is omitted: it belongs to Content Factory, which isn't built.
- The unit header's progress is real: sections from the course `DECISIONS.md` that have at least one file named with that code.

## Interaction model
- **Press feedback on pointer-down** (70 ms scale), and **selection on pointer-down** like Explorer. A multi-selection survives a press so it can be dragged, and collapses on click.
- **Instant navigation:** folder listings are cached and revalidated in the background; hovering a folder prefetches it.
- **Smooth scrolling:** Lenis (Design-Armoury catalogue) on the list, sidebar, details and pages. Off under `prefers-reduced-motion`; nested scrollers opt out (`data-lenis-prevent`).
- **Drag and drop: our own pointer-based engine (`src/lib/dnd.tsx`).** HTML5 DnD is unreliable inside Tauri on Windows (the native file-drop handler intercepts it) and its ghost is static. The engine: 5 px threshold so clicks stay instant, a spring-trailing ghost that names the target, highlighted valid and dimmed invalid targets, edge auto-scroll, hover-to-expand tree folders, Escape to cancel, a landing pulse. Targets are any element with `data-drop` (folder rows and tiles, tree rows, breadcrumbs, the open folder).
  - Files and folders → move within the library (journaled, never overwriting, "keep both" naming), with **Undo**.
  - Inbox cards → file into the folder they're dropped on.
  - **Files from Explorer** (Tauri native drop) → verified copy into the highlighted folder or the open one. The originals are untouched.
- **Previews:** images through the scoped asset protocol, the first page of PDFs through pdf.js 4.10.38 (as ClassOS), and Office's embedded thumbnail. Rendered lazily when a tile scrolls into view, and cached.
- Motion stays restrained (calm tool): short rises on entry, a spring on toasts and the drag ghost, no looping animation.

## Not done
Dragging *out* of the app to Explorer or email (needs a native drag plugin); this is a later candidate.
