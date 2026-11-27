# Shull File Butler 0.1.0: Phase 1

First installable build. **Manual library only.** Automatic organizing, versions and backup come in later phases.

## New
- Per-user Windows installer (no admin rights). Runs in the system tray and keeps running when the window closes.
- Teaching and Personal profiles with separate folders and databases. Switch from the top bar or the tray.
- Library: folder tree, breadcrumbs, list and thumbnail views, sort, filter, multi-select, context menu, rename, new folder, Recycle Bin, open in default app, show in Explorer, properties with SHA-256.
- Dashboard with file counts, per-course counts and two-week activity. Backup is shown as *Not set up* rather than claimed.
- Suite palette (Ink, Paper, Sand, Sage) in dark and light. Course accents come from WorkWork.
- Rules from WorkWork commit `28497f7`: 14 document types, 33 units, 166 sections.

## Known limitations
- WorkWork's curriculum parser doesn't place Chemistry U1, U3, U6 or U7 (their headings say "section codes, N taught"). File Butler shows this in Settings and won't auto-file those codes once Phase 2 lands. The fix belongs in WorkWork (`docs/architecture/WORKWORK_FINDINGS.md`).
- Word and PowerPoint show an icon, not a preview (Phase 5).
- Unsigned: SmartScreen warns on first run.
