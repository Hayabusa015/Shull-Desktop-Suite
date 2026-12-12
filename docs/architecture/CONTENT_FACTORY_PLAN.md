# Shull Content Factory: plan

Status: **draft 2 for Matt's review**, 2026-11-29. Built from two interview rounds and from inspecting WorkWork (`app/curriculum.mjs`, `templates/`, `app/public/previews/`, `.claude/agents`, `.claude/skills`, `standards/NAMING.md`). ClassOS is out of scope (Matt: redundant).

## 1. What it is

A visual workspace for Shull Science preparation, with four parts built in this order: **the generator** (version 1), **the lesson planner**, **the curriculum editor**, then **whole-unit generation**. The generator works like this. The flow:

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
| Whole-unit generation | **Last of the four parts.** Version 1 does single and multi-section jobs really well. |
| Build order | **1)** File Butler tickets plus the generator, **2)** lesson planner, **3)** curriculum editor, **4)** whole-unit generation. |
| Filing | **A File button per document** (§6a). One click files it on the PC **and** in Google Drive `SHULL Science/`, with an animation, a checkmark, and a lasting **Filed** badge. Until then a generated document waits safely in its job folder. |
| SHULL Science | **Yes, filed there too** (reverses the Phase 0 rule "backups never go into SHULL Science"; recorded as a new decision). File Butler's own versioned backup continues separately. |
| Lesson plans | **A Planner tab inside Content Factory** (Matt, 2026-12-02), not a separate app, placed where it's easy to find. **Everything Common Curriculum does, and more**, with **talk to plan**: speak, and it's written up as a formatted lesson plan (§10). |
| Curriculum editing | **Drag-and-drop in the app**, applied to `DECISIONS.md` through WorkWork's approval process (§11). |
| Pacing | **Already in each course's `DECISIONS.md`.** Read from there. |
| ClassOS | **Not used.** |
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
| Curriculum edits | WorkWork governance | The curriculum editor (§11) turns your drag-and-drop changes into a recorded WorkWork change. It never keeps its own unit list. |
| Lesson plans, school calendar | Content Factory's synced database | Plans belong to a school year; units and sections in them are references to `DECISIONS.md`, not copies. |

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

