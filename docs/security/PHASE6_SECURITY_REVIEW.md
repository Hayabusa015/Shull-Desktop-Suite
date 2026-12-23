# Phase 6 security review

Date: 2026-11-27. Scope: everything in the 0.6.0 tree. That covers the Tauri commands, the WebView permissions, file handling, document parsing, the network crate, credentials, logging and the diagnostics report. Method: reading the code against the threat model below, checking the tests that enforce each claim, and auditing dependencies. `SECURITY_AND_PRIVACY.md` remains the standing description; this file records what was checked and what changed.

## Threat model

| Threat | Why it matters here |
|---|---|
| A hostile file arrives in Downloads | File Butler opens and parses every download it files: Office zips, PDFs, names. |
| A bug or compromised page in the WebView calls commands | Commands are the only bridge from the UI to the disk. |
| Secrets leak through logs, errors, the activity log or the diagnostics report | These are the texts a teacher might paste into an email or issue. |
| Backups land somewhere they shouldn't | `SHULL Science/` is WorkWork's canonical library, and backups must never touch it. |
| Data loss through a crash, power cut, full disk or locked file | Covered by Phase 6 reliability tests. Listed so the review covers it. |

## Findings

| # | Area | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | Drive API errors | A network failure during a resumable upload produced an error containing the full upload URL, including `upload_id`. That ID lets anyone holding it write to that upload session for about a week. The error was stored in `backup_jobs.last_error` and shown in the Backup view. | Medium | **Fixed.** `drive_api::transport` now reports only the host and error kind. `strip_urls` removes paths and queries from any URL in the message. Tests: `urls_in_error_text_keep_only_the_host`, `a_dropped_upload_does_not_reveal_its_session`. |
| 2 | Document parsing | Size checks on zip entries (`.docx`, `.pptx`, `.xlsx`) trusted the size declared in the zip header. A crafted file could declare a small size and decompress to gigabytes (a "zip bomb"), exhausting memory. | Medium | **Fixed.** Every entry read is capped by `take()` on the actual decompressed bytes: 64 MB per part for search text, 256 KB for core properties, 512 KB for other metadata parts. |
| 3 | PDF parsing | The PDF reader's panic was contained by swapping the process-wide panic hook on every call. Two threads doing this at once could permanently drop the app's crash-log hook, or silence an unrelated panic. A malformed PDF could also make the reader loop forever, stalling the library worker. | Low (reliability) | **Fixed.** The hook is wrapped once per process and stays quiet only on the thread inside `quietly()`. Each PDF is read on its own thread with a 20-second limit. Test: `contained_panics_are_quiet_only_on_their_own_thread`. |
| 4 | Diagnostics report | New in 0.6.0, so reviewed as new code. | — | Holds counts, states, file names and error text only. It never reads the credential store. It shortens the home folder to `~` and masks token-shaped text (`Bearer`, `ya29.`, `1//`, `refresh_token`, `client_secret`, `code=`, `upload_id=`) as a backstop. Tests: `secrets_are_masked_and_home_is_shortened`, `the_report_holds_counts_and_errors_but_no_contents`. `diagnostics_reveal` only opens files named `File Butler diagnostics *.txt`. |
| 5 | WebView permissions | `core:default`, the folder picker and five window controls. There is no filesystem, shell, HTTP or opener permission. CSP: `default-src 'self'`, with no inline or remote script. `style-src 'unsafe-inline'` is needed by the animation library and accepted. The asset protocol scope starts empty and is widened only to the active library. | — | No change. |
| 6 | Commands taking absolute paths | Five commands accept a path from outside the library, each by design: `create_profile` (library root), `watched_add`, `import_scan` (sources to read from), `library_import` (drag-and-drop sources, copied *into* the library) and `backup_use_folder`. Each checks the path is a real folder. `watched_add` refuses whole drives, the user folder itself, system and application folders, and any overlap with a library, another watch, or the backup folder. `backup_use_folder` refuses any overlap with the library or a watched folder, and any path containing `SHULL Science`. Nothing writes outside the library except the backup destination File Butler claimed. | Accepted | The WebView loads only bundled code (finding 5), so these paths come from the user's own picks. |
| 7 | Library confinement | Every library command resolves through `Library::resolve`, which refuses `..`, absolute paths, and symlinks or junctions leaving the root. | — | No change. Tests: `refuses_to_leave_the_root`, `apps/file-butler/src-tauri/tests/isolation.rs`. |
| 8 | Deletion | No code path permanently deletes a user file. Removal goes to the Recycle Bin, or to `.butler/revisions` for replaced versions. | — | No change. |
| 9 | Network | Only `drive-api` can reach an HTTP client, and it contacts only the three Google hosts. Scope: `drive.file`. | — | No change. Tests: `no_network.rs`, `only_google_hosts_are_contacted`. |
| 10 | Sign-in | OAuth 2.0 with PKCE (S256), a random `state` checked on return, and a loopback listener bound to `127.0.0.1` on a random port. The refresh token is kept in Windows Credential Manager only. The WebView sees `hasSecret: bool`, never a value. | — | No change. |
| 11 | Resumable session URIs | Stored in the profile database only while an upload is in progress, then cleared when it finishes. They are never sent to the WebView and never included in the diagnostics report. | — | No change. |
| 12 | LibreOffice previews | Runs `soffice --headless --convert-to pdf` on a **copy**. Arguments are passed directly, not through a shell. It uses a private profile and is killed after a timeout. LibreOffice's default macro security applies, so macros don't run on conversion. | Accepted | — |
| 13 | Start-up log | `%TEMP%\shull-file-butler-startup.log` records start-up stages, errors and panics. Panic messages can name a file path but never contain document text. | Accepted | — |
| 14 | Dependencies | `cargo audit` found 8 vulnerabilities: SQLite (bundled), `lopdf` (PDF parser) and six in `zip`. | High (SQLite, lopdf) | **Fixed** by upgrading. See below. |

