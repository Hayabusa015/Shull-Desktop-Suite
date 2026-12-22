//! Playbook A3: Content Factory job intake. The tickets start from the contract's own examples
//! (packages/generation-schema/examples), and every receipt written is checked against the receipt
//! schema.

use super::*;
use crate::txn::{Options, RecycleBin};
use classify::Thresholds;
use file_registry::{open_profile_db, Library, ProfileDb};
use serde_json::{json, Value};

const TICKET_NEW: &str =
    include_str!("../../../../packages/generation-schema/examples/ticket-new.json");

pub(super) struct Env {
    pub(super) d: tempfile::TempDir,
    pub(super) db: ProfileDb,
    pub(super) lib: Library,
    pub(super) pack: RulePack,
    pub(super) outbox: PathBuf,
}

pub(super) fn env() -> Env {
    let d = tempfile::tempdir().unwrap();
    let mut db = open_profile_db(&d.path().join("t.db")).unwrap();
    let pack = RulePack::embedded();
    db.seed_from_rule_pack(&pack).unwrap();
    let lib = Library::new(d.path().join("Library")).unwrap();
    let outbox = d.path().join(OUTBOX_NAME);
    fs::create_dir_all(&outbox).unwrap();
    Env {
        d,
        db,
        lib,
        pack,
        outbox,
    }
}

impl Env {
    pub(super) fn ctx(&self, teaching: bool) -> Ctx<'_> {
        Ctx {
            db: &self.db,
            lib: &self.lib,
            pack: teaching.then_some(&self.pack),
            thresholds: Thresholds::default(),
            release: &RecycleBin,
            opts: Options::default(),
        }
    }
    pub(super) fn intake(&self, dir: &Path) -> Intake {
        intake(&self.ctx(true), dir).unwrap().expect("a job")
    }
}

pub(super) fn ticket() -> Value {
    serde_json::from_str(TICKET_NEW).unwrap()
}

pub(super) fn names(t: &Value) -> Vec<String> {
    t["resources"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|r| r["outputs"].as_array().unwrap().iter())
        .map(|o| o["expectedName"].as_str().unwrap().to_string())
        .collect()
}

/// A job folder as Content Factory leaves it: ticket, prompt, the given outputs, and (optionally)
/// finished.json carrying the ticket's SHA-256.
pub(super) fn job(e: &Env, t: &Value, outputs: &[String], finished: bool) -> PathBuf {
    let id = t["jobId"].as_str().unwrap_or("01M8VMA1C0KNM84VN03R9EER30");
    let dir = e.outbox.join(id);
    fs::create_dir_all(&dir).unwrap();
    let bytes = serde_json::to_vec_pretty(t).unwrap();
    fs::write(dir.join(TICKET), &bytes).unwrap();
    fs::write(dir.join(PROMPT), "the prompt (never read by File Butler)").unwrap();
    for n in outputs {
        fs::write(dir.join(n), format!("contents of {n}")).unwrap();
    }
    if finished {
        finish(&dir, id, &bytes);
    }
    dir
}

pub(super) fn finish(dir: &Path, id: &str, ticket_bytes: &[u8]) {
    let sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(ticket_bytes));
    let f = json!({"schema": "shull.generation/1", "kind": "finished", "jobId": id, "ticketSha256": sha,
        "finishedAt": "2026-12-03T15:21:40Z", "outcome": "completed", "claudeExitCode": 0, "attempt": 1});
    fs::write(dir.join(FINISHED), serde_json::to_vec(&f).unwrap()).unwrap();
}

/// The receipt in the folder; it must follow the receipt schema.
pub(super) fn receipt(dir: &Path) -> Value {
    let v: Value = serde_json::from_slice(&fs::read(dir.join(RECEIPT)).unwrap()).unwrap();
    let errs = schema_errors(receipt_validator(), &v);
    assert!(
        errs.is_empty(),
        "receipt breaks its schema: {errs:?}\n{v:#}"
    );
    v
}

