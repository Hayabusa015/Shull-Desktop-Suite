//! A document that was moved or renamed on the other PC, brought to the same place here — only when
//! Matt chooses it, one verified move at a time.
//!
//! Every move or rename counts up the file's `location_seq`; following the other PC's move takes that
//! PC's count. The sync check compares the counts: a higher count on the other PC is a move to offer
//! here, a lower one is this PC's own newer move (the other PC is offered it), and the same count in
//! two places means both PCs moved it, so Matt picks one. Rules kept here:
//! - Nothing is overwritten: a name already taken in the destination folder (ignoring case) stops that
//!   file, and the rest carry on.
//! - The file must still be where the check saw it, and its bytes are compared before and after the
//!   move. A journal row is written before the move, and the move is an in-place rename on this drive.
//! - Folders this move left empty are removed (never the course folder); Undo makes them again.
//! - Undo moves each file back and gives it back its old count, so the move is offered again.
use super::{err, safe_path, Result};
use crate::{library_ops, renumber, resources::Revs};
use file_registry::library::sha256_file;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

/// One document to move (`from` -> `to`, library-relative) and the move count it takes afterwards.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Move {
    pub file_id: String,
    pub from: String,
    pub to: String,
    pub seq: u32,
    /// Both PCs moved it to different places since they last agreed: Matt picks one.
    #[serde(default)]
    pub both: bool,
}

#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FollowResult {
    pub moved: usize,
    pub failed: Vec<String>,
    /// Pass back to `follow` to undo.
    pub undo: Vec<Move>,
}

fn parent(p: &str) -> &str {
    p.rsplit_once('/').map_or("", |(a, _)| a)
}
fn name(p: &str) -> &str {
    p.rsplit_once('/').map_or(p, |(_, b)| b)
}
fn now() -> String {
    file_registry::time::now_rfc3339()
}

/// Something in `dir` already has `name`, ignoring case (Windows).
fn taken(dir: &Path, name: &str) -> Result<bool> {
    if !dir.exists() {
        return Ok(false);
    }
    for e in fs::read_dir(dir).map_err(err)? {
        if e.map_err(err)?.file_name().to_string_lossy().eq_ignore_ascii_case(name) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn location(r: &Revs, file_id: &str) -> Result<Option<(String, u32, String)>> {
    r.db.conn
        .query_row(
            "SELECT f.current_path, f.location_seq, rv.sha256 FROM resource_files f JOIN revisions rv ON rv.id=f.current_revision_id WHERE f.id=?1",
            [file_id],
            |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?)),
        )
        .optional()
        .map_err(err)
}

fn move_one(r: &Revs, m: &Move) -> Result<Move> {
    safe_path(&m.from)?;
    safe_path(&m.to)?;
    let (path, seq, _) = location(r, &m.file_id)?.ok_or("It's no longer in this library.")?;
    if path != m.from {
        return Err("It changed since the last check. Sync again.".into());
    }
    if m.to == m.from {
        return Err("It's already there.".into());
    }
    let src = r.lib.resolve(&m.from).map_err(err)?;
    let dst = r.lib.resolve(&m.to).map_err(err)?;
    let md = fs::symlink_metadata(&src).map_err(|_| "It isn't where the check saw it. Sync again.")?;
    if !md.is_file() {
        return Err("Only documents are moved.".into());
    }
    let dir = dst.parent().ok_or("Missing folder")?;
    // A case-only rename is the same name to Windows.
    if !m.from.eq_ignore_ascii_case(&m.to) && taken(dir, name(&m.to))? {
        return Err(format!("\"{}\" is already there. Nothing is overwritten.", name(&m.to)));
    }
    let before = sha256_file(&src).map_err(err)?;
    fs::create_dir_all(dir).map_err(err)?;
    let id = ulid::Ulid::new().to_string();
    r.db.conn
        .execute(
            "INSERT INTO fs_journal (id, op, src, dst, expected_sha256, state, created_at) VALUES (?1,'sync-move',?2,?3,?4,'pending',?5)",
            params![id, src.to_string_lossy(), dst.to_string_lossy(), before, now()],
        )
        .map_err(err)?;
    let moved: Result<()> = (|| {
        fs::rename(&src, &dst).map_err(|e| {
            format!("{} Close it if it's open, then try again.", file_registry::library::explain_io(&e))
        })?;
        if sha256_file(&dst).map_err(err)? != before {
            let _ = fs::rename(&dst, &src);
            return Err("The bytes changed during the move, so it was put back.".into());
        }
        Ok(())
    })();
    let state = if moved.is_ok() { "done" } else { "rolled-back" };
    let _ = r.db.conn.execute(
        "UPDATE fs_journal SET state=?1, completed_at=?2 WHERE id=?3",
        params![state, now(), id],
    );
    moved?;
    library_ops::reindex_prefix(r.db, &m.from, &m.to);
    r.db.conn
        .execute(
            "UPDATE resource_files SET location_seq=?1 WHERE id=?2",
            params![m.seq, m.file_id],
        )
        .map_err(err)?;
    let _ = crate::index::add(r.db, r.lib, &m.to);
    renumber::refresh_identities(r.db, r.pack, &m.to);
    // Tidy folders the move emptied, up to (not including) the course folder.
    let mut old = parent(&m.from);
    while old.contains('/') {
        match r.lib.resolve(old) {
            Ok(p) if fs::remove_dir(&p).is_ok() => old = parent(old),
            _ => break,
        }
    }
    let _ = r.db.log_activity(
        "sync.moved",
        &format!("Moved {} → {} to match the other PC", m.from, m.to),
        Some(&m.file_id),
    );
    Ok(Move {
        file_id: m.file_id.clone(),
        from: m.to.clone(),
        to: m.from.clone(),
        seq,
        both: false,
    })
}

/// Move each document to where the other PC has it (or back, for Undo). Each one stands alone: a
/// failure is reported and the rest carry on.
pub fn follow(r: &Revs, moves: &[Move]) -> FollowResult {
    let mut out = FollowResult::default();
    for m in moves {
        match move_one(r, m) {
            Ok(back) => {
                out.moved += 1;
                out.undo.push(back);
            }
            Err(e) => out.failed.push(format!("{}: {e}", m.from)),
        }
    }
    out.undo.reverse();
    out
}

/// Keep these documents where they are on this PC: this place becomes the newest, so the other PC is
/// offered it instead. Nothing on disk changes.
pub fn keep(r: &Revs, moves: &[Move]) -> Result<usize> {
    let mut n = 0;
    for m in moves {
        let Some((path, seq, _)) = location(r, &m.file_id)? else { continue };
        if path != m.from {
            continue;
        }
        let next = seq.max(m.seq) + 1;
        r.db.conn
            .execute("UPDATE resource_files SET location_seq=?1 WHERE id=?2", params![next, m.file_id])
            .map_err(err)?;
        let _ = r.db.log_activity(
            "sync.kept",
            &format!("Kept {path} here; the other PC is offered this place"),
            Some(&m.file_id),
        );
        n += 1;
    }
    Ok(n)
}
