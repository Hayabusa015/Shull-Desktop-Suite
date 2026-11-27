# Phase 6 report: hardening

Date: 2026-11-27. Build: the `ccr-8bc3e1b0-7mzu68` branch, ahead of 0.6.0. Phase 6 covers reliability, performance, the security review and diagnostics. The security findings are in `docs/security/PHASE6_SECURITY_REVIEW.md`.

## Test totals

| Suite | Result |
|---|---|
| Rust (workspace, `cargo test --workspace`) | 209 passed, 0 failed (+1 ignored: the 10k soak, run separately below) |
| UI end-to-end (Playwright against the preview backend) | 40 passed, 0 failed |
| TypeScript typecheck and production build | clean |
| `cargo audit` | 0 vulnerabilities (8 fixed by upgrades) |
| `pnpm audit --prod` | 0 vulnerabilities |

## Reliability

| Scenario | How it's tested | Result |
|---|---|---|
| Power loss while a file is being replaced | `resources/tests.rs` `power_loss_during_a_replacement_loses_nothing`: the operation is cut off at each journal step, then recovery runs | Either the old or the new version is present in full, and the old version is in history. Nothing is lost. |
| A file open in another program (Word, Excel) | `a_file_open_in_another_program_is_not_replaced` (Windows only; runs in Windows CI) | Refused with "Another program has the file open…"; retried later; the original is untouched |
| Disk full, access denied, sharing violation | `txn::explain_io`, used by every file operation | Plain-language message. Nothing is half-moved. |
| Cloud-only files (Google Drive for Desktop "online-only") | `paths::is_online_only` checks the offline and recall-on-open/data-access attributes | Find & Import skips them instead of triggering thousands of downloads, and says how many were skipped |
| A retried download that failed earlier | `pipeline.rs` de-duplication | One Inbox row, not one per attempt |
| A damaged or hostile PDF | `a_deeply_nested_pdf_does_not_end_the_process`, `bad.pdf` test, 20 s limit per PDF | Reported as "couldn't read"; the app keeps running |
| An Office file that expands enormously when unzipped | Decompressed-size caps on every entry read | Reads stop at the cap |
| Panics while reading documents | `contained_panics_are_quiet_only_on_their_own_thread` | Contained, and the app's crash log stays in place |

## Performance (soak test)

`crates/ingest/tests/soak.rs` builds a realistic library (three courses, units, sections, revisions, `.docx`/`.pptx` with text), then times each operation against a budget. `soak_1k` runs in every `cargo test`; `soak_10k` is run by hand in release.

| Operation | 1,000 files (debug) | 10,000 files (release) | Budget (10k) |
|---|---|---|---|
| First full hash of the library | 0.55 s | 4.99 s | 30 s |
| Re-check, nothing changed | 20 ms | 98 ms | 5 s |
| Start tracking every file (sweep) | 1.26 s | 6.28 s | 120 s |
| Sweep, nothing changed | 21 ms | 98 ms | 10 s |
| Index all text for search | 0.70 s | 6.08 s | 120 s |
| Search query | 5.5 ms | 8.2 ms | 500 ms |
| Ctrl+K (names + text) | 2.0 ms | 4.7 ms | 5 s |
| List the largest folder | 0.2 ms | 1.2 ms | 500 ms |
| Revision counts for a folder | 0.4 ms | 2.3 ms | 500 ms |
| File 100 downloads | 1.31 s | 0.80 s | 60 s |
| Database integrity check | 23 ms | 122 ms | 10 s |

The soak test found one real slowdown. Tracking a new library took **11.5 s per 1,000 files**, because the classifier recompiled its patterns for every file name. Patterns are now compiled once (`classify::re`), which brought it to **1.26 s**: about 9× faster. Adoption is also batched into transactions of 250 files, with a savepoint per file, so one bad file can't undo the batch.

## Diagnostics

Settings › Help › **Save diagnostics report** writes `File Butler diagnostics <date>.txt` to the Desktop and offers **Show in folder**. It includes:
- version and system
- rule pack
- preferences
- profiles
- counts and backup state
- recent errors and activity
- the database check
- the last start-up log

It holds no document contents and no credentials, with tokens masked and the home folder shortened as a backstop. Tests: `diagnostics::tests` (Rust) and `Settings: a diagnostics report can be saved and shown` (e2e).

## Dependency upgrades

| Crate | From | To | Why |
|---|---|---|---|
| `rusqlite` (SQLite) | 0.32 (SQLite 3.4x) | 0.43 (SQLite 3.54+) | RUSTSEC-2026-0459 |
| `pdf-extract` (`lopdf`) | 0.7.12 (0.34) | 0.12.1 (0.42) | RUSTSEC-2026-0187: a hostile PDF could end the process |
| `zip` | 2.6.1 | 9.8.2 | Six advisories (not reachable), closed anyway |

## Not done in Phase 6

- Acceptance test 17's clean-VM run: needs a Windows machine (Phase 7, or Matt's PC on Tuesday).

Screenshot: `settings-diagnostics.png` (Settings › Help after saving a report, preview backend).
