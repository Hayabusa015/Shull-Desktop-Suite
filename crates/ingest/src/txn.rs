//! Journaled, verified, recoverable file moves (ADR-0006).
//!
//! 1. **Intent before act**: a `fs_journal` row (`pending`) is written before anything changes.
//! 2. **Stage**: same volume → atomic rename of the source to `a unique staging file`; different volume →
//!    copy to the temp name and flush to disk.
//! 3. **Verify**: SHA-256 of the staged file must equal the source hash taken earlier.
//! 4. **Commit without clobbering**: hard-link temp → destination (fails if the destination exists),
//!    then remove the temp. Volumes without hard links fall back to check-then-rename.
//! 5. **Release the source last** (cross-volume only): to the Recycle Bin, never a permanent delete.
//! 6. Journal row → `done`, with the inverse move stored for undo.
//!
//! `recover` replays or rolls back `pending` rows after a crash. Its one invariant: **never remove the
//! only copy of a file.**

use file_registry::library::sha256_file;
use file_registry::ProfileDb;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum TxnError {
    #[error("a different file already exists at the destination: {0}")]
    Collision(String),
    #[error("the copy did not match the original (expected {expected}, got {actual}); nothing was moved")]
    VerifyFailed { expected: String, actual: String },
    #[error("the source changed or disappeared before it could be moved: {0}")]
    SourceChanged(String),
    #[error("{0}")]
    Io(String),
    #[error("database: {0}")]
    Db(String),
    /// Test-only: the process "lost power" at this point. No cleanup ran.
    #[error("simulated crash at {0:?}")]
    Crash(FaultPoint),
}

impl From<io::Error> for TxnError {
    fn from(e: io::Error) -> Self {
        TxnError::Io(explain_io(&e))
    }
}

/// An I/O error in plain words (defined once, in `file_registry`).
pub fn explain_io(e: &io::Error) -> String {
    file_registry::library::explain_io(e)
}

