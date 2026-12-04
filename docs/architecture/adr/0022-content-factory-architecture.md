# ADR-0022: Content Factory architecture: artifact desktop app, Claude Code, job tickets

**Status:** Accepted · 2026-12-03. Matt: "Yes, for number one, I approve. Variants are okay. Keep the variants, A, B versions. Make sure you keep all versions and the keys." Spec: `docs/architecture/CONTENT_FACTORY_PLAN.md`, draft 2.

## Context
WorkWork already has a generator: the SHULL OS app (`WorkWork/app`, `WorkWork/desktop`, Electron). It calls the Anthropic Messages API with an API key and pays per call from API credits, and only its worksheet builder is wired to a button. Matt wants generation on his **Claude subscription**, with no API key, using WorkWork's real agents, skills and builders, and wants the results filed by File Butler without guessing.

## Decision

### 1. Form: an artifact installed as a desktop app
Content Factory is one artifact page (`apps/content-factory/`) that declares the `desktop` capability and lists `"full-access"` and `"notifications"` in its `claude-artifacts-manifest` tag. Matt installs it with **Install as app** from the Claude desktop app. In the installed window it uses:

| Need | Desktop API |
|---|---|
| Read the WorkWork clone, write tickets, read receipts | `desktop.fs` |
| Run Claude Code visibly, answer its questions | `desktop.pty` (a real terminal, drawn in the page) |
| `git pull`, `git rev-parse`, find `claude`, Python, LibreOffice | `desktop.childProcess.exec` |
| Open a finished PDF or its folder | `desktop.shell.openPath` / `showItemInFolder` |
| "Job finished" when the window is in the background | `desktop.notification` |
| Progress and lesson plans shared by home and work | the artifact `db` capability |
| Talk to plan (lesson planner) | the `dictation` capability, with Windows voice typing (Win+H) as the fallback |

There's no installer, no code signing and no Smart App Control prompt; a new published version reaches both PCs the next time the app opens. Outside the installed window (a browser, the phone) the page still opens: the planner and the unit map work from `db`, and Create shows **Install as app** instead of Generate.

### 2. Who makes the documents: Claude Code in the WorkWork clone
- Each job runs `claude` in the pty with the WorkWork clone as its working folder, so WorkWork's own `CLAUDE.md`, agents, skills, hooks and builders apply. The prompt **starts at the Overseer** (WorkWork CLAUDE.md §6, SHULL-CHG-0024) and **points** to rules; it never pastes a rule in.
- **Subscription only.** The process is started with `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CODE_USE_BEDROCK/VERTEX` removed from its environment, so Claude Code can only use the signed-in subscription and never bills an API account by accident. Setup checks `claude` is signed in.
- The model is the one chosen in Settings from what Claude Code reports; no model name is written into the app.
- **One job at a time**, queued. The Claude Code session ID is recorded so **Resume** can use `claude --resume <id>` after the app closes mid-job.
- Before each job: `git pull --ff-only` in the clone; the resulting commit goes on the ticket. Offline, the last commit is used and the ticket says `"pulled": false`.

### 3. Curriculum and names are WorkWork's own code, run in the page
Content Factory reads `app/curriculum.mjs` and `templates/shull_name.cjs` **from the clone** and runs them in the page: the file text is loaded with `desktop.fs`, the one `node:module` import is replaced by a small shim that evaluates `shull_name.cjs` as CommonJS, and the module is imported from a `blob:` URL. So the unit list, short titles and every expected file name come from the same functions WorkWork's builders use, at the clone's commit, without needing Node.js on the PC. No parser or naming rule is written in Content Factory. If the clone is missing, Create is unavailable and Setup says why; there's no built-in fallback, because generation can't run without the clone anyway.

### 4. Talking to File Butler: the job folder and `shull.generation/1`
Contract: `packages/generation-schema/` (JSON Schema, examples, checks, tests in CI).

```
Documents\Shull\Content Factory Outbox\          (local to each PC; never inside Drive or the library)
├── library-index.json      written by File Butler: what exists (resource, variant, path, revision)
└── <jobId>\
    ├── job.json            the ticket       written once by Content Factory, before Claude Code starts
    ├── prompt.md           the prompt       written by Content Factory; File Butler never reads it
    ├── <outputs>           the documents    saved here by Claude Code, under the ticket's names
    ├── finished.json       run has ended    written by Content Factory when the claude process exits
    └── receipt.json        what happened    written only by File Butler
```

- **One writer per file.** Every JSON file is written atomically (temporary file, then rename). Nobody edits another app's file.
- **The ticket is immutable.** `finished.json` and every receipt carry the ticket's SHA-256; a changed ticket is refused.
- **File Butler matches nothing until `finished.json` exists**, so a half-written document is never filed. Cancelled and failed runs still get a receipt listing any finished files.
- **The ticket carries no routing.** Where a document goes is File Butler's decision, from WorkWork's Drive layout (ADR-0012), so the folder rule stays in one place.
- **No notes or contents in the ticket or receipt.** Paths, names, codes and fingerprints only (ADR-0007). Matt's notes live in `prompt.md` on that PC, and in the synced job record so the other PC can show them.
- **Intents** (`new`, `revision`, `companion`, `variant`) map onto File Butler's identity model (ADR-0004):

