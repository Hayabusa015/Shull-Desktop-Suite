//! Backup engine tests with the Drive for Desktop folder provider and a scripted failing provider:
//! the queue and its states, offline/sign-in handling, manifests, second-computer refresh, and
//! rebuilding the registry after the database is lost (acceptance test 15).
use super::*;
use crate::resources::{apply, course_of_path, identity, register, sweep, Revs};
use crate::txn::Release;
use drive_provider::{DesktopFolder, PutOutcome, SaveSession};
use file_registry::open_profile_db;
use std::cell::RefCell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

struct Bin(PathBuf);
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        let n = fs::read_dir(&self.0)?.count();
        fs::rename(
            src,
            self.0.join(format!(
                "{n}-{}",
                src.file_name().unwrap().to_string_lossy()
            )),
        )
    }
}

struct Computer {
    db: ProfileDb,
    lib: Library,
    bin: Bin,
    pack: classify::RulePack,
    dbpath: PathBuf,
}

fn computer(root: &Path, name: &str) -> Computer {
    let dbpath = root.join(format!("{name}.db"));
    let db = open_profile_db(&dbpath).unwrap();
    let lib = Library::new(root.join(format!("{name}-lib"))).unwrap();
    Computer {
        db,
        lib,
        bin: Bin(root.join(format!("{name}-bin"))),
        pack: classify::RulePack::embedded(),
        dbpath,
    }
}

