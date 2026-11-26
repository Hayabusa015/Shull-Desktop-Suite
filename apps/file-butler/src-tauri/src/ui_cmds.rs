//! Commands behind the redesigned Files view: drag-and-drop moves, imports from Explorer, search,
//! previews, and folder/unit summaries. Profile data only through `AppState::active()`.

use crate::state::AppState;
use ingest::library_ops::{self, OpResult, SearchHit};
use ingest::summary::{self, FolderSummary};
use ingest::txn::RecycleBin;
use settings::ProfileKind;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// Move library entries into another library folder (journaled; never overwrites).
#[tauri::command]
pub fn library_move(state: S, paths: Vec<String>, dest: String) -> Cmd<Vec<OpResult>> {
    let s = lock(&state);
    let p = s.active()?;
    Ok(library_ops::move_entries(&p.db, &p.library, &paths, &dest, &RecycleBin))
}

/// Copy files or folders dropped from Explorer into a library folder (verified; originals untouched).
#[tauri::command]
pub fn library_import(state: S, paths: Vec<String>, dest: String) -> Cmd<Vec<OpResult>> {
    let s = lock(&state);
    let p = s.active()?;
    let sources: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    Ok(library_ops::import(&p.db, &p.library, &sources, &dest))
}

#[tauri::command]
pub fn library_search(state: S, query: String) -> Cmd<Vec<SearchHit>> {
    let s = lock(&state);
    Ok(library_ops::search(&s.active()?.library, &query, 40))
}

/// Office's embedded preview image, when the file has one.
#[tauri::command]
pub fn thumbnail(state: S, path: String) -> Cmd<Option<String>> {
    let s = lock(&state);
    let abs = s.active()?.library.resolve(&path).map_err(|e| e.to_string())?;
    Ok(ingest::docprops::thumbnail_data_url(&abs))
}

#[tauri::command]
pub fn folder_summary(state: S, path: String) -> Cmd<FolderSummary> {
    let s = lock(&state);
    let p = s.active()?;
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    summary::summarize(&p.library, pack, &path)
}

/// Open the Windows Recycle Bin, where everything File Butler removes can be restored.
#[tauri::command]
pub fn open_recycle_bin() -> Cmd<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe").arg("shell:RecycleBinFolder").spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        Err("The Recycle Bin shortcut is available on Windows.".into())
    }
}