| 15 | In-app updates (added after the review, ADR-0020) | New network destination: one public `latest.json`. | — | Signed updates (minisign), `requireSignedVersion`, HTTPS only, no downgrades, install only on user action (since 2026-12-23 the Fenix window installs a released version by itself, checked by SHA-256: ADR-0020 amendment). Tested against a local server with a test-only key (valid, tampered, version mismatch, older, nothing published). The private key (no password, by Matt's choice) lives only in repository secrets and Matt's own copy. |

## Dependency audit

Run on 2026-11-27 with `cargo audit` (612 crates) and `pnpm audit --prod`.

| Advisory | Crate | Reachable? | Action |
|---|---|---|---|
| RUSTSEC-2026-0459: SQLite before 3.54 can return uninitialised memory when opening a database with a mismatched `-wal` file | `libsqlite3-sys` 0.30.1 (via `rusqlite` 0.32) | Local only, needs crafted files in the data folder | `rusqlite` 0.32 → **0.43** (`libsqlite3-sys` 0.40, SQLite 3.54+). No code changes were needed. |
| RUSTSEC-2026-0187: stack overflow from deeply nested PDF objects | `lopdf` 0.34 (via `pdf-extract` 0.7.12) | **Yes.** A hostile PDF in Downloads would end the process. | `pdf-extract` 0.7.12 → **0.12.1** (`lopdf` 0.42). The PDF thread also has a 32 MB stack. |
| RUSTSEC-2026-0367, -0368, -0369, -0429, -0545, -0548 | `zip` 2.6.1 | No. All concern `extract()`, `ZipStreamReader` or AES entries, and File Butler only reads named entries and copies raw entries. | `zip` 2.6.1 → **9.8.2** anyway. Adapted to the new fallible `name()`. |

After the upgrades: **0 vulnerabilities.** Seven notices remain, none of them a vulnerability:

| Notice | Crate | In the Windows build? |
|---|---|---|
| Unmaintained | `ttf-parser` (via `lopdf`) | Yes. Used only inside the contained, time-limited PDF thread. |
| Unmaintained | `chrono`, `proc-macro-error` | No (`chrono` isn't in the Windows tree; `proc-macro-error` is build-time only) |
| Unmaintained or unsound | `glib`, `zbus_names`, `zvariant`, `zvariant_derive` | No. These are Tauri's Linux (GTK) stack. |

`pnpm audit --prod`: no known vulnerabilities.

## Residual risks

- An abandoned PDF-reading thread keeps running until the reader returns. This is rare, and it costs CPU, not data.
- Builds are unsigned until Phase 7's code-signing decision, so SmartScreen warns on first run.
- Anyone with access to the Windows account can read the library and the database. File Butler adds no encryption at rest: Windows account security and BitLocker cover that.
