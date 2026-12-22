//! The one-time move and the opening check, against a stand-in library and SHULL Science folder.
//! Both are scanned before and after, to show nothing else was deleted, moved, renamed or changed.

use super::*;
use crate::resources::{self, Revs};
use crate::txn::RecycleBin;
use file_registry::open_profile_db;
use std::collections::BTreeMap;
use std::path::PathBuf;

struct Env {
    d: tempfile::TempDir,
    db: ProfileDb,
    lib: Library,
    pack: RulePack,
    drive: PathBuf,
}

fn env() -> Env {
    let d = tempfile::tempdir().unwrap();
    let mut db = open_profile_db(&d.path().join("t.db")).unwrap();
    let pack = RulePack::embedded();
    db.seed_from_rule_pack(&pack).unwrap();
    let lib = Library::new(d.path().join("Library")).unwrap();
    let drive = d.path().join("My Drive").join("SHULL Science");
    for f in ["_Brand", "Chemistry", "Physics", "Geology"] {
        fs::create_dir_all(drive.join(f)).unwrap();
    }
    filing::set_shull_science(&db, Some(&drive.to_string_lossy())).unwrap();
    Env { d, db, lib, pack, drive }
}

fn put(root: &Path, rel: &str, bytes: &[u8]) {
    let p = root.join(rel);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, bytes).unwrap();
}

/// Set when a file was last changed, `days` ago.
fn aged(root: &Path, rel: &str, days: u64) {
    let t = std::time::SystemTime::now() - std::time::Duration::from_secs(days * 86_400);
    fs::File::options().write(true).open(root.join(rel)).unwrap().set_modified(t).unwrap();
}

/// Every file under `root`, with its bytes' hash.
fn scan(root: &Path) -> BTreeMap<String, String> {
    let mut m = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                m.insert(rel, sha256_file(&p).unwrap());
            }
        }
    }
    m
}

impl Env {
    fn sweep(&self, lib: &Library) -> resources::SweepStats {
        resources::sweep(&Revs { db: &self.db, lib, pack: Some(&self.pack), release: &RecycleBin })
            .unwrap()
    }
    fn plan(&self) -> MovePlan {
        self.sweep(&self.lib);
        plan(&self.db, &self.lib, &self.pack)
    }
    fn moved(&self) -> Library {
        drive_library(&self.drive, &self.lib, &self.pack).unwrap()
    }
}

fn picks(p: &MovePlan) -> Vec<MovePick> {
    p.items
        .iter()
        .filter(|i| i.suggested)
        .map(|i| MovePick { path: i.path.clone(), to: i.to.clone(), over: i.over.clone() })
        .collect()
}

const NEW: &str = "Physics/Unit 01 - Motion in One Dimension/Section 01.2 - Acceleration & Kinematic Equations/P1.2 Practice Set - Acceleration.docx";

#[test]
fn the_move_lists_only_what_this_pc_alone_has_and_leaves_old_copies_out() {
    let e = env();
    let (pc, dr) = (e.lib.root().to_path_buf(), e.drive.clone());
    // The same document under another name and folder: nothing to do.
    put(&pc, "Chemistry/Unit 08 - Moles/C8.1 Practice Set.docx", b"same bytes");
    put(&dr, "Chemistry/Unit 08 - Moles/Worksheets/C7.1 Practice Set.docx", b"same bytes");
    // Only on this PC.
    put(&pc, NEW, b"new");
    // Different: newer here, and newer there.
    put(&pc, "Geology/Unit 02 - Minerals/G Unit 2 Study Guide.docx", b"newer here");
    put(&dr, "Geology/Unit 02 - Minerals/G Unit 2 Study Guide.docx", b"older there");
    aged(&dr, "Geology/Unit 02 - Minerals/G Unit 2 Study Guide.docx", 5);
    put(&pc, "Physics/Unit 01 - Motion/P1.1 Practice Set.docx", b"older here");
    aged(&pc, "Physics/Unit 01 - Motion/P1.1 Practice Set.docx", 5);
    put(&dr, "Physics/Unit 01 - Motion/P1.1 Practice Set.docx", b"newer there");
    // Leftovers.
    put(&pc, "Chemistry/Unit 01 - Matter/Unit 1 Slides - Matter & Atoms (2).pptx", b"copy");
    put(&pc, "Chemistry/Unit 10 - Gases/10.4 Practice Set.md", b"notes");
    // Only in Drive, and an old import outside the courses.
    put(&dr, "Physics/Unit 02 - Forces/P2.1 Lab.docx", b"drive only");
    put(&pc, "Imported/Old/worksheet.doc", b"old");
    put(&dr, "_Brand/logo.png", b"not a document");

    e.sweep(&e.lib);
    let (a, b) = (scan(&pc), scan(&dr));
    let p = plan(&e.db, &e.lib, &e.pack);
    assert_eq!(scan(&pc), a, "looking changes nothing");
    assert_eq!(scan(&dr), b);
    assert_eq!(p.problem, None);
    assert_eq!((p.same, p.only_in_drive, p.left_behind), (1, 1, 1), "{p:#?}");
    let of = |n: &str| p.items.iter().find(|i| i.name.starts_with(n)).unwrap_or_else(|| panic!("{n}: {p:#?}"));
    assert_eq!(p.items.len(), 5);
    let n = of("P1.2");
    assert!(n.kind == MoveKind::New && n.suggested);
    // Into the unit folder Drive already has, never a second one for the same unit.
    assert_eq!(n.to, NEW.replace("Unit 01 - Motion in One Dimension", "Unit 01 - Motion"));
    let g = of("G Unit 2");
    assert!(g.kind == MoveKind::Differs && g.suggested && g.over.is_some());
    let old = of("P1.1");
    assert!(old.kind == MoveKind::Differs && !old.suggested);
    assert!(of("Unit 1 Slides").why.as_ref().unwrap().contains("second copy"));
    assert!(!of("10.4 Practice Set.md").suggested);
}

