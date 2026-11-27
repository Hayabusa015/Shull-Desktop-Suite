-- Schema v2: Phase 2 ingestion. Additive only (v1 is never edited).

-- A watched folder can suggest a course ("AI output - Chemistry"). Evidence, not proof.
ALTER TABLE watched_folders ADD COLUMN course_hint TEXT;
ALTER TABLE watched_folders ADD COLUMN created_at TEXT;

-- Ingest items gain what the Inbox needs.
ALTER TABLE ingest_items ADD COLUMN original_name TEXT;
ALTER TABLE ingest_items ADD COLUMN size INTEGER;
ALTER TABLE ingest_items ADD COLUMN mtime_ms INTEGER;
ALTER TABLE ingest_items ADD COLUMN proposal_json TEXT;   -- classification + placement, or the reason it stopped
ALTER TABLE ingest_items ADD COLUMN dest_path TEXT;       -- library-relative, once filed
ALTER TABLE ingest_items ADD COLUMN created_at TEXT;
CREATE INDEX ingest_items_src ON ingest_items(src_path, sha256);

-- Content index of the library, for exact-duplicate detection (Phase 3 builds resources on it).
CREATE TABLE library_files (
  path       TEXT PRIMARY KEY,      -- library-relative, '/'-separated
  size       INTEGER NOT NULL,
  mtime_ms   INTEGER NOT NULL,
  sha256     TEXT NOT NULL,
  indexed_at TEXT NOT NULL
);
CREATE INDEX library_files_sha ON library_files(sha256);
