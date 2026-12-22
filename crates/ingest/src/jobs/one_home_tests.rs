//! One home (ADR-0029): the library is SHULL Science in Google Drive. A document is saved there
//! once, and every PC that opens the folder has it.

use super::super::request;
use super::super::tests::{env, names, receipt, ticket, Env};
use super::tests::{current, drive, file_new, job_id, job_with, nothing_lost, revision_ticket, scan};
use super::*;
use crate::drive_save;
use crate::txn::RecycleBin;
use file_registry::open_profile_db;
use serde_json::{json, Value};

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

fn waiting(e: &Env) -> Vec<Filing> {
    file_waiting(&e.ctx(true), || None, |_| true)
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
    let idx: Value =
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

/// A new PC signs in to Google Drive and the first save comes before the unit folder is shown: it
/// waits, goes on by itself, and the unit is never there twice.
#[test]
fn a_save_waits_while_google_drive_is_still_loading_its_folders() {
    let (e, d) = one_home();
    let t = ticket();
    let dir = job_with(&e, &t, "first version");
    e.intake(&dir);
    let unit = d.join("Physics/Unit 01 - Motion");
    drive_save::settle::meanwhile({
        let unit = unit.clone();
        move || fs::create_dir_all(unit).unwrap()
    });
    let f = save(&e, &job_id(&t));
    let first = f.outputs[0].error.as_ref().unwrap();
    assert_eq!(first.code, "drive-folder-missing");
    assert!(first.message.contains("saves it by itself"), "{}", first.message);
    assert!(f.settled(), "nothing for Matt to do");
    for f in waiting(&e) {
        assert_eq!(f.state, "filed", "{f:#?}");
    }
    let units: Vec<String> = fs::read_dir(d.join("Physics"))
        .unwrap()
        .flatten()
        .map(|f| f.file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with("Unit 01"))
        .collect();
    assert_eq!(units, ["Unit 01 - Motion"]);
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    assert_eq!(receipt(&dir)["state"], "filed");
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
    assert!(waiting(&e).is_empty());
    // Google Drive opens.
    fs::rename(&away, &d).unwrap();
    let done = waiting(&e);
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].state, "filed", "{done:#?}");
    assert!(waiting(&e).is_empty());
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

/// The home PC opens the same folder, with its own settings and database.
fn home_pc(d: &Path) -> Env {
    let mut home = env();
    home.db = open_profile_db(&home.d.path().join("home.db")).unwrap();
    home.db.seed_from_rule_pack(&home.pack).unwrap();
    home.lib = library(&home, d, "own");
    assert_eq!(sweep(&home).adopted, 8);
    home
}

/// Every document: where it is, which it is and its current version.
fn ids(e: &Env) -> Vec<(String, String, String)> {
    e.db.conn
        .prepare("SELECT f.current_path, f.id, f.current_revision_id FROM resource_files f ORDER BY 1")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// What Content Factory leaves for a revision: the job, and copies of what it started from.
fn revision_job(e: &Env, d: &Path, text: &str) -> (Value, PathBuf) {
    let t = revision_ticket(e);
    let dir = job_with(e, &t, text);
    fs::create_dir_all(dir.join(STARTED_FROM)).unwrap();
    for n in names(&t) {
        let (rel, _, _) = current(e, &n);
        fs::copy(d.join(rel), dir.join(STARTED_FROM).join(n)).unwrap();
    }
    e.intake(&dir);
    (t, dir)
}

const STUDENT: &str = "P1.2 Practice Set - Acceleration.docx";
const KEY: &str = "P1.2 Practice Set Key - Acceleration.docx";

#[test]
fn an_interrupted_save_goes_on_by_itself() {
    for in_drive in [false, true] {
        let mut e = env();
        let d = drive(&e);
        if in_drive {
            e.lib = library(&e, &d, "own");
        }
        let t = ticket();
        let dir = job_with(&e, &t, "x");
        e.intake(&dir);
        CRASH_AT.with(|c| *c.borrow_mut() = Some("after-pc"));
        assert!(file_job(&e.ctx(true), Some(&d), &job_id(&t)).is_err());
        assert_eq!(receipt(&dir)["state"], "filing", "what Fenix shows as Saving");
        let go_on = || file_waiting(&e.ctx(true), || Some(d.clone()), |_| true);
        // Not while it really is being saved, and not before its next try is due.
        let busy = Claim::take(&format!("{}|{}", e.db.path.display(), job_id(&t))).unwrap();
        assert!(go_on().is_empty());
        drop(busy);
        assert!(file_waiting(&e.ctx(true), || Some(d.clone()), |_| false).is_empty());
        let done = go_on();
        assert_eq!(done.len(), 1);
        assert_eq!(done[0].state, "filed", "in Drive: {in_drive} {done:#?}");
        assert_eq!(receipt(&dir)["state"], "filed");
        assert_eq!(scan(&d).keys().filter(|k| !k.ends_with('/')).count(), 8);
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 8);
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM revisions"), 8);
        assert!(go_on().is_empty());
    }
}

