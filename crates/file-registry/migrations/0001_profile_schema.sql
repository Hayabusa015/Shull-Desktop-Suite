-- File Butler profile database, schema v1. docs/architecture/DATA_MODEL.md is the description;
-- this file is the definition. Forward-only: never edit an applied migration (checksummed).

CREATE TABLE profile_settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE TABLE rule_pack (
  id           TEXT PRIMARY KEY,
  source_repo  TEXT NOT NULL,
  commit_sha   TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  loaded_at    TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE courses (
  id     TEXT PRIMARY KEY,
  slug   TEXT NOT NULL UNIQUE,
  name   TEXT NOT NULL,
  code   TEXT NOT NULL
);

CREATE TABLE units (
  id          TEXT PRIMARY KEY,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  number      INTEGER NOT NULL,
  title       TEXT NOT NULL,
  short_title TEXT,
  UNIQUE (course_id, number)
);

CREATE TABLE sections (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  code        TEXT NOT NULL,
  title       TEXT NOT NULL,
  short_title TEXT,
  UNIQUE (unit_id, code)
);

CREATE TABLE categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  naming_type TEXT,          -- the WorkWork NAMING type this category is (teaching); NULL for free categories
  sort        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE resources (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  course_id   TEXT REFERENCES courses(id),
  unit_id     TEXT REFERENCES units(id),
  section_id  TEXT REFERENCES sections(id),
  category_id TEXT REFERENCES categories(id),   -- NULL = unclassified
  doc_type    TEXT,
  scope       TEXT NOT NULL DEFAULT 'none' CHECK (scope IN ('section','unit','course','none')),
  created_at  TEXT NOT NULL,
  archived    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX resources_course_unit ON resources(course_id, unit_id, section_id);

CREATE TABLE variants (
  id              TEXT PRIMARY KEY,
  resource_id     TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  is_key          INTEGER NOT NULL DEFAULT 0,
  version_letter  TEXT NOT NULL DEFAULT '',
  differentiation TEXT NOT NULL DEFAULT '',
  UNIQUE (resource_id, is_key, version_letter, differentiation)
);

CREATE TABLE resource_files (
  id                  TEXT PRIMARY KEY,
  variant_id          TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  format_role         TEXT NOT NULL CHECK (format_role IN ('source','export','image')),
  extension           TEXT NOT NULL,
  current_path        TEXT NOT NULL UNIQUE,
  current_revision_id TEXT REFERENCES revisions(id) DEFERRABLE INITIALLY DEFERRED,
  favorite            INTEGER NOT NULL DEFAULT 0,
  last_opened_at      TEXT,
  UNIQUE (variant_id, format_role, extension)
);

CREATE TABLE revisions (
  id                 TEXT PRIMARY KEY,
  resource_file_id   TEXT NOT NULL REFERENCES resource_files(id) ON DELETE CASCADE,
  parent_revision_id TEXT REFERENCES revisions(id),
  sha256             TEXT NOT NULL,
  md5                TEXT,
  size               INTEGER NOT NULL,
  store_path         TEXT,
  device_id          TEXT NOT NULL,
  observed_at        TEXT NOT NULL,
  doc_modified_at    TEXT,
  provenance         TEXT NOT NULL CHECK (provenance IN ('ingest','in-place','restore','refresh','manual')),
  pinned             INTEGER NOT NULL DEFAULT 0,
  state              TEXT NOT NULL CHECK (state IN ('current','archived','pruned','conflict'))
);
CREATE INDEX revisions_file_time ON revisions(resource_file_id, observed_at);
CREATE INDEX revisions_sha ON revisions(sha256);

CREATE TABLE file_hashes (
  sha256            TEXT PRIMARY KEY,
  size              INTEGER NOT NULL,
  first_revision_id TEXT REFERENCES revisions(id),
  seen_count        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE resource_relationships (
  id               TEXT PRIMARY KEY,
  from_resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  to_resource_id   TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('supports-image','answer-key-of','exported-from','differentiated-from','related')),
  UNIQUE (from_resource_id, to_resource_id, kind)
);

CREATE TABLE watched_folders (
  id           TEXT PRIMARY KEY,
  path         TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('downloads','ai-output','custom')),
  enabled      INTEGER NOT NULL DEFAULT 1,
  recursive    INTEGER NOT NULL DEFAULT 0,
  stability_ms INTEGER NOT NULL DEFAULT 3000
);

CREATE TABLE excluded_paths (
  id     TEXT PRIMARY KEY,
  path   TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL
);

CREATE TABLE classification_rules (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  enabled     INTEGER NOT NULL DEFAULT 0,
  priority    INTEGER NOT NULL DEFAULT 100,
  match_json  TEXT NOT NULL,
  action_json TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE classification_decisions (
  id            TEXT PRIMARY KEY,
  sha256        TEXT NOT NULL,
  resource_id   TEXT REFERENCES resources(id) ON DELETE SET NULL,
  rule_id       TEXT REFERENCES classification_rules(id) ON DELETE SET NULL,
  decided_by    TEXT NOT NULL CHECK (decided_by IN ('rule','user','ai')),
  confidence    REAL NOT NULL,
  evidence_json TEXT NOT NULL,
  decided_at    TEXT NOT NULL
);
CREATE INDEX classification_decisions_sha ON classification_decisions(sha256);

CREATE TABLE ingest_items (
  id                TEXT PRIMARY KEY,
  watched_folder_id TEXT REFERENCES watched_folders(id) ON DELETE SET NULL,
  src_path          TEXT NOT NULL,
  stage             TEXT NOT NULL,
  sha256            TEXT,
  status            TEXT NOT NULL,
  error             TEXT,
  updated_at        TEXT NOT NULL
);
CREATE INDEX ingest_items_status ON ingest_items(status, stage);

CREATE TABLE fs_journal (
  id              TEXT PRIMARY KEY,
  ingest_item_id  TEXT REFERENCES ingest_items(id) ON DELETE SET NULL,
  op              TEXT NOT NULL,
  src             TEXT,
  dst             TEXT,
  expected_sha256 TEXT,
  state           TEXT NOT NULL CHECK (state IN ('pending','done','rolled-back')),
  inverse_json    TEXT,
  created_at      TEXT NOT NULL,
  completed_at    TEXT
);
CREATE INDEX fs_journal_pending ON fs_journal(state) WHERE state = 'pending';

CREATE TABLE backup_providers (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('drive-desktop','drive-api')),
  config_json TEXT NOT NULL,   -- never credentials: those live in Windows Credential Manager
  enabled     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE backup_destinations (
  id           TEXT PRIMARY KEY,
  provider_id  TEXT NOT NULL REFERENCES backup_providers(id) ON DELETE RESTRICT,
  location     TEXT NOT NULL UNIQUE,   -- one controlling provider per destination (ADR-0005)
  claim_token  TEXT NOT NULL,
  allow_listed INTEGER NOT NULL DEFAULT 0,
  claimed_at   TEXT NOT NULL
);

CREATE TABLE remote_mappings (
  resource_file_id TEXT PRIMARY KEY REFERENCES resource_files(id) ON DELETE CASCADE,
  destination_id   TEXT NOT NULL REFERENCES backup_destinations(id) ON DELETE RESTRICT,
  remote_id        TEXT NOT NULL,
  remote_revision  TEXT,
  last_verified_at TEXT,
  verify_state     TEXT NOT NULL DEFAULT 'unverified'
);

CREATE TABLE backup_jobs (
  id                    TEXT PRIMARY KEY,
  resource_file_id      TEXT NOT NULL REFERENCES resource_files(id) ON DELETE CASCADE,
  revision_id           TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
  destination_id        TEXT NOT NULL REFERENCES backup_destinations(id) ON DELETE RESTRICT,
  state                 TEXT NOT NULL,
  attempts              INTEGER NOT NULL DEFAULT 0,
  next_attempt_at       TEXT,
  resumable_session_uri TEXT,
  bytes_confirmed       INTEGER NOT NULL DEFAULT 0,
  last_error            TEXT,
  UNIQUE (revision_id, destination_id)   -- idempotent: one job per revision per destination
);

CREATE TABLE activity_events (
  id          TEXT PRIMARY KEY,
  at          TEXT NOT NULL,
  kind        TEXT NOT NULL,
  subject_id  TEXT,
  summary     TEXT NOT NULL,   -- never document content, never tokens (ADR-0007)
  detail_json TEXT
);
CREATE INDEX activity_events_at ON activity_events(at);
