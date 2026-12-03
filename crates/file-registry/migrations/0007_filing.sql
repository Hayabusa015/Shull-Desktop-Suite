-- Schema v7: the File command for Content Factory jobs (ADR-0022, ADR-0023, playbook A4).
--
-- 1. Companions are new resources linked to the document they go with. resource_relationships.kind
--    has a CHECK constraint, so the table is rebuilt with 'companion-of' added. Nothing references
--    this table, and every existing row is copied.
CREATE TABLE resource_relationships_v7 (
  id               TEXT PRIMARY KEY,
  from_resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  to_resource_id   TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('supports-image','answer-key-of','exported-from','differentiated-from','related','companion-of')),
  UNIQUE (from_resource_id, to_resource_id, kind)
);
INSERT INTO resource_relationships_v7 (id, from_resource_id, to_resource_id, kind)
  SELECT id, from_resource_id, to_resource_id, kind FROM resource_relationships;
DROP TABLE resource_relationships;
ALTER TABLE resource_relationships_v7 RENAME TO resource_relationships;

-- 2. Where a revision came from, when it came from a Content Factory job: "Content Factory job …,
--    WorkWork commit …" in History. revisions.provenance stays 'ingest' (its CHECK can't widen).
CREATE TABLE revision_origins (
  revision_id     TEXT PRIMARY KEY REFERENCES revisions(id) ON DELETE CASCADE,
  job_id          TEXT NOT NULL,
  line            TEXT NOT NULL,
  workwork_commit TEXT
);
CREATE INDEX revision_origins_job ON revision_origins(job_id, line);

-- 3. Every file File Butler has written into Google Drive SHULL Science, by its path there. A name
--    taken by a file that isn't here is someone else's, and is never replaced. 'pending' is written
--    before the bytes are, so an interrupted write is recognised as File Butler's own on Try again.
CREATE TABLE shull_science_copies (
  path             TEXT PRIMARY KEY,           -- relative to the SHULL Science folder, '/' separated
  resource_file_id TEXT REFERENCES resource_files(id) ON DELETE SET NULL,
  revision_id      TEXT,
  sha256           TEXT NOT NULL,              -- of the bytes File Butler wrote (or is writing)
  previous_sha256  TEXT,                       -- what was there before a replace, while pending
  state            TEXT NOT NULL CHECK (state IN ('pending','done')),
  job_id           TEXT,
  written_at       TEXT NOT NULL
);
CREATE INDEX shull_science_copies_file ON shull_science_copies(resource_file_id);

-- 4. What the File command did with each job output, for the receipt and Try again.
ALTER TABLE generation_job_files ADD COLUMN resource_id TEXT;
ALTER TABLE generation_job_files ADD COLUMN revision_id TEXT;
ALTER TABLE generation_job_files ADD COLUMN pc_path TEXT;           -- library-relative
ALTER TABLE generation_job_files ADD COLUMN pc_sha256 TEXT;         -- of the stored copy (stamped, if stamping is on)
ALTER TABLE generation_job_files ADD COLUMN pc_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE generation_job_files ADD COLUMN drive_path TEXT;        -- relative to SHULL Science
ALTER TABLE generation_job_files ADD COLUMN drive_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE generation_job_files ADD COLUMN filed_at TEXT;
ALTER TABLE generation_job_files ADD COLUMN error_json TEXT;        -- {code, message, retryable}
