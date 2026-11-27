-- Schema v3: Phase 3 resource identity and revisions (ADR-0004, ADR-0016). Additive only.

-- How a resource is recognised again. Teaching: "t|<course>|<scope>|<code or unit>|<type>";
-- personal/unclassified: "p|<folder>/<normalised stem>". A key is a hint for the conservative
-- candidate match, never proof on its own: a match also needs the same variant and format.
ALTER TABLE resources ADD COLUMN ident_key TEXT;
CREATE INDEX resources_ident ON resources(ident_key);

-- Every revision's library path at the time it was current (for history display), and the claim an
-- incoming copy made about its parent (embedded ButlerRevision), kept for lineage audits.
ALTER TABLE revisions ADD COLUMN file_name TEXT;
ALTER TABLE revisions ADD COLUMN claimed_parent TEXT;
-- How the stored copy was made: 'copy' (independent bytes) or 'link' (hard link, used only when an
-- existing library file is first adopted). A stored copy is re-verified by hash before every use.
ALTER TABLE revisions ADD COLUMN store_kind TEXT;
-- Last observed size and mtime of the current file, so the consistency sweep re-hashes only on change.
ALTER TABLE resource_files ADD COLUMN seen_size INTEGER;
ALTER TABLE resource_files ADD COLUMN seen_mtime_ms INTEGER;
CREATE INDEX resource_files_variant ON resource_files(variant_id);
