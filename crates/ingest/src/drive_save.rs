//! Saving a document straight into SHULL Science in Google Drive (ADR-0029): one write, into the
//! file itself.
//!
//! The bytes are never put beside the document under another name and swapped in: written into the
//! same file, Google keeps the document's ID, its links and its earlier versions, and the other PC
//! never sees a stray file. So that a write cut off half way (the PC goes to sleep, Drive closes)
//! can't leave a broken document, the bytes are kept on this PC first and noted in the journal;
//! `finish` puts them in the next time Google Drive can be reached.

use crate::txn::explain_io;
use file_registry::library::sha256_file;
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

const OP: &str = "drive-save";

/// How every message about a save that was cut off ends.
pub const FINISHES: &str = "File Butler finishes it by itself.";

/// Said when a folder would be made while Google Drive is still loading.
pub const LOADING: &str =
    "Google Drive is still loading SHULL Science, so nothing was changed. Try again in a minute.";

/// One save at a time in this program, so `finish` never touches one that's being made.
static SAVING: Mutex<()> = Mutex::new(());

#[derive(Debug)]
pub enum SaveFail {
    /// The name is taken by a file that wasn't there a moment ago.
    Taken,
    /// The document isn't what it was when the save started (the other PC changed it).
    Changed,
    /// Google Drive is still loading its folders, so what isn't there can't be told yet.
    Loading,
    /// Nothing was written.
    NotStarted(io::Error),
    /// The write was cut off. It is noted, and `finish` completes it.
    CutOff(String),
}

impl SaveFail {
    pub fn message(&self, rel: &str) -> String {
        match self {
            SaveFail::Taken => {
                format!("SHULL Science/{rel} appeared while saving; nothing was replaced.")
            }
            SaveFail::Changed => format!(
                "SHULL Science/{rel} was changed on another PC while this was saving; nothing was replaced."
            ),
            SaveFail::Loading => LOADING.into(),
            SaveFail::NotStarted(e) => {
                format!("Couldn't save into SHULL Science: {}", explain_io(e))
            }
            SaveFail::CutOff(e) => format!(
                "Saving SHULL Science/{rel} was cut off ({e}). The document is kept on this PC and {FINISHES}"
            ),
        }
    }
}

/// A document written into SHULL Science and read back. Until `done`, the library check leaves it
/// alone, so it is recorded once, by whoever saved it.
pub struct Saved<'a> {
    db: &'a ProfileDb,
    id: String,
    kept: PathBuf,
    _one: MutexGuard<'static, ()>,
}

impl Saved<'_> {
    pub fn done(self) {
        close(self.db, &self.id, "done", &self.kept);
    }
}

fn close(db: &ProfileDb, id: &str, state: &str, kept: &Path) {
    let _ = db.conn.execute(
        "UPDATE fs_journal SET state=?1, completed_at=?2 WHERE id=?3",
        params![state, file_registry::time::now_rfc3339(), id],
    );
    let _ = fs::remove_file(kept); // our own kept copy, no longer needed
}

/// Is a save of this document under way, or cut off and waiting to be finished?
pub fn waiting(db: &ProfileDb, rel: &str) -> bool {
    db.conn
        .query_row(
            "SELECT 1 FROM fs_journal WHERE state='pending' AND op=?1 AND dst=?2",
            [OP, rel],
            |_| Ok(()),
        )
        .optional()
        .is_ok_and(|x| x.is_some())
}

/// Documents whose save was cut off and isn't finished yet.
pub fn waiting_all(db: &ProfileDb) -> Vec<String> {
    let q = db
        .conn
        .prepare("SELECT dst FROM fs_journal WHERE state='pending' AND op=?1 ORDER BY created_at");
    let Ok(mut q) = q else { return vec![] };
    q.query_map([OP], |r| r.get(0))
        .map(|v| v.flatten().collect())
        .unwrap_or_default()
}

