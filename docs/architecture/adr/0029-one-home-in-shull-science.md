# ADR-0029: One home for teaching documents: SHULL Science in Google Drive

Status: accepted (2026-12-22). Matt said yes to merging and releasing it as File Butler 0.9.0. Moving a PC over is done on that PC.
Amends ADR-0022 §4 and ADR-0023 §3 to §6 for a teaching library in SHULL Science. Replaces home and school sync
(ADR-0018) and backup (ADR-0017) for that library. Both stay for a library kept on a PC, and for Personal.

## Why
Matt, 2026-12-22: "I do not want tons of redundancy. Less saving means less errors that can happen. [...] I want to
generate, review and save." "I want it synced. In perfect unison. I want to ensure all my units are saved and setup. In 2
years I don't want to be searching 9 areas for a document."

One document could be in six places: the library on each PC, the link folder, a backup for each PC, and SHULL Science.
Each copy had its own code to make, check and repair it. On 2026-12-22 the two PCs' lists and Drive were compared: PC B
had 56 course documents that SHULL Science didn't, SHULL Science had 353 that PC B didn't, and the home PC was a week
behind. Nothing had failed loudly. More copies hid the gap instead of closing it.

## Decision
1. **The teaching library is the `SHULL Science` folder in Google Drive for desktop.** Every PC opens the same folder.
   Google moves the files. File Butler keeps no second copy of the library, no link folder and no backup of it.
2. **Save writes a document once**, into its unit and section folder. It is written into the file itself, never
   beside it and swapped in, so Google keeps the document's link and earlier versions, and then read back. The bytes are
   kept on the PC and noted in a journal first, so a save cut off by a crash or by Drive closing is finished later.
3. **Google Drive closed: nothing is lost and nothing is claimed.** The save waits, the app says so, and it goes in by
   itself when Drive is open. A different drive letter is found again. While Drive is still loading its folders (a course
   shows none, or what is shown is still changing) no folder is made, because the unit would then be there twice.
4. **"Reached Google" is only said when Drive says so.** Drive for desktop keeps each file's Drive id in the stream
   `user.drive.id`. A value that starts with `local` has not been uploaded. When the stream can't be read, the app says
   nothing about uploads. It is only looked at for documents from the last two weeks, and proves new files, not new
   versions of old ones.
5. **Each PC keeps its own index, versions and history** in its own data folder, outside Drive. Two PCs never write the
   same database. Earlier versions of a document are also in Drive's own version history and bin.
6. **Moving a PC over is one screen, once.** It lists what only that PC has, or has in a different version. What is
   ticked is copied into SHULL Science and checked, then the library becomes that folder. Leftover copies and older
   versions start unticked, with the reason. Nothing on the PC is moved or deleted: the old folder stays, unused.
7. **A check when the window opens**, 15 seconds at most: Drive open, nothing waiting, new documents at Google, every unit
   and section folder there. It closes by itself when all is well, can always be skipped, and stays only for something a
   person has to do. Afterwards the one status line goes on answering the same question.
8. **Folders come from WorkWork.** "Make them" makes the unit and section folders its rules name, and no others.
9. **Everything that adds a document saves the same way:** Downloads, drag and drop, Find & Import and the Inbox.
   Documents go in a course folder, never loose beside them (images go to `_Brand/Image Library`). What still needs a
   decision waits on the PC, in `Imported - To Sort` beside File Butler's own files, and goes to Drive when it is filed. A
   move is one rename, so Google keeps the link. Clearing copies never removes a unit or section folder.

## What was removed
The PC and Drive check, the sync wizard, and their commands. For a teaching library in SHULL Science also the Backup
screen, the home and school card, the two-copy progress and the upload disclaimers.

## Considered and dropped
A two-way matching engine that kept a PC library and SHULL Science the same. It worked in tests, and it added a third
place where a mistake could happen. Google already does that job.

## Isolation (ADR-0008)
Only `state.rs` may open a library's database, and a test counts the places that do. This adds a fifth,
`AppState::active_apart()`: a second connection for slow work, so the window doesn't freeze while documents are compared
or copied. It takes no id and can only open the library that is already open. A test holds it to that.

## Consequences
- The first time a PC opens SHULL Science it reads every document once to index it, which makes Drive download them: 430
  files, 466 MB on 2026-12-22.
- Google Drive for desktop must be installed and signed in on every PC. Without it, documents can be made, and wait.
- A document deleted or renamed in the app is deleted or renamed in SHULL Science, on every PC. Deleting goes to the bin,
  where it can be put back for 30 days. Filing itself still never deletes, moves or renames anything there, and replaces
  only a document it filed itself.
- **WorkWork needs a matching change.** `standards/DRIVE_ARCHITECTURE.md` (SHULL-CHG-0149) says File Butler files "on the
  PC and in `SHULL Science/`", "verifies both copies", and never moves or renames anything there. It should say one copy,
  and that Matt can move, rename or bin a document from the app. That is Matt's decision, recorded by the Secretary.
- Not tested yet: a real Drive for desktop folder on Windows, including the upload mark in point 4.

## Code
`crates/file-registry` (`library.rs`, `routing.rs`), `crates/ingest` (`drive_save.rs`, `one_home.rs`, `jobs/filing.rs`),
`apps/file-butler/src-tauri/src/home_cmds.rs`, `apps/file-butler/src/views/OneHome.tsx`,
`apps/content-factory/src/views/opencheck.mjs`.
