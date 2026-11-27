# ADR-0016: Phase 3 revisions: how ADR-0004 was implemented

**Status:** Accepted, 2026-11-27. File Butler 0.3.0.

This records the decisions taken while building ADR-0004, where the ADR left room.

## Identity
- **Resource key.** Built from the file's final WorkWork name plus its course: `t|<course>|<scope>|<code or unit>|<type>`.
- **Variant.** Key, version letter, and the text after the type (the short title plus any descriptor), lower-cased.
  - So `Unit 2 Test` and `Unit 2 Test - Modified` are two variants of one resource (AT6).
  - `1.3 Lab - Motion Graphs` and `1.3 Lab - Motion Graphs Day 2` are also two variants. They never become revisions of each other (AT13).
- **Format.** `export` for PDF, `image` for images, `source` for the rest. A docx and its PDF are two formats of one variant (AT7).
- **Files that aren't WorkWork names** (personal profile, unclassified) are keyed by folder plus name, without browser decorations such as " (2)".

## The ladder in practice
1. **Exact bytes** are a duplicate. That includes the bytes of an earlier version, and the original bytes of a file before it was stamped.
2. **Stamp.** `ButlerResourceId`, `ButlerVariant` and `ButlerRevision` live in `docProps/custom.xml`.
   - They are written only into Office files that File Butler files or restores, and only while *Settings → Versions* allows it (default on).
   - Every other package part is copied byte for byte, and the result is read back before it is used.
   - Files adopted from the library, and edits made in place, are never stamped. File Butler doesn't write to a file the user may have open.
3. **Path lineage.** The sweep notices a tracked file whose size or modified time changed. It records the new content as an `in-place` revision. The previous content is already in the store.
4. **Candidate.** Same key, variant and format, exactly one match.
   - Contradicting Office properties stop it: a title or author that is present on both and different.
   - **Name-only identities never auto-replace.** "Scan.pdf" twice is as likely two documents as two versions. Those go to the Inbox with **Save as new version**.

## Which is newer
- **Fast-forward:** the incoming stamp's parent is the current head. It wins.
- **Both have document dates:** a difference of more than 120 s decides it. Within that margin it's unclear, and the file goes to review.
- **No dates to compare:**
  - A fresh arrival wins. This is the common case of repeated Claude PDF downloads.
  - A known fork (both edits descend from one parent) never wins on arrival order; it goes to review.
- **An older copy** is stored as history and the current file is untouched (AT12).

## Version store
- **Every kept revision has a verified copy, the current one included.** An in-place save then never loses the version before it.
- **New content is a real copy.** Files adopted when tracking starts use a hard link where the volume allows. That costs no disk, and Word-style saves (write a new file, then rename) leave the linked old bytes intact. Stored copies are re-verified by hash before every use. A damaged copy shows as not restorable instead of being restored.
- **Replacement order:**
  1. The content being replaced is in the store.
  2. The new content is staged beside the file and verified (stamped if allowed).
  3. The new content is stored.
  4. An atomic rename replaces the file. If the file is open in Word, this fails and nothing changes.
  5. The database is updated.
  6. The download goes to the Recycle Bin.
  7. Pruning runs.
- **Pruning** keeps the current revision plus the newest 5 unpinned earlier ones. Older stored copies go to the Recycle Bin and are marked `pruned` (AT4).

## Duplicates view
Duplicates are decided by content only:
- the quarantine (put back to the arrival folder, or Recycle Bin)
- identical library files (keep one; the others go to the Recycle Bin after being re-hashed)

## Deferred
- **Side-by-side compare** needs document previews (Phase 5).
- **Manifest files for DB-loss recovery** are part of backup (Phase 4, AT15).
- **Recent and Favorites** build on resources and come in a later update.