/// File Butler killed between any two steps of a save (Windows restarts, the power goes): the press
/// is never lost, and Fenix is never left with a receipt that says Saving.
#[test]
fn killed_at_any_step_a_save_is_finished_at_the_next_start() {
    for at in ["before it saves", "as it starts to save", "as it finishes"] {
        let (e, d) = one_home();
        let t = ticket();
        let dir = job_with(&e, &t, "x");
        e.intake(&dir);
        press_save(&dir, "01M8VMB000000000000000000A");
        CRASH_AT.with(|c| *c.borrow_mut() = Some(at));
        let act = || request::act(&e.ctx(true), &dir, || None);
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(act)).is_err(), "{at}");
        // The next start: what was cut off goes on, and the outbox is read.
        waiting(&e);
        intake(&e.ctx(true), &dir).unwrap();
        act().unwrap();
        let rc = receipt(&dir);
        assert_eq!((rc["state"].as_str(), rc["fileRequestId"].as_str()), (Some("filed"), Some("01M8VMB000000000000000000A")), "killed {at}: {rc:#}");
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM generation_jobs WHERE state='filed'"), 1, "killed {at}");
        assert_eq!(scan(&d).keys().filter(|k| !k.ends_with('/')).count(), 8, "killed {at}");
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM revisions"), 8, "killed {at}");
    }
}

/// Fenix's Save button.
fn press_save(dir: &Path, request_id: &str) {
    let job = fs::read(dir.join(TICKET)).unwrap();
    let t: Value = serde_json::from_slice(&job).unwrap();
    let r = json!({"schema": "shull.generation/1", "kind": "file-request", "jobId": job_id(&t),
        "ticketSha256": hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&job)), "requestId": request_id,
        "requestedAt": "2026-12-22T15:00:00Z", "requestedBy": {"app": "content-factory", "version": "0.4.0"}});
    fs::write(dir.join(".file-request.json.tmp"), serde_json::to_vec(&r).unwrap()).unwrap();
    fs::rename(dir.join(".file-request.json.tmp"), dir.join(FILE_REQUEST)).unwrap();
}

#[test]
fn a_save_google_drive_cut_off_is_finished_without_a_press() {
    let (e, d) = one_home();
    let t = ticket();
    let dir = job_with(&e, &t, "x");
    e.intake(&dir);
    drive_save::cut::next();
    let f = save(&e, &job_id(&t));
    assert_eq!(f.state, "partly-filed");
    assert!(f.settled(), "nothing for Matt to do: {f:#?}");
    let done = waiting(&e);
    assert_eq!((done.len(), done[0].state.as_str()), (1, "filed"), "{done:#?}");
    for o in &done[0].outputs {
        assert_eq!(
            fs::read(o.shull_science_path.as_ref().unwrap()).unwrap(),
            fs::read(dir.join(o.file.as_ref().unwrap())).unwrap()
        );
    }
    assert_eq!(scan(&d).keys().filter(|k| !k.ends_with('/')).count(), 8);
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM revisions"), 8);
}