fn codes(i: &Intake) -> Vec<&str> {
    i.problems.iter().map(|p| p.code.as_str()).collect()
}

pub(super) fn listing(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut v: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .flatten()
        .filter(|e| e.file_name() != RECEIPT)
        .map(|e| {
            (
                e.file_name().to_string_lossy().to_string(),
                fs::read(e.path()).unwrap(),
            )
        })
        .collect();
    v.sort();
    v
}

#[test]
fn a_complete_job_is_ready_to_file_and_reading_it_again_changes_nothing() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    let before = listing(&dir);
    let i = e.intake(&dir);
    assert_eq!((i.state.as_str(), codes(&i)), ("ready", vec![]));
    assert!(i.receipt_written);
    let r = receipt(&dir);
    assert_eq!(r["state"], "ready");
    assert_eq!(r["sequence"], 1);
    assert_eq!(r["fileButler"]["rules"], e.pack.commit.as_str());
    assert_eq!(r["fileButler"]["rulesSource"], "built-in");
    let outs = r["outputs"].as_array().unwrap();
    assert_eq!(outs.len(), 8);
    assert!(outs
        .iter()
        .all(|o| o["status"] == "matched" && o["sha256"].as_str().unwrap().len() == 64));
    assert_eq!(
        listing(&dir),
        before,
        "intake never moves, renames, deletes or edits a job file"
    );

    let again = e.intake(&dir);
    assert!(
        !again.receipt_written,
        "nothing changed, so the receipt isn't rewritten"
    );
    assert_eq!(receipt(&dir)["sequence"], 1);
    let jobs = list(&e.db).unwrap();
    assert_eq!(
        (
            jobs.len(),
            jobs[0].state.as_str(),
            jobs[0].outputs,
            jobs[0].matched
        ),
        (1, "ready", 8, 8)
    );
}

#[test]
fn nothing_is_matched_before_finished_json_exists() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t)[..3], false);
    let i = e.intake(&dir);
    assert_eq!(i.state, "waiting");
    let r = receipt(&dir);
    assert_eq!(
        r["outputs"],
        json!([]),
        "half-written documents are never taken"
    );
    for n in &names(&t)[3..] {
        fs::write(dir.join(n), b"late").unwrap();
    }
    finish(
        &dir,
        t["jobId"].as_str().unwrap(),
        &fs::read(dir.join(TICKET)).unwrap(),
    );
    let i = e.intake(&dir);
    assert_eq!(i.state, "ready");
    assert_eq!(receipt(&dir)["sequence"], 2);
}

