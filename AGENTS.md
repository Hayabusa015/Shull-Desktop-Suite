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
