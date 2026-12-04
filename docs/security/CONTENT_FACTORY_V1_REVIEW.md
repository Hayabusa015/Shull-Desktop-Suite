# Content Factory v1 review (playbook C9)

Date: 2026-12-04. Scope: `apps/content-factory/src` as published to the artifact (C2–C8, plus the hang protection merged from the live copy), and the File Butler side it depends on (`crates/ingest/src/jobs`, A3–A5). Method: reading every place Content Factory writes, renames, copies or runs something, against the threat model below; then checking each requirement of `CONTENT_FACTORY_PLAN.md` against the code and its tests. Fixes carry tests that fail on the old code.

## Threat model

| Threat | Why it matters here |
|---|---|
| A filed document is changed in place | The library and `SHULL Science/` are Matt's finished work. Only File Butler may write there, and only as a new version. |
| A job file is half-written or written twice | File Butler acts on what is in the job folder; a torn or duplicated ticket could file the wrong thing. |
| Two jobs run at once in the WorkWork clone | Plan §2: one at a time. Two Claude Code sessions in one clone can step on each other's work. |
| WorkWork's rules change under a running job | The ticket records the commit a job was made against; it has to stay true. |
| Code from somewhere unexpected runs with full access | The installed app can read and write files and run programs without asking again. |
| The app hangs and looks broken | A check or read that never answers leaves a blank screen with no reason. |

## Findings

