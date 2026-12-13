//! Playbook A5: File requests from Content Factory. Each test files into a stand-in SHULL Science
//! folder and checks, by a scan before and after, that nothing there was deleted.

use super::super::filing::tests::{drive, nothing_lost, scan};
use super::super::tests::{env, job, names, receipt, ticket, Env};
use super::*;
use serde_json::{json, Value};

const A: &str = "01M8VMB000000000000000000A";
const B: &str = "01M8VMB000000000000000000B";

fn id(t: &Value) -> String {
    t["jobId"].as_str().unwrap().to_string()
}

fn sha(dir: &Path) -> String {
    hex::encode(<sha2::Sha256 as sha2::Digest>::digest(
        fs::read(dir.join(TICKET)).unwrap(),
    ))
}

/// Content Factory pressing File: file-request.json, as its schema says.
fn ask(dir: &Path, job_id: &str, ticket_sha: &str, request_id: &str) {
    ask_at(dir, job_id, ticket_sha, request_id, "2026-12-04T15:00:00Z");
}

fn ask_at(dir: &Path, job_id: &str, ticket_sha: &str, request_id: &str, time: &str) {
    let r = json!({"schema": "shull.generation/1", "kind": "file-request", "jobId": job_id,
        "ticketSha256": ticket_sha, "requestId": request_id, "requestedAt": time,
        "requestedBy": {"app": "content-factory", "version": "0.4.0"}});
    fs::write(
        dir.join(FILE_REQUEST),
        serde_json::to_vec_pretty(&r).unwrap(),
    )
    .unwrap();
}

fn act_on(e: &Env, dir: &Path, d: &Path) -> Option<Answer> {
    let d = d.to_path_buf();
    act(&e.ctx(true), dir, move || Some(d)).unwrap()
}

fn count(e: &Env, sql: &str) -> i64 {
    e.db.conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

fn request_problem(rc: &Value) -> Option<String> {
    rc["problems"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["code"] == "file-request")
        .map(|p| p["message"].as_str().unwrap().to_string())
}

#[test]
fn a_request_for_unsuccessful_generation_cannot_file_or_replay_on_retry() {
    for outcome in ["failed", "cancelled"] {
        let e = env();
        let d = drive(&e);
        let before = scan(&d);
        let t = ticket();
        let dir = job(&e, &t, &names(&t), true);
        let path = dir.join("finished.json");
        let mut marker: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        marker["outcome"] = json!(outcome);
        marker["claudeExitCode"] = Value::Null;
        fs::write(&path, serde_json::to_vec(&marker).unwrap()).unwrap();
        ask(&dir, &id(&t), &sha(&dir), A);
        assert_eq!(e.intake(&dir).state, "mismatch");
        let expected = format!("Generation {outcome}. Retry in Content Factory before filing.");
        assert_eq!(receipt(&dir)["problems"][0]["message"], expected);
        assert!(matches!(
            act_on(&e, &dir, &d),
            Some(Answer::Refused { reason, .. }) if reason == expected
        ));
        assert_eq!(request_problem(&receipt(&dir)), Some(expected));
        marker["outcome"] = json!("completed");
        marker["attempt"] = json!(2);
        fs::write(&path, serde_json::to_vec(&marker).unwrap()).unwrap();
        assert_eq!(e.intake(&dir).state, "ready");
        assert_eq!(act_on(&e, &dir, &d), None);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
        assert_eq!(scan(&d), before);
    }
}

#[test]
fn a_request_files_a_ready_job_once() {
    let e = env();
    let d = drive(&e);
    let before = scan(&d);
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    // Nothing to do before File is pressed.
    assert_eq!(act_on(&e, &dir, &d), None);

    ask(&dir, &id(&t), &sha(&dir), A);
    // The request is never an output, and never an unexpected file.
    let i = e.intake(&dir);
    assert_eq!(i.state, "ready", "{:?}", i.problems);
    assert_eq!(receipt(&dir)["unexpected"], json!([]));

    let a = act_on(&e, &dir, &d).unwrap();
    assert_eq!(
        a,
        Answer::Filed {
            request_id: A.into(),
            state: "filed".into()
        }
    );
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "filed");
    assert_eq!(rc["fileRequestId"], A);
    assert_eq!(request_problem(&rc), None);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    assert!(
        dir.join(FILE_REQUEST).is_file(),
        "the request is left where it was"
    );

    // The same request again (the watcher sees the receipt change, or File Butler restarts): nothing.
    let seq = rc["sequence"].clone();
    assert_eq!(act_on(&e, &dir, &d), None);
    assert_eq!(intake(&e.ctx(true), &dir).unwrap(), None);
    assert_eq!(
        receipt(&dir)["sequence"],
        seq,
        "the receipt isn't rewritten"
    );
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 8);
    assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), 8);
    nothing_lost(&before, &scan(&d));
}

