//! Phase 3 engine tests: identity and variants (AT5, AT6, AT7), the version store and pruning
//! (AT4), in-place edits and the identity stamp (AT3), lineage and forks (AT12), and ambiguous
//! matches (AT13). End-to-end pipeline tests live in tests/acceptance.rs.
use super::*;
use crate::docprops::tests::write_office;
use file_registry::open_profile_db;
use std::io;

struct Bin(PathBuf);
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        let n = fs::read_dir(&self.0)?.count();
        fs::rename(
            src,
            self.0.join(format!(
                "{n}-{}",
                src.file_name().unwrap().to_string_lossy()
            )),
        )
    }
}

struct T {
    d: tempfile::TempDir,
    db: ProfileDb,
    lib: Library,
    pack: RulePack,
    bin: Bin,
}

fn t() -> T {
    let d = tempfile::tempdir().unwrap();
    let db = open_profile_db(&d.path().join("p.db")).unwrap();
    let lib = Library::new(d.path().join("Lib")).unwrap();
    let bin = Bin(d.path().join("bin"));
    T {
        db,
        lib,
        pack: RulePack::embedded(),
        bin,
        d,
    }
}

impl T {
    fn r(&self) -> Revs<'_> {
        Revs {
            db: &self.db,
            lib: &self.lib,
            pack: Some(&self.pack),
            release: &self.bin,
        }
    }
    fn put(&self, rel: &str, bytes: &[u8]) -> String {
        let p = self.lib.root().join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        sha256_file(&p).unwrap()
    }
    fn download(&self, name: &str, bytes: &[u8]) -> (PathBuf, String) {
        let p = self.d.path().join("Downloads").join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        let s = sha256_file(&p).unwrap();
        (p, s)
    }
    fn id(&self, rel: &str) -> Identity {
        identity(
            Some(&self.pack),
            rel,
            course_of_path(Some(&self.pack), rel).as_deref(),
        )
    }
    fn reg(&self, rel: &str, bytes: &[u8]) -> Registered {
        let sha = self.put(rel, bytes);
        let id = self.id(rel);
        let attach = match match_incoming(
            &self.r(),
            &Incoming {
                path: &self.lib.root().join(rel),
                sha: "-",
                identity: &id,
            },
        )
        .unwrap()
        {
            Match::Attach { resource_id } => Some(resource_id),
            _ => None,
        };
        register(&self.r(), rel, &sha, &id, attach.as_deref(), true, false).unwrap()
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }
    fn bin_count(&self) -> usize {
        fs::read_dir(&self.bin.0).map(|d| d.count()).unwrap_or(0)
    }
}

const LAB: &str = "Physics/1.3 Lab - Motion Graphs.pdf";

#[test]
fn identity_reads_workwork_names_and_falls_back_to_folder_and_name() {
    let x = t();
    let a = x.id(LAB);
    assert_eq!(a.ident_key, "t|physics|section|1.3|lab");
    assert_eq!(
        (a.is_key, a.version.as_str(), a.format_role),
        (false, "", "export")
    );
    let p = identity(None, "Receipts/Groceries (2).pdf", None);
    assert_eq!(p.ident_key, "p|receipts/groceries");
    assert_eq!(p.title, "Groceries");
}

#[test]
fn at5_answer_key_is_a_variant_not_a_revision() {
    let x = t();
    let lab = x.reg("Physics/1.3 Lab - Motion Graphs.pdf", b"lab");
    let key = x.reg("Physics/1.3 Lab Key - Motion Graphs.pdf", b"key");
    assert_eq!(lab.resource_id, key.resource_id, "same resource");
    assert_ne!(lab.file_id, key.file_id);
    assert_eq!(x.count("SELECT COUNT(*) FROM variants"), 2);
    assert_eq!(
        x.count("SELECT COUNT(*) FROM revisions WHERE parent_revision_id IS NOT NULL"),
        0,
        "no revision link"
    );
}

