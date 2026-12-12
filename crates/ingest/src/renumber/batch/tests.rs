use super::*;
use file_registry::open_profile_db;

fn env() -> (tempfile::TempDir, ProfileDb, Library) {
    let d = tempfile::tempdir().unwrap();
    let db = open_profile_db(&d.path().join("p.db")).unwrap();
    let lib = Library::new(d.path().join("Lib")).unwrap();
    (d, db, lib)
}

fn put(lib: &Library, path: &str, bytes: &str) {
    let path = lib.root().join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn items(pairs: &[(&str, &str)]) -> Vec<RenumberItem> {
    pairs
        .iter()
        .map(|(path, to)| RenumberItem {
            path: (*path).into(),
            to: (*to).into(),
            dest: None,
        })
        .collect()
}

/// The default rename: `target` is library-relative, in the same folder or another one.
fn rename(lib: &Library, from: &str, target: &str) -> Result<(), String> {
    if parent(target) == parent(from) {
        lib.rename(from, last(target)).map(|_| ())
    } else {
        lib.move_into(from, parent(target), last(target)).map(|_| ())
    }
    .map_err(|e| e.to_string())
}

fn bytes(lib: &Library, path: &str) -> String {
    fs::read_to_string(lib.root().join(path)).unwrap()
}

#[test]
fn a_parked_file_is_in_undo_even_when_no_requested_rename_succeeded() {
    let (_d, db, lib) = env();
    put(&lib, "a.txt", "A");
    put(&lib, "b.txt", "B");
    let requested = items(&[("a.txt", "b.txt"), ("b.txt", "a.txt")]);
    let r = apply_with(&db, &lib, None, &requested, true, &mut |from, to| {
        if from == "a.txt" {
            Err("locked".into())
        } else {
            rename(&lib, from, to)
        }
    })
    .unwrap();
    assert_eq!(r.renamed, 0);
    assert_eq!(r.failed.len(), 1);
    assert_eq!(r.undo.len(), 1);
    assert!(r.undo[0].path.starts_with("~renumber "));
    assert_eq!(bytes(&lib, &r.undo[0].path), "B");
    assert_eq!(bytes(&lib, "a.txt"), "A");
    assert!(dismiss(&db, &RulePack::embedded()).is_err());
    assert!(apply(&db, &lib, None, &r.undo, false)
        .unwrap()
        .failed
        .is_empty());
    assert_eq!(bytes(&lib, "a.txt"), "A");
    assert_eq!(bytes(&lib, "b.txt"), "B");
    assert_eq!(fs::read_dir(lib.root()).unwrap().count(), 2);
}

#[test]
fn retry_after_reopening_uses_saved_progress_and_undo_restores_both_files() {
    let (d, db, lib) = env();
    put(&lib, "a.txt", "A");
    put(&lib, "b.txt", "B");
    let requested = items(&[("a.txt", "b.txt"), ("b.txt", "a.txt")]);
    let r = apply_with(&db, &lib, None, &requested, true, &mut |from, to| {
        if from.starts_with("~renumber") {
            Err("locked after first rename".into())
        } else {
            rename(&lib, from, to)
        }
    })
    .unwrap();
    assert_eq!(r.renamed, 1);
    assert_eq!(bytes(&lib, "b.txt"), "A");
    drop(db);
    let db = open_profile_db(&d.path().join("p.db")).unwrap();
    let p = plan(&db, &lib, &RulePack::embedded()).unwrap().unwrap();
    assert_eq!(p.rows.len(), 1);
    assert!(p.rows[0].path.starts_with("~renumber"));
    let done = apply(&db, &lib, None, &[], true).unwrap();
    assert!(done.failed.is_empty());
    assert_eq!(bytes(&lib, "a.txt"), "B");
    assert_eq!(bytes(&lib, "b.txt"), "A");
    assert!(apply(&db, &lib, None, &done.undo, false)
        .unwrap()
        .failed
        .is_empty());
    assert_eq!(bytes(&lib, "a.txt"), "A");
    assert_eq!(bytes(&lib, "b.txt"), "B");
}

#[test]
fn swapped_parent_folders_carry_children_once_and_undo_every_byte() {
    let (_d, db, lib) = env();
    put(&lib, "A/x.txt", "X");
    put(&lib, "B/y.txt", "Y");
    let requested = items(&[
        ("A/x.txt", "a.txt"),
        ("B/y.txt", "b.txt"),
        ("A", "B"),
        ("B", "A"),
    ]);
    let r = apply(&db, &lib, None, &requested, true).unwrap();
    assert!(r.failed.is_empty(), "{:?}", r.failed);
    assert_eq!(bytes(&lib, "B/a.txt"), "X");
    assert_eq!(bytes(&lib, "A/b.txt"), "Y");
    let back = apply(&db, &lib, None, &r.undo, false).unwrap();
    assert!(back.failed.is_empty(), "{:?}", back.failed);
    assert_eq!(bytes(&lib, "A/x.txt"), "X");
    assert_eq!(bytes(&lib, "B/y.txt"), "Y");
}

#[test]
fn an_undo_collision_keeps_its_direction_across_restart() {
    let (d, db, lib) = env();
    put(&lib, "a.txt", "A");
    put(&lib, "c.txt", "C");
    let done = apply(
        &db,
        &lib,
        None,
        &items(&[("a.txt", "b.txt"), ("c.txt", "d.txt")]),
        true,
    )
    .unwrap();
    put(&lib, "c.txt", "unrelated");
    let back = apply(&db, &lib, None, &done.undo, false).unwrap();
    assert_eq!(back.renamed, 1);
    assert_eq!(back.failed.len(), 1);
    assert_eq!(bytes(&lib, "c.txt"), "unrelated");
    assert_eq!(bytes(&lib, "d.txt"), "C");
    // Simulate the user resolving the collision; only a fixture inside this temporary library.
    fs::rename(lib.root().join("c.txt"), lib.root().join("keep.txt")).unwrap();
    drop(db);
    let db = open_profile_db(&d.path().join("p.db")).unwrap();
    let p = plan(&db, &lib, &RulePack::embedded()).unwrap().unwrap();
    assert_eq!(p.rows.len(), 1);
    assert_eq!(p.rows[0].to, "c.txt");
    let retried = apply(&db, &lib, None, &[], true).unwrap();
    assert!(retried.failed.is_empty());
    assert_eq!(bytes(&lib, "a.txt"), "A");
    assert_eq!(bytes(&lib, "c.txt"), "C");
    assert_eq!(bytes(&lib, "keep.txt"), "unrelated");
}

#[test]
fn a_crash_before_or_after_the_os_rename_is_reconciled_without_double_swapping() {
    for after_move in [false, true] {
        let (d, db, lib) = env();
        put(&lib, "a.txt", "A");
        put(&lib, "b.txt", "B");
        let requested = items(&[("a.txt", "b.txt"), ("b.txt", "a.txt")]);
        let crash = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = apply_with(&db, &lib, None, &requested, true, &mut |from, to| {
                if after_move {
                    rename(&lib, from, to).unwrap();
                }
                panic!("power loss");
            });
        }));
        assert!(crash.is_err());
        drop(db);
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let r = apply(&db, &lib, None, &[], true).unwrap();
        assert!(r.failed.is_empty());
        assert_eq!(bytes(&lib, "a.txt"), "B");
        assert_eq!(bytes(&lib, "b.txt"), "A");
    }
}