/// Two units can each have a "Study Guide.docx". One must never replace the other.
#[test]
fn a_name_alone_never_makes_two_documents_one() {
    let e = env();
    let (pc, dr) = (e.lib.root().to_path_buf(), e.drive.clone());
    let old = |root: &Path, rel: &str, bytes: &[u8]| {
        put(root, rel, bytes);
        aged(root, rel, 5);
    };
    // Another unit, another section, last year's exam: other documents, and nothing is replaced.
    put(&pc, "Chemistry/Unit 02 - Atoms/Study Guide.docx", b"unit two");
    old(&dr, "Chemistry/Unit 01 - Matter/Study Guide.docx", b"unit one");
    put(&pc, "Physics/Unit 01 - Motion/Section 01.3 - Graphs/Exit Ticket.docx", b"1.3");
    old(&dr, "Physics/Unit 01 - Motion/Section 01.2 - Speed/Exit Ticket.docx", b"1.2");
    put(&pc, "Geology/Exams/2026-27 Midterm/Exam.docx", b"this year");
    old(&dr, "Geology/Exams/2025-26 Midterm/Exam.docx", b"last year");
    // The same unit and no section to tell them apart: one document in two versions.
    put(&pc, "Physics/Unit 02 - Forces/Notes.docx", b"newer");
    old(&dr, "Physics/Unit 2/Worksheets/Notes.docx", b"older");
    // The name says the unit itself, wherever it lies.
    put(&pc, "Physics/P1.2 Lab.docx", b"newer lab");
    old(&dr, "Physics/Unit 01 - Motion/Labs/P1.2 Lab.docx", b"older lab");
    let p = e.plan();
    let of = |n: &str| p.items.iter().find(|i| i.path.contains(n)).unwrap_or_else(|| panic!("{n}: {p:#?}"));
    for n in ["Study Guide", "Exit Ticket", "Exam.docx"] {
        assert!(of(n).kind == MoveKind::New && of(n).over.is_none(), "{:#?}", of(n));
    }
    for (n, to) in [
        ("Notes", "Physics/Unit 2/Worksheets/Notes.docx"),
        ("P1.2 Lab", "Physics/Unit 01 - Motion/Labs/P1.2 Lab.docx"),
    ] {
        assert!(of(n).kind == MoveKind::Differs && of(n).to == to, "{:#?}", of(n));
    }
}

#[test]
fn two_on_this_pc_for_one_place_are_not_both_suggested() {
    let e = env();
    let (pc, dr) = (e.lib.root().to_path_buf(), e.drive.clone());
    let name = "P1.2 Practice Set - Acceleration.docx";
    put(&pc, NEW, b"newest");
    put(&pc, &format!("Physics/Old/{name}"), b"older copy");
    aged(&pc, &format!("Physics/Old/{name}"), 9);
    put(&dr, "Physics/Unit 02 - Forces/P2.1 Lab.docx", b"there");
    let p = e.plan();
    assert_eq!(p.items.len(), 2, "{p:#?}");
    assert_eq!(p.items[0].to, p.items[1].to);
    let chosen = picks(&p);
    assert_eq!(chosen.len(), 1);
    assert_eq!(chosen[0].path, NEW);
    assert!(carry(&e.db, &e.lib, &e.pack, &chosen, &|_| {}).unwrap().is_empty());
    assert_eq!(fs::read(e.drive.join(&chosen[0].to)).unwrap(), b"newest");
}

