//! Phase 2 acceptance tests, end to end through the pipeline and the real file watcher.
//!   AT1  a completed download is organised automatically, without AI
//!   AT2  (file level) an identical repeat download does not create a second library file
//!   AT10 everything here runs with no network (see also no_network.rs)
//!   AT11 a failed move does not destroy the source
//!   AT13 (Phase 2 part) an ambiguous file is never filed by guess; it waits in the Inbox

use classify::{RulePack, Thresholds};
use file_registry::{open_profile_db, Library, ProfileDb};
use ingest::pipeline::{
    file_item, ignore_item, inbox, process, Ctx, FileTarget, Outcome, WatchedFolder,
};
use ingest::txn::{Options, Release};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct Bin(PathBuf);
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        fs::rename(src, self.0.join(src.file_name().unwrap()))
    }
}

struct Env {
    d: tempfile::TempDir,
    db: ProfileDb,
    lib: Library,
    pack: RulePack,
    downloads: PathBuf,
    folder: WatchedFolder,
    bin: Bin,
}

fn env() -> Env {
    let d = tempfile::tempdir().unwrap();
    let db = open_profile_db(&d.path().join("t.db")).unwrap();
    let lib = Library::new(d.path().join("Library")).unwrap();
    let downloads = d.path().join("Downloads");
    fs::create_dir_all(&downloads).unwrap();
    let folder: WatchedFolder = ingest::watched::add(
        &db,
        &downloads.to_string_lossy(),
        "downloads",
        false,
        None,
        200,
    )
    .unwrap();
    let bin = Bin(d.path().join("bin"));
    Env {
        db,
        lib,
        pack: RulePack::embedded(),
        downloads,
        folder,
        bin,
        d,
    }
}

impl Env {
    fn ctx(&self, teaching: bool) -> Ctx<'_> {
        Ctx {
            db: &self.db,
            lib: &self.lib,
            pack: teaching.then_some(&self.pack),
            thresholds: Thresholds::default(),
            release: &self.bin,
            opts: Options::default(),
        }
    }
    fn drop_file(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let p = self.downloads.join(name);
        fs::write(&p, bytes).unwrap();
        p
    }
    fn unit1(&self) -> String {
        let c = &self.pack.courses["physics"];
        let u = c.units.iter().find(|u| u.number == 1).unwrap();
        let s = u.sections.iter().find(|s| s.code == "1.3").unwrap();
        format!(
            "Physics/Unit 01 - {}/Section 01.3 - {}",
            classify::naming::clean(&u.title),
            classify::naming::clean(&s.title)
        )
    }
}

#[test]
fn at1_download_is_organised_and_renamed_through_the_real_watcher() {
    let e = env();
    let events = Arc::new(Mutex::new(Vec::<String>::new()));
    let ev2 = events.clone();
    let db2 = open_profile_db(&e.d.path().join("t.db")).unwrap();
    let lib2 = Library::new(e.lib.root()).unwrap();
    let engine = ingest::start(
        ingest::EngineSetup {
            profile_id: "p".into(),
            db: db2,
            library: lib2,
            pack: Some(RulePack::embedded()),
            thresholds: Thresholds::default(),
            folders: vec![e.folder.clone()],
        },
        Arc::new(move |ev| {
            ev2.lock()
                .unwrap()
                .push(format!("{}: {}", ev.kind, ev.summary))
        }),
    );
    std::thread::sleep(Duration::from_millis(300));
    // A browser download: written in chunks to a .crdownload, then renamed when complete.
    let partial = e
        .downloads
        .join("1.3 Lab - Motion Graphs (1).pdf.crdownload");
    {
        let mut f = fs::File::create(&partial).unwrap();
        for chunk in 0..5 {
            f.write_all(&[b'a' + chunk; 4096]).unwrap();
            f.flush().unwrap();
            std::thread::sleep(Duration::from_millis(120));
        }
    }
    fs::rename(
        &partial,
        e.downloads.join("1.3 Lab - Motion Graphs (1).pdf"),
    )
    .unwrap();
    let want = e
        .lib
        .root()
        .join(e.unit1())
        .join("P1.3 Lab - Motion Graphs.pdf");
    let deadline = Instant::now() + Duration::from_secs(15);
    while !want.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
    }
    drop(engine);
    assert!(
        want.exists(),
        "not filed to {}; events: {:?}",
        want.display(),
        events.lock().unwrap()
    );
    assert_eq!(
        fs::metadata(&want).unwrap().len(),
        5 * 4096,
        "the complete file, not a partial"
    );
    assert!(
        fs::read_dir(&e.downloads).unwrap().next().is_none(),
        "Downloads should be empty"
    );
    assert!(events
        .lock()
        .unwrap()
        .iter()
        .any(|s| s.starts_with("filed")));
    let filed: String =
        e.db.conn
            .query_row(
                "SELECT summary FROM activity_events WHERE kind='ingest.filed'",
                [],
                |r| r.get(0),
            )
            .unwrap();
    assert!(filed.contains("as P1.3 Lab - Motion Graphs.pdf"), "{filed}");
}