#[test]
fn a_missing_answer_key_blocks_ready_but_an_optional_pdf_does_not() {
    let e = env();
    let mut t = ticket();
    // The student PDF of r1 is optional (LibreOffice missing); the r2 key PDF is required.
    t["resources"][0]["outputs"][1]["required"] = json!(false);
    let all = names(&t);
    let present: Vec<String> = all
        .iter()
        .filter(|n| {
            *n != "P1.2 Practice Set - Acceleration.pdf"
                && *n != "P1.3 Practice Set Key - Motion Graphs.pdf"
        })
        .cloned()
        .collect();
    let dir = job(&e, &t, &present, true);
    let i = e.intake(&dir);
    assert_eq!(i.state, "mismatch");
    assert_eq!(codes(&i), vec!["missing-output"]);
    let p = &i.problems[0];
    assert_eq!(p.line.as_deref(), Some("r2.o4"));
    assert!(p.message.contains("answer key"), "{}", p.message);
    let r = receipt(&dir);
    let status = |line: &str| {
        r["outputs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|o| o["line"] == line)
            .unwrap()["status"]
            .clone()
    };
    assert_eq!(status("r1.o2"), "missing");
    assert_eq!(status("r2.o4"), "missing");
    assert_eq!(status("r2.o3"), "matched");
}

#[test]
fn an_unexpected_file_goes_to_the_inbox_once_and_stays_in_the_job_folder() {
    let e = env();
    let t = ticket();
    let mut files = names(&t);
    files.push("P1.2 Practice Set - Acceleration (draft).docx".into());
    let dir = job(&e, &t, &files, true);
    let i = e.intake(&dir);
    assert_eq!(
        (i.state.as_str(), codes(&i)),
        ("mismatch", vec!["unexpected-file"])
    );
    let r = receipt(&dir);
    assert_eq!(
        r["unexpected"][0]["file"],
        "P1.2 Practice Set - Acceleration (draft).docx"
    );
    assert_eq!(r["unexpected"][0]["inbox"], true);
    let inbox = crate::pipeline::inbox(&e.db).unwrap();
    assert_eq!(inbox.len(), 1);
    assert!(inbox[0].present && inbox[0].src_path.starts_with(&*dir.to_string_lossy()));
    let reason = &inbox[0].proposal.as_ref().unwrap().reason;
    assert!(reason.contains("isn't on the job's ticket"), "{reason}");
    assert!(dir
        .join("P1.2 Practice Set - Acceleration (draft).docx")
        .exists());
    e.intake(&dir);
    assert_eq!(
        crate::pipeline::inbox(&e.db).unwrap().len(),
        1,
        "not added twice"
    );
}

#[test]
fn a_section_code_not_in_decisions_md_is_refused_never_guessed() {
    let e = env();
    // A code no physics decision has.
    let mut t = ticket();
    t["resources"][0]["sections"] = json!(["9.9"]);
    let dir = job(&e, &t, &names(&t), true);
    let i = e.intake(&dir);
    assert_eq!(i.state, "rejected");
    assert!(codes(&i).contains(&"unknown-section"), "{:?}", i.problems);
    assert!(
        i.problems[0]
            .message
            .contains("Section 9.9 isn't in Physics's DECISIONS.md"),
        "{}",
        i.problems[0].message
    );
    assert_eq!(receipt(&dir)["state"], "rejected");

    // A real code, but from another unit than the ticket's.
    let e = env();
    let mut t = ticket();
    let (u, s) = e.pack.courses["physics"]
        .units
        .iter()
        .find(|u| u.number != 1)
        .map(|u| (u.number, u.sections[0].code.clone()))
        .unwrap();
    t["resources"][0]["sections"] = json!([s]);
    let dir = job(&e, &t, &names(&t), true);
    let i = e.intake(&dir);
    assert!(
        i.problems.iter().any(|p| p.code == "unknown-section"
            && p.message
                .contains(&format!("is in Physics Unit {u}, not Unit 1"))),
        "{:?}",
        i.problems
    );
}

#[test]
fn a_name_that_disagrees_with_its_line_is_refused() {
    let e = env();
    let mut t = ticket();
    t["resources"][0]["outputs"][0]["expectedName"] =
        json!("C1.2 Practice Set - Acceleration.docx");
    t["resources"][0]["outputs"][3]["expectedName"] = json!("P1.2 Practice Set - Acceleration.pdf");
    let dir = job(&e, &t, &names(&t), true);
    let i = e.intake(&dir);
    assert_eq!(i.state, "rejected");
    let msgs: Vec<String> = i
        .problems
        .iter()
        .map(|p| format!("{} {}", p.code, p.message))
        .collect();
    assert!(
        msgs.iter()
            .any(|m| m.starts_with("name-mismatch") && m.contains("course letter")),
        "{msgs:?}"
    );
    assert!(
        msgs.iter().any(|m| m.starts_with("duplicate-output")),
        "{msgs:?}"
    );
    assert!(
        msgs.iter()
            .any(|m| m.contains("answer key but the name doesn't say Key")),
        "{msgs:?}"
    );
}

#[test]
fn bad_tickets_are_rejected_with_the_reason() {
    let e = env();
    let id = "01M8VMA1C0KNM84VN03R9EER31";
    let dir = e.outbox.join(id);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(TICKET), b"{ not json").unwrap();
    let i = e.intake(&dir);
    assert_eq!((i.state.as_str(), codes(&i)), ("rejected", vec!["schema"]));
    receipt(&dir);

    let mut t = ticket();
    t["jobId"] = json!(id);
    t.as_object_mut().unwrap().remove("course");
    fs::write(dir.join(TICKET), serde_json::to_vec(&t).unwrap()).unwrap();
    let i = e.intake(&dir);
    assert_eq!(codes(&i), vec!["schema"]);
    assert!(
        i.problems[0].message.contains("course"),
        "{}",
        i.problems[0].message
    );

    // A ticket whose jobId isn't its folder's name.
    let t = ticket();
    let other = e.outbox.join(id.replace("31", "32"));
    fs::create_dir_all(&other).unwrap();
    fs::write(other.join(TICKET), serde_json::to_vec(&t).unwrap()).unwrap();
    let i = e.intake(&other);
    assert!(i.problems[0].message.contains("isn't its folder's name"));

    // An unknown document type (the schema allows the shape; NAMING.md doesn't have it).
    let mut t = ticket();
    t["type"] = json!("Crossword");
    let dir = job(&e, &t, &names(&t), true);
    assert!(codes(&e.intake(&dir)).contains(&"unknown-type"));

    // Not a job folder at all: left alone.
    let junk = e.outbox.join("notes");
    fs::create_dir_all(&junk).unwrap();
    fs::write(junk.join(TICKET), b"{}").unwrap();
    assert!(intake(&e.ctx(true), &junk).unwrap().is_none());
    assert!(!junk.join(RECEIPT).exists());
}

