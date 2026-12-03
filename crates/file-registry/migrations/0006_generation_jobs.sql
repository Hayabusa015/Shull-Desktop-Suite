-- Schema v6: Content Factory jobs (ADR-0022, playbook A3). Additive only.
--
-- The Content Factory outbox is watched like a watched folder, but it is kept in its own table:
-- watched_folders.kind has a CHECK constraint that SQLite can't widen without rebuilding the table,
-- and a rebuild would touch every Inbox item that points at a watched folder. One outbox per profile.
CREATE TABLE generation_outbox (
  id         TEXT PRIMARY KEY CHECK (id = 'outbox'),
  path       TEXT NOT NULL UNIQUE,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- One row per job folder File Butler has read. The ticket itself stays in the job folder; this keeps
-- what File Butler found and the receipt it last wrote. No document contents, no notes.
CREATE TABLE generation_jobs (
  job_id           TEXT PRIMARY KEY,           -- the ticket's jobId, also the folder name
  folder           TEXT NOT NULL,              -- absolute path of the job folder
  ticket_sha256    TEXT,                       -- of job.json's bytes; NULL if it couldn't be read
  state            TEXT NOT NULL CHECK (state IN ('waiting','rejected','mismatch','ready','filing','filed','partly-filed','failed')),
  course           TEXT,
  unit             INTEGER,
  doc_type         TEXT,
  template         TEXT,
  workwork_commit  TEXT,                       -- the commit the ticket was built against
  rules_commit     TEXT,                       -- the commit File Butler checked it against
  created_at       TEXT,                       -- from the ticket
  finished_at      TEXT,                       -- from finished.json
  outcome          TEXT,                       -- completed | cancelled | failed
  attempt          INTEGER,
  receipt_sequence INTEGER NOT NULL DEFAULT 0,
  problems_json    TEXT NOT NULL DEFAULT '[]',
  first_seen       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX generation_jobs_state ON generation_jobs(state);

-- One row per ticket output line, plus one per unexpected file (line IS NULL).
CREATE TABLE generation_job_files (
  id                   INTEGER PRIMARY KEY,
  job_id               TEXT NOT NULL REFERENCES generation_jobs(job_id) ON DELETE CASCADE,
  line                 TEXT,                   -- r1.o2; NULL for a file that matches no line
  resource_line        TEXT,                   -- r1
  intent               TEXT,                   -- new | revision | companion | variant
  scope                TEXT,                   -- section | unit | course
  sections_json        TEXT,
  existing_resource_id TEXT,
  existing_revision_id TEXT,
  role                 TEXT,                   -- student | key
  version              TEXT,
  differentiation      TEXT,
  format               TEXT,
  expected_name        TEXT,
  required             INTEGER NOT NULL DEFAULT 1,
  status               TEXT NOT NULL CHECK (status IN ('missing','matched','unexpected','filing','filed','failed')),
  file_name            TEXT,                   -- the name found in the job folder
  sha256               TEXT,
  ingest_item_id       TEXT REFERENCES ingest_items(id) ON DELETE SET NULL,
  UNIQUE (job_id, line)
);
CREATE INDEX generation_job_files_job ON generation_job_files(job_id);
