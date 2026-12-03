# Draft 01: Content Factory jobs are filed by File Butler's File button

**Draft from the Shull Desktop Suite, 2026-12-02 (playbook A1). Not submitted. No Change ID yet.**

```
Change ID:        (allocated by the Secretary on submission)
Date:             2026-12-02
Source:           User
Current Rule:     see "Current rules" below (verbatim, with file and section)
Proposed Rule:    see "Proposed rule" below (verbatim)
Supersedes:       nothing; adds an exception to standards/DRIVE_ARCHITECTURE.md §8 items 2, 4 and 6
                  and to .claude/agents/overseer.md "Filing gate" for Content Factory jobs only
Reason:           Matt's decision, 2026-11-29 (Shull Desktop Suite ADR-0023): one press of File in
                  Content Factory files a finished document on his PC and in SHULL Science. If the
                  Librarian also shelved the same job, SHULL Science would get a second copy.
Affected Agents:  overseer, librarian, auditor (unchanged duties; told where the job's files are)
Affected Skills:  reconcile-session-files, shelve-drive-file
Affected Courses: all three
Risk:             medium (a second path into SHULL Science)
Recommendation:   approve
Decision:
Status:           (PENDING once submitted)
Implemented By:
Verified:
```

## How a Content Factory job runs
Content Factory starts Claude Code in the WorkWork clone with a prompt that begins at the Overseer. It says:
- the job folder (`Documents\Shull\Content Factory Outbox\<jobId>\`)
- the exact file names it expects, computed with `templates/shull_name.cjs`
- that this is a Content Factory job

The ticket (`job.json`) is written before the run and tells File Butler what each file is. When Matt presses File, File Butler:
- puts each file in his PC library and in the Drive for Desktop copy of `SHULL Science/`, using `standards/DRIVE_ARCHITECTURE.md` §1–§2 (layout test included)
- checks both copies by SHA-256
- writes a receipt into the job folder

## Current rules (verbatim)
`standards/DRIVE_ARCHITECTURE.md` §8:
> 2. **A document is ready when the QA gate has passed.** The Overseer adds one unticked row to `reports/filing-queue.md` (document, course, unit, section, spec path, files, status) and commits the final spec, so the document can be rebuilt if the session ends first. …
> 4. **On approval the Librarian files the set**: the student file, its separate key where one exists, and the print PDF, into the same folder. …
> 6. **After filing**, the Overseer marks the row Filed with the confirmed Drive path, the file ID and the date. A failed step leaves the row Not filed with the reason.

`.claude/agents/overseer.md`, Filing gate:
> 3. On approval, route to the `librarian` with the row. …

## Proposed rule (verbatim, to add as `standards/DRIVE_ARCHITECTURE.md` §8 item 8)
> 8. **Content Factory jobs (SHULL-CHG-NNNN).** When the prompt says it is a Content Factory job, the chain runs as usual (Overseer, Researcher where it matters, Designer, independent Auditor), except for these differences:
>    - **Where files are saved.** The build saves the finished files, under the names the job lists, into the job folder the prompt gives.
>    - **The queue.** No row is added to `reports/filing-queue.md`. The final spec is still committed, so the job can be rebuilt.
>    - **Approval and filing.** The approval is Matt pressing **File** in Content Factory. File Butler then files the set, on the PC and in `SHULL Science/`. It follows §1–§2, verifies both copies by fingerprint, and records the result in the job's `receipt.json` and in its own History. That record stands in for `reports/drive-operations/` for these files. File Butler never deletes, moves or renames anything in `SHULL Science/`, and replaces a file only with a newer revision of the same document it filed itself.
>    - **The Librarian.** The Librarian does not shelve a Content Factory job. In the task report its line reads `LIBRARIAN — not required: filed by File Butler when Matt presses File (job <jobId>)`.
>    - **Location and status.** `LOCATION` is the verified job folder, and `STATUS: WORK COMPLETE` means built, QA'd and in the job folder. Filing is reported by File Butler, not by the session.
>    - **Reconcile.** `reconcile-session-files` lists Content Factory job folders separately, as "filed by File Butler", and does not offer to shelve them.

## Why this keeps WorkWork's rules intact
- §8.1 still holds: iteration never reaches Drive. Only a file Matt presses File on does.
- The approval is still Matt's own action, one document set at a time.
- The routing rules stay in one place: File Butler reads §1–§2 and does not carry its own copy (Shull Desktop Suite ADR-0012, ADR-0023).
- The Auditor still audits, and a builder still never audits its own build.

## To check after implementing
A Content Factory test job produces a task report with the LIBRARIAN line above, no `filing-queue.md` row, and files in the job folder only. After Matt presses File, the receipt shows both copies verified, and `reconcile-session-files` lists the job as filed by File Butler.
