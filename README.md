# Shull Desktop Suite

**File Butler** organizes local libraries and manages backup. **Content Factory** creates teaching materials and sends them to File Butler through a shared outbox. Repo Command remains an interface.

On screen they are one app, **Fenix**, and its parts have their own names. In code, folders, commits and what the creators are told, everything keeps the name on the right.

| On screen | What it is | Everywhere else |
|---|---|---|
| **Fenix** | the app | Content Factory (`apps/content-factory`) with File Butler's screens in it |
| **Nest** | names, saves and finds the files | File Butler (`apps/file-butler`, `crates`; Windows lists it as Shull File Butler) |
| **Ember** | the rules, templates and curriculum | `Hayabusa015/WorkWork` |
| **Plume** | the design library | `Hayabusa015/Design-Armoury` |

File Butler 0.8.0 brings Teaching and Personal into one sidebar. See [Home and school](docs/user/FILE_BUTLER_GUIDE.md#home-and-school) to link two PCs through a private Drive for Desktop folder.

In File Butler, open **Settings → Storage & sync** with a Teaching profile to compare the outbox, library and SHULL Science paths. See the [user guide](docs/user/FILE_BUTLER_GUIDE.md) for filing and backup checks.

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