#[test]
fn after_the_move_the_library_is_shull_science_and_the_old_folder_is_untouched() {
    let e = env();
    let (pc, dr) = (e.lib.root().to_path_buf(), e.drive.clone());
    put(&pc, NEW, b"new");
    let guide = "Geology/Unit 02 - Minerals/G Unit 2 Study Guide.docx";
    put(&pc, guide, b"newer here");
    put(&dr, guide, b"older there");
    aged(&dr, guide, 5);
    put(&dr, "Physics/Unit 02 - Forces/P2.1 Lab.docx", b"drive only");
    let p = e.plan();
    let id: String = e.db.conn.query_row("SELECT id FROM resource_files WHERE current_path=?1", [NEW], |r| r.get(0)).unwrap();
    let (before_pc, before_dr) = (scan(&pc), scan(&dr));
    assert!(carry(&e.db, &e.lib, &e.pack, &picks(&p), &|_| {}).unwrap().is_empty());
    let documents = |m: BTreeMap<String, String>| -> BTreeMap<String, String> {
        m.into_iter().filter(|(k, _)| !k.starts_with(".butler/")).collect()
    };
    assert_eq!(documents(scan(&pc)), documents(before_pc), "this PC's folder is as it was");
    let after = scan(&dr);
    assert_eq!(after.len(), before_dr.len() + 1);
    assert_eq!(after[NEW], sha256_file(&pc.join(NEW)).unwrap());
    assert_eq!(after[guide], sha256_file(&pc.join(guide)).unwrap());
    // The library is the Drive folder from now on, and a document keeps its history.
    let lib = e.moved();
    e.sweep(&lib);
    let now: String = e.db.conn.query_row("SELECT current_path FROM resource_files WHERE id=?1", [&id], |r| r.get(0)).unwrap();
    assert_eq!(now, NEW);
    let st = status_with(&e.db, &lib, &e.pack, &|_| None);
    assert_eq!((st.one_home, st.open, st.documents), (true, true, 3));
    // Asked again, there is nothing left to move.
    let again = plan(&e.db, &e.lib, &e.pack);
    assert!(again.items.is_empty(), "{again:#?}");
}

#[test]
fn a_document_changed_in_drive_since_the_list_was_made_is_not_replaced() {
    let e = env();
    let guide = "Geology/Unit 02 - Minerals/G Unit 2 Study Guide.docx";
    put(e.lib.root(), guide, b"newer here");
    put(&e.drive, guide, b"older there");
    aged(&e.drive, guide, 5);
    let p = e.plan();
    put(&e.drive, guide, b"edited at home a minute ago");
    let failed = carry(&e.db, &e.lib, &e.pack, &picks(&p), &|_| {}).unwrap();
    assert_eq!(failed.len(), 1);
    assert_eq!(fs::read(e.drive.join(guide)).unwrap(), b"edited at home a minute ago");
}

#[test]
fn a_document_taken_out_of_shull_science_is_not_suggested_again() {
    let e = env();
    put(e.lib.root(), NEW, b"new");
    e.sweep(&e.lib);
    e.db.conn
        .execute(
            "INSERT INTO shull_science_copies (path, resource_file_id, sha256, state, written_at)
             SELECT ?1, id, 'x', 'done', '2026-12-01T00:00:00Z' FROM resource_files WHERE current_path=?1",
            [NEW],
        )
        .unwrap();
    let p = e.plan();
    assert!(!p.items[0].suggested);
    assert!(p.items[0].why.as_ref().unwrap().contains("taken out"));
}

