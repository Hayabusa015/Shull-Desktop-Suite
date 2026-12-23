# AGENTS.md

Instructions for coding agents other than Claude Code (for example OpenAI Codex) working in this
repository.

**Read `CLAUDE.md` first. Every rule in it applies to you.** This file adds only what an outside
agent needs on top of it, and restates nothing from it.

## Boundaries

- Work only in this repository. Hayabusa015/WorkWork and Design-Armoury are other repositories:
  never change them.
- Don't change the WorkWork pin. `packages/rule-pack/` and
  `packages/design-system/tokens.generated.css` are generated from a pinned WorkWork commit, and
  CI fails if they drift. Leave them alone unless the task is to re-pin.
- Don't delete, move or overwrite files outside the repository, and don't touch Google Drive.
  File Butler moves teachers' real files, so any change to renaming, moving or filing code needs
  tests that cover undo and partial failure.
- `packages/shared-types/src/generated/` is produced by ts-rs from the Rust types. Regenerate it
  (then run `node packages/shared-types/gen-index.mjs`); don't hand-edit it.

## Branches and pull requests

- Work on your own branch, named `codex/<short-topic>`.
- Never push to `main`, and never push to a branch starting with `ccr-`. Those belong to Claude
  Code sessions.
- Open a pull request into `main` for Matt to review. Do not merge it.
- Before opening it, run what CI runs (`.github/workflows/ci.yml`): the Rust tests and clippy
  with warnings as errors, and the JavaScript tests. List what you ran and the results in the pull
  request.

## Changing the app's name or look

Start from the latest `main`: the window, the menu and the way documents are saved changed there on
2026-12-22 (ADR-0028, ADR-0029).

- **Name.** The shown name is `APP` in `apps/content-factory/src/core/name.mjs`, and the title, brand
  and loading line in `apps/content-factory/index.html`. Don't rename the outbox or settings folders,
  the `file-butler.exe` program, its app identifier or the updater's address: installed copies need
  them to find their files and updates.
- **The parts' names.** On screen WorkWork is **Ember**, File Butler is **Nest** and Design-Armoury is **Plume**
  (Matt, 2026-12-23; `PARTS` in the same `name.mjs`). Any text a person reads uses them. What Claude Code and Codex are
  told, records for WorkWork, code, folders and repositories keep the older names. `test/names.test.mjs` checks it.
- **Look.** Colour and motion values are in `packages/design-system/suite-tokens.json`. After a change
  run `packages/design-system/gen-tokens.mjs` with WorkWork checked out at the pinned commit, as
  `ci.yml` does. Shapes, type and shared styles are in `packages/design-system/suite-look.css`. The logo is `logo.png` in the same
  folder, made from Matt's picture `logo-art.webp`; `apps/file-butler/src-tauri/icons` holds the same one for Windows.
  Course colours come from WorkWork and stay.
- **Every file the page loads** must be in `apps/content-factory/publish.json`, or the app stops at
  its loading line.
- **Not part of a look change:** teaching documents are saved once, in SHULL Science. Don't bring back
  a PC copy, backup or sync screen for them, and keep Review's single Approve & Save button.