| # | Area | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | Revision mode (C7) | The revision prompt pointed Claude Code at the filed originals. One approved write (a Python script, a "save as") could overwrite a filed document in the library in place, outside File Butler's versioning. | High (data safety) | **Fixed.** Before a revision starts, its files are copied into `<job>/current/`, and the prompt names only those copies. It says the originals are never opened, changed or replaced. File Butler ignores sub-folders. Every source file is checked before anything is written, so a missing one leaves no half-made job. Tests: runner "a revision's starting files are copied into current/…", shell "Library and Revision mode" (original untouched; its path is not in the prompt), revise "the prompt names…". |
| 2 | Revision mode (C7) | The library index's paths are relative to File Butler's library folder (`libraryRoot`), and Content Factory used them as they were. On a real PC, Claude Code would not have found the document it was asked to revise. The test fixture had the same relative paths, so this didn't show up in tests. | High (broken feature) | **Fixed.** `loadLibrary` keeps `libraryRoot`, the copies are taken from `libraryRoot` + path, and Revise says why it can't start if the index has no root. The shell test now uses a real library folder. |
| 3 | Queue (C5) | `kick()` could start a second job while the first was still being set up. It awaits the queue save, and the run only exists after that. Two quick Generates, or Generate during an unpause, would open two terminals running Claude Code in the same clone. | Medium | **Fixed.** A start in progress counts as running. Test: control "two Generates at once still run one job at a time": it fails on the old code (two terminals) and passes now. |
| 4 | Settings → Update | Update ran `git pull` even while a job was running on the clone. That changed the rules mid-job and made the ticket's recorded commit untrue. Generate already refused this; Update didn't. | Medium | **Fixed.** Update says a job is running and does nothing until it ends. |
| 5 | Generate | Generate pulled any clone, while Update pulls only a clone of `Hayabusa015/WorkWork` (`canPull`). Content Factory runs WorkWork's `curriculum.mjs` with full access, so pulling an unknown origin would run code from it. | Low | **Fixed.** Generate pulls only when `canPull`. Otherwise the ticket records `pulled: false`, and the terminal says the job runs on the copy on this computer. |
| 6 | Paused queue | A job queued while paused is made against commit A. If a later Generate pulls, the job runs on commit B, but its ticket (fingerprinted, so it can't be changed) still says A. | Low | **Fixed (made visible).** When a job starts, the terminal says "WorkWork has moved on since this job was made (A → B); it runs on B." |
| 7 | Job folder writes | `job.json`, `prompt.md`, `finished.json`, `file-request.json` and settings are written to a dot-named temp file and renamed into place. A job folder that already exists is refused. Nothing in `src/` deletes a file: retries set the old marker aside as `.finished-attempt-N.json`, and File presses keep the old request as `.file-request-<id>.json`. | — | No change. Tests: runner "never written twice", "nothing deleted", review "File request". |
| 8 | Filing | Content Factory never writes to the library, `SHULL Science/` or Google Drive. Its prompts tell Claude Code not to file, move or rename anything. File Butler acts on a File request once per request ID, only for the ticket as it is now, and only from Ready, Failed or Partly filed (A5). | — | No change. Tests: `crates/ingest/src/jobs/request_tests.rs` (six, each checks nothing in SHULL Science was lost). |
| 9 | Commands | `exec` runs fixed commands (`git`, `--version` checks). The paths in them are quoted with `quote()`, and the clone URL is a constant. The Claude Code line is quoted for PowerShell and POSIX (`shellQuote`), and the session ID is a UUID. Claude Code runs in its default permission mode, so Matt answers its prompts in the terminal. No `--dangerously-skip-permissions`. | — | No change. |
| 10 | WorkWork code in the app | `curriculum.mjs` and `shull_name.cjs` from the clone run in the page with the app's full access. `pointNodeModule` refuses any import other than `node:module`, but it cannot stop the code from reaching page globals. | Accepted | This is the same trust as running Claude Code in that clone. Finding 5 keeps it to Matt's own repository. |
| 11 | Hangs | The setup checks, WorkWork reads (15 s) and the course-tree read (45 s) are time-limited. A startup failure shows "Startup stopped: …", and an empty course tree always says why (`whyNoPack`). These came from the live copy and are now in git (b17bb14). | — | No change. |

## Against the plan

| Plan | Requirement | State | Evidence or gap |
|---|---|---|---|
| §1, §3 | Never invents curriculum; reads `DECISIONS.md` live with WorkWork's own parser; no stored copy | Met | `workwork.mjs` `loadCourses`; workwork tests against the real clone. One todo test remains: WorkWork's parser skips "section codes, N taught" headings (the WorkWork fix is waiting for Matt). |
| §1, §6 | Never uploads to Drive; only File Butler files | Met | Finding 8 |
| §2 | One job at a time, in a queue | Met (after fix 3) | control tests |
| §2, §8 | Progress synced with the Claude account across PCs | **Not met** | Review decisions and progress are kept on each PC only. Syncing needs the artifact `db` capability and is waiting for Matt's decision. |
| §4 | Guided setup: Claude Code, WorkWork clone, outbox, Python, LibreOffice | Met | setup tests. C1 stays unticked until Matt confirms it on both PCs. |
| §5 | Template gallery, unit and section picker, notes, per-template options, preview with WorkWork names | Met | C2–C4 tests; names come from `documentName` |
| §5 | Revision mode with the ten objectives; same resource ID | Met (after fixes 1, 2) | "Make a companion worksheet" is shown but switched off: WorkWork has no rule for which type goes with which. |
| §6 | Ticket before Claude Code starts; outputs in the job folder; receipts | Met | runner and control tests |
| §6a | File button; badge shows only what File Butler confirmed; Try again | Met | review tests; A5 request handling. Unproven on a real PC until A5 runs end to end. |
| §7 | Prompt points at the rules and starts at the Overseer | Met | job and revise tests |
| §7 | `git pull --ff-only` before each job; commit recorded; offline uses the last copy | Met (after fixes 4–6) | — |
| §7 | Model chosen in Settings from what Claude Code reports | **Not met** | Claude Code uses its own model setting, and no model is named on the command line. That honours "no model name hard-coded", but there's no picker in Settings. Proposed for later; Matt to decide whether he wants it. |
| §7 | Pause, Cancel, Retry; Interrupted → Resume or Start again; copy-prompt fallback | Met | control tests |
| §8 | Automatic checks: files, formats, names, key, ticket match, opens, page budget | Met | review tests |
| §8 | "WorkWork's own audit scripts pass" as an automatic check | Partly | The prompt makes `audit-deliverable` part of "done", but Content Factory doesn't run the audit scripts itself. |
| §8 | Statuses: Not started … Ready for class | Partly | "Planned" arrives with the planner (D), and "Archived" isn't built. |
| §8 | Unit map, course and unit progress, what's missing | Met | C8. "Next two weeks" waits for the planner's pacing dates and says so in the app. |
| §9 | Suite shell, tabs, sidebar rings, status bar, course accents, light and dark | Met | shell screenshots. "Section tiles with thumbnails of what exists" shows counts and roles, not page thumbnails. |

## What is left

1. **Done when (playbook):** Matt uses Content Factory for one real job on his PC: Generate, File, and one revision. That also proves A5, C5, C6 and C7.
2. Matt to decide:
   - cross-PC sync (`db` capability)
   - a model picker in Settings
   - running WorkWork's audit scripts as an automatic check
3. The WorkWork parser fix for the todo test, which needs Matt's approval.
