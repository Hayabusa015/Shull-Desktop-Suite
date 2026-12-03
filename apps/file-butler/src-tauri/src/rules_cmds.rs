//! The WorkWork rules in use (ADR-0023 Part 2): which clone they come from, reloading them, and
//! watching the clone so an edit to a decisions file takes effect without rebuilding File Butler.

use crate::state::{clone_dir, AppState, CLONE_KEY};
use classify::RulePackInfo;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a Mutex<AppState>) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// Use this folder as the WorkWork clone (None: go back to finding `Documents\Shull\WorkWork`).
/// A folder that isn't a clone is refused with the reason; the rules in use don't change.
#[tauri::command]
pub fn rules_set_clone(app: AppHandle, state: S, path: Option<String>) -> Cmd<RulePackInfo> {
    let path = path.filter(|p| !p.trim().is_empty());
    if let Some(p) = &path {
        live_rules::check_clone(std::path::Path::new(p))?;
    }
    let mut s = lock(&state);
    s.store
        .set(
            CLONE_KEY,
            &path.map(serde_json::Value::String).unwrap_or_default(),
        )
        .map_err(|e| e.to_string())?;
    s.reload_rules();
    let info = s.pack.info();
    let _ = app.emit("rules", &info);
    Ok(info)
}

/// Read the rules from the clone again now.
#[tauri::command]
pub fn rules_reload(app: AppHandle, state: S) -> Cmd<RulePackInfo> {
    let mut s = lock(&state);
    s.reload_rules();
    let info = s.pack.info();
    let _ = app.emit("rules", &info);
    Ok(info)
}

/// Check the clone every few seconds; when its rule files or commit change, load the rules again.
/// They're built outside the lock, so filing never waits on the JavaScript engine.
pub fn watch(app: AppHandle) {
    std::thread::Builder::new()
        .name("rules-watch".into())
        .spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(5));
            let state = app.state::<Mutex<AppState>>();
            let (dir, old) = {
                let s = lock(&state);
                (clone_dir(&s.store), s.rules_fingerprint.clone())
            };
            let fp = dir.as_deref().and_then(live_rules::fingerprint);
            if fp == old {
                continue;
            }
            let pack = live_rules::load(dir.as_deref());
            let mut s = lock(&state);
            if clone_dir(&s.store) != dir {
                continue; // the folder was changed in Settings meanwhile; that reload wins
            }
            s.apply_rules(pack, fp);
            let _ = app.emit("rules", s.pack.info());
        })
        .expect("start the rules watcher");
}
