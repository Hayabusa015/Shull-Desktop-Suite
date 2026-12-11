//! The PC and Drive check against a stand-in library and SHULL Science folder. Every test that
//! copies scans both sides before and after, to show nothing there was deleted, moved, renamed or
//! changed apart from the one new file.

use super::*;
use file_registry::open_profile_db;
use std::collections::BTreeMap;

struct Env {
    d: tempfile::TempDir,
    db: ProfileDb,
    lib: Library,
    pack: RulePack,
    drive: std::path::PathBuf,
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
    Env {
        d,
        db,
        lib,
        pack,
        drive,
    }
}

fn put(root: &Path, rel: &str, bytes: &[u8]) {
    let p = root.join(rel);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, bytes).unwrap();
}

/// Every file and folder under `root`, with the bytes' hash for files.
fn scan(root: &Path) -> BTreeMap<String, String> {
    let mut m = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let rel = p
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if p.is_dir() {
                m.insert(format!("{rel}/"), String::new());
                stack.push(p);
            } else {
                m.insert(rel, sha256_file(&p).unwrap());
            }
        }
    }
    m
}

fn item<'a>(c: &'a DriveCheck, name: &str) -> &'a DriveCheckItem {
    c.groups
        .iter()
        .flat_map(|g| &g.items)
        .find(|i| i.name == name)
        .unwrap_or_else(|| panic!("{name} isn't in the report"))
}

fn listed(c: &DriveCheck, name: &str) -> bool {
    c.groups
        .iter()
        .flat_map(|g| &g.items)
        .any(|i| i.name == name)
}

/// A library and SHULL Science with one of each kind of difference.
fn sample(e: &Env) {
    let (pc, dr) = (e.lib.root(), e.drive.as_path());
    // The same on both sides (unit folders named differently still match).
    put(
        pc,
        "Chemistry/Unit 06 - Nomenclature/Worksheets/6.1 Practice Set.docx",
        b"same",
    );
    put(
        dr,
        "Chemistry/Unit 6 - Nomenclature/Worksheets/6.1 Practice Set.docx",
        b"same",
    );
    // Only on this PC.
    put(
        pc,
        "Chemistry/Unit 06 - Nomenclature/Worksheets/6.2 Practice Set.docx",
        b"pc only",
    );
    // Only in Drive.
    put(
        dr,
        "Physics/Unit 03 - Forces/Quiz/3.4 Quiz A.docx",
        b"drive only",
    );
    // Different sizes in the same place.
    put(pc, "Geology/Unit 02 - Time/2.3 Activity.docx", b"short");
    put(
        dr,
        "Geology/Unit 02 - Time/2.3 Activity.docx",
        b"a longer version",
    );
    // The same file in different folders.
    put(
        pc,
        "Chemistry/Unit 07 - The Mole/Quiz/7.3 Quiz A.docx",
        b"moved",
    );
    put(dr, "Chemistry/Unit 07 - The Mole/7.3 Quiz A.docx", b"moved");
    // A Google Doc with no PC copy, and one saved on the PC as a .docx.
    put(
        dr,
        "Chemistry/Unit 08 - Reactions/S8.3 POGIL.gdoc",
        b"{\"url\":\"x\"}",
    );
    put(
        dr,
        "Chemistry/Unit 08 - Reactions/S8.4 Notes.gdoc",
        b"{\"url\":\"y\"}",
    );
    put(
        pc,
        "Chemistry/Unit 08 - Reactions/S8.4 Notes.docx",
        b"saved copy",
    );
    // Not compared: outside the course folders, File Butler's own files, lock files.
    put(pc, "Imported/old.docx", b"x");
    put(dr, "_Brand/logo.png", b"x");
    put(pc, "Chemistry/.butler/state.json", b"x");
    put(dr, "Chemistry/~$6.1 Practice Set.docx", b"x");
}

