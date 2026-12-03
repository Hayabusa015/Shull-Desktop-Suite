//! Provider B against a fake Drive server.
//!   AT8  a new revision updates the same Drive file (PATCH files/{id}, no create)
//!   AT9  an interrupted upload resumes without duplicates: killed mid-upload, and finished with the
//!        response lost; one remote file with the right md5 either way
//! plus folder layout, moves, manifests, token refresh and the host allow-list.
mod fake;

use drive_api::{DriveApi, Endpoints, MemoryStore, OAuthClient, Options, TokenStore};
use drive_provider::{
    md5_of, sha256_of, BackupJob, BackupProvider, ProviderError, PutOutcome, RemoteMapping,
    Verification,
};
use std::cell::RefCell;
use std::fs;
use std::path::Path;

fn client() -> OAuthClient {
    OAuthClient {
        client_id: "test-client".into(),
        client_secret: None,
    }
}

fn api(f: &fake::Fake, signed_in: bool, resumable_from: u64) -> DriveApi {
    let store = MemoryStore::default();
    if signed_in {
        store.set("refresh-1").unwrap();
    }
    let boot = DriveApi::new(
        Endpoints::local(&f.base),
        client(),
        Box::new(MemoryStore(std::sync::Mutex::new(store.get()))),
        "root".into(),
        "x".into(),
        Options::default(),
    );
    let folder = if signed_in {
        boot.ensure_profile_folder("Teaching").unwrap()
    } else {
        "none".into()
    };
    DriveApi::new(
        Endpoints::local(&f.base),
        client(),
        Box::new(store),
        folder,
        "Google Drive › Shull File Butler › Teaching".into(),
        Options {
            resumable_from,
            chunk: 1000,
        },
    )
}

fn job(src: &Path, rev: &str, path: &str) -> BackupJob {
    BackupJob {
        id: "j".into(),
        resource_id: "R1".into(),
        resource_file_id: "F1".into(),
        revision_id: rev.into(),
        variant_id: "V1".into(),
        profile_id: "P".into(),
        library_path: path.into(),
        sha256: sha256_of(src).unwrap(),
        md5: md5_of(src).unwrap(),
        size: fs::metadata(src).unwrap().len(),
        resumable_session: None,
    }
}

fn creates(f: &fake::Fake) -> usize {
    f.state
        .lock()
        .unwrap()
        .calls
        .iter()
        .filter(|c| c.starts_with("POST /upload/drive/v3/files"))
        .count()
}

#[test]
fn folders_are_file_butlers_own_and_mirror_the_library() {
    let f = fake::start();
    let a = api(&f, true, u64::MAX);
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("lab.pdf");
    fs::write(&src, b"lab v1").unwrap();
    let out = a
        .put(
            &job(&src, "REV1", "Physics/Unit 01/1.3 Lab.pdf"),
            &src,
            None,
            &|_| {},
        )
        .unwrap();
    let PutOutcome::Confirmed { remote_id } = out else {
        panic!()
    };
    let g = f.state.lock().unwrap();
    let name_of = |id: &str| g.files[id].name.clone();
    let file = &g.files[&remote_id];
    assert_eq!(file.name, "1.3 Lab.pdf");
    assert_eq!(file.app["butlerRevisionId"], "REV1");
    // Shull File Butler / Teaching / Physics / Unit 01 / 1.3 Lab.pdf
    let mut chain = vec![];
    let mut cur = file.parents[0].clone();
    while cur != "root" {
        chain.push(name_of(&cur));
        cur = g.files[&cur].parents[0].clone();
    }
    chain.reverse();
    assert_eq!(
        chain,
        vec!["Shull File Butler", "Teaching", "Physics", "Unit 01"]
    );
    assert!(
        a.ensure_profile_folder("SHULL Science").is_err(),
        "never WorkWork's library"
    );
}