#[test]
fn a_ticket_changed_after_the_run_started_is_refused() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    let mut changed = t.clone();
    changed["unit"] = json!(1);
    changed["template"] = json!("practice");
    fs::write(dir.join(TICKET), serde_json::to_vec(&changed).unwrap()).unwrap();
    let i = e.intake(&dir);
    assert_eq!(
        (i.state.as_str(), codes(&i)),
        ("rejected", vec!["ticket-changed"])
    );
}

#[test]
fn unreadable_outputs_and_windows_name_case() {
    let e = env();
    let t = ticket();
    let mut files: Vec<String> = names(&t);
    files[0] = files[0].to_lowercase(); // Windows doesn't care about case
    let dir = job(&e, &t, &files, true);
    fs::write(dir.join(&files[1]), b"").unwrap();
    let i = e.intake(&dir);
    assert_eq!(codes(&i), vec!["unreadable-file"], "{:?}", i.problems);
    let r = receipt(&dir);
    assert_eq!(r["outputs"][0]["status"], "matched");
    assert_eq!(r["outputs"][0]["file"], files[0].as_str());
}

#[test]
fn a_personal_profile_files_no_jobs_and_filed_jobs_belong_to_the_file_command() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    let i = intake(&e.ctx(false), &dir).unwrap().unwrap();
    assert_eq!(i.state, "rejected");

    e.intake(&dir);
    e.db.conn
        .execute("UPDATE generation_jobs SET state='filed'", [])
        .unwrap();
    assert!(intake(&e.ctx(true), &dir).unwrap().is_none());
}

#[test]
fn every_example_ticket_reads_and_follows_the_rules_in_use() {
    // The examples were computed at another WorkWork commit; they must still be read, and any
    // refusal must be for a reason the rules give, never a crash.
    let e = env();
    for (name, src) in [
        ("new", TICKET_NEW),
        (
            "revision",
            include_str!("../../../../packages/generation-schema/examples/ticket-revision.json"),
        ),
        (
            "companion",
            include_str!("../../../../packages/generation-schema/examples/ticket-companion.json"),
        ),
        (
            "variant",
            include_str!("../../../../packages/generation-schema/examples/ticket-variant.json"),
        ),
    ] {
        let t: Value = serde_json::from_str(src).unwrap();
        let dir = job(&e, &t, &names(&t), true);
        let i = e.intake(&dir);
        receipt(&dir);
        let allowed = ["resource-not-found"]; // the examples' existing resources aren't in this test library
        assert!(
            i.problems
                .iter()
                .all(|p| allowed.contains(&p.code.as_str())),
            "{name}: {:?}",
            i.problems
        );
        fs::remove_dir_all(&dir).unwrap(); // test scratch only
    }
}

