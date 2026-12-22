//! The Duplicates view: copies File Butler set aside (the quarantine) and identical files that sit
//! in more than one place in the library. Every action is recoverable: put back, or Recycle Bin.

use crate::index;
use crate::resources;
use crate::txn::{self, Options, Release};
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Quarantined {
    pub item_id: String,
    pub file_name: String,
    /// Where it arrived (its download folder).
    pub came_from: String,
    /// Library path of the copy it duplicates, when still known.
    pub copy_of: Option<String>,
    pub at: String,
    #[ts(type = "number")]
    pub size: i64,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CopyGroup {
    pub sha256: String,
    #[ts(type = "number")]
    pub size: i64,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Duplicates {
    pub quarantined: Vec<Quarantined>,
    pub groups: Vec<CopyGroup>,
}

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub fn list(db: &ProfileDb, lib: &Library) -> Result<Duplicates, String> {
    let mut q = db
        .conn
        .prepare("SELECT id, COALESCE(original_name,''), src_path, dest_path, COALESCE(created_at, updated_at), sha256, COALESCE(size,0) FROM ingest_items WHERE status='duplicate' ORDER BY updated_at DESC")
        .map_err(e2s)?;
    type QuarantineRow = (
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        i64,
    );
    let rows: Vec<QuarantineRow> = q
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .map_err(e2s)?
        .collect::<Result<_, _>>()
        .map_err(e2s)?;
    let mut quarantined = Vec::new();
    for (id, name, src, dest, at, sha, size) in rows {
        let Some(dest) = dest else { continue };
        if !lib.place(&dest).exists() {
            continue;
        }
        let copy_of = match sha {
            Some(s) => resources::lookup_hash(db, &s)
                .map_err(e2s)?
                .map(|k| match k {
                    resources::Known::InLibrary(p) => p,
                    resources::Known::OlderRevision { path, .. } => {
                        format!("{path} (an earlier version)")
                    }
                }),
            None => None,
        };
        let came_from = Path::new(&src)
            .parent()
            .map(|p| p.display().to_string())
            .unwrap_or_default();
        quarantined.push(Quarantined {
            item_id: id,
            file_name: name,
            came_from,
            copy_of,
            at,
            size,
        });
    }
    let mut q = db.conn.prepare("SELECT sha256, size, group_concat(path, char(31)) FROM library_files GROUP BY sha256 HAVING COUNT(*) > 1 ORDER BY size DESC").map_err(e2s)?;
    let groups = q
        .query_map([], |r| {
            let joined: String = r.get(2)?;
            let mut paths: Vec<String> = joined.split('\u{1f}').map(String::from).collect();
            paths.sort();
            Ok(CopyGroup {
                sha256: r.get(0)?,
                size: r.get(1)?,
                paths,
            })
        })
        .map_err(e2s)?
        .collect::<Result<_, _>>()
        .map_err(e2s)?;
    Ok(Duplicates {
        quarantined,
        groups,
    })
}

fn unique(dir: &Path, name: &str) -> PathBuf {
    crate::library_ops::unique_path(dir, name).0
}

/// Move a quarantined copy back to the folder it arrived in (never overwriting).
pub fn put_back(
    db: &ProfileDb,
    lib: &Library,
    item_id: &str,
    release: &dyn Release,
) -> Result<String, String> {
    let (src, dest, sha): (String, String, Option<String>) = db
        .conn
        .query_row("SELECT src_path, dest_path, sha256 FROM ingest_items WHERE id=?1 AND status='duplicate'", [item_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
        .map_err(e2s)?
        .ok_or("That copy is no longer in quarantine")?;
    let from = lib.place(&dest);
    let orig = PathBuf::from(&src);
    let dir = orig.parent().ok_or("unknown folder")?;
    fs::create_dir_all(dir).map_err(e2s)?;
    let to = unique(
        dir,
        &orig
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "file".into()),
    );
    let sha = match sha {
        Some(s) => s,
        None => file_registry::library::sha256_file(&from).map_err(e2s)?,
    };
    txn::move_file(
        db,
        &from,
        &to,
        &sha,
        Some(item_id),
        release,
        Options::default(),
    )
    .map_err(e2s)?;
    // 'ignored' so the watcher doesn't quarantine it again on the next pass.
    db.conn
        .execute(
            "UPDATE ingest_items SET status='ignored', src_path=?1, updated_at=?2 WHERE id=?3",
            params![
                to.to_string_lossy(),
                file_registry::time::now_rfc3339(),
                item_id
            ],
        )
        .map_err(e2s)?;
    let _ = db.log_activity(
        "duplicate.restored",
        &format!("Put a quarantined copy back: {}", to.display()),
        Some(item_id),
    );
    Ok(to.display().to_string())
}

/// Send quarantined copies to the Recycle Bin.
pub fn recycle(
    db: &ProfileDb,
    lib: &Library,
    item_ids: &[String],
    release: &dyn Release,
) -> Result<u32, String> {
    let mut n = 0;
    for id in item_ids {
        let dest: Option<String> = db
            .conn
            .query_row(
                "SELECT dest_path FROM ingest_items WHERE id=?1 AND status='duplicate'",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map_err(e2s)?
            .flatten();
        let Some(dest) = dest else { continue };
        let p = lib.place(&dest);
        if p.exists() {
            release.release(&p).map_err(|e| format!("{dest}: {e}"))?;
        }
        db.conn
            .execute(
                "UPDATE ingest_items SET status='released', updated_at=?1 WHERE id=?2",
                params![file_registry::time::now_rfc3339(), id],
            )
            .map_err(e2s)?;
        n += 1;
    }
    if n > 0 {
        let _ = db.log_activity(
            "duplicate.recycled",
            &format!(
                "Moved {n} quarantined cop{} to the Recycle Bin",
                if n == 1 { "y" } else { "ies" }
            ),
            None,
        );
    }
    Ok(n)
}

/// Keep one file of an identical group; the others go to the Recycle Bin. Each is re-hashed first,
/// so a file that changed since the scan is never removed.
pub fn keep_one(
    db: &ProfileDb,
    lib: &Library,
    sha: &str,
    keep: &str,
    release: &dyn Release,
) -> Result<u32, String> {
    let paths: Vec<String> = {
        let mut q = db
            .conn
            .prepare("SELECT path FROM library_files WHERE sha256=?1")
            .map_err(e2s)?;
        let v = q
            .query_map([sha], |r| r.get(0))
            .map_err(e2s)?
            .collect::<Result<_, _>>()
            .map_err(e2s)?;
        v
    };
    if !paths.iter().any(|p| p == keep) {
        return Err("The file to keep isn't one of these copies".into());
    }
    let keep_abs = lib.resolve(keep).map_err(e2s)?;
    if file_registry::library::sha256_file(&keep_abs).map_err(e2s)? != sha {
        return Err(format!(
            "{keep} changed since the library was checked; nothing was removed"
        ));
    }
    let mut n = 0;
    for p in paths.iter().filter(|p| *p != keep) {
        let abs = lib.resolve(p).map_err(e2s)?;
        if file_registry::library::sha256_file(&abs)
            .map(|h| h == sha)
            .unwrap_or(false)
        {
            release.release(&abs).map_err(|e| format!("{p}: {e}"))?;
            resources::on_recycled(db, p);
            db.conn
                .execute("DELETE FROM library_files WHERE path=?1", [p])
                .map_err(e2s)?;
            n += 1;
        }
    }
    let _ = db.log_activity(
        "duplicate.kept-one",
        &format!(
            "Kept {keep}; moved {n} identical cop{} to the Recycle Bin",
            if n == 1 { "y" } else { "ies" }
        ),
        None,
    );
    let _ = index::add(db, lib, keep);
    Ok(n)
}

// ------------------------------------------------------------------------------------------------
// Clean up all duplicates at once (0.6.3). Thousands of copies can't be decided one group at a
// time. The plan picks a copy to keep in every identical group by fixed rules (no AI), lists what
// would go and the folders left empty, and the space it frees. Applying it re-checks every file.

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlannedGroup {
    pub sha256: String,
    #[ts(type = "number")]
    pub size: i64,
    /// The copy that stays.
    pub keep: String,
    /// Identical copies that would go to the Recycle Bin (or Google Drive's trash).
    pub remove: Vec<String>,
    /// Why this copy was chosen, in a few words.
    pub why: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CleanupPlan {
    pub groups: Vec<PlannedGroup>,
    #[ts(type = "number")]
    pub files: u32,
    #[ts(type = "number")]
    pub bytes: i64,
    /// Folders that would hold nothing once the copies are gone (removed too).
    pub empty_folders: Vec<String>,
}

/// " (2)", "Copy of …", "… - Copy", "… copy" in one path component.
fn copy_marker(component: &str) -> bool {
    // Strip a file extension only (folder names like "Section 06.4 …" keep their dots).
    let stem = match component.rsplit_once('.') {
        Some((a, ext)) if !a.is_empty() && (1..=5).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric()) => a,
        _ => component,
    }
    .trim()
    .to_lowercase();
    let paren_number = stem.ends_with(')') && stem.rfind(" (").map(|i| stem[i + 2..stem.len() - 1].chars().all(|c| c.is_ascii_digit()) && stem.len() > i + 3).unwrap_or(false);
    paren_number || stem.starts_with("copy of ") || stem.ends_with(" - copy") || stem.ends_with(" copy") || stem.contains(" - copy (")
}

const STAGING: [&str; 5] = ["imported - to sort", "imported", "downloads", "to sort", "inbox"];

/// Lower is better: which copy of an identical group to keep.
fn keeper_score(path: &str) -> (u32, u32, usize, String) {
    let parts: Vec<&str> = path.split('/').collect();
    let marked = parts.iter().filter(|c| copy_marker(c)).count() as u32;
    let staged = parts.iter().any(|c| STAGING.contains(&c.to_lowercase().as_str())) as u32;
    (marked, staged, path.len(), path.to_lowercase())
}

fn why(keep: &str, others: &[String]) -> String {
    let (km, ks, _, _) = keeper_score(keep);
    if km == 0 && others.iter().any(|o| keeper_score(o).0 > 0) {
        "the copies are named like “(2)” or “Copy of”".into()
    } else if ks == 0 && others.iter().any(|o| keeper_score(o).1 > 0) {
        "it's in a course folder; the others are in Downloads or Imported".into()
    } else {
        "shortest path".into()
    }
}

/// The plan for every identical group in the library (`index::refresh` first for a current view).
pub fn cleanup_plan(db: &ProfileDb, lib: &Library) -> Result<CleanupPlan, String> {
    let mut q = db.conn.prepare("SELECT sha256, size, group_concat(path, char(31)) FROM library_files GROUP BY sha256 HAVING COUNT(*) > 1 ORDER BY size DESC").map_err(e2s)?;
    let rows: Vec<(String, i64, String)> = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(e2s)?.collect::<Result<_, _>>().map_err(e2s)?;
    let mut groups = Vec::new();
    let (mut files, mut bytes) = (0u32, 0i64);
    let mut removed: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (sha, size, joined) in rows {
        let mut paths: Vec<String> = joined.split('\u{1f}').map(String::from).collect();
        paths.sort_by_key(|p| keeper_score(p));
        let keep = paths.remove(0);
        files += paths.len() as u32;
        bytes += size * paths.len() as i64;
        removed.extend(paths.iter().cloned());
        let why = why(&keep, &paths);
        groups.push(PlannedGroup { sha256: sha, size, keep, remove: paths, why });
    }
    // SHULL Science keeps its unit and section folders, empty or not.
    let empty_folders = if lib.is_in_drive() { vec![] } else { folders_left_empty(db, &removed)? };
    Ok(CleanupPlan { groups, files, bytes, empty_folders })
}

/// Folders every one of whose files would be removed (deepest first; only the topmost of a
/// fully-emptied branch is listed).
fn folders_left_empty(db: &ProfileDb, removed: &std::collections::HashSet<String>) -> Result<Vec<String>, String> {
    use std::collections::BTreeMap;
    let mut q = db.conn.prepare("SELECT path FROM library_files").map_err(e2s)?;
    let all: Vec<String> = q.query_map([], |r| r.get(0)).map_err(e2s)?.collect::<Result<_, _>>().map_err(e2s)?;
    // For every ancestor folder: (files in it, files of it being removed).
    let mut counts: BTreeMap<String, (u32, u32)> = BTreeMap::new();
    for p in &all {
        let gone = removed.contains(p);
        let mut acc = String::new();
        let parts: Vec<&str> = p.split('/').collect();
        for c in &parts[..parts.len().saturating_sub(1)] {
            if !acc.is_empty() {
                acc.push('/');
            }
            acc.push_str(c);
            let e = counts.entry(acc.clone()).or_default();
            e.0 += 1;
            e.1 += gone as u32;
        }
    }
    let empty: Vec<String> = counts.iter().filter(|(_, (n, g))| n == g && *n > 0).map(|(k, _)| k.clone()).collect();
    // Keep only the top of each emptied branch.
    let mut top: Vec<String> = Vec::new();
    for f in empty {
        if !top.iter().any(|t| f.starts_with(&format!("{t}/"))) {
            top.push(f);
        }
    }
    Ok(top)
}

#[derive(Debug, Clone, serde::Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct KeepChoice {
    pub sha256: String,
    pub keep: String,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CleanupResult {
    #[ts(type = "number")]
    pub removed: u32,
    #[ts(type = "number")]
    pub bytes: i64,
    #[ts(type = "number")]
    pub folders: u32,
    /// "path: reason" for anything left in place.
    pub kept_back: Vec<String>,
}

/// Apply the plan: for each group keep the chosen copy and release the others (each re-hashed
/// first, so a file that changed is never removed), then release folders left with no files, except in
/// SHULL Science, whose unit and section folders stay.
pub fn cleanup_apply(db: &ProfileDb, lib: &Library, choices: &[KeepChoice], release: &dyn Release, mut progress: impl FnMut(u32, u32)) -> CleanupResult {
    let mut r = CleanupResult::default();
    let total = choices.len() as u32;
    let mut emptied_candidates: Vec<PathBuf> = Vec::new();
    for (i, c) in choices.iter().enumerate() {
        let size: i64 = db.conn.query_row("SELECT size FROM library_files WHERE sha256=?1 LIMIT 1", [&c.sha256], |x| x.get(0)).unwrap_or(0);
        let before: Vec<String> = db.conn.prepare("SELECT path FROM library_files WHERE sha256=?1").and_then(|mut q| q.query_map([&c.sha256], |x| x.get(0))?.collect()).unwrap_or_default();
        match keep_one(db, lib, &c.sha256, &c.keep, release) {
            Ok(n) => {
                r.removed += n;
                r.bytes += size * n as i64;
                for p in before.iter().filter(|p| **p != c.keep && !lib.is_in_drive()) {
                    if let Some(parent) = lib.root().join(p).parent() {
                        emptied_candidates.push(parent.to_path_buf());
                    }
                }
            }
            Err(e) => r.kept_back.push(format!("{}: {e}", c.keep)),
        }
        progress(i as u32 + 1, total);
    }
    // Folders now holding no files at all (only empty folders below them) go too, topmost first.
    emptied_candidates.sort();
    emptied_candidates.dedup();
    let root = lib.root().to_path_buf();
    let mut released: Vec<PathBuf> = Vec::new();
    for mut d in emptied_candidates {
        // Climb while the parent would also be empty, staying inside the library.
        while let Some(p) = d.parent() {
            if p == root || !p.starts_with(&root) || !holds_no_files(p) {
                break;
            }
            d = p.to_path_buf();
        }
        if d != root && d.starts_with(&root) && d.exists() && holds_no_files(&d) && !released.iter().any(|x| d.starts_with(x)) {
            match release.release(&d) {
                Ok(()) => {
                    r.folders += 1;
                    released.push(d);
                }
                Err(e) => r.kept_back.push(format!("{}: {e}", d.display())),
            }
        }
    }
    let _ = db.log_activity(
        "duplicate.cleanup",
        &format!("Cleaned up duplicates: {} identical cop{} and {} empty folder{} moved to the Recycle Bin", r.removed, if r.removed == 1 { "y" } else { "ies" }, r.folders, if r.folders == 1 { "" } else { "s" }),
        None,
    );
    r
}

/// True when a folder contains no files anywhere below it (hidden butler data counts as a file).
fn holds_no_files(dir: &Path) -> bool {
    let Ok(rd) = fs::read_dir(dir) else { return false };
    for e in rd.flatten() {
        let p = e.path();
        match e.file_type() {
            Ok(t) if t.is_dir() => {
                if !holds_no_files(&p) {
                    return false;
                }
            }
            _ => return false,
        }
    }
    true
}

#[cfg(test)]
mod cleanup_tests {
    use super::*;
    use file_registry::open_profile_db;

    struct Bin(PathBuf);
    impl Release for Bin {
        fn release(&self, p: &Path) -> std::io::Result<()> {
            fs::create_dir_all(&self.0)?;
            let to = self.0.join(format!("{}-{}", ulid::Ulid::new(), p.file_name().unwrap().to_string_lossy()));
            fs::rename(p, to)
        }
    }

    #[test]
    fn copy_markers() {
        for m in ["Lab (2).docx", "Section 06.4 - Naming Acids & Formulas (13)", "Copy of Lab.docx", "Lab - Copy.docx", "Lab copy.pdf", "Lab - Copy (3).docx"] {
            assert!(copy_marker(m), "{m}");
        }
        for m in ["Lab.docx", "Section 06.4 - Naming Acids", "Unit 1 (Motion).docx", "2.3 Practice Set.docx", "Copyright.pdf"] {
            assert!(!copy_marker(m), "{m}");
        }
    }

    #[test]
    fn the_whole_library_is_cleaned_in_one_go_and_the_right_copy_stays() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        let w = |p: &str, b: &[u8]| {
            let a = lib.root().join(p);
            fs::create_dir_all(a.parent().unwrap()).unwrap();
            fs::write(a, b).unwrap();
        };
        // The drag-and-drop duplicates: a section folder copied as (2), (3).
        for n in ["", " (2)", " (3)"] {
            w(&format!("Chemistry/Unit 06/Section 06.4 - Naming Acids{n}/6.4 Notes.docx"), b"notes");
            w(&format!("Chemistry/Unit 06/Section 06.4 - Naming Acids{n}/6.4 Practice.docx"), b"practice");
        }
        // An AI download saved twice: once in Downloads, once filed properly.
        w("Imported/Downloads/2.1 Lab.docx", b"lab");
        w("Chemistry/Unit 02/2.1 Lab.docx", b"lab");
        // A "Copy of" next to its original.
        w("Physics/Unit 01/Copy of 1.3 Quiz.docx", b"quiz");
        w("Physics/Unit 01/1.3 Quiz.docx", b"quiz");
        // Same name, different content: never touched.
        w("Physics/Unit 01/1.4 Notes.docx", b"one");
        w("Physics/Unit 02/1.4 Notes.docx", b"two");
        crate::index::refresh(&db, &lib).unwrap();

        let plan = cleanup_plan(&db, &lib).unwrap();
        assert_eq!(plan.files, 6, "{plan:#?}");
        assert_eq!(plan.bytes, (5 + 8) * 2 + 3 + 4);
        let keeps: Vec<&str> = plan.groups.iter().map(|g| g.keep.as_str()).collect();
        assert!(keeps.contains(&"Chemistry/Unit 06/Section 06.4 - Naming Acids/6.4 Notes.docx"));
        assert!(keeps.contains(&"Chemistry/Unit 02/2.1 Lab.docx"));
        assert!(keeps.contains(&"Physics/Unit 01/1.3 Quiz.docx"));
        assert_eq!(plan.empty_folders, vec![
            "Chemistry/Unit 06/Section 06.4 - Naming Acids (2)".to_string(),
            "Chemistry/Unit 06/Section 06.4 - Naming Acids (3)".to_string(),
            "Imported".to_string(),
        ]);

        let choices: Vec<KeepChoice> = plan.groups.iter().map(|g| KeepChoice { sha256: g.sha256.clone(), keep: g.keep.clone() }).collect();
        let bin = Bin(d.path().join("bin"));
        let r = cleanup_apply(&db, &lib, &choices, &bin, |_, _| {});
        assert_eq!(r.removed, 6);
        assert_eq!(r.folders, 3);
        assert!(r.kept_back.is_empty(), "{:?}", r.kept_back);
        assert!(!lib.root().join("Chemistry/Unit 06/Section 06.4 - Naming Acids (2)").exists());
        assert!(!lib.root().join("Imported").exists());
        assert!(lib.root().join("Chemistry/Unit 06/Section 06.4 - Naming Acids/6.4 Notes.docx").exists());
        assert!(lib.root().join("Physics/Unit 02/1.4 Notes.docx").exists(), "different content stays");
        assert!(lib.root().join("Physics/Unit 01/1.4 Notes.docx").exists());
        // Everything removed is recoverable from the bin.
        // 4 section copies + the downloaded lab + "Copy of" quiz, then the 3 emptied folders.
        assert_eq!(fs::read_dir(d.path().join("bin")).unwrap().count(), 4 + 1 + 1 + 3);
    }

    #[test]
    fn a_copy_that_changed_since_the_plan_is_left_alone() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        fs::create_dir_all(lib.root().join("A")).unwrap();
        fs::write(lib.root().join("A/x.docx"), b"same").unwrap();
        fs::write(lib.root().join("A/x (2).docx"), b"same").unwrap();
        crate::index::refresh(&db, &lib).unwrap();
        let plan = cleanup_plan(&db, &lib).unwrap();
        fs::write(lib.root().join("A/x (2).docx"), b"edited since").unwrap();
        let bin = Bin(d.path().join("bin"));
        let r = cleanup_apply(&db, &lib, &[KeepChoice { sha256: plan.groups[0].sha256.clone(), keep: plan.groups[0].keep.clone() }], &bin, |_, _| {});
        assert_eq!(r.removed, 0);
        assert!(lib.root().join("A/x (2).docx").exists());
    }
}
