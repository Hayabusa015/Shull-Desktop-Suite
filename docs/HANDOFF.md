# Hand-off: Shull Desktop Suite → new session

Paste this whole file into a new Claude Code session, with **Hayabusa015/Shull-Desktop-Suite** attached (and **Hayabusa015/WorkWork** too, read-only unless Matt approves changes). Written 2026-11-29.

---

## Who and what

I'm Matt Shull, a high school Chemistry, Physics and Geology teacher. The **Shull Desktop Suite** is my set of Windows apps:
- **Shull File Butler.** Built: version 0.6.0, Tauri 2 + React + Rust. It organizes, versions and backs up my teaching files.
- **Shull Content Factory.** Planned, not started. A visual front end for making resources with Claude Code.

**Authorities:**
- **WorkWork** for curriculum, naming and building documents (`courses/<course>/DECISIONS.md`, `standards/NAMING.md`, `.claude/agents`, `.claude/skills`, `templates/`).
- **Design-Armoury** for design.
- Don't modify either without my explicit approval. WorkWork has its own governance: only its Secretary writes rules, against an approved proposal.

## First thing to do: the branch isn't merged

All of version 0.6.0 and the Content Factory plans are on branch **`ccr-8bc3e1b0-7mzu68`**, **21 commits ahead of `main`** (main is at `15b715b`, version 0.5.0).
1. Check out that branch, or open a pull request from it into `main`. Tell me before merging. The last Windows build on it passed.
2. Work on whatever branch your session is told to use, starting from that work, not from old `main`.

## Read these first (they're the source of truth; don't re-plan)

- `CLAUDE.md`: suite rules, including **model hand-offs**.
- `docs/architecture/CONTENT_FACTORY_PLAN.md`: the Content Factory spec (draft 2, from my interview answers).
- `docs/architecture/CONTENT_FACTORY_BUILD_PLAYBOOK.md`: the step-by-step build, the **Opus or Sonnet** model for each step, and a progress table.
- `docs/architecture/adr/` (ADR-0001 to ADR-0021), `docs/releases/file-butler-0.6.0.md`, `docs/security/`, `docs/testing/`.

## What to do

Follow the playbook from **step A1** (Opus), in order. A step is done only when its tests pass, the Windows build passes, the work is committed and pushed, and its row is ticked. End each step by naming the next one and its model, starting with **🔁 SWAP → <model>** when I need to switch with `/model`.

To start, I'll paste: **`Run playbook step A1.`**

## Decisions already made (the details are in the plan)

**Content Factory:**
- It's an **artifact installed as a desktop app** from the Claude desktop app, with full access.
- **Claude Code** builds the documents in a local WorkWork clone, on my subscription, with no API key. It runs in a terminal panel inside the app, one job at a time.
- Flow: template gallery (real previews) → unit → **several sections** (combined or one per section) → overall + per-section notes → options (keys and versions asked every time) → prompt preview → generate.
- **Job tickets** (`shull.generation/1`) tell File Butler exactly what each output is: new, revision (same ID), or companion/variant (new linked ID). File Butler writes receipts back.