#[test]
fn every_receipt_carries_the_request_it_answers() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    e.intake(&dir);
    assert!(receipt(&dir).get("fileRequestId").is_none());
    // Drive for Desktop isn't running: the PC copies are made, and the receipt says partly filed.
    let gone = e.d.path().join("G").join(filing::SHULL_SCIENCE);
    ask(&dir, &id(&t), &sha(&dir), A);
    let a = act_on(&e, &dir, &gone).unwrap();
    assert!(
        matches!(a, Answer::Filed { ref state, .. } if state == "partly-filed"),
        "{a:?}"
    );
    let rc = receipt(&dir);
    assert_eq!(
        (rc["state"].as_str(), rc["fileRequestId"].as_str()),
        (Some("partly-filed"), Some(A))
    );
    // Try again from Content Factory: a new request, and now Drive is there.
    let d = drive(&e);
    let before = scan(&d);
    ask(&dir, &id(&t), &sha(&dir), B);
    let a = act_on(&e, &dir, &d).unwrap();
    assert!(
        matches!(a, Answer::Filed { ref state, .. } if state == "filed"),
        "{a:?}"
    );
    let rc = receipt(&dir);
    assert_eq!(
        (rc["state"].as_str(), rc["fileRequestId"].as_str()),
        (Some("filed"), Some(B))
    );
    assert_eq!(
        count(&e, "SELECT COUNT(*) FROM revisions"),
        8,
        "nothing filed on the PC twice"
    );
    nothing_lost(&before, &scan(&d));
}

#[test]
fn a_request_for_a_changed_ticket_files_nothing_and_says_why() {
    let e = env();
    let d = drive(&e);
    let before = scan(&d);
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    e.intake(&dir);
    ask(&dir, &id(&t), &"0".repeat(64), A);
    let a = act_on(&e, &dir, &d).unwrap();
    assert!(
        matches!(a, Answer::Refused { request_id: Some(ref r), .. } if r == A),
        "{a:?}"
    );
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "ready");
    assert_eq!(rc["fileRequestId"], A);
    assert!(request_problem(&rc).unwrap().contains("different copy"));
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
    // Once per request: asking with the same ID again does nothing more.
    assert_eq!(act_on(&e, &dir, &d), None);
    // A good request afterwards files it, and the old reason is gone.
    ask(&dir, &id(&t), &sha(&dir), B);
    assert!(matches!(act_on(&e, &dir, &d), Some(Answer::Filed { .. })));
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "filed");
    assert_eq!(request_problem(&rc), None);
    nothing_lost(&before, &scan(&d));
}

#[test]
fn a_request_for_another_job_or_one_that_cant_be_read_files_nothing() {
    let e = env();
    let d = drive(&e);
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    e.intake(&dir);
    ask(&dir, "01M8VMA1C0KNM84VN03R9EER35", &sha(&dir), A);
    assert!(matches!(act_on(&e, &dir, &d), Some(Answer::Refused { .. })));
    assert!(request_problem(&receipt(&dir))
        .unwrap()
        .contains("another job"));
    fs::write(dir.join(FILE_REQUEST), b"{ not json").unwrap();
    let a = act_on(&e, &dir, &d).unwrap();
    assert!(
        matches!(
            a,
            Answer::Refused {
                request_id: None,
                ..
            }
        ),
        "{a:?}"
    );
    let rc = receipt(&dir);
    assert!(request_problem(&rc).unwrap().contains("couldn't be read"));
    assert_eq!(rc["fileRequestId"], A, "the last request answered is kept");
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
}

