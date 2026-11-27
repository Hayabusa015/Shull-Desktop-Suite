# ADR-0019: Phase 6 hardening, and Phase 7 groundwork

**Status:** Accepted, 2026-11-27. File Butler 0.6.0.

**Done when** (PHASE0_PLAN §4, Phase 6): "Soak test passes, the security review is closed, and a diagnostics report can be produced." Met. See `docs/testing/phase6/PHASE6_REPORT.md` and `docs/security/PHASE6_SECURITY_REVIEW.md`.

## Smarter filing (before Phase 6, in 0.6.0)
- A download whose **name** doesn't settle it is read: the first 1,500 characters of its text, for files of 25 MB or less. That catches a WorkWork heading ("1.3 Lab - Motion Graphs"), the code chip (`U1 / S1.3`) and a course named in the text. Evidence from content alone starts at confidence 0.4, so on its own it **suggests**: the Inbox shows the proposal and nothing is filed silently. A name plus agreeing content can still file automatically.
- **Learning from the Inbox:** when a file of the same type is filed by hand into the same folder at least twice, the Inbox offers a rule (`scan*.pdf` → that folder). A rule is created only when the user clicks **Make it a rule**. It's deterministic and never AI.
- **First-run setup assistant:** library, Downloads, backup, Find & Import, then start-at-sign-in and notifications, in one pass. Every step can be skipped. `setup_done` in preferences keeps it from returning.

## Phase 6 decisions
- **Patterns compile once.** The classifier caches compiled regular expressions (`classify::re`). The soak test showed recompiling them dominated library adoption (11.5 s → 1.26 s per 1,000 files).
- **Adoption is batched.** `sweep` commits every 250 files. Each file is wrapped in a savepoint, so a failure rolls back that file only.
- **Cloud-only files are skipped** by Find & Import (`FILE_ATTRIBUTE_OFFLINE`, `RECALL_ON_OPEN`, `RECALL_ON_DATA_ACCESS`), and the count is shown. Scanning must never trigger thousands of Drive downloads.
- **Plain-language I/O errors** (`txn::explain_io`): disk full, file open in another program, access denied. Each says that nothing was changed.
- **Untrusted documents are bounded:** every zip read is capped on bytes actually decompressed. Each PDF is read on its own thread, with a 20 s limit and a 32 MB stack, and panics are contained per thread, never by swapping the process-wide hook.
- **Network error text never includes a URL's path or query**, because resumable upload URLs carry a credential-like `upload_id`.
- **Dependencies:** `rusqlite` 0.43 (SQLite 3.54+), `pdf-extract` 0.12.1, `zip` 9.8.2. `cargo audit` reports 0 vulnerabilities.
- **Diagnostics report:** plain text on the Desktop. It holds counts, states, file names, errors, the activity summary, the integrity check and the start-up log. It never reads the credential store. Tokens are masked and the home folder is shortened as a backstop.

## Phase 7 groundwork, and what waits for a decision
- **Code signing is wired and dormant.** `windows.yml` signs the app and installer through `scripts/sign-windows.ps1` (signtool, SHA-256, RFC 3161 timestamp) **only** when the repository secrets `WINDOWS_CERT_PFX` and `WINDOWS_CERT_PASSWORD` exist. Without them it builds unsigned, as before. *Decision needed (Matt): whether to buy a certificate.* Options: an OV code-signing certificate (yearly cost, and SmartScreen reputation builds over time), or Azure Trusted Signing (monthly cost, which needs an Azure account and a different signing step). Unsigned builds work; they show a SmartScreen warning on first run.
- **Every build publishes a SHA-256** next to the installer (artifact and release), so a download can be checked.
- **Automatic updates are not wired.** They need a signing key pair whose private half lives in a repository secret. They also need File Butler to contact GitHub, which would widen the network allow-list beyond Google (acceptance test 18 and ADR-0007). *Decision needed (Matt).* Until then, updating means running the new installer over the old one. Data, settings and the library are kept.
- **Acceptance test 17 (clean Windows):** CI's silent per-user install passes. The manual run is `docs/testing/phase7/WINDOWS_INSTALL_CHECKLIST.md`, to be done on the work PC.
