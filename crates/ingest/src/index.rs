//! Content index of a library (`library_files`): path, size, mtime, SHA-256. Incremental: a file is
//! re-hashed only when its size or modified time changes. Used for exact-duplicate detection.

use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

pub fn mtime_ms(p: &Path) -> i64 {
    fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Default)]
pub struct IndexStats {
    pub files: u32,
    pub hashed: u32,
    pub removed: u32,
}

/// Bring the index up to date with the library folder. For a library in Google Drive that can't be
/// read just now (Drive closed or still starting), the index stays as it was: its documents are out
/// of reach, not gone.
pub fn refresh(db: &ProfileDb, lib: &Library) -> rusqlite::Result<IndexStats> {
    let mut st = IndexStats::default();
    let mut seen = HashSet::new();
    let mut stack = lib.document_folders();
    if stack.is_empty() {
        return Ok(st); // no course folder can be read: Drive is closed or still starting
    }
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else {
            if lib.is_in_drive() {
                return Ok(st);
            }
            continue;
        };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == BUTLER_DIR || crate::filters::is_ignored(&name) {
                continue;
            }
            let p = e.path();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                stack.push(p);
                continue;
            }
            let rel = rel_path(lib, &p);
            seen.insert(rel.clone());
            st.files += 1;
            upsert(db, lib, &rel, &mut st)?;
        }
    }
    let known: Vec<String> = {
        let mut q = db.conn.prepare("SELECT path FROM library_files")?;
        let r = q.query_map([], |r| r.get(0))?;
        r.collect::<Result<_, _>>()?
    };
    if lib.is_in_drive() && (!lib.reachable() || (seen.is_empty() && !known.is_empty())) {
        return Ok(st); // Drive closed, or its folders haven't loaded yet
    }
    for k in known.into_iter().filter(|k| !seen.contains(k) && loaded(lib, k)) {
        db.conn
            .execute("DELETE FROM library_files WHERE path=?1", [k])?;
        st.removed += 1;
    }
    Ok(st)
}

/// Can it be told whether the document at `rel` is there? In Google Drive, not while its course folder
/// isn't: Drive shows folders as it loads them, and a whole course is never just gone.
pub(crate) fn loaded(lib: &Library, rel: &str) -> bool {
    !lib.is_in_drive()
        || lib
            .root()
            .join(rel.split('/').next().unwrap_or_default())
            .is_dir()
}

fn upsert(db: &ProfileDb, lib: &Library, rel: &str, st: &mut IndexStats) -> rusqlite::Result<()> {
    if lib.is_in_drive() && crate::drive_save::waiting(db, rel) {
        return Ok(()); // being saved right now, or cut off: read once it's whole
    }
    if !lib.holds_documents(rel) {
        return Ok(());
    }
    let p = lib.root().join(rel);
    let Ok(md) = fs::metadata(&p) else {
        return Ok(());
    };
    let (size, mtime) = (md.len() as i64, mtime_ms(&p));
    let cur: Option<(i64, i64)> = db
        .conn
        .query_row(
            "SELECT size, mtime_ms FROM library_files WHERE path=?1",
            [rel],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if cur == Some((size, mtime)) {
        return Ok(());
    }
    if let Ok(sha) = sha256_file(&p) {
        db.conn.execute(
            "INSERT INTO library_files (path, size, mtime_ms, sha256, indexed_at) VALUES (?1,?2,?3,?4,?5)
             ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime_ms=excluded.mtime_ms, sha256=excluded.sha256, indexed_at=excluded.indexed_at",
            params![rel, size, mtime, sha, file_registry::time::now_rfc3339()],
        )?;
        st.hashed += 1;
    }
    Ok(())
}

/// Record one file just written into the library (no re-walk).
pub fn add(db: &ProfileDb, lib: &Library, rel: &str) -> rusqlite::Result<()> {
    upsert(db, lib, rel, &mut IndexStats::default())
}

/// The library path of a file with this exact content, if any.
pub fn find_by_hash(db: &ProfileDb, sha: &str) -> rusqlite::Result<Option<String>> {
    db.conn
        .query_row(
            "SELECT path FROM library_files WHERE sha256=?1 ORDER BY path LIMIT 1",
            [sha],
            |r| r.get(0),
        )
        .optional()
}

pub fn rel_path(lib: &Library, p: &Path) -> String {
    p.strip_prefix(lib.root())
        .unwrap_or(p)
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;

    #[test]
    fn incremental_index_finds_duplicates_and_forgets_removed_files() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        fs::create_dir_all(lib.root().join("Physics/.butler")).unwrap();
        fs::write(lib.root().join("Physics/a.pdf"), b"A").unwrap();
        fs::write(lib.root().join("Physics/~$lock.docx"), b"L").unwrap();
        let s = refresh(&db, &lib).unwrap();
        assert_eq!((s.files, s.hashed), (1, 1));
        let s = refresh(&db, &lib).unwrap();
        assert_eq!(s.hashed, 0, "unchanged files are not re-hashed");
        let sha = sha256_file(&lib.root().join("Physics/a.pdf")).unwrap();
        assert_eq!(
            find_by_hash(&db, &sha).unwrap().as_deref(),
            Some("Physics/a.pdf")
        );
        fs::remove_file(lib.root().join("Physics/a.pdf")).unwrap();
        assert_eq!(refresh(&db, &lib).unwrap().removed, 1);
        assert_eq!(find_by_hash(&db, &sha).unwrap(), None);
    }
}
