//! Phase 3 commands: version history, restore, pin, the Revisions view, and the Duplicates view.
//! Profile data only through `AppState::active()`.

use crate::state::AppState;
use ingest::duplicates::{self, Duplicates};
use ingest::resources::{self, FileHistory, RecentRevision, Revs, SweepStats};
use ingest::txn::RecycleBin;
use settings::ProfileKind;
use std::collections::BTreeMap;
use std::sync::Mutex;
use tauri::State;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

fn with_revs<T>(s: &AppState, f: impl FnOnce(&Revs) -> Result<T, String>) -> Result<T, String> {
    let p = s.active()?;
    let release = RecycleBin;
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    f(&Revs {
        db: &p.db,
        lib: &p.library,
        pack,
        release: &release,
    })
}

#[tauri::command]
pub fn file_history(state: S, path: String) -> Cmd<Option<FileHistory>> {
    with_revs(&lock(&state), |r| resources::history(r, &path))
}

#[tauri::command]
pub fn revision_restore(state: S, revision_id: String) -> Cmd<String> {
    with_revs(&lock(&state), |r| {
        resources::restore(r, &revision_id, resources::stamping_enabled(r.db))
    })
}

#[tauri::command]
pub fn revision_pin(state: S, revision_id: String, pinned: bool) -> Cmd<()> {
    resources::set_pinned(&lock(&state).active()?.db, &revision_id, pinned)
}

/// Kept versions per file in one folder, keyed by library path.
#[tauri::command]
pub fn revision_counts(state: S, folder: String) -> Cmd<BTreeMap<String, u32>> {
    Ok(
        resources::revision_counts(&lock(&state).active()?.db, &folder)?
            .into_iter()
            .collect(),
    )
}

#[tauri::command]
pub fn recent_revisions(state: S) -> Cmd<Vec<RecentRevision>> {
    resources::recent_revisions(&lock(&state).active()?.db, 200)
}

/// Check the library now: adopt new files, record edits made in place, follow moves.
#[tauri::command]
pub fn library_sweep(state: S) -> Cmd<SweepStats> {
    with_revs(&lock(&state), resources::sweep)
}

#[tauri::command]
pub fn stamping_get(state: S) -> Cmd<bool> {
    Ok(resources::stamping_enabled(&lock(&state).active()?.db))
}

#[tauri::command]
pub fn stamping_set(state: S, on: bool) -> Cmd<()> {
    resources::set_stamping(&lock(&state).active()?.db, on).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn duplicates_list(state: S) -> Cmd<Duplicates> {
    let s = lock(&state);
    let p = s.active()?;
    let _ = ingest::index::refresh(&p.db, &p.library);
    duplicates::list(&p.db, &p.library)
}

#[tauri::command]
pub fn duplicate_put_back(state: S, item_id: String) -> Cmd<String> {
    let s = lock(&state);
    let p = s.active()?;
    duplicates::put_back(&p.db, &p.library, &item_id, &RecycleBin)
}

#[tauri::command]
pub fn duplicates_recycle(state: S, item_ids: Vec<String>) -> Cmd<u32> {
    let s = lock(&state);
    let p = s.active()?;
    duplicates::recycle(&p.db, &p.library, &item_ids, &RecycleBin)
}

#[tauri::command]
pub fn duplicates_keep_one(state: S, sha256: String, keep: String) -> Cmd<u32> {
    let s = lock(&state);
    let p = s.active()?;
    duplicates::keep_one(&p.db, &p.library, &sha256, &keep, &RecycleBin)
}
