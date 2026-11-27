# ADR-0018: Phase 5: rules editor, search, bulk rename, previews, notifications

**Status:** Accepted, 2026-11-27. File Butler 0.5.0.

**Done when** (PHASE0_PLAN §4): "Rules can be authored, tested and enabled without editing code." Met: the Rules view creates, tests, turns on, reorders, edits and deletes rules (`e2e/rules.test.mjs`, `crates/ingest/src/rules.rs` tests).

## Rules
- **Matchers:**
  - several extensions ("pdf, docx")
  - a whole-name pattern (`*` any text, `?` one character)
  - text the name contains, and text it must not contain
  - an optional watched folder
- A rule needs at least one of the extension, pattern or contains conditions, so it can't swallow everything.
- **Actions:** *file it* (straight into the folder) or *suggest it* (the Inbox offers the folder, and **File as suggested** files it). New rules default to suggest, and off, until you turn them on.
- **Order:** first match wins. Reordering renumbers priorities densely. Every edit increments `version`; the editor saves "as new version".
- **Testing:** the draft is run against real names (what's in the Inbox, then recent arrivals) and anything typed. Each name shows whether it matches and why not. It also shows which earlier enabled rule would catch it first (the draft would never see it).
- The WorkWork rules are shown read-only in the teaching profile. They change in WorkWork.

## Search
- **SQLite FTS5**, schema v5, using `unicode61` with diacritics removed.
- **Text sources** (at most 2 million characters per file; files over 60 MB are indexed by name only):
  - `.docx`: body, headers, footers, footnotes
  - `.pptx`: slides and notes
  - `.xlsx`: shared strings
  - PDF: text layer, read with `pdf-extract`. Panics are contained; a scanned PDF is recorded as such.
  - text, Markdown, CSV and HTML files
- **Privacy:**
  - The teaching profile's index stores text, so results show highlighted words.
  - The personal profile's index is **contentless** (`content=''`, `contentless_delete=1`): words are findable, but no document text is in the database. A test greps the database file to confirm.
- **Kept current** by the per-profile library worker (formerly backup-only, now always running). Each pass is a bounded slice of work: up to 30 × 4 s per cycle, every 2 minutes or when poked. Indexing is incremental by content hash.
- **Queries:** every word must appear, each as a prefix, built from letters and digits only, so input can't alter the query. Ranking is BM25 with names weighted 5:1 over text. Ctrl+K shows name matches first, then "Inside documents".

## Bulk rename
- **Two ways to propose names:**
  - **WorkWork names:** the classifier's name for each file, given its current name and the course of its folder.
  - **Find and replace** in the name stem. The extension never changes.
- **The preview marks each file** as will rename, no change, name taken, not allowed, or can't tell.
  - "Name taken" is case-insensitive, as on Windows.
  - Two files can't both claim one name.
- **Applying** renames each file through `Library::rename` (never overwrites) and moves its identity and history (`reindex_prefix`). It returns the reverse plan, which the toast offers as Undo.

## Previews
For Office files:
1. the thumbnail embedded in the file
2. the **Windows Shell thumbnail**: `IShellItemImageFactory`, the image Explorer shows, encoded as BMP. It lives in `crates/shell-preview` so it can be type-checked for Windows from Linux.
3. a **LibreOffice** PDF if LibreOffice is installed. It is converted from a staged copy, with a private profile and a 45 s timeout, cached under `.butler/preview/<sha>.pdf`, and drawn with pdf.js. The asset scope grants that folder explicitly.

Otherwise the details panel offers **Open in Word / PowerPoint / Excel**. The preview command resolves the path under the app lock and renders off it, because the isolation test forbids opening the library elsewhere.

## Notifications and preferences
- Windows notifications through `tauri-plugin-notification`, only while the window isn't in front. The summary carries file names only.
  - On by default: needs a decision, backup problems.
  - Off by default: filed, new version kept.
- Preferences are held in their own `RwLock`, so engine threads never lock the app state. Locking it from a callback could deadlock against `restart_engine`.
- **Start with Windows** via `tauri-plugin-autostart`, with `--minimized`; the system setting is read back as the truth.
- **Start in the tray** when started by Windows.
- **Window built last.** The main window (`create: false` in the config) is built at the end of setup, and hidden for a sign-in start with start-in-tray on.
  - A Windows trace (`%TEMP%\shull-file-butler-startup.log`) showed File Butler's own start-up takes about 0.2 s, while WebView2 took 8–31 s to create a window on a cold CI runner.
  - Building the window last means filing, backups and the tray run from about 1 s, whatever WebView2 does.
  - The smoke test now waits up to 45 s and prints the trace on failure.

## Deferred
- OCR for scanned PDFs (it would need an engine; nothing is sent anywhere).
- Search filters (course, type, date) in Ctrl+K.
- A rules import/export file.
