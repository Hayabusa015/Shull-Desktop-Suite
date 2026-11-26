# Shull File Butler: Phase 0 audit and architecture plan

**Status:** DRAFT for review. Nothing past Phase 0 gets built until this plan is approved.
**Date:** 2026-11-26
**Scope:** Shull Desktop Suite monorepo. Only File Butler gets built. Repo Command and Content Factory get interfaces only.

Companion documents:

| Document | Contents |
|---|---|
| `adr/0001` to `adr/0010` | One architecture decision per file |
| `DATA_MODEL.md` | The SQLite schema, migration policy, integrity and recovery |
| `../testing/ACCEPTANCE_MATRIX.md` | The 18 acceptance tests: which phase covers each one and how it's proven |

---

## 1. Repository audit

### 1.1 What each repository is

| Repository | What it actually is | Authority for File Butler |
|---|---|---|
| **WorkWork** (`SHULL OS`) | Governance-controlled teaching system: standards, course decision files, brand tokens, Drive layout rules, agents and skills, plus an existing **Electron desktop app** (`desktop/`, `app/`) with an NSIS installer and a GitHub Actions Windows build. | **Authoritative** for naming, document codes, course and unit structure, Drive layout, brand values and fonts. |
| **Design-Armoury** | A Claude Code plugin with a build process (Quartermaster, Draftsman, Smith, Inspector), a catalog of 16 vetted UI libraries and a design-taste vault (`vault/Philosophy.md`). It holds **no colour values or tokens**. | **Authoritative** for design process, taste defaults and library choice. Brand *values* come from WorkWork `brand/tokens.json`. |
| **ClassOS** | React 18 / Vite / Tailwind classroom portal running on mock data (Mole Dollars, help desk, materials library). No backend. | Reference only. Nothing in it is authoritative. |

### 1.2 WorkWork facts File Butler must obey (read from the source; never copied into Butler)

| Fact | Lives in | What Butler does with it |
|---|---|---|
| Filename grammar: `[S.S] [Type] [Version] [Key] - [Topic].[ext]`, `Unit [X] ...`, `Reference - [Topic].pdf` | `standards/NAMING.md` §2, implemented in `templates/shull_name.cjs` and `templates/_shull_name.py` | Naming engine. ADR-0002 covers how it's consumed without duplication. |
| Fixed Type list (`Slides`, `Guided_Notes`, `Practice_Set`, `Quiz`, `Test`, `Lab`, `Study_Guide`, `Reference`, `Key`, `Rubric`, `Activity`, `Organizer`, `Roadmap`, `Reading`) | `standards/NAMING.md` §2 | The vocabulary for classification. The UI categories are groupings over it (§2, C4). |
| Short titles (max 20 characters). **No row means no topic.** Never shorten a title automatically. | `courses/<course>/DECISIONS.md` "Short titles" table | Butler never invents a topic. Geology has one row today, so most Geology names will be `2.3 Lab.pdf`. That's correct behaviour. |
| Unit and section maps (Chemistry U0–U15, Physics U0–U10 with 47 sections, Geology U1–U10 with 54 sections) | `courses/<course>/DECISIONS.md` curriculum map, parsed by `app/curriculum.mjs` | A code is valid only if it's in the decisions file (CLAUDE.md §3). Butler rejects or queues anything else. |
| Folder tree, `Unit ## - Name`, `Section ##.# - Name`, hyphen-minus only, and the new-layout vs legacy-layout **layout test** | `standards/DRIVE_ARCHITECTURE.md` §1–§2 | The teaching profile's local library mirrors this grammar, so a path maps one-to-one onto the Drive tree. |
| Images aren't course documents: lowercase `[course]_u##_s##.#_[subject].png`, stored in `_Brand/Image Library/` | `standards/NAMING.md` §3 | The Images category routes there, not into a unit folder. |
| A Drive move uses `update_file` with `parentId` and **keeps the file ID**. Never copy and trash. | `config/drive.json` `operations.move` | Provider B rule (ADR-0005). |
| Drive access was already narrowed to the `drive.file` scope once (SHULL-CHG-0026) | `governance/proposals/SHULL-CHG-0026*` | A precedent for Provider B's minimum scope. |
| Log every Drive operation **before** it happens (ID, prior name, prior parent) | `standards/NAMING.md` §5, `reports/drive-operations/` | The same intent-before-act journal is used for local transactions (ADR-0006). |
| Course colours: Chemistry **Energy Orange + Ice Blue**, Physics **Quantum Gold + Deep Purple**, Geology **Terra Teal + Rust Orange**. Text uses each course's `*Deep` variant. | `brand/tokens.json` (the only file where a hex value is written) | Generated into the design-system package at build time, the same way `scripts/build_app_css.py` does for SHULL OS. |
| Typography: Trade Gothic Next, falling back to Archivo / Archivo Narrow (OFL, bundled) | `brand/tokens.json`, `brand/fonts/` | Butler bundles Archivo. Trade Gothic is licensed and isn't redistributed. |
| SHULL OS app identity colour: Signal Green, screen only (SHULL-CHG-0024) | `brand/tokens.json` `identity.signal` | Butler's own accent is an **open question** (Q4). |