#[test]
fn at6_modified_assessment_stays_distinct() {
    let x = t();
    let a = x.reg("Physics/Unit 2 Test.pdf", b"test");
    let m = x.reg("Physics/Unit 2 Test - Modified.pdf", b"modified test");
    assert_eq!(a.resource_id, m.resource_id);
    let v: Vec<String> = {
        let mut q =
            x.db.conn
                .prepare("SELECT differentiation FROM variants ORDER BY differentiation")
                .unwrap();
        let v = q
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        v
    };
    assert_eq!(v, vec!["".to_string(), "modified".to_string()]);
    // A new copy of the modified test is a revision of the modified test only.
    let (p, s) = x.download("Unit 2 Test - Modified.pdf", b"modified test v2");
    let id = x.id("Physics/Unit 2 Test - Modified.pdf");
    assert_eq!(
        match_incoming(
            &x.r(),
            &Incoming {
                path: &p,
                sha: &s,
                identity: &id
            }
        )
        .unwrap(),
        Match::Revision {
            file_id: m.file_id,
            why: "same course, section, type, version and format".into()
        }
    );
}

#[test]
fn at7_word_and_pdf_export_share_one_variant() {
    let x = t();
    let src = x.d.path().join("w.docx");
    write_office(&src, "Motion Graphs", "Matt", "2026-11-01T10:00:00Z");
    let w = x.reg(
        "Physics/1.3 Lab - Motion Graphs.docx",
        &fs::read(&src).unwrap(),
    );
    let p = x.reg("Physics/1.3 Lab - Motion Graphs.pdf", b"%PDF export");
    assert_eq!(w.resource_id, p.resource_id);
    let vids: Vec<String> = {
        let mut q = x
            .db
            .conn
            .prepare(
                "SELECT variant_id || '|' || format_role FROM resource_files ORDER BY format_role",
            )
            .unwrap();
        let v = q
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        v
    };
    assert_eq!(vids.len(), 2);
    assert_eq!(
        vids[0].split('|').next(),
        vids[1].split('|').next(),
        "one variant, two formats: {vids:?}"
    );
    let h = history(&x.r(), "Physics/1.3 Lab - Motion Graphs.docx")
        .unwrap()
        .unwrap();
    assert_eq!(h.formats.len(), 1);
    assert_eq!(h.formats[0].extension, "pdf");
}

#[test]
fn at4_current_plus_five_kept_older_to_recycle_bin_pinned_exempt() {
    let x = t();
    let first = x.reg(LAB, b"v1");
    // Pin the first version; it must survive however many follow.
    set_pinned(&x.db, &first.revision_id, true).unwrap();
    for i in 2..=9 {
        let (p, s) = x.download(&format!("v{i}.pdf"), format!("v{i}").as_bytes());
        apply(&x.r(), &first.file_id, &p, &s, Provenance::Ingest, true).unwrap();
        assert!(!p.exists(), "the download is released");
    }
    // 9 revisions: current (v9) + 5 previous (v4..v8) + pinned v1 kept; v2, v3 pruned.
    assert_eq!(fs::read(x.lib.root().join(LAB)).unwrap(), b"v9");
    assert_eq!(
        x.count("SELECT COUNT(*) FROM revisions WHERE state='current'"),
        1
    );
    assert_eq!(
        x.count("SELECT COUNT(*) FROM revisions WHERE state='archived'"),
        6
    );
    assert_eq!(
        x.count("SELECT COUNT(*) FROM revisions WHERE state='pruned'"),
        2
    );
    assert_eq!(
        x.count("SELECT COUNT(*) FROM revisions WHERE state='archived' AND pinned=1"),
        1
    );
    let stored = fs::read_dir(
        x.lib
            .root()
            .join(".butler/versions")
            .join(&first.resource_id),
    )
    .unwrap()
    .count();
    assert_eq!(stored, 7, "current + 5 + pinned are in the store");
    // 8 downloads released + 2 pruned versions, all in the (fake) Recycle Bin, none deleted.
    assert_eq!(x.bin_count(), 10);
    let h = history(&x.r(), LAB).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 9);
    assert!(h
        .revisions
        .iter()
        .filter(|r| r.state == "archived")
        .all(|r| r.restorable));
}