/// The library check or the backup held File Butler's records for longer than a save waits for them.
#[test]
fn a_save_that_found_file_butler_busy_goes_on_by_itself() {
    let x = err("other", "database is locked", false);
    assert_eq!((x.code.as_str(), x.retryable), (BUSY, true));
    assert!(!x.message.contains("database"), "{}", x.message);
    let (e, d) = one_home();
    let t = ticket();
    let dir = job_with(&e, &t, "x");
    e.intake(&dir);
    save(&e, &job_id(&t));
    // Its last document was saved in SHULL Science but not recorded.
    let of = "(SELECT id FROM resource_files ORDER BY id DESC LIMIT 1)";
    let row: String = e.db.conn.query_row(&format!("SELECT current_path FROM resource_files WHERE id={of}"), [], |r| r.get(0)).unwrap();
    let name = row.rsplit('/').next().unwrap();
    e.db.conn.execute_batch(&format!("PRAGMA foreign_keys=OFF; DELETE FROM revisions WHERE resource_file_id={of}; DELETE FROM resource_files WHERE id={of}; PRAGMA foreign_keys=ON")).unwrap();
    e.db.conn.execute("UPDATE generation_jobs SET state='partly-filed'", []).unwrap();
    let n = e.db.conn.execute(
        "UPDATE generation_job_files SET status='failed', pc_path=NULL, pc_verified=0, filed_at=NULL, revision_id=NULL, error_json=?1 WHERE file_name=?2",
        params![serde_json::to_string(&x).unwrap(), name],
    ).unwrap();
    assert_eq!(n, 1);
    let done = waiting(&e);
    assert_eq!((done.len(), done[0].state.as_str()), (1, "filed"), "{done:#?}");
    assert_eq!(receipt(&dir)["state"], "filed");
    assert_eq!(scan(&d).keys().filter(|k| !k.ends_with('/')).count(), 8);
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 8);
}

/// Drive is open but shows its folders one by one as it loads them.
#[test]
fn a_save_waits_for_the_course_folders_to_load() {
    let (e, d) = one_home();
    let t = ticket();
    let dir = job_with(&e, &t, "x");
    e.intake(&dir);
    let (physics, away) = (d.join("Physics"), d.with_file_name("not loaded"));
    fs::rename(&physics, &away).unwrap();
    let f = save(&e, &job_id(&t));
    assert_eq!(f.state, "failed");
    assert!(f.settled(), "{f:#?}");
    assert!(f.outputs[0].error.as_ref().unwrap().message.contains("Physics folder"), "{f:#?}");
    assert!(waiting(&e).is_empty());
    assert!(!physics.exists(), "a second Physics folder is never made");
    fs::rename(&away, &physics).unwrap();
    assert_eq!(waiting(&e)[0].state, "filed");
}

#[test]
fn matts_go_ahead_to_replace_is_kept_while_the_save_waits_for_drive() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let mut t = ticket();
    t["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
    let dir = job_with(&e, &t, "made again");
    e.intake(&dir);
    let f = save(&e, &job_id(&t));
    let replace: Vec<Value> = f
        .outputs
        .iter()
        .map(|o| {
            let k = o.error.as_ref().unwrap().taken.clone().unwrap();
            json!({"line": o.line, "path": k.path, "sha256": k.sha256})
        })
        .collect();
    let ticket_sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(fs::read(dir.join(TICKET)).unwrap()));
    let ask = |id: &str| {
        let r = json!({"schema": "shull.generation/1", "kind": "file-request", "jobId": job_id(&t),
            "ticketSha256": ticket_sha, "requestId": id, "requestedAt": "2026-12-20T15:00:00Z",
            "requestedBy": {"app": "content-factory", "version": "0.4.0"}, "replace": replace});
        fs::write(dir.join("file-request.json"), serde_json::to_vec(&r).unwrap()).unwrap();
    };
    let away = d.with_file_name("closed");
    fs::rename(&d, &away).unwrap();
    ask("01M8VMB000000000000000000A");
    let a = request::act(&e.ctx(true), &dir, || None).unwrap();
    assert!(matches!(a, Some(request::Answer::Filed { ref state, .. }) if state == "failed"), "{a:?}");
    fs::rename(&away, &d).unwrap();
    let before = scan(&d);
    let done = waiting(&e);
    assert_eq!(done[0].state, "filed", "{done:#?}");
    assert_eq!(nothing_lost(&before, &scan(&d)).len(), 8);
    // A request File Butler hasn't acted on is never taken for a go-ahead.
    ask("01M8VMB000000000000000000B");
    assert!(request::approved(&e.ctx(true), &job_id(&t)).is_empty());
}

