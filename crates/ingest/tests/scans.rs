//! Scanned PDFs and photos (ADR-0021), with a stand-in for Windows text recognition so these run
//! anywhere. The scans are real image-only PDFs (no text layer); the real Windows engine reads the
//! same files in `crates/ocr` tests on the Windows build machine.
//!
//! One test function: the text-recognition stand-in and its on/off switch are process-wide.

use classify::{RulePack, Thresholds};
use file_registry::{open_profile_db, Library};
use ingest::pipeline::{inbox, process, Ctx, Outcome};
use ingest::search;
use ingest::txn::{Options, Release};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct Bin(PathBuf);
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        fs::rename(src, self.0.join(src.file_name().unwrap()))
    }
}

fn fixture(n: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../ocr/tests/fixtures")
        .join(n)
}

/// What Windows would read from each fixture (by its name).
fn fake(path: &Path, max_pages: u32) -> Result<Vec<String>, String> {
    let n = path.file_name().unwrap().to_string_lossy().to_lowercase();
    let pages: Vec<&str> = if n.contains("student") || n.contains("riley") {
        vec!["Chemistry · Unit 2\n2.1 Practice Set\nName: Jordan Riley Period: 3\n1. Balance the equation: H2 + O2 -> H2O"]
    } else if n.ends_with(".jpg") {
        vec!["Geology\n4.2 Notes - Plate Boundaries\nU4 / S4.2"]
    } else {
        vec![
            "Physics · Unit 1: Motion\n1.3 Lab - Motion Graphs\nU1 / S1.3\nName: ______________________ Period: ____\nPurpose: Describe motion using position-time graphs.",
            "Procedure (continued)\n3. Walk toward the sensor, then stop for two seconds.\n4. Compare your sketch with the velocity-time graph.",
        ]
    };
    Ok(pages
        .into_iter()
        .take(max_pages as usize)
        .map(String::from)
        .collect())
}