#[test]
fn the_report_lists_each_kind_of_difference_by_course_and_unit() {
    let e = env();
    sample(&e);
    let c = run(&e.db, &e.lib, &e.pack);
    assert_eq!(c.problem, None);
    assert!(!c.truncated);
    assert_eq!(c.same, 2); // 6.1 Practice Set, and S8.4 Notes saved from its Google Doc

    let pc_only = item(&c, "6.2 Practice Set.docx");
    assert_eq!(pc_only.status, DriveCheckStatus::PcOnly);
    // Copy goes into Drive's own unit folder, not a second one named the PC's way.
    assert_eq!(
        pc_only.copy_to.as_deref(),
        Some("Chemistry/Unit 6 - Nomenclature/Worksheets/6.2 Practice Set.docx")
    );

    let drive_only = item(&c, "3.4 Quiz A.docx");
    assert_eq!(drive_only.status, DriveCheckStatus::DriveOnly);
    assert_eq!(
        drive_only.copy_to.as_deref(),
        Some("Physics/Unit 03 - Forces/Quiz/3.4 Quiz A.docx")
    );

    let differs = item(&c, "2.3 Activity.docx");
    assert_eq!(differs.status, DriveCheckStatus::Differs);
    assert_eq!((differs.pc_size, differs.drive_size), (Some(5), Some(16)));
    assert_eq!(differs.copy_to, None);

    let moved = item(&c, "7.3 Quiz A.docx");
    assert_eq!(moved.status, DriveCheckStatus::Elsewhere);
    assert_eq!(
        moved.drive_path.as_deref(),
        Some("Chemistry/Unit 07 - The Mole/7.3 Quiz A.docx")
    );
    assert_eq!(moved.copy_to, None);

    let google = item(&c, "S8.3 POGIL.gdoc");
    assert_eq!(google.status, DriveCheckStatus::Google);
    assert_eq!(google.copy_to, None);
    assert!(!listed(&c, "S8.4 Notes.gdoc"), "saved on the PC as a .docx");
    assert!(!listed(&c, "S8.4 Notes.docx"));

    for n in [
        "old.docx",
        "logo.png",
        "state.json",
        "~$6.1 Practice Set.docx",
        "6.1 Practice Set.docx",
    ] {
        assert!(!listed(&c, n), "{n} shouldn't be listed");
    }

    // Grouped by course, then unit, with the unit folder's own name.
    let heads: Vec<(String, Option<u32>, String)> = c
        .groups
        .iter()
        .map(|g| (g.course.clone(), g.unit, g.label.clone()))
        .collect();
    assert_eq!(
        heads,
        vec![
            ("Chemistry".into(), Some(6), "Unit 06 - Nomenclature".into()),
            ("Chemistry".into(), Some(7), "Unit 07 - The Mole".into()),
            ("Chemistry".into(), Some(8), "Unit 08 - Reactions".into()),
            ("Geology".into(), Some(2), "Unit 02 - Time".into()),
            ("Physics".into(), Some(3), "Unit 03 - Forces".into()),
        ]
    );
}

#[test]
fn the_check_changes_nothing_on_either_side() {
    let e = env();
    sample(&e);
    let (pc, dr) = (scan(e.lib.root()), scan(&e.drive));
    let _ = run(&e.db, &e.lib, &e.pack);
    assert_eq!(scan(e.lib.root()), pc);
    assert_eq!(scan(&e.drive), dr);
}

#[test]
fn files_outside_a_unit_go_under_other_folders() {
    let e = env();
    put(
        e.lib.root(),
        "Chemistry/Exams/2026 Midterm/Midterm.docx",
        b"x",
    );
    let c = run(&e.db, &e.lib, &e.pack);
    assert_eq!(c.groups.len(), 1);
    assert_eq!(c.groups[0].label, "Other folders");
    assert_eq!(c.groups[0].unit, None);
}

#[test]
fn no_shull_science_folder_is_said_plainly() {
    let e = env();
    fs::remove_dir_all(e.drive.join("Physics")).unwrap();
    let c = run(&e.db, &e.lib, &e.pack);
    assert!(c.problem.as_deref().unwrap().contains("Physics"));
    assert!(c.groups.is_empty());
}

fn req(direction: DriveCopyDirection, from: &str, to: &str) -> DriveCopyRequest {
    DriveCopyRequest {
        direction,
        from: from.into(),
        to: to.into(),
    }
}