#[test]
fn changed_bytes_after_an_interrupted_move_are_not_guessed_at() {
    let (_d, db, lib) = env();
    put(&lib, "a.txt", "A");
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = apply_with(
            &db,
            &lib,
            None,
            &items(&[("a.txt", "b.txt")]),
            true,
            &mut |from, to| {
                rename(&lib, from, to).unwrap();
                panic!("power loss");
            },
        );
    }));
    put(&lib, "b.txt", "changed after crash");
    assert!(plan(&db, &lib, &RulePack::embedded()).is_err());
    assert!(apply(&db, &lib, None, &[], true).is_err());
    assert_eq!(bytes(&lib, "b.txt"), "changed after crash");
    assert!(!lib.root().join("a.txt").exists());
}

#[test]
fn undo_restores_the_exact_baseline_and_the_original_offer() {
    for had_marker in [false, true] {
        let (_d, mut db, lib) = env();
        let new = RulePack::embedded();
        let old = super::super::tests::before(&new);
        db.seed_from_rule_pack(&old).unwrap();
        db.seed_from_rule_pack(&new).unwrap();
        if had_marker {
            mark_checked(&db, &old).unwrap();
        }
        let saved = setting(&db, CHECKED);
        put(
            &lib,
            "Chemistry/Unit 07 - The Mole & Chemical Quantities/C7.1 Practice Set.docx",
            "mole",
        );
        let offered = check(&db, &lib, &new).unwrap().unwrap();
        let requested = offered
            .rows
            .iter()
            .filter(|r| r.status == "rename")
            .map(|r| RenumberItem {
                path: r.path.clone(),
                to: r.to.clone(),
                dest: r.dest.clone(),
            })
            .collect::<Vec<_>>();
        let r = apply(&db, &lib, Some(&new), &requested, true).unwrap();
        assert!(r.failed.is_empty());
        assert!(check(&db, &lib, &new).unwrap().is_none());
        assert!(
            apply(&db, &lib, Some(&new), &requested, true).is_err(),
            "a stale apply must not swap files back"
        );
        assert!(apply(&db, &lib, Some(&new), &r.undo, false)
            .unwrap()
            .failed
            .is_empty());
        assert_eq!(setting(&db, CHECKED), saved);
        assert_eq!(
            check(&db, &lib, &new).unwrap().unwrap().rows.len(),
            offered.rows.len()
        );
    }
}