#[test]
fn scans_are_filed_by_their_heading_and_searchable_but_student_work_is_not_kept() {
    ocr::fake::set(Some(fake));

    // ---- Filing: a copier scan with a meaningless name is suggested by its printed heading.
    let d = tempfile::tempdir().unwrap();
    let db = open_profile_db(&d.path().join("t.db")).unwrap();
    let lib = Library::new(d.path().join("Library")).unwrap();
    let downloads = d.path().join("Downloads");
    fs::create_dir_all(&downloads).unwrap();
    let folder = ingest::watched::add(
        &db,
        &downloads.to_string_lossy(),
        "downloads",
        false,
        None,
        200,
    )
    .unwrap();
    let pack = RulePack::embedded();
    let bin = Bin(d.path().join("bin"));
    let ctx = Ctx {
        db: &db,
        lib: &lib,
        pack: Some(&pack),
        thresholds: Thresholds::default(),
        release: &bin,
        opts: Options::default(),
    };

    let scan = downloads.join("Scan_20261201_0832.pdf");
    fs::copy(fixture("scan-lab.pdf"), &scan).unwrap();
    let o = process(&ctx, &folder, &scan);
    assert!(
        matches!(o, Outcome::Review { .. }),
        "a scan is never filed on its own: {o:?}"
    );
    let item = inbox(&db).unwrap().into_iter().next().unwrap();
    let p = item.proposal.unwrap();
    let c = p.classification.unwrap();
    assert_eq!(
        c.proposed_name.as_deref(),
        Some("P1.3 Lab - Motion Graphs.pdf")
    );
    assert_eq!(
        c.reason.as_deref(),
        Some("Read from a scan: check the suggestion before filing.")
    );
    match p.route {
        Some(file_registry::routing::Route::Place(pl)) => {
            assert!(pl.folder.starts_with("Physics/Unit 01"), "{}", pl.folder)
        }
        other => panic!("{other:?}"),
    }
    assert!(scan.exists(), "nothing moves until you accept");

    // A phone photo is read the same way.
    let photo = downloads.join("IMG_4471.jpg");
    fs::copy(fixture("photo-notes.jpg"), &photo).unwrap();
    let (h, src) = search::head_with_source(&photo).unwrap();
    assert_eq!(src, search::Source::Scan);
    assert!(h.contains("4.2 Notes - Plate Boundaries"));

    // ---- Search: handouts are searchable (every page); student work is read for filing only.
    let ph = lib.root().join("Physics/Unit 01 - Motion");
    let graded = lib.root().join("Chemistry/Graded");
    let unit2 = lib.root().join("Chemistry/Unit 02");
    for p in [&ph, &graded, &unit2] {
        fs::create_dir_all(p).unwrap();
    }
    fs::copy(
        fixture("scan-lab.pdf"),
        ph.join("1.3 Lab - Motion Graphs.pdf"),
    )
    .unwrap();
    fs::copy(fixture("scan-lab.pdf"), graded.join("period 3 batch.pdf")).unwrap(); // a student-work folder
    fs::copy(fixture("scan-student.pdf"), unit2.join("student 2.1.pdf")).unwrap(); // filled-in name
    fs::copy(
        fixture("photo-notes.jpg"),
        lib.root().join("Physics/board photo.jpg"),
    )
    .unwrap();
    ingest::index::refresh(&db, &lib).unwrap();
    search::update(&db, &lib, false, Duration::from_secs(60)).unwrap();

    let hits = |q: &str| {
        search::query(&db, false, q, 20)
            .unwrap()
            .into_iter()
            .filter(|h| h.in_text)
            .map(|h| h.path)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        hits("velocity"),
        vec!["Physics/Unit 01 - Motion/1.3 Lab - Motion Graphs.pdf".to_string()],
        "page 2 of a handout scan is searchable; the graded copy is not"
    );
    assert_eq!(
        hits("plate boundaries"),
        vec!["Physics/board photo.jpg".to_string()]
    );
    assert!(
        hits("Jordan").is_empty(),
        "a student's name is never kept for search"
    );
    assert!(hits("balance").is_empty());
    let note = search::note_for(&db, "Chemistry/Unit 02/student 2.1.pdf").unwrap();
    assert!(note.contains("student work"), "{note}");
    assert!(search::note_for(&db, "Chemistry/Graded/period 3 batch.pdf")
        .unwrap()
        .contains("student work"));
    // The file itself is still findable by name.
    assert!(search::query(&db, false, "student", 20)
        .unwrap()
        .iter()
        .any(|h| h.path.ends_with("student 2.1.pdf")));

    // ---- Switched off: scans read as before (nothing recognised).
    ocr::set_enabled(false);
    assert!(search::head(&scan).is_none());
    assert_eq!(
        search::read(&scan, 1).unwrap_err(),
        "a scanned PDF with no text layer"
    );
    assert_eq!(search::read(&photo, 1).unwrap_err(), "no text to read");

    // Scans indexed while it was off are read again once it's back on.
    let d2 = tempfile::tempdir().unwrap();
    let db2 = open_profile_db(&d2.path().join("t.db")).unwrap();
    let lib2 = Library::new(d2.path().join("Library")).unwrap();
    fs::copy(fixture("scan-lab.pdf"), lib2.root().join("lab.pdf")).unwrap();
    ingest::index::refresh(&db2, &lib2).unwrap();
    search::update(&db2, &lib2, false, Duration::from_secs(60)).unwrap();
    assert!(search::query(&db2, false, "velocity", 5)
        .unwrap()
        .is_empty());
    ocr::set_enabled(true);
    assert_eq!(search::forget_unread_scans(&db2, false).unwrap(), 1);
    search::update(&db2, &lib2, false, Duration::from_secs(60)).unwrap();
    assert_eq!(search::query(&db2, false, "velocity", 5).unwrap().len(), 1);

    ocr::fake::set(None);
}

#[test]
fn what_counts_as_student_work() {
    let w = search::looks_like_student_work;
    assert!(!w(
        "Physics/Unit 01/1.3 Lab.pdf",
        "1.3 Lab - Motion Graphs\nName: ______________ Period: ___"
    ));
    assert!(!w("Physics/Unit 01/1.3 Lab.pdf", "Name:\nPeriod:"));
    assert!(w(
        "Physics/Unit 01/a.pdf",
        "1.3 Lab\nName: Jordan Riley Period: 3"
    ));
    assert!(w("Physics/Unit 01/a.pdf", "Student name: Ana"));
    assert!(w("Chemistry/Student Work/2.1.pdf", "2.1 Practice Set"));
    assert!(w("Chemistry/graded_quizzes/q.pdf", ""));
    assert!(
        !w("Chemistry/Student Work.pdf", ""),
        "only folders count, not the file's own name"
    );
}

#[test]
fn blank_form_fields_are_not_names() {
    let w = search::looks_like_student_work;
    assert!(!w("a/b.pdf", "Name Date Period"));
    assert!(!w("a/b.pdf", "Name: Period: Class:"));
    assert!(!w("a/b.pdf", "Lab partner names are listed below"));
}
