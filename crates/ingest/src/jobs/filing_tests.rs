//! Playbook A4: the File command. Every test files into a stand-in SHULL Science folder and checks,
//! by a scan before and after, that nothing there was deleted, moved or renamed, and that a file
//! that changed was written in place (the same file, so Drive keeps its ID).

use super::super::list;
use super::super::tests::{env, finish, job, listing, names, receipt, ticket, Env};
use super::*;
use serde_json::{json, Value};
use std::collections::BTreeMap;

const TICKET_VARIANT: &str =
    include_str!("../../../../packages/generation-schema/examples/ticket-variant.json");
const TICKET_EXAM: &str =
    include_str!("../../../../packages/generation-schema/examples/ticket-exam.json");
const TICKET_COMPANION: &str =
    include_str!("../../../../packages/generation-schema/examples/ticket-companion.json");

/// A stand-in Drive for Desktop SHULL Science folder: `_Brand` and the three course folders.
pub(in crate::jobs) fn drive(e: &Env) -> PathBuf {
    let d = e.d.path().join("My Drive").join(SHULL_SCIENCE);
    // Each course shows its units, as it does once Google Drive has loaded it.
    for f in ["_Brand", "Chemistry/Unit 12 - Review", "Physics/Unit 12 - Review", "Geology/Unit 12 - Review"] {
        fs::create_dir_all(d.join(f)).unwrap();
    }
    d
}

/// One file in the Drive folder: its bytes' hash and its identity (inode, creation time).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Seen {
    sha: String,
    id: Option<u64>,
    created: Option<std::time::SystemTime>,
}

pub(crate) fn scan(root: &Path) -> BTreeMap<String, Seen> {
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
                m.insert(
                    format!("{rel}/"),
                    Seen {
                        sha: String::new(),
                        id: None,
                        created: None,
                    },
                );
                stack.push(p);
            } else {
                let md = fs::metadata(&p).unwrap();
                #[cfg(unix)]
                let id = {
                    use std::os::unix::fs::MetadataExt;
                    Some(md.ino())
                };
                #[cfg(not(unix))]
                let id = None;
                m.insert(
                    rel,
                    Seen {
                        sha: sha256_file(&p).unwrap(),
                        id,
                        created: md.created().ok(),
                    },
                );
            }
        }
    }
    m
}

/// Nothing that was in SHULL Science before is gone, and anything whose bytes changed is still the
/// same file (written in place, never replaced by another). Returns the paths that changed.
pub(crate) fn nothing_lost(
    before: &BTreeMap<String, Seen>,
    after: &BTreeMap<String, Seen>,
) -> Vec<String> {
    let mut changed = vec![];
    for (p, b) in before {
        let a = after
            .get(p)
            .unwrap_or_else(|| panic!("{p} was deleted, moved or renamed in SHULL Science"));
        if a.sha != b.sha {
            assert_eq!(a.id, b.id, "{p} was replaced by a different file");
            if let (Some(x), Some(y)) = (a.created, b.created) {
                assert_eq!(x, y, "{p} was replaced by a different file");
            }
            changed.push(p.clone());
        }
    }
    changed
}

fn file(e: &Env, drive: Option<&Path>, id: &str) -> Result<Filing, String> {
    file_job(&e.ctx(true), drive, id)
}

pub(super) fn job_id(t: &Value) -> String {
    t["jobId"].as_str().unwrap().to_string()
}

fn state(e: &Env, id: &str) -> String {
    e.db.conn
        .query_row(
            "SELECT state FROM generation_jobs WHERE job_id=?1",
            [id],
            |r| r.get(0),
        )
        .unwrap()
}