/// What the watchers of one library said, in order: "first started", "first review", "second started".
type Said = Arc<Mutex<Vec<String>>>;

/// A watcher for this library in place of `old`. `hold`: the kind of event at which it stands still, busy,
/// until it's let go on.
fn watcher(
    e: &Env,
    name: &'static str,
    old: Option<ingest::Engine>,
    said: &Said,
    hold: Option<(&'static str, Receiver<()>)>,
) -> ingest::Engine {
    let said = said.clone();
    let hold = hold.map(|(kind, go_on)| (kind, Mutex::new(go_on)));
    ingest::start_after(
        old,
        ingest::EngineSetup {
            profile_id: "p".into(),
            db: open_profile_db(&e.d.path().join("t.db")).unwrap(),
            library: Library::new(e.lib.root()).unwrap(),
            pack: Some(RulePack::embedded()),
            thresholds: Thresholds::default(),
            folders: vec![e.folder.clone()],
        },
        Arc::new(move |ev| {
            said.lock().unwrap().push(format!("{name} {}", ev.kind));
            if let Some((_, go_on)) = hold.as_ref().filter(|(kind, _)| *kind == ev.kind) {
                let _ = go_on.lock().unwrap().recv_timeout(Duration::from_secs(10));
            }
        }),
    )
}

fn until(said: &Said, what: impl Fn(&[String]) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(15);
    while !what(&said.lock().unwrap()) {
        assert!(Instant::now() < deadline, "{:?}", said.lock().unwrap());
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// New rules restart the watcher, also while it looks through the library for the first time. Everything on
/// screen used to wait for that: 82 s for a library of 2,000 documents.
#[test]
fn a_new_watcher_waits_for_the_old_one_by_itself() {
    let e = env();
    let said = Said::default();
    let (go_on, wait) = channel();
    let first = watcher(&e, "first", None, &said, Some(("started", wait)));
    until(&said, |s| s == ["first started"]);
    let asked = Instant::now();
    let second = watcher(&e, "second", Some(first), &said, None);
    let third = watcher(&e, "third", Some(second), &said, None);
    assert!(
        asked.elapsed() < Duration::from_secs(1),
        "kept waiting for {:?}",
        asked.elapsed()
    );
    std::thread::sleep(Duration::from_millis(400));
    assert_eq!(
        *said.lock().unwrap(),
        ["first started"],
        "two watchers at work in one library"
    );
    go_on.send(()).unwrap();
    until(&said, |s| s.len() > 1);
    drop(third);
    assert_eq!(*said.lock().unwrap(), ["first started", "third started"]);
}

#[test]
fn a_watcher_that_is_replaced_finishes_the_file_in_hand_and_leaves_the_rest() {
    let e = env();
    for n in 1..=4 {
        e.drop_file(&format!("scan000{n}.pdf"), &[n; 64]);
    }
    let said = Said::default();
    let (go_on, wait) = channel();
    let first = watcher(&e, "first", None, &said, Some(("review", wait)));
    until(&said, |s| s.contains(&"first review".into()));
    let second = watcher(&e, "second", Some(first), &said, None);
    go_on.send(()).unwrap();
    until(&said, |s| s.iter().filter(|x| x.ends_with("review")).count() == 4);
    drop(second);
    assert_eq!(
        *said.lock().unwrap(),
        [
            "first started",
            "first review",
            "second started",
            "second review",
            "second review",
            "second review"
        ]
    );
    assert_eq!(inbox(&e.db).unwrap().len(), 4, "each file waits once");
}

#[test]
fn at2_identical_repeat_download_is_quarantined_not_duplicated() {
    let e = env();
    let ctx = e.ctx(true);
    let a = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"same bytes");
    assert!(matches!(
        process(&ctx, &e.folder, &a),
        Outcome::Filed { .. }
    ));
    for name in [
        "1.3 Lab - Motion Graphs (1).pdf",
        "1.3 Lab - Motion Graphs (2).pdf",
    ] {
        let p = e.drop_file(name, b"same bytes");
        let o = process(&ctx, &e.folder, &p);
        assert!(matches!(o, Outcome::Duplicate { .. }), "{o:?}");
        assert!(!p.exists());
    }
    let n: i64 =
        e.db.conn
            .query_row("SELECT COUNT(*) FROM library_files", [], |r| r.get(0))
            .unwrap();
    assert_eq!(n, 1, "exactly one library copy");
    let q = e.lib.root().join(".butler/quarantine");
    let quarantined: usize = fs::read_dir(&q)
        .unwrap()
        .map(|d| fs::read_dir(d.unwrap().path()).unwrap().count())
        .sum();
    assert_eq!(
        quarantined, 2,
        "repeats are kept, recoverably, out of sight"
    );
}

#[test]
fn at11_a_failed_move_leaves_the_source_intact() {
    let e = env();
    // A *file* named "Physics" where the course folder must go: creating the destination fails.
    fs::write(e.lib.root().join("Physics"), b"in the way").unwrap();
    let src = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"only copy");
    let o = process(&e.ctx(true), &e.folder, &src);
    assert!(!matches!(o, Outcome::Filed { .. }), "{o:?}");
    assert_eq!(fs::read(&src).unwrap(), b"only copy");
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

#[test]
fn ambiguous_files_wait_untouched_and_are_filed_from_the_inbox() {
    let e = env();
    let ctx = e.ctx(true);
    let src = e.drop_file("2.3 Lab.pdf", b"which course?");
    let o = process(&ctx, &e.folder, &src);
    let Outcome::Review { item_id, reason } = o else {
        panic!("{o:?}")
    };
    assert!(reason.contains(" or "), "{reason}");
    assert!(src.exists(), "the source stays in Downloads while it waits");
    assert_eq!(
        process(&ctx, &e.folder, &src),
        Outcome::AlreadyHandled,
        "idempotent"
    );
    let items = inbox(&e.db).unwrap();
    assert_eq!(items.len(), 1);
    assert!(items[0].present);
    // A code that is not in Geology's map is refused, never invented.
    let bad = FileTarget::Teaching {
        course: "geology".into(),
        scope: "section".into(),
        unit: None,
        section: Some("99.9".into()),
        doc_type: "Lab".into(),
        version: None,
        key: false,
        descriptor: None,
    };
    assert!(file_item(&ctx, &item_id, &bad).is_err());
    assert!(src.exists());
    let good = FileTarget::Teaching {
        course: "geology".into(),
        scope: "section".into(),
        unit: None,
        section: Some("2.3".into()),
        doc_type: "Lab".into(),
        version: None,
        key: false,
        descriptor: None,
    };
    let o = file_item(&ctx, &item_id, &good).unwrap();
    let Outcome::Filed { dest, .. } = o else {
        panic!("{o:?}")
    };
    assert!(dest.starts_with("Geology/Unit 02"), "{dest}");
    assert!(!src.exists());
    assert!(inbox(&e.db).unwrap().is_empty());
    let by: String =
        e.db.conn
            .query_row("SELECT decided_by FROM classification_decisions", [], |r| {
                r.get(0)
            })
            .unwrap();
    assert_eq!(by, "user");
}

#[test]
fn a_changed_file_is_not_filed_from_a_stale_inbox_decision() {
    let e = env();
    let ctx = e.ctx(true);
    let src = e.drop_file("2.3 Lab.pdf", b"v1");
    let Outcome::Review { item_id, .. } = process(&ctx, &e.folder, &src) else {
        panic!()
    };
    fs::write(&src, b"v2 edited after it arrived").unwrap();
    let t = FileTarget::Teaching {
        course: "geology".into(),
        scope: "section".into(),
        unit: None,
        section: Some("2.3".into()),
        doc_type: "Lab".into(),
        version: None,
        key: false,
        descriptor: None,
    };
    assert!(file_item(&ctx, &item_id, &t)
        .unwrap_err()
        .contains("changed"));
    assert!(src.exists());
}

#[test]
fn never_overwrites_a_different_file_with_the_same_name() {
    // A file File Butler can't identify (put there by hand, not yet tracked) is never replaced.
    let e = env();
    let ctx = e.ctx(true);
    let dst = e
        .lib
        .root()
        .join(e.unit1())
        .join("P1.3 Lab - Motion Graphs.pdf");
    fs::create_dir_all(dst.parent().unwrap()).unwrap();
    fs::write(&dst, b"placed by hand").unwrap();
    let second = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"a different document");
    let o = process(&ctx, &e.folder, &second);
    assert!(
        matches!(o, Outcome::Review { ref reason, .. } if reason.contains("never overwrites")),
        "{o:?}"
    );
    assert_eq!(fs::read(&dst).unwrap(), b"placed by hand");
    assert!(second.exists());
}

/// Phase 3, AT12 end to end: a newer download of a filed document replaces it, and the previous
/// version is in the version store (restorable) before the replacement happens.
#[test]
fn at12_a_newer_download_becomes_the_current_version_and_history_is_kept() {
    let e = env();
    let ctx = e.ctx(true);
    let first = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"version one");
    assert!(matches!(
        process(&ctx, &e.folder, &first),
        Outcome::Filed { .. }
    ));
    let second = e.drop_file("1.3 Lab - Motion Graphs (1).pdf", b"version two");
    let o = process(&ctx, &e.folder, &second);
    assert!(matches!(o, Outcome::Revised { older: false, .. }), "{o:?}");
    let rel = format!("{}/P1.3 Lab - Motion Graphs.pdf", e.unit1());
    assert_eq!(fs::read(e.lib.root().join(&rel)).unwrap(), b"version two");
    assert!(!second.exists(), "the download went to the Recycle Bin");
    let r = ingest::resources::Revs {
        db: &e.db,
        lib: &e.lib,
        pack: Some(&e.pack),
        release: &e.bin,
    };
    let h = ingest::resources::history(&r, &rel).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 2);
    assert!(h.revisions[1].restorable);
    ingest::resources::restore(&r, &h.revisions[1].id, true).unwrap();
    assert_eq!(fs::read(e.lib.root().join(&rel)).unwrap(), b"version one");
}

