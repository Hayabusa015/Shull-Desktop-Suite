# ADR-0023: File Butler files into SHULL Science, and reads the curriculum live

**Status:** Accepted · 2026-12-03. Part 1 is amended by ADR-0029 for a teaching library that is SHULL Science itself (one copy, not two). Decision by Matt, 2026-11-29 (Content Factory interview, plan draft 2 §2 and §6a); this record approved 2026-12-03: "Yes, for number one, I approve. Variants are okay. Keep the variants, A, B versions. Make sure you keep all versions and the keys."
**Supersedes in part:** ADR-0005 ("Butler never writes into `SHULL Science/`"). **Amends:** ADR-0002 (the rule pack becomes the fallback, not the source).

## Part 1: The File button writes into Google Drive `SHULL Science/`

### What changed
Phase 0 said File Butler never writes into `SHULL Science/`, which stays under the WorkWork Librarian. Matt reversed that on 2026-11-29: one press of **File** should put a finished document on the PC **and** in `SHULL Science/`, in WorkWork's folder layout, with a checkmark and a lasting Filed badge.

### Decision
1. **Only the File button writes there.** File Butler copies a document into `SHULL Science/` only when Matt presses File on a Ready job (Content Factory, or File Butler's Ready-to-file list). That press is the approval WorkWork asks for before anything reaches Drive (`standards/DRIVE_ARCHITECTURE.md` §8.3). Watched folders, the Inbox, rules, Find & Import and backups **never** write to `SHULL Science/`.
2. **Through Drive for Desktop, as ordinary files.** File Butler writes into the local Drive for Desktop folder (found automatically, for example `G:\My Drive\SHULL Science`, and confirmed in Settings). It doesn't use the Google API for this, so it needs no new permission. It checks the folder is the real one: it has `_Brand` and the three course folders.
3. **WorkWork's layout, applied to the Drive folder itself.** The destination comes from `crates/file-registry/src/routing.rs` (the port of DRIVE_ARCHITECTURE §1–§2, ADR-0012), run against the **Drive folder's own tree**, not the PC library's. The two can be laid out differently (a unit can be new-layout on the PC and legacy in Drive); each copy follows its own folder's layout test. Folder creation is limited to what §2 allows (a missing `Unit ##` or `Section ##.#` folder, and the four new-layout unit folders on demand), with case-insensitive reuse first. A layout-test **stop** (step 5), two matching folders, or a missing `Reference` folder means no Drive copy: the badge says why, and the PC copy is unaffected.
4. **Never delete, never overwrite someone else's file.**
   - Nothing in `SHULL Science/` is ever deleted, trashed, moved or renamed by File Butler.
   - A name already taken by a file File Butler didn't put there (fingerprint not in its records) stops that copy with "name taken". Nothing is replaced.
   - A **revision** replaces the Drive copy only when the file there is the exact revision File Butler filed last (fingerprint match), and only after the new revision is stored in File Butler's version store. It's replaced **by writing the new content into the existing file**, not delete-and-rename, so Drive keeps the same file ID: links in Google Classroom and bookmarks keep working, and Drive's own version history keeps the old one.
5. **Both copies checked.** After writing, File Butler reads each copy back and compares SHA-256 with the job output. Only then is it "On PC ✓" or "SHULL Science ✓".
6. **Honest about the cloud.** "SHULL Science ✓" means the file is in the Drive for Desktop folder. File Butler's Google access is `drive.file` (ADR-0007), which can't see files Drive for Desktop uploads, so it **can't confirm the upload**. The badge says "In your Drive folder · Drive for Desktop uploads it", and never "Uploaded". See open question Q2.
7. **Recorded.** Every Drive write (folder created, file written, revision replaced) is in History before it happens and in the receipt after, with the job ID and WorkWork commit. This stands in for the Librarian's `reports/drive-operations/` log for these files (WorkWork proposal 01).
8. **Backups are separate and unchanged.** File Butler's versioned backup keeps its own Drive folder. ADR-0017's refusal of any backup destination named `SHULL Science` stays.

### Tests this sets for playbook A4
Every intent; a revision replaces the Drive copy only after storing, keeping the same file (no delete); Drive for Desktop folder missing or not running; name taken by a foreign file; power loss between the two copies (the receipt shows PC ✓ and Drive not done, and Try again finishes it); different layouts on PC and Drive; a layout stop; and a scan of the Drive folder before and after every test proving nothing was deleted, moved or renamed.

### As built (playbook A4, 2026-12-03)
`crates/ingest/src/jobs/filing.rs`; tests in `jobs/filing_tests.rs`; schema v7 (`0007_filing.sql`).
- **One command, File and Try again.** `jobs_file` files a Ready job, and finishes a `filing`, `partly-filed` or `failed` one. A Ready job is read again first; a ticket whose SHA-256 changed is refused. Two presses at once file once.
- **PC copy.** New, companion and variant outputs are copied (never moved: the job folder is only read) into the place `routing.rs` gives, through a verified temporary file committed without replacing anything, then registered: `new` makes one resource per ticket line, `companion` one more, linked `companion-of` (the relationship table was rebuilt to allow it), `variant` adds variants to the existing resource and refuses one it already has. A `revision` goes through `resources::apply`, which stores the bytes it replaces, verified, before the current file changes; a revision is refused as a conflict if the ticket's revision is no longer the current one. Stamping follows the profile's setting, so "verified" means the copy read back matches the stored revision's fingerprint.
- **History.** Each revision a job made carries its origin (`revision_origins`): "Content Factory job 9EER30, WorkWork commit 8c102fa".
- **Drive copy.** The SHULL Science folder is the one chosen in Settings, or one found in a Drive for Desktop folder; it must hold `_Brand` and the three course folders. Every file File Butler writes there is recorded in `shull_science_copies` (`pending` before the bytes, `done` after the read-back). A new file is created exclusively (never over an existing name); a revision is written into the existing file only if that file holds exactly what File Butler wrote last, or a write of its own that was cut off. There are no temporary files, renames or deletions in SHULL Science. Folders and writes are logged to History before they happen.
- **Receipt.** Rewritten after each output's PC copy and after its Drive copy, so a power cut leaves "On PC ✓, SHULL Science not done", and Try again finishes it. Job states: `filed` (both copies of every output), `partly-filed` (some PC copies), `failed` (none). A Drive problem (`drive-folder-missing`, `name-taken`, `layout-stop`, `disk-full`, `access-denied`) never undoes the PC copy.
- **Library index.** `library-index.json` at the top of the outbox (schema `packages/generation-schema/schema/library-index.schema.json`) lists every teaching resource with its files, paths and current revision IDs. It's written when the watcher starts, after a job is filed, after the watcher files or revises something, and at each five-minute reconcile, and only when what it lists changed.

## Part 2: The curriculum is read live from the WorkWork clone

### Context
File Butler uses a rule pack built into it at compile time (ADR-0002). It's already behind WorkWork: the pinned pack (WorkWork `28497f7`) predates **SHULL-CHG-0148**, the one-letter course prefix, so File Butler's own names and "Rename to WorkWork names" lack the `C`/`P`/`G` (`1.3 Lab` where WorkWork now says `P1.3 Lab - Motion Graphs`). A curriculum edit, or Content Factory's tickets, would hit the same lag.

### Decision
1. File Butler reads `courses/*/DECISIONS.md` and `standards/NAMING.md` from a **WorkWork clone** (the one Content Factory sets up, `Documents\Shull\WorkWork`, or a folder chosen in Settings) when it starts, when those files change, and when the clone's commit changes.
2. **It runs WorkWork's own code** (`app/curriculum.mjs`, `templates/shull_name.cjs`) in a JavaScript engine built into File Butler, through the same pack-building function `packages/rule-pack/compile.mjs` uses (refactored so Node, CI and File Butler share it). No curriculum parser and no naming rule is rewritten in Rust; the Rust naming port becomes the fallback.
3. **Fallback:** with no clone, or if the clone's files can't be read, File Butler uses the built-in pack, as today, and says so.
4. **Shown, never silent:** Settings and the status bar show "Rules: WorkWork clone @ 8c102fa" or "Rules: built-in @ 28497f7 (no WorkWork clone)". Every filing decision and receipt records the commit and source used.
5. Section codes on a ticket that aren't in the rules in use are refused with the reason ("unknown section"), never guessed.

### Alternatives considered
- **Rewrite the parser in Rust.** Rejected: a second parser is the duplication WorkWork's one rule forbids.
- **Run Node.js.** Rejected: it isn't guaranteed to be on either PC.
- **Let Content Factory write the pack for File Butler.** Rejected: File Butler would depend on Content Factory being open.

The engine choice (Boa, pure Rust, or QuickJS) is left to playbook A2, which must show both run `curriculum.mjs` unchanged on Windows.

### As built (playbook A2, 2026-12-03)
- **Engine: Boa 0.22** (pure Rust, no C toolchain), in `crates/live-rules`. QuickJS wasn't needed: Boa runs `curriculum.mjs` and `shull_name.cjs` unchanged, and its pack matches the one Node builds at the same commit (test `live_rules_equal_the_built_in_pack_at_the_same_commit`, run on Linux and Windows CI). About 0.3 s per load in a release build.
- **One builder.** `packages/rule-pack/build.mjs` holds `buildPack` and `buildVectors`; `compile.mjs` (Node, CI) and File Butler (Boa) both run it. The only shim is `node:module`'s `createRequire`, which hands back `shull_name.cjs`, evaluated from the clone.
- **Reload:** File Butler checks every 5 seconds for a change to the six rule files or to the clone's commit (read from `.git`, so git needn't be installed), then rebuilds outside its lock, brings each teaching profile's course list up to date and restarts the watchers and backups. Settings has **Choose folder…**, **Reload rules** and **Find it automatically**.
- **Fallback** to the built-in pack, with the reason shown: no clone, a folder that isn't one, a syntax or runtime error in WorkWork's code, or code that runs too long (a loop limit and a 30-second limit).
- **Names.** File Butler's names still come from its Rust port of `shull_name.cjs`, now with the course letter (SHULL-CHG-0148). On every live load the port is checked against the clone's own `shull_name.cjs` over the 239 naming vectors; any difference is shown in Settings and the status bar as "File names may be out of date" (WorkWork is right; the port needs an update). Moving every name through the JavaScript engine is left for later, if a difference ever appears.
- **Shown:** the status bar reads "Rules: WorkWork clone @ bfad000" or "Rules: built-in @ bfad000 (no WorkWork clone)", plus "+ local edits" when the clone has uncommitted rule edits.
- The built-in pack and the CI drift check now pin WorkWork **bfad000** (after SHULL-CHG-0148).