| Intent | Resource ID | What File Butler does on File |
|---|---|---|
| `new` | new | New resource; all outputs (student, key, A/B, Modified, Challenge, docx and PDF) are its variants and formats |
| `revision` | **kept** | New revision of the same resource's variants. Refused as a conflict if the resource's current revision isn't the one the job started from |
| `variant` | **kept** | Adds new variants (a Modified form, a version C) to the existing resource |
| `companion` | new | New resource, linked to the parent with a `companion-of` relationship |

  **Correction to the plan, confirmed by Matt 2026-12-03 ("Variants are okay"):** plan §5 says variants get new linked IDs. ADR-0004, which File Butler already implements, makes keys, versions and modified forms **variants inside one resource**, never separate resources. This ADR follows ADR-0004 (a Modified form of the 1.2 Practice Set keeps the 1.2 Practice Set's ID). Only companions, which are different documents, get new IDs.

**As built: intake (playbook A3, 2026-12-03).** `crates/ingest/src/jobs.rs`.
- The outbox is watched by the same background watcher as the watched folders, but it is stored in its own table (`generation_outbox`, migration 0006), not as a new `watched_folders` kind: that column's CHECK constraint can't be widened without rebuilding the table, which would touch every Inbox item. A teaching profile takes `Documents\Shull\Content Factory Outbox` once the folder exists, unless another profile watches it.
- Tickets and finished markers are checked against the schema files in `packages/generation-schema/schema/` themselves (embedded, validated with the `jsonschema` crate), so the contract has one home.
- Beyond the schema: the type must be in NAMING.md, every section in the course's DECISIONS.md and in the ticket's unit (rules in use, live or built-in), and each expected name must read back, with the WorkWork-name reader, as its own line's course letter, section or unit, type, key and version. A short title that changed since the ticket was written is not a mismatch.
- States: `rejected` (bad ticket, changed ticket, unknown section or type, name disagreeing with its line, unknown existing resource), `waiting` (no `finished.json`), `mismatch` (missing required output, empty file, unexpected file), `ready`. Unexpected files go to the Inbox once, pointing at the file where it is in the job folder; intake never moves, renames, deletes or edits anything there.
- `receipt.json` is rewritten (temporary file, then rename) only when what it says changes, so its own write doesn't loop. Jobs are read when they change and whenever the watcher starts, so jobs that arrived while File Butler was closed are read on start. A revision-conflict check is left to the File command (A4), where it matters.

**Addendum, 2026-12-04 (playbook C6): the File request.** File Butler files only from a button in its own window (`job_cmds.rs`); nothing outside it can ask. Content Factory's File button therefore writes `file-request.json` into the job folder (`schema/file-request.schema.json`): the job, the ticket's SHA-256 and a new `requestId` per press. It is a request, never a command: File Butler 0.7.1 and later runs the same File command it runs for its own button, only for a job whose receipt is `ready` (or `failed` / `partly-filed`, for Try again) and whose ticket still matches, acts once per `requestId`, and records it as the receipt's `fileRequestId` (optional, added to the receipt schema). Until a receipt names File Butler 0.7.1 or later, Content Factory does not write the file at all, because 0.7.0 would list an unknown `file-request.json` as an unexpected file and mark the job a mismatch; the button says so and points to File Butler's own File button. A second press renames the first request to `.file-request-<requestId>.json` (kept, ignored by intake) and writes a new one. `file-request.json` joins the reserved names that intake ignores (with `job.json`, `finished.json`, `receipt.json`, `prompt.md`). The File Butler side is playbook step A5 (Opus). Built in File Butler 0.7.1 (`crates/ingest/src/jobs/request.rs`): the request is read wherever the job folder is read, so one left while File Butler was closed is acted on at the next start. A request it can't act on (unreadable, another job, a changed ticket, a job that isn't ready or is already filed) files nothing; the receipt still records its `fileRequestId` and gives the reason as a `file-request` problem (a code added to the receipt schema), shown while the job stays in that state. A job being filed at that moment leaves the request waiting.

### 5. Statuses and sync
Job records, review statuses, the unit map and lesson plans live in the artifact's `db`, synced by Claude between home and work. Filing, versions and backups stay in File Butler on each PC. Content Factory never reads or writes File Butler's database; it reads `receipt.json` and `library-index.json` only.

### 6. Content Factory never uploads, files or deletes
It never writes to Google Drive or the library. Generated documents stay in their job folder until Matt presses **File** (ADR-0023). Clearing old job folders, when added, moves them to the Recycle Bin (`shell.trashItem`) after one press of a button that says so; never `fs.rm`.

## Alternatives considered
- **Extend WorkWork's SHULL OS app.** Rejected: it's built on the Messages API and per-call credits, and changing it is WorkWork's decision. It stays as it is.
- **A Tauri app like File Butler, calling `claude` from Rust.** Rejected: an installer, signing and Smart App Control again, for no gain; the artifact API already has a pty, files and processes.
- **Claude Code in headless mode (`claude -p`) in the background.** Rejected for v1: Matt wants to watch and answer questions, and WorkWork's Overseer asks one question when scope is unclear. Kept as a possible later "unattended" option.
- **Content Factory decides the destination folder.** Rejected: that would be a second copy of the Drive layout rules.

## Consequences
- Needs the Claude desktop app signed in and online, with desktop apps allowed for Matt's account. Usage counts against his plan's limits.
- The first run asks for full access. A school PC policy could block it; the work-PC checklist will show this.
- Closing the window stops a running job; Resume covers it.
- WorkWork needs one change so its Librarian doesn't also shelve Content Factory jobs: `docs/architecture/workwork-proposals/01-content-factory-jobs-filing.md` (submitted to WorkWork as **SHULL-CHG-0149**, PENDING).
