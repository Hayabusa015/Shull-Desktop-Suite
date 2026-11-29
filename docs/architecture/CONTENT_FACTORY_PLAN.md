# Shull Content Factory: plan

Status: **draft for Matt's review**, 2026-11-29. Built from the interview answers below and from inspecting WorkWork (`app/curriculum.mjs`, `templates/`, `app/public/previews/`, `.claude/agents`, `.claude/skills`, `standards/NAMING.md`). ClassOS hasn't been inspected yet (it isn't attached to this session). Phase 0 does that.

## 1. What it is

A visual front end for making Shull Science resources. The flow:

1. Pick a template.
2. Pick a unit.
3. Pick one or more sections.
4. Add notes.
5. Press **Generate**.

**Claude Code**, running in your WorkWork folder, makes the documents with WorkWork's own agents, skills, templates and QA. **File Butler** then files, versions and backs them up, guided by a job ticket, so filing never depends on guessing.

Content Factory never invents curriculum, never stores its own copy of a rule, and never uploads to Google Drive itself.

## 2. Decisions so far

| Question | Decision |
|---|---|
| Form | An **artifact installed as a desktop app** from the Claude desktop app ("Install as app"), with full access to files and programs. No installer, no signing, no Smart App Control problems, and updates arrive instantly. |
| Who makes the documents | **Claude Code**, on your Claude subscription. No API key. Usage counts against your plan's limits. |
| Where Claude Code runs | **In a terminal panel inside Content Factory.** You can watch it and answer its questions. Closing the app stops the running job, so jobs are saved and can be resumed (§7). |
| Several sections | **Your choice per job:** one document covering all of them, or one document per section. Each template has a sensible default (a quiz covers several sections; practice sets are one per section). |
| Notes | **One overall box, plus an optional box under each selected section.** |
| Answer keys and versions | **Asked every time:** checkboxes for Key, A/B versions, Modified and Challenge on each job, none ticked by default. |
| Jobs at once | **One at a time**, in a queue. |
| Review | **Page previews in the app.** Student and key side by side, the automatic checks, then Approve or Needs revision. |
| Progress display | **Unit map grid:** sections down the side, resource types across the top, each square colored by status. |
| Progress data | **Synced with your Claude account** (the app's own database), so home and work show the same thing. Filing, versions and backups stay in File Butler on each PC. |
| Look | **The File Butler suite shell:** same title bar, top tabs, course-tree sidebar and status bar, adapted for a generator (§9). |
| Templates | **Real page previews** from WorkWork's template previews, in each course's accent. |
| Whole-unit generation | **Version 2.** Version 1 does single and multi-section jobs really well. |
| WorkWork on the PCs | **Not cloned yet.** Setup clones it on each computer and keeps it current. |
| Installed already | The Claude desktop app, Claude Code and Google Drive for Desktop, on both PCs. |

## 3. Sources of truth (nothing duplicated)

| Fact | Lives in | How Content Factory uses it |
|---|---|---|
| Courses, units, sections, short titles, pacing | `courses/<course>/DECISIONS.md` in the local WorkWork clone | Read **live** with WorkWork's own `app/curriculum.mjs` (`parseCurriculum`, `curriculum`), loaded from the clone and run in the app. No second parser, no stored copy. |
| Document types and file names | `standards/NAMING.md`, `documentName()` in `curriculum.mjs` | Expected file names come from WorkWork's own function. |
| How to build each resource | `.claude/agents`, `.claude/skills`, `templates/` | Claude Code reads them in place. The prompt **points** to them and never pastes them in. |
| Design | `brand/` (Design-Armoury tokens) | Both the app's look and the documents use it. |
| Rule version used | `git rev-parse HEAD` of the clone | Recorded on every job ticket. |
| Filing, versions, backups | File Butler | Told exactly what each file is by the ticket (§6). |
| Progress, jobs, review status | Content Factory's synced database | The only thing Content Factory owns. |
| Curriculum edits | WorkWork governance | "Edit curriculum" drafts a change proposal for the Secretary. It never edits `DECISIONS.md` and never keeps its own unit list. |

## 4. One-time setup (a guided first run, like File Butler's)

1. **Find Claude Code.** Detect the `claude` program and its version; ask for its location if it isn't on PATH.
2. **Get WorkWork.** Clone `https://github.com/Hayabusa015/WorkWork` to `Documents\Shull\WorkWork`, or point to an existing folder.
3. **Connect File Butler.** Find File Butler's data folder and set up the shared **Content Factory outbox** (`Documents\Shull\Content Factory Outbox`), which File Butler watches.
4. **Check the tools** that make previews and builds work: Python and LibreOffice. If something's missing, say so plainly and point to it. Claude Code can install WorkWork's Python requirements.
5. **Install as app** and set its icon.

## 5. The Create flow (version 1)

| Step | What you see |
|---|---|
| **Template** | A gallery of cards showing real rendered pages, with a student/key toggle: Practice Set, Guided Notes, Cornell Notes, Lab, Quiz, Test, Reading, Reference, Activity, Slides, Unit Cover/Roadmap. Grouped by kind, tinted with the course accent. Templates WorkWork can't build yet say so. |
| **Course and unit** | Course chips (Chemistry · Lab Lime, Physics · Quantum Gold, Geology · Terra Teal), then unit cards with titles and section counts straight from `DECISIONS.md`. |
| **Sections** | The unit's sections as tiles. Click several. Each tile shows what already exists for that section (from File Butler's library index) and its status. The **combined / one per section** switch sits here. |
| **Notes and options** | One overall notes box, plus a box under each chosen section. Then only the options that apply to this template: difficulty, student level, length, question types for assessments, lab equipment, and so on. Then the Key, A/B, Modified and Challenge checkboxes. Irrelevant settings are never shown. |
| **Preview** | The expected file names (from WorkWork's `documentName`), the WorkWork commit, and the full prompt you can read and edit before running. |
| **Generate** | The job joins the queue. The terminal panel opens when it's its turn. |

**Revision mode** starts from a resource instead: pick it from the Library tab or a square on the unit map, choose an objective, add notes and generate. The objectives are:
- correct errors
- improve explanations
- update branding
- improve visual design
- differentiate
- adjust difficulty
- add imagery
- make an answer key
- make a companion worksheet
- update outdated material

The ticket keeps the **same resource ID** for a revision, and gives companions and variants **new linked IDs**.

## 6. Working with File Butler: job tickets and receipts

**Ticket (`job.json`, schema `shull.generation/1`).** Content Factory writes it into `Content Factory Outbox\<job-id>\` before Claude Code starts. It holds:
- the job ID
- the intent: `new`, `revision`, `companion` or `variant`
- course, unit and section IDs, checked against `DECISIONS.md` (it refuses a code that isn't there)
- the template and resource type
- for each expected file: the WorkWork name, its role (student, key, version A/B, modified, challenge) and the formats (`.docx` plus `.pdf`)
- for revisions and companions: the existing resource ID and the current revision
- the WorkWork commit
- the creation time

**Claude Code saves the outputs into the same job folder.** The prompt says so explicitly.

**File Butler (version 0.7) adds the ticket-reading side.** It:
- watches the outbox
- checks the ticket against its schema
- matches each output to its line on the ticket, by name and role
- files new resources into the right unit and section folder, stamped with a new resource ID
- adds revisions as a new version of the same resource. Nothing is overwritten until the new version is stored, and History keeps the current version plus 5.
- creates companions and variants with their own IDs, linked to the parent
- sends anything unexpected, missing or mismatched to the **Inbox** with the reason, and never files on a guess
- records each version's origin: "Content Factory job …, WorkWork commit …"

**Receipt (`receipt.json`).** File Butler writes it back into the job folder. For each file it records where it went, its resource and revision IDs, and what was refused and why. Content Factory reads it. A job only shows **Generated → Needs review** once File Butler confirms it's filed.

**Library index.** File Butler keeps a small `library-index.json` in the shared folder, listing each resource's ID, course, unit, section, type, variant, current path and revision. Content Factory uses it to show what exists and to pick resources for revision. It's read-only, so Content Factory never touches File Butler's database.

**Nothing is lost.** If File Butler isn't running, the job folder simply waits and is processed when File Butler next starts. Content Factory shows "waiting for File Butler".

**Google Drive:** only File Butler backs up. Content Factory never uploads.

## 7. Running Claude Code

- **The prompt is assembled the same way every time**, from:
  - the job
  - pointers to the WorkWork rules (CLAUDE.md, the Overseer entry point, the right skill and template)
  - the ticket's expected outputs
  - acceptance criteria
- **WorkWork's own rule applies:** every classroom deliverable goes through the **Overseer**, so the prompt starts there.
- **Before each job:** `git pull --ff-only` in the WorkWork clone, and the commit is recorded. If you're offline, it says so and uses the last pulled commit, recorded as such.
- **Claude Code runs in the terminal panel,** with the model chosen in Settings from what Claude Code reports. No model name is hard-coded.
- **One job at a time.** The queue shows what's next, with Pause, Cancel and Retry.
- **If the app closes mid-job,** the job is marked *Interrupted*. Reopening offers **Resume** (Claude Code's own session resume, where available) or **Start again**. Any finished files in the job folder are kept.
- **A copy-prompt button** is always available as a fallback.

## 8. Review and progress

**Statuses:**
- Not started
- Planned
- Generating
- Generated
- Needs review
- Needs revision
- Approved
- Ready for class
- Archived

Nothing is **Approved** just because a file exists. Only you approve.

**Automatic checks**, shown separately from your review:
- the expected files exist
- the formats are right
- the names follow WorkWork's naming rules
- the key is present when one was asked for
- the resource ID matches the ticket
- the document opens
- the page count is within budget
- WorkWork's own audit scripts pass, where they apply

These never claim to judge scientific accuracy or teaching quality. That's your review, or WorkWork's Auditor.

**Review center:** each generated job shows the rendered pages (from the PDF, student and key side by side), the checks, Claude Code's summary and the ticket. Then **Approve**, **Needs revision** (opens Revision mode with your notes), or **Ready for class**.

**Unit map:** per unit, sections down the side and resource types across the top. Each square is colored by status. Click it to see, review or generate that resource. Course and unit progress bars sit on the dashboard, along with "what's missing for the next two weeks" once pacing dates are available.

## 9. Look and feel (same care as File Butler)

- **The suite shell.** Same as File Butler: title bar, top tabs, collapsible icon-rail sidebar with the course tree, status bar, Phosphor icons, the same motion, buttons that press and load, Design-Armoury tokens, light and dark themes. It should feel like File Butler's sibling.
- **Tabs:** Create · Unit map · Queue · Review · Library · Rules · Settings.
- **The sidebar** shows courses → units with small progress rings, plus the job queue and review count, the way File Butler shows the Inbox.
- **The status bar** shows the WorkWork commit, Claude Code status, File Butler status ("filing", "waiting") and sync state.
- **Course accents** tint selections, chips and progress: Lab Lime, Quantum Gold, Terra Teal.
- **Large real previews:**
  - the template gallery
  - the section tiles with thumbnails of what exists
  - side-by-side page previews in Review
- **Calm and compact:** no oversized headings, no generic AI layouts. Visual QA uses real screenshots at each phase, as with File Butler.

## 10. Phases

| Phase | Delivers | Done when |
|---|---|---|
| 0. Audit | Read ClassOS (attach it), WorkWork's Overseer workflow, `curriculum.mjs`, template catalog and builders. Write the ticket schema (`shull.generation/1`), an ADR, and answers to the open questions (§11). | Schema and decisions written and approved by you |
| 1. File Butler 0.7 | The ticket-reading side: outbox watch, ticket checking, filing by ticket, linked companions, receipts, library index, origin in History. Tests, including "File Butler wasn't running". Shipped through File Butler's updater. | Every acceptance test for tickets passes on Windows CI |
| 2. App skeleton | Suite shell as an installable artifact, first-run setup (§4), course tree read live from `DECISIONS.md` via WorkWork's own code | Opens as an app on both PCs and shows real units and sections |
| 3. Create flow | Template gallery with previews, unit and section picker (multi-select, combined/per-section switch), notes, per-template options, prompt and ticket preview | A job can be built and previewed, with names matching WorkWork's |
| 4. Generate | Embedded Claude Code terminal, queue, ticket writing, receipt reading, statuses, resume after interruption | A real job runs end to end and File Butler files it |
| 5. Review and revise | Page previews, automatic checks, approve/revise, revision mode from the library (same ID), companions (new linked ID) | A revision keeps its ID; a key gets its own linked ID |
| 6. Unit map and dashboard | The progress grid, progress bars, what's missing | The grid reflects real statuses on both PCs |
| 7. Polish and docs | Visual QA, user guide, checklist | Your sign-off |
| v2. Whole units | Unit planner: required resources per section, dependency order, approval checkpoints, pause, resume, retry, selective regeneration | Later |

## 11. Open questions (to settle in Phase 0)

1. **Where finished documents live.** WorkWork currently ends a build by shelving it into Google Drive `SHULL Science/` (Librarian, `shelve-drive-file`). File Butler keeps the library on the PC and backs it up to its *own* Drive folder, never `SHULL Science/`. For Content Factory jobs, which should happen?
   - (a) Content Factory jobs skip WorkWork's Drive shelving, and File Butler alone files and backs up.
   - (b) Both: File Butler files locally *and* WorkWork's Librarian still shelves a copy in `SHULL Science/`.
   - (c) File Butler gains an approved "publish to SHULL Science" step for documents you mark Ready for class.

   Either way, a WorkWork change needs your approval through its governance.
2. **ClassOS.** Attach it so Phase 0 can check for curriculum or pacing data worth importing.
3. **Pacing dates.** Is there a district calendar or pacing file to import, so the dashboard can show what's due soon?

## 12. Risks and limits

- **It needs the Claude desktop app, signed in and online.** No offline generation.
- **Claude Code usage counts against your plan's limits.** One-at-a-time jobs keep that predictable.
- **Closing the window stops a running job.** Resume covers it, but long jobs mean leaving the app open.
- **The first "full access" prompt** asks to let the app read and write files and run programs. It's needed to read WorkWork, launch Claude Code and write tickets.
- **A school PC policy** could block the Claude desktop app or Claude Code. Your checklist will show this on Tuesday.