/// Imported to this PC from SHULL Science, then changed there: put in the bin, or replaced. What this PC
/// still has is an old copy, whatever its date says. One that was worked on here since goes along.
#[test]
fn an_old_copy_that_came_from_shull_science_is_not_suggested() {
    let e = env();
    let at = |n: &str| NEW.replace("P1.2 Practice Set - Acceleration", n);
    let (binned, replaced, edited) = (at("P1.2 Lab - Binned"), at("P1.2 Lab - Replaced"), at("P1.2 Lab - Edited"));
    for (rel, was, now) in [(&binned, "old", "old"), (&replaced, "old too", "old too"), (&edited, "as it was", "changed here since")] {
        put(e.lib.root(), rel, was.as_bytes());
        let sha = sha256_file(&e.lib.root().join(rel)).unwrap();
        put(e.lib.root(), rel, now.as_bytes());
        // As an import notes it, with the way Windows writes the folder.
        let src = format!("G:\\My Drive\\SHULL Science\\{}", rel.replace('/', "\\"));
        e.db.conn
            .execute(
                "INSERT INTO fs_journal (id, op, src, dst, expected_sha256, state, created_at) VALUES (?1,'move',?2,?3,?4,'done','2026-12-01T00:00:00Z')",
                [rel, &src, &e.lib.root().join(rel).to_string_lossy().to_string(), &sha],
            )
            .unwrap();
    }
    put(&e.drive, &replaced, b"the one that took its place");
    aged(&e.drive, &replaced, 30);
    let p = e.plan();
    let of = |rel: &str| p.items.iter().find(|i| i.path == rel).unwrap();
    assert!(!of(&binned).suggested && of(&binned).why.as_ref().unwrap().contains("taken out"));
    assert!(!of(&replaced).suggested && of(&replaced).why.as_ref().unwrap().contains("newer"));
    assert!(of(&edited).suggested, "{:?}", of(&edited).why);
}

#[test]
fn without_google_drive_the_move_waits_and_says_why() {
    let e = env();
    put(e.lib.root(), NEW, b"new");
    fs::rename(&e.drive, e.d.path().join("closed")).unwrap();
    let p = e.plan();
    assert!(p.problem.unwrap().contains("Google Drive"));
    assert!(p.items.is_empty() && !e.drive.exists());
    assert!(carry(&e.db, &e.lib, &e.pack, &[], &|_| {}).is_err());
}

#[test]
fn the_opening_check_tells_what_reached_google_and_makes_missing_unit_folders() {
    let e = env();
    put(&e.drive, NEW, b"new");
    put(&e.drive, "Physics/Unit 02 - Forces/P2.1 Lab.docx", b"there");
    let lib = e.moved();
    e.sweep(&lib);
    let st = status_with(&e.db, &lib, &e.pack, &|p| Some(!p.to_string_lossy().contains("P1.2")));
    assert_eq!((st.uploading.as_slice(), st.uploaded), ([NEW.to_string()].as_slice(), 1));
    // Nothing is claimed when it can't be told.
    let st = status_with(&e.db, &lib, &e.pack, &|_| None);
    assert_eq!((st.uploading.len(), st.uploaded), (0, 0));
    // Every unit and section in WorkWork, except the ones already there.
    assert!(!st.missing_folders.iter().any(|f| f.starts_with("Physics/Unit 01 - ") && !f.contains("/Section")));
    assert!(!st.missing_folders.iter().any(|f| f.starts_with("Physics/") && f.contains("Section 01.2")));
    assert!(st.missing_folders.iter().any(|f| f.starts_with("Physics/Unit 01 - Motion in One Dimension/Section 01.1")));
    // Chemistry is there without a single unit: Google Drive is still loading it. Making its folders
    // now would leave every one of them there twice.
    assert!(!st.missing_folders.iter().any(|f| f.starts_with("Chemistry")), "{:?}", st.missing_folders);
    fs::create_dir_all(e.drive.join("Chemistry/Unit 03 - The Periodic Table")).unwrap();
    let st = status_with(&e.db, &lib, &e.pack, &|_| None);
    assert!(st.missing_folders.iter().any(|f| f.starts_with("Chemistry/Unit 01")));
    // Google Drive shows another unit while the folders are about to be made: not now.
    let later = e.drive.join("Chemistry/Unit 01 - Chemistry & Measurement");
    drive_save::settle::meanwhile({
        let later = later.clone();
        move || fs::create_dir_all(later).unwrap()
    });
    assert_eq!(make_folders(&e.db, &lib, &e.pack), Err(drive_save::LOADING.to_string()));
    fs::remove_dir(&later).unwrap();
    let before = scan(&e.drive);
    let made = make_folders(&e.db, &lib, &e.pack).unwrap();
    assert_eq!(made, st.missing_folders);
    assert_eq!(scan(&e.drive), before, "folders only; no document is touched");
    assert!(status_with(&e.db, &lib, &e.pack, &|_| None).missing_folders.is_empty());
    // Google Drive closed: it says so, and makes nothing.
    fs::rename(&e.drive, e.d.path().join("closed")).unwrap();
    let st = status_with(&e.db, &lib, &e.pack, &|_| None);
    assert_eq!((st.open, st.documents, st.missing_folders.len()), (false, 2, 0));
    assert!(make_folders(&e.db, &lib, &e.pack).is_err());
    assert!(!e.drive.exists());
}
