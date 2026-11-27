# ADR-0014: Find & Import

**Status:** Accepted · 2026-11-26 · Requested by Matthew Shull: old files are on a flash drive, important documents are in Google Drive, and the main worry is files downloaded from Claude repeatedly. Choices: build it now; import the newest version only; offer Downloads cleanup, on by default.

## Decision
A wizard (`crates/ingest/src/import_wizard.rs`, `views/ImportWizard.tsx`): **Choose → Review → Import**.

1. **Only places the user ticks are read:** Downloads (preselected), detected drives (flash drives), Google Drive for Desktop (`G:\My Drive`, `~/My Drive`, `~/Google Drive`), or any chosen folder. Documents (Office, PDF, text, CSV; images optional). The library itself is skipped. Capped at 20,000 files per scan.
2. **Grouping, by content:**
   - *Exact copies* (same SHA-256) collapse to one; an undecorated name is preferred, then the newest.
   - *Versions* are files with **the same base name in the same folder** (browser decorations like " (1)" stripped) and different content. The newest by modified time is imported; the rest are listed as older versions. Same-named files in different folders are never treated as versions (brief: "never merge unrelated documents merely because their filenames are similar").
   - *Already in the library* (content match against the library index) is skipped.
3. **Plan:** each remaining file is classified and routed exactly as an automatic intake would be (ADR-0012). *Ready* files get their WorkWork name and folder. *Needs you* files are copied to `Imported - To Sort/<date>/` inside the library and added to the Inbox, where the existing identify-and-file flow applies. An alternative **Keep my folders as they are** mode copies everything under a chosen library folder, preserving structure (the default in a personal profile).
4. **Execute:** verified, journaled copies; never overwriting. Sources are **only read**, except the **Downloads cleanup** (on by default, untickable). It sends redundant copies in *Downloads roots only* to the Recycle Bin, and only when their content, or the newer version they lost to, is now safely in the library. Drive and Google Drive roots are never modified.

## Consequences
- Repeated Claude downloads become one library file plus a recoverable Recycle Bin.
- Older versions are not yet kept as revisions; Phase 3's version store will let a future import keep them as history instead of setting them aside.
- Google Drive content is read through Google Drive for Desktop only; the Drive API arrives in Phase 4. Nothing is ever written to Drive by this wizard.
