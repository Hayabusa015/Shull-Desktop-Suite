//! The PC and Drive check: which teaching documents are on this PC but not in Google Drive's
//! SHULL Science, or the other way round. The check only reads; a copy across happens only when
//! Matt presses Copy. Profile data only through `AppState::active()`.

use crate::state::AppState;
use ingest::drive_check::{self, DriveCheck, DriveCopyOutcome, DriveCopyRequest};
use settings::ProfileKind;
use std::sync::Mutex;

type Cmd<T> = Result<T, String>;

const TEACHING_ONLY: &str =
    "The PC and Drive check compares a teaching library with SHULL Science, so it's only in a teaching profile.";

/// Runs off the window's thread: a big SHULL Science folder takes a while to list.
#[tauri::command]
pub async fn drive_check(app: tauri::AppHandle) -> Cmd<DriveCheck> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let state = app.state::<Mutex<AppState>>();
        let s = state.lock().unwrap_or_else(|p| p.into_inner());
        let p = s.active()?;
        if p.kind != ProfileKind::Teaching {
            return Err(TEACHING_ONLY.to_string());
        }
        Ok(drive_check::run(&p.db, &p.library, &s.pack))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Copy the documents Matt chose across. Off the window's thread: an online-only Drive file is
/// downloaded first.
#[tauri::command]
pub async fn drive_check_copy(
    app: tauri::AppHandle,
    requests: Vec<DriveCopyRequest>,
) -> Cmd<Vec<DriveCopyOutcome>> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let state = app.state::<Mutex<AppState>>();
        let s = state.lock().unwrap_or_else(|p| p.into_inner());
        let p = s.active()?;
        if p.kind != ProfileKind::Teaching {
            return Err(TEACHING_ONLY.to_string());
        }
        drive_check::copy_across(&p.db, &p.library, &s.pack, &requests)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Show a SHULL Science document in Windows Explorer with it selected.
#[tauri::command]
pub fn drive_check_reveal(state: tauri::State<'_, Mutex<AppState>>, path: String) -> Cmd<()> {
    let s = state.lock().unwrap_or_else(|p| p.into_inner());
    let p = s.active()?;
    let abs = drive_check::drive_path(&p.db, &s.pack, &path)?;
    tauri_plugin_opener::reveal_item_in_dir(abs).map_err(|e| e.to_string())
}