#[test]
fn at8_a_new_revision_patches_the_same_drive_file() {
    let f = fake::start();
    let a = api(&f, true, u64::MAX);
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("lab.pdf");
    fs::write(&src, b"lab v1").unwrap();
    let PutOutcome::Confirmed { remote_id } = a
        .put(
            &job(&src, "REV1", "Physics/1.3 Lab.pdf"),
            &src,
            None,
            &|_| {},
        )
        .unwrap()
    else {
        panic!()
    };
    f.state.lock().unwrap().calls.clear();
    fs::write(&src, b"lab v2, longer").unwrap();
    let m = RemoteMapping {
        resource_file_id: "F1".into(),
        remote_id: remote_id.clone(),
    };
    let PutOutcome::Confirmed { remote_id: id2 } = a
        .put(
            &job(&src, "REV2", "Physics/1.3 Lab.pdf"),
            &src,
            Some(&m),
            &|_| {},
        )
        .unwrap()
    else {
        panic!()
    };
    assert_eq!(id2, remote_id);
    let calls = f.state.lock().unwrap().calls.clone();
    assert!(calls.iter().any(|c| c == &format!("PATCH /upload/drive/v3/files/{remote_id}?uploadType=multipart")), "{calls:?}");
    assert_eq!(creates(&f), 0, "no create for revision 2: {calls:?}");
    let g = f.state.lock().unwrap();
    assert_eq!(g.real_files().len(), 1);
    assert_eq!(g.files[&remote_id].data, b"lab v2, longer");
    drop(g);
    // Moved in the library: same Drive file, new folder.
    let PutOutcome::Confirmed { remote_id: id3 } = a
        .put(
            &job(&src, "REV2b", "Physics/Unit 01/1.3 Lab.pdf"),
            &src,
            Some(&m),
            &|_| {},
        )
        .unwrap()
    else {
        panic!()
    };
    assert_eq!(id3, remote_id);
    let g = f.state.lock().unwrap();
    let parent = &g.files[&remote_id].parents;
    assert_eq!(parent.len(), 1);
    assert_eq!(g.files[&parent[0]].name, "Unit 01");
    drop(g);
    // Lost mapping (database rebuilt): found again by its file id, still no duplicate.
    fs::write(&src, b"lab v3").unwrap();
    let PutOutcome::Confirmed { remote_id: id4 } = a
        .put(
            &job(&src, "REV3", "Physics/Unit 01/1.3 Lab.pdf"),
            &src,
            None,
            &|_| {},
        )
        .unwrap()
    else {
        panic!()
    };
    assert_eq!(id4, remote_id);
    assert_eq!(f.state.lock().unwrap().real_files().len(), 1);
    assert_eq!(
        a.verify(&m, "", &md5_of(&src).unwrap()).unwrap(),
        Verification::Confirmed
    );
}

#[test]
fn at9_killed_mid_upload_resumes_the_same_session() {
    let f = fake::start();
    let a = api(&f, true, 1); // everything resumable, 1000-byte chunks
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("slides.pptx");
    let bytes: Vec<u8> = (0..5500u32).map(|i| (i % 251) as u8).collect();
    fs::write(&src, &bytes).unwrap();
    f.state.lock().unwrap().drop_after_bytes = Some(2500);
    let saved = RefCell::new(None::<String>);
    let mut j = job(&src, "REV1", "Chemistry/7.1 Slides.pptx");
    let err = a
        .put(&j, &src, None, &|s| {
            *saved.borrow_mut() = Some(s.to_string())
        })
        .unwrap_err();
    assert!(matches!(err, ProviderError::Offline(_)), "{err:?}");
    let session = saved
        .borrow()
        .clone()
        .expect("session saved before the first byte");
    // "Restart": a new provider instance with the session from the job row.
    let a2 = DriveApi::new(
        Endpoints::local(&f.base),
        client(),
        Box::new(MemoryStore(std::sync::Mutex::new(Some("refresh-1".into())))),
        a_folder(&f),
        "x".into(),
        Options {
            resumable_from: 1,
            chunk: 1000,
        },
    );
    j.resumable_session = Some(session);
    let PutOutcome::Confirmed { remote_id } = a2
        .put(&j, &src, None, &|_| panic!("no new session"))
        .unwrap()
    else {
        panic!()
    };
    let g = f.state.lock().unwrap();
    assert_eq!(g.real_files().len(), 1);
    assert_eq!(
        fake::md5_hex(&g.files[&remote_id].data),
        md5_of(&src).unwrap()
    );
    assert_eq!(
        g.calls
            .iter()
            .filter(|c| c.contains("uploadType=resumable"))
            .count(),
        1,
        "one session only: {:?}",
        g.calls
    );
}

fn a_folder(f: &fake::Fake) -> String {
    let g = f.state.lock().unwrap();
    g.files
        .iter()
        .find(|(_, x)| x.folder && x.name == "Teaching")
        .map(|(id, _)| id.clone())
        .unwrap()
}

#[test]
fn at9_finished_upload_with_lost_response_is_not_sent_again() {
    for resumable_from in [1u64, u64::MAX] {
        let f = fake::start();
        let a = api(&f, true, resumable_from);
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("quiz.docx");
        fs::write(&src, vec![7u8; 3200]).unwrap();
        f.state.lock().unwrap().lose_final_response = true;
        let j = job(&src, "REV1", "Chemistry/7.3 Quiz A.docx");
        if resumable_from == 1 {
            assert!(
                a.put(&j, &src, None, &|_| {}).is_err(),
                "the answer was lost"
            );
            // Retried without the session (as if it were never saved): reconciled by butlerRevisionId.
            let PutOutcome::Confirmed { .. } = a.put(&j, &src, None, &|_| {}).unwrap() else {
                panic!()
            };
            let g = f.state.lock().unwrap();
            assert_eq!(g.real_files().len(), 1, "one remote file");
            assert_eq!(
                g.calls
                    .iter()
                    .filter(|c| c.contains("uploadType=resumable"))
                    .count(),
                1,
                "nothing re-sent: {:?}",
                g.calls
            );
        } else {
            f.state.lock().unwrap().lose_final_response = false;
            a.put(&j, &src, None, &|_| {}).unwrap();
            a.put(&j, &src, None, &|_| {}).unwrap(); // a duplicate retry of a finished job
            assert_eq!(f.state.lock().unwrap().real_files().len(), 1);
        }
    }
}

