# Content Factory build playbook: which model, when

The step-by-step order for building `CONTENT_FACTORY_PLAN.md`, with the model for each step. **Opus** is for decisions and code that touches real files. **Sonnet** is for building to a clear spec. Switch in Claude Code with `/model`.

**How to use it.** Open Claude Code in the Shull-Desktop-Suite folder and paste the step's prompt. At the end of each step Claude reports, marks the step done in the table at the bottom, and names the next step and its model. If the model running doesn't match the step, Claude says so first (see `CLAUDE.md`).

Every step ends the same way:
- the tests pass
- the Windows build passes
- the work is committed and pushed
- the step's row is ticked in the progress table

A step isn't done because code was written; it's done when its "Done when" is true.

---

## Stage A: Foundations (Opus)

### A1. Phase 0 decisions · **Opus**
Paste: `Run playbook step A1.`
- Read WorkWork's Overseer workflow, `app/curriculum.mjs`, `app/public/previews/catalog.json`, the builders, `config/drive.json` and the Drive layout standard.
- Write the job-ticket and receipt schemas (`shull.generation/1`) as JSON Schema, plus example tickets for new, revision, companion and variant jobs. (Done: `packages/generation-schema/`, tested in CI.)
- ADR-0022: Content Factory architecture (artifact desktop app, Claude Code, tickets).
- ADR-0023: File Butler files into `SHULL Science/` (reverses Phase 0's rule; Matt, 2026-11-29). File Butler reads the curriculum live from the WorkWork clone.
- Draft the two WorkWork change proposals: Content Factory jobs skip the Librarian's Drive shelving; how curriculum edits are applied. Don't submit them; show them to Matt.

**Done when:** Matt approves the schemas, the ADRs and the two proposals.

### A2. File Butler 0.7: live curriculum · **Opus**
Paste: `Run playbook step A2.`
- File Butler reads `DECISIONS.md` and `NAMING.md` from a configured WorkWork clone at runtime, falling back to the built-in rule pack when there's no clone, and shows which version it's using.
- Tests: an edited `DECISIONS.md` takes effect without a rebuild; a missing clone falls back safely.

**Done when:** tests and the Windows build pass.

### A3. File Butler 0.7: ticket intake · **Opus**
Paste: `Run playbook step A3.`
- The Content Factory outbox as a watched folder kind. Read and check tickets, match outputs to ticket lines, mark **Ready to file**, send mismatches to the Inbox with the reason, write the first receipt.
- Database migration `0006` for generation jobs and job files.
- Tests: valid jobs; missing key; unexpected file; wrong section code; a bad ticket; File Butler not running (files arrive while it's closed and are processed on start).

**Done when:** all intake tests pass on Windows.

### A4. File Butler 0.7: the File command · **Opus**
Paste: `Run playbook step A4.`
- File a Ready job:
  - new resource into the library with a new ID
  - revision as a new version of the same ID, never overwriting until it's stored
  - companions and variants linked to the parent
  - a copy into `SHULL Science/` at WorkWork's layout path, through Drive for Desktop
  - both copies checked against the fingerprint
  - receipt updated, origin recorded in History
- Library index (`library-index.json`).
- Tests: every intent; revision replaces the Drive copy only after storing; Drive folder missing; name taken; power loss mid-file; nothing in `SHULL Science/` is ever deleted.

**Done when:** all tests pass on Windows.

> **🔁 SWAP → Sonnet.** The data-safety core is done. Next is interface work against a clear spec.

---

## Stage B: File Butler 0.7 interface and release (Sonnet)

### B1. Filed badge and Ready-to-file view · **Sonnet**
Paste: `Run playbook step B1.`
- In File Butler:
  - a "Ready to file" list with a File button: card lift and slide animation, then a checkmark
  - the Filed badge in the details panel ("On PC ✓ · SHULL Science ✓ · time", plus "Drive is uploading" or "Uploaded")
  - Try again on failure
- e2e tests and screenshots, following File Butler's existing style.

**Done when:** e2e tests pass and screenshots look right.

### B2. Docs and release 0.7 · **Sonnet**
Paste: `Run playbook step B2.`
- Release notes, user guide, acceptance matrix, version bump.
- A release build (Windows workflow, `release` ticked). It arrives through the updater once updates are set up.

**Done when:** the release exists and Matt has the installer.

> **🔁 SWAP → Opus** for a short review.

### B3. Review of 0.7 · **Opus**
Paste: `Run playbook step B3.`
- Review everything from A2 to B2 for data-safety issues and gaps against the plan, and fix any problems found.

**Done when:** the review is clean.

> **🔁 SWAP → Opus** (stay). The next step sets up how Content Factory is built.

---

## Stage C: Content Factory core

### C1. App skeleton and setup · **Opus**
Paste: `Run playbook step C1.`
- `apps/content-factory/`: an artifact page with the desktop capability (full access), suite shell from File Butler's design (title bar, tabs, icon-rail sidebar, status bar, tokens, light and dark), and the app icon.
- The page's logic in testable modules, with tests run in CI.
- First-run setup: find Claude Code, clone or find WorkWork, find File Butler's outbox, check Python and LibreOffice.
- Course tree read live from `DECISIONS.md` using WorkWork's own `curriculum.mjs`.
- Publish it and tell Matt how to "Install as app".

**Done when:** it opens as an app on Matt's PCs with real units and sections.

> **🔁 SWAP → Sonnet.** The structure exists; the rest is screens built to the plan.

### C2. Template gallery · **Sonnet**
Paste: `Run playbook step C2.`
- Template cards with real previews, a student/key toggle and course tints; templates WorkWork can't build yet are labeled. (Plan §5.)

### C3. Unit and section picker · **Sonnet**
Paste: `Run playbook step C3.`
- Course chips and unit cards; multi-select section tiles showing what exists, from the library index; the combined / one-per-section switch.

### C4. Notes, options and preview · **Sonnet**
Paste: `Run playbook step C4.`
- Overall and per-section notes, options per template, Key/A-B/Modified/Challenge checkboxes, expected names from WorkWork's `documentName`, an editable prompt preview, and the ticket preview.

**C2–C4 done when:** e2e tests pass and screenshots look right.

> **🔁 SWAP → Opus.** Running Claude Code and talking to File Butler is integration with real effects.

### C5. Generate: terminal, queue, tickets · **Opus**
Paste: `Run playbook step C5.`
- Embedded Claude Code terminal (one job at a time, queue with pause, cancel and retry), `git pull` and the commit recorded, ticket written before starting, receipts read, statuses, resume after an interrupted job, copy-prompt fallback.

**Done when:** a real job runs end to end and File Butler marks it Ready to file.

> **🔁 SWAP → Sonnet.**

### C6. Review center and File button · **Sonnet**
Paste: `Run playbook step C6.`
- Page previews (PDF, student and key side by side), the automatic checks shown separately, Approve / Needs revision / Ready for class, the File button with animation, checkmark and badge, all driven by File Butler's receipt.

### A5. File Butler 0.7.1: file requests · **Opus**
Paste: `Run playbook step A5.`
- Read `file-request.json` (`packages/generation-schema/schema/file-request.schema.json`, ADR-0022 addendum): add it to the reserved names intake ignores; when a request matches a `ready` (or `failed` / `partly-filed`) job and its ticket, run the same File command as the File button, once per `requestId`, and write `fileRequestId` into the receipt at every state.
- Tests: a request files a Ready job; a repeated request does nothing; a request for a changed ticket, a mismatched or rejected job, or an already filed job files nothing and says why in the receipt; a request left while File Butler is closed is acted on at the next start; the file never shows as an unexpected file; nothing in `SHULL Science/` is deleted.
- Version 0.7.1 and its release (ask Matt first).

**Done when:** tests and the Windows build pass, and pressing File in Content Factory files a Ready job.

> **🔁 SWAP → Sonnet.**

### C7. Revision mode · **Sonnet**
Paste: `Run playbook step C7.`
- Start from a library resource, pick revision objectives; revisions keep the resource ID, companions get new linked IDs.

### C8. Unit map and dashboard · **Sonnet**
Paste: `Run playbook step C8.`
- The status grid (sections × resource types), progress rings and bars, what's missing; progress synced through the app's database.

> **🔁 SWAP → Opus** for review.

### C9. Review of Content Factory v1 · **Opus**
Paste: `Run playbook step C9.`
- End-to-end check against the plan's acceptance criteria, data-safety review, and fixes.

**Done when:** Matt has used it for a real job.

### C10. Connect File Butler wizard · **Sonnet** (steps 1–4), **Opus** (steps 5–6)
Paste: `Run playbook step C10.`
- **Steps 1–4 (Content Factory only):** a "Connect File Butler" panel in Settings and first-run setup. Each step is checked from the files File Butler already writes, and says what it found and what to do: installed, version 0.7.1 or newer, the same outbox, run from a Teaching profile. The status bar says "File Butler: connected".
- **Steps 5–6 (need File Butler 0.7.2 and an ADR-0022 addendum):** SHULL Science found (File Butler adds it to the index), and a harmless test job File Butler answers with a receipt, so "connected" is proved, not inferred.

**Done when:** steps 1–4 pass tests and CI, and Matt sees "Connected" on his PC. Steps 5–6 are a separate release.

---

## Stage D: Lesson planner (Sonnet, with one Opus step)

> **🔁 SWAP → Opus** for the data model.

### D1. Planner data model · **Opus**
Paste: `Run playbook step D1.`
- School years, calendar, classes, lesson cards with customizable fields, links to curriculum and resources, the roll-over rules.

> **🔁 SWAP → Sonnet.**

### D2. Planner tab, week grid and cards · **Sonnet**
Paste: `Run playbook step D2.`
- The **Planner** tab (second, beside Create; sidebar icon; Today card on the dashboard), day, week and month views, lesson templates with custom fields, **Bump** (one lesson or a whole sequence), resources dropped onto cards, **Make it** for missing resources. (Plan §10.)

### D3. Talk to plan · **Sonnet**
Paste: `Run playbook step D3.`
- Dictation where available, Win+H everywhere; Claude fills the card fields; Matt reviews before saving; unclear fields are left blank and highlighted.

### D4. Calendar, units, standards, PDF, share, roll over · **Sonnet**
Paste: `Run playbook step D4.`
- School calendar; unit timeline from `DECISIONS.md` (lengthen or shorten a unit and the lessons follow); standards coverage; pacing check; PDF of a day, week, month or unit through File Butler; read-only share link; roll over.

> **🔁 SWAP → Opus** for review.

### D5. Review · **Opus**
Paste: `Run playbook step D5.`

---

## Stage E: Curriculum editor (Opus, then Sonnet)

### E1. Applying changes safely · **Opus**
Paste: `Run playbook step E1.`
- How a board edit becomes a recorded WorkWork change; the knock-on report; File Butler's rename-and-refile preview for changed codes.

> **🔁 SWAP → Sonnet.**

### E2. The drag-and-drop board · **Sonnet**
Paste: `Run playbook step E2.`

> **🔁 SWAP → Opus** for review.

### E3. Review · **Opus**
Paste: `Run playbook step E3.`

---

## Stage F: Whole-unit generation (later)

### F1. Design · **Opus** → F2 build · **Sonnet** → F3 review · **Opus**

Design (2026-12-11): Create gets a **Whole unit** mode beside Unit, Midterm and Final. It lists every template in the
list in use, grouped by stage in WorkWork's build order (`workflows/build-deliverable.md`, "Build order within a
section", with the unit roadmap and reading first per `workflows/unit-textbook.md`), with the usual set ticked
(from Matt's filed units: Chemistry Units 2 and 6) and what already exists unticked. Each document group becomes an
ordinary Create job: one per section for a template that makes one per section, one per unit otherwise, so a stopped
run is retried a section at a time. The jobs run one at a time in that order on the existing queue (pause, resume,
retry). A **checkpoint** pauses the queue before a stage (before the quiz by default) so Matt can check the earlier
documents in Review. The Queue shows each run's progress, with "Try the stopped ones again" (back in their place in
the order) and "Cancel the rest". Each prompt says where the job sits in the run and names the earlier job folders.
Logic: `src/create/wholeunit.mjs`, `src/run/runner.mjs` (checkpoints and runs); view: `src/views/wholeunit.mjs`.

---

## Any time

- **A failure that doesn't go away after one fix attempt:** swap to **Opus**.
- **Small tweaks, wording, colors, docs:** **Sonnet**.
- **Anything that deletes, moves or overwrites your files, or touches Google Drive:** **Opus**.

## Progress

| Step | Model | Status |
|---|---|---|
| A1 Phase 0 decisions | Opus | ☑ 2026-12-03: schemas and ADR-0022/0023 approved; SHULL-CHG-0149/0150 submitted (PENDING) |
| A2 Live curriculum | Opus | ☑ 2026-12-03: live rules from the WorkWork clone (Boa), fallback to the built-in pack with the reason shown; course-letter names (SHULL-CHG-0148); Windows run 47148689780 passed |
| A3 Ticket intake | Opus | ☑ 2026-12-03: Outbox watched for teaching profiles; tickets checked against the schemas and the rules in use, matched to their files, recorded (migration 6), receipts written atomically; unexpected files to the Inbox once; Windows run 47152320840 passed |
| A4 File command | Opus | ☑ 2026-12-03: File and Try again file a Ready job on the PC (new, companion, variant, revision via the version store) and in SHULL Science (own layout, written in place, never deleted or replaced if not ours), both copies checked; library-index.json; Windows run 47212736084 passed |
| B1 Badge and Ready view | Sonnet | ☑ 2026-12-04: Ready tab (Ready to file, Needs attention, Filed recently), File button lift and check, Try again, Filed badge in the details panel; e2e tests and screenshots checked; Windows run 47236163439 and CI run 47236205713 passed |
| B2 Release 0.7 | Sonnet | ☐ |
| B3 Review | Opus | ☑ 2026-12-04: fixed a pending SHULL Science record making someone else's file look like File Butler's own (proved by a test against the old logic); Ready view no longer offers Try again on mismatched or rejected jobs; Windows run 47308535348 and CI run 47308536635 passed |
| C1 Skeleton and setup | Opus | ☐ |
| C2 Template gallery | Sonnet | ☑ |
| C3 Unit and section picker | Sonnet | ☑ |
| C4 Notes, options, preview | Sonnet | ☑ |
| C5 Generate | Opus | ☐ |
| C6 Review center and File | Sonnet | ☐ built 2026-12-04 (Review, checks, decisions, File request, receipt-driven badge); tick when A5 lets File work end to end |
| A5 File requests (File Butler 0.7.1) | Opus | ☐ built 2026-12-04, CI green (request handler, refusals in the receipt, acted on at start); draft release file-butler-v0.7.1 made by Windows run 47448613162 (Matt approved 2026-12-04; not sent through the updater: RELEASES_TOKEN and the updater key aren't set); 0.7.1 is installed on Matt's PC (2026-12-05, Connect shows it); tick when File in Content Factory files a Ready job on the PC |
| File Butler 0.7.2 (Laboratory Graphite theme, new icon) | Opus | ☐ current-look installer built by Windows run 47943268753 from 82c5b60 (artifact file-butler-windows-installer); the draft release file-butler-v0.7.2 still holds the older build from run 47928026710 and must be deleted on GitHub before a re-run can replace it (this session cannot edit releases). Manual install, not sent through the updater; tick when installed on Matt's PC |
| Phone mode (plan on the phone, build on the PC; ADR-0027) | Opus | ☐ built 2026-12-08 (catalog shared from the PC, Send to my PC, pickup rebuilds against live WorkWork and holds unknown codes, queue status on the phone, phone layout); tick when Matt has sent a real job from his phone and it filed |
| C7 Revision mode | Sonnet | ☐ built 2026-12-04 (Library tab, objectives, revision ticket and prompt, Needs revision → Revise); tick when CI is green and Matt has revised a real document |
| C8 Unit map | Sonnet | ☐ built 2026-12-04 (grid, course bars, unit rings, what is missing; this PC only, no cross-PC sync yet); tick when CI is green and Matt has checked it against his real work |
| C9 Review | Opus | ☐ reviewed 2026-12-04 (`docs/security/CONTENT_FACTORY_V1_REVIEW.md`): revisions now work on copies in the job folder, never the filed originals; revision files found through the index's library folder; one job at a time holds under quick Generates; no pull under a running job or from an unknown origin; tick when Matt has used it for a real job |
| C10 Connect wizard, steps 1–4 | Sonnet | ✅ 2026-12-05 Matt's screenshot: all four checks green and "File Butler: connected" on his PC (File Butler 0.7.1, Teaching profile). Steps 5–6 (Opus, File Butler 0.7.2) not started |
| D1 Planner model | Opus | ✅ 2026-12-05 (ADR-0024 accepted by Matt; `planner.mjs`, `plannerstore.mjs`, 16 tests, CI green) |
| D2 Week grid | Sonnet | ☐ built 2026-12-05 on Opus, in the repo only: Planner tab (also in a plain browser), day/week/month views, Today card on the Unit map dashboard, lesson card editor on the class template, sections from WorkWork, Bump one lesson or the sequence, cancelled days, resources attached or dragged from the library, Make it. Published 2026-12-05 with `db` and `user` declared (ADR-0024 accepted). Template field editing in the app is left for D4. Tick after use on Matt's PC |
| D3 Talk to plan | Sonnet | ☐ built 2026-12-11 on Opus, in the repo only (branch `claude/planner-extras-oat5on`, ADR-0024 addendum): mic through `dictation` or Win+H, Claude writes one card per class per day, unclear fields blank and highlighted, transcript beside the cards, nothing saved until Matt adds them. Needs `dictation` declared at publish. Tick after use on Matt's PC |
| D4 Calendar, PDF, roll over | Sonnet | ☐ part built 2026-12-11 on Opus, in the repo only: PDF of a day, week, month or unit; calendar file (.ics); days off from the district's calendar file; Send to Google Calendar through Matt's connector; lesson template editing (D2's leftover). Roll over was built in D2. Still to build: unit timeline, standards coverage, pacing check, share link. Needs `downloads` and `mcp` (Google Calendar) declared at publish |
| D5 Review | Opus | ☐ |
| E1 Apply changes safely | Opus | ☐ built 2026-12-11 (`src/curriculum/`): the board read with WorkWork's parser, codes by position (a code that leaves a unit is retired by default, or the gap closed), only the changed unit lines rewritten in the course's own format and refused unless WorkWork reads them back as the board; knock-on report (codes, filed documents, lesson plans, lines left as they are); Apply runs the Secretary under WorkWork's CHANGE_CONTROL §1a (record, then Matt's decision in his words, then implement and verify); Planner and File Butler follow a section moved on its own by exact title (File Butler renames within a unit; since 2026-12-12 a section moved to another unit moves into that unit's folder, previewed, with Undo). Tick when Matt has applied a real change |
| E2 Drag-and-drop board | Sonnet | ☐ built 2026-12-11 on Opus: Curriculum tab, a board per course, drag cards and unit headings (Alt+arrows too), rename, add, remove, Undo, Review and the change list; tick after use on Matt's PC |
| E3 Review | Opus | ☐ |
| F Whole units | Opus/Sonnet | ☐ F1 design and F2 build done 2026-12-11 on Opus (Create → Whole unit, checkpoints, run retry and cancel; tests in `wholeunit.test.mjs`, `control.test.mjs`, `shell.test.mjs`), draft PR; F3 review and a real unit on Matt's PC to go |