#[test]
fn a_mismatched_rejected_waiting_or_filed_job_is_not_filed() {
    let e = env();
    let d = drive(&e);
    let before = scan(&d);
    let ctx = e.ctx(true);

    // Mismatch: an output is missing.
    let t = ticket();
    let mut n = names(&t);
    n.pop();
    let dir = job(&e, &t, &n, true);
    assert_eq!(e.intake(&dir).state, "mismatch");
    ask(&dir, &id(&t), &sha(&dir), A);
    assert!(matches!(act_on(&e, &dir, &d), Some(Answer::Refused { .. })));
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "mismatch");
    assert!(request_problem(&rc).unwrap().contains("don't match"));
    // The reason stays while the job is as it was (intake reads it again)…
    intake(&ctx, &dir).unwrap();
    assert!(request_problem(&receipt(&dir)).is_some());
    // …and goes once the missing file arrives and the job is ready.
    fs::write(dir.join(names(&t).last().unwrap()), b"made").unwrap();
    assert_eq!(e.intake(&dir).state, "ready");
    assert_eq!(request_problem(&receipt(&dir)), None);
    assert_eq!(receipt(&dir)["fileRequestId"], A);

    // Rejected: a ticket for a section WorkWork doesn't have.
    let mut t2 = ticket();
    t2["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER36");
    t2["resources"][0]["section"] = json!("U9/S9.9");
    let dir2 = job(&e, &t2, &names(&t2), true);
    assert_eq!(e.intake(&dir2).state, "rejected");
    ask(&dir2, &id(&t2), &sha(&dir2), A);
    assert!(matches!(
        act_on(&e, &dir2, &d),
        Some(Answer::Refused { .. })
    ));
    assert!(request_problem(&receipt(&dir2))
        .unwrap()
        .contains("refused its ticket"));

    // Waiting: Claude Code hasn't finished.
    let mut t3 = ticket();
    t3["jobId"] = json!("01M8VMA1C0KNM84VN03R9EER37");
    let dir3 = job(&e, &t3, &[], false);
    assert_eq!(e.intake(&dir3).state, "waiting");
    ask(&dir3, &id(&t3), &sha(&dir3), A);
    assert!(matches!(
        act_on(&e, &dir3, &d),
        Some(Answer::Refused { .. })
    ));
    assert!(request_problem(&receipt(&dir3))
        .unwrap()
        .contains("hasn't finished"));
    assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);

    // Filed already: a new request files nothing more, and says so.
    ask(&dir, &id(&t), &sha(&dir), B);
    assert!(matches!(act_on(&e, &dir, &d), Some(Answer::Filed { .. })));
    let files = count(&e, "SELECT COUNT(*) FROM revisions");
    ask(&dir, &id(&t), &sha(&dir), "01M8VMB000000000000000000C");
    assert!(matches!(act_on(&e, &dir, &d), Some(Answer::Refused { .. })));
    let rc = receipt(&dir);
    assert_eq!(rc["state"], "filed");
    assert_eq!(rc["fileRequestId"], "01M8VMB000000000000000000C");
    assert!(request_problem(&rc).unwrap().contains("already filed"));
    assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), files);
    nothing_lost(&before, &scan(&d));
}

