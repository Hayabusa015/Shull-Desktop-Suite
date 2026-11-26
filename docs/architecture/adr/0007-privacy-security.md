# ADR-0007: Privacy, security and logging

**Status:** Proposed · 2026-11-26

- **Scope of scanning:** only configured watched folders and the profile library root. A built-in deny-list (Windows, Program Files, AppData except Butler's own, other users' profiles) can't be overridden.
- **Sensitive files:** the teaching profile ships default patterns for student records (gradebook exports, IEP/504, rosters, SIS exports, files under a "Student Records" folder). They're never sent to AI, never previewed in notifications, and can only be backed up to allow-listed destinations.
- **Logs:** structured, with no document content, tokens or OAuth codes. Paths under the personal profile are hashed in shared diagnostics. A redaction unit test feeds known secrets through the logger.
- **Credentials:** Windows Credential Manager only (`keyring`). Tokens never cross IPC into the WebView.
- **WebView:** strict CSP, Tauri capability allow-lists per window. The UI can't make arbitrary filesystem calls, only typed commands.
- **School policy:** per-user install with no elevation, no service, no driver, no proxy bypass. If Group Policy blocks something (autostart, Drive API), Butler reports it and degrades. It doesn't work around it.
- **Updates:** Tauri updater with signature verification. The signing key is a GitHub Actions secret.
