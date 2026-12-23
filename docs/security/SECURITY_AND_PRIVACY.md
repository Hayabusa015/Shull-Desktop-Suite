# Security and privacy

Status for **0.1.0 (Phase 1)**. Decisions: ADR-0007 (privacy, security, logging), ADR-0008 (profile isolation), ADR-0005 (backups, Phase 4).

## What File Butler can touch

| Area | Behaviour (0.5.0) | Enforced by |
|---|---|---|
| Files | Only inside the active profile's library folder. Paths with `..`, absolute paths, and symlinks/junctions that resolve outside the root are refused. | `crates/file-registry/src/library.rs` (`resolve`), tests `refuses_to_leave_the_root` |
| Other profiles | Unreachable from commands: only one profile is open, and only `AppState::activate` opens one | `apps/file-butler/src-tauri/tests/isolation.rs`, `crates/settings` tests |
| Deletion | Recycle Bin only. No permanent delete exists in the code. | `Library::move_to_recycle_bin` |
| WebView | No general filesystem, shell or opener permission. Only File Butler's typed commands and the folder picker. Open/reveal go through Rust and are confined to the library. | `src-tauri/capabilities/default.json` |
| Images in the UI | Asset protocol scope starts empty and is widened only to the active profile root | `commands::allow_assets`, `tauri.conf.json` |
| Network | Google, only when Google Drive (sign in) backup is turned on; plus the daily update check (see Updates). For Google: `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`. All network code is in one crate, `drive-api`. Filing, versions, duplicates and the Drive for Desktop backup make no network requests. | `crates/ingest/tests/no_network.rs` (no core crate, including `drive-provider`, can reach an HTTP client); `crates/drive-api/tests/drive.rs` `only_google_hosts_are_contacted` |
| Google Drive access | The `drive.file` scope only: File Butler sees only the files it created. It can't list, read or change the rest of your Drive, `SHULL Science/` included. Backups go to its own `Shull File Butler/<profile>` folder; a destination named `SHULL Science` is refused. | `drive_api::SCOPE`; `drive_provider::check_destination_name` and tests |
| Sign-in | OAuth 2.0 for installed apps with PKCE and a `127.0.0.1` loopback redirect. The refresh token is stored in Windows Credential Manager (entry "Shull File Butler"), never in files, the database, logs or the WebView. Access tokens live in memory only. Turning backup off removes the stored token. | `drive_api::sign_in`, `CredentialStore` |
| Sign-in client | A Google Cloud "Desktop app" OAuth client, entered in Settings or built in at compile time. Google documents that a desktop client's secret isn't confidential; it is still never logged. | `backup_cmds::oauth_client_set` |
| Backups | Local files stay authoritative. Nothing is pulled from the backup unless you choose Refresh, Restore or Rebuild. Turning backup off deletes nothing remote. | `ingest::backup` |
| Search index | Built locally from the library. The teaching profile stores document text (for highlighted results); the personal profile's index is contentless: words are findable but no document text is stored. Nothing is sent anywhere. | `crates/ingest/src/search.rs` tests (`the_private_index_finds_words_but_keeps_no_text` scans the database file) |
| Notifications | Windows notifications show event summaries (file names), never document content. Each kind can be turned off. | `src-tauri/src/prefs.rs` |
| Previews | Office previews come from the file's own thumbnail, Windows' thumbnail handlers, or a local LibreOffice conversion of a copy, cached inside the library's hidden `.butler` folder. | `crates/ingest/src/preview.rs`, `crates/shell-preview` |
| Scanned PDFs and photos | Read with Windows' built-in text recognition on this computer: no network, no AI service. The files aren't changed. Anything identified from a scan is suggested in the Inbox, never filed on its own. Scanned student work (student-work folders, or a filled-in name) is read for filing only: its text is never stored in the search index. It can be switched off in Settings. | `crates/ocr`; `crates/ingest/tests/scans.rs`; ADR-0021 |
| Updates | When Fenix opens, its window compares the File Butler on the computer with the released one it was published with. Only when that is newer does it fetch the installer, from the public releases repository. It runs the installer only if its SHA-256 is the one stamped into the window; that is stamped only after the installer's minisign signature was checked against the key built into the app. File Butler itself asks the public `latest.json` only on **Check for updates**, and installs only on **Update now**, with the same signature check. Nothing about your files is sent. | `apps/content-factory/test/update.test.mjs`, `scripts/update-smoke.mjs` (on Windows, with real installers), `src-tauri/src/updates.rs` tests; ADR-0020 |
| AI | None. No AI code path exists. Normal operation uses zero tokens (acceptance test 18). | — |

## Logging

The activity log records action, time and path only. It never records document content, credentials or tokens.

## School devices

- The installer is per-user, needs no administrator rights, and installs no service or driver.
- Unsigned builds trigger SmartScreen on first run. Code signing is planned for Phase 7.
- If school policy blocks something, File Butler reports it and doesn't work around it.

## Planned (later phases)

- Student-record patterns excluded from any AI and from non-allow-listed backup destinations.
- Signed updates.

## Reporting a problem

Open an issue on this repository marked **security**. Don't paste file contents or credentials.