#[test]
fn a_revision_goes_into_the_document_where_the_other_pc_moved_it() {
    let (work, d) = one_home();
    file_new(&work, &d);
    let (t, _) = revision_job(&work, &d, "second version");
    let (rel, _, _) = current(&work, STUDENT);
    let moved = d.join("Physics/Handouts").join(STUDENT);
    fs::create_dir_all(moved.parent().unwrap()).unwrap();
    fs::rename(d.join(&rel), &moved).unwrap();
    let f = save(&work, &job_id(&t));
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(fs::read_to_string(&moved).unwrap(), format!("second version: {STUDENT}"));
    assert!(!d.join(&rel).exists(), "no second copy at the old place");
    assert_eq!(docs(&work, "SELECT COUNT(*) FROM resource_files"), 8);
    // A document taken out of the library goes back where it was.
    let (t, _) = {
        let mut t = revision_ticket(&work);
        t["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
        let dir = job_with(&work, &t, "third version");
        work.intake(&dir);
        (t, dir)
    };
    fs::remove_file(&moved).unwrap();
    let f = save(&work, &job_id(&t));
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(fs::read_to_string(&moved).unwrap(), format!("third version: {STUDENT}"));
}

#[test]
fn an_edit_made_on_the_other_pc_is_only_saved_over_when_matt_says_so() {
    for edited in [STUDENT, KEY] {
        let (work, d) = one_home();
        file_new(&work, &d);
        let (t, _) = revision_job(&work, &d, "second version");
        // A minute ago, at home. File Butler here hasn't looked since.
        let (rel, _, _) = current(&work, edited);
        fs::write(d.join(&rel), "corrected at home").unwrap();
        let before = scan(&d);
        let f = save(&work, &job_id(&t));
        assert_eq!(f.state, "failed", "{f:#?}");
        assert!(f.outputs.iter().all(|o| o.error.as_ref().unwrap().code == "revision-conflict"));
        assert_eq!(scan(&d), before, "nothing is saved over it, or half of it");
        assert!(waiting(&work).is_empty(), "and it isn't tried again by itself");
        let replace: Vec<Replace> = f
            .outputs
            .iter()
            .filter_map(|o| {
                let k = o.error.as_ref()?.taken.clone()?;
                assert_eq!((k.path.as_str(), o.file.as_deref()), (rel.as_str(), Some(edited)));
                Some(Replace { line: o.line.clone(), path: k.path, sha256: k.sha256 })
            })
            .collect();
        assert_eq!(replace.len(), 1);
        // Edited again before Matt pressed Replace: that isn't the document Matt saw.
        fs::write(d.join(&rel), "corrected at home, twice").unwrap();
        let again = file_job_replacing(&work.ctx(true), None, &job_id(&t), replace).unwrap();
        assert_eq!(again.state, "failed");
        assert_eq!(fs::read_to_string(d.join(&rel)).unwrap(), "corrected at home, twice");
        let replace = again
            .outputs
            .iter()
            .filter_map(|o| Some((o.line.clone(), o.error.as_ref()?.taken.clone()?)))
            .map(|(line, k)| Replace { line, path: k.path, sha256: k.sha256 })
            .collect();
        let f = file_job_replacing(&work.ctx(true), None, &job_id(&t), replace).unwrap();
        assert_eq!(f.state, "filed", "{f:#?}");
        let h = resources::history(&revs(&work), &rel).unwrap().unwrap();
        assert_eq!(h.revisions.len(), 4, "made, corrected, corrected twice, second version");
        assert!(h.revisions.iter().skip(1).any(|r| r.provenance == "in-place" && r.restorable));
    }
}

/// The window copies the document as it is, a moment before File Butler here has noticed the edit.
#[test]
fn a_job_that_started_from_the_newest_edit_is_saved_without_asking() {
    let (work, d) = one_home();
    file_new(&work, &d);
    let (rel, _, _) = current(&work, STUDENT);
    fs::write(d.join(&rel), "corrected at home").unwrap();
    let (t, _) = revision_job(&work, &d, "second version");
    let f = save(&work, &job_id(&t));
    assert_eq!(f.state, "filed", "{f:#?}");
    let h = resources::history(&revs(&work), &rel).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 3, "the correction is an earlier version");
}

/// The power went after the document was saved and before the job was told.
#[test]
fn a_revision_already_in_place_is_not_a_change_by_someone_else() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let (t, dir) = revision_job(&e, &d, "second version");
    let (rel, _, _) = current(&e, STUDENT);
    let f = resources::file_by_path(&e.db, &rel).unwrap().unwrap();
    let made = dir.join(STUDENT);
    resources::apply(&revs(&e), &f.id, &made, &sha256_file(&made).unwrap(), Provenance::Generated, false).unwrap();
    let f = save(&e, &job_id(&t));
    assert_eq!(f.state, "filed", "{f:#?}");
    assert_eq!(resources::history(&revs(&e), &rel).unwrap().unwrap().revisions.len(), 2);
}