#[test]
fn restore_brings_back_an_earlier_version_and_keeps_the_current_one() {
    let x = t();
    let first = x.reg(LAB, b"v1");
    let (p, s) = x.download("v2.pdf", b"v2");
    apply(&x.r(), &first.file_id, &p, &s, Provenance::Ingest, true).unwrap();
    restore(&x.r(), &first.revision_id, true).unwrap();
    assert_eq!(fs::read(x.lib.root().join(LAB)).unwrap(), b"v1");
    let h = history(&x.r(), LAB).unwrap().unwrap();
    assert_eq!(
        h.revisions
            .iter()
            .map(|r| r.provenance.as_str())
            .collect::<Vec<_>>(),
        vec!["restore", "ingest", "ingest"]
    );
    assert!(h.revisions[1].restorable, "v2 can be restored in turn");
    assert!(
        restore(&x.r(), &h.revisions[0].id, true).is_err(),
        "current can't be restored onto itself"
    );
}

#[test]
fn at3_in_place_edit_and_stamped_copy_keep_resource_identity() {
    let x = t();
    let doc = "Physics/1.3 Lab - Motion Graphs.docx";
    let src = x.d.path().join("w.docx");
    write_office(&src, "Motion Graphs", "Matt", "2026-11-01T10:00:00Z");
    let reg = x.reg(doc, &fs::read(&src).unwrap());
    // Filing stamped the document with its identity.
    let st = docprops::read_stamp(&x.lib.root().join(doc)).unwrap();
    assert_eq!(st.resource_id.as_deref(), Some(reg.resource_id.as_str()));
    assert_eq!(st.revision.as_deref(), Some(reg.revision_id.as_str()));

    // (a) Edited in place (Word keeps custom properties when it saves).
    let edited = x.d.path().join("edited.docx");
    write_office(&edited, "Motion Graphs", "Matt", "2026-11-02T10:00:00Z");
    docprops::write_stamped(&edited, &x.lib.root().join(doc), &st).unwrap();
    let s = sweep(&x.r()).unwrap();
    assert_eq!(s.in_place, 1);
    let h = history(&x.r(), doc).unwrap().unwrap();
    assert_eq!(h.resource_id, reg.resource_id);
    assert_eq!(h.revisions[0].provenance, "in-place");
    assert!(
        h.revisions[1].restorable,
        "the version before the edit is in the store"
    );

    // (b) A copy taken elsewhere, renamed, comes back carrying the stamp.
    let away = x.d.path().join("away.docx");
    write_office(&away, "Motion Graphs", "Matt", "2026-11-03T10:00:00Z");
    let (p, _) = x.download("my lab copy.docx", b"");
    docprops::write_stamped(&away, &p, &st).unwrap();
    let sha = sha256_file(&p).unwrap();
    let unrelated = identity(Some(&x.pack), "Downloads/my lab copy.docx", None);
    match match_incoming(
        &x.r(),
        &Incoming {
            path: &p,
            sha: &sha,
            identity: &unrelated,
        },
    )
    .unwrap()
    {
        Match::Revision { file_id, .. } => {
            assert_eq!(file_id, reg.file_id);
            let head = file_by_id(&x.db, &file_id).unwrap().unwrap().head.unwrap();
            assert_eq!(
                order(
                    &x.db,
                    &head,
                    st.revision.as_deref(),
                    Some("2026-11-03T10:00:00Z")
                ),
                Order::Newer
            );
            apply(&x.r(), &file_id, &p, &sha, Provenance::Ingest, true).unwrap();
        }
        m => panic!("expected a revision, got {m:?}"),
    }
    assert_eq!(x.count("SELECT COUNT(*) FROM resources"), 1);
    assert_eq!(x.count("SELECT COUNT(*) FROM revisions"), 3);
}