fn count(e: &Env, sql: &str) -> i64 {
    e.db.conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

/// File the contract's example "new" job (two practice sets, each student and key, Word and PDF).
pub(super) fn file_new(e: &Env, drive: &Path) -> (Value, PathBuf, Filing) {
    let t = ticket();
    let dir = job(e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let f = file(e, Some(drive), &job_id(&t)).unwrap();
    (t, dir, f)
}

/// The current library file, revision and resource for a name filed earlier.
pub(super) fn current(e: &Env, name: &str) -> (String, String, String) {
    e.db.conn
        .query_row(
            "SELECT f.current_path, f.current_revision_id, v.resource_id FROM resource_files f JOIN variants v ON v.id=f.variant_id
             WHERE f.current_path LIKE '%/' || ?1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
}

/// A job folder with its own document contents (`text` per expected name).
pub(super) fn job_with(e: &Env, t: &Value, text: &str) -> PathBuf {
    let dir = job(e, t, &[], false);
    for n in names(t) {
        fs::write(dir.join(&n), format!("{text}: {n}")).unwrap();
    }
    finish(&dir, &job_id(t), &fs::read(dir.join(TICKET)).unwrap());
    dir
}

pub(super) fn revision_ticket(e: &Env) -> Value {
    let (_, rev, res) = current(e, "P1.2 Practice Set - Acceleration.docx");
    json!({
        "schema": "shull.generation/1", "kind": "ticket", "jobId": "01M8VMBVZ04S1YT4S2B1D9CQWN",
        "createdAt": "2026-12-03T15:01:00Z",
        "createdBy": {"app": "content-factory", "version": "0.1.0", "device": "SHULL-WORK"},
        "workwork": {"commit": "8c102fad0be879fd5ff42dc6956d842b77feccbb", "pulled": true},
        "course": "physics", "unit": 1, "template": "worksheet", "type": "Practice_Set", "promptFile": "prompt.md",
        "resources": [{
            "line": "r1", "intent": "revision", "scope": "section", "sections": ["1.2"],
            "existing": {"resourceId": res, "revisionId": rev},
            "outputs": [
                {"line": "r1.o1", "role": "student", "format": "docx", "expectedName": "P1.2 Practice Set - Acceleration.docx"},
                {"line": "r1.o2", "role": "key", "format": "docx", "expectedName": "P1.2 Practice Set Key - Acceleration.docx"}
            ]
        }]
    })
}

#[test]
fn a_new_job_is_filed_on_the_pc_and_in_shull_science_and_checked() {
    let e = env();
    let d = drive(&e);
    let before = scan(&d);
    let (t, dir, f) = file_new(&e, &d);
    let job_before = listing(&dir);
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(f.outputs.len(), 8);
    for o in &f.outputs {
        assert_eq!(o.status, "filed", "{o:#?}");
        assert!(o.pc_verified && o.shull_science_verified);
        let pc = PathBuf::from(o.pc_path.as_ref().unwrap());
        let gd = PathBuf::from(o.shull_science_path.as_ref().unwrap());
        assert_eq!(sha256_file(&pc).unwrap(), sha256_file(&gd).unwrap());
        // WorkWork's layout, the same in both trees here: one section's practice sets → that section.
        let rel_pc = pc.strip_prefix(e.lib.root()).unwrap();
        let rel_gd = gd.strip_prefix(dunce(&d)).unwrap();
        assert_eq!(rel_pc, rel_gd);
        assert!(
            rel_pc
                .to_string_lossy()
                .replace('\\', "/")
                .starts_with("Physics/Unit 01 - "),
            "{rel_pc:?}"
        );
        assert!(rel_pc.to_string_lossy().contains("Section 01."), "{rel_pc:?}");
    }
    // Two resources (one per section), each with a student and a key variant in Word and PDF.
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resources"), 2);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM variants"), 4);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    // The origin is in History.
    let (rel, _, _) = current(&e, "P1.2 Practice Set Key - Acceleration.pdf");
    let r = Revs {
        db: &e.db,
        lib: &e.lib,
        pack: Some(&e.pack),
        release: &crate::txn::RecycleBin,
    };
    let h = resources::history(&r, &rel).unwrap().unwrap();
    assert_eq!(
        h.revisions[0].origin.as_deref(),
        Some("Content Factory job 9EER30, WorkWork commit 8c102fa")
    );
    // The receipt says so, and follows its schema.
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "filed");
    for o in rc["outputs"].as_array().unwrap() {
        assert_eq!(o["status"], "filed");
        assert_eq!(o["filed"]["pc"]["verified"], true);
        assert_eq!(o["filed"]["shullScience"]["verified"], true);
        assert_eq!(o["filed"]["shullScience"]["upload"], "in-drive-folder");
    }
    // The job folder is only read.
    assert_eq!(listing(&dir), job_before);
    for n in names(&t) {
        assert!(dir.join(&n).is_file(), "{n} left the job folder");
    }
    // The library index lists both resources, by the contract's schema.
    let idx: Value =
        serde_json::from_slice(&fs::read(e.outbox.join(LIBRARY_INDEX)).unwrap()).unwrap();
    let errs = schema_errors(library_index_validator(), &idx);
    assert!(errs.is_empty(), "{errs:?}\n{idx:#}");
    assert_eq!(
        check_library_index(&e.outbox, e.lib.root()).unwrap(),
        idx["writtenAt"]
    );
    assert!(check_library_index(&e.outbox, &dir).is_err());
    assert!(check_library_index(&dir, e.lib.root()).is_err());
    let res = idx["resources"].as_array().unwrap();
    assert_eq!(res.len(), 2);
    assert_eq!(res[0]["files"].as_array().unwrap().len(), 4);
    assert_eq!(res[0]["sections"], json!(["1.2"]));
    assert_eq!(res[0]["unit"], 1);
    // Filing twice files once.
    assert!(file(&e, Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("already saved"));
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    // History records each Drive write before it happened.
    assert_eq!(
        count(
            &e,
            "SELECT COUNT(*) FROM activity_events WHERE kind='drive.write'"
        ),
        8
    );
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
}

/// The canonical form of a path, as `Library` holds it (so prefixes compare on every platform).
fn dunce(p: &Path) -> PathBuf {
    file_registry::paths::canonical(p).unwrap()
}

#[test]
fn a_revision_replaces_the_drive_copy_in_place_only_after_the_new_version_is_stored() {
    let e = env();
    let d = drive(&e);
    file_new(&e, &d);
    let (rel, old_rev, res) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    let pc = e.lib.resolve(&rel).unwrap();
    let old_sha = sha256_file(&pc).unwrap();
    let before = scan(&d);

    let t = revision_ticket(&e);
    let dir = job_with(&e, &t, "second draft");
    assert_eq!(e.intake(&dir).state, "ready");
    // Power cut once the PC has the new version: SHULL Science still has the old one.
    CRASH_AT.with(|c| *c.borrow_mut() = Some("after-pc"));
    assert!(file(&e, Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("power cut"));
    assert_eq!(state(&e, &job_id(&t)), "filing");
    let (_, new_rev, res2) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    assert_eq!(res2, res, "a revision keeps the resource");
    assert_ne!(new_rev, old_rev);
    let new_sha = sha256_file(&pc).unwrap();
    assert_ne!(new_sha, old_sha);
    // The old version is in the store, verified, before anything in Drive changed.
    let r = Revs {
        db: &e.db,
        lib: &e.lib,
        pack: Some(&e.pack),
        release: &crate::txn::RecycleBin,
    };
    let h = resources::history(&r, &rel).unwrap().unwrap();
    assert!(h
        .revisions
        .iter()
        .any(|x| x.id == old_rev && x.state == "archived" && x.restorable));
    assert!(
        nothing_lost(&before, &scan(&d)).is_empty(),
        "Drive untouched so far"
    );
    let rc = receipt(&dir);
    assert_eq!(rc["outputs"][0]["filed"]["pc"]["verified"], true);
    assert!(rc["outputs"][0]["filed"].get("shullScience").is_none());

    // Try again finishes it: the same Drive file, new bytes.
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    let after = scan(&d);
    let changed = nothing_lost(&before, &after);
    assert_eq!(changed.len(), 2, "{changed:?}"); // student and key, both written in place
    let drive_rel = changed
        .iter()
        .find(|p| p.ends_with("P1.2 Practice Set - Acceleration.docx"))
        .unwrap();
    assert_eq!(after[drive_rel].sha, new_sha);
    assert_eq!(
        count(
            &e,
            "SELECT COUNT(*) FROM activity_events WHERE kind='drive.replace'"
        ),
        2
    );
    // Still one resource per section: nothing new was made for a revision.
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resources"), 2);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    let h = resources::history(&r, &rel).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 2);
    assert_eq!(
        h.revisions[0].origin.as_deref(),
        Some("Content Factory job D9CQWN, WorkWork commit 8c102fa")
    );
}

#[test]
fn a_revision_of_a_document_that_moved_on_is_refused() {
    let e = env();
    let d = drive(&e);
    file_new(&e, &d);
    let t = revision_ticket(&e);
    // Someone saves a newer version after the job started from the old one.
    let (rel, _, _) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    let pc = e.lib.resolve(&rel).unwrap();
    let edit = e.d.path().join("edit.docx");
    fs::write(&edit, "edited by hand").unwrap();
    let sha = sha256_file(&edit).unwrap();
    let file_id = resources::file_by_path(&e.db, &rel).unwrap().unwrap().id;
    let r = Revs {
        db: &e.db,
        lib: &e.lib,
        pack: Some(&e.pack),
        release: &crate::txn::RecycleBin,
    };
    resources::apply(&r, &file_id, &edit, &sha, Provenance::Restore, false).unwrap();
    let before = scan(&d);

    let dir = job_with(&e, &t, "second draft");
    assert_eq!(e.intake(&dir).state, "ready");
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "failed");
    for o in &f.outputs {
        assert_eq!(o.error.as_ref().unwrap().code, "revision-conflict");
    }
    // The one that changed can be replaced, exactly as it is now. The key didn't: it only waits.
    let taken = |i: usize| f.outputs[i].error.as_ref().unwrap().taken.clone();
    let there = taken(0).unwrap();
    assert_eq!(
        (there.path.as_str(), there.sha256.as_str()),
        (format!("pc:{rel}").as_str(), sha.as_str())
    );
    assert_eq!(taken(1), None);
    assert_eq!(fs::read_to_string(&pc).unwrap(), "edited by hand");
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
    assert_eq!(receipt(&dir)["problems"][0]["code"], "revision-conflict");

    // A go-ahead for another version of it isn't one for this version.
    let line = f.outputs[0].line.clone();
    let go = |sha256: &str| {
        vec![Replace {
            line: line.clone(),
            path: there.path.clone(),
            sha256: sha256.into(),
        }]
    };
    let f = file_job_replacing(&e.ctx(true), Some(&d), &job_id(&t), go(&"0".repeat(64))).unwrap();
    assert_eq!(f.state, "failed");
    assert_eq!(fs::read_to_string(&pc).unwrap(), "edited by hand");
    // Matt says replace it: both are saved, and the edit is an earlier version.
    let f = file_job_replacing(&e.ctx(true), Some(&d), &job_id(&t), go(&sha)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_ne!(fs::read_to_string(&pc).unwrap(), "edited by hand");
    let h = resources::history(&r, &rel).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 3);
    assert!(h.revisions[1].restorable && h.revisions[1].provenance == "restore");
}

#[test]
fn with_no_drive_folder_the_pc_copies_are_made_and_try_again_finishes() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    // Drive for Desktop not running: the folder isn't there.
    let gone = e.d.path().join("G").join(SHULL_SCIENCE);
    let f = file(&e, Some(&gone), &job_id(&t)).unwrap();
    assert_eq!(f.state, "partly-filed");
    for o in &f.outputs {
        assert!(o.pc_verified && !o.shull_science_verified);
        let er = o.error.as_ref().unwrap();
        assert_eq!(
            (er.code.as_str(), er.retryable),
            ("drive-folder-missing", true)
        );
    }
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "partly-filed");
    assert_eq!(rc["outputs"][0]["status"], "failed");
    assert_eq!(rc["outputs"][0]["filed"]["pc"]["verified"], true);
    assert_eq!(rc["problems"][0]["code"], "drive-folder-missing");
    // Not set up at all: the same, and it says where to set it.
    let f = file(&e, None, &job_id(&t)).unwrap();
    assert_eq!(f.state, "partly-filed");
    assert!(f.outputs[0]
        .error
        .as_ref()
        .unwrap()
        .message
        .contains("Settings"));
    // A folder that isn't SHULL Science (no course folders) is refused, not filled.
    let wrong = e.d.path().join("Wrong");
    fs::create_dir_all(wrong.join("_Brand")).unwrap();
    let f = file(&e, Some(&wrong), &job_id(&t)).unwrap();
    assert!(f.outputs[0]
        .error
        .as_ref()
        .unwrap()
        .message
        .contains("doesn't look like SHULL Science"));
    assert_eq!(
        scan(&wrong).len(),
        1,
        "nothing written into a folder that isn't SHULL Science"
    );
    // Drive comes back: Try again copies them, without filing anything on the PC twice.
    let d = drive(&e);
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), 8);
}

