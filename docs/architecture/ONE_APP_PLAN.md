# One app: evaluation and plan

Status: **approved by Matt on 2026-12-22: build the one app.** The overnight fixes were approved too (File Butler 0.8.9 and the Content Factory update). The print pack is **not** the first feature; which one is comes from Matt. Stages 1 and 2 and the one home in SHULL Science were approved for release the same day; a new name and look are coming from Matt's work with Codex. Written 2026-12-22 after reading the code of both apps, running them, and taking about 140 screenshots. Nothing here changes WorkWork or Design-Armoury.

## 1. The answer

Combine them. One window, six places, and File Butler running quietly behind it. The person using it should never have to think about which of two apps does what.

- **The window is Content Factory.** It already reaches both PCs without an installer, has the phone mode, dictation, Google Calendar and the terminal. Moving that into File Butler's own window would lose all of it.
- **File Butler becomes the engine.** It already starts with Windows, sits in the tray, keeps running when its window closes, and holds every safety rule about files. It keeps doing the filing, versions, backup and sync. Its screens appear inside the one window.
- **The old File Butler window stays available from the tray** until Matt says it can go, and for days without internet.

### What was tested
A prototype joined the two for real: the page started the File Butler engine, showed File Butler's own screens in a Files tab, made a document, had it checked, approved it and filed it to the PC and SHULL Science. No File Butler command was rewritten: the engine passes each request through the same permission list its own window uses. 20 different commands were used, a request took about a fifth of a millisecond, and there were no page errors. The code is in `one-app/prototype.patch` and `one-app/prototype-client.mjs`.

### What was not tested
- **The two apps joined on Windows.** The prototype ran on Linux with a Unix socket. The Windows connection now exists on its own (`crates/engine-link`, a named pipe) and its tests pass on a Windows build machine: a program without a console, requests and events in both directions at once, long messages, closing and reopening the window, a stuck window, and access for the signed-in user only. File Butler and Content Factory don't use it yet. Joining them is the first thing to test on Matt's PC.
- The folder picker, dragging files in from Explorer, and image previews inside the one window.
- Jobs run by the engine instead of the window (stage 3).

If it doesn't work on Matt's PC, the fallback is the folder of small files the two apps already use to talk. It is slower and it works today.

### Rejected
- **Keep two apps.** Most File Butler 0.8 releases repaired the gap between the apps or between the PCs. That cost continues for as long as there are two.
- **Put Content Factory inside File Butler's window.** Loses the phone, dictation, Calendar and updates without an installer (see ADR-0022).

## 2. What is good and stays

- Files are safe: nothing is overwritten or deleted, every copy is read back and compared, versions are kept, and moves can be undone.
- Names, folders and course facts come from WorkWork, read live, by WorkWork's own code.
- The Queue shows who is working and how far they are. Every job gets a finish check before it is handed over.
- Review puts the student copy beside the key, with eight automatic checks.
- Planner: scan a week, talk to plan, Google Calendar, both PCs and the phone.
- Search looks inside documents. The PC and Drive check finds what is missing on either side.
- One look across both apps, in dark and light.

## 3. What is bad, and the fix

| Problem | Why it hurts | Fix |
|---|---|---|
| Two apps | Two windows, two Settings, two update methods, 17 tabs. Filing stops when File Butler is closed. | One app, stages 1 and 2 |
| A job dies with the window | Closing it kills the run. Phone jobs wait until the PC's window is open. | "Hide and keep working" (done on the branch); the engine runs jobs in stage 3 |
| Silent waiting | Claude Code could sit at a question with no alert. | Windows alerts, a tray icon and a mark on the Queue (done on the branch) |
| No starting point | Neither app opened on what needs doing. | Today screen (done on the branch) |
| Three Google Drive ideas | SHULL Science, the home and school link folder, and the backup. One document can be in as many as six places. | Section 7 |
| The plan and the documents don't meet | A lesson didn't say which documents it still needs, or pass its topic on. | Today and "Make it" (done on the branch); attaching the filed document to the lesson is stage 4 |
| No print step | The last step before class is by hand. | Print pack, stage 4 |
| Review and Unit map are per PC | A decision at school isn't seen at home. | Sync them like the Planner, stage 2 |
| Old built-in rules | The build checks, and File Butler when it can't read WorkWork, used WorkWork as it was on 2026-12-09, 152 commits ago. | Rebuilt from today's WorkWork, with a second check against its newest main on every push, and daily once merged (done on the branch) |

## 4. Fixed overnight (development branch)

