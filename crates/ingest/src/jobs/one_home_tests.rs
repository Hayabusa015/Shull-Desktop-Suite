//! One home (ADR-0029): the library is SHULL Science in Google Drive. A document is saved there
//! once, and every PC that opens the folder has it.

use super::super::tests::{env, receipt, ticket, Env};
use super::tests::{current, drive, file_new, job_id, job_with, nothing_lost, revision_ticket, scan};
use super::*;
use crate::drive_save;
use crate::txn::RecycleBin;
use file_registry::open_profile_db;

fn one_home() -> (Env, PathBuf) {
    let mut e = env();
    let d = drive(&e);
    e.lib = library(&e, &d, "own");
    (e, d)
}

fn library(e: &Env, drive: &Path, own: &str) -> Library {
    Library::in_drive(drive, e.d.path().join(own))
        .unwrap()
        .with_courses(e.pack.courses.values().map(|c| (c.name.clone(), c.slug.clone())))
}

fn save(e: &Env, id: &str) -> Filing {
    file_job(&e.ctx(true), None, id).unwrap()
}

fn sweep(e: &Env) -> resources::SweepStats {
    resources::sweep(&revs(e)).unwrap()
}
fn revs(e: &Env) -> Revs<'_> {
    Revs { db: &e.db, lib: &e.lib, pack: Some(&e.pack), release: &RecycleBin }
}

fn docs(e: &Env, sql: &str) -> i64 {
    e.db.conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn a_document_is_saved_once_in_shull_science() {
    let (e, d) = one_home();
    let (_, dir, f) = file_new(&e, &d);
    assert_eq!(f.state, "filed", "{f:#?}");
    let there = scan(&d);
    let files: Vec<&String> = there.keys().filter(|k| !k.ends_with('/')).collect();
    assert_eq!(files.len(), 8, "eight documents, one copy of each, nothing else: {files:#?}");
    assert!(!there.keys().any(|k| k.contains(".butler")), "{:?}", there.keys());
    for o in &f.outputs {
        assert_eq!(o.pc_path, o.shull_science_path);
        let made = dir.join(o.file.as_ref().unwrap());
        assert_eq!(
            fs::read(o.shull_science_path.as_ref().unwrap()).unwrap(),
            fs::read(made).unwrap(),
            "saved exactly as it was reviewed"
        );
    }
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "filed");
    assert_eq!(rc["outputs"][0]["filed"]["shullScience"]["verified"], true);
    // No second copy of anything on this PC either.
    assert!(scan(&e.lib.own_dir()).keys().all(|k| k.ends_with('/')));
    // The library check agrees, and Content Factory's list has them.
    let s = sweep(&e);
    assert_eq!((s.adopted, s.in_place, s.missing, s.moved), (0, 0, 0, 0));
    let idx: serde_json::Value =
        serde_json::from_slice(&fs::read(e.outbox.join(LIBRARY_INDEX)).unwrap()).unwrap();
    assert_eq!(idx["resources"].as_array().unwrap().len(), 2);
}

#[test]
fn a_revision_is_written_into_the_same_document_and_the_older_one_is_kept() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let before = scan(&d);
    let t = revision_ticket(&e);
    let dir = job_with(&e, &t, "second version");
    e.intake(&dir);
    let f = save(&e, &job_id(&t));
    assert_eq!(f.state, "filed", "{f:#?}");
    let changed = nothing_lost(&before, &scan(&d));
    assert_eq!(changed.len(), 2, "{changed:?}");
    // The replaced version can be put back from this PC.
    let (rel, _, _) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    let old: String = e
        .db
        .conn
        .query_row(
            "SELECT r.id FROM revisions r JOIN resource_files f ON f.id=r.resource_file_id WHERE f.current_path=?1 AND r.state='archived'",
            [&rel],
            |r| r.get(0),
        )
        .unwrap();
    resources::restore(&revs(&e), &old, true).unwrap();
    assert_eq!(scan(&d)[&rel], before[&rel]);
}

#[test]
fn making_the_same_document_again_asks_once_then_replaces_it() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let before = scan(&d);
    let mut t = ticket();
    t["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
    let dir = job_with(&e, &t, "made again");
    e.intake(&dir);
    let f = save(&e, &job_id(&t));
    assert_eq!(f.state, "failed");
    let replace: Vec<Replace> = f
        .outputs
        .iter()
        .map(|o| {
            let x = o.error.as_ref().unwrap();
            assert_eq!(x.code, "name-taken");
            assert!(x.message.starts_with("SHULL Science/"), "{}", x.message);
            let k = x.taken.clone().unwrap();
            Replace { line: o.line.clone(), path: k.path, sha256: k.sha256 }
        })
        .collect();
    assert_eq!(scan(&d), before);
    let f = file_job_replacing(&e.ctx(true), None, &job_id(&t), replace).unwrap();
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(nothing_lost(&before, &scan(&d)).len(), 8);
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 8, "no second set of documents");
}

