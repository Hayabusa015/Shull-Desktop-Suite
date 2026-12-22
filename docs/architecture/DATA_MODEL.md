# File Butler data model (schema v5)

SQLite with `PRAGMA foreign_keys=ON`, `journal_mode=WAL` and `synchronous=FULL` on the journal tables. One database per profile (ADR-0008) plus `app.db`. IDs are ULIDs stored as TEXT. Timestamps are UTC ISO-8601 plus the recording `device_id`.

## app.db
| Table | Key columns |
|---|---|
| `profiles` | id PK, name, kind (`teaching`/`personal`), db_path, root_path, created_at |
| `app_settings` | key PK, value_json |
| `devices` | id PK, name, first_seen, clock_skew_ms (observed against the backup server) |

## profile-<id>.db
| Table | Key columns | Notes |
|---|---|---|
| `schema_migrations` | version PK, applied_at, checksum | Forward-only, numbered SQL files; checksum detects edited migrations |
| `profile_settings` | key PK, value_json | Thresholds, stability timing, AI flag (default off) |
| `rule_pack` | id PK, source_repo, commit_sha, generated_at, payload_json | Teaching only; current = newest row |
| `courses` | id PK, slug UNIQUE, name, accent_token | Seeded from the rule pack, not typed in |
| `units` | id PK, course_id FK, number, title, short_title NULL | UNIQUE(course_id, number) |
| `sections` | id PK, unit_id FK, code (`3.2`), title, short_title NULL | UNIQUE(unit_id, code) |
| `categories` | id PK, name, naming_type NULL, sort | Teaching categories map to NAMING types; personal ones are free |
| `resources` | id PK, title, course_id NULL FK, unit_id NULL FK, section_id NULL FK, category_id FK, doc_type, scope (`section`/`unit`/`course`/`none`), created_at, archived | The persistent identity |
| `variants` | id PK, resource_id FK, is_key, version_letter NULL, differentiation NULL | UNIQUE(resource_id, is_key, version_letter, differentiation) |
| `resource_files` | id PK, variant_id FK, format_role (`source`/`export`/`image`), extension, current_path UNIQUE, current_revision_id FK NULL, favorite, last_opened_at | One visible current file per (variant, format_role, extension) |
| `revisions` | id PK, resource_file_id FK, parent_revision_id NULL FK, sha256, md5, size, store_path NULL, device_id, observed_at, doc_modified_at NULL, provenance (`ingest`/`in-place`/`restore`/`refresh`), pinned, state (`current`/`archived`/`pruned`/`conflict`) | Index (resource_file_id, observed_at) |
| `file_hashes` | sha256 PK, size, first_revision_id FK, seen_count | Exact-duplicate lookup, O(1) |
| `resource_relationships` | id PK, from_resource_id FK, to_resource_id FK, kind | UNIQUE(from, to, kind) |
| `watched_folders` | id PK, path UNIQUE, kind (`downloads`/`ai-output`/`custom`), enabled, recursive, stability_ms | |
| `excluded_paths` | id PK, path UNIQUE, reason | Backup destinations added automatically |
| `classification_rules` | id PK, name, version, enabled, priority, match_json, action_json, created_at, updated_at | Versioned; the editor writes new versions |
| `classification_decisions` | id PK, sha256, resource_id FK, rule_id NULL FK, decided_by (`rule`/`user`/`ai`), confidence, evidence_json, decided_at | Confirmed decisions are reused as a decisive signal |
| `ingest_items` | id PK, watched_folder_id FK, src_path, stage, sha256 NULL, status, error NULL, updated_at | The pipeline state machine; resume point |
| `fs_journal` | id PK, ingest_item_id NULL FK, op, src, dst, expected_sha256, state (`pending`/`done`/`rolled-back`), inverse_json, created_at, completed_at | Intent before act; undo source |
| `backup_providers` | id PK, kind (`drive-desktop`/`drive-api`), config_json, enabled | Credentials are **not** stored here (Credential Manager) |
| `backup_destinations` | id PK, provider_id FK, location, claim_token, allow_listed, claimed_at | UNIQUE(location): one controller |
| `remote_mappings` | resource_file_id PK FK, destination_id FK, remote_id, remote_revision NULL, last_verified_at, verify_state | Reuses the Drive file ID |
| `backup_jobs` | id PK, resource_file_id FK, revision_id FK, destination_id FK, state, attempts, next_attempt_at, resumable_session_uri NULL, bytes_confirmed, last_error | UNIQUE(revision_id, destination_id): idempotent |
| `activity_events` | id PK, at, kind, subject_id NULL, summary, detail_json | Redacted; no content, no tokens |
| `fts_documents` | FTS5(resource_id, title, filename, extracted_text) | Phase 5; contentless option for the personal profile |

