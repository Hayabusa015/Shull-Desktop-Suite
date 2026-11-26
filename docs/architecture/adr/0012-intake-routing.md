# ADR-0012: Intake classification and routing for the teaching library

**Status:** Accepted · 2026-11-26 (Phase 2)

## Context
WorkWork filenames deliberately carry no course (`standards/NAMING.md` §2: "the folder path carries the course"), so `1.3 Lab.pdf` can belong to Physics or Geology. WorkWork's filing rules (`standards/DRIVE_ARCHITECTURE.md`) are written for the Librarian working in Drive.

## Decisions
1. **The course comes from evidence, never from the filename alone.** Signals: a topic equal to one course's short title for that code; the code existing in only one course; a legacy or image prefix; Office core properties naming a course; a course hint on the watched folder. If two courses stay within 0.15 of each other, the file is *ambiguous*: confidence is capped below the suggestion level and it waits in the Inbox with "Could be X or Y".
2. **Codes the rule pack doesn't map are never filed automatically**, including the codes WorkWork's own parser currently fails to place (Chemistry U1, U3, U6, U7: `WORKWORK_FINDINGS.md` F-1). The Inbox says which.
3. **Names are rebuilt with WorkWork's grammar** from the short title in `DECISIONS.md`, using the Rust port pinned to WorkWork's vectors. Browser decorations (`(1)`, `Copy of`, `- Copy`) are stripped. Words beyond the short title are kept as a descriptor, never dropped. With no short title row, the file's own topic is kept as a descriptor (`1.3 Lab - <topic>`). No title is invented or shortened.
4. **The local teaching library mirrors `SHULL Science/`.** `crates/file-registry/src/routing.rs` is a mechanical reading of DRIVE_ARCHITECTURE §1–§2: the six-step layout test, the new-layout and legacy-layout tables, the four on-demand folders, reuse-before-create with case-insensitive matching, and *stop and ask* wherever WorkWork says so (two matching unit folders, layout-test step 5, missing `Reference` or `_Brand/Image Library` folders). Like the naming port, it holds no rule of its own; if WorkWork changes the rules, this module is stale.
5. **Interpretation, flagged for review:** when File Butler creates a missing `Unit ##` or `Section ##.#` folder, it uses the unit or section title from `DECISIONS.md` (e.g. `Unit 01 - Motion in One Dimension`). DRIVE_ARCHITECTURE says "a short title", without saying whether that means the ≤20-character Short titles row or the unit's name. Existing folders are always reused whatever their title. The course folder at the library root is created if missing.
6. **Never overwrite.** A different file already at the destination sends the new one to the Inbox (revisions are Phase 3). Identical content goes to quarantine (`.butler/quarantine/<date>/`), recoverably.
7. **Personal profiles** use only the user's own rules (extension, name fragment, source folder → library folder), created from Inbox decisions.

## Consequences
- Most bare-code downloads (`2.3 Lab.pdf`) will ask the first time. A course hint on an AI-output folder ("files here are usually for Chemistry") removes most of those questions without guessing.
- If WorkWork changes the routing table, `routing.rs` and its tests must change with it. That's a known second implementation, like the naming port.