#[test]
fn at12_fork_resolves_by_document_date_and_the_loser_is_kept_first() {
    let x = t();
    let doc = "Physics/1.3 Lab - Motion Graphs.docx";
    let base = x.d.path().join("base.docx");
    write_office(&base, "Motion Graphs", "Matt", "2026-11-01T10:00:00Z");
    let reg = x.reg(doc, &fs::read(&base).unwrap());
    let st = docprops::read_stamp(&x.lib.root().join(doc)).unwrap();
    // Home edit and school edit both descend from the filed revision.
    let mk = |name: &str, when: &str| -> (PathBuf, String) {
        let raw = x.d.path().join(format!("raw-{name}"));
        write_office(&raw, "Motion Graphs", "Matt", when);
        let (p, _) = x.download(name, b"");
        docprops::write_stamped(&raw, &p, &st).unwrap();
        let s = sha256_file(&p).unwrap();
        (p, s)
    };
    let (home, hs) = mk("home.docx", "2026-11-05T20:00:00Z");
    let (school, ss) = mk("school.docx", "2026-11-05T08:00:00Z");
    let head = file_by_id(&x.db, &reg.file_id)
        .unwrap()
        .unwrap()
        .head
        .unwrap();
    assert_eq!(
        order(
            &x.db,
            &head,
            st.revision.as_deref(),
            Some("2026-11-05T20:00:00Z")
        ),
        Order::Newer,
        "fast-forward"
    );
    apply(&x.r(), &reg.file_id, &home, &hs, Provenance::Ingest, true).unwrap();
    // The school copy is a sibling of the home edit (same parent): a fork, and it is older.
    let head = file_by_id(&x.db, &reg.file_id)
        .unwrap()
        .unwrap()
        .head
        .unwrap();
    assert_eq!(
        order(
            &x.db,
            &head,
            st.revision.as_deref(),
            Some("2026-11-05T08:00:00Z")
        ),
        Order::Older
    );
    keep_as_history(&x.r(), &reg.file_id, &school, &ss).unwrap();
    assert_eq!(
        docprops::read(&x.lib.root().join(doc))
            .unwrap()
            .modified
            .as_deref(),
        Some("2026-11-05T20:00:00Z"),
        "the newer edit stays current"
    );
    // Both losers (the original and the school copy) are in the store and restorable.
    let h = history(&x.r(), doc).unwrap().unwrap();
    assert_eq!(h.revisions.iter().filter(|r| r.restorable).count(), 2);
    // Dates within the skew margin, or a fork without dates, are never decided by guess.
    assert_eq!(
        order(
            &x.db,
            &head,
            st.revision.as_deref(),
            Some("2026-11-05T20:01:00Z")
        ),
        Order::Unclear
    );
    let undated = RevRow {
        doc_modified_at: None,
        ..head.clone()
    };
    assert_eq!(
        order(&x.db, &undated, st.revision.as_deref(), None),
        Order::Unclear
    );
}

#[test]
fn at13_similar_names_and_contradicting_properties_never_become_revisions() {
    let x = t();
    let a = x.d.path().join("a.docx");
    write_office(&a, "Density", "Matt", "2026-11-01T10:00:00Z");
    x.reg(
        "Physics/1.3 Lab - Motion Graphs.docx",
        &fs::read(&a).unwrap(),
    );
    // A similar name (different descriptor) is a different variant, not a revision.
    let (p, s) = x.download("1.3 Lab - Motion Graphs Day 2.docx", b"day 2");
    let id = x.id("Physics/1.3 Lab - Motion Graphs Day 2.docx");
    assert!(matches!(
        match_incoming(
            &x.r(),
            &Incoming {
                path: &p,
                sha: &s,
                identity: &id
            }
        )
        .unwrap(),
        Match::Attach { .. }
    ));
    // Same name but a different author inside: ask.
    let other = x.d.path().join("other.docx");
    write_office(&other, "Density", "Someone Else", "2026-11-09T10:00:00Z");
    let s2 = sha256_file(&other).unwrap();
    let id2 = x.id("Physics/1.3 Lab - Motion Graphs.docx");
    assert!(matches!(
        match_incoming(
            &x.r(),
            &Incoming {
                path: &other,
                sha: &s2,
                identity: &id2
            }
        )
        .unwrap(),
        Match::Ambiguous { .. }
    ));
    // Two library documents with the same identity: ask rather than pick one.
    let x2 = t();
    x2.put("Physics/A/1.3 Lab - Motion Graphs.pdf", b"one");
    x2.put("Physics/B/1.3 Lab - Motion Graphs.pdf", b"two");
    sweep(&x2.r()).unwrap();
    let (p3, s3) = x2.download("1.3 Lab - Motion Graphs.pdf", b"three");
    let id3 = x2.id("Physics/1.3 Lab - Motion Graphs.pdf");
    assert!(matches!(
        match_incoming(
            &x2.r(),
            &Incoming {
                path: &p3,
                sha: &s3,
                identity: &id3
            }
        )
        .unwrap(),
        Match::Ambiguous { .. }
    ));
}