#[test]
fn copy_to_drive_writes_a_new_file_reads_it_back_and_remembers_it() {
    let e = env();
    sample(&e);
    let c = run(&e.db, &e.lib, &e.pack);
    let it = item(&c, "6.2 Practice Set.docx");
    let (pc_before, dr_before) = (scan(e.lib.root()), scan(&e.drive));
    let to = it.copy_to.clone().unwrap();
    let out = copy_across(
        &e.db,
        &e.lib,
        &e.pack,
        &[req(
            DriveCopyDirection::ToDrive,
            it.pc_path.as_deref().unwrap(),
            &to,
        )],
    )
    .unwrap();
    assert!(out[0].ok, "{}", out[0].message);
    assert_eq!(fs::read(e.drive.join(&to)).unwrap(), b"pc only");
    // The PC side is untouched; Drive has exactly one more file.
    assert_eq!(scan(e.lib.root()), pc_before);
    let mut expect = dr_before.clone();
    expect.insert(to.clone(), sha256_file(&e.drive.join(&to)).unwrap());
    assert_eq!(scan(&e.drive), expect);
    // Recorded as File Butler's own copy, finished.
    let state: String =
        e.db.conn
            .query_row(
                "SELECT state FROM shull_science_copies WHERE path=?1",
                [&to],
                |r| r.get(0),
            )
            .unwrap();
    assert_eq!(state, "done");
    // In History.
    let n: i64 = e
        .db
        .conn
        .query_row(
            "SELECT COUNT(*) FROM activity_events WHERE kind='drive.write' AND summary LIKE '%PC and Drive check%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1);
    // And the next check no longer lists it.
    assert!(!listed(
        &run(&e.db, &e.lib, &e.pack),
        "6.2 Practice Set.docx"
    ));
}

#[test]
fn copy_to_pc_writes_into_the_library_and_leaves_drive_alone() {
    let e = env();
    sample(&e);
    let c = run(&e.db, &e.lib, &e.pack);
    let it = item(&c, "3.4 Quiz A.docx");
    let to = it.copy_to.clone().unwrap();
    let dr_before = scan(&e.drive);
    let out = copy_across(
        &e.db,
        &e.lib,
        &e.pack,
        &[req(
            DriveCopyDirection::ToPc,
            it.drive_path.as_deref().unwrap(),
            &to,
        )],
    )
    .unwrap();
    assert!(out[0].ok, "{}", out[0].message);
    assert_eq!(fs::read(e.lib.root().join(&to)).unwrap(), b"drive only");
    assert_eq!(scan(&e.drive), dr_before);
    let indexed: i64 =
        e.db.conn
            .query_row(
                "SELECT COUNT(*) FROM library_files WHERE path=?1",
                [&to],
                |r| r.get(0),
            )
            .unwrap();
    assert_eq!(indexed, 1);
}

#[test]
fn a_copy_never_replaces_a_file_already_there() {
    let e = env();
    sample(&e);
    // Both sides have 2.3 Activity.docx (different versions): neither direction may replace it.
    let (pc_before, dr_before) = (scan(e.lib.root()), scan(&e.drive));
    let p = "Geology/Unit 02 - Time/2.3 Activity.docx";
    let out = copy_across(
        &e.db,
        &e.lib,
        &e.pack,
        &[
            req(DriveCopyDirection::ToDrive, p, p),
            req(DriveCopyDirection::ToPc, p, p),
        ],
    )
    .unwrap();
    assert!(out.iter().all(|o| !o.ok));
    assert!(
        out[0].message.contains("already there"),
        "{}",
        out[0].message
    );
    assert!(
        out[1].message.contains("already on this PC"),
        "{}",
        out[1].message
    );
    assert_eq!(scan(e.lib.root()), pc_before);
    assert_eq!(scan(&e.drive), dr_before);
    let n: i64 =
        e.db.conn
            .query_row("SELECT COUNT(*) FROM shull_science_copies", [], |r| {
                r.get(0)
            })
            .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn a_copy_stays_inside_the_course_folders_and_keeps_its_name() {
    let e = env();
    sample(&e);
    let (pc_before, dr_before) = (scan(e.lib.root()), scan(&e.drive));
    let src = "Chemistry/Unit 06 - Nomenclature/Worksheets/6.2 Practice Set.docx";
    let out = copy_across(
        &e.db,
        &e.lib,
        &e.pack,
        &[
            req(
                DriveCopyDirection::ToDrive,
                src,
                "_Brand/6.2 Practice Set.docx",
            ),
            req(DriveCopyDirection::ToDrive, src, "6.2 Practice Set.docx"),
            req(
                DriveCopyDirection::ToDrive,
                src,
                "Chemistry/../_Brand/6.2 Practice Set.docx",
            ),
            req(
                DriveCopyDirection::ToDrive,
                src,
                "Chemistry/Unit 6 - Nomenclature/Renamed.docx",
            ),
            req(
                DriveCopyDirection::ToPc,
                "Chemistry/Unit 08 - Reactions/S8.3 POGIL.gdoc",
                "Chemistry/Unit 08 - Reactions/S8.3 POGIL.gdoc",
            ),
        ],
    )
    .unwrap();
    for o in &out {
        assert!(!o.ok, "{} -> {} should be refused", o.from, o.to);
    }
    assert_eq!(scan(e.lib.root()), pc_before);
    assert_eq!(scan(&e.drive), dr_before);
}

#[test]
fn unit_and_section_folders_compare_by_number() {
    assert_eq!(norm_dir("Unit 6 - Nomenclature"), "unit 06");
    assert_eq!(norm_dir("Unit 06"), norm_dir("unit 6 - Naming"));
    assert_ne!(norm_dir("Unit 1"), norm_dir("Unit 10 - Modern"));
    assert_eq!(norm_dir("Section 07.4 - Section 7.4"), "section 07.4");
    assert_eq!(norm_dir("Worksheets"), "worksheets");
    // File names are never read as unit folders.
    assert_eq!(
        norm_path("Physics/Unit 1/Unit 1 Test A - Motion.docx"),
        "physics/unit 01/unit 1 test a - motion.docx"
    );
    let _ = env().d.path();
}
