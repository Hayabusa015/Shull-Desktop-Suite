//! The real Windows text recognition, end to end (ADR-0021): a copier scan with a meaningless name
//! arrives in Downloads and File Butler suggests its home from the printed heading. Runs on the
//! Windows build machine, where the workflow installs the English OCR component and sets
//! REQUIRE_OCR=1; elsewhere it only checks that nothing breaks without recognition.
#![cfg(windows)]

use classify::{RulePack, Thresholds};
use file_registry::{open_profile_db, Library};
use ingest::pipeline::{inbox, process, Ctx, Outcome};
use ingest::txn::{Options, Release};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

struct Bin(PathBuf);
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        fs::rename(src, self.0.join(src.file_name().unwrap()))
    }
}

#[test]
fn a_real_copier_scan_is_suggested_by_its_printed_heading() {
    let required = std::env::var("REQUIRE_OCR").as_deref() == Ok("1");
    if !ocr::available() {
        assert!(
            !required,
            "Windows text recognition should be available on this machine"
        );
        return;
    }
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
    fs::copy(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ocr/tests/fixtures/scan-lab.pdf"),
        &scan,
    )
    .unwrap();
    let o = process(&ctx, &folder, &scan);
    assert!(matches!(o, Outcome::Review { .. }), "{o:?}");
    let c = inbox(&db)
        .unwrap()
        .remove(0)
        .proposal
        .unwrap()
        .classification
        .unwrap();
    assert_eq!(
        c.proposed_name.as_deref(),
        Some("P1.3 Lab - Motion Graphs.pdf"),
        "{c:?}"
    );
    assert_eq!(c.course.as_deref(), Some("physics"));

    // A scan inside the library (a '/'-joined path) is read for search, every page.
    let unit = lib.root().join("Physics/Unit 01 - Motion");
    fs::create_dir_all(&unit).unwrap();
    fs::copy(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ocr/tests/fixtures/scan-lab.pdf"),
        unit.join("1.3 Lab - Motion Graphs.pdf"),
    )
    .unwrap();
    ingest::index::refresh(&db, &lib).unwrap();
    ingest::search::update(&db, &lib, false, std::time::Duration::from_secs(120)).unwrap();
    let hits = ingest::search::query(&db, false, "velocity", 10).unwrap();
    assert!(
        hits.iter()
            .any(|h| h.in_text && h.path.ends_with("1.3 Lab - Motion Graphs.pdf")),
        "{hits:?}"
    );
}