#[test]
fn a_name_taken_by_someone_elses_file_is_never_replaced() {
    let e = env();
    let d = drive(&e);
    // Where the 1.2 student copy would go in Drive, a file File Butler didn't put there.
    let dl = Library::new(&d).unwrap();
    let t = ticket();
    let res = &serde_json::from_value::<Ticket>(t.clone()).unwrap();
    let c = {
        let mut c = classify(
            &FileFacts {
                file_name: "P1.2 Practice Set - Acceleration.docx".into(),
                folder_course_hint: Some("physics".into()),
                ..Default::default()
            },
            &e.pack,
            classify::Thresholds::default(),
        );
        c.course = Some("physics".into());
        c.scope = Some(res.resources[0].scope.clone());
        c
    };
    let Route::Place(p) = routing::route(&dl, &e.pack, &c, "P1.2 Practice Set - Acceleration.docx")
    else {
        panic!("no place")
    };
    let folder = dl.resolve(&p.folder).unwrap();
    fs::create_dir_all(&folder).unwrap();
    fs::write(
        folder.join("P1.2 Practice Set - Acceleration.docx"),
        "the Librarian's copy",
    )
    .unwrap();
    // And on the PC, a different document already at the 1.3 key's name.
    let before = scan(&d);
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let mut c13 = c.clone();
    c13.section = Some("1.3".into());
    let Route::Place(p13) = routing::route(&e.lib, &e.pack, &c13, "P1.3 Practice Set Key - Motion Graphs.pdf")
    else {
        panic!("no place")
    };
    let lib_folder = e.lib.root().join(&p13.folder);
    fs::create_dir_all(&lib_folder).unwrap();
    fs::write(
        lib_folder.join("P1.3 Practice Set Key - Motion Graphs.pdf"),
        "someone else's",
    )
    .unwrap();

    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "partly-filed", "{f:#?}");
    let by = |n: &str| {
        f.outputs
            .iter()
            .find(|o| o.file.as_deref() == Some(n))
            .unwrap()
    };
    let s12 = by("P1.2 Practice Set - Acceleration.docx");
    assert!(s12.pc_verified && !s12.shull_science_verified);
    assert_eq!(s12.error.as_ref().unwrap().code, "name-taken");
    let k13 = by("P1.3 Practice Set Key - Motion Graphs.pdf");
    assert!(!k13.pc_verified);
    assert_eq!(k13.error.as_ref().unwrap().code, "name-taken");
    assert_eq!(
        fs::read_to_string(folder.join("P1.2 Practice Set - Acceleration.docx")).unwrap(),
        "the Librarian's copy"
    );
    assert_eq!(
        fs::read_to_string(lib_folder.join("P1.3 Practice Set Key - Motion Graphs.pdf")).unwrap(),
        "someone else's"
    );
    assert_eq!(f.outputs.iter().filter(|o| o.status == "filed").count(), 6);
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
    assert_eq!(receipt(&dir)["state"], "partly-filed");
}

