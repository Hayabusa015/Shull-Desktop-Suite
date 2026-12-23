//! Content index of a library (`library_files`): path, size, mtime, SHA-256. Incremental: a file is
//! re-hashed only when its size or modified time changes. Used for exact-duplicate detection.

use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};

/// How many files one commit writes. With a commit for each file the database was taken from one to the
/// next, and on a slow disk a document being saved meanwhile waited for the whole look.
pub(crate) const AT_ONCE: usize = 100;
/// The pause after a commit with more to come, in which everything else that writes gets its turn. Whoever
/// waits asks every 5 ms.
pub(crate) const TURN: Duration = Duration::from_millis(20);

pub fn mtime_ms(p: &Path) -> i64 {
    size_mtime(p).map(|(_, m)| m).unwrap_or(0)
}

fn size_mtime(p: &Path) -> Option<(i64, i64)> {
    let md = fs::metadata(p).ok()?;
    let mtime = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);
    Some((md.len() as i64, mtime.unwrap_or(0)))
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
    let mut stack = lib.document_folders();
    if stack.is_empty() {
        return Ok(st); // no course folder can be read: Drive is closed or still starting
    }
    // Read before the folders are: what is saved while they're walked isn't taken for a file that's gone.
    let known: Vec<String> = {
        let mut q = db.conn.prepare("SELECT path FROM library_files")?;
        let r = q.query_map([], |r| r.get(0))?;
        r.collect::<Result<_, _>>()?
    };
    let mut seen = HashSet::new();
    let mut read: Vec<Read> = vec![];
    let mut whole = true;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else {
            if lib.is_in_drive() {
                whole = false;
                break;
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
            st.files += 1;
            read.extend(look(db, lib, &rel)?);
            seen.insert(rel);
            if read.len() >= AT_ONCE {
                st.hashed += write(db, lib, &std::mem::take(&mut read))?;
                std::thread::sleep(TURN);
            }
        }
    }
    st.hashed += write(db, lib, &read)?;
    if !whole
        || (lib.is_in_drive() && (!lib.reachable() || (seen.is_empty() && !known.is_empty())))
    {
        return Ok(st); // Drive closed, or its folders haven't loaded yet
    }
    let gone: Vec<&String> = known
        .iter()
        .filter(|k| !seen.contains(*k) && loaded(lib, k))
        .collect();
    for (i, some) in gone.chunks(AT_ONCE).enumerate() {
        if i > 0 {
            std::thread::sleep(TURN);
        }
        st.removed += in_one_commit(db, || {
            for k in some {
                db.conn
                    .execute("DELETE FROM library_files WHERE path=?1", [k])?;
            }
            Ok(some.len() as u32)
        })?;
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

/// A file as it was read, for the index to have.
struct Read {
    rel: String,
    stat: (i64, i64),
    sha: String,
}

/// Read a file, if the index doesn't have it as it is now.
fn look(db: &ProfileDb, lib: &Library, rel: &str) -> rusqlite::Result<Option<Read>> {
    if lib.is_in_drive() && crate::drive_save::waiting(db, rel) {
        return Ok(None); // being saved right now, or cut off: read once it's whole
    }
    if !lib.holds_documents(rel) {
        return Ok(None);
    }
    let p = lib.root().join(rel);
    let Some(stat) = size_mtime(&p) else {
        return Ok(None);
    };
    let had = db
        .conn
        .query_row(
            "SELECT size, mtime_ms FROM library_files WHERE path=?1",
            [rel],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if had == Some(stat) {
        return Ok(None);
    }
    Ok(sha256_file(&p).ok().map(|sha| Read {
        rel: rel.into(),
        stat,
        sha,
    }))
}

/// Write what was read, in one commit; gives how many. A file that isn't as it was read any more is left
/// out: whoever changed it writes it (`add`), or the next look does.
fn write(db: &ProfileDb, lib: &Library, read: &[Read]) -> rusqlite::Result<u32> {
    if read.is_empty() {
        return Ok(0);
    }
    in_one_commit(db, || {
        let mut n = 0;
        for f in read {
            if size_mtime(&lib.root().join(&f.rel)) != Some(f.stat) {
                continue;
            }
            db.conn.execute(
                "INSERT INTO library_files (path, size, mtime_ms, sha256, indexed_at) VALUES (?1,?2,?3,?4,?5)
                 ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime_ms=excluded.mtime_ms, sha256=excluded.sha256, indexed_at=excluded.indexed_at",
                params![f.rel, f.stat.0, f.stat.1, f.sha, file_registry::time::now_rfc3339()],
            )?;
            n += 1;
        }
        Ok(n)
    })
}

/// Do `work` in one commit, or in the caller's if it has one going.
fn in_one_commit(
    db: &ProfileDb,
    work: impl FnOnce() -> rusqlite::Result<u32>,
) -> rusqlite::Result<u32> {
    if !db.conn.is_autocommit() {
        return work();
    }
    let tx = db.conn.unchecked_transaction()?;
    let n = work()?;
    tx.commit()?;
    Ok(n)
}

/// Record one file just written into the library (no re-walk).
pub fn add(db: &ProfileDb, lib: &Library, rel: &str) -> rusqlite::Result<()> {
    write(db, lib, look(db, lib, rel)?.as_slice()).map(|_| ())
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
pub(crate) mod tests {
    use super::*;
    use file_registry::open_profile_db;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Arc;

    /// Counts what this connection commits from now on.
    pub(crate) fn commits(db: &mut ProfileDb) -> Arc<AtomicU32> {
        let n = Arc::new(AtomicU32::new(0));
        let count = n.clone();
        db.conn
            .commit_hook(Some(move || {
                count.fetch_add(1, Ordering::SeqCst);
                false
            }))
            .unwrap();
        n
    }

    #[test]
    fn many_files_are_written_and_forgotten_in_a_few_commits() {
        let d = tempfile::tempdir().unwrap();
        let mut db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        fs::create_dir_all(lib.root().join("Physics/.butler")).unwrap();
        let at = |n: usize| lib.root().join(format!("Physics/1.{n} Lab.pdf"));
        for n in 0..250 {
            fs::write(at(n), n.to_string()).unwrap();
        }
        let commits = commits(&mut db);
        let s = refresh(&db, &lib).unwrap();
        assert_eq!((s.files, s.hashed, commits.load(Ordering::SeqCst)), (250, 250, 3));
        for n in 0..150 {
            fs::remove_file(at(n)).unwrap();
        }
        let s = refresh(&db, &lib).unwrap();
        assert_eq!((s.hashed, s.removed, commits.load(Ordering::SeqCst)), (0, 150, 5));
        assert_eq!(refresh(&db, &lib).unwrap().removed, 0);
        assert_eq!(commits.load(Ordering::SeqCst), 5, "nothing to write, nothing written");
    }

    #[test]
    fn a_file_that_changed_since_it_was_read_is_left_to_whoever_changed_it() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        fs::create_dir_all(lib.root().join("Physics/.butler")).unwrap();
        let (a, b) = ("Physics/a.pdf", "Physics/b.pdf");
        for rel in [a, b] {
            fs::write(lib.root().join(rel), b"as it was").unwrap();
        }
        let read = [look(&db, &lib, a).unwrap().unwrap(), look(&db, &lib, b).unwrap().unwrap()];
        // Another part of File Butler saves a new version of one of them before the look has written it.
        fs::write(lib.root().join(a), b"the new version").unwrap();
        add(&db, &lib, a).unwrap();
        let new = sha256_file(&lib.root().join(a)).unwrap();
        assert_eq!(write(&db, &lib, &read).unwrap(), 1, "only the one that is still the same");
        assert_eq!(find_by_hash(&db, &new).unwrap().as_deref(), Some(a));
        assert_eq!(find_by_hash(&db, &read[0].sha).unwrap().as_deref(), Some(b));
    }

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
