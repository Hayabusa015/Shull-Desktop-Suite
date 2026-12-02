# Draft 02: How a curriculum-editor change is applied to DECISIONS.md

**Draft from the Shull Desktop Suite, 2026-12-02 (playbook A1). Not submitted. No Change ID yet. Needed before playbook E1.**

```
Change ID:        (allocated by the Secretary on submission)
Date:             2026-12-02
Source:           User
Current Rule:     governance/CHANGE_CONTROL.md §1 Path A and §4 (verbatim below)
Proposed Rule:    see "Proposed rule" below (verbatim)
Supersedes:       nothing; adds a recording procedure for edits made in Content Factory's curriculum editor
Reason:           Matt wants to reorder, move, rename, add and remove units and sections, and edit pacing, on a
                  drag-and-drop board (Content Factory plan §11), with every tool following the result. The edit
                  must go through WorkWork's governance, not around it.
Affected Agents:  secretary, overseer (main session as recorder)
Affected Skills:  none
Affected Courses: all three
Risk:             medium (curriculum codes drive file names, folders and footers)
Recommendation:   approve
Decision:
Status:           (PENDING once submitted)
Implemented By:
Verified:
```

## Current rules (verbatim)
`governance/CHANGE_CONTROL.md` §1:
> **Path A — a course change.** Most changes. Edit that course's `DECISIONS.md`, append a dated entry to the top of its decision log, commit. No standard or skill is touched.

§4:
> **The Secretary** turns findings into records, and is the **only** agent that may edit `brand/`, `standards/`, `governance/`, or `courses/`, apart from the recording path below — and only against an APPROVED record.

## Proposed rule (verbatim, to add as `governance/CHANGE_CONTROL.md` §1a)
> **§1a. Curriculum-editor changes (SHULL-CHG-NNNN).** Content Factory's curriculum editor never writes to `courses/` itself. When Matt presses **Apply** on a board edit:
> 1. **Content Factory writes the record.** It runs Claude Code in the WorkWork clone, and the Secretary writes one change record:
>    - Source: User. Course: the course edited.
>    - Current Rule: the exact `DECISIONS.md` lines being replaced.
>    - Proposed Rule: the exact new lines. Matt saw this same diff on the board before pressing Apply.
>    - The knock-on report: section codes that change, old → new; documents already filed under a changed code (from File Butler's library index); lesson plans that refer to it.
>
>    The ID is allocated as §2 says, from a freshly fetched `origin/main`, and the record is pushed. A record that can't be pushed isn't allocated, and the board says so.
> 2. **Matt approves in the app.** Content Factory shows the record's ID and diff, and Matt approves or rejects it there. His words and the date are recorded verbatim in `Decision:` under the §4 recording path. A board edit is never approved on its own: the record has to exist first.
> 3. **The Secretary implements it.** Once the record is APPROVED, the Secretary edits `DECISIONS.md`, adds the dated decision-log entry Path A requires, and commits with the Change ID. It pushes and fills in `Implemented By:`.
> 4. **Verified.** The Secretary checks the result: WorkWork's `app/curriculum.mjs` parses the new file with no unit warnings, and every section code in the Proposed Rule is offered by the picker. It records this under `Verified:`.
> 5. **Codes that changed.** The record lists the changed codes. File Butler then offers Matt a rename-and-refile preview for the affected documents, and nothing is renamed until he approves it (`standards/NAMING.md` §5). Renaming in `SHULL Science/` is not part of this rule; it needs its own approval through the Librarian.

## Why this keeps WorkWork's rules intact
- `courses/` is still written only by the Secretary, against an APPROVED record with a Change ID.
- The recording path (§4) and the ID rule (§2) are used as written.
- Nothing about a unit or section is invented or stored outside `DECISIONS.md`. The board reads the file live and writes nothing until the record is implemented.

## Open question for Matt
Pacing edits (weeks or dates only, no code changes) could use a lighter path: one record per Apply, with no knock-on report. Should they?