/// Phase 3, AT2 at resource level: the same bytes three times is one resource, one revision and two
/// quarantined copies.
#[test]
fn at2_same_bytes_three_times_is_one_resource_one_revision_two_quarantined() {
    let e = env();
    let ctx = e.ctx(true);
    let names = [
        "1.3 Lab - Motion Graphs.pdf",
        "1.3 Lab - Motion Graphs (1).pdf",
        "1.3 Lab - Motion Graphs (2).pdf",
    ];
    let outs: Vec<Outcome> = names
        .iter()
        .map(|n| {
            let p = e.drop_file(n, b"identical");
            process(&ctx, &e.folder, &p)
        })
        .collect();
    assert!(matches!(outs[0], Outcome::Filed { .. }));
    assert!(
        outs[1..]
            .iter()
            .all(|o| matches!(o, Outcome::Duplicate { .. })),
        "{outs:?}"
    );
    let n = |sql: &str| -> i64 { e.db.conn.query_row(sql, [], |r| r.get(0)).unwrap() };
    assert_eq!(n("SELECT COUNT(*) FROM resources"), 1);
    assert_eq!(n("SELECT COUNT(*) FROM revisions"), 1);
    assert_eq!(
        n("SELECT COUNT(*) FROM ingest_items WHERE status='duplicate'"),
        2
    );
}

