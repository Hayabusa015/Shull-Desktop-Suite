use super::*;

/// A WorkWork clone to test against: $WORKWORK_DIR, CI's `.workwork` checkout, or a sibling clone.
/// CI always has one, so there a missing clone fails the test instead of skipping it.
fn clone() -> Option<PathBuf> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let found = std::env::var_os("WORKWORK_DIR")
        .map(PathBuf::from)
        .into_iter()
        .chain([root.join(".workwork"), root.join("../WorkWork")])
        .find(|d| check_clone(d).is_ok());
    if found.is_none() {
        assert!(
            std::env::var_os("CI").is_none(),
            "CI must check out WorkWork for the live-rules tests"
        );
        eprintln!("no WorkWork clone found: skipping");
    }
    found
}

/// A copy of just the rule files, which a test may then edit. No .git, so no commit.
fn copy(from: &Path) -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    for f in RULE_FILES {
        let to = d.path().join(f);
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::copy(from.join(f), to).unwrap();
    }
    d
}

fn edit(dir: &Path, file: &str, from: &str, to: &str) {
    let p = dir.join(file);
    let s = std::fs::read_to_string(&p).unwrap();
    assert!(s.contains(from), "{file} no longer contains {from:?}");
    std::fs::write(p, s.replacen(from, to, 1)).unwrap();
}

/// The pack as JSON, minus when it was committed (git may not be there to say).
fn value(p: &RulePack) -> serde_json::Value {
    let mut v = serde_json::to_value(p).unwrap();
    v.as_object_mut().unwrap().remove("committedAt");
    v
}

#[test]
fn live_rules_equal_the_built_in_pack_at_the_same_commit() {
    let Some(ww) = clone() else { return };
    let builtin = RulePack::embedded();
    if head_commit(&ww).as_deref() != Some(builtin.commit.as_str()) {
        eprintln!(
            "clone isn't at the pinned commit {}: skipping",
            builtin.commit
        );
        return;
    }
    let live = build(&ww).unwrap();
    assert!(live.origin.live);
    assert_eq!(live.origin.fallback_reason, None);
    assert_eq!(
        live.origin.naming_drift, None,
        "the Rust naming port matches shull_name.cjs"
    );
    assert_eq!(value(&live), value(&builtin));
    if !live.committed_at.is_empty() {
        assert_eq!(live.committed_at, builtin.committed_at);
    }
}

#[test]
fn an_edit_to_a_decisions_file_takes_effect_on_reload() {
    let Some(ww) = clone() else { return };
    let d = copy(&ww);
    let before = build(d.path()).unwrap();
    let fp = fingerprint(d.path()).unwrap();
    let short = |p: &RulePack| {
        p.section("physics", "1.3")
            .and_then(|(_, s)| s.short.clone())
    };
    assert_eq!(short(&before).as_deref(), Some("Motion Graphs"));

    edit(
        d.path(),
        "courses/physics/DECISIONS.md",
        "| 1.3 | Motion Graphs |",
        "| 1.3 | Moving Pictures |",
    );
    assert_ne!(fingerprint(d.path()).unwrap(), fp, "the edit is noticed");
    let after = build(d.path()).unwrap();
    assert_eq!(short(&after).as_deref(), Some("Moving Pictures"));
    assert_eq!(after.commit, "", "no .git: no commit claimed");
}

#[test]
fn crlf_line_endings_read_the_same() {
    let Some(ww) = clone() else { return };
    let d = copy(&ww);
    let lf = build(d.path()).unwrap();
    for f in RULE_FILES {
        let p = d.path().join(f);
        let s = std::fs::read_to_string(&p).unwrap().replace("\r\n", "\n");
        std::fs::write(&p, s.replace('\n', "\r\n")).unwrap();
    }
    let crlf = build(d.path()).unwrap();
    assert_eq!(value(&crlf), value(&lf));
}

#[test]
fn no_clone_or_a_missing_clone_uses_the_built_in_pack() {
    let p = load(None);
    assert!(!p.origin.live);
    assert_eq!(
        p.origin.fallback_reason, None,
        "nothing set up is not a failure"
    );

    let gone = std::env::temp_dir().join("no-such-workwork-clone-7f3a");
    let p = load(Some(&gone));
    assert!(!p.origin.live);
    assert_eq!(p.commit, RulePack::embedded().commit);
    assert!(p.origin.fallback_reason.unwrap().contains("doesn't exist"));

    let empty = tempfile::tempdir().unwrap();
    let r = load(Some(empty.path())).origin.fallback_reason.unwrap();
    assert!(r.contains("isn't a WorkWork clone"), "{r}");
}

#[test]
fn broken_curriculum_code_falls_back_with_the_reason() {
    let Some(ww) = clone() else { return };
    let cases = [
        ("export function (", "syntax error"),
        (
            "throw new Error('boom from the clone');",
            "boom from the clone",
        ),
        ("while (true) {}", "failed"),
    ];
    for (code, says) in cases {
        let d = copy(&ww);
        let p = d.path().join("app/curriculum.mjs");
        let s = std::fs::read_to_string(&p).unwrap();
        std::fs::write(&p, format!("{code}\n{s}")).unwrap();
        let pack = load(Some(d.path()));
        assert!(!pack.origin.live, "{code}");
        let reason = pack.origin.fallback_reason.unwrap();
        assert!(reason.contains(says), "{code}: {reason}");
        assert_eq!(pack.commit, RulePack::embedded().commit);
    }
}

#[test]
fn a_change_to_workwork_naming_is_reported_as_drift() {
    let Some(ww) = clone() else { return };
    let d = copy(&ww);
    edit(
        d.path(),
        "templates/shull_name.cjs",
        "physics: \"P\"",
        "physics: \"Q\"",
    );
    let p = build(d.path()).unwrap();
    assert!(p.origin.live);
    let drift = p.origin.naming_drift.expect("drift reported");
    assert!(drift.contains("WorkWork says Q"), "{drift}");
}

#[test]
fn reads_the_commit_from_loose_and_packed_refs() {
    let d = tempfile::tempdir().unwrap();
    let g = d.path().join(".git");
    std::fs::create_dir_all(g.join("refs/heads")).unwrap();
    let a = "a".repeat(40);
    let b = "b".repeat(40);
    std::fs::write(g.join("HEAD"), "ref: refs/heads/main\n").unwrap();
    std::fs::write(
        g.join("packed-refs"),
        format!("# pack-refs\n{b} refs/heads/main\n"),
    )
    .unwrap();
    assert_eq!(head_commit(d.path()), Some(b.clone()));
    std::fs::write(g.join("refs/heads/main"), format!("{a}\n")).unwrap();
    assert_eq!(head_commit(d.path()), Some(a.clone()));
    std::fs::write(g.join("HEAD"), format!("{b}\n")).unwrap();
    assert_eq!(head_commit(d.path()), Some(b));
    std::fs::write(g.join("HEAD"), "garbage").unwrap();
    assert_eq!(head_commit(d.path()), None);
}
