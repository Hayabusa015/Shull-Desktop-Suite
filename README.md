# Shull Desktop Suite

Monorepo for the Shull Desktop Suite. **File Butler** is the first application. Repo Command and Content Factory exist as interfaces only.

**Status:** File Butler 0.6.0 (Phase 6: reads documents to identify files with meaningless names, learns rules from Inbox choices, first-run setup assistant, diagnostics report, security review with dependency fixes, 10,000-file soak test; Phase 5: rules editor, search inside documents, bulk rename, Office previews, notifications, start with Windows; Phase 4: Google Drive backup through Drive for Desktop or sign-in, offline queue, refresh between computers, rebuild from backup; Phase 3: version history with restore, Duplicates view; interface polish: Phosphor icons, icon-rail sidebar, buttons that press and load; Find & Import wizard; redesigned interface with drag and drop) on Phase 2: 0.2.0 (automatic intake: watched folders, classification, verified moves, Inbox). Phase 1 (0.1.0) verified on a clean Windows runner.

| Start here | |
|---|---|
| `docs/architecture/PHASE0_PLAN.md` | Audit, conflicts, architecture, phase plan, decisions |
| `docs/architecture/adr/` | ADR-0001 to ADR-0014 |
| `docs/setup/DEVELOPMENT.md` | Build, test, regenerate |
| `docs/user/FILE_BUTLER_GUIDE.md` | Using File Butler |
| `docs/security/SECURITY_AND_PRIVACY.md` | What it can touch |
| `docs/testing/ACCEPTANCE_MATRIX.md` | The 18 acceptance tests and their status |
| `docs/architecture/WORKWORK_FINDINGS.md` | Defects found in WorkWork (report only) |

Authoritative sources this repo consumes and never copies:
- Naming, course structure, Drive layout, brand values: `Hayabusa015/WorkWork`
- Design process and taste defaults: `Hayabusa015/Design-Armoury`