#[test]
fn a_document_moved_and_edited_on_the_other_pc_keeps_its_history() {
    let (work, d) = one_home();
    file_new(&work, &d);
    let home = home_pc(&d);
    let (rel, _, _) = current(&work, STUDENT);
    let to = format!("Physics/Handouts/{STUDENT}");
    fs::create_dir_all(d.join("Physics/Handouts")).unwrap();
    fs::rename(d.join(&rel), d.join(&to)).unwrap();
    fs::write(d.join(&to), "moved, then corrected").unwrap();
    let was = resources::file_by_path(&work.db, &rel).unwrap().unwrap().id;
    let s = sweep(&work);
    assert_eq!((s.moved, s.missing, s.adopted), (1, 0, 0), "{s:?}");
    let now = resources::file_by_path(&work.db, &to).unwrap().unwrap();
    assert_eq!(now.id, was);
    assert_eq!(docs(&work, "SELECT COUNT(*) FROM resources WHERE archived=1"), 0);
    let h = resources::history(&revs(&work), &now.current_path).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 2);
    sweep(&home);
    assert_eq!(ids(&work), ids(&home), "the same on both PCs");
    let s = sweep(&work);
    assert_eq!((s.moved, s.missing, s.adopted, s.in_place), (0, 0, 0, 0));
}

/// `2.5 Practice Set Key.docx` sorts before `2.5 Practice Set.docx`, so it is the first one read.
#[test]
fn a_document_with_a_key_is_listed_by_its_own_name() {
    let (e, d) = one_home();
    let section = d.join("Physics/Unit 02 - Motion in Two Dimensions/Section 02.5 - Projectile Motion");
    fs::create_dir_all(&section).unwrap();
    for n in ["2.5 Practice Set Key.docx", "2.5 Practice Set.docx", "2.5 Quiz Key.docx"] {
        fs::write(section.join(n), n).unwrap();
    }
    assert_eq!(sweep(&e).adopted, 3);
    write_library_index(&e.ctx(true), &e.outbox).unwrap();
    let list: Value = serde_json::from_slice(&fs::read(e.outbox.join(LIBRARY_INDEX)).unwrap()).unwrap();
    let mut titles: Vec<&str> = list["resources"].as_array().unwrap().iter().map(|r| r["title"].as_str().unwrap()).collect();
    titles.sort();
    assert_eq!(titles, ["2.5 Practice Set", "2.5 Quiz Key"], "the key's name only where there is nothing else");
}