#[test]
fn duplicate_destinations_and_journal_write_failures_move_nothing() {
    let (_d, db, lib) = env();
    put(&lib, "a.txt", "A");
    put(&lib, "b.txt", "B");
    assert!(apply(
        &db,
        &lib,
        None,
        &items(&[("a.txt", "c.txt"), ("b.txt", "C.txt")]),
        true
    )
    .is_err());
    db.conn.execute_batch("CREATE TRIGGER fail_renumber BEFORE INSERT ON profile_settings WHEN NEW.key='renumber.batch' BEGIN SELECT RAISE(ABORT, 'disk full'); END;").unwrap();
    assert!(apply(&db, &lib, None, &items(&[("a.txt", "c.txt")]), true).is_err());
    assert_eq!(bytes(&lib, "a.txt"), "A");
    assert_eq!(bytes(&lib, "b.txt"), "B");
    assert_eq!(fs::read_dir(lib.root()).unwrap().count(), 2);
}

#[test]
fn a_partial_unit_migration_never_replans_completed_unit_files() {
    let (_d, db, lib) = env();
    let pack = RulePack::embedded();
    let old_dir = "Chemistry/Unit 07 - The Mole & Chemical Quantities";
    let new_dir = "Chemistry/Unit 08 - The Mole & Chemical Quantities";
    let old_file = format!("{old_dir}/C7.1 Practice Set.docx");
    put(&lib, &old_file, "mole");
    put(&lib, "Z.txt", "other");
    let requested = items(&[
        (&old_file, "C8.1 Practice Set.docx"),
        (old_dir, "Unit 08 - The Mole & Chemical Quantities"),
        ("Z.txt", "finished.txt"),
    ]);
    let r = apply_with(&db, &lib, Some(&pack), &requested, true, &mut |from, to| {
        if from == "Z.txt" {
            Err("locked".into())
        } else {
            rename(&lib, from, to)
        }
    })
    .unwrap();
    assert_eq!(r.renamed, 2);
    let remaining = check(&db, &lib, &pack).unwrap().unwrap();
    assert_eq!(remaining.rows.len(), 1);
    assert_eq!(remaining.rows[0].path, "Z.txt");
    assert!(apply(&db, &lib, Some(&pack), &[], true)
        .unwrap()
        .failed
        .is_empty());
    assert_eq!(
        bytes(&lib, &format!("{new_dir}/C8.1 Practice Set.docx")),
        "mole"
    );
    assert!(!lib
        .root()
        .join(new_dir)
        .join("C7.1 Practice Set.docx")
        .exists());
}

#[test]
fn a_move_to_another_folder_survives_a_crash_and_undo_removes_the_folder_it_made() {
    for after_move in [false, true] {
        let (d, db, lib) = env();
        put(&lib, "U3/S5/a.txt", "A");
        let requested = vec![RenumberItem {
            path: "U3/S5".into(),
            to: "S2".into(),
            dest: Some("U4/New".into()),
        }];
        let crash = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = apply_with(&db, &lib, None, &requested, true, &mut |from, to| {
                if after_move {
                    rename(&lib, from, to).unwrap();
                }
                panic!("power loss");
            });
        }));
        assert!(crash.is_err());
        drop(db);
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let r = apply(&db, &lib, None, &[], true).unwrap();
        assert!(r.failed.is_empty(), "{:?}", r.failed);
        assert_eq!(bytes(&lib, "U4/New/S2/a.txt"), "A");
        assert!(!lib.root().join("U3/S5").exists());
        assert_eq!(r.undo.len(), 1);
        assert_eq!(r.undo[0].dest.as_deref(), Some("U3"));
        let back = apply(&db, &lib, None, &r.undo, false).unwrap();
        assert!(back.failed.is_empty(), "{:?}", back.failed);
        assert_eq!(bytes(&lib, "U3/S5/a.txt"), "A");
        assert!(!lib.root().join("U4").exists(), "folders made for the move are removed once empty");
    }
}

#[test]
fn a_move_never_overwrites_and_a_failed_move_keeps_its_place_in_the_batch() {
    let (_d, db, lib) = env();
    put(&lib, "U3/a.txt", "A");
    put(&lib, "U3/b.txt", "B");
    put(&lib, "U4/a2.txt", "taken");
    // A second file appeared at the destination after the preview.
    let requested = vec![
        RenumberItem { path: "U3/a.txt".into(), to: "a2.txt".into(), dest: Some("U4".into()) },
        RenumberItem { path: "U3/b.txt".into(), to: "b2.txt".into(), dest: Some("U4".into()) },
    ];
    let r = apply(&db, &lib, None, &requested, true).unwrap();
    assert_eq!(r.failed.len(), 1, "{:?}", r.failed);
    assert_eq!(bytes(&lib, "U4/a2.txt"), "taken");
    assert_eq!(bytes(&lib, "U3/a.txt"), "A");
    // The rest is still offered from the saved batch.
    let p = super::plan(&db, &lib, &RulePack::embedded()).unwrap().unwrap();
    assert_eq!(p.rows.len(), 2);
    assert!(p.rows.iter().all(|r| r.status == "move" && r.dest.as_deref() == Some("U4")));
}