1. **Unit 0 crashed Create in all three courses** as soon as a template was chosen. It is still broken in the installed app. A new test opens every unit of every course with every template.
2. **Two sections had titles thousands of characters long.** Chemistry 15.6 and Geology 10.6 swallowed the rest of their course file, and Chemistry 1.5 and Physics 10.6 swallowed a note. File Butler names a new section folder after the title, so on a PC without the folder, the first file for one of those sections could fail or land in a badly named one. Google Drive already has all four folders with the right names, so nothing needs repair. Fixed once, in the rule-pack builder both apps use, with a test over every section.
3. **Alerts:** a job finished, stopped or needs an answer; a tray icon; "Hide and keep working".
4. **Today:** what is waiting, what the next two teaching days need, one button that makes everything missing, and what is due in two weeks.
5. **"Make it" from a lesson** carries the topic and the I can statement.
6. **Font and text check** inside every Word, PowerPoint and PDF file, with one automatic send-back, and standing notes: a note written in Review can apply to every new document of that type.
7. **Clearer screens:** one status in Review, "Finished" no longer looks like the next step while a job runs, Library search, Settings spacing, whole file names in File Butler, and a status bar that no longer says "All systems operational" beside "Google Drive: not set up".

## 5. Six places

| Place | Holds | Replaces |
|---|---|---|
| **Today** | Waiting on you, the next two teaching days, due soon | new |
| **Plan** | Week and month, Unit map, Curriculum board | Planner, Unit map, Curriculum |
| **Make** | Pick and generate, with the queue beside it | Create, Queue |
| **Review** | One decision: approve and save, or send back with a note | Review, Ready |
| **Files** | The library, Inbox, SHULL Science, filing rules, versions, duplicates | Library, Files, Inbox, Revisions |
| **Settings** | One page for both, with backup, activity, rules and updates | both Settings, both Rules, Backup, Activity |

## 6. Stages

Each stage leaves a working app, so the work can stop after any of them.

### Stage 0: ship what is ready
Merge the overnight work, update Content Factory, release File Butler 0.8.9.
**Done when:** Unit 0 makes a document on Matt's PC, and an alert appears when it finishes.

### Stage 1: one window
- Engine: `crates/engine-link` wired into File Butler as `file-butler.exe --bridge`, with a version number, a short list of allowed commands, and the current permission list behind it.
- Page: a Files tab showing File Butler's screens; the engine is started if it isn't running; one clear message if it isn't installed or is too old.
- Native folder picker, Explorer drag-in and previews checked one by one.
- **Done when:** a day's work on Matt's PC needs only one window, and closing it doesn't stop filing.

### Stage 2: six places
- Merge Review with Ready, Library with Files, and both Settings. Sync review decisions and the Unit map.
- One status line in plain words. One "Is everything working?" check with a repair button for each problem.
- **Done when:** the six places above are all there is, and every old screen has a home.
- *On the development branch, 2026-12-22 (ADR-0028):* the side menu, one search, one status line, the check when the window opens, the new colours. Still open: syncing review decisions and the Unit map between PCs.

### Stage 3: the engine runs the jobs
- The engine runs Claude Code in a hidden terminal. The window shows it live and can close and reopen without touching the run.
- **Tonight's queue:** choose what to make, leave the PC on and awake, and review it in the morning. If the Claude limit is reached, the rest waits for the reset.
- Unattended runs need Matt's decision on what Claude Code may do without asking. ADR-0022 left this for later on purpose; it gets its own ADR. The subscription-only rule stays.
- **Done when:** a job started before the window closes is finished and checked when it opens again, and a phone job runs with the window closed.

### Stage 4: the lifeline features
Section 8, in order.

## 7. One Google Drive story

**SHULL Science in Google Drive is the one place teaching documents are kept, and both PCs open that same folder** (ADR-0029, Matt, 2026-12-22). Save writes a document there once. Nothing has to be matched between the PCs, so the link folder and the backup go away for teaching documents. The check when the app opens says whether Google Drive is open, whether anything waits, whether new documents have reached Google and whether every unit has its folders.

Released in File Butler 0.9.0, on Matt's yes of 2026-12-22. Each PC moves over once, from one screen that lists what only that PC has. Nothing on the PC is moved or deleted. It hasn't been tried on a real PC with Google Drive for desktop yet, so one PC goes first. WorkWork's Drive standard says the same since SHULL-CHG-0203.

## 8. Features, in order of what they save