/// Make a folder in SHULL Science, and the ones it's in. One that Google Drive hasn't shown yet would
/// then be there twice, so none is made in a course that shows nothing at all, or while what Drive
/// shows is still changing. A course folder itself is never made.
pub(crate) fn make_folder(lib: &Library, dir: &Path) -> Result<(), SaveFail> {
    if dir.is_dir() {
        return Ok(());
    }
    let there = dir
        .ancestors()
        .find(|p| p.is_dir())
        .filter(|p| p.starts_with(lib.root()) && *p != lib.root())
        .ok_or(SaveFail::Loading)?;
    let shown = || -> io::Result<BTreeSet<_>> {
        fs::read_dir(there)?.map(|e| Ok(e?.file_name())).collect()
    };
    let before = shown().map_err(SaveFail::NotStarted)?;
    if before.is_empty() && there.parent() == Some(lib.root()) {
        return Err(SaveFail::Loading);
    }
    settle::wait();
    if shown().map_err(SaveFail::NotStarted)? != before {
        return Err(SaveFail::Loading);
    }
    fs::create_dir_all(dir).map_err(SaveFail::NotStarted)
}

/// Write `src` (bytes `sha`) into the library in Google Drive as `rel`. `over` is the hash of the
/// document it replaces; None means the name must be free.
pub fn save<'a>(
    db: &'a ProfileDb,
    lib: &Library,
    rel: &str,
    src: &Path,
    sha: &str,
    over: Option<&str>,
) -> Result<Saved<'a>, SaveFail> {
    let one = SAVING.lock().unwrap_or_else(|p| p.into_inner());
    let not = |e: String| SaveFail::NotStarted(io::Error::other(e));
    let dst = lib.resolve(rel).map_err(|e| not(e.to_string()))?;
    let id = ulid::Ulid::new().to_string();
    let kept = lib.own_dir().join("saving").join(&id);
    fs::create_dir_all(kept.parent().unwrap()).map_err(SaveFail::NotStarted)?;
    let keep = || -> io::Result<()> {
        fs::copy(src, &kept)?;
        fs::OpenOptions::new().write(true).open(&kept)?.sync_all()
    };
    if let Err(e) = keep() {
        let _ = fs::remove_file(&kept);
        return Err(SaveFail::NotStarted(e));
    }
    if sha256_file(&kept).ok().as_deref() != Some(sha) {
        let _ = fs::remove_file(&kept);
        return Err(not("the document changed while it was being saved".into()));
    }
    if let Err(e) = db.conn.execute(
        "INSERT INTO fs_journal (id, op, src, dst, expected_sha256, state, inverse_json, created_at) VALUES (?1,?2,?3,?4,?5,'pending',?6,?7)",
        params![id, OP, kept.to_string_lossy(), rel, sha, serde_json::json!({ "over": over }).to_string(), file_registry::time::now_rfc3339()],
    ) {
        let _ = fs::remove_file(&kept);
        return Err(not(e.to_string()));
    }
    let started = match over {
        Some(o) => match sha256_file(&dst) {
            Ok(cur) if cur == o => fs::OpenOptions::new()
                .write(true)
                .truncate(true)
                .open(&dst)
                .map_err(SaveFail::NotStarted),
            Ok(_) => Err(SaveFail::Changed),
            Err(e) => Err(not(e.to_string())),
        },
        None => dst
            .parent()
            .map_or(Ok(()), |d| make_folder(lib, d))
            .and_then(|()| {
                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&dst)
                    .map_err(|e| match e.kind() {
                        io::ErrorKind::AlreadyExists => SaveFail::Taken,
                        _ => SaveFail::NotStarted(e),
                    })
            }),
    };
    let out = match started {
        Ok(f) => f,
        Err(e) => {
            close(db, &id, "rolled-back", &kept);
            return Err(e);
        }
    };
    let first = write_all(&kept, out).and_then(|()| check(&dst, sha));
    let written = match first {
        Err(e) if !cut::is(&e) => fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(&dst)
            .and_then(|f| write_all(&kept, f))
            .and_then(|()| check(&dst, sha)),
        x => x,
    };
    match written {
        Ok(()) => {
            // Whole from here on: if it isn't there later, someone moved it.
            let _ = db.conn.execute(
                "UPDATE fs_journal SET inverse_json=json_set(inverse_json,'$.whole',1) WHERE id=?1",
                [&id],
            );
            Ok(Saved {
                db,
                id,
                kept,
                _one: one,
            })
        }
        Err(e) => Err(SaveFail::CutOff(explain_io(&e))),
    }
}