### 1.3 What can be reused

| Asset | Where | How Butler reuses it |
|---|---|---|
| Naming grammar plus pinned examples | `templates/shull_name.cjs`, `_shull_name.py` and their tests | Ported to Rust and pinned to the **same** worked examples (ADR-0002) |
| Curriculum parser | `app/curriculum.mjs` (`parseCurriculum`, `knownSections`, `shortTitle`) | Its logic becomes the rule-pack compiler (ADR-0002) |
| Token-to-CSS generator pattern and drift check | `scripts/build_app_css.py --check` | The same approach for `packages/design-system`, which has no hand-typed hexes |
| Archivo font files and licence | `brand/fonts/` | Bundled with the app |
| Per-user installer that needs no admin rights | root `package.json` `build.nsis` (`perMachine: false`, `allowElevation: false`) | Tauri NSIS `installMode: currentUser`. This matters on school-managed machines. |
| Windows CI build and release with hash-checked updates | `.github/workflows/windows-installer.yml`, electron-updater SHA-512 | Template for Butler's release workflow and the Tauri signed updater |
| Drive operating lessons (move keeps ID, `drive.file` scope, verify by `parentId`) | `config/drive.json` | Provider B design |
| PDF text extraction with pdf.js | ClassOS `src/utils/fileText.js` | The idea carries over; the Rust side uses `pdfium`/`lopdf` for background extraction |
| Collapsible icon-rail sidebar, dark-first, one accent per screen, restrained motion for calm tools | Design-Armoury `vault/Philosophy.md`, `vault/Loved/collapsible-icon-rail-sidebar.md` | Shell layout and motion budget (ADR-0010) |
| React Aria, Lucide, Fluent UI, Motion (all licence-checked) | Design-Armoury `catalog/` | Component and icon choice (ADR-0010) |

**Not reused:** ClassOS's palette (cyan / emerald / amber). It contradicts `brand/tokens.json` (C3).

---

## 2. Conflicts found: decide before building

Precedence follows WorkWork `CLAUDE.md` §2. Where the brief and WorkWork disagree on a course or brand fact, WorkWork wins and the brief's item is reported here. It isn't silently obeyed and it isn't silently ignored.

