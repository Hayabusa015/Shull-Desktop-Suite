//! Phase 6 soak and performance test. A library of N files (WorkWork names and others, in course
//! and unit folders, some text-bearing) is indexed, tracked, searched and partly re-filed, and every
//! step is timed against a budget. `soak_1k` runs with the normal tests; `soak_10k` is the full
//! Phase 6 run: `cargo test --release -p ingest --test soak -- --ignored --nocapture`.

use classify::{RulePack, Thresholds};
use file_registry::{open_profile_db, Library};
use ingest::pipeline::{process, Ctx, Outcome};
use ingest::resources::{self, Revs};
use ingest::txn::{Options, Release};
use std::fs;
use std::io;
use std::path::Path;
use std::time::{Duration, Instant};

struct Bin;
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::remove_file(src)
    }
}

fn timed<T>(label: &str, budget: Duration, f: impl FnOnce() -> T) -> T {
    let t = Instant::now();
    let r = f();
    let took = t.elapsed();
    eprintln!("{label:<44} {:>9.2?}  (budget {budget:?})", took);
    assert!(
        took <= budget,
        "{label} took {took:?}, over its {budget:?} budget"
    );
    r
}

fn run(n: usize, scale: u32) {
    let d = tempfile::tempdir().unwrap();
    let db = open_profile_db(&d.path().join("p.db")).unwrap();
    let lib = Library::new(d.path().join("Library")).unwrap();
    let pack = RulePack::embedded();
    let types = [
        "Practice Set",
        "Quiz",
        "Lab",
        "Slides",
        "Guided Notes",
        "Study Guide",
        "Activity",
    ];
    let courses = ["Chemistry", "Physics", "Geology"];
    timed(
        &format!("create {n} files"),
        Duration::from_secs(60 * scale as u64),
        || {
            for i in 0..n {
                let c = courses[i % 3];
                let unit = 1 + (i / 3) % 12;
                let dir = lib
                    .root()
                    .join(c)
                    .join(format!("Unit {unit:02}"))
                    .join(if i % 5 == 0 {
                        "Worksheets"
                    } else {
                        "Presentations + Guided Notes"
                    });
                fs::create_dir_all(&dir).unwrap();
                let name = if i % 4 == 0 {
                    format!("notes {i}.txt")
                } else {
                    format!("{unit}.{} {} {}.docx", 1 + i % 6, types[i % types.len()], i)
                };
                let body = if name.ends_with(".txt") {
                    format!(
                        "Lesson notes {i}: stoichiometry molar mass avogadro {}",
                        i * 7
                    )
                } else {
                    format!("document {i}")
                };
                fs::write(dir.join(name), body).unwrap();
            }
        },
    );
    let b = Duration::from_secs;
    let s = scale as u64;
    timed("index: first full hash of the library", b(30 * s), || {
        ingest::index::refresh(&db, &lib).unwrap()
    });
    timed("index: re-check with nothing changed", b(5 * s), || {
        ingest::index::refresh(&db, &lib).unwrap()
    });
    let r = Revs {
        db: &db,
        lib: &lib,
        pack: Some(&pack),
        release: &Bin,
    };
    let st = timed("sweep: start tracking every file", b(120 * s), || {
        resources::sweep(&r).unwrap()
    });
    assert_eq!(st.adopted as usize, n);
    let st = timed("sweep: nothing changed", b(10 * s), || {
        resources::sweep(&r).unwrap()
    });
    assert_eq!(st.adopted + st.in_place + st.moved + st.missing, 0);
    let st = timed("search: index all text", b(120 * s), || {
        ingest::search::update(&db, &lib, false, Duration::from_secs(600)).unwrap()
    });
    assert_eq!(st.pending, 0);
    let hits = timed(
        "search: query \"avogadro molar\"",
        Duration::from_millis(500 * s),
        || ingest::search::query(&db, false, "avogadro molar", 30).unwrap(),
    );
    assert_eq!(hits.len(), 30);
    timed("search: names + text (Ctrl+K)", b(5 * s), || {
        ingest::library_ops::search_all(&db, &lib, false, "unit 07 quiz", 30)
    });
    let big = lib
        .root()
        .join("Chemistry/Unit 01/Presentations + Guided Notes");
    let rel = ingest::index::rel_path(&lib, &big);
    timed(
        "list the largest folder",
        Duration::from_millis(500 * s),
        || lib.list_dir(&rel).unwrap(),
    );
    timed(
        "revision counts for that folder",
        Duration::from_millis(500 * s),
        || resources::revision_counts(&db, &rel).unwrap(),
    );
    // Downloads arriving into a big library.
    let dl = d.path().join("Downloads");
    fs::create_dir_all(&dl).unwrap();
    let folder =
        ingest::watched::add(&db, &dl.to_string_lossy(), "downloads", false, None, 200).unwrap();
    let ctx = Ctx {
        db: &db,
        lib: &lib,
        pack: Some(&pack),
        thresholds: Thresholds::default(),
        release: &Bin,
        opts: Options::default(),
    };
    let k = 100;
    let mut dest = String::new();
    let filed = timed(&format!("file {k} downloads"), b(60 * s), || {
        (0..k)
            .filter(|i| {
                let p = dl.join(format!("1.3 Lab - Motion Graphs ({i}).pdf"));
                fs::write(&p, format!("version {i}")).unwrap();
                match process(&ctx, &folder, &p) {
                    Outcome::Filed { dest: d, .. } | Outcome::Revised { dest: d, .. } => {
                        dest = d;
                        true
                    }
                    _ => false,
                }
            })
            .count()
    });
    assert_eq!(
        filed, k,
        "every download filed (first as a new file, the rest as versions)"
    );
    assert!(dest.starts_with("Physics/"), "{dest}");
    let h = resources::history(&r, &dest).unwrap().unwrap();
    assert_eq!(
        h.revisions.iter().filter(|x| x.state != "pruned").count(),
        6,
        "current + 5 kept"
    );
    timed("database integrity check", b(10 * s), || {
        let ok: String = db
            .conn
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ok, "ok");
    });
}

#[test]
fn soak_1k() {
    // Generous budgets: this runs in debug builds on shared CI machines.
    run(1_000, 4);
}

#[test]
#[ignore = "the full Phase 6 soak: run explicitly with --release --ignored"]
fn soak_10k() {
    run(10_000, 1);
}
