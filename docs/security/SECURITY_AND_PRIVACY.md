# Security and privacy

Status for **0.1.0 (Phase 1)**. Decisions: ADR-0007 (privacy, security, logging), ADR-0008 (profile isolation), ADR-0005 (backups, Phase 4).

## What File Butler can touch

| Area | 0.1.0 behaviour | Enforced by |
|---|---|---|
| Files | Only inside the active profile's library folder. Paths with `..`, absolute paths, and symlinks/junctions that resolve outside the root are refused. | `crates/file-registry/src/library.rs` (`resolve`), tests `refuses_to_leave_the_root` |
| Other profiles | Unreachable from commands: only one profile is open, and only `AppState::activate` opens one | `apps/file-butler/src-tauri/tests/isolation.rs`, `crates/settings` tests |
| Deletion | Recycle Bin only. No permanent delete exists in the code. | `Library::move_to_recycle_bin` |
| WebView | No general filesystem, shell or opener permission. Only File Butler's typed commands and the folder picker. Open/reveal go through Rust and are confined to the library. | `src-tauri/capabilities/default.json` |
| Images in the UI | Asset protocol scope starts empty and is widened only to the active profile root | `commands::allow_assets`, `tauri.conf.json` |
| Network | 0.1.0 makes no network requests. Updates and Drive arrive in later phases. | — |
| AI | None. No AI code path exists. Normal operation uses zero tokens (acceptance test 18). | — |

## Logging

The activity log records action, time and path only. It never records document content, credentials or tokens.

## School devices

- The installer is per-user, needs no administrator rights, and installs no service or driver.
- Unsigned builds trigger SmartScreen on first run. Code signing is planned for Phase 7.
- If school policy blocks something, File Butler reports it and doesn't work around it.

## Planned (later phases)

- Drive API OAuth with PKCE and the `drive.file` scope only. Refresh tokens go in Windows Credential Manager and never reach the WebView, logs or the database.
- Student-record patterns excluded from any AI and from non-allow-listed backup destinations.
- Signed updates.

## Reporting a problem

Open an issue on this repository marked **security**. Don't paste file contents or credentials.