fn check(dst: &Path, sha: &str) -> io::Result<()> {
    match sha256_file(dst) {
        Ok(h) if h == sha => Ok(()),
        Ok(_) => Err(io::Error::other("it didn't match when read back")),
        Err(e) => Err(io::Error::other(e.to_string())),
    }
}

fn write_all(src: &Path, mut out: fs::File) -> io::Result<()> {
    let mut input = fs::File::open(src)?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            return out.sync_all();
        }
        if cut::here() {
            out.write_all(&buf[..n / 2])?;
            out.sync_all()?;
            return Err(cut::error());
        }
        out.write_all(&buf[..n])?;
    }
}

/// Is `dst` what a cut-off write of `src` leaves: the start of its bytes, possibly followed by
/// zeros, and no longer than it?
fn cut_off(dst: &Path, src: &Path) -> bool {
    let (Ok(d), Ok(s)) = (fs::read(dst), fs::read(src)) else {
        return false;
    };
    if d.len() > s.len() {
        return false;
    }
    let same = d.iter().zip(&s).take_while(|(a, b)| a == b).count();
    d[same..].iter().all(|&b| b == 0)
}

/// Finish every save that was cut off, from the copy kept on this PC. A document that isn't what the
/// cut-off write left (someone changed, moved or removed it since) is left as it is. Returns the
/// documents finished. Safe to run at any time.
pub fn finish(db: &ProfileDb, lib: &Library) -> Vec<String> {
    if !lib.is_in_drive() || !lib.reachable() || waiting_all(db).is_empty() {
        return vec![];
    }
    let _one = SAVING.lock().unwrap_or_else(|p| p.into_inner());
    struct Cut {
        id: String,
        kept: PathBuf,
        rel: String,
        sha: String,
        over: Option<String>,
        whole: bool,
    }
    let rows: Vec<Cut> = {
        let q = db.conn.prepare("SELECT id, src, dst, expected_sha256, json_extract(inverse_json,'$.over'), json_extract(inverse_json,'$.whole') IS NOT NULL FROM fs_journal WHERE state='pending' AND op=?1 ORDER BY created_at");
        let Ok(mut q) = q else { return vec![] };
        q.query_map([OP], |r| {
            Ok(Cut {
                id: r.get(0)?,
                kept: PathBuf::from(r.get::<_, String>(1)?),
                rel: r.get(2)?,
                sha: r.get(3)?,
                over: r.get(4)?,
                whole: r.get(5)?,
            })
        })
        .map(|v| v.flatten().collect())
        .unwrap_or_default()
    };
    let mut finished = vec![];
    for Cut { id, kept, rel, sha, over, whole } in rows {
        let Ok(dst) = lib.resolve(&rel) else { continue };
        let there = dst.exists();
        if there {
            let Ok(cur) = sha256_file(&dst) else { continue }; // can't be read just now
            if cur == sha {
                close(db, &id, "done", &kept);
                continue;
            }
            // Still the version it was replacing (Drive closed before it had any of the new one), or
            // the start of the new one: finish it. Anything else is someone's own change.
            if over.as_deref() != Some(cur.as_str()) && !cut_off(&dst, &kept) {
                close(db, &id, "rolled-back", &kept);
                continue;
            }
        } else if over.is_some() || whole {
            close(db, &id, "rolled-back", &kept); // the document was moved or taken out since
            continue;
        }
        // Nothing is opened for writing unless the kept copy is whole.
        if sha256_file(&kept).ok().as_deref() != Some(sha.as_str()) {
            close(db, &id, "rolled-back", &kept);
            let _ = db.log_activity(
                "drive.unfinished",
                &format!("SHULL Science/{rel} wasn't saved completely, and the copy kept on this PC is gone. Save it again."),
                None,
            );
            continue;
        }
        let mut to = fs::OpenOptions::new();
        to.write(true);
        if there {
            to.truncate(true);
        } else {
            // Drive closed before it had any of it.
            to.create_new(true);
            if dst.parent().is_some_and(|d| make_folder(lib, d).is_err()) {
                continue;
            }
        }
        let again = to
            .open(&dst)
            .and_then(|f| write_all(&kept, f))
            .and_then(|()| check(&dst, &sha));
        if again.is_err() {
            continue; // tried again at the next check
        }
        let _ = db.log_activity(
            "drive.finished",
            &format!("Finished saving SHULL Science/{rel}, which had been cut off"),
            None,
        );
        finished.push(rel);
        close(db, &id, "done", &kept);
    }
    finished
}