#[test]
fn a_document_taken_out_and_made_again_goes_back() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let (rel, _, _) = current(&e, "P1.2 Practice Set - Acceleration.docx");
    fs::remove_file(d.join(&rel)).unwrap();
    sweep(&e);
    let mut t = ticket();
    t["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
    let dir = job_with(&e, &t, "made again");
    e.intake(&dir);
    let f = save(&e, &job_id(&t));
    let o = f.outputs.iter().find(|o| o.shull_science_verified).expect("the missing one is saved");
    assert!(o.shull_science_path.as_ref().unwrap().ends_with("P1.2 Practice Set - Acceleration.docx"));
    assert!(d.join(&rel).is_file());
}

#[test]
fn with_drive_closed_nothing_is_lost_or_made_and_the_save_finishes_when_it_opens() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let t = revision_ticket(&e);
    let dir = job_with(&e, &t, "second version");
    e.intake(&dir);
    let away = d.with_file_name("closed");
    fs::rename(&d, &away).unwrap();
    // The library check doesn't take the documents for gone.
    let s = sweep(&e);
    assert_eq!((s.missing, s.adopted), (0, 0));
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM library_files"), 8);
    let f = save(&e, &job_id(&t));
    assert_eq!(f.state, "failed");
    let x = f.outputs[0].error.as_ref().unwrap();
    assert_eq!((x.code.as_str(), x.retryable), ("drive-folder-missing", true));
    assert!(x.message.contains("saves it by itself"), "{}", x.message);
    assert!(!d.exists(), "a stand-in folder is never made");
    assert!(file_waiting(&e.ctx(true)).is_empty());
    // Google Drive opens.
    fs::rename(&away, &d).unwrap();
    let done = file_waiting(&e.ctx(true));
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].state, "filed", "{done:#?}");
    assert!(file_waiting(&e.ctx(true)).is_empty());
}

#[test]
fn a_save_cut_off_half_way_is_whole_after_try_again_or_the_next_check() {
    for again in [true, false] {
        let (e, d) = one_home();
        let t = ticket();
        let dir = job_with(&e, &t, "x");
        e.intake(&dir);
        drive_save::cut::next();
        let f = save(&e, &job_id(&t));
        assert_eq!(f.state, "partly-filed");
        let bad = f.outputs.iter().find(|o| o.error.is_some()).unwrap();
        assert!(bad.error.as_ref().unwrap().message.contains("finishes it by itself"));
        if !again {
            sweep(&e);
        }
        let f = save(&e, &job_id(&t));
        assert_eq!(f.state, "filed", "{f:#?}");
        for o in &f.outputs {
            assert_eq!(
                fs::read(o.shull_science_path.as_ref().unwrap()).unwrap(),
                fs::read(dir.join(o.file.as_ref().unwrap())).unwrap()
            );
        }
        assert_eq!(scan(&d).keys().filter(|k| !k.ends_with('/')).count(), 8);
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    }
}

#[test]
fn both_pcs_have_the_same_documents_because_there_is_one_folder() {
    let (work, d) = one_home();
    file_new(&work, &d);
    // The home PC opens the same folder, with its own settings and database.
    let mut home = env();
    home.db = open_profile_db(&home.d.path().join("home.db")).unwrap();
    home.db.seed_from_rule_pack(&home.pack).unwrap();
    home.lib = library(&home, &d, "own");
    assert_eq!(sweep(&home).adopted, 8);
    let ids = |e: &Env| -> Vec<(String, String, String)> {
        e.db.conn
            .prepare("SELECT f.current_path, f.id, f.current_revision_id FROM resource_files f ORDER BY 1")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    assert_eq!(ids(&work), ids(&home), "the same documents, under the same ids");
    // Home revises one: work has it at its next check, as a new version of the same document.
    let t = revision_ticket(&home);
    let dir = job_with(&home, &t, "revised at home");
    home.intake(&dir);
    assert_eq!(save(&home, &job_id(&t)).state, "filed");
    let s = sweep(&work);
    assert_eq!((s.in_place, s.adopted, s.missing), (2, 0, 0));
    assert_eq!(ids(&work), ids(&home));
    // Work had a revision under way from the older version: it is refused, not laid over home's.
    let mut stale = t.clone();
    stale["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
    let dir = job_with(&work, &stale, "from the older one");
    work.intake(&dir);
    let before = scan(&d);
    let f = save(&work, &job_id(&stale));
    assert_eq!(f.outputs[0].error.as_ref().unwrap().code, "revision-conflict");
    assert_eq!(scan(&d), before);
}
