//! Acceptance test 14 (profile isolation), code half. The storage half is in crates/settings.
//!
//! Rule: commands reach profile data only through `AppState::active()` - the one open profile.
//! Opening a profile (`open_profile`, `open_profile_db`, `Library::new`) happens only in state.rs:
//! `AppState::activate` (the UI's one profile, closing the previous one first) and
//! `AppState::restart_engine` (a background watcher's own connection, never handed to the UI) and
//! `AppState::restart_backup` (the backup worker's own connection, never handed to the UI) and
//! `AppState::reseed` (brings a teaching profile's course list up to date when the WorkWork rules
//! reload, then closes it; never handed to the UI) and
//! `AppState::active_apart` (the open library again, for a slow command on its own thread; it takes no
//! library id, so a command still reaches only the open one).
//! This test fails if any other source file in the app opens a profile database or library.

use std::fs;
use std::path::Path;

const FORBIDDEN: &[&str] = &[
    "open_profile(",
    "open_profile_db(",
    "Library::new(",
    "Connection::open(",
];

#[test]
fn only_activate_opens_a_profile() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut offenders = Vec::new();
    for e in fs::read_dir(&src).unwrap() {
        let p = e.unwrap().path();
        let text = fs::read_to_string(&p).unwrap();
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        for f in FORBIDDEN {
            let count = text.matches(f).count();
            let allowed = if name == "state.rs" && *f == "open_profile(" {
                5
            } else {
                0
            };
            if count > allowed {
                offenders.push(format!("{name}: {f} x{count}"));
            }
        }
    }
    assert!(
        offenders.is_empty(),
        "profile data opened outside AppState::activate: {offenders:?}"
    );
}

#[test]
fn activate_closes_previous_profile_before_opening_next() {
    let text =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/state.rs")).unwrap();
    let body = &text[text.find("pub fn activate").unwrap()..];
    let close = body
        .find("self.active = None")
        .expect("activate must close the old profile");
    let open = body.find("open_profile(").unwrap();
    assert!(
        close < open,
        "the old profile must be dropped before the next is opened"
    );
}

#[test]
fn a_slow_command_gets_the_open_library_only() {
    let text =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/state.rs")).unwrap();
    let body = &text[text.find("pub fn active_apart").unwrap()..];
    let body = &body[..body.find("\n    }").unwrap()];
    assert!(body.starts_with("pub fn active_apart(&self) ->"), "it must not take a library id");
    assert!(body.contains(".open_profile(&self.active()?.id, "));
}

#[test]
fn engines_never_reach_the_ui() {
    // The engine map is private to AppState and has no accessor returning an engine or its database.
    let text =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/state.rs")).unwrap();
    assert!(
        text.contains("    engines: HashMap<String, Engine>,"),
        "engines must stay a private field"
    );
    assert!(!text.contains("pub engines"));
    assert!(!text.contains("-> &Engine") && !text.contains("-> Option<&Engine>"));
}