/// The moment Google Drive gets to show folders it was still loading.
pub(crate) mod settle {
    #[cfg(not(test))]
    pub(crate) fn wait() {
        std::thread::sleep(std::time::Duration::from_secs(3));
    }
    /// Tests don't wait: they say what Drive shows meanwhile.
    #[cfg(test)]
    pub(crate) fn wait() {
        if let Some(f) = MEANWHILE.with(|c| c.borrow_mut().take()) {
            f();
        }
    }
    #[cfg(test)]
    type Meanwhile = std::cell::RefCell<Option<Box<dyn FnOnce()>>>;
    #[cfg(test)]
    thread_local! { static MEANWHILE: Meanwhile = const { std::cell::RefCell::new(None) }; }
    #[cfg(test)]
    pub(crate) fn meanwhile(f: impl FnOnce() + 'static) {
        MEANWHILE.with(|c| *c.borrow_mut() = Some(Box::new(f)));
    }
}

/// Tests stop a write half way, as a power cut would.
#[cfg(test)]
pub(crate) mod cut {
    use std::{cell::Cell, io};
    thread_local! { static NEXT: Cell<bool> = const { Cell::new(false) }; }
    pub(crate) fn next() {
        NEXT.with(|c| c.set(true));
    }
    pub(super) fn here() -> bool {
        NEXT.with(|c| c.replace(false))
    }
    pub(super) fn error() -> io::Error {
        io::Error::other("power cut (test)")
    }
    pub(super) fn is(e: &io::Error) -> bool {
        e.to_string() == "power cut (test)"
    }
}
#[cfg(not(test))]
mod cut {
    use std::io;
    pub(super) fn here() -> bool {
        false
    }
    pub(super) fn error() -> io::Error {
        io::Error::other("stopped")
    }
    pub(super) fn is(_: &io::Error) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;

    struct Env {
        _d: tempfile::TempDir,
        db: ProfileDb,
        lib: Library,
        src: PathBuf,
        sha: String,
    }
    fn env(bytes: &[u8]) -> Env {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        fs::create_dir_all(d.path().join("SHULL Science/Physics/Unit 02 - Forces")).unwrap();
        let lib = Library::in_drive(d.path().join("SHULL Science"), d.path().join("own")).unwrap();
        let src = d.path().join("job.docx");
        fs::write(&src, bytes).unwrap();
        let sha = sha256_file(&src).unwrap();
        Env { _d: d, db, lib, src, sha }
    }
    const REL: &str = "Physics/Unit 01 - Motion/1.1 Lab.docx";
    fn kept(e: &Env) -> usize {
        fs::read_dir(e.lib.own_dir().join("saving")).map(|d| d.count()).unwrap_or(0)
    }
    fn files(e: &Env) -> Vec<String> {
        let dir = e.lib.root().join("Physics/Unit 01 - Motion");
        fs::read_dir(dir).unwrap().flatten().map(|f| f.file_name().to_string_lossy().into()).collect()
    }

    #[test]
    fn one_write_leaves_one_file_and_nothing_beside_it() {
        let e = env(b"the lab");
        let s = save(&e.db, &e.lib, REL, &e.src, &e.sha, None).unwrap_or_else(|f| panic!("{f:?}"));
        assert!(waiting(&e.db, REL), "the library check leaves it alone until it's recorded");
        s.done();
        assert!(!waiting(&e.db, REL));
        assert_eq!(files(&e), ["1.1 Lab.docx"]);
        assert_eq!(kept(&e), 0);
        // The name is taken now; nothing is replaced by accident.
        assert!(matches!(save(&e.db, &e.lib, REL, &e.src, &e.sha, None), Err(SaveFail::Taken)));
        assert_eq!(kept(&e), 0);
    }

