# Development setup

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Rust | stable (1.80+) | `rustup` |
| Node.js | 22 | |
| pnpm | 10 | `corepack enable` or `npm i -g pnpm` |
| Windows | 10/11 + WebView2 | WebView2 ships with Windows 11. The installer bootstraps it on Windows 10. |
| Linux (CI/dev only) | `libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev` | File Butler targets Windows. Linux is for headless tests. |
| WorkWork checkout | any | Only needed to regenerate the rule pack or tokens. Default location: a sibling folder `../WorkWork`. |

## First run

```bash
pnpm install
cargo test --workspace          # core tests, writes TypeScript types via ts-rs
pnpm butler:dev                 # File Butler with hot reload (Tauri + Vite)
```

UI-only work without Tauri: `pnpm --filter @shull/file-butler dev` opens the UI in a browser against the **preview backend**. A banner marks it, and the sample files are invented.

## Generated files: never edit by hand

| File | Regenerate with | Source of truth |
|---|---|---|
| `packages/rule-pack/rule-pack.json`, `naming-vectors.json` | `pnpm rules -- --workwork ../WorkWork` | WorkWork `courses/*/DECISIONS.md`, `standards/NAMING.md`, run through WorkWork's own `app/curriculum.mjs` and `templates/shull_name.cjs` |
| `packages/design-system/tokens.generated.css` | `pnpm tokens -- --workwork ../WorkWork` | `packages/design-system/suite-tokens.json` (suite) and WorkWork `brand/tokens.json` (courses) |
| `packages/shared-types/src/generated/*.ts` | `cargo test --workspace` then `node packages/shared-types/gen-index.mjs` | Rust structs deriving `ts_rs::TS` |

CI runs every generator with `--check` against WorkWork at the commit recorded in the rule pack, and fails on drift.

**Updating to newer WorkWork rules:** pull WorkWork, run `pnpm rules` and `pnpm tokens`, read the compiler's GAP and warning lines, run the tests, and commit. The commit carries the new WorkWork SHA.

## Tests

| Command | What it covers |
|---|---|
| `cargo test --workspace` | naming port vs 236 WorkWork vectors; schema, migrations (edited/newer refused), integrity; library confinement (`..`, symlinks), Windows-safe names, Recycle Bin; profile isolation (storage and code); rule-pack seeding |
| `pnpm --filter @shull/file-butler build && pnpm --filter @shull/file-butler test` | Playwright UI tests: list/grid views, sort, filter, multi-select, keyboard, context menu, rename, recycle, profile switching, theme, rail |

## Building the Windows installer

`pnpm butler:build` on Windows produces `target/release/bundle/nsis/*-setup.exe`: a **per-user** install that needs no admin rights. The supported path is the `windows` GitHub Actions workflow, which builds, tests and smoke-installs it on a clean runner. Pushing a tag `file-butler-vX.Y.Z` drafts a release using `docs/releases/file-butler-X.Y.Z.md`.

## Layout

See `docs/architecture/PHASE0_PLAN.md` §3.3 and ADR-0009.