The ticket keeps the **same resource ID** for a revision and for a variant (a Modified form or a new version letter is a variant inside the same resource, as File Butler's ADR-0004 already does), and gives a companion a **new linked ID**. ADR-0022 §4 records this correction to draft 2, confirmed by Matt on 2026-12-03.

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

**File Butler (version 0.7) adds the ticket-reading side.** It works in two steps.

*When the outputs arrive* (automatic), it:
- watches the outbox
- checks the ticket against its schema
- matches each output to its line on the ticket, by name and role
- checks that the expected files are all there, including any key that was asked for
- marks a job that matches as **Ready to file**
- sends anything unexpected, missing or mismatched to the **Inbox** with the reason. Nothing is filed on a guess.
- writes a first **receipt** (`receipt.json`) back into the job folder, saying what it found

Content Factory reads the receipt and moves the job to **Generated → Needs review**.

*When you press File* (§6a), it:
- files new resources into the right unit and section folder, stamped with a new resource ID
- adds revisions as a new version of the same resource. Nothing is overwritten until the new version is stored, and History keeps the current version plus 5.
- creates companions and variants with their own IDs, linked to the parent
- copies each document into `SHULL Science/`
- records each version's origin: "Content Factory job …, WorkWork commit …"
- updates the receipt with where each file went, its resource and revision IDs, and the result of the fingerprint check on both copies

The receipt drives the checkmark and the Filed badge.

**Library index.** File Butler keeps a small `library-index.json` in the shared folder, listing each resource's ID, course, unit, section, type, variant, current path and revision. Content Factory uses it to show what exists and to pick resources for revision. It's read-only, so Content Factory never touches File Butler's database.

**Nothing is lost.** If File Butler isn't running, the job folder simply waits and is processed when File Butler next starts. Content Factory shows "waiting for File Butler", and the File button says File Butler needs to be open.

**Google Drive:** only File Butler writes to Drive, in two places:
- `SHULL Science/`, the live copy you asked for (§6a)
- its own versioned backup folder

Content Factory never uploads.

## 6a. The File button

On each generated document, in Review, the unit map and the Library:

1. **Press File.** The button runs a short animation while File Butler works: the document card lifts and travels into its unit and section folder.
2. **File Butler files the document:**
   - into the library on the PC, in the right unit and section, under its WorkWork name
   - into Google Drive `SHULL Science/`, in WorkWork's own folder layout (`config/drive.json`, `standards/DRIVE.md`), through Drive for Desktop
3. **File Butler checks both copies** against the document's fingerprint, then answers.
4. **A checkmark** appears, and the document keeps a **Filed badge** showing:
   - "On PC ✓"
   - "SHULL Science ✓"
   - the time

   The same badge shows in File Butler's details panel. Clicking it opens the file or its folder.
5. **Honesty about the cloud.** "SHULL Science ✓" means the file is safely in your Google Drive folder. Drive for Desktop then uploads it on its own. When File Butler can confirm the upload, the badge adds "Uploaded"; until then it says "Drive is uploading".
6. **If something goes wrong** (Drive for Desktop not running, a name already taken, the disk full), there's no checkmark. The badge says exactly what's missing, with **Try again**. The document is never lost: it stays in the job folder and on the PC.
7. **Revisions.** Filing a revision replaces the `SHULL Science/` copy with the new version only after the new version is safely stored. The old version stays in File Butler's history (current plus 5).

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
- **Tabs:** Create · **Planner** · Unit map · Queue · Review · Library · Rules · Settings. Planner sits second, beside Create, with its own icon in the sidebar and a "Today" card on the dashboard, so it's never more than one click away.
- **The sidebar** shows courses → units with small progress rings, plus the job queue and review count, the way File Butler shows the Inbox.
- **The status bar** shows the WorkWork commit, Claude Code status, File Butler status ("filing", "waiting") and sync state.
- **Course accents** tint selections, chips and progress: Lab Lime, Quantum Gold, Terra Teal.
- **Large real previews:**
  - the template gallery
  - the section tiles with thumbnails of what exists
  - side-by-side page previews in Review
- **Calm and compact:** no oversized headings, no generic AI layouts. Visual QA uses real screenshots at each phase, as with File Butler.

## 10. Lesson planner: the Planner tab

**Decision (Matt, 2026-12-02):** the planner is a tab in Content Factory, not a separate app, and it must be easy to notice (§9: second tab, sidebar icon, Today card). It should do **everything Common Curriculum does, and more**. Being in Content Factory means it shares:
- the curriculum, read live from `DECISIONS.md`
- the resource library
- the home and work sync

It also opens in a plain browser (school computer, phone) with plans synced. Only generating documents needs the installed app.

### Parity with Common Curriculum (now Common Planner)
From its published feature list:

| Common Curriculum | Planner |
|---|---|
| Week view of lesson cards per class, day by day | Week grid: days across, classes down, or one class per tab; also day and month views |
| Customizable lesson templates (choose the sections of a lesson) | Lesson templates with fields Matt adds, removes, renames and reorders. One default per class, starting with the fields below |
| Bump lessons: snow day, move everything forward a day | **Bump**: shift one lesson, or a class's whole sequence, forward or back by a day. The calendar skips days off |
| Attach standards to lessons; track which have been taught | Standards attached to a card (Ohio science standards, from WorkWork when it lists them; never invented). A coverage view: taught, planned, not yet |
| Unit plans built backward from goals, with a timeline to lengthen or shorten units | Unit view from `DECISIONS.md`: big idea, I-can statements and sections, then lessons laid over the weeks. Drag the unit's end to lengthen or shorten it, and the lessons after it move |
| Print or download by day, week, month or unit | Shull-branded PDF of a day, week, month or unit, for one class or all, saved through File Butler |
| Post to Google Classroom | **Later**, through the Google Classroom connector, when Matt asks for it. Version 1 copies a student-ready agenda to the clipboard |
| Share with co-teachers and admins | A read-only link or a PDF for an admin |
| Copy plans to next year | **Roll over** (below) |

### More than Common Curriculum
- **Talk to plan.** Press the mic and describe the lesson out loud, e.g. "Monday chemistry, finish 2.3, lab on reaction rates, exit ticket on rate laws, homework the 2.3 practice set":
  - **Dictation.** The app's own dictation works in the Claude window. Windows voice typing (Win+H) works everywhere else, including the installed app.
  - **The write-up.** Claude writes it up as a **formatted lesson plan**: objective, standards, warm-up, agenda with minutes, materials, assessment, homework, notes. It uses your subscription.
  - **It never invents curriculum.** Units, sections and standards come only from `DECISIONS.md`. Anything it couldn't tell is left blank and highlighted, never guessed.
  - **You check it first.** You see the transcript beside the formatted card, edit either, then save.
  - **Several days at once.** One long dictation can be split into several days' cards.
- **Linked to your resources.** Drop a resource from the Library or the unit map onto a card, such as the 2.3 Practice Set. A section with no resource yet shows a **Make it** button, which starts Content Factory's Create flow with that section and template already chosen.
- **Pacing check.** Compares the week's plans against the pacing in `DECISIONS.md` and the calendar, and says when a unit is running long.
- **Calendar.** School-year start and end, days off and shortened days. Cards follow the calendar and shift when a day is cancelled.
- **Years and roll over.** Each school year is kept and stays readable. **Roll over** copies a year's plans into the next, following the order of units and sections rather than dates. It then lays them onto the new calendar for you to adjust.
- **Privacy.** Lesson plans hold no student names or records.

### Lesson card fields (the starting template)
- objective
- standards
- unit and section, chosen from `DECISIONS.md`
- warm-up
- agenda and activities, with minutes
- materials and resources
- assessment
- homework
- differentiation
- notes

## 11. Curriculum editor (drag and drop)

- **A board per course:** units as columns, sections as cards, pacing (weeks or dates) on each. Drag to reorder or move a section between units. Rename, add or remove units and sections. Edit pacing.
- **Nothing changes until Apply.** The app shows the exact change to `DECISIONS.md` and warns about knock-on effects:
  - renumbered section codes
  - documents already filed under an old code
  - lesson plans that reference it
- **Apply** records the change through WorkWork's governance (a change with its own ID, committed to WorkWork). Every tool then reads the new curriculum from the same file.
- **Codes that change** (say 2.3 becomes 3.1): File Butler offers to rename and refile the affected documents, as a preview you approve. It never happens silently.
- **File Butler follows WorkWork live.** Today the curriculum is built into File Butler at build time. It changes to read the local WorkWork clone, so curriculum edits reach filing immediately.

**As built (2026-12-11, playbook E1/E2):** the Curriculum tab. Pacing isn't on the cards: DECISIONS.md has no per-section pacing to read yet (only Chemistry's provisional quarter guide). Codes follow position; when a section leaves a unit its old code is retired (never reused) by default, or the gap is closed, as Matt chooses on the board. Units Content Factory reads differently from WorkWork are shown locked. File Butler renames documents for a section that moved within its unit. Since 2026-12-12 it also moves the documents of a section that moved to another unit into that unit's folder (the section folder with everything in it, and the section's other documents to the same subfolder there), after a preview and with Undo; anything it isn't sure of is listed and left where it is.

