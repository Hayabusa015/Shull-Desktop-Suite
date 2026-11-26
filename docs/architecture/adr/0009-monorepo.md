# ADR-0009: Monorepo with a Cargo workspace and pnpm workspaces

**Status:** Proposed · 2026-11-26

- `crates/*` (Rust): engine crates are independent of Tauri, so they're testable headless and reusable by Repo Command and Content Factory.
- `packages/*` (TypeScript): `design-system`, `shared-types` (generated from Rust with `specta`; never hand-written), `rule-pack` (generated).
- `apps/*`: each is independently installable with its own `tauri.conf.json`, identifier (`org.shull.filebutler`), version and release tag prefix (`file-butler-v1.2.0`).
- Future apps get **interfaces only now**: `github-provider` trait (for Repo Command) and a `ContentSink` trait in `file-registry` so Content Factory can register generated files as resources. Nothing more until those apps start.
- Versions are pinned and dependencies are a few weeks old (Design-Armoury Philosophy: "prefers pinned, aged dependency versions").