#[test]
fn at2_identical_bytes_are_one_resource_with_one_revision() {
    let x = t();
    x.reg(LAB, b"same");
    for n in ["1.3 Lab - Motion Graphs (1).pdf", "whatever.pdf"] {
        let (p, s) = x.download(n, b"same");
        let id = x.id(&format!("Physics/{n}"));
        assert!(matches!(
            match_incoming(
                &x.r(),
                &Incoming {
                    path: &p,
                    sha: &s,
                    identity: &id
                }
            )
            .unwrap(),
            Match::Duplicate(Known::InLibrary(_))
        ));
    }
    assert_eq!(x.count("SELECT COUNT(*) FROM resources"), 1);
    assert_eq!(x.count("SELECT COUNT(*) FROM revisions"), 1);
}

#[test]
fn older_revision_bytes_are_recognised_and_stamping_keeps_the_original_hash() {
    let x = t();
    let src = x.d.path().join("w.docx");
    write_office(&src, "Motion Graphs", "Matt", "2026-11-01T10:00:00Z");
    let raw = fs::read(&src).unwrap();
    let raw_sha = sha256_file(&src).unwrap();
    let reg = x.reg("Physics/1.3 Lab - Motion Graphs.docx", &raw);
    assert_ne!(reg.sha, raw_sha, "stamping changed the bytes");
    // Downloading the unstamped original again is still a duplicate.
    assert!(matches!(
        lookup_hash(&x.db, &raw_sha).unwrap(),
        Some(Known::InLibrary(_))
    ));
    let (p, s) = x.download("v2.docx", b"not office v2");
    apply(&x.r(), &reg.file_id, &p, &s, Provenance::Ingest, true).unwrap();
    assert!(matches!(
        lookup_hash(&x.db, &reg.sha).unwrap(),
        Some(Known::OlderRevision { .. })
    ));
}

#[test]
fn sweep_adopts_follows_moves_and_archives_missing() {
    let x = t();
    x.put("Physics/1.3 Lab - Motion Graphs.pdf", b"lab");
    x.put("Physics/1.3 Lab - Motion Graphs.docx", b"not really office");
    x.put("Notes/todo.txt", b"todo");
    let s = sweep(&x.r()).unwrap();
    assert_eq!(s.adopted, 3);
    assert_eq!(
        x.count("SELECT COUNT(*) FROM resources"),
        2,
        "lab pdf + docx share a resource"
    );
    // Adoption doesn't modify files (no stamp).
    assert_eq!(
        fs::read(x.lib.root().join("Notes/todo.txt")).unwrap(),
        b"todo"
    );
    // Moved outside File Butler.
    fs::create_dir_all(x.lib.root().join("Archive")).unwrap();
    fs::rename(
        x.lib.root().join("Notes/todo.txt"),
        x.lib.root().join("Archive/todo.txt"),
    )
    .unwrap();
    let s = sweep(&x.r()).unwrap();
    assert_eq!((s.moved, s.adopted), (1, 0));
    assert!(file_by_path(&x.db, "Archive/todo.txt").unwrap().is_some());
    // Deleted.
    fs::remove_file(x.lib.root().join("Archive/todo.txt")).unwrap();
    assert_eq!(sweep(&x.r()).unwrap().missing, 1);
    // A clean sweep does nothing.
    let s = sweep(&x.r()).unwrap();
    assert_eq!((s.adopted, s.in_place, s.moved, s.missing), (0, 0, 0, 0));
}