    /// A new PC signs in to Google Drive, which shows the folders bit by bit: a unit folder that
    /// isn't shown yet is never made a second time.
    #[test]
    fn no_folder_is_made_while_google_drive_is_still_loading() {
        let e = env(b"the lab");
        let physics = e.lib.root().join("Physics");
        let real = physics.join("Unit 01 - Motion in One Dimension");
        settle::meanwhile({
            let real = real.clone();
            move || fs::create_dir_all(real).unwrap()
        });
        let save_it = || save(&e.db, &e.lib, REL, &e.src, &e.sha, None).map(Saved::done);
        let shown = |d: &Path| fs::read_dir(d).unwrap().count();
        assert!(matches!(save_it(), Err(SaveFail::Loading)));
        assert_eq!((shown(&physics), shown(&real)), (2, 0));
        // A course that shows nothing at all, or isn't there, hasn't loaded either.
        for d in [&real, &physics.join("Unit 02 - Forces")] {
            fs::remove_dir(d).unwrap();
        }
        assert!(matches!(save_it(), Err(SaveFail::Loading)));
        assert_eq!(shown(&physics), 0);
        fs::remove_dir(&physics).unwrap();
        assert!(matches!(save_it(), Err(SaveFail::Loading)));
        assert_eq!(shown(e.lib.root()), 0);
        assert_eq!((kept(&e), waiting_all(&e.db).len()), (0, 0));
        // Loaded, and the folder really isn't there: it's made.
        fs::create_dir_all(physics.join("Unit 02 - Forces")).unwrap();
        save_it().unwrap_or_else(|f| panic!("{f:?}"));
        assert_eq!(files(&e), ["1.1 Lab.docx"]);
    }

    #[cfg(unix)]
    #[test]
    fn replacing_writes_into_the_same_file_so_google_keeps_its_link() {
        use std::os::unix::fs::MetadataExt;
        let e = env(b"new");
        let dst = e.lib.resolve(REL).unwrap();
        fs::create_dir_all(dst.parent().unwrap()).unwrap();
        fs::write(&dst, b"the older, longer version").unwrap();
        let (ino, old) = (fs::metadata(&dst).unwrap().ino(), sha256_file(&dst).unwrap());
        save(&e.db, &e.lib, REL, &e.src, &e.sha, Some(&old)).unwrap_or_else(|f| panic!("{f:?}")).done();
        assert_eq!(fs::read(&dst).unwrap(), b"new");
        assert_eq!(fs::metadata(&dst).unwrap().ino(), ino);
        // The other PC changed it since: refused, and left as it is.
        let r = save(&e.db, &e.lib, REL, &e.src, &e.sha, Some(&old));
        assert!(matches!(r, Err(SaveFail::Changed)));
        assert_eq!(fs::read(&dst).unwrap(), b"new");
    }

    #[test]
    fn a_save_cut_off_half_way_is_finished_next_time() {
        for replace in [false, true] {
            let e = env(&vec![7u8; 200_000]);
            let dst = e.lib.resolve(REL).unwrap();
            let old = replace.then(|| {
                fs::create_dir_all(dst.parent().unwrap()).unwrap();
                fs::write(&dst, b"older").unwrap();
                sha256_file(&dst).unwrap()
            });
            cut::next();
            let r = save(&e.db, &e.lib, REL, &e.src, &e.sha, old.as_deref());
            assert!(matches!(r, Err(SaveFail::CutOff(_))));
            assert_ne!(sha256_file(&dst).unwrap(), e.sha);
            assert_eq!(waiting_all(&e.db), [REL]);
            fs::remove_file(&e.src).unwrap(); // even with the job folder gone
            // Drive is closed for now: nothing is lost and nothing is made.
            let away = e.lib.root().with_file_name("closed");
            fs::rename(e.lib.root(), &away).unwrap();
            assert!(finish(&e.db, &e.lib).is_empty() && !e.lib.root().exists());
            fs::rename(&away, e.lib.root()).unwrap();
            assert_eq!(finish(&e.db, &e.lib), [REL]);
            assert_eq!(sha256_file(&dst).unwrap(), e.sha);
            assert_eq!((kept(&e), waiting_all(&e.db).len()), (0, 0));
        }
    }