/// A name-only identity never replaces a file by itself; the Inbox offers "new version".
#[test]
fn personal_name_collision_asks_and_can_be_saved_as_a_new_version() {
    let e = env();
    let ctx = e.ctx(false);
    fs::create_dir_all(e.lib.root().join("Receipts")).unwrap();
    let a = e.drop_file("scan.pdf", b"first scan");
    let Outcome::Review { item_id, .. } = process(&ctx, &e.folder, &a) else {
        panic!()
    };
    file_item(
        &ctx,
        &item_id,
        &FileTarget::Folder {
            folder: "Receipts".into(),
            new_name: None,
            remember_extension: true,
        },
    )
    .unwrap();
    let b = e.drop_file("scan.pdf", b"second scan");
    let Outcome::Review { item_id, reason } = process(&ctx, &e.folder, &b) else {
        panic!()
    };
    assert!(reason.contains("new version"), "{reason}");
    let item = inbox(&e.db)
        .unwrap()
        .into_iter()
        .find(|i| i.id == item_id)
        .unwrap();
    assert_eq!(
        item.proposal.unwrap().revision_of.as_deref(),
        Some("Receipts/scan.pdf")
    );
    assert_eq!(
        fs::read(e.lib.root().join("Receipts/scan.pdf")).unwrap(),
        b"first scan"
    );
    let o = file_item(
        &ctx,
        &item_id,
        &FileTarget::NewVersion {
            path: "Receipts/scan.pdf".into(),
        },
    )
    .unwrap();
    assert!(matches!(o, Outcome::Revised { .. }));
    assert_eq!(
        fs::read(e.lib.root().join("Receipts/scan.pdf")).unwrap(),
        b"second scan"
    );
}