#[cfg(test)]
mod explain_tests {
    #[test]
    fn disk_full_and_locked_files_are_explained() {
        assert!(super::explain_io(&std::io::Error::from_raw_os_error(28))
            .starts_with("The disk is full"));
        assert!(
            super::explain_io(&std::io::Error::from_raw_os_error(32)).contains("Another program")
        );
    }
}
impl From<rusqlite::Error> for TxnError {
    fn from(e: rusqlite::Error) -> Self {
        TxnError::Db(e.to_string())
    }
}
impl From<file_registry::LibraryError> for TxnError {
    fn from(e: file_registry::LibraryError) -> Self {
        TxnError::Io(e.to_string())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum FaultPoint {
    AfterJournal,
    AfterStage,
    AfterVerify,
    AfterCommit,
    AfterRelease,
}

pub const ALL_FAULTS: [FaultPoint; 5] = [
    FaultPoint::AfterJournal,
    FaultPoint::AfterStage,
    FaultPoint::AfterVerify,
    FaultPoint::AfterCommit,
    FaultPoint::AfterRelease,
];

/// How the source is released after a verified cross-volume copy.
pub trait Release: Send + Sync {
    fn release(&self, src: &Path) -> io::Result<()>;
}

/// The real one: the Windows Recycle Bin (or the desktop trash elsewhere). Recoverable.
pub struct RecycleBin;
impl Release for RecycleBin {
    fn release(&self, src: &Path) -> io::Result<()> {
        trash::delete(src).map_err(|e| io::Error::other(e.to_string()))
    }
}

#[derive(Default, Clone, Copy)]
pub struct Options {
    /// Test-only: behave as if source and destination are on different volumes.
    pub force_copy: bool,
    /// Test-only: simulate a power loss at this point.
    pub crash_at: Option<FaultPoint>,
    /// Test-only: an I/O error at this point (normal error handling runs).
    pub fail_at: Option<FaultPoint>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Plan {
    tmp: String,
    same_volume: Option<bool>,
}

pub(crate) fn staging_path(dst: &Path) -> PathBuf {
    dst.with_file_name(format!(".{}.butler-tmp", ulid::Ulid::new()))
}

#[cfg(test)]
fn legacy_tmp(dst: &Path) -> PathBuf {
    let mut s = dst.as_os_str().to_os_string();
    s.push(".butler-tmp");
    PathBuf::from(s)
}

fn checkpoint(o: &Options, at: FaultPoint) -> Result<(), TxnError> {
    if o.crash_at == Some(at) {
        return Err(TxnError::Crash(at));
    }
    if o.fail_at == Some(at) {
        return Err(TxnError::Io(format!("injected failure at {at:?}")));
    }
    Ok(())
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}

/// Commit `tmp` to `dst` without ever replacing an existing `dst`.
pub(crate) fn commit_no_clobber(tmp: &Path, dst: &Path) -> Result<(), TxnError> {
    match fs::hard_link(tmp, dst) {
        Ok(()) => {
            fs::remove_file(tmp)?;
            Ok(())
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            Err(TxnError::Collision(dst.display().to_string()))
        }
        Err(_) => {
            // FAT/exFAT and some network shares have no hard links: check, then rename.
            if dst.exists() {
                return Err(TxnError::Collision(dst.display().to_string()));
            }
            fs::rename(tmp, dst)?;
            Ok(())
        }
    }
}

/// Put our own finished temporary file in its place. On Windows a program that has the old file open
/// for a moment (a virus scanner, the window reading it) refuses the swap: it's tried again for about
/// a second.
pub(crate) fn put(tmp: &Path, dst: &Path) -> io::Result<()> {
    let mut wait = 25;
    loop {
        match fs::rename(tmp, dst) {
            // 32 and 33: Windows' "in use by another program".
            Err(e)
                if wait <= 400
                    && (e.kind() == io::ErrorKind::PermissionDenied
                        || cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33))) =>
            {
                std::thread::sleep(std::time::Duration::from_millis(wait));
                wait *= 2;
            }
            r => return r,
        }
    }
}

fn flush(p: &Path) -> io::Result<()> {
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(p)?
        .sync_all()
}

/// Move `src` to `dst` (absolute paths), verifying against `expected_sha`. Returns the journal id.
pub fn move_file(
    db: &ProfileDb,
    src: &Path,
    dst: &Path,
    expected_sha: &str,
    ingest_item: Option<&str>,
    release: &dyn Release,
    o: Options,
) -> Result<String, TxnError> {
    let id = ulid::Ulid::new().to_string();
    let tmp = staging_path(dst);
    let mut plan = Plan {
        tmp: tmp.to_string_lossy().into(),
        same_volume: None,
    };
    db.conn.execute(
        "INSERT INTO fs_journal (id, ingest_item_id, op, src, dst, expected_sha256, state, inverse_json, created_at) VALUES (?1,?2,'move',?3,?4,?5,'pending',?6,?7)",
        params![id, ingest_item, src.to_string_lossy(), dst.to_string_lossy(), expected_sha, serde_json::to_string(&plan).unwrap(), now()],
    )?;
    let result = (|| -> Result<(), TxnError> {
        checkpoint(&o, FaultPoint::AfterJournal)?;
        if dst.exists() {
            return Err(TxnError::Collision(dst.display().to_string()));
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        // Stage.
        let same = !o.force_copy && fs::rename(src, &tmp).is_ok();
        plan.same_volume = Some(same);
        db.conn.execute(
            "UPDATE fs_journal SET inverse_json=?1 WHERE id=?2",
            params![serde_json::to_string(&plan).unwrap(), id],
        )?;
        if !same {
            if !src.exists() {
                return Err(TxnError::SourceChanged(src.display().to_string()));
            }
            fs::copy(src, &tmp)?;
            flush(&tmp)?;
        }
        checkpoint(&o, FaultPoint::AfterStage)?;
        // Verify.
        let actual = sha256_file(&tmp)?;
        if actual != expected_sha {
            return Err(TxnError::VerifyFailed {
                expected: expected_sha.into(),
                actual,
            });
        }
        checkpoint(&o, FaultPoint::AfterVerify)?;
        commit_no_clobber(&tmp, dst)?;
        checkpoint(&o, FaultPoint::AfterCommit)?;
        if !same && sha256_file(src).is_ok_and(|sha| sha == expected_sha) {
            // The verified copy is in place; only now does the source go (recoverably).
            release.release(src)?;
        }
        checkpoint(&o, FaultPoint::AfterRelease)?;
        Ok(())
    })();

    match result {
        Ok(()) => {
            let inverse = serde_json::json!({ "op": "move", "from": dst.to_string_lossy(), "to": src.to_string_lossy() });
            db.conn.execute(
                "UPDATE fs_journal SET state='done', completed_at=?1, inverse_json=?2 WHERE id=?3",
                params![now(), inverse.to_string(), id],
            )?;
            Ok(id)
        }
        Err(TxnError::Crash(at)) => Err(TxnError::Crash(at)), // power loss: leave everything for `recover`
        Err(e) => {
            // Ordinary failure: put things back the way they were, then record it.
            // A failed release after commit still needs recovery. Keep the journal
            // pending if the original cannot safely be restored.
            if let Some(same_volume) = plan.same_volume {
                if !tmp.exists() && dst.exists() {
                    return Err(e);
                }
                roll_back(src, &tmp, same_volume)?;
            }
            db.conn.execute(
                "UPDATE fs_journal SET state='rolled-back', completed_at=?1 WHERE id=?2",
                params![now(), id],
            )?;
            Err(e)
        }
    }
}

/// Never replace a new file at the original location during rollback.
fn roll_back(src: &Path, tmp: &Path, same_volume: bool) -> Result<(), TxnError> {
    if !tmp.try_exists()? {
        return Ok(());
    }
    if same_volume {
        commit_no_clobber(tmp, src)?;
    } else if src.try_exists()? {
        fs::remove_file(tmp)?;
    } else {
        return Err(TxnError::SourceChanged(src.display().to_string()));
    }
    Ok(())
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Recovery {
    pub completed: u32,
    pub rolled_back: u32,
    pub needs_attention: Vec<String>,
}

/// Finish or undo every `pending` journal row. Safe to run any number of times.
pub fn recover(db: &ProfileDb, release: &dyn Release) -> Result<Recovery, TxnError> {
    let rows: Vec<(String, String, String, String, String)> = {
        let mut st = db.conn.prepare("SELECT id, src, dst, expected_sha256, COALESCE(inverse_json,'{}') FROM fs_journal WHERE state='pending' AND op='move' ORDER BY created_at")?;
        let r = st.query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?;
        r.collect::<Result<_, _>>()?
    };
    let mut out = Recovery::default();
    for (id, src, dst, sha, plan_json) in rows {
        let (src, dst) = (PathBuf::from(src), PathBuf::from(dst));
        let Ok(plan) = serde_json::from_str::<Plan>(&plan_json) else {
            out.needs_attention.push(format!("Invalid move record: {id}"));
            continue;
        };
        let tmp = PathBuf::from(&plan.tmp);
        let good = |p: &Path| p.exists() && sha256_file(p).map(|h| h == sha).unwrap_or(false);
        let mut committed = good(&dst);
        let staged = good(&tmp);
        if !committed && staged {
            committed = commit_no_clobber(&tmp, &dst).is_ok();
        }
        let state = if committed {
            if good(&tmp) && fs::remove_file(&tmp).is_err() {
                out.needs_attention.push(tmp.display().to_string());
                continue;
            }
            if plan.same_volume == Some(false) && good(&src) && release.release(&src).is_err() {
                out.needs_attention.push(src.display().to_string());
                continue;
            }
            out.completed += 1;
            "done"
        } else if (staged && !src.exists()) || good(&src) {
            // If both names are occupied by different edits, leave the staged
            // original and its journal row intact for a later retry.
            if roll_back(&src, &tmp, plan.same_volume.unwrap_or(!src.exists())).is_err() {
                out.needs_attention.push(tmp.display().to_string());
                continue;
            }
            out.rolled_back += 1;
            "rolled-back"
        } else {
            out.needs_attention.push(format!("{} → {}", src.display(), dst.display()));
            continue;
        };
        db.conn.execute(
            "UPDATE fs_journal SET state=?1, completed_at=?2 WHERE id=?3",
            params![state, now(), id],
        )?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;
    use std::sync::Mutex;

    /// Test release: moves the source into a "bin" folder so tests can see it was released, recoverably.
    struct Bin(PathBuf, Mutex<u32>);
    impl Release for Bin {
        fn release(&self, src: &Path) -> io::Result<()> {
            fs::create_dir_all(&self.0)?;
            let mut n = self.1.lock().unwrap();
            *n += 1;
            fs::rename(
                src,
                self.0.join(format!(
                    "{n}-{}",
                    src.file_name().unwrap().to_string_lossy()
                )),
            )
        }
    }

    struct Env {
        _d: tempfile::TempDir,
        db: ProfileDb,
        src: PathBuf,
        dst: PathBuf,
        bin: Bin,
        sha: String,
    }
    fn env(content: &[u8]) -> Env {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let src = d.path().join("Downloads/1.3 Lab.pdf");
        fs::create_dir_all(src.parent().unwrap()).unwrap();
        fs::write(&src, content).unwrap();
        let sha = sha256_file(&src).unwrap();
        let dst = d
            .path()
            .join("Library/Physics/Unit 01/1.3 Lab - Motion Graphs.pdf");
        let bin = Bin(d.path().join("bin"), Mutex::new(0));
        Env {
            _d: d,
            db,
            src,
            dst,
            bin,
            sha,
        }
    }
    fn has_staged_file(dst: &Path) -> bool {
        dst.parent().and_then(|dir| fs::read_dir(dir).ok()).is_some_and(|entries| {
            entries.flatten().any(|entry| entry.file_name().to_string_lossy().ends_with(".butler-tmp"))
        })
    }

    fn copies(e: &Env) -> usize {
        [&e.src, &e.dst]
            .iter()
            .filter(|p| p.exists() && sha256_file(p).unwrap() == e.sha)
            .count()
    }

    #[test]
    fn recovery_preserves_all_three_versions_when_both_names_are_taken() {
        let e = env(b"original");
        let options = Options {
            crash_at: Some(FaultPoint::AfterVerify),
            ..Default::default()
        };
        let result = move_file(&e.db, &e.src, &e.dst, &e.sha, None, &e.bin, options);
        assert!(matches!(result, Err(TxnError::Crash(_))));
        fs::write(&e.src, b"new source").unwrap();
        fs::write(&e.dst, b"new destination").unwrap();
        assert_eq!(recover(&e.db, &e.bin).unwrap().needs_attention.len(), 1);
        assert_eq!(fs::read(&e.src).unwrap(), b"new source");
        assert_eq!(fs::read(&e.dst).unwrap(), b"new destination");
        fs::remove_file(&e.dst).unwrap();
        assert_eq!(recover(&e.db, &e.bin).unwrap().completed, 1);
        assert_eq!(fs::read(&e.dst).unwrap(), b"original");
        assert_eq!(fs::read(&e.src).unwrap(), b"new source");
    }

    #[test]
    fn recovery_keeps_edits_and_an_unrelated_staging_file() {
        let e = env(b"original");
        fs::create_dir_all(e.dst.parent().unwrap()).unwrap();
        let unrelated = legacy_tmp(&e.dst);
        fs::write(&unrelated, b"another move").unwrap();
        let options = Options {
            force_copy: true,
            crash_at: Some(FaultPoint::AfterVerify),
            ..Default::default()
        };
        let result = move_file(&e.db, &e.src, &e.dst, &e.sha, None, &e.bin, options);
        assert!(matches!(result, Err(TxnError::Crash(_))));
        fs::write(&e.src, b"new edits").unwrap();
        assert_eq!(recover(&e.db, &e.bin).unwrap().completed, 1);
        assert_eq!(fs::read(&e.dst).unwrap(), b"original");
        assert_eq!(fs::read(&e.src).unwrap(), b"new edits");
        assert_eq!(fs::read(unrelated).unwrap(), b"another move");
        assert_eq!(recover(&e.db, &e.bin).unwrap(), Recovery::default());
        assert!(e.db.integrity_check().unwrap().ok);
    }

    #[test]
    fn same_volume_move_is_verified_and_journaled() {
        let e = env(b"lab handout");
        move_file(
            &e.db,
            &e.src,
            &e.dst,
            &e.sha,
            None,
            &e.bin,
            Options::default(),
        )
        .unwrap();
        assert!(!e.src.exists());
        assert_eq!(sha256_file(&e.dst).unwrap(), e.sha);
        assert!(!has_staged_file(&e.dst));
        let state: String =
            e.db.conn
                .query_row("SELECT state FROM fs_journal", [], |r| r.get(0))
                .unwrap();
        assert_eq!(state, "done");
    }

    #[test]
    fn cross_volume_move_releases_the_source_to_the_bin_only_after_commit() {
        let e = env(b"lab handout");
        move_file(
            &e.db,
            &e.src,
            &e.dst,
            &e.sha,
            None,
            &e.bin,
            Options {
                force_copy: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!e.src.exists());
        assert!(e.dst.exists());
        assert_eq!(
            fs::read_dir(&e.bin.0).unwrap().count(),
            1,
            "source went to the bin, recoverable"
        );
    }

    /// Acceptance test 11: a failed move does not destroy the source.
    #[test]
    fn every_injected_failure_leaves_the_source_intact() {
        for force_copy in [false, true] {
            for at in [
                FaultPoint::AfterJournal,
                FaultPoint::AfterStage,
                FaultPoint::AfterVerify,
            ] {
                let e = env(b"irreplaceable");
                let r = move_file(
                    &e.db,
                    &e.src,
                    &e.dst,
                    &e.sha,
                    None,
                    &e.bin,
                    Options {
                        force_copy,
                        fail_at: Some(at),
                        ..Default::default()
                    },
                );
                assert!(r.is_err());
                assert!(e.src.exists(), "{at:?} copy={force_copy}: source lost");
                assert_eq!(sha256_file(&e.src).unwrap(), e.sha);
                assert!(
                    !e.dst.exists() && !has_staged_file(&e.dst),
                    "{at:?}: debris left"
                );
            }
        }
    }

    #[test]
    fn wrong_hash_or_existing_destination_never_moves_or_overwrites() {
        let e = env(b"new content");
        let r = move_file(
            &e.db,
            &e.src,
            &e.dst,
            "0000",
            None,
            &e.bin,
            Options::default(),
        );
        assert!(matches!(r, Err(TxnError::VerifyFailed { .. })));
        assert!(e.src.exists() && !e.dst.exists());

        fs::create_dir_all(e.dst.parent().unwrap()).unwrap();
        fs::write(&e.dst, b"someone else's file").unwrap();
        for force_copy in [false, true] {
            let r = move_file(
                &e.db,
                &e.src,
                &e.dst,
                &e.sha,
                None,
                &e.bin,
                Options {
                    force_copy,
                    ..Default::default()
                },
            );
            assert!(matches!(r, Err(TxnError::Collision(_))), "{r:?}");
            assert_eq!(fs::read(&e.dst).unwrap(), b"someone else's file");
            assert_eq!(fs::read(&e.src).unwrap(), b"new content");
        }
    }

    /// Power loss at every step, both volume modes: after recovery exactly one good copy exists at a
    /// defined place, no temp is left, and running recovery again changes nothing.
    #[test]
    fn crash_at_every_step_then_recover() {
        for force_copy in [false, true] {
            for at in ALL_FAULTS {
                let e = env(b"crash me");
                let r = move_file(
                    &e.db,
                    &e.src,
                    &e.dst,
                    &e.sha,
                    None,
                    &e.bin,
                    Options {
                        force_copy,
                        crash_at: Some(at),
                        ..Default::default()
                    },
                );
                assert!(matches!(r, Err(TxnError::Crash(_))));
                let rec = recover(&e.db, &e.bin).unwrap();
                assert!(rec.needs_attention.is_empty(), "{at:?}: {rec:?}");
                let bin_has = e.bin.0.exists() && fs::read_dir(&e.bin.0).unwrap().count() > 0;
                assert!(
                    copies(&e) >= 1 || bin_has,
                    "{at:?} copy={force_copy}: no copy survived"
                );
                assert!(
                    !has_staged_file(&e.dst),
                    "{at:?} copy={force_copy}: temp left behind"
                );
                // Either fully moved, or untouched.
                if e.dst.exists() {
                    assert_eq!(sha256_file(&e.dst).unwrap(), e.sha);
                    assert!(
                        !e.src.exists(),
                        "{at:?} copy={force_copy}: duplicate left at source"
                    );
                } else {
                    assert!(
                        e.src.exists(),
                        "{at:?} copy={force_copy}: rolled back but source missing"
                    );
                }
                let again = recover(&e.db, &e.bin).unwrap();
                assert_eq!(
                    again,
                    Recovery::default(),
                    "{at:?}: recovery not idempotent"
                );
                let pending: i64 =
                    e.db.conn
                        .query_row(
                            "SELECT COUNT(*) FROM fs_journal WHERE state='pending'",
                            [],
                            |r| r.get(0),
                        )
                        .unwrap();
                assert_eq!(pending, 0);
            }
        }
    }
}
