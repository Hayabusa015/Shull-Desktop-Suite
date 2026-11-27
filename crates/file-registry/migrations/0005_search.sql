-- Schema v5: Phase 5 full-text search (ADR-0018). Additive only.

-- Teaching profile: text is stored so results can show the matching words.
CREATE VIRTUAL TABLE fts_docs USING fts5(name, body, tokenize = 'unicode61 remove_diacritics 2');
-- Personal profile: contentless. Words are findable, but no document text is kept in the database.
CREATE VIRTUAL TABLE fts_private USING fts5(name, body, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');

-- Which library file each index row belongs to, and the content it was built from.
CREATE TABLE fts_state (
  id         INTEGER PRIMARY KEY,       -- = rowid in fts_docs / fts_private
  path       TEXT NOT NULL UNIQUE,      -- library-relative
  sha256     TEXT NOT NULL,
  chars      INTEGER NOT NULL,          -- characters of text indexed (0 = name only)
  note       TEXT,                      -- why there's no text ("scanned PDF", "too large", ...)
  indexed_at TEXT NOT NULL
);
