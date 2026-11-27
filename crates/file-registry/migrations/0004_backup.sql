-- Schema v4: Phase 4 backup (ADR-0005, ADR-0017). Additive only.

-- Where each resource's manifest lives at the destination (for update-in-place, never duplicates).
CREATE TABLE backup_manifests (
  resource_id    TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  destination_id TEXT NOT NULL REFERENCES backup_destinations(id) ON DELETE CASCADE,
  remote_id      TEXT NOT NULL,
  sha256         TEXT NOT NULL,   -- of the manifest JSON last written: unchanged manifests aren't rewritten
  written_at     TEXT NOT NULL,
  PRIMARY KEY (resource_id, destination_id)
);

ALTER TABLE backup_jobs ADD COLUMN created_at TEXT;
ALTER TABLE backup_jobs ADD COLUMN finished_at TEXT;
CREATE INDEX backup_jobs_state ON backup_jobs(state, next_attempt_at);