#[test]
fn epoch_parsing() {
    assert_eq!(epoch_secs("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(epoch_secs("2026-11-01T10:00:00.25Z"), Some(1793527200));
    assert_eq!(epoch_secs("garbage"), None);
}

/// Power lost part-way through `apply`. The steps are ordered so that every crash point leaves the
/// library consistent and loses nothing: (a) after the new version was stored but before the file
/// was replaced: nothing visible changed, the orphan copy is harmless; (b) after the file was
/// replaced but before the database recorded it: the next sweep records it as an edit, and the
/// version it replaced is still in the store.
#[test]
fn power_loss_during_a_replacement_loses_nothing() {
    let x = t();
    let first = x.reg(LAB, b"v1");
    let abs = x.lib.root().join(LAB);
    let store_dir = x
        .lib
        .root()
        .join(".butler/versions")
        .join(&first.resource_id);
    // (a) The new version's stored copy exists; the replacement never happened.
    fs::write(store_dir.join("ORPHAN.pdf"), b"v2").unwrap();
    let s = sweep(&x.r()).unwrap();
    assert_eq!((s.in_place, s.adopted, s.missing), (0, 0, 0));
    assert_eq!(fs::read(&abs).unwrap(), b"v1");
    // (b) The file was replaced (atomic rename) but the database never heard about it.
    let tmp = x.d.path().join("staged.pdf");
    fs::write(&tmp, b"v2 replaced").unwrap();
    fs::rename(&tmp, &abs).unwrap();
    let s = sweep(&x.r()).unwrap();
    assert_eq!(s.in_place, 1, "recorded on the next library check");
    let h = history(&x.r(), LAB).unwrap().unwrap();
    assert_eq!(h.revisions.len(), 2);
    assert!(
        h.revisions[1].restorable,
        "the replaced version is still in the store"
    );
    restore(&x.r(), &h.revisions[1].id, false).unwrap();
    assert_eq!(fs::read(&abs).unwrap(), b"v1");
}

/// A file held open by another program can't be replaced: nothing changes and the error says why.
#[cfg(windows)]
#[test]
fn a_file_open_in_another_program_is_not_replaced() {
    use std::os::windows::fs::OpenOptionsExt;
    let x = t();
    let first = x.reg(LAB, b"v1");
    let _lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(x.lib.root().join(LAB))
        .unwrap();
    let (p, s) = x.download("v2.pdf", b"v2");
    let err = apply(&x.r(), &first.file_id, &p, &s, Provenance::Ingest, false).unwrap_err();
    assert!(err.contains("Another program has the file open"), "{err}");
    drop(_lock);
    assert_eq!(fs::read(x.lib.root().join(LAB)).unwrap(), b"v1");
    assert!(p.exists(), "the download is untouched");
    assert_eq!(history(&x.r(), LAB).unwrap().unwrap().revisions.len(), 1);
}

#[test]
fn file_errors_read_plainly_whichever_step_they_come_from() {
    let locked = super::e2s(std::io::Error::from_raw_os_error(32));
    assert!(
        locked.starts_with("Another program has the file open"),
        "{locked}"
    );
    let full = super::e2s(std::io::Error::from_raw_os_error(28));
    assert!(full.starts_with("The disk is full"), "{full}");
    assert_eq!(super::e2s("plain text"), "plain text");
    // As it really arrives: through the library layer (hashing the current file).
    let via_lib = super::e2s(file_registry::LibraryError::from(
        std::io::Error::from_raw_os_error(32),
    ));
    assert!(
        via_lib.starts_with("Another program has the file open"),
        "{via_lib}"
    );
}

/// Writes a line in the activity list over and over, on a connection of its own, as the window, the engine
/// and the backup have. Gives the number of lines and the longest wait for one.
fn meanwhile<R>(x: &T, f: impl FnOnce() -> R) -> (R, u32, std::time::Duration) {
    use std::sync::atomic::{AtomicBool, Ordering};
    let (stop, p) = (std::sync::Arc::new(AtomicBool::new(false)), x.db.path.clone());
    let other = std::thread::spawn({
        let stop = stop.clone();
        move || {
            let db = open_profile_db(&p).unwrap();
            let (mut n, mut longest) = (0, std::time::Duration::ZERO);
            while !stop.load(Ordering::SeqCst) {
                let at = std::time::Instant::now();
                db.log_activity("test", "another part of File Butler", None).unwrap();
                longest = longest.max(at.elapsed());
                n += 1;
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            (n, longest)
        }
    });
    let done = f();
    stop.store(true, Ordering::SeqCst);
    let (n, longest) = other.join().unwrap();
    (done, n, longest)
}

#[test]
fn documents_are_recorded_while_other_parts_of_file_butler_write() {
    let x = t();
    let (n, lines, _) = meanwhile(&x, || {
        let at = std::time::Instant::now();
        let mut n = 0;
        while n < 20 || (n < 81 && at.elapsed() < std::time::Duration::from_secs(1)) {
            let section = format!("{}.{}", n / 9 + 1, n % 9 + 1);
            n += 1;
            // The key joins the student copy's document: that is looked up first, then written.
            for of in ["Lab", "Lab Key"] {
                x.reg(&format!("Physics/{section} {of} - Motion Graphs.pdf"), format!("{of} {n}").as_bytes());
            }
        }
        n
    });
    assert!(lines > 10, "{lines}");
    assert_eq!(x.count("SELECT COUNT(*) FROM resource_files"), 2 * n);
    assert_eq!(x.count("SELECT COUNT(*) FROM resources"), n);
}

#[test]
fn the_library_check_lets_other_parts_of_file_butler_write() {
    let mut x = t();
    for n in 1..=700 {
        x.put(&format!("Physics/1.{n} Lab - Motion Graphs.pdf"), n.to_string().as_bytes());
    }
    let commits = index::tests::commits(&mut x.db);
    let at = std::time::Instant::now();
    let (st, lines, longest) = meanwhile(&x, || sweep(&x.r()).unwrap());
    let whole = at.elapsed();
    assert_eq!(st.adopted, 700);
    assert!(lines > 2, "{lines}");
    // A commit for every file keeps the database taken from one to the next on a slow disk, and one commit
    // for all of them keeps it taken for the whole check. How long a wait is depends on the computer.
    let commits = commits.load(std::sync::atomic::Ordering::SeqCst);
    assert!((10..100).contains(&commits), "{commits} commits");
    assert!(longest < std::time::Duration::from_secs(3) || longest < whole / 2, "{longest:?} of {whole:?}");
}

/// The engine and the backup each look through the library when File Butler starts: what one has just
/// started tracking is no trouble to the other.
#[test]
fn two_library_checks_at_once_warn_of_nothing() {
    let x = t();
    for n in 1..=300 {
        x.put(&format!("Physics/1.{n} Lab - Motion Graphs.pdf"), n.to_string().as_bytes());
    }
    index::refresh(&x.db, &x.lib).unwrap(); // both know the files, neither tracks them yet
    let both = std::sync::Barrier::new(2);
    let adopted: u32 = std::thread::scope(|s| {
        let one = || {
            let db = open_profile_db(&x.db.path).unwrap();
            both.wait();
            sweep(&Revs { db: &db, lib: &x.lib, pack: Some(&x.pack), release: &x.bin }).unwrap().adopted
        };
        let (a, b) = (s.spawn(one), s.spawn(one));
        a.join().unwrap() + b.join().unwrap()
    });
    assert_eq!(adopted, 300, "each is started once");
    assert_eq!(x.count("SELECT COUNT(*) FROM activity_events WHERE kind='resource.warning'"), 0);
    assert_eq!(x.count("SELECT COUNT(*) FROM resource_files"), 300);
}

#[test]
fn a_recycled_document_or_folder_is_off_the_list_at_once() {
    let x = t();
    let all = ["Physics/Unit 1/1.1 Lab - A.pdf", "Physics/Unit 1/1.2 Lab - B.pdf", "Physics/Unit 10/10.1 Lab - C.pdf", "Physics/2.1 Lab - D.pdf"];
    for rel in all {
        x.put(rel, rel.as_bytes());
    }
    sweep(&x.r()).unwrap();
    on_recycled(&x.db, "Physics/2.1 Lab - D.pdf");
    assert_eq!(x.count("SELECT COUNT(*) FROM library_files"), 3);
    on_recycled(&x.db, "Physics/Unit 1");
    assert_eq!(x.count("SELECT COUNT(*) FROM library_files WHERE path LIKE 'Physics/Unit 10/%'"), 1);
    assert_eq!(x.count("SELECT COUNT(*) FROM library_files"), 1);
    // They were put back: the next check has them, with the history they had.
    let s = sweep(&x.r()).unwrap();
    assert_eq!((s.adopted, s.missing, x.count("SELECT COUNT(*) FROM library_files")), (0, 0, 4), "{s:?}");
}
