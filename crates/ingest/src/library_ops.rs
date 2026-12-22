//! Manual library operations that change files: drag-and-drop moves inside the library, and imports
//! dropped in from outside it. Both go through the journaled, verified transaction (ADR-0006) or, for
//! a library in Google Drive, one write or one rename (ADR-0029). Nothing is ever overwritten: a name
//! already taken gets " (2)", " (3)"..., like Explorer's "keep both". Imports are verified copies;
//! the original is left where it was.

use crate::drive_save;
use crate::index;
use crate::txn::{self, Options, Release};
use file_registry::library::{sha256_file, validate_name, BUTLER_DIR};
use file_registry::{Library, ProfileDb};
use rusqlite::params;
use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use ts_rs::TS;

/// Release that keeps the source: turns a verified move into a verified copy.
pub struct KeepSource;
impl Release for KeepSource {
    fn release(&self, _src: &Path) -> io::Result<()> {
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct OpResult {
    /// Library-relative path for a move, absolute path for an import.
    pub source: String,
    /// Library-relative destination, when it succeeded.
    pub dest: Option<String>,
    pub error: Option<String>,
    /// True when the name was changed to avoid overwriting something.
    pub renamed: bool,
    /// An import found an identical file already at the destination and skipped it (0.6.1).
    pub already_there: bool,
}

pub fn unique_path(dir: &Path, name: &str) -> (PathBuf, bool) {
    let p = dir.join(name);
    if !p.exists() {
        return (p, false);
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 && !dir.join(name).is_dir() => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (
        (2..)
            .map(|n| dir.join(format!("{stem} ({n}){ext}")))
            .find(|p| !p.exists())
            .unwrap(),
        true,
    )
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}

/// The library folder documents are dropped on. In SHULL Science nothing is kept loose at the top.
fn destination(lib: &Library, rel: &str) -> Result<PathBuf, String> {
    let dir = lib.resolve(rel).map_err(|e| e.to_string())?;
    if lib.is_in_drive() && dir == lib.root() {
        return Err(IN_A_COURSE.into());
    }
    if !dir.is_dir() {
        return Err(format!("{rel} isn't a folder"));
    }
    Ok(dir)
}

/// Said when a document would go beside the course folders in SHULL Science.
pub(crate) const IN_A_COURSE: &str =
    "SHULL Science keeps documents in its course folders. Choose one of them.";

/// Copy a file from outside to `dst`, a free name in the library, checked against the original, which
/// stays where it is. Returns its library path.
pub(crate) fn copy_in(
    db: &ProfileDb,
    lib: &Library,
    src: &Path,
    dst: &Path,
    sha: &str,
) -> Result<String, String> {
    let rel = index::rel_path(lib, dst);
    if lib.is_in_drive() {
        drive_save::save(db, lib, &rel, src, sha, None)
            .map_err(|e| e.message(&rel))?
            .done();
    } else {
        let o = Options {
            force_copy: true,
            ..Default::default()
        };
        txn::move_file(db, src, dst, sha, None, &KeepSource, o).map_err(|e| e.to_string())?;
    }
    let _ = index::add(db, lib, &rel);
    Ok(rel)
}

/// Rename a folder, or a document in Google Drive (one rename keeps Google's link to it), without ever
/// replacing anything, journaled.
fn move_dir(db: &ProfileDb, src: &Path, dst: &Path) -> Result<(), String> {
    let id = ulid::Ulid::new().to_string();
    db.conn
        .execute(
            "INSERT INTO fs_journal (id, op, src, dst, state, created_at) VALUES (?1,'move-dir',?2,?3,'pending',?4)",
            params![id, src.to_string_lossy(), dst.to_string_lossy(), now()],
        )
        .map_err(|e| e.to_string())?;
    let r = if dst.exists() {
        Err(format!("{} already exists", dst.display()))
    } else {
        fs::rename(src, dst).map_err(|e| txn::explain_io(&e))
    };
    let state = if r.is_ok() { "done" } else { "rolled-back" };
    let _ = db.conn.execute(
        "UPDATE fs_journal SET state=?1, completed_at=?2 WHERE id=?3",
        params![state, now(), id],
    );
    r
}

pub fn reindex_prefix(db: &ProfileDb, old: &str, new: &str) {
    crate::resources::on_moved(db, old, new);
    let _ = db.conn.execute(
        "UPDATE library_files SET path = ?2 || substr(path, length(?1) + 1) WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/'",
        params![old, new],
    );
}

/// Move library entries (files or folders) into another library folder.
pub fn move_entries(
    db: &ProfileDb,
    lib: &Library,
    paths: &[String],
    dest_rel: &str,
    release: &dyn Release,
) -> Vec<OpResult> {
    let mut out = Vec::new();
    let dest = match destination(lib, dest_rel) {
        Ok(d) => d,
        Err(e) => {
            return paths
                .iter()
                .map(|p| OpResult {
                    source: p.clone(),
                    dest: None,
                    error: Some(e.clone()),
                    renamed: false,
                    already_there: false,
                })
                .collect()
        }
    };
    drive_save::finish(db, lib); // a document that was cut off is made whole before it's moved
    for rel in paths {
        let res = (|| -> Result<(String, bool), String> {
            let src = lib.resolve(rel).map_err(|e| e.to_string())?;
            if !src.exists() || src == lib.root() {
                return Err("not found".into());
            }
            if src.parent() == Some(dest.as_path()) {
                return Err("already in that folder".into());
            }
            if src.is_dir() && dest.starts_with(&src) {
                return Err("a folder can't be moved into itself".into());
            }
            let name = src
                .file_name()
                .ok_or("bad name")?
                .to_string_lossy()
                .to_string();
            let (dst, renamed) = unique_path(&dest, &name);
            let new_rel = index::rel_path(lib, &dst);
            if src.is_dir() || lib.is_in_drive() {
                move_dir(db, &src, &dst)?;
                reindex_prefix(db, rel, &new_rel);
            } else {
                let sha = sha256_file(&src).map_err(|e| e.to_string())?;
                txn::move_file(db, &src, &dst, &sha, None, release, Options::default())
                    .map_err(|e| e.to_string())?;
                reindex_prefix(db, rel, &new_rel);
            }
            let _ = db.log_activity("library.moved", &format!("Moved {rel} → {new_rel}"), None);
            Ok((new_rel, renamed))
        })();
        out.push(match res {
            Ok((d, renamed)) => OpResult {
                source: rel.clone(),
                dest: Some(d),
                error: None,
                renamed,
                already_there: false,
            },
            Err(e) => OpResult {
                source: rel.clone(),
                dest: None,
                error: Some(e),
                renamed: false,
                already_there: false,
            },
        });
    }
    out
}

const IMPORT_CAP: usize = 5000;

/// Copy files or folders from outside the library into a library folder (verified; source untouched).
pub fn import(db: &ProfileDb, lib: &Library, sources: &[PathBuf], dest_rel: &str) -> Vec<OpResult> {
    let mut out = Vec::new();
    let dest = match destination(lib, dest_rel) {
        Ok(d) => d,
        Err(e) => {
            return sources
                .iter()
                .map(|p| OpResult {
                    source: p.display().to_string(),
                    dest: None,
                    error: Some(e.clone()),
                    renamed: false,
                    already_there: false,
                })
                .collect()
        }
    };
    let mut budget = IMPORT_CAP;
    for src in sources {
        import_one(db, lib, src, &dest, &mut out, &mut budget, true);
    }
    out
}

fn import_one(
    db: &ProfileDb,
    lib: &Library,
    src: &Path,
    dest: &Path,
    out: &mut Vec<OpResult>,
    budget: &mut usize,
    top: bool,
) {
    let label = src.display().to_string();
    let fail = |out: &mut Vec<OpResult>, e: String| {
        out.push(OpResult {
            source: label.clone(),
            dest: None,
            error: Some(e),
            renamed: false,
            already_there: false,
        })
    };
    if *budget == 0 {
        return fail(out, format!("stopped after {IMPORT_CAP} files"));
    }
    let Some(name) = src.file_name().map(|n| n.to_string_lossy().to_string()) else {
        return fail(out, "no name".into());
    };
    if name == BUTLER_DIR || crate::filters::is_ignored(&name) {
        if top {
            fail(out, "temporary or system file: skipped".into());
        }
        return;
    }
    if let Err(e) = validate_name(&name) {
        return fail(out, e.to_string());
    }
    // A drop of something already inside this library is a move, not an import.
    if let Ok(c) = file_registry::paths::canonical(src) {
        if c.starts_with(lib.root()) {
            return fail(
                out,
                "already in the library: drag it inside the app to move it".into(),
            );
        }
    }
    let Ok(md) = fs::symlink_metadata(src) else {
        return fail(out, "not found".into());
    };
    if md.file_type().is_symlink() {
        return fail(out, "shortcuts and links aren't imported".into());
    }
    // A folder that's already there is merged into, not copied again as "Folder (2)" (0.6.1).
    let existing = dest.join(&name);
    if md.is_dir() && existing.is_dir() {
        let Ok(rd) = fs::read_dir(src) else {
            return fail(out, "can't read folder".into());
        };
        let mut kids: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        kids.sort();
        for k in kids {
            import_one(db, lib, &k, &existing, out, budget, false);
        }
        return;
    }
    let sha = if md.is_file() {
        sha256_file(src).ok()
    } else {
        None
    };
    // The identical file is already here: skip it rather than make "name (2)".
    if let (Some(sha), true) = (&sha, existing.is_file()) {
        if sha256_file(&existing).ok().as_ref() == Some(sha) {
            out.push(OpResult {
                source: label,
                dest: Some(index::rel_path(lib, &existing)),
                error: None,
                renamed: false,
                already_there: true,
            });
            return;
        }
    }
    let (dst, renamed) = unique_path(dest, &name);
    if md.is_dir() {
        if let Err(e) = fs::create_dir(&dst) {
            return fail(out, e.to_string());
        }
        let Ok(rd) = fs::read_dir(src) else {
            return fail(out, "can't read folder".into());
        };
        let mut kids: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        kids.sort();
        for k in kids {
            import_one(db, lib, &k, &dst, out, budget, false);
        }
        if top {
            let rel = index::rel_path(lib, &dst);
            let _ = db.log_activity(
                "library.imported",
                &format!("Imported folder {name} → {rel}"),
                None,
            );
        }
        return;
    }
    let res = sha
        .ok_or_else(|| "can't read file".to_string())
        .and_then(|sha| copy_in(db, lib, src, &dst, &sha));
    *budget -= 1;
    match res {
        Ok(rel) => {
            if top {
                let _ = db.log_activity(
                    "library.imported",
                    &format!("Imported {name} → {rel}"),
                    None,
                );
            }
            out.push(OpResult {
                source: label,
                dest: Some(rel),
                error: None,
                renamed,
                already_there: false,
            });
        }
        Err(e) => fail(out, e),
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub is_folder: bool,
    /// Matching words from inside the file (teaching profile), with « » around each match.
    #[serde(default)]
    pub snippet: Option<String>,
    /// Found by the words inside the file, not its name.
    #[serde(default)]
    pub in_text: bool,
}

/// Name search over the library (fresh walk, case-insensitive, all words must match).
pub fn search(lib: &Library, query: &str, limit: usize) -> Vec<SearchHit> {
    search_names(lib.root(), query, limit)
}

/// Read only directory entries under a configured library root, never files or databases.
pub fn search_names(root: &Path, query: &str, limit: usize) -> Vec<SearchHit> {
    let words: Vec<String> = query.split_whitespace().map(|w| w.to_lowercase()).collect();
    if words.is_empty() {
        return vec![];
    }
    let mut hits = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(d) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 50_000 || hits.len() >= limit {
                return hits;
            }
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || crate::filters::is_ignored(&name) {
                continue;
            }
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let l = name.to_lowercase();
            if words.iter().all(|w| l.contains(w)) {
                hits.push(SearchHit {
                    path: e
                        .path()
                        .strip_prefix(root)
                        .unwrap_or_else(|_| Path::new(""))
                        .to_string_lossy()
                        .replace('\\', "/"),
                    name: name.clone(),
                    is_folder: ft.is_dir(),
                    snippet: None,
                    in_text: false,
                });
            }
            if ft.is_dir() {
                stack.push(e.path());
            }
        }
    }
    hits.sort_by(|a, b| {
        b.is_folder
            .cmp(&a.is_folder)
            .then(a.path.len().cmp(&b.path.len()))
    });
    hits
}

/// Names first (folders, then files), then files found by the words inside them.
pub fn search_all(
    db: &ProfileDb,
    lib: &Library,
    private: bool,
    query: &str,
    limit: usize,
) -> Vec<SearchHit> {
    let mut hits = search(lib, query, limit);
    let have: std::collections::HashSet<String> = hits.iter().map(|h| h.path.clone()).collect();
    if let Ok(content) = crate::search::query(db, private, query, limit) {
        for c in content {
            if let Some(h) = hits.iter_mut().find(|h| h.path == c.path) {
                if h.snippet.is_none() {
                    h.snippet = c.snippet.clone();
                }
                continue;
            }
            if !have.contains(&c.path) && c.in_text && hits.len() < limit * 2 {
                hits.push(SearchHit {
                    path: c.path,
                    name: c.name,
                    is_folder: false,
                    snippet: c.snippet,
                    in_text: true,
                });
            }
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;

    fn env() -> (tempfile::TempDir, ProfileDb, Library) {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        fs::create_dir_all(lib.root().join("A/Sub")).unwrap();
        fs::create_dir_all(lib.root().join("B")).unwrap();
        fs::write(lib.root().join("A/one.pdf"), b"one").unwrap();
        fs::write(lib.root().join("B/one.pdf"), b"other one").unwrap();
        (d, db, lib)
    }

    #[test]
    fn moves_files_and_folders_keeping_both_on_collision() {
        let (_d, db, lib) = env();
        index::refresh(&db, &lib).unwrap();
        let r = move_entries(&db, &lib, &["A/one.pdf".into()], "B", &KeepSource);
        assert_eq!(r[0].dest.as_deref(), Some("B/one (2).pdf"));
        assert!(r[0].renamed);
        assert_eq!(
            fs::read(lib.root().join("B/one.pdf")).unwrap(),
            b"other one",
            "never overwritten"
        );
        let r = move_entries(&db, &lib, &["A/Sub".into()], "B", &KeepSource);
        assert_eq!(r[0].dest.as_deref(), Some("B/Sub"));
        let indexed: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM library_files WHERE path='B/one (2).pdf'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(indexed, 1, "index follows the move");
    }

    #[test]
    fn refuses_moving_a_folder_into_itself_or_outside() {
        let (_d, db, lib) = env();
        let r = move_entries(&db, &lib, &["A".into()], "A/Sub", &KeepSource);
        assert!(r[0].error.as_deref().unwrap().contains("into itself"));
        let r = move_entries(&db, &lib, &["../x".into()], "B", &KeepSource);
        assert!(r[0].error.is_some());
        let r = move_entries(&db, &lib, &["A/one.pdf".into()], "../", &KeepSource);
        assert!(r[0].error.is_some());
        assert!(lib.root().join("A/one.pdf").exists());
    }

    #[test]
    fn imports_are_verified_copies_and_folders_recurse() {
        let (d, db, lib) = env();
        let ext = d.path().join("Desktop");
        fs::create_dir_all(ext.join("Pack/inner")).unwrap();
        fs::write(ext.join("one.pdf"), b"from desktop").unwrap();
        fs::write(ext.join("Pack/inner/x.docx"), b"x").unwrap();
        fs::write(ext.join("~$lock.docx"), b"l").unwrap();
        let r = import(
            &db,
            &lib,
            &[
                ext.join("one.pdf"),
                ext.join("Pack"),
                ext.join("~$lock.docx"),
            ],
            "B",
        );
        assert_eq!(r[0].dest.as_deref(), Some("B/one (2).pdf"));
        assert_eq!(r[1].dest.as_deref(), Some("B/Pack/inner/x.docx"));
        assert!(r[2].error.as_deref().unwrap().contains("skipped"));
        assert!(ext.join("one.pdf").exists(), "the source is left in place");
        let again = import(&db, &lib, &[lib.root().join("A/one.pdf")], "B");
        assert!(again[0]
            .error
            .as_deref()
            .unwrap()
            .contains("already in the library"));
    }

    #[test]
    fn dropping_the_same_folder_again_merges_instead_of_duplicating() {
        let (d, db, lib) = env();
        let ext = d.path().join("Desktop");
        let unit = ext.join("Section 06.4 - Naming Acids");
        fs::create_dir_all(unit.join("Worksheets")).unwrap();
        fs::write(unit.join("6.4 Notes.docx"), b"notes").unwrap();
        fs::write(unit.join("Worksheets/6.4 Practice Set.docx"), b"practice").unwrap();
        let first = import(&db, &lib, &[unit.clone()], "B");
        assert!(
            first.iter().all(|r| r.error.is_none() && !r.already_there),
            "{first:?}"
        );
        // The same folder dropped again (or the drop delivered twice): nothing new is made.
        let again = import(&db, &lib, &[unit.clone()], "B");
        assert!(again.iter().all(|r| r.already_there), "{again:?}");
        assert!(
            !lib.root()
                .join("B/Section 06.4 - Naming Acids (2)")
                .exists(),
            "no 'Folder (2)'"
        );
        // A changed file is kept beside the original, never overwriting it; new files are added.
        fs::write(unit.join("6.4 Notes.docx"), b"notes, edited").unwrap();
        fs::write(unit.join("6.4 Quiz.docx"), b"quiz").unwrap();
        let third = import(&db, &lib, &[unit], "B");
        let dests: Vec<_> = third
            .iter()
            .filter(|r| !r.already_there)
            .filter_map(|r| r.dest.clone())
            .collect();
        assert!(
            dests.contains(&"B/Section 06.4 - Naming Acids/6.4 Notes (2).docx".to_string()),
            "{dests:?}"
        );
        assert!(
            dests.contains(&"B/Section 06.4 - Naming Acids/6.4 Quiz.docx".to_string()),
            "{dests:?}"
        );
        assert_eq!(
            fs::read(
                lib.root()
                    .join("B/Section 06.4 - Naming Acids/6.4 Notes.docx")
            )
            .unwrap(),
            b"notes"
        );
        let entries = fs::read_dir(lib.root().join("B")).unwrap().count();
        assert_eq!(
            entries,
            1 + fs::read_dir(lib.root().join("B"))
                .unwrap()
                .filter(|e| e.as_ref().unwrap().file_name() != "Section 06.4 - Naming Acids")
                .count(),
            "still one copy of the folder"
        );
    }

    #[test]
    fn search_matches_all_words() {
        let (_d, _db, lib) = env();
        fs::write(lib.root().join("A/1.3 Lab - Motion Graphs.pdf"), b"m").unwrap();
        let h = search(&lib, "lab motion", 10);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].path, "A/1.3 Lab - Motion Graphs.pdf");
        assert!(search(&lib, "sub", 10)
            .iter()
            .any(|h| h.is_folder && h.path == "A/Sub"));
        assert!(search(&lib, "  ", 10).is_empty());
    }
}