**File Butler:**
- **The File button:** one click files a document on the PC **and** into Google Drive **`SHULL Science/`** (WorkWork's folder layout, through Drive for Desktop), with an animation, a checkmark and a lasting Filed badge. It's honest about Drive: "in Drive folder" isn't the same as "uploaded". This **reverses** the original rule "never write to SHULL Science". Record it as ADR-0023 (playbook A1).
- File Butler must read the curriculum **live** from the WorkWork clone (playbook A2).

**Other parts of Content Factory:**
- Progress syncs between home and work through the artifact's database; the unit map grid shows status per section and resource type.
- Later parts: a **lesson planner** (Common Curriculum style, talk to plan, PDF export, roll over each year), a **drag-and-drop curriculum editor** (applies to `DECISIONS.md` through WorkWork governance), and **whole-unit generation**.
- Pacing comes from `DECISIONS.md`. ClassOS isn't used.

**Standing constraints:**
- My files on the PC are the real copies.
- **Never permanently delete:** Recycle Bin or version history only.
- No AI for routine filing; deterministic first.
- No credentials or document contents in logs.
- Student work: read for filing only, never kept in search.

## Where File Butler 0.6.0 stands

- **Release:** a **draft release** "Shull File Butler 0.6.0" exists on GitHub. Its installer (SHA-256 `DCCDE751…6BACB3`) passed every Windows test.
  - I got it working on my home PC. Smart App Control blocked it at first; I fixed that myself.
  - It goes onto my **work PC on Tuesday**, using `docs/testing/phase7/WINDOWS_INSTALL_CHECKLIST.md`. I may come back with diagnostics or issues; fix those first.
- **New in 0.6.0:**
  - reads documents with meaningless names by their heading
  - learns rules from Inbox choices
  - a setup assistant
  - a diagnostics report
  - security fixes (cargo audit: 0 vulnerabilities)
  - 10,000-file soak test
  - **in-app updates** (signed, `requireSignedVersion`)
  - **reading scanned PDFs and photos** with Windows' built-in text recognition (`crates/ocr`)
- **Updates aren't live yet. My to-do:** follow `docs/setup/UPDATES_SETUP.md`:
  - make a new update key on my PC (the November key is replaced; ADR-0020 amendment, 2026-12-11)
  - create the public repo `shull-file-butler-releases` if it isn't there
  - add secrets `TAURI_SIGNING_PRIVATE_KEY` (the new key file) and `RELEASES_TOKEN`

  Until then the release build warns "not published", which is fine. Once they're in, the next Windows build shows the new key's public half as a notice; commit it to `tauri.conf.json` with a version bump, and merging releases it. Content Factory updates by republishing: `docs/setup/CONTENT_FACTORY_UPDATES.md`.
- **Waiting on me:**
  - approval of a WorkWork Chemistry U1/U3/U6/U7 fix, proposed earlier (don't touch until I approve)
  - code signing, deferred

## How things work here (learned the hard way)

**CI:**
- `ci.yml` runs on every push.
- `windows.yml` runs on PRs and main, or by hand (`run_workflow`, ref = branch). It runs Rust tests on Windows, builds the NSIS installer and test-installs it. It has two inputs:
  - **`release: true`** makes the draft release (this session couldn't push tags: 403).
  - **`copy_installer_from_run: <run id>`** copies a build's installer onto branch `file-butler-installer`, so it can be fetched with git and sent as a file. Send `.exe` files inside a `.zip`; my phone hides `.exe`.

**Windows gotchas:**
- Test programs need the Common-Controls manifest. `build.rs` embeds it with the linker.
- WinRT storage APIs reject paths that mix `/` and `\`: use `ocr::windows_path`.
- File errors must be explained where they're first caught (`file_registry::library::explain_io`).
- OCR misreads `1` as `l` in codes (`ocr::tidy_codes`).

**This container:**
- The disk can fill up (57 GB of `target/`). If linking fails with a bus error, run `rm -rf target`.
- Windows cross-checks only work for crates without C code (`ocr` and `shell-preview` do; SQLite and ring don't).
- The Google Drive connector can't upload files over about 3 MB.

**Repo facts:**
- Workspace crates:
  - `file-registry`
  - `settings`
  - `classify`
  - `ingest`
  - `drive-provider`
  - `drive-api` (the only network crate, Google only)
  - `shell-preview`
  - `ocr`
- App: `apps/file-butler/src-tauri`.
- The profile-isolation test allows exactly 3 `open_profile(` calls.
- The UI e2e tests use Playwright against a mock backend (`src/dev/mockBackend.ts`; `?fresh`, `?update` modes).

**Tests:** `cargo test --workspace` gives about 230 tests. `pnpm -s test` in `apps/file-butler` runs the e2e tests (about 43).

## Working style I like

- Plain language, short answers; tell me what you did and what I need to do.
- Ask me before anything outward-facing: merging, releases, WorkWork changes.
- Check your results: run the tests and the Windows build before saying something works.
- Visual quality matters as much as function: same care as File Butler's interface.