| # | Severity | The brief says | WorkWork says | Proposed resolution |
|---|---|---|---|---|
| **C1** | High | Chemistry is **Lab Lime** | Lab Lime was **retired by SHULL-CHG-0054**. Chemistry is Energy Orange + Ice Blue. | Butler takes colours from `tokens.json` only, so it shows Energy Orange. No action needed beyond your acknowledgement. |
| **C2** | **Critical** | Local files are authoritative and **Google Drive is a backup** | Drive `SHULL Science/` is **canonical for finished teaching documents**, with Librarian-only filing, a pre-logged operation trail and the layout test | **Q1.** Recommendation: Butler's backups go to a **separate destination** (for example `Shull File Butler Backup/`) and **never write into `SHULL Science/`**. That library stays under WorkWork governance. Pushing a finished file into the library later would be an explicit "Send to Library" action that hands off to the Librarian process. It wouldn't be a backup. |
| C3 | Medium | (ClassOS) Physics cyan, Chemistry emerald, Geology amber | `tokens.json` | ClassOS is non-authoritative. Butler ignores it. Worth a separate fix in ClassOS someday. |
| C4 | Medium | Categories: Presentations, Guided notes, Readings, Practice, Labs, Assessments, **Answer keys**, Reference sheets, **Unit packets**, Images, Other | Fixed Type list. `Key` is a **flag on a type** (its own separate file). There's no "Unit packet" type. Images aren't course documents. | Categories are a **UI grouping** over NAMING types. Answer key is an identity dimension, which also makes acceptance test 5 structural. "Unit packet" has no WorkWork type, so it's treated as Other with a descriptor until WorkWork defines it (Q5). |
| C5 | Low | Keep 5 previous revisions locally | Silent | No conflict. Drive keeps its own revision history on top when Provider B updates by ID. |
| C6 | Info | A new desktop app | SHULL OS desktop (Electron) already has a local Library | Butler is independent and owns *files*. SHULL OS owns *document generation*. A future link: SHULL OS hands a built file to Butler's inbox folder. Neither app writes the other's data. |
| C7 | Info | Repository named `Shull-Desktop-Suite` | Doesn't exist. This session can't create GitHub repositories. | **Q2.** You create it on GitHub and attach it to a session. Until then this plan lives in a local working tree only. |

---

## 3. Architecture

### 3.1 Stack (ADR-0001)

**Tauri 2 + React 18 + TypeScript (UI), Rust (core), SQLite (state).** Electron was considered and rejected even though SHULL OS uses it:

- Butler's core job (watching folders, hashing, transactional moves, backup queues) is systems work and suits Rust. The `notify` crate uses `ReadDirectoryChangesW`, which is event-driven rather than polling.
- It runs all day in the tray on school laptops, so memory and installer size matter. Tauri uses the system WebView2: an installer of roughly 10 MB and about 40 MB resident, against Electron's roughly 100 MB / 150 MB.
- Rust gives direct, well-typed access to Win32 (`MoveFileExW`, Recycle Bin via `IFileOperation`, Shell thumbnails, Credential Manager) without native Node addons.
- Rust 1.97 and Node 22 are available here, so the core crates can be built and tested headless on Linux CI. Windows-specific code and the installer build on a `windows-latest` runner.

**Can Claude-installed artifacts do this job?** No. An artifact is a sandboxed web page. It can't watch the filesystem, run offline in the background, hold OS credentials or move local files. At most it could later offer a **read-only status page** that Butler publishes. It won't be used for any core capability.

### 3.2 Process model