#[test]
fn manifests_round_trip_and_update_in_place() {
    let f = fake::start();
    let a = api(&f, true, u64::MAX);
    let id = a.put_manifest("R1", br#"{"v":1}"#, None).unwrap();
    let id2 = a.put_manifest("R1", br#"{"v":2}"#, Some(&id)).unwrap();
    assert_eq!(id, id2);
    let id3 = a.put_manifest("R1", br#"{"v":3}"#, None).unwrap();
    assert_eq!(id, id3, "found again by app property");
    a.put_manifest("R2", br#"{"w":1}"#, None).unwrap();
    let mut ms = a.list_manifests().unwrap();
    ms.sort();
    assert_eq!(ms, vec![br#"{"v":3}"#.to_vec(), br#"{"w":1}"#.to_vec()]);
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("a.txt");
    fs::write(&src, b"hello").unwrap();
    let PutOutcome::Confirmed { remote_id } = a
        .put(&job(&src, "REV1", "Notes/a.txt"), &src, None, &|_| {})
        .unwrap()
    else {
        panic!()
    };
    let back = d.path().join("back.txt");
    a.fetch(&remote_id, &back).unwrap();
    assert_eq!(fs::read(back).unwrap(), b"hello");
}

#[test]
fn signed_out_and_expired_tokens() {
    let f = fake::start();
    let out = api(&f, false, u64::MAX);
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("a.txt");
    fs::write(&src, b"x").unwrap();
    assert!(matches!(
        out.put(&job(&src, "R", "a.txt"), &src, None, &|_| {}),
        Err(ProviderError::AuthRequired)
    ));
    let a = api(&f, true, u64::MAX);
    f.state.lock().unwrap().expire_token_once = true;
    assert!(
        matches!(
            a.put(&job(&src, "R", "a.txt"), &src, None, &|_| {})
                .unwrap(),
            PutOutcome::Confirmed { .. }
        ),
        "a 401 refreshes the token once and retries"
    );
    let gone = RemoteMapping {
        resource_file_id: "F1".into(),
        remote_id: "nope".into(),
    };
    assert_eq!(a.verify(&gone, "", "").unwrap(), Verification::Missing);
}

#[test]
fn offline_is_reported_as_offline() {
    let a = DriveApi::new(
        Endpoints::local("http://127.0.0.1:9"),
        client(),
        Box::new(MemoryStore(std::sync::Mutex::new(Some("r".into())))),
        "f".into(),
        "x".into(),
        Options::default(),
    );
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("a.txt");
    fs::write(&src, b"x").unwrap();
    assert!(matches!(
        a.put(&job(&src, "R", "a.txt"), &src, None, &|_| {}),
        Err(ProviderError::Offline(_))
    ));
}

/// Acceptance test 18's network half: this crate only knows Google's hosts.
#[test]
fn only_google_hosts_are_contacted() {
    let src = fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let re = regex::Regex::new(r#"https?://[A-Za-z0-9.\-]+"#).unwrap();
    let hosts: std::collections::BTreeSet<String> =
        re.find_iter(&src).map(|m| m.as_str().to_string()).collect();
    let allowed = [
        "https://accounts.google.com",
        "https://oauth2.googleapis.com",
        "https://www.googleapis.com",
        "http://127.0.0.1",
    ];
    for h in &hosts {
        assert!(
            allowed.contains(&h.as_str()),
            "unexpected host in drive-api: {h}"
        );
    }
    assert!(
        src.contains(r#"SCOPE: &str = "https://www.googleapis.com/auth/drive.file""#),
        "drive.file scope only"
    );
}

#[test]
fn sign_in_uses_pkce_and_a_loopback_redirect_and_stores_the_refresh_token() {
    let f = fake::start();
    let store = MemoryStore::default();
    let opened = std::sync::Mutex::new(String::new());
    let open = |url: &str| -> Result<(), String> {
        *opened.lock().unwrap() = url.to_string();
        let q: std::collections::HashMap<String, String> = url
            .split_once('?')
            .unwrap()
            .1
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .map(|(k, v)| {
                (
                    k.to_string(),
                    percent_encoding::percent_decode_str(v)
                        .decode_utf8_lossy()
                        .to_string(),
                )
            })
            .collect();
        assert_eq!(q["scope"], "https://www.googleapis.com/auth/drive.file");
        assert_eq!(q["code_challenge_method"], "S256");
        let (redirect, state) = (q["redirect_uri"].clone(), q["state"].clone());
        assert!(redirect.starts_with("http://127.0.0.1:"));
        // The browser comes back to the loopback address with a code.
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(100));
            let _ = ureq::get(&format!("{redirect}/?state={state}&code=good-code")).call();
        });
        Ok(())
    };
    drive_api::sign_in(
        &Endpoints::local(&f.base),
        &client(),
        &store,
        &open,
        std::time::Duration::from_secs(10),
    )
    .unwrap();
    assert_eq!(store.get().as_deref(), Some("refresh-from-code"));
    assert!(opened
        .lock()
        .unwrap()
        .starts_with(&format!("{}/auth?", f.base)));
}