#[test]
fn personal_profile_uses_only_user_rules_learned_from_the_inbox() {
    let e = env();
    let ctx = e.ctx(false);
    fs::create_dir_all(e.lib.root().join("Gaming/3D Prints")).unwrap();
    // Even a perfect WorkWork name is not classified in a personal profile.
    let w = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"not school");
    assert!(matches!(
        process(&ctx, &e.folder, &w),
        Outcome::Review { .. }
    ));
    let a = e.drop_file("benchy.gcode", b"G1 X0");
    let Outcome::Review { item_id, .. } = process(&ctx, &e.folder, &a) else {
        panic!()
    };
    let t = FileTarget::Folder {
        folder: "Gaming/3D Prints".into(),
        new_name: None,
        remember_extension: true,
    };
    assert!(matches!(
        file_item(&ctx, &item_id, &t).unwrap(),
        Outcome::Filed { .. }
    ));
    let b = e.drop_file("calibration.gcode", b"G28");
    let o = process(&ctx, &e.folder, &b);
    assert!(
        matches!(o, Outcome::Filed { ref dest, .. } if dest == "Gaming/3D Prints/calibration.gcode"),
        "{o:?}"
    );
}

#[test]
fn ignored_items_stay_put_and_are_not_asked_about_again() {
    let e = env();
    let ctx = e.ctx(true);
    let src = e.drop_file("scan0001.pdf", b"?");
    let Outcome::Review { item_id, .. } = process(&ctx, &e.folder, &src) else {
        panic!()
    };
    ignore_item(&e.db, &item_id).unwrap();
    assert!(src.exists());
    assert_eq!(process(&ctx, &e.folder, &src), Outcome::AlreadyHandled);
    assert!(inbox(&e.db).unwrap().is_empty());
}

#[test]
fn temp_lock_and_empty_files_are_never_processed() {
    let e = env();
    let ctx = e.ctx(true);
    for n in ["x.crdownload", "~$1.3 Lab.docx", "y.tmp"] {
        let p = e.drop_file(n, b"data");
        assert_eq!(process(&ctx, &e.folder, &p), Outcome::Ignored, "{n}");
    }
    let empty = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"");
    assert_eq!(process(&ctx, &e.folder, &empty), Outcome::Ignored);
}

