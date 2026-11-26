//! Acceptance test 14 (profile isolation), code half. The storage half is in crates/settings.
//!
//! Rule: commands reach profile data only through `AppState::active()` - the one open profile.
//! Opening a profile (`open_profile`, `open_profile_db`, `Library::new`) happens in exactly one
//! place, `AppState::activate`, which closes the previous profile first. This test fails if any
//! other source file in the app opens a profile database or library directly.

use std::fs;
use std::path::Path;

const FORBIDDEN: &[&str] = &["open_profile(", "open_profile_db(", "Library::new(", "Connection::open("];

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
            let allowed = if name == "state.rs" && *f == "open_profile(" { 1 } else { 0 };
            if count > allowed {
                offenders.push(format!("{name}: {f} x{count}"));
            }
        }
    }
    assert!(offenders.is_empty(), "profile data opened outside AppState::activate: {offenders:?}");
}

#[test]
fn activate_closes_previous_profile_before_opening_next() {
    let text = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/state.rs")).unwrap();
    let body = &text[text.find("pub fn activate").unwrap()..];
    let close = body.find("self.active = None").expect("activate must close the old profile");
    let open = body.find("open_profile(").unwrap();
    assert!(close < open, "the old profile must be dropped before the next is opened");
}
