//! The WorkWork rules in use (ADR-0023 Part 2): which clone they come from, reloading them, and
//! watching the clone so an edit to a decisions file takes effect without rebuilding File Butler.

use crate::commands::off_thread;
use crate::state::{clone_dir, AppState, CLONE_KEY};
use classify::RulePackInfo;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

type Cmd<T> = Result<T, String>;

fn lock<'a>(s: &'a Mutex<AppState>) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// Use this folder as the WorkWork clone (None: go back to finding `Documents\Shull\WorkWork`).
/// A folder that isn't a clone is refused with the reason; the rules in use don't change.
#[tauri::command]
pub async fn rules_set_clone(app: AppHandle, path: Option<String>) -> Cmd<RulePackInfo> {
    off_thread(move || {
        let path = path.filter(|p| !p.trim().is_empty());
        if let Some(p) = &path {
            live_rules::check_clone(std::path::Path::new(p))?;
        }
        lock(&app.state())
            .store
            .set(
                CLONE_KEY,
                &path.map(serde_json::Value::String).unwrap_or_default(),
            )
            .map_err(|e| e.to_string())?;
        Ok(reload(&app))
    })
    .await
}

/// Read the rules from the clone again now.
#[tauri::command]
pub async fn rules_reload(app: AppHandle) -> Cmd<RulePackInfo> {
    off_thread(move || Ok(reload(&app))).await
}

/// Load the rules from the clone and put them into use. Building them runs git and WorkWork's own
/// JavaScript, so it's done without the app's lock: nothing on screen waits for it, and neither does filing.
fn reload(app: &AppHandle) -> RulePackInfo {
    let state = app.state::<Mutex<AppState>>();
    let dir = clone_dir(&lock(&state).store);
    let fp = dir.as_deref().and_then(live_rules::fingerprint);
    let pack = live_rules::load(dir.as_deref());
    let mut s = lock(&state);
    // When the folder was changed in Settings meanwhile, that reload wins.
    if clone_dir(&s.store) == dir {
        s.apply_rules(pack, fp);
    }
    let info = s.pack.info();
    let _ = app.emit("rules", &info);
    info
}

/// Check the clone every few seconds; when its rule files or commit change, load the rules again.
pub fn watch(app: AppHandle) {
    std::thread::Builder::new()
        .name("rules-watch".into())
        .spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(5));
            let (dir, old) = {
                let state = app.state::<Mutex<AppState>>();
                let s = lock(&state);
                (clone_dir(&s.store), s.rules_fingerprint.clone())
            };
            if dir.as_deref().and_then(live_rules::fingerprint) != old {
                reload(&app);
            }
        })
        .expect("start the rules watcher");
}
