//! Phase 3 commands: version history, restore, pin, the Revisions view, and the Duplicates view.
//! Profile data only through `AppState::active()`.

use crate::commands::{apart, change, off_thread, revs};
use crate::state::AppState;
use ingest::duplicates::{self, CleanupPlan, CleanupResult, Duplicates, KeepChoice};
use ingest::resources::{self, FileHistory, RecentRevision};
use ingest::txn::RecycleBin;
use settings::OpenProfile;
use std::collections::BTreeMap;
use std::sync::Mutex;
use tauri::{AppHandle, State};

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

#[tauri::command]
pub fn file_history(state: S, path: String) -> Cmd<Option<FileHistory>> {
    let s = lock(&state);
    resources::history(&revs(s.active()?, &s.pack), &path)
}

#[tauri::command]
pub async fn revision_restore(app: AppHandle, revision_id: String) -> Cmd<String> {
    change(app, move |p, pack| {
        resources::restore(&revs(p, pack), &revision_id, resources::stamping_enabled(&p.db))
    })
    .await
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

#[tauri::command]
pub fn stamping_get(state: S) -> Cmd<bool> {
    Ok(resources::stamping_enabled(&lock(&state).active()?.db))
}

#[tauri::command]
pub fn stamping_set(state: S, on: bool) -> Cmd<()> {
    resources::set_stamping(&lock(&state).active()?.db, on).map_err(|e| e.to_string())
}

/// Look for identical files. The first look at a large (or Google Drive) library reads every file, and each
/// one goes through all its folders, so nothing else waits for it. They take turns, though: the screens ask
/// for one after every document that's filed.
async fn look<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&OpenProfile) -> Cmd<T> + Send + 'static,
) -> Cmd<T> {
    static TURN: Mutex<()> = Mutex::new(());
    off_thread(move || {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        let (p, _) = apart(&app)?;
        let _ = ingest::index::refresh(&p.db, &p.library);
        f(&p)
    })
    .await
}

#[tauri::command]
pub async fn duplicates_list(app: AppHandle) -> Cmd<Duplicates> {
    look(app, |p| duplicates::list(&p.db, &p.library)).await
}

#[tauri::command]
pub async fn duplicate_put_back(app: AppHandle, item_id: String) -> Cmd<String> {
    change(app, move |p, _| {
        duplicates::put_back(&p.db, &p.library, &item_id, &RecycleBin)
    })
    .await
}

#[tauri::command]
pub async fn duplicates_recycle(app: AppHandle, item_ids: Vec<String>) -> Cmd<u32> {
    change(app, move |p, _| {
        duplicates::recycle(&p.db, &p.library, &item_ids, &RecycleBin)
    })
    .await
}

#[tauri::command]
pub async fn duplicates_keep_one(
    app: AppHandle,
    sha256: String,
    keep: String,
) -> Cmd<u32> {
    change(app, move |p, _| {
        duplicates::keep_one(&p.db, &p.library, &sha256, &keep, &RecycleBin)
    })
    .await
}

/// The automatic plan for every identical group: which copy stays, what goes, space freed.
#[tauri::command]
pub async fn duplicates_cleanup_plan(app: AppHandle) -> Cmd<CleanupPlan> {
    look(app, |p| duplicates::cleanup_plan(&p.db, &p.library)).await
}

/// Clean up every group at once (each copy re-checked first; everything to the Recycle Bin).
#[tauri::command]
pub async fn duplicates_cleanup(
    app: AppHandle,
    choices: Vec<KeepChoice>,
) -> Cmd<CleanupResult> {
    change(app.clone(), move |p, _| {
        use tauri::Emitter;
        Ok(duplicates::cleanup_apply(
            &p.db,
            &p.library,
            &choices,
            &RecycleBin,
            |done, total| {
                let _ = app.emit(
                    "dup-cleanup",
                    crate::ingest_cmds::ManyProgress { done, total },
                );
            },
        ))
    })
    .await
}