#[test]
fn office_properties_can_name_the_course() {
    let e = env();
    let ctx = e.ctx(true);
    let p = e.downloads.join("2.3 Activity.docx");
    {
        let f = fs::File::create(&p).unwrap();
        let mut z = zip::ZipWriter::new(f);
        let o: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
        z.start_file("docProps/core.xml", o).unwrap();
        write!(z, r#"<cp:coreProperties><dc:title>Index fossils</dc:title><dc:subject>Geology</dc:subject></cp:coreProperties>"#).unwrap();
        z.finish().unwrap();
    }
    let o = process(&ctx, &e.folder, &p);
    // Geology evidence from the properties; whether it auto-files depends on the other candidates.
    let items = inbox(&e.db).unwrap();
    let course = match &o {
        Outcome::Filed { dest, .. } => dest.split('/').next().unwrap().to_lowercase(),
        _ => items[0]
            .proposal
            .as_ref()
            .unwrap()
            .classification
            .as_ref()
            .unwrap()
            .evidence
            .iter()
            .find(|x| x.signal == "document properties")
            .map(|_| "geology".to_string())
            .unwrap_or_default(),
    };
    assert_eq!(course, "geology", "{o:?}");
}

#[test]
fn duplicates_view_lists_quarantine_and_library_copies_and_acts_recoverably() {
    let e = env();
    let ctx = e.ctx(true);
    let a = e.drop_file("1.3 Lab - Motion Graphs.pdf", b"same");
    process(&ctx, &e.folder, &a);
    let b = e.drop_file("1.3 Lab - Motion Graphs (1).pdf", b"same");
    process(&ctx, &e.folder, &b);
    fs::create_dir_all(e.lib.root().join("Spare")).unwrap();
    fs::write(e.lib.root().join("Spare/x.txt"), b"twin").unwrap();
    fs::write(e.lib.root().join("Spare/y.txt"), b"twin").unwrap();
    ingest::index::refresh(&e.db, &e.lib).unwrap();
    let d = ingest::duplicates::list(&e.db, &e.lib).unwrap();
    assert_eq!(d.quarantined.len(), 1);
    assert!(d.quarantined[0]
        .copy_of
        .as_deref()
        .unwrap()
        .ends_with("1.3 Lab - Motion Graphs.pdf"));
    assert_eq!(d.groups.len(), 1);
    assert_eq!(
        d.groups[0].paths,
        vec!["Spare/x.txt".to_string(), "Spare/y.txt".to_string()]
    );
    let back =
        ingest::duplicates::put_back(&e.db, &e.lib, &d.quarantined[0].item_id, &e.bin).unwrap();
    assert!(Path::new(&back).exists());
    assert_eq!(
        ingest::duplicates::keep_one(&e.db, &e.lib, &d.groups[0].sha256, "Spare/y.txt", &e.bin)
            .unwrap(),
        1
    );
    assert!(
        !e.lib.root().join("Spare/x.txt").exists() && e.lib.root().join("Spare/y.txt").exists()
    );
    let d = ingest::duplicates::list(&e.db, &e.lib).unwrap();
    assert!(d.quarantined.is_empty() && d.groups.is_empty());
    // A put-back copy isn't quarantined again by the watcher.
    assert!(matches!(
        process(&ctx, &e.folder, Path::new(&back)),
        Outcome::AlreadyHandled
    ));
}

/// Phase 5: a rule written in the editor can suggest instead of filing; the Inbox then offers it.
#[test]
fn a_suggest_rule_waits_in_the_inbox_with_its_folder_offered() {
    let e = env();
    let ctx = e.ctx(false);
    fs::create_dir_all(e.lib.root().join("Finance/Receipts")).unwrap();
    let m = ingest::rules::RuleMatch {
        extension: Some("pdf".into()),
        name_pattern: Some("*receipt*".into()),
        ..Default::default()
    };
    ingest::rules::save(
        &e.db,
        None,
        "Receipts",
        &m,
        "Finance/Receipts",
        "suggest",
        true,
    )
    .unwrap();
    let p = e.drop_file("Costco receipt.pdf", b"r");
    let Outcome::Review { item_id, reason } = process(&ctx, &e.folder, &p) else {
        panic!()
    };
    assert!(reason.contains("suggests Finance/Receipts"), "{reason}");
    assert!(p.exists(), "nothing moved until you accept");
    let o = file_item(&ctx, &item_id, &FileTarget::Suggested).unwrap();
    assert!(
        matches!(o, Outcome::Filed { ref dest, .. } if dest == "Finance/Receipts/Costco receipt.pdf"),
        "{o:?}"
    );
    // Switched to "file": the next one is filed straight away.
    let id = ingest::rules::list(&e.db).unwrap()[0].id.clone();
    ingest::rules::save(
        &e.db,
        Some(&id),
        "Receipts",
        &m,
        "Finance/Receipts",
        "file",
        true,
    )
    .unwrap();
    let q = e.drop_file("Target receipt.pdf", b"t");
    assert!(matches!(
        process(&ctx, &e.folder, &q),
        Outcome::Filed { .. }
    ));
}

/// A Word file with a meaningless name, whose own heading reads like a WorkWork name with the
/// course's short title, is filed and named correctly without asking.
#[test]
fn a_download_with_a_meaningless_name_is_filed_by_its_heading() {
    let e = env();
    let ctx = e.ctx(true);
    let p = e.downloads.join("lab_handout (3).docx");
    {
        let mut z = zip::ZipWriter::new(fs::File::create(&p).unwrap());
        let o: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
        z.start_file("word/document.xml", o).unwrap();
        write!(z, "<w:document><w:body><w:p><w:r><w:t>1.3 Lab - Motion Graphs</w:t></w:r></w:p><w:p><w:r><w:t>Name: ______</w:t></w:r></w:p></w:body></w:document>").unwrap();
        z.finish().unwrap();
    }
    let o = process(&ctx, &e.folder, &p);
    let want = format!("{}/P1.3 Lab - Motion Graphs.docx", e.unit1());
    assert!(
        matches!(o, Outcome::Filed { ref dest, .. } if *dest == want),
        "{o:?}"
    );
}

/// Filing the same kind of file into the same folder twice by hand offers a rule (nothing is
/// created until you accept); with the rule in place the third is filed on its own.
#[test]
fn repeated_inbox_choices_suggest_a_rule() {
    let e = env();
    let ctx = e.ctx(false);
    fs::create_dir_all(e.lib.root().join("Coaching/Scans")).unwrap();
    let file_one = |n: &str, b: &[u8]| -> String {
        let p = e.drop_file(n, b);
        let Outcome::Review { item_id, .. } = process(&ctx, &e.folder, &p) else {
            panic!("{n}")
        };
        file_item(
            &ctx,
            &item_id,
            &FileTarget::Folder {
                folder: "Coaching/Scans".into(),
                new_name: None,
                remember_extension: false,
            },
        )
        .unwrap();
        item_id
    };
    let first = file_one("scan0001.pdf", b"1");
    assert!(
        ingest::rules::suggest_from_history(&e.db, &first)
            .unwrap()
            .is_none(),
        "once isn't a pattern"
    );
    let second = file_one("scan0002.pdf", b"2");
    let s = ingest::rules::suggest_from_history(&e.db, &second)
        .unwrap()
        .expect("twice is");
    assert_eq!((s.folder.as_str(), s.count), ("Coaching/Scans", 2));
    assert_eq!(s.matcher.name_pattern.as_deref(), Some("scan*.pdf"));
    assert!(
        ingest::rules::list(&e.db).unwrap().is_empty(),
        "nothing created until accepted"
    );
    ingest::rules::save(&e.db, None, &s.name, &s.matcher, &s.folder, "file", true).unwrap();
    let p = e.drop_file("scan0003.pdf", b"3");
    assert!(
        matches!(process(&ctx, &e.folder, &p), Outcome::Filed { ref dest, .. } if dest == "Coaching/Scans/scan0003.pdf")
    );
}