impl Computer {
    fn r(&self) -> Revs<'_> {
        Revs {
            db: &self.db,
            lib: &self.lib,
            pack: Some(&self.pack),
            release: &self.bin,
        }
    }
    fn file(&self, rel: &str, bytes: &[u8]) -> resources::Registered {
        let p = self.lib.root().join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        let sha = sha256_file(&p).unwrap();
        let id = identity(
            Some(&self.pack),
            rel,
            course_of_path(Some(&self.pack), rel).as_deref(),
        );
        let attach = match resources::match_incoming(
            &self.r(),
            &resources::Incoming {
                path: &p,
                sha: "-",
                identity: &id,
            },
        )
        .unwrap()
        {
            resources::Match::Attach { resource_id } => Some(resource_id),
            _ => None,
        };
        register(&self.r(), rel, &sha, &id, attach.as_deref(), false, false).unwrap()
    }
    fn new_version(&self, file_id: &str, bytes: &[u8], scratch: &Path) -> String {
        let p = scratch.join(format!("dl-{}", ulid::Ulid::new()));
        fs::write(&p, bytes).unwrap();
        let sha = sha256_file(&p).unwrap();
        apply(&self.r(), file_id, &p, &sha, Provenance::Ingest, false).unwrap()
    }
    fn chains(&self) -> Vec<(String, String, Vec<(String, Option<String>, String)>)> {
        let mut q = self.db.conn.prepare("SELECT v.resource_id, f.id FROM resource_files f JOIN variants v ON v.id=f.variant_id ORDER BY f.id").unwrap();
        let files: Vec<(String, String)> = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        files
            .into_iter()
            .map(|(rid, fid)| {
                let mut q = self.db.conn.prepare("SELECT id, parent_revision_id, sha256 FROM revisions WHERE resource_file_id=?1 ORDER BY observed_at, id").unwrap();
                let revs = q.query_map([&fid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().collect::<Result<_, _>>().unwrap();
                (rid, fid, revs)
            })
            .collect()
    }
}

fn desktop_dest(c: &Computer, folder: &DesktopFolder) -> Destination {
    folder.claim("P", "tok", "now").unwrap();
    set_destination(
        &c.db,
        "drive-desktop",
        &folder.root.to_string_lossy(),
        &folder.root.to_string_lossy(),
        "tok",
    )
    .unwrap()
}

#[test]
fn queue_writes_to_the_drive_folder_and_tracks_states() {
    let d = tempfile::tempdir().unwrap();
    let a = computer(d.path(), "a");
    let lab = a.file("Physics/1.3 Lab - Motion Graphs.pdf", b"lab v1");
    a.file("Physics/1.3 Lab Key - Motion Graphs.pdf", b"key");
    let folder = DesktopFolder::new(d.path().join("Drive/Shull File Butler/Teaching"));
    let dest = desktop_dest(&a, &folder);
    let st = run(&a.r(), &folder, &dest, "P", 50).unwrap();
    assert_eq!((st.written, st.verified, st.manifests), (2, 0, 1), "{st:?}");
    assert_eq!(
        fs::read(
            folder
                .root
                .join("files/Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"lab v1"
    );
    let s = status(&a.db).unwrap();
    assert_eq!((s.tracked, s.written, s.verified, s.queued), (2, 2, 0, 0));
    assert_eq!(
        file_states(&a.db, "Physics")
            .unwrap()
            .get("Physics/1.3 Lab - Motion Graphs.pdf")
            .map(String::as_str),
        Some("written")
    );
    // Nothing changed: a second run does nothing.
    let st = run(&a.r(), &folder, &dest, "P", 50).unwrap();
    assert_eq!(st.written + st.manifests, 0);
    // A new version is queued, backed up to the same place, and the manifest records the chain.
    a.new_version(&lab.file_id, b"lab v2", d.path());
    assert_eq!(
        file_states(&a.db, "Physics")
            .unwrap()
            .get("Physics/1.3 Lab - Motion Graphs.pdf"),
        None,
        "the new version isn't backed up yet"
    );
    let st = run(&a.r(), &folder, &dest, "P", 50).unwrap();
    assert_eq!((st.written, st.manifests), (1, 1));
    assert_eq!(
        fs::read(
            folder
                .root
                .join("files/Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"lab v2"
    );
    let ms = read_manifests(&folder, "P").unwrap();
    assert_eq!(ms.len(), 1);
    let lab_m = ms[0].files.iter().find(|f| f.id == lab.file_id).unwrap();
    assert_eq!(lab_m.revisions.len(), 2);
    assert_eq!(
        lab_m.revisions[1].parent.as_deref(),
        Some(lab_m.revisions[0].id.as_str())
    );
    // Verify: a damaged backup copy is noticed and re-queued.
    fs::write(
        folder
            .root
            .join("files/Physics/1.3 Lab - Motion Graphs.pdf"),
        b"damaged",
    )
    .unwrap();
    let v = verify_all(&a.r(), &folder, &dest).unwrap();
    assert_eq!(v.get("mismatch"), Some(&1));
    assert_eq!(run(&a.r(), &folder, &dest, "P", 50).unwrap().written, 1);
    assert_eq!(
        fs::read(
            folder
                .root
                .join("files/Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"lab v2"
    );
}

#[test]
fn refuses_shull_science_as_a_destination() {
    let d = tempfile::tempdir().unwrap();
    let a = computer(d.path(), "a");
    assert!(set_destination(
        &a.db,
        "drive-desktop",
        "G:\\My Drive\\SHULL Science",
        "x",
        "t"
    )
    .is_err());
    assert!(destination(&a.db).unwrap().is_none());
}

/// A provider that fails as scripted, then succeeds.
struct Flaky {
    script: Mutex<Vec<ProviderError>>,
    puts: Mutex<u32>,
    /// What goes on elsewhere in the app while a file is being sent.
    meanwhile: Box<dyn Fn() + Send + Sync>,
}
impl BackupProvider for Flaky {
    fn kind(&self) -> drive_provider::ProviderKind {
        drive_provider::ProviderKind::DriveApi
    }
    fn describe(&self) -> String {
        "flaky".into()
    }
    fn put(
        &self,
        job: &BackupJob,
        _src: &Path,
        _e: Option<&RemoteMapping>,
        save: SaveSession,
    ) -> Result<PutOutcome, ProviderError> {
        if let Some(e) = self.script.lock().unwrap().pop() {
            save("https://upload.example/session-1");
            return Err(e);
        }
        *self.puts.lock().unwrap() += 1;
        (self.meanwhile)();
        Ok(PutOutcome::Confirmed {
            remote_id: format!("drive-{}", job.resource_file_id),
        })
    }
    fn verify(
        &self,
        _m: &RemoteMapping,
        _s: &str,
        _md5: &str,
    ) -> Result<Verification, ProviderError> {
        Ok(Verification::Confirmed)
    }
    fn put_manifest(
        &self,
        rid: &str,
        _j: &[u8],
        _e: Option<&str>,
    ) -> Result<String, ProviderError> {
        Ok(format!("m-{rid}"))
    }
    fn list_manifests(&self) -> Result<Vec<Vec<u8>>, ProviderError> {
        Ok(vec![])
    }
    fn fetch(&self, _r: &str, _t: &Path) -> Result<(), ProviderError> {
        Err(ProviderError::Missing)
    }
}

#[test]
fn offline_sign_in_and_errors_keep_jobs_queued_and_never_claim_success() {
    let d = tempfile::tempdir().unwrap();
    let a = computer(d.path(), "a");
    a.file("Physics/1.3 Lab - Motion Graphs.pdf", b"lab");
    let dest = set_destination(
        &a.db,
        "drive-api",
        "FOLDER1",
        "Google Drive › Shull File Butler › Teaching",
        "t",
    )
    .unwrap();
    // Scripted (popped from the end): offline, then sign-in needed, then a server error.
    let p = Flaky {
        script: Mutex::new(vec![
            ProviderError::Other("500".into()),
            ProviderError::AuthRequired,
            ProviderError::Offline("no network".into()),
        ]),
        puts: Mutex::new(0),
        meanwhile: Box::new(|| {}),
    };
    let st = run(&a.r(), &p, &dest, "P", 10).unwrap();
    assert_eq!(st.stopped.as_deref(), Some("offline"));
    let s = status(&a.db).unwrap();
    assert_eq!((s.verified, s.retrying), (0, 1));
    // The resumable session was saved before anything was sent.
    let sess: Option<String> =
        a.db.conn
            .query_row("SELECT resumable_session_uri FROM backup_jobs", [], |r| {
                r.get(0)
            })
            .unwrap();
    assert_eq!(sess.as_deref(), Some("https://upload.example/session-1"));
    a.db.conn
        .execute("UPDATE backup_jobs SET next_attempt_at=NULL", [])
        .unwrap();
    assert_eq!(
        run(&a.r(), &p, &dest, "P", 10).unwrap().stopped.as_deref(),
        Some("auth")
    );
    assert_eq!(status(&a.db).unwrap().paused, 1);
    let st = run(&a.r(), &p, &dest, "P", 10).unwrap();
    assert_eq!(st.retried, 1, "a server error backs off");
    a.db.conn
        .execute("UPDATE backup_jobs SET next_attempt_at=NULL", [])
        .unwrap();
    let st = run(&a.r(), &p, &dest, "P", 10).unwrap();
    assert_eq!(st.verified, 1);
    assert_eq!(*p.puts.lock().unwrap(), 1);
    assert_eq!(status(&a.db).unwrap().verified, 1);
}

/// Nobody waits for the worker when the backup is turned off or gets another place: it notices by itself.
#[test]
fn nothing_more_is_sent_once_the_backup_goes_elsewhere() {
    for elsewhere in [false, true] {
        let d = tempfile::tempdir().unwrap();
        let a = computer(d.path(), "a");
        for n in 1..=3u8 {
            a.file(&format!("Physics/1.{n} Lab - Number {n}.pdf"), &[n; 8]);
        }
        let dest = set_destination(&a.db, "drive-api", "FOLDER1", "One", "t").unwrap();
        let dbpath = a.dbpath.clone();
        let p = Flaky {
            script: Mutex::new(vec![]),
            puts: Mutex::new(0),
            meanwhile: Box::new(move || {
                let db = open_profile_db(&dbpath).unwrap();
                if elsewhere {
                    set_destination(&db, "drive-api", "FOLDER2", "Two", "t").unwrap();
                } else {
                    clear_destination(&db).unwrap();
                }
            }),
        };
        run(&a.r(), &p, &dest, "P", 25).unwrap();
        assert_eq!(*p.puts.lock().unwrap(), 1, "it went on sending to the old place");
        // The file that was under way isn't taken for one that's in the new place.
        let s = status(&a.db).unwrap();
        assert_eq!((s.verified, s.written), (0, 0));
        assert_eq!(s.destination.is_some(), elsewhere);
        let left: i64 =
            a.db.conn
                .query_row("SELECT (SELECT COUNT(*) FROM remote_mappings) + (SELECT COUNT(*) FROM backup_manifests)", [], |r| r.get(0))
                .unwrap();
        assert_eq!(left, 0);
    }
}

#[test]
fn at15_rebuild_after_database_loss_keeps_ids_and_revision_chains() {
    let d = tempfile::tempdir().unwrap();
    let a = computer(d.path(), "a");
    let lab = a.file("Physics/1.3 Lab - Motion Graphs.pdf", b"lab v1");
    a.file("Physics/1.3 Lab Key - Motion Graphs.pdf", b"key");
    a.file("Notes/plan.txt", b"plan");
    a.new_version(&lab.file_id, b"lab v2", d.path());
    a.new_version(&lab.file_id, b"lab v3", d.path());
    let folder = DesktopFolder::new(d.path().join("Drive/Shull File Butler/Teaching"));
    let dest = desktop_dest(&a, &folder);
    run(&a.r(), &folder, &dest, "P", 50).unwrap();
    let before = a.chains();
    // The database is lost. The library (and its version store) survive.
    let (lib_root, dbpath) = (a.lib.root().to_path_buf(), a.dbpath.clone());
    drop(a);
    fs::remove_file(&dbpath).unwrap();
    let _ = fs::remove_file(dbpath.with_extension("db-wal"));
    let _ = fs::remove_file(dbpath.with_extension("db-shm"));
    let b = Computer {
        db: open_profile_db(&dbpath).unwrap(),
        lib: Library::new(&lib_root).unwrap(),
        bin: Bin(d.path().join("bin2")),
        pack: classify::RulePack::embedded(),
        dbpath,
    };
    folder.claim("P", "tok", "now").unwrap();
    let dest2 = set_destination(
        &b.db,
        "drive-desktop",
        &folder.root.to_string_lossy(),
        &folder.root.to_string_lossy(),
        "tok",
    )
    .unwrap();
    let ms = read_manifests(&folder, "P").unwrap();
    let st = rebuild(&b.db, &b.lib, Some(&dest2), &ms).unwrap();
    assert_eq!(
        (st.resources, st.files, st.revisions, st.missing_locally),
        (2, 3, 5, 0),
        "{st:?}"
    );
    assert_eq!(
        b.chains(),
        before,
        "resource ids and revision chains are identical"
    );
    // The surviving version store is reused: earlier versions are still restorable.
    let h = resources::history(&b.r(), "Physics/1.3 Lab - Motion Graphs.pdf")
        .unwrap()
        .unwrap();
    assert_eq!(h.revisions.iter().filter(|r| r.restorable).count(), 2);
    // A sweep afterwards finds nothing new to adopt or record.
    let s = sweep(&b.r()).unwrap();
    assert_eq!((s.adopted, s.in_place, s.missing), (0, 0, 0), "{s:?}");
}

#[test]
fn second_computer_sees_a_newer_version_and_refreshes_explicitly() {
    let d = tempfile::tempdir().unwrap();
    let home = computer(d.path(), "home");
    let school = computer(d.path(), "school");
    let folder = DesktopFolder::new(d.path().join("Drive/Shull File Butler/Teaching"));
    let dh = desktop_dest(&home, &folder);
    let lab = home.file("Physics/1.3 Lab - Motion Graphs.pdf", b"v1");
    run(&home.r(), &folder, &dh, "P", 50).unwrap();
    // School starts from the backup: rebuild, then fetch the file into its library.
    let ds = set_destination(
        &school.db,
        "drive-desktop",
        &folder.root.to_string_lossy(),
        "x",
        "tok",
    )
    .unwrap();
    rebuild(
        &school.db,
        &school.lib,
        Some(&ds),
        &read_manifests(&folder, "P").unwrap(),
    )
    .unwrap();
    restore_file(&school.r(), &folder, &ds, &lab.file_id).unwrap();
    assert_eq!(
        fs::read(
            school
                .lib
                .root()
                .join("Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"v1"
    );
    // Home edits; school is told, and pulls only when asked.
    let v2 = home.new_version(&lab.file_id, b"v2 from home", d.path());
    run(&home.r(), &folder, &dh, "P", 50).unwrap();
    let ms = read_manifests(&folder, "P").unwrap();
    let newer = newer_in_backup(&school.db, &ms).unwrap();
    assert_eq!(newer.len(), 1);
    assert!(!newer[0].diverged && !newer[0].this_device);
    assert_eq!(
        fs::read(
            school
                .lib
                .root()
                .join("Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"v1",
        "nothing pulled automatically"
    );
    let got = refresh(&school.r(), &folder, &ms, &lab.file_id).unwrap();
    assert_eq!(got, v2, "the same revision id on both computers");
    assert_eq!(
        fs::read(
            school
                .lib
                .root()
                .join("Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"v2 from home"
    );
    assert!(newer_in_backup(&school.db, &ms).unwrap().is_empty());
    // If school had also edited it, refresh refuses rather than overwrite.
    let v3 = home.new_version(&lab.file_id, b"v3 from home", d.path());
    run(&home.r(), &folder, &dh, "P", 50).unwrap();
    school.new_version(&lab.file_id, b"school edit", d.path());
    let ms = read_manifests(&folder, "P").unwrap();
    let newer = newer_in_backup(&school.db, &ms).unwrap();
    assert!(newer[0].diverged && newer[0].revision_id == v3);
    assert!(refresh(&school.r(), &folder, &ms, &lab.file_id).is_err());
    assert_eq!(
        fs::read(
            school
                .lib
                .root()
                .join("Physics/1.3 Lab - Motion Graphs.pdf")
        )
        .unwrap(),
        b"school edit"
    );
    let _ = RefCell::new(0);
}

#[test]
fn archived_copies_do_not_mask_new_unprotected_files() {
    let d = tempfile::tempdir().unwrap();
    let a = computer(d.path(), "a");
    a.file("Physics/1.3 Lab - Motion Graphs.pdf", b"old");
    let folder = DesktopFolder::new(d.path().join("Drive/Shull File Butler/Teaching"));
    let dest = desktop_dest(&a, &folder);
    run(&a.r(), &folder, &dest, "P", 50).unwrap();
    assert_eq!(status(&a.db).unwrap().written, 1);
    a.db.conn
        .execute("UPDATE resources SET archived=1", [])
        .unwrap();
    assert!(verify_all(&a.r(), &folder, &dest).unwrap().is_empty());
    a.file("Physics/1.4 Lab - Velocity.pdf", b"new");
    let s = status(&a.db).unwrap();
    assert_eq!((s.tracked, s.written, s.verified), (1, 0, 0));
}

#[test]
fn linked_pcs_sync_offline_edits_preserve_conflicts_and_support_restore() {
    use crate::sync::{configure, run};
    let d = tempfile::tempdir().unwrap();
    let home = computer(d.path(), "home");
    let work = computer(d.path(), "work");
    let dir = d.path().join("Drive");
    fs::create_dir(&dir).unwrap();
    configure(&home.db, Some(&dir), true, true).unwrap();
    assert!(configure(&work.db, Some(&dir), false, false).is_err());
    configure(&work.db, Some(&dir), true, false).unwrap();
    let path = "Chemistry/1.1 Lab - Test.pdf";
    let f = home.file(path, b"first");
    assert_eq!(run(&home.r()).unwrap().sent, 1);
    assert_eq!(run(&work.r()).unwrap().received, 1);
    assert_eq!(fs::read(work.lib.root().join(path)).unwrap(), b"first");
    assert_eq!(run(&home.r()).unwrap().received, 0);
    let offline = d.path().join("Offline");
    fs::rename(&dir, &offline).unwrap();
    work.new_version(&f.file_id, b"second", d.path());
    assert!(!run(&work.r()).unwrap().issues.is_empty());
    assert!(!dir.exists());
    fs::rename(&offline, &dir).unwrap();
    assert_eq!(run(&work.r()).unwrap().sent, 1);
    assert_eq!(run(&home.r()).unwrap().received, 1);
    assert_eq!(fs::read(home.lib.root().join(path)).unwrap(), b"second");
    resources::restore(&home.r(), &f.revision_id, false).unwrap();
    assert_eq!(fs::read(home.lib.root().join(path)).unwrap(), b"first");
    work.new_version(&f.file_id, b"third", d.path());
    run(&work.r()).unwrap();
    assert!(!run(&home.r()).unwrap().issues.is_empty());
    assert!(!run(&work.r()).unwrap().issues.is_empty());
    assert_eq!(fs::read(home.lib.root().join(path)).unwrap(), b"first");
    assert_eq!(fs::read(work.lib.root().join(path)).unwrap(), b"third");
    configure(&home.db, None, true, false).unwrap();
    assert!(run(&home.r()).is_none());
}
#[test]
fn linked_pcs_retry_incomplete_transfer_and_refuse_unrelated_files() {
    use crate::sync::{configure, run};
    let d = tempfile::tempdir().unwrap();
    let a = computer(d.path(), "a");
    let b = computer(d.path(), "b");
    let dir = d.path().join("Drive");
    fs::create_dir(&dir).unwrap();
    configure(&a.db, Some(&dir), true, true).unwrap();
    configure(&b.db, Some(&dir), true, false).unwrap();
    let path = "Physics/Lab.pdf";
    a.file(path, b"a");
    run(&a.r()).unwrap();
    let blob = fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .find(|p| p.extension().unwrap() == "data")
        .unwrap();
    fs::write(&blob, b"z").unwrap();
    assert!(!run(&a.r()).unwrap().issues.is_empty());
    assert!(!run(&b.r()).unwrap().issues.is_empty());
    assert!(!b.lib.root().join(path).exists());
    fs::write(&blob, b"incomplete").unwrap();
    assert!(!run(&b.r()).unwrap().issues.is_empty());
    assert!(!b.lib.root().join(path).exists());
    fs::write(&blob, b"a").unwrap();
    assert_eq!(run(&b.r()).unwrap().received, 1);
    a.file("Other.pdf", b"other");
    b.file("Other.pdf", b"mine");
    run(&a.r()).unwrap();
    assert!(!run(&b.r()).unwrap().issues.is_empty());
    assert_eq!(fs::read(b.lib.root().join("Other.pdf")).unwrap(), b"mine");
}

/// Two linked PCs with one shared document each side has received.
fn linked_pair(d: &Path, path: &str) -> (Computer, Computer, PathBuf, resources::Registered) {
    use crate::sync::{configure, run};
    let home = computer(d, "home");
    let work = computer(d, "work");
    let dir = d.join("Drive");
    fs::create_dir(&dir).unwrap();
    configure(&home.db, Some(&dir), true, true).unwrap();
    configure(&work.db, Some(&dir), true, false).unwrap();
    let f = home.file(path, b"first");
    run(&home.r()).unwrap();
    assert_eq!(run(&work.r()).unwrap().received, 1);
    (home, work, dir, f)
}

#[test]
fn a_third_pc_uses_the_latest_move_for_identical_content() {
    use crate::sync::{configure, run};
    let d = tempfile::tempdir().unwrap();
    let old = "Physics/Original.pdf";
    let (home, work, dir, _) = linked_pair(d.path(), old);
    let third = computer(d.path(), "third");
    configure(&third.db, Some(&dir), true, false).unwrap();
    let new = rename_here(&home, old, "New.pdf");
    run(&home.r()).unwrap();
    assert_eq!(run(&third.r()).unwrap().received, 1);
    assert_eq!(fs::read(third.lib.root().join(new)).unwrap(), b"first");
    assert!(!third.lib.root().join(old).exists());
    rename_here(&work, old, "Different.pdf");
    run(&work.r()).unwrap();
    let report = run(&third.r()).unwrap();
    assert!(report.moves.is_empty());
    assert!(report.issues.iter().any(|msg| msg.contains("conflicting locations")));
    assert!(third.db.integrity_check().unwrap().ok);
}

fn rename_here(c: &Computer, from: &str, to_name: &str) -> String {
    let e = c.lib.rename(from, to_name).unwrap();
    crate::library_ops::reindex_prefix(&c.db, from, &e.path);
    e.path
}

#[test]
fn a_rename_on_one_pc_is_offered_on_the_other_and_follows_with_undo() {
    use crate::sync::{follow, run};
    let d = tempfile::tempdir().unwrap();
    let old = "Physics/Unit 03 - Forces and Motion/P3.5 Quiz - Friction.docx";
    let (home, work, _dir, f) = linked_pair(d.path(), old);
    // Moved to another unit and renamed, into a folder the other PC doesn't have yet.
    let new = "Physics/Unit 04 - Work, Energy & Power/P4.2 Quiz - Friction.docx";
    fs::create_dir_all(home.lib.root().join("Physics/Unit 04 - Work, Energy & Power")).unwrap();
    let e = home.lib.move_into(old, "Physics/Unit 04 - Work, Energy & Power", "P4.2 Quiz - Friction.docx").unwrap();
    assert_eq!(e.path, new);
    crate::library_ops::reindex_prefix(&home.db, old, new);
    run(&home.r()).unwrap();
    // The other PC gets one offer, not a warning, and nothing moves on its own.
    let r = run(&work.r()).unwrap();
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    assert_eq!(r.moves.len(), 1, "{:?}", r.moves);
    assert_eq!((r.moves[0].from.as_str(), r.moves[0].to.as_str(), r.moves[0].both), (old, new, false));
    assert!(work.lib.root().join(old).exists());
    // Home doesn't get offered its own old place back.
    let h = run(&home.r()).unwrap();
    assert!(h.moves.is_empty() && h.issues.is_empty(), "{h:?}");
    // Follow: the file moves, its version history stays, and the old unit folder it emptied goes.
    let done = follow(&work.r(), &r.moves);
    assert_eq!((done.moved, done.failed.len()), (1, 0), "{:?}", done.failed);
    assert_eq!(fs::read(work.lib.root().join(new)).unwrap(), b"first");
    assert!(!work.lib.root().join("Physics/Unit 03 - Forces and Motion").exists());
    assert!(work.lib.root().join("Physics").exists(), "never the course folder");
    let r = run(&work.r()).unwrap();
    assert!(r.moves.is_empty() && r.issues.is_empty(), "{r:?}");
    // Edits flow again in the new place.
    work.new_version(&f.file_id, b"second", d.path());
    run(&work.r()).unwrap();
    assert_eq!(run(&home.r()).unwrap().received, 1);
    assert_eq!(fs::read(home.lib.root().join(new)).unwrap(), b"second");
    // Undo puts it back, and the move is offered again.
    let back = follow(&work.r(), &done.undo);
    assert_eq!(back.moved, 1, "{:?}", back.failed);
    assert!(work.lib.root().join(old).exists());
    let r = run(&work.r()).unwrap();
    assert_eq!(r.moves.len(), 1, "{r:?}");
}

#[test]
fn both_pcs_moved_it_so_matt_picks_and_keep_offers_this_place_to_the_other() {
    use crate::sync::{follow, keep, run};
    let d = tempfile::tempdir().unwrap();
    let path = "Chemistry/1.1 Lab - Test.pdf";
    let (home, work, _dir, _f) = linked_pair(d.path(), path);
    rename_here(&home, path, "1.1 Lab - Home name.pdf");
    rename_here(&work, path, "1.1 Lab - Work name.pdf");
    run(&home.r()).unwrap();
    let w = run(&work.r()).unwrap();
    let h = run(&home.r()).unwrap();
    assert!(w.issues.is_empty() && h.issues.is_empty(), "{w:?} {h:?}");
    assert!(w.moves[0].both && h.moves[0].both, "the same count in two places: Matt picks");
    // Keep work's name: home is offered work's place instead.
    assert_eq!(keep(&work.r(), &w.moves).unwrap(), 1);
    assert!(run(&work.r()).unwrap().moves.is_empty());
    let h = run(&home.r()).unwrap();
    assert_eq!(h.moves.len(), 1);
    assert!(!h.moves[0].both);
    assert_eq!(h.moves[0].to, "Chemistry/1.1 Lab - Work name.pdf");
    assert_eq!(follow(&home.r(), &h.moves).moved, 1);
    assert!(run(&home.r()).unwrap().moves.is_empty());
    assert!(run(&work.r()).unwrap().moves.is_empty());
    assert!(home.lib.root().join("Chemistry/1.1 Lab - Work name.pdf").exists());
}

#[test]
fn following_never_overwrites_and_refuses_a_stale_offer() {
    use crate::sync::{follow, run};
    let d = tempfile::tempdir().unwrap();
    let path = "Geology/3.1 Notes - Rocks.docx";
    let (home, work, _dir, _f) = linked_pair(d.path(), path);
    rename_here(&home, path, "3.1 Notes - Minerals.docx");
    run(&home.r()).unwrap();
    let r = run(&work.r()).unwrap();
    assert_eq!(r.moves.len(), 1);
    // Something already holds the name on this PC (ignoring case).
    fs::write(work.lib.root().join("Geology/3.1 NOTES - minerals.docx"), b"mine").unwrap();
    let res = follow(&work.r(), &r.moves);
    assert_eq!((res.moved, res.failed.len()), (0, 1));
    assert!(res.failed[0].contains("already there"), "{:?}", res.failed);
    assert_eq!(fs::read(work.lib.root().join("Geology/3.1 NOTES - minerals.docx")).unwrap(), b"mine");
    assert!(work.lib.root().join(path).exists());
    // Moved by hand meanwhile: the old offer no longer applies.
    fs::remove_file(work.lib.root().join("Geology/3.1 NOTES - minerals.docx")).unwrap();
    rename_here(&work, path, "3.1 Notes - Elsewhere.docx");
    let res = follow(&work.r(), &r.moves);
    assert_eq!(res.moved, 0);
    assert!(res.failed[0].contains("changed since"), "{:?}", res.failed);
}

#[test]
fn a_renumbering_applied_on_one_pc_is_shared_with_the_other() {
    use crate::sync::{peer_followed, run};
    let d = tempfile::tempdir().unwrap();
    let (home, work, dir, _f) = linked_pair(d.path(), "Physics/1.1 Notes.docx");
    let mut rules = classify::RulePack::embedded();
    rules.commit = "after-board".into();
    assert!(!peer_followed(&work.db, &rules.commit));
    crate::renumber::mark_checked(&home.db, &rules).unwrap();
    run(&home.r()).unwrap();
    run(&work.r()).unwrap();
    assert!(peer_followed(&work.db, &rules.commit));
    assert!(!peer_followed(&home.db, &rules.commit), "its own status isn't a peer's");
    // An unreadable or oversized status file is ignored rather than stopping sync.
    fs::write(dir.join("ZZZZZZZZZZZZZZZZZZZZZZZZZZ.state"), vec![b'x'; 5000]).unwrap();
    assert!(run(&work.r()).unwrap().issues.is_empty());
    crate::sync::configure(&work.db, None, true, false).unwrap();
    assert!(!peer_followed(&work.db, &rules.commit), "only while linked");
}
