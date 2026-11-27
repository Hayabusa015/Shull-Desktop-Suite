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
    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        i64,
    )> = q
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
        if !lib.root().join(&dest).exists() {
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
    let from = lib.root().join(&dest);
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
        let p = lib.root().join(&dest);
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