    /// Google Drive closed in the middle of a save and, when it opened again, had none of it: a new
    /// document isn't there, a replaced one is the older version again. It's still finished.
    #[test]
    fn a_save_google_drive_lost_completely_is_still_finished() {
        for replace in [false, true] {
            let e = env(&vec![7u8; 200_000]);
            let dst = e.lib.resolve(REL).unwrap();
            let old = replace.then(|| {
                fs::create_dir_all(dst.parent().unwrap()).unwrap();
                fs::write(&dst, b"older").unwrap();
                sha256_file(&dst).unwrap()
            });
            cut::next();
            assert!(save(&e.db, &e.lib, REL, &e.src, &e.sha, old.as_deref()).is_err());
            if replace {
                fs::write(&dst, b"older").unwrap();
            } else {
                fs::remove_dir_all(dst.parent().unwrap()).unwrap();
            }
            assert_eq!(finish(&e.db, &e.lib), [REL], "replace: {replace}");
            assert_eq!(sha256_file(&dst).unwrap(), e.sha);
            assert_eq!((kept(&e), waiting_all(&e.db).len()), (0, 0));
        }
    }

    #[test]
    fn a_document_moved_after_a_cut_off_replacement_is_not_made_a_second_time() {
        let e = env(&vec![7u8; 200_000]);
        let dst = e.lib.resolve(REL).unwrap();
        fs::create_dir_all(dst.parent().unwrap()).unwrap();
        fs::write(&dst, b"older").unwrap();
        let old = sha256_file(&dst).unwrap();
        cut::next();
        assert!(save(&e.db, &e.lib, REL, &e.src, &e.sha, Some(&old)).is_err());
        fs::rename(&dst, dst.with_file_name("moved.docx")).unwrap();
        assert!(finish(&e.db, &e.lib).is_empty());
        assert_eq!(files(&e), ["moved.docx"]);
        assert!(waiting_all(&e.db).is_empty());
    }

    /// File Butler stopped after the document was whole and before it was recorded; by the next
    /// start the other PC had moved it.
    #[test]
    fn a_whole_document_moved_before_it_was_recorded_is_not_made_again() {
        let e = env(b"new document");
        drop(save(&e.db, &e.lib, REL, &e.src, &e.sha, None).unwrap()); // stopped before `done`
        assert_eq!(waiting_all(&e.db), [REL]);
        let dst = e.lib.resolve(REL).unwrap();
        fs::rename(&dst, dst.with_file_name("moved.docx")).unwrap();
        assert!(finish(&e.db, &e.lib).is_empty());
        assert_eq!(files(&e), ["moved.docx"]);
        assert_eq!((kept(&e), waiting_all(&e.db).len()), (0, 0));
    }

    #[test]
    fn a_document_is_never_opened_for_writing_when_the_kept_copy_is_gone() {
        let e = env(&vec![7u8; 200_000]);
        let dst = e.lib.resolve(REL).unwrap();
        fs::create_dir_all(dst.parent().unwrap()).unwrap();
        fs::write(&dst, b"older").unwrap();
        let old = sha256_file(&dst).unwrap();
        cut::next();
        assert!(save(&e.db, &e.lib, REL, &e.src, &e.sha, Some(&old)).is_err());
        fs::write(&dst, b"older").unwrap();
        fs::remove_dir_all(e.lib.own_dir().join("saving")).unwrap();
        assert!(finish(&e.db, &e.lib).is_empty());
        assert_eq!(fs::read(&dst).unwrap(), b"older");
        assert!(waiting_all(&e.db).is_empty());
    }

    #[test]
    fn a_cut_off_document_someone_has_since_changed_is_left_alone() {
        let e = env(&vec![7u8; 200_000]);
        cut::next();
        assert!(save(&e.db, &e.lib, REL, &e.src, &e.sha, None).is_err());
        let dst = e.lib.resolve(REL).unwrap();
        fs::write(&dst, b"typed over by hand").unwrap();
        assert!(finish(&e.db, &e.lib).is_empty());
        assert_eq!(fs::read(&dst).unwrap(), b"typed over by hand");
        assert!(waiting_all(&e.db).is_empty());
    }
}