#[test]
fn a_request_left_while_file_butler_was_closed_is_acted_on_when_it_starts() {
    let e = env();
    let d = drive(&e);
    let before = scan(&d);
    filing::set_shull_science(&e.db, Some(&d.to_string_lossy())).unwrap();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    // File pressed in Content Factory while File Butler is closed.
    ask(&dir, &id(&t), &sha(&dir), A);

    let db2 = file_registry::open_profile_db(&e.d.path().join("t.db")).unwrap();
    let lib2 = file_registry::Library::new(e.d.path().join("Library")).unwrap();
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
            thresholds: classify::Thresholds::default(),
            folders: vec![outbox],
        },
        std::sync::Arc::new(move |ev| {
            ev2.lock()
                .unwrap()
                .push(format!("{}: {}", ev.kind, ev.summary))
        }),
    );
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    loop {
        let rc: Option<Value> = fs::read(dir.join(RECEIPT))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok());
        if rc.as_ref().is_some_and(|v| v["state"] == "filed") {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "not filed: {:?} {:?}",
            rc.map(|v| v["state"].clone()),
            events.lock().unwrap()
        );
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    drop(engine);
    let rc = receipt(&dir);
    assert_eq!(rc["fileRequestId"], A);
    assert_eq!(rc["unexpected"], json!([]));
    assert!(events
        .lock()
        .unwrap()
        .iter()
        .any(|e| e.starts_with("job: ") && e.contains("is filed")));
    assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), 8);
    nothing_lost(&before, &scan(&d));
}

/// Review of b02fdfb: an older File Butler could leave a stopped generation part-way through filing.
/// Try again must still finish it, from start to filed, without filing anything twice.
#[test]
fn a_legacy_stopped_job_partly_filed_can_try_again_to_filed() {
    let e = env();
    let t = ticket();
    let dir = job(&e, &t, &names(&t), true);
    assert_eq!(e.intake(&dir).state, "ready");
    let gone = e.d.path().join("G").join(filing::SHULL_SCIENCE);
    ask(&dir, &id(&t), &sha(&dir), A);
    let a = act_on(&e, &dir, &gone).unwrap();
    assert!(
        matches!(a, Answer::Filed { ref state, .. } if state == "partly-filed"),
        "{a:?}"
    );
    // What an older File Butler left: the generation recorded as failed, filing under way.
    let path = dir.join("finished.json");
    let mut marker: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    marker["outcome"] = json!("failed");
    marker["claudeExitCode"] = json!(1);
    fs::write(&path, serde_json::to_vec(&marker).unwrap()).unwrap();
    e.db.conn
        .execute(
            "UPDATE generation_jobs SET outcome='failed' WHERE job_id=?1",
            [id(&t)],
        )
        .unwrap();
    // Intake leaves a job the File command owns alone.
    assert_eq!(intake(&e.ctx(true), &dir).unwrap(), None);
    let d = drive(&e);
    let before = scan(&d);
    ask(&dir, &id(&t), &sha(&dir), B);
    let a = act_on(&e, &dir, &d).unwrap();
    assert!(
        matches!(a, Answer::Filed { ref state, .. } if state == "filed"),
        "{a:?}"
    );
    assert_eq!(
        count(&e, "SELECT COUNT(*) FROM revisions"),
        8,
        "nothing filed on the PC twice"
    );
    assert_eq!(act_on(&e, &dir, &d), None, "request B is not replayed");
    nothing_lost(&before, &scan(&d));
}

/// Review of b02fdfb: an older File Butler's Ready record for a run that then failed. A request
/// acted on before intake has rewritten the record still files nothing.
#[test]
fn a_request_on_a_stale_ready_record_for_a_failed_run_files_nothing() {
    for outcome in ["failed", "cancelled"] {
        let e = env();
        let d = drive(&e);
        let before = scan(&d);
        let t = ticket();
        let dir = job(&e, &t, &names(&t), true);
        assert_eq!(e.intake(&dir).state, "ready");
        let path = dir.join("finished.json");
        let mut marker: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        marker["outcome"] = json!(outcome);
        marker["claudeExitCode"] = Value::Null;
        fs::write(&path, serde_json::to_vec(&marker).unwrap()).unwrap();
        ask(&dir, &id(&t), &sha(&dir), A);
        // No intake in between: the database still says ready.
        assert!(matches!(act_on(&e, &dir, &d), Some(Answer::Refused { .. })));
        assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
        assert_eq!(receipt(&dir)["state"], "mismatch");
        assert_eq!(scan(&d), before);
    }
}