## 12. Phases

| Phase | Delivers | Done when |
|---|---|---|
| 0. Audit and decisions | WorkWork's Overseer workflow, `curriculum.mjs`, template catalog, builders and Drive layout. The ticket schema (`shull.generation/1`). An ADR recording SHULL Science filing and live curriculum. The WorkWork change proposals (§13). | Your approval |
| 1. File Butler 0.7 | Ticket reading, "Ready to file", the File command (PC plus SHULL Science, fingerprint-checked), receipts, library index, origin in History, Filed badge, reading the curriculum live from WorkWork. Shipped through the updater. | Ticket and filing tests pass on Windows CI |
| 2. App skeleton | Suite shell as an installable artifact, first-run setup, course tree live from `DECISIONS.md` | Opens as an app on both PCs with real units and sections |
| 3. Create flow | Template gallery, multi-section picker, notes, per-template options, prompt and ticket preview | Job preview names match WorkWork's |
| 4. Generate | Embedded Claude Code terminal, queue, tickets, receipts, resume | A real job runs end to end |
| 5. Review, File and revise | Page previews, checks, approve, **the File button with animation and badge**, revision mode, companions | One click files to PC and SHULL Science and shows the badge |
| 6. Unit map and dashboard | Progress grid and bars, what's missing | Grid reflects real statuses on both PCs |
| 7. Lesson planner | Planner tab: week grid, templates, bump, standards coverage, unit timeline, talk to plan, calendar, resource links, PDF, roll over | A week planned by voice exports to PDF; a snow day bumps a week; a year rolls over |
| 8. Curriculum editor | Drag-and-drop board, change preview, Apply through WorkWork governance, refile affected documents | Moving a section updates `DECISIONS.md` and every tool follows |
| 9. Whole units | Unit planner: required resources, order, checkpoints, pause, resume, retry | Later |

## 13. Changes needed outside the suite (each needs your approval)

1. **WorkWork:** Content Factory jobs save into the job folder and skip the Librarian's own Drive shelving, so File Butler's File button is the one path into `SHULL Science/` and no duplicates appear. This goes as a WorkWork change proposal through the Secretary.
2. **WorkWork:** the curriculum editor's way of applying changes (a recorded change with an ID). Phase 0 writes the proposal.
3. **Suite:** the reversal of "backups never go into SHULL Science", recorded as an ADR with your decision and date.

## 14. Risks and limits

- **It needs the Claude desktop app, signed in and online.** No offline generation.
- **Claude Code usage counts against your plan's limits.** One-at-a-time jobs keep that predictable.
- **Closing the window stops a running job.** Resume covers it, but long jobs mean leaving the app open.
- **The first "full access" prompt** asks to let the app read and write files and run programs. It's needed to read WorkWork, launch Claude Code and write tickets.
- **Drive for Desktop must be running** for the SHULL Science copy. The badge says so when it isn't.
- **A school PC policy** could block the Claude desktop app or Claude Code. Your checklist will show this on Tuesday.