```
┌──────────────── File Butler (one per-user process, starts with Windows if enabled) ────────────────┐
│  Tray icon  ── window can close; the core keeps running                                              │
│                                                                                                      │
│  React UI (WebView2) ──IPC commands/events (typed via specta)──►  Rust core                         │
│                                                                   ├─ watcher     (notify, debounced) │
│                                                                   ├─ ingest      (12-stage pipeline) │
│                                                                   ├─ classify    (rules engine)      │
│                                                                   ├─ registry    (resources/revs)    │
│                                                                   ├─ txn         (journaled fs ops)  │
│                                                                   ├─ backup      (queue + providers) │
│                                                                   ├─ preview     (thumbs/extract)    │
│                                                                   └─ store       (SQLite, per prof.) │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

It doesn't use a Windows Service. A service needs admin rights to install, which school IT may refuse, and a per-user tray process covers "keeps working when the window is closed".

### 3.3 Monorepo layout (ADR-0009)

```
Shull-Desktop-Suite/
├─ apps/
│  ├─ file-butler/            Tauri app: src-tauri (Rust shell) + src (React)      ← Phase 1+
│  ├─ repo-command/           README + interface stub only
│  └─ content-factory/        README + interface stub only
├─ crates/                    Rust workspace members (the real engine)
│  ├─ file-registry/          resources, revisions, hashes, identity matching, schema + migrations
│  ├─ ingest/                 watcher, stability, pipeline, journaled transactions
│  ├─ classify/               deterministic rules engine + rule-pack loader
│  ├─ drive-provider/         BackupProvider trait; desktop + api implementations
│  ├─ github-provider/        trait only (for Repo Command)
│  ├─ settings/               profile + app settings, typed
│  └─ notifications/          notification routing + preferences
├─ packages/                  TypeScript workspace members
│  ├─ design-system/          tokens generated from WorkWork brand/tokens.json + components
│  ├─ shared-types/           TS types generated from Rust (specta) – never hand-written
│  └─ rule-pack/              compiled WorkWork rule pack (generated, pinned to a commit)
├─ docs/architecture/ docs/testing/ docs/user/ docs/security/
└─ .github/workflows/         ci.yml (Linux core tests), windows.yml (build + installer + release)
```

The brief names `packages/file-registry`, `drive-provider`, `github-provider`, `settings` and `notifications`. They're **Rust crates** under `crates/` because they run in the background core. Their TypeScript surface is generated into `packages/shared-types`.

### 3.4 Ingestion pipeline (ADR-0006)

Each file moves through a persisted state machine. The current stage is written **before** the stage's effect, so a crash resumes at the right step and repeating a step is harmless.

| # | Stage | Key rules |
|---|---|---|
| 1 | Discover | Watcher event, or a startup reconciliation scan of the **configured** folders only. No arbitrary system folders, ever. |
| 2 | Stable | Ignore `*.crdownload`, `*.part`, `*.tmp`, `~$*` (Office lock files), `desktop.ini`, `Thumbs.db`, zero-byte files and hidden/system attributes. The file counts as stable when size and mtime are unchanged across N seconds (configurable, default 3 s × 2) **and** it can be opened with no share-write conflict. |
| 3 | Metadata | Size, timestamps, Zone.Identifier ADS (download source URL, kept local only), docx/pptx `docProps` (title, creator, lastModifiedBy, modified, custom props), PDF Info/XMP, image EXIF |
| 4 | Hash | Streaming SHA-256 |
| 5 | Exact duplicate | Hash already registered in this profile: no new resource. The incoming copy goes to the **quarantine** (recoverable) and an activity entry is logged. Acceptance test 2. |
| 6 | Identity | Matching ladder (ADR-0004) |
| 7 | Classify | Rules engine (ADR-0003), producing a confidence score. At or above the auto threshold it's filed; below it, it goes to the Inbox for review. |
| 8 | Name + destination | Naming engine plus layout grammar. Collisions are resolved by identity, never by appending `(1)`. |
| 9 | Transaction | Copy to temp in the destination directory, fsync, verify SHA-256, atomic rename. Then the source is released: a same-volume rename, or for cross-volume moves the source goes to the **Recycle Bin** only after the destination is verified. Acceptance test 11. |
| 10 | Revision | Register the revision. A displaced current file moves to the version store. Prune to current + 5. |
| 11 | Backup | Enqueue a job for the profile's **single** controlling provider |
| 12 | Activity | Structured event with no document content and no tokens |

### 3.5 Profiles (ADR-0008)

Each profile has **its own SQLite database file, its own roots, rules, watched folders and backup destination**. A small `app.db` holds only the profile list and window state. Profile isolation (acceptance test 14) is enforced by construction, because the teaching UI never opens the personal database, rather than by a `WHERE profile_id = ?` that someone can forget. Profiles switch from the top bar and the tray menu.

---

## 4. Phase plan

Every phase ends in something that installs, runs and is tested. "Done" means the phase's acceptance rows in `ACCEPTANCE_MATRIX.md` pass in CI, with the result recorded.

| Phase | Builds | Done when |
|---|---|---|
| **0** (this) | Audit, ADRs, data model, test matrix | You approve, and Q1–Q5 are answered |
| **1** | Cargo + pnpm workspace; Tauri shell with tray; `design-system` generated from `tokens.json` with a drift check; icon-rail shell, light/dark; profiles (separate DBs); schema v1 + migrations + integrity check; rule-pack compiler (WorkWork → JSON, pinned SHA); **manual** library (tree, breadcrumbs, list + grid, sort/filter, open in Office/Explorer, properties) | App installs per-user from a CI-built NSIS installer. Acceptance tests 14 and 16 pass. The rule pack reproduces the NAMING.md worked examples exactly. |
| **2** | Watcher, stability, 12-stage pipeline with journal and resume; hashing; deterministic classifier v1 (filename, extension, codes, docProps, known unit names); safe same-volume and cross-volume moves; Inbox review | Acceptance tests 1, 10 and 11 pass, plus a crash-injection test that kills the process at each stage and resumes without loss or duplicates |
| **3** | Resource identity ladder, variants and relationships (key, version, modified, export), version store (5), restore, duplicates view, quarantine, undo | Acceptance tests 2, 3, 4, 5, 6, 7, 12 and 13 pass |
| **4** | `BackupProvider` trait; Provider A (Drive for Desktop folder); Provider B (Drive API, `drive.file`, OAuth PKCE loopback, keyring, resumable, ID-mapped updates); offline queue; backup manifest; restore and second-computer refresh; DB-loss recovery | Acceptance tests 8, 9 and 15 pass. Provider B runs against a recorded fake Drive server in CI and against real Drive manually. |
| **5** | Previews (image, pdf.js, Shell thumbnail/preview handler for Office, LibreOffice fallback if installed, external-open fallback); full-text search (SQLite FTS5); rules editor with test-against-samples; notifications and preferences; launch at startup; bulk rename with preview; drag-and-drop | Rules can be authored, tested and enabled without editing code |
| **6** | Reliability (fault injection, power-loss sim, 10k-file soak), security review (log redaction, token storage, scope audit), usability pass (Design-Armoury Inspector), performance budgets | Written test report under `docs/testing/` |
| **7** | Tauri signed updater, NSIS currentUser installer, GitHub Actions release on tag, release notes, user and security docs | Acceptance test 17 passes on a clean Windows VM (Windows Sandbox in the workflow, or a manual run recorded) |

Data integrity, duplicate prevention, revisions and backups (Phases 2–4) come before previews and polish (Phase 5), as the brief asks.

---

## 5. Questions for you

1. **Q1 (C2, critical).** Should Butler back up teaching files to its **own Drive folder** and leave `SHULL Science/` entirely to the WorkWork Librarian process? (Recommended: yes.) Or should Butler write into `SHULL Science/`? The second option would need a WorkWork change proposal, because it contradicts the canonical-library rule.
2. **Q2.** Please create the GitHub repository `Hayabusa015/Shull-Desktop-Suite` (empty is fine) and attach it. Then this plan can be committed and Phase 1 pushed.
3. **Q3.** Approve this plan and the start of Phase 1?
4. **Q4.** Butler's accent colour: reuse SHULL OS's **Signal Green** (`identity.signal`) as the suite identity, or give it its own? Until you decide, it uses Signal Green and is labelled PROVISIONAL.
5. **Q5.** "Unit packet" has no WorkWork document type. Should it stay a Butler-only grouping under Other, or does it need a WorkWork NAMING proposal?
6. **Later (not blocking).** File Butler would be the third implementation of the naming grammar. Only the Secretary writes to WorkWork `standards/`, so the clean fix goes through a WorkWork proposal: a shared `naming-examples.json` fixture that all three implementations test against. Nothing gets written to WorkWork without your approval.