## Answered questions (Matt, 2026-12-03)
- **Q1. Keys and PDFs in the same folder as the student copy?** Yes: "keys and PDFs should go in the same folder as the student copies so I can access them real quick. I don't want to have to navigate folder to folder." Every output of a job goes in one folder, beside the student copy, as WorkWork files them. Every version (A, B, …) and every key is kept.
- **Q2. Show "Uploaded"?** No new permission: "if it's not uploaded, it wouldn't be there. So that works." The badge says the file is in your Drive folder, and Drive for Desktop's own icon shows the upload.

## Review of 0.7 (playbook B3, 2026-12-04)
- **Fixed: a "pending" record alone no longer makes a SHULL Science file count as File Butler's own.** Before, if a write was cut off or never started, a file someone else later saved at that name would be overwritten on Try again. Now a pending file is only written over when its bytes show it is File Butler's cut-off write: still the old version, or the start of the new bytes (possibly followed by zeros). A write whose file never opened puts the record back as it was. Tests: `a_file_someone_else_puts_where_a_write_was_cut_off_is_not_replaced`, `a_cut_off_copy_is_the_start_of_the_bytes_possibly_followed_by_zeros`.
- **Fixed: the Ready view offered Try again on mismatched and rejected jobs**, which can't be filed. They now say why and to make them again in Content Factory, and a refused File shows its reason.
- **Kept as designed:** a revision writes into the Drive file in place, so a power cut mid-write leaves a partial file until Try again; Drive's own version history keeps the previous version. A file already in SHULL Science with exactly the same bytes is adopted as File Butler's copy (it is the same document).
