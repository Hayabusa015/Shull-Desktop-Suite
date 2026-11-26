# ADR-0006: Journaled, idempotent, recoverable file transactions

**Status:** Proposed · 2026-11-26

## Rules
1. **Intent before act.** Every filesystem effect is first written as a `fs_journal` row (`op, src, dst, expected_sha256, state=pending`). This is the same principle as WorkWork's "log the Drive operation before it happens".
2. **Write–verify–commit.** Copy to `dst.butler-tmp` in the destination directory, `FlushFileBuffers`, re-hash, then `MoveFileExW(MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)`.
3. **Displace before replace.** If `dst` holds a current file, it moves into the version store first (its own journal step).
4. **Release the source last.** Same volume: the rename *is* the move. Cross-volume: the source goes to the Recycle Bin (`IFileOperation`, `FOFX_RECYCLEONDELETE`) only after step 2 is verified. If anything fails, the source is untouched (acceptance test 11).
5. **Startup recovery.** Pending journal rows are replayed or rolled back. Each step checks the post-condition first (is the destination present with the right hash?), so replaying is safe.
6. **Undo.** Each completed user-visible operation stores its inverse in the journal (move back, restore displaced revision, untrash). Undo is offered in the UI for 30 days or until superseded.
7. **No automatic permanent deletion.** Duplicates go to quarantine (`.butler\quarantine\`, auto-expiring to the Recycle Bin after a configurable period). Permanent deletion is a user action only.

## Tests
A fault-injection harness kills the process (or returns an error) after every journal step. The test passes when no file is lost, nothing is duplicated, and the DB and disk agree after restart.
