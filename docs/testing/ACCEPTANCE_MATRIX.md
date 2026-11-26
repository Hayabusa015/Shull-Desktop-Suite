# Acceptance matrix

| # | Test | Phase | How it's proven | Status |
|---|---|---|---|---|
| 1 | Completed download auto-organized without AI | 2 | Integration: write a file in chunks into a temp "Downloads" while renaming from `.crdownload`; assert it's filed to the expected path, there's no AI call, and the activity log is correct | **Pass (Phase 2)**: `crates/ingest/tests/acceptance.rs` `at1_*` through the real watcher (5/5 repeat runs); real app under Xvfb (`docs/testing/phase2/`) |
| 2 | Identical repeated download isn't a duplicate resource | 3 | Ingest the same bytes 3× under different names; assert 1 resource, 1 revision, 2 quarantined copies | Partial (Phase 2, file level): repeats are quarantined, one library copy (`at2_*`). Resource level due Phase 3 |
| 3 | A revised document keeps its resource identity | 3 | Edit a managed docx in place, and separately ingest a copy carrying `ButlerResourceId`; same resource ID, new revision | Not started |
| 4 | Current + 5 previous retained | 3 | 8 successive revisions; assert 6 present, 2 in the Recycle Bin (mocked shell on Linux), pinned ones exempt | Not started |
| 5 | An answer key isn't a revision of its worksheet | 3 | `1.3 Lab.pdf` then `1.3 Lab Key.pdf`; assert the same resource with different variants, and no revision link | Not started |
| 6 | A modified assessment stays distinct | 3 | `Unit 2 Test` vs `Unit 2 Test - Modified`; different variants | Not started |
| 7 | Word + PDF export in one resource | 3 | docx then a pdf with a matching code/type/title; same variant, two format rows | Not started |
| 8 | Backups reuse Drive file IDs | 4 | Fake Drive server records calls; revision 2 is `PATCH files/{id}` with no `create` | Not started |
| 9 | An interrupted backup resumes without duplicates | 4 | Kill mid-upload and kill after a lost response; one remote file, correct md5 | Not started |
| 10 | Files usable offline | 2 | Network disabled: ingest, open and restore work; jobs stay queued | **Pass (Phase 2)**: the whole pipeline is local; no network code path (see 18) |
| 11 | A failed move doesn't destroy the source | 2 | Fault injection at every journal step and destination-full simulation; source intact | **Pass (Phase 2)**: `txn` fault injection at every step in both volume modes, crash-and-recover, plus `at11_*` end to end |
| 12 | Newer revision replaces older, history kept | 3 | Fork scenario with lineage; the loser is in the version store before replacement | Not started |
| 13 | Ambiguous matches don't overwrite | 3 | Two similarly named unrelated docs; the second becomes a new resource or review, never a revision | Partial (Phase 2): ambiguous files wait in the Inbox and are never overwritten; revision matching due Phase 3 |
| 14 | Profile isolation | 1 | Static test: the teaching code path can't open a personal DB; runtime: search and Recent never show the other profile | **Pass (Phase 1)**: storage `crates/settings` tests; code `src-tauri/tests/isolation.rs`; UI `e2e/views.test.mjs` |
| 15 | Recover after DB loss | 4 | Delete the DB; rebuild from the manifest; resource IDs and revision chains are identical | Not started |
| 16 | List and thumbnail views | 1 | Playwright against the Tauri dev build (webview), keyboard and mouse | **Pass (Phase 1)**: `e2e/views.test.mjs` (6 tests) + real-app screenshots in `docs/testing/phase1/` |
| 17 | Installer on a clean Windows | 7 | `windows-latest` workflow installs silently into a fresh user profile and runs a smoke test; plus a recorded manual Windows Sandbox run | Partial: CI silent-install smoke test (`windows.yml`); clean-VM check due Phase 7 |
| 18 | Zero AI tokens for normal operation | 2–4 | Network allow-list test: the core's HTTP client only resolves Google OAuth/Drive hosts; with AI disabled there's no classifier provider code path at all | **Enforced (Phase 2)**: `crates/ingest/tests/no_network.rs`: no core crate can reach an HTTP client or AI SDK |