/// Codex's finding (Dec 13): a File request left unanswered while File Butler was closed, then
/// Retry in Content Factory. The run is made again, and File Butler files the new documents on
/// the old press. A request made before the run it would file finished can't be an approval of
/// that run.
#[test]
fn an_unanswered_request_from_before_a_retry_does_not_file_the_new_run() {
    for refresh in [true, false] {
        let e = env();
        let d = drive(&e);
        let before = scan(&d);
        let t = ticket();
        let dir = job(&e, &t, &names(&t), true);
        assert_eq!(e.intake(&dir).state, "ready");
        // Matt presses File; File Butler is closed, so nothing answers it.
        ask(&dir, &id(&t), &sha(&dir), A);
        // Retry: Content Factory sets finished.json aside and leaves file-request.json where it is.
        fs::rename(dir.join(FINISHED), dir.join(".finished-attempt-1.json")).unwrap();
        let mut marker: Value =
            serde_json::from_slice(&fs::read(dir.join(".finished-attempt-1.json")).unwrap())
                .unwrap();
        // The new run finishes after the press.
        marker["attempt"] = json!(2);
        marker["finishedAt"] = json!("2026-12-05T10:00:00Z");
        fs::write(dir.join(FINISHED), serde_json::to_vec(&marker).unwrap()).unwrap();
        // On startup intake runs first. A watcher may still see the previous Ready row.
        if refresh {
            assert_eq!(e.intake(&dir).state, "ready");
        }
        let a = act_on(&e, &dir, &d);
        assert!(
            !matches!(a, Some(Answer::Filed { .. })),
            "the old press filed the regenerated documents: {a:?}"
        );
        assert_eq!(count(&e, "SELECT COUNT(*) FROM resource_files"), 0);
        assert_eq!(scan(&d), before);
        assert_eq!(receipt(&dir)["fileRequestId"], A);
        assert!(request_problem(&receipt(&dir))
            .unwrap()
            .contains("Press File again"));
        assert_eq!(act_on(&e, &dir, &d), None);
        ask_at(&dir, &id(&t), &sha(&dir), B, "2026-12-05T10:00:01Z");
        assert_eq!(
            act_on(&e, &dir, &d),
            Some(Answer::Filed {
                request_id: B.into(),
                state: "filed".into()
            })
        );
        assert_eq!(act_on(&e, &dir, &d), None);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), 8);
    }
}

#[test]
fn request_time_compares_instants_and_answers_invalid_times_once() {
    for (time, allowed) in [
        ("2026-12-03T15:21:40Z", true),
        ("2026-12-03T10:21:40-05:00", true),
        ("2026-12-03T16:21:39.999+01:00", false),
        ("invalid", false),
    ] {
        let e = env();
        let d = drive(&e);
        let t = ticket();
        let dir = job(&e, &t, &names(&t), true);
        assert_eq!(e.intake(&dir).state, "ready");
        ask_at(&dir, &id(&t), &sha(&dir), A, time);
        let answer = act_on(&e, &dir, &d).unwrap();
        assert_eq!(
            matches!(answer, Answer::Filed { .. }),
            allowed,
            "{time}: {answer:?}"
        );
        assert_eq!(receipt(&dir)["fileRequestId"], A);
        assert_eq!(act_on(&e, &dir, &d), None);
        assert_eq!(
            count(&e, "SELECT COUNT(*) FROM resource_files"),
            if allowed { 8 } else { 0 }
        );
    }
}

#[test]
fn legacy_filing_retries_do_not_require_a_finish_timestamp() {
    for state in ["failed", "partly-filed"] {
        let e = env();
        let d = drive(&e);
        let t = ticket();
        let dir = job(&e, &t, &names(&t), true);
        e.intake(&dir);
        e.db.conn
            .execute(
                "UPDATE generation_jobs SET state=?1, finished_at=NULL WHERE job_id=?2",
                params![state, id(&t)],
            )
            .unwrap();
        ask(&dir, &id(&t), &sha(&dir), A);
        assert_eq!(
            act_on(&e, &dir, &d),
            Some(Answer::Filed {
                request_id: A.into(),
                state: "filed".into()
            })
        );
        assert_eq!(count(&e, "SELECT COUNT(*) FROM revisions"), 8);
    }
}