| # | Feature | What it does | Needs |
|---|---|---|---|
| 1 | **Print pack** | One press for tomorrow: every class's pages in one greyscale-checked PDF, a cover sheet with copy counts, and keys in a separate file | Class sizes, once |
| 2 | **Tonight's queue** | Makes everything the next two weeks still need while Matt sleeps | Stage 3 |
| 3 | **I'm out today** | A sub folder: the plan in plain steps, the pages, the counts and the keys | A sub plan template approved in WorkWork |
| 4 | **How did it go?** | One tap after class: went well, ran long, confusing part. It goes into the next revision and next year's plan | nothing |
| 5 | **The filed document attaches to its lesson** | The Planner always opens the right file | nothing |
| 6 | **Reteach** | Type how many missed each question, with no student names. It finds the weak skill and makes a short practice set for it | nothing |
| 7 | **Absent student** | The day's pages in one PDF to hand over or post | feature 5 |
| 8 | **Phone review** | Read a finished document on the phone, approve it or send it back | stage 2 |
| 9 | **Pacing** | Where each class is against the calendar, and what to trim | nothing |
| 10 | **Standards coverage** | Which Ohio standards are taught, tested or missing | An approved standards list in WorkWork |

Student names and records stay out of all of it.

## 9. Four days

| Day | Build | Needed from Matt |
|---|---|---|
| **1, Tue Dec 22** | Stage 0. File Butler and Content Factory joined through the Windows connection, with a test build. | Yes to merge and release. Install the update, run the cleanup script. |
| **2, Wed Dec 23** | Stage 1: Files inside the one window. | One short test on Matt's PC |
| **3, Thu Dec 24** | Stage 2: six places, one Settings. The first feature Matt picks. | Look at the new layout |
| **4, Fri Dec 25** | Stage 3 started: the engine runs a job with the window closed. "How did it go?" and attached documents. | nothing |
| After the reset | Finish stage 3, tonight's queue, the Drive step, features 3 and 6 to 10. | Decisions named above |

Days 2 to 4 depend on the Windows test on day 2. If it fails, stage 1 uses the fallback in section 1, and stages 2 to 4 don't change.

## 10. Nitpicks

| Where | What | State |
|---|---|---|
| Create | Template gallery comes first; course, unit and notes are far down; some descriptions are in developer language | stage 2 |
| Review | Too many overlapping choices (Approve, Approve & Save, Ready for class, File, Send back, Needs revision) | stage 2 |
| Review | "Approved" and "Needs review" at once | fixed on the branch |
| Queue | "Finished" is the big green button while a job is still running | fixed on the branch |
| Queue | "Saving the last touches" stayed up while a job waited at a question | fixed on the branch |
| Queue | The failed-run message is hard to read | stage 2 |
| Library | Search box tiny and unstyled | fixed on the branch |
| Library | Its course buttons can disagree with the sidebar | stage 2 |
| All tabs | The course list shows where it does nothing (Planner, Queue, Rules, Settings) | stage 2 |
| Small windows | Unlabelled icons, and the course list takes the top third | stage 2 |
| Unit map | Cut off on the right | stage 2 |
| Unit map | Said the Planner wasn't built yet | fixed on the branch |
| Status bars | Version codes instead of plain words | stage 2 |
| File Butler list | Names cut off beside a wide date | fixed on the branch |
| File Butler | "All systems operational" with Drive not set up | fixed on the branch |
| File Butler | "Make it again in Content Factory" with no button | stage 1 |
| File Butler Settings | Asks for 0.9 and 0.6 confidence numbers | stage 2 |
| File Butler Backup | A raw folder path box, and Google sign-in asking for client IDs | stage 2 |
| Search | Says "Nothing found" while it is still reading documents | stage 1 |
| Messages | Pop-up messages cover buttons | stage 2 |
| Phone | Shows "Install on this computer" | stage 2 |

## 11. Rules that don't change
- WorkWork decides curriculum, names and folders. Design-Armoury decides the look. Neither is edited without Matt's approval.
- Nothing is overwritten or permanently deleted. Moves can be undone.
- Claude Code runs on Matt's subscription only.
- Updates and releases go out only on Matt's yes. Once out, they install by themselves when Fenix opens (Matt, 2026-12-23; ADR-0020).

## 12. Decisions for Matt
1. Go ahead with one app, as described in sections 1 and 6?
2. Merge the overnight fixes, update Content Factory and release File Butler 0.8.9?
3. Print pack first, or a different feature from section 8? *Answered 2026-12-22: not the print pack first. Which one is still open.*