#[test]
fn a_power_cut_mid_filing_leaves_an_honest_receipt_and_try_again_finishes() {
    let e = env();
    let d = drive(&e);
    let before = scan(&d);
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    // Cut between the two copies of the first document.
    CRASH_AT.with(|c| *c.borrow_mut() = Some("after-pc"));
    assert!(file(&e, Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("power cut"));
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "filing");
    assert_eq!(rc["outputs"][0]["filed"]["pc"]["verified"], true);
    assert!(rc["outputs"][0]["filed"].get("shullScience").is_none());
    // The engine doesn't take a job back while it's being filed.
    assert!(intake(&e.ctx(true), &dir).unwrap().is_none());
    // Cut again, half-way through writing the next document into Drive.
    CRASH_AT.with(|c| *c.borrow_mut() = Some("mid-drive"));
    assert!(file(&e, Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("power cut"));
    let half: Vec<_> = scan(&d)
        .into_iter()
        .filter(|(p, _)| !p.ends_with('/'))
        .collect();
    assert_eq!(half.len(), 1, "one cut-off copy: {half:?}");
    assert_eq!(
        count(
            &e,
            "SELECT COUNT(*) FROM shull_science_copies WHERE state='pending'"
        ),
        1
    );
    // Try again: the cut-off copy is File Butler's own, so it's written over in place.
    let mid = scan(&d);
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(nothing_lost(&mid, &scan(&d)).len(), 1);
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
    for o in &f.outputs {
        let pc = sha256_file(Path::new(o.pc_path.as_ref().unwrap())).unwrap();
        let gd = sha256_file(Path::new(o.shull_science_path.as_ref().unwrap())).unwrap();
        assert_eq!(pc, gd);
    }
    // Nothing was filed twice.
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resources"), 2);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), 8);
    assert_eq!(
        count(
            &e,
            "SELECT COUNT(*) FROM shull_science_copies WHERE state='done'"
        ),
        8
    );
    assert_eq!(receipt(&dir)["state"], "filed");
}

#[test]
fn a_file_someone_else_puts_where_a_write_was_cut_off_is_not_replaced() {
    let e = env();
    let d = drive(&e);
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    CRASH_AT.with(|c| *c.borrow_mut() = Some("mid-drive"));
    assert!(file(&e, Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("power cut"));
    let (half, _) = scan(&d)
        .into_iter()
        .find(|(p, _)| !p.ends_with('/'))
        .expect("one cut-off copy");
    // Before Try again, someone saves their own document at that name.
    let at = d.join(half.replace('/', std::path::MAIN_SEPARATOR_STR));
    fs::write(&at, "Matt's own document, saved over the half-written one").unwrap();
    let before = scan(&d);
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "partly-filed", "{f:#?}");
    let hit = f
        .outputs
        .iter()
        .find(|o| !o.shull_science_verified)
        .unwrap();
    assert_eq!(hit.error.as_ref().unwrap().code, "name-taken");
    assert_eq!(
        fs::read_to_string(&at).unwrap(),
        "Matt's own document, saved over the half-written one"
    );
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
    assert_eq!(f.outputs.iter().filter(|o| o.status == "filed").count(), 7);
}

#[test]
fn a_cut_off_copy_is_the_start_of_the_bytes_possibly_followed_by_zeros() {
    let e = env();
    let src = e.d.path().join("src.bin");
    let dst = e.d.path().join("dst.bin");
    fs::write(&src, b"abcdefgh").unwrap();
    for (got, ours) in [
        (&b""[..], true),
        (b"abc", true),
        (b"abc\0\0\0", true),
        (b"abcdefgh", true),
        (b"abcdefghi", false),
        (b"abX", false),
        (b"abc\0x", false),
    ] {
        fs::write(&dst, got).unwrap();
        assert_eq!(super::cut_off_copy(&dst, &src), ours, "{got:?}");
    }
}

#[test]
fn variants_join_the_resource_and_companions_get_their_own_linked_id() {
    let e = env();
    let d = drive(&e);
    file_new(&e, &d);
    let (_, rev, res) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    let before = scan(&d);

    // Variant: a Modified student copy and key, inside the same resource.
    let mut v: Value = serde_json::from_str(TICKET_VARIANT).unwrap();
    v["resources"][0]["existing"] = json!({"resourceId": res, "revisionId": rev});
    let dir = job_with(&e, &v, "modified");
    assert_eq!(
        e.intake(&dir).state,
        "ready",
        "{:?}",
        e.intake(&dir).problems
    );
    let f = file(&e, Some(&d), &job_id(&v)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    let (_, _, vres) = current(&e, "P1.2 Practice Set - Acceleration Modified.docx");
    assert_eq!(vres, res, "a variant keeps the resource ID");
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resources"), 2);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 10);
    // The same variant again is refused, not doubled.
    let mut again = v.clone();
    again["jobId"] = json!("01M8VMFH508ZMW8AS7SPJT95AT");
    let dir2 = job_with(&e, &again, "modified again");
    assert_eq!(e.intake(&dir2).state, "ready");
    let f = file(&e, Some(&d), &job_id(&again)).unwrap();
    assert_eq!(f.state, "failed");
    assert_eq!(f.outputs[0].error.as_ref().unwrap().code, "name-taken");

    // Companion: a new resource, linked to the one it goes with.
    let mut c: Value = serde_json::from_str(TICKET_COMPANION).unwrap();
    c["resources"][0]["existing"] = json!({"resourceId": res, "revisionId": rev});
    c["resources"][0].as_object_mut().unwrap().remove("path");
    let dir = job_with(&e, &c, "companion");
    assert_eq!(
        e.intake(&dir).state,
        "ready",
        "{:?}",
        e.intake(&dir).problems
    );
    let f = file(&e, Some(&d), &job_id(&c)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    let (_, _, cres) = current(&e, "P1.4 Practice Set - Free Fall.docx");
    assert_ne!(cres, res);
    let (_, _, cres_key) = current(&e, "P1.4 Practice Set Key - Free Fall.docx");
    assert_eq!(cres_key, cres, "a companion's outputs share its one new ID");
    let link: (String, String) = e
        .db
        .conn
        .query_row(
            "SELECT from_resource_id, to_resource_id FROM resource_relationships WHERE kind='companion-of'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(link, (cres, res));
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
}

#[test]
fn the_drive_copy_follows_the_drive_folders_own_layout() {
    let e = env();
    let d = drive(&e);
    // In Drive, Physics Unit 1 is a legacy unit (it has a Homework folder); on the PC it's new. A
    // quiz shows the difference: practice sets go in their section in both layouts.
    let unit = d.join("Physics").join("Unit 01 - 1D Motion");
    fs::create_dir_all(unit.join("Homework")).unwrap();
    let before = scan(&d);
    let text = serde_json::to_string(&ticket())
        .unwrap()
        .replace("Practice Set", "Quiz")
        .replace("Practice_Set", "Quiz");
    let t: Value = serde_json::from_str(&text).unwrap();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    let o = &f.outputs[0];
    let pc = o.pc_path.as_ref().unwrap().replace('\\', "/");
    let gd = o.shull_science_path.as_ref().unwrap().replace('\\', "/");
    assert!(pc.contains("/Quiz/"), "{pc}");
    assert!(gd.contains("/Unit 01 - 1D Motion/P1.2 Quiz - "), "{gd}");
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
}

#[test]
fn a_layout_stop_in_drive_skips_only_the_drive_copy() {
    let e = env();
    let d = drive(&e);
    // A file in the Drive unit whose name the layout test can't read: WorkWork says stop and ask.
    let unit = d.join("Physics").join("Unit 01 - 1D Motion");
    fs::create_dir_all(&unit).unwrap();
    fs::write(unit.join("notes from 2019.txt"), "?").unwrap();
    let before = scan(&d);
    let (_, dir, f) = file_new(&e, &d);
    assert_eq!(f.state, "partly-filed");
    for o in &f.outputs {
        assert!(o.pc_verified && !o.shull_science_verified);
        assert_eq!(o.error.as_ref().unwrap().code, "layout-stop");
    }
    assert_eq!(receipt(&dir)["problems"][0]["code"], "layout-stop");
    assert_eq!(scan(&d), before, "nothing written to Drive");
}

#[test]
fn unsuccessful_generation_blocks_ready_and_direct_filing_even_with_all_outputs() {
    for outcome in ["failed", "cancelled"] {
        let e = env();
        let d = drive(&e);
        let before = scan(&d);
        let t = ticket();
        let dir = job(&e, &t, &names(&t), true);
        let path = dir.join("finished.json");
        let mut marker: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();

        // A previous Ready entry must be rechecked when the File button is pressed.
        assert_eq!(e.intake(&dir).state, "ready");
        marker["outcome"] = json!(outcome);
        marker["attempt"] = json!(2);
        marker["claudeExitCode"] = Value::Null;
        fs::write(&path, serde_json::to_vec(&marker).unwrap()).unwrap();
        assert!(file(&e, Some(&d), &job_id(&t)).is_err());
        assert_eq!(e.intake(&dir).state, "mismatch");
        let r = receipt(&dir);
        assert!(r["problems"][0]["message"]
            .as_str()
            .unwrap()
            .contains(outcome));
        assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
        assert_eq!(scan(&d), before);
        assert!(names(&t).iter().all(|n| dir.join(n).is_file()));

        marker["outcome"] = json!("completed");
        marker["attempt"] = json!(3);
        fs::write(&path, serde_json::to_vec(&marker).unwrap()).unwrap();
        assert_eq!(e.intake(&dir).state, "ready");
        assert_eq!(receipt(&dir)["problems"], json!([]));
    }
}

#[test]
fn only_a_teaching_profile_files_and_only_ready_jobs() {
    let e = env();
    let d = drive(&e);
    let t = ticket();
    let dir = job(&e, &t, &names(&t)[..3], true);
    assert_eq!(e.intake(&dir).state, "mismatch");
    assert!(file(&e, Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("isn't ready"));
    assert!(file_job(&e.ctx(false), Some(&d), &job_id(&t))
        .unwrap_err()
        .contains("teaching profile"));
    assert!(file(&e, Some(&d), "01M8VMA1C0KNM84VN03R9EER31")
        .unwrap_err()
        .contains("hasn't read"));
    // A ticket edited after it was read is refused.
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let mut edited = t.clone();
    edited["template"] = json!("other");
    fs::write(
        dir.join(TICKET),
        serde_json::to_vec_pretty(&edited).unwrap(),
    )
    .unwrap();
    assert!(file(&e, Some(&d), &job_id(&t)).is_err());
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
}

#[test]
fn shull_science_is_recognised_by_its_folders() {
    let e = env();
    let d = drive(&e);
    assert!(check_shull_science(&d, &e.pack).is_ok());
    let wrong = e.d.path().join("Elsewhere");
    fs::create_dir_all(wrong.join("Physics")).unwrap();
    let m = check_shull_science(&wrong, &e.pack).unwrap_err();
    assert!(
        m.contains("_Brand") && m.contains("Chemistry") && m.contains("Geology"),
        "{m}"
    );
    assert!(check_shull_science(&e.d.path().join("nope"), &e.pack)
        .unwrap_err()
        .contains("Drive for Desktop"));
    assert_eq!(shull_science(&e.db), None);
    set_shull_science(&e.db, Some(&d.to_string_lossy())).unwrap();
    assert_eq!(shull_science(&e.db), Some(d.to_string_lossy().to_string()));
    set_shull_science(&e.db, None).unwrap();
    assert_eq!(shull_science(&e.db), None);
}

#[test]
fn the_filed_badge_and_the_job_list_say_what_became_of_each_output() {
    let e = env();
    let d = drive(&e);
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    // Ready: every output line is listed, matched, nothing filed, no badge yet.
    let j = &list(&e.db).unwrap()[0];
    assert_eq!(
        (j.state.as_str(), j.lines.len(), j.matched),
        ("ready", 8, 8)
    );
    assert!(j
        .lines
        .iter()
        .all(|l| l.status == "matched" && !l.pc_verified));
    assert_eq!(j.lines[0].resource_line, "r1");
    assert_eq!(j.lines[0].sections, vec!["1.2".to_string()]);
    assert!(filed_badge(&e.db, Some(&d), "Physics/anything.docx")
        .unwrap()
        .is_none());

    // Drive missing: the PC copy is there, the badge says so and why not Drive.
    let gone = e.d.path().join("G").join(SHULL_SCIENCE);
    assert_eq!(
        file(&e, Some(&gone), &job_id(&t)).unwrap().state,
        "partly-filed"
    );
    let (rel, _, _) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    let b = filed_badge(&e.db, Some(&gone), &rel).unwrap().unwrap();
    assert_eq!((b.pc_verified, b.shull_science_verified), (true, false));
    assert_eq!(b.job_state, "partly-filed");
    assert_eq!(b.error.as_ref().unwrap().code, "drive-folder-missing");
    assert!(b.error.unwrap().retryable);
    assert!(b.filed_at.is_some() && b.shull_science_path.is_none());
    let j = &list(&e.db).unwrap()[0];
    assert!(j
        .lines
        .iter()
        .all(|l| l.pc_verified && !l.shull_science_verified && l.status == "failed"));

    // Try again: both copies, and the Drive path in the badge. Never "uploaded": File Butler can't see that.
    assert_eq!(file(&e, Some(&d), &job_id(&t)).unwrap().state, "filed");
    let b = filed_badge(&e.db, Some(&d), &rel).unwrap().unwrap();
    assert_eq!((b.pc_verified, b.shull_science_verified), (true, true));
    assert_eq!(
        (b.job_state.as_str(), b.upload.as_str()),
        ("filed", "in-drive-folder")
    );
    assert!(b.error.is_none());
    let gd = PathBuf::from(b.shull_science_path.unwrap());
    assert_eq!(
        sha256_file(&gd).unwrap(),
        sha256_file(&e.lib.resolve(&rel).unwrap()).unwrap()
    );
    let j = &list(&e.db).unwrap()[0];
    assert!(j
        .lines
        .iter()
        .all(|l| l.status == "filed" && l.shull_science_verified && l.error.is_none()));
    assert!(j.finished_at.is_some());
}

#[test]
fn replace_the_older_copy_keeps_it_in_history_and_files_the_new_one_only_when_asked_exactly() {
    let e = env();
    let d = drive(&e);
    let t = ticket();
    let res = &serde_json::from_value::<Ticket>(t.clone()).unwrap();
    let dl = Library::new(&d).unwrap();
    let name = "P1.2 Practice Set - Acceleration.docx";
    let mut c = classify(
        &FileFacts {
            file_name: name.into(),
            folder_course_hint: Some("physics".into()),
            ..Default::default()
        },
        &e.pack,
        classify::Thresholds::default(),
    );
    c.course = Some("physics".into());
    c.scope = Some(res.resources[0].scope.clone());
    let Route::Place(p) = routing::route(&dl, &e.pack, &c, name) else {
        panic!("no place")
    };
    let folder = dl.resolve(&p.folder).unwrap();
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join(name), "the Dec 1 copy").unwrap();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let id = job_id(&t);

    assert_eq!(file(&e, Some(&d), &id).unwrap().state, "partly-filed");
    let rc = receipt(&dir);
    let out = rc["outputs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["error"]["code"] == "name-taken")
        .unwrap()
        .clone();
    let taken = &out["error"]["taken"];
    let (line, path, sha) = (
        out["line"].as_str().unwrap(),
        taken["path"].as_str().unwrap(),
        taken["sha256"].as_str().unwrap(),
    );
    assert!(path.ends_with(name) && !path.contains('\\'), "{path}");

    // A go-ahead for other bytes than the file now there replaces nothing.
    let wrong = vec![Replace {
        line: line.into(),
        path: path.into(),
        sha256: "0".repeat(64),
    }];
    assert_eq!(
        file_job_replacing(&e.ctx(true), Some(&d), &id, wrong)
            .unwrap()
            .state,
        "partly-filed"
    );
    assert_eq!(
        fs::read_to_string(folder.join(name)).unwrap(),
        "the Dec 1 copy"
    );

    let ok = vec![Replace {
        line: line.into(),
        path: path.into(),
        sha256: sha.into(),
    }];
    assert_eq!(
        file_job_replacing(&e.ctx(true), Some(&d), &id, ok)
            .unwrap()
            .state,
        "filed"
    );
    assert_ne!(
        fs::read_to_string(folder.join(name)).unwrap(),
        "the Dec 1 copy"
    );
    // The older bytes live on as a revision in File Butler's store.
    let old_sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(b"the Dec 1 copy"));
    assert_eq!(old_sha, sha);
    let kept = walkdir_has_sha(e.d.path(), &old_sha);
    assert!(kept, "the older copy wasn't kept anywhere");
    assert_eq!(receipt(&dir)["state"], "filed");
}

fn walkdir_has_sha(root: &Path, sha: &str) -> bool {
    let Ok(rd) = fs::read_dir(root) else {
        return false;
    };
    rd.flatten().any(|en| {
        let p = en.path();
        if p.is_dir() {
            walkdir_has_sha(&p, sha)
        } else {
            fs::read(&p)
                .map(|b| hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&b)) == sha)
                .unwrap_or(false)
        }
    })
}

#[test]
fn an_exam_is_filed_in_its_year_folder_under_exams_on_the_pc_and_in_shull_science() {
    let e = env();
    let d = drive(&e);
    // SHULL Science already has an exams folder in its own letter case: it's reused, not doubled.
    fs::create_dir_all(d.join("Chemistry").join("exams")).unwrap();
    let before = scan(&d);
    let t: Value = serde_json::from_str(TICKET_EXAM).unwrap();
    let dir = job_with(&e, &t, "midterm");
    let i = e.intake(&dir);
    assert_eq!(i.state, "ready", "{:?}", i.problems);
    let f = file(&e, Some(&d), &job_id(&t)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(f.outputs.len(), 4);
    for o in &f.outputs {
        let pc = o.pc_path.as_ref().unwrap().replace('\\', "/");
        let gd = o.shull_science_path.as_ref().unwrap().replace('\\', "/");
        assert!(
            pc.contains("/Library/Chemistry/Exams/2026-27 Midterm/"),
            "{pc}"
        );
        assert!(gd.contains("Chemistry/exams/2026-27 Midterm/"), "{gd}");
        assert!(d
            .join("Chemistry/exams/2026-27 Midterm")
            .join(pc.rsplit('/').next().unwrap())
            .is_file());
    }
    assert!(!d.join("Chemistry/Exams").exists() || d.join("Chemistry/exams").exists());
    assert!(nothing_lost(&before, &scan(&d)).is_empty());
    // The library index lists the exam by its exam scope, which Content Factory reads to revise it,
    // and passes its own check (File Butler 0.8.3 showed "invalid library index" after an exam).
    let idx: Value =
        serde_json::from_slice(&fs::read(e.outbox.join(LIBRARY_INDEX)).unwrap()).unwrap();
    let errs = schema_errors(library_index_validator(), &idx);
    assert!(errs.is_empty(), "{errs:?}\n{idx:#}");
    let exam = &idx["resources"][0];
    assert_eq!(exam["scope"], "midterm");
    assert_eq!(exam["unit"], Value::Null);
    assert_eq!(exam["sections"], json!([]));
    assert_eq!(exam["course"], "chemistry");
    assert!(check_library_index(&e.outbox, e.lib.root()).is_ok());

    // The written test: its names say Written, and it files beside the multiple-choice one.
    let mut w = t.clone();
    w["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER32");
    w["exam"]["test"] = json!({"format": "written", "count": 3, "difficulty": 3, "versions": 1});
    for o in w["resources"][0]["outputs"].as_array_mut().unwrap() {
        let n = o["expectedName"]
            .as_str()
            .unwrap()
            .replace("Units 1-4", "Units 1-4 Written");
        o["expectedName"] = json!(n);
        o["differentiation"] = json!("Written");
    }
    let dir = job_with(&e, &w, "written");
    let i = e.intake(&dir);
    assert_eq!(i.state, "ready", "{:?}", i.problems);
    let f = file(&e, Some(&d), &job_id(&w)).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    assert!(d
        .join("Chemistry/exams/2026-27 Midterm/C Midterm Test A Key - Units 1-4 Written.pdf")
        .is_file());
}

#[test]
fn an_exam_ticket_is_checked_against_its_units_and_names() {
    let e = env();
    let base: Value = serde_json::from_str(TICKET_EXAM).unwrap();
    let refused = |t: Value, why: &str| {
        let dir = job_with(&e, &t, "x");
        let i = e.intake(&dir);
        assert_ne!(i.state, "ready", "{why}");
        assert!(
            i.problems.iter().any(|p| p.message.contains(why)),
            "{why}: {:?}",
            i.problems
        );
    };
    let mut t = base.clone();
    t["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER33");
    t["resources"][0]["sections"] = json!(["1.1", "5.1"]);
    refused(t, "which this exam doesn't cover");

    let mut t = base.clone();
    t["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER34");
    t["exam"]["units"] = json!([1, 2, 3]);
    t["resources"][0]["sections"] = json!(["1.1"]);
    refused(t, "the name isn't for this midterm");

    let mut t = base.clone();
    t["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER35");
    t["resources"][0]["outputs"][0]["differentiation"] = json!("Written");
    refused(t, "doesn't say Written");

    let mut t = base.clone();
    t["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER36");
    t["exam"]["scope"] = json!("final");
    refused(t, "the ticket's exam is a final");
}

#[test]
fn progress_follows_verification_and_resumes_from_the_saved_pc_copies() {
    use std::cell::RefCell;
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let steps = RefCell::new(Vec::new());
    let observe = |counts| steps.borrow_mut().push(counts);
    let id = job_id(&t);
    let partial = file_job_observed(&e.ctx(true), None, &id, vec![], &observe).unwrap();
    assert_eq!(partial.state, "partly-filed");
    let first = steps.take();
    assert_eq!(first.first(), Some(&[8, 0, 0]));
    assert_eq!(first.last(), Some(&[8, 8, 0]));
    assert!(first.iter().all(|s| s[2] == 0));
    let d = drive(&e);
    let retry = file_job_observed(&e.ctx(true), Some(&d), &id, vec![], &observe).unwrap();
    assert_eq!(retry.state, "filed");
    let second = steps.take();
    assert_eq!(second.first(), Some(&[8, 8, 0]));
    assert!(second.contains(&[8, 8, 1]));
    assert_eq!(second.last(), Some(&[8, 8, 8]));
}

#[test]
fn staging_a_duplicate_preserves_existing_files_and_other_jobs() {
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("job.pdf");
    let dst = dir.path().join("ready.pdf");
    let other = dir.path().join("ready.pdf.butler-tmp");
    fs::write(&other, b"another job").unwrap();
    fs::write(&src, b"first").unwrap();
    let sha = sha256_file(&src).unwrap();
    assert!(copy_no_clobber(&src, &dst, &sha).is_ok());
    fs::write(&src, b"second").unwrap();
    let sha = sha256_file(&src).unwrap();
    assert!(matches!(copy_no_clobber(&src, &dst, &sha), Err(CopyFail::Taken)));
    assert_eq!(fs::read(dst).unwrap(), b"first");
    assert_eq!(fs::read(other).unwrap(), b"another job");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
}

#[test]
fn pc_replace_is_explicit_scoped_retryable_and_restorable() {
    let e = env();
    let d = drive(&e);
    let (mut t, _, _) = file_new(&e, &d);
    let name = "P1.2 Practice Set - Acceleration.docx";
    let (rel, old, _) = current(&e, name);
    let pc = e.lib.resolve(&rel).unwrap();
    let before = fs::read(&pc).unwrap();
    t["jobId"] = json!(ulid::Ulid::new().to_string());
    let id = job_id(&t);
    let dir = job_with(&e, &t, "regenerated");
    assert_eq!(e.intake(&dir).state, "ready");
    assert_eq!(file(&e, Some(&d), &id).unwrap().state, "failed");
    let conflicts = || {
        receipt(&dir)["outputs"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|o| {
                let a = &o["error"]["taken"];
                Some(Replace {
                    line: o["line"].as_str()?.into(),
                    path: a["path"].as_str()?.into(),
                    sha256: a["sha256"].as_str()?.into(),
                })
            })
            .collect::<Vec<_>>()
    };
    let all = conflicts();
    assert_eq!(all.len(), 8);
    let approved = all
        .iter()
        .find(|x| x.path == format!("pc:{rel}"))
        .unwrap()
        .clone();
    let mut wrong = approved.clone();
    wrong.path = rel.clone();
    file_job_replacing(&e.ctx(true), Some(&d), &id, vec![wrong]).unwrap();
    assert_eq!(fs::read(&pc).unwrap(), before);
    fs::write(&pc, "later manual edit").unwrap();
    file_job_replacing(&e.ctx(true), Some(&d), &id, vec![approved]).unwrap();
    assert_eq!(fs::read_to_string(&pc).unwrap(), "later manual edit");
    let one = conflicts()
        .into_iter()
        .find(|x| x.path == format!("pc:{rel}"))
        .unwrap();
    assert_eq!(
        file_job_replacing(&e.ctx(true), Some(&d), &id, vec![one])
            .unwrap()
            .state,
        "partly-filed"
    );
    assert_eq!(conflicts().len(), 7);
    assert_eq!(fs::read(&pc).unwrap(), fs::read(dir.join(name)).unwrap());
    assert_eq!(
        file_job_replacing(&e.ctx(true), Some(&d), &id, conflicts())
            .unwrap()
            .state,
        "filed"
    );
    let r = Revs {
        db: &e.db,
        lib: &e.lib,
        pack: Some(&e.pack),
        release: &crate::txn::RecycleBin,
    };
    resources::restore(&r, &old, false).unwrap();
    assert_eq!(fs::read(&pc).unwrap(), before);
}