#[test]
fn jobs_that_arrive_while_file_butler_is_closed_are_read_when_it_starts() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true); // all of it written before File Butler starts
    let db2 = open_profile_db(&e.d.path().join("t.db")).unwrap();
    let lib2 = Library::new(e.d.path().join("Library")).unwrap();
    let events = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let ev2 = events.clone();
    let outbox = crate::pipeline::WatchedFolder {
        id: "content-factory-outbox".into(),
        path: e.outbox.to_string_lossy().into(),
        kind: OUTBOX_KIND.into(),
        enabled: true,
        recursive: true,
        stability_ms: 200,
        course_hint: None,
    };
    let engine = crate::start(
        crate::EngineSetup {
            profile_id: "p".into(),
            db: db2,
            library: lib2,
            pack: Some(RulePack::embedded()),
            thresholds: Thresholds::default(),
            folders: vec![outbox],
        },
        std::sync::Arc::new(move |ev| {
            ev2.lock()
                .unwrap()
                .push(format!("{}: {}", ev.kind, ev.summary))
        }),
    );
    let wait_for = |p: &Path, state: &str| {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
        loop {
            let s = fs::read(p.join(RECEIPT))
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
            if s.as_ref().is_some_and(|v| v["state"] == state) {
                return;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "no {state} receipt in {}: {:?}",
                p.display(),
                events.lock().unwrap()
            );
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    };
    wait_for(&dir, "ready");
    // The library index is there for Content Factory from the start (empty library: no resources).
    let idx: Value =
        serde_json::from_slice(&fs::read(e.outbox.join(filing::LIBRARY_INDEX)).unwrap()).unwrap();
    assert!(schema_errors(filing::library_index_validator(), &idx).is_empty());
    assert_eq!(idx["resources"], json!([]));

    // And one that arrives while it runs: the ticket first, the documents, then finished.json.
    let mut t2 = ticket();
    t2["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER35");
    let dir2 = job(&e, &t2, &[], false);
    wait_for(&dir2, "waiting");
    for n in names(&t2) {
        fs::write(dir2.join(n), b"made").unwrap();
    }
    finish(
        &dir2,
        "01M8VMA1C0KNM84VN03R9EER35",
        &fs::read(dir2.join(TICKET)).unwrap(),
    );
    wait_for(&dir2, "ready");

    // A document that arrives and is renamed on the screens, which have a connection of their own, is
    // on the list within seconds, by its new name.
    let old = "Physics/Unit 01 - Motion in One Dimension/P1.2 Practice Set - Acceleration.docx";
    fs::create_dir_all(e.lib.root().join(old).parent().unwrap()).unwrap();
    fs::write(e.lib.root().join(old), b"a document").unwrap();
    let revs = crate::resources::Revs { db: &e.db, lib: &e.lib, pack: Some(&e.pack), release: &RecycleBin };
    crate::resources::sweep(&revs).unwrap();
    let new = e.lib.rename(old, "P1.2 Practice Set - Speeding Up.docx").unwrap().path;
    crate::library_ops::reindex_prefix(&e.db, old, &new);
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(12);
    loop {
        let list = fs::read_to_string(e.outbox.join(filing::LIBRARY_INDEX)).unwrap_or_default();
        if list.contains("Speeding Up.docx") {
            break;
        }
        assert!(std::time::Instant::now() < deadline, "not on the list: {list}");
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    drop(engine);
    assert!(events
        .lock()
        .unwrap()
        .iter()
        .any(|e| e.starts_with("job: ") && e.contains("ready to save")));
    receipt(&dir);
    receipt(&dir2);
}