## Schema v2 (Phase 2): `migrations/0002_ingest.sql`
| Change | Purpose |
|---|---|
| `watched_folders.course_hint`, `created_at` | A folder can suggest a course (evidence, not proof) |
| `ingest_items.original_name, size, mtime_ms, proposal_json, dest_path, created_at` | The Inbox: what arrived, what File Butler proposes and why, where it went |
| `library_files(path, size, mtime_ms, sha256)` | Incremental content index for exact-duplicate detection; Phase 3 builds resources on it |
| app.db `watch_claims(path, profile_id)` | A folder is watched by one profile only (ADR-0008) |

## Schema v3 (Phase 3): `migrations/0003_resources.sql`
| Change | Purpose |
|---|---|
| `resources.ident_key` (indexed) | How a resource is recognised again: `t|course|scope|code|type` for WorkWork names, `p|folder/stem` otherwise. A hint for the candidate match, never proof on its own |
| `revisions.file_name, claimed_parent, store_kind` | The name the version had; the parent an incoming copy's stamp claimed (lineage audit); `copy` or `link` (adopted files) |
| `resource_files.seen_size, seen_mtime_ms` | The sweep re-hashes a current file only when these change |
| `profile_settings` `device_id`, `stamp_identity` | This computer's id on revisions; whether Office files get the identity stamp (default on) |

The version store is `<library>/.butler/versions/<resource-id>/<revision-id>.<ext>`. Every kept revision, the current one included, has a stored copy verified by SHA-256.

## Schema v4 (Phase 4): `migrations/0004_backup.sql`
| Change | Purpose |
|---|---|
| `backup_manifests(resource_id, destination_id, remote_id, sha256, written_at)` | Where each resource's manifest lives at the destination; rewritten only when its content changes |
| `backup_jobs.created_at, finished_at` | Queue order and "last backup" time |

Job states: `queued`, `retry` (with `next_attempt_at` and backoff), `paused` (sign-in needed), `written` (in a Drive for Desktop folder), `verified` (Drive's md5Checksum matched), `failed` (after 8 attempts), `superseded` (a newer revision replaced it). `remote_mappings.verify_state` is `written`, `verified`, `mismatch` or `remote-missing`.

## Schema v5 (Phase 5): `migrations/0005_search.sql`
| Change | Purpose |
|---|---|
| `fts_docs` FTS5(name, body) | Teaching profile search index; stores text for snippets |
| `fts_private` FTS5(name, body, `content=''`, `contentless_delete=1`) | Personal profile search index; no document text stored |
| `fts_state(id, path UNIQUE, sha256, chars, note, indexed_at)` | Which file each index row is, the content hash it was built from, and why a file has no text |

Rules (`classification_rules`) gain no columns: `match_json` adds `namePattern` and `nameExcludes`, and `action_json` adds `mode` (`file`/`suggest`), all optional and backward compatible.

## Integrity and recovery
- `PRAGMA integrity_check` and `foreign_key_check` run when a library opens and from Settings › Updates & help. Problems go to Activity.
- A consistency sweep checks that every `resource_files.current_path` exists with the hash of its current revision. Drift such as an external edit or delete is registered as a revision or surfaced for review. It's never silently "fixed".
- The DB is backed up nightly with the SQLite online backup API into `.butler\db-backups\` (7 kept). It's never copied while live.
- **DB lost**: Backup → **Rebuild from backup** reads the manifests at the destination and recreates resources, variants, files and revision chains with their original ids (acceptance test 15), reuses any surviving version-store copies, restores missing files, then sweeps. See `docs/user/FILE_BUTLER_GUIDE.md` §Backup.