/// Files being written are left alone for a while. The Save button's request is not one of them.
#[test]
fn pressing_save_saves_at_once() {
    let (e, d) = one_home();
    let t = ticket();
    let dir = job_with(&e, &t, "made");
    e.intake(&dir);
    let engine = crate::start(
        crate::EngineSetup {
            profile_id: "p".into(),
            db: open_profile_db(&e.d.path().join("t.db")).unwrap(),
            library: library(&e, &d, "own"),
            pack: Some(classify::RulePack::embedded()),
            thresholds: classify::Thresholds::default(),
            folders: vec![crate::pipeline::WatchedFolder {
                id: "content-factory-outbox".into(),
                path: e.outbox.to_string_lossy().into(),
                kind: crate::jobs::OUTBOX_KIND.into(),
                enabled: true,
                recursive: true,
                stability_ms: 60_000,
                course_hint: None,
            }],
        },
        std::sync::Arc::new(|_| {}),
    );
    std::thread::sleep(std::time::Duration::from_millis(1000));
    press_save(&dir, "01M8VMB000000000000000000A");
    let from = std::time::Instant::now();
    while receipt(&dir)["state"] != "filed" {
        assert!(from.elapsed().as_secs() < 20, "{:#}", receipt(&dir));
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    drop(engine);
}

/// Only the PDF went to the Recycle Bin: the Word file keeps its history, and the PDF comes back beside
/// it when the document is made again.
#[test]
fn a_document_whose_pdf_was_binned_is_still_the_same_document() {
    for swept in [false, true] {
        let (e, d) = one_home();
        file_new(&e, &d);
        let (rel, _, _) = current(&e, STUDENT);
        let pdf = rel.replace(".docx", ".pdf");
        fs::remove_file(d.join(&pdf)).unwrap();
        resources::on_recycled(&e.db, &pdf);
        if swept {
            sweep(&e);
        }
        let mut t = ticket();
        t["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
        let dir = job_with(&e, &t, "made again");
        e.intake(&dir);
        let asks = save(&e, &job_id(&t));
        let replace: Vec<Replace> = asks
            .outputs
            .iter()
            .filter_map(|o| Some((o, o.error.as_ref()?.taken.clone()?)))
            .map(|(o, k)| Replace { line: o.line.clone(), path: k.path, sha256: k.sha256 })
            .collect();
        assert_eq!(replace.len(), 7, "the binned one is saved without a question: {asks:#?}");
        let f = file_job_replacing(&e.ctx(true), None, &job_id(&t), replace).unwrap();
        assert_eq!(f.state, "filed", "{swept} {f:#?}");
        assert!(d.join(&pdf).exists());
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 8, "{swept}");
        assert_eq!(docs(&e, "SELECT COUNT(*) FROM resources"), 2, "{swept}");
        let h = resources::history(&revs(&e), &rel).unwrap().unwrap();
        assert_eq!(h.revisions.len(), 2, "{swept}: the Word file's earlier version is kept");
        let s = sweep(&e);
        assert_eq!((s.adopted, s.in_place, s.missing, s.moved), (0, 0, 0, 0), "{swept}");
    }
}

/// Two gone and one new (or the other way round) can't be told apart by name: nothing is guessed.
#[test]
fn a_moved_and_edited_document_is_never_guessed() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let (rel, _, _) = current(&e, STUDENT);
    fs::remove_file(d.join(&rel)).unwrap();
    for f in ["One", "Two"] {
        fs::create_dir_all(d.join("Physics").join(f)).unwrap();
        fs::write(d.join("Physics").join(f).join(STUDENT), format!("copy {f}")).unwrap();
    }
    let s = sweep(&e);
    assert_eq!((s.moved, s.adopted), (0, 2), "{s:?}");
}

#[test]
fn a_course_google_drive_has_not_loaded_yet_is_not_gone() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let before = ids(&e);
    let (physics, away) = (d.join("Physics"), d.with_file_name("not loaded"));
    fs::rename(&physics, &away).unwrap();
    for _ in 0..2 {
        let s = sweep(&e);
        assert_eq!((s.missing, s.moved), (0, 0), "{s:?}");
    }
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM library_files"), 8);
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM resources WHERE archived=1"), 0);
    fs::rename(&away, &physics).unwrap();
    let s = sweep(&e);
    assert_eq!((s.adopted, s.in_place, s.missing, s.moved), (0, 0, 0, 0));
    assert_eq!(ids(&e), before);
}

/// Matt moved the document somewhere of their own and asks for a new one: it goes to its usual place,
/// and the moved one stays as it is.
#[test]
fn a_document_moved_away_and_made_again_as_new_is_a_new_one() {
    let (e, d) = one_home();
    file_new(&e, &d);
    let (rel, _, _) = current(&e, STUDENT);
    let mine = d.join("Physics/Handouts").join(STUDENT);
    fs::create_dir_all(mine.parent().unwrap()).unwrap();
    fs::rename(d.join(&rel), &mine).unwrap();
    let kept = fs::read(&mine).unwrap();
    let mut t = ticket();
    t["jobId"] = "01M8VMBVZ04S1YT4S2B1D9CQWP".into();
    let dir = job_with(&e, &t, "made again");
    e.intake(&dir);
    let f = save(&e, &job_id(&t));
    let o = f.outputs.iter().find(|o| o.file.as_deref() == Some(STUDENT)).unwrap();
    assert_eq!(o.status, "filed", "{o:#?}");
    assert_eq!(fs::read_to_string(d.join(&rel)).unwrap(), format!("made again: {STUDENT}"));
    assert_eq!(fs::read(&mine).unwrap(), kept);
    assert_eq!(docs(&e, "SELECT COUNT(*) FROM resource_files"), 9);
    let s = sweep(&e);
    assert_eq!((s.missing, s.moved, s.adopted, s.in_place), (0, 0, 0, 0), "{s:?}");
}

#[test]
fn both_pcs_have_the_same_documents_because_there_is_one_folder() {
    let (work, d) = one_home();
    file_new(&work, &d);
    let home = home_pc(&d);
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
