//! A unified picker reads labels and file names across libraries. Opening a result
//! activates its owning library before normal file commands can run.
use crate::state::AppState;
use ingest::{
    library_ops::{self, SearchHit},
    sync,
};
use settings::ProfileKind;
use std::{path::PathBuf, sync::Mutex};
use tauri::{AppHandle, State};
type S<'a> = State<'a, Mutex<AppState>>;
type Cmd<T> = Result<T, String>;
fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

#[tauri::command]
pub fn library_links(state: S) -> Cmd<Vec<(String, Vec<String>)>> {
    let s = lock(&state);
    let mut roots = Vec::new();
    for (_, id, lib) in other_libraries(&s)? {
        let mut names = Vec::new();
        if let Ok(entries) = std::fs::read_dir(lib) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if entry.file_type().is_ok_and(|ty| ty.is_dir())
                    && !name.starts_with('.')
                    && !ingest::filters::is_ignored(&name)
                {
                    names.push(name);
                }
            }
        }
        names.sort();
        roots.push((id, names));
    }
    Ok(roots)
}
type NamedLibrary = (String, String, PathBuf);
fn other_libraries(s: &AppState) -> Cmd<Vec<NamedLibrary>> {
    let mut libs = Vec::new();
    for p in s.store.list_profiles().map_err(|e| e.to_string())? {
        if !p.active && std::path::Path::new(&p.root_path).is_dir() {
            libs.push((p.name, p.id, PathBuf::from(p.root_path)));
        }
    }
    Ok(libs)
}

type LibraryMatches = (String, String, Vec<SearchHit>);
#[tauri::command]
pub async fn library_find(state: S<'_>, query: String) -> Cmd<Vec<LibraryMatches>> {
    let libs = other_libraries(&lock(&state))?;
    tauri::async_runtime::spawn_blocking(move || {
        libs.into_iter()
            .map(|(name, id, lib)| (name, id, library_ops::search_names(&lib, &query, 15)))
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_status(state: S) -> Cmd<serde_json::Value> {
    Ok(sync::status(&lock(&state).active()?.db))
}

#[tauri::command]
pub fn sync_now(state: S, id: String) -> Cmd<()> {
    let s = lock(&state);
    if s.active()?.id != id {
        return Err("Select the original library again.".into());
    }
    s.poke_backup(&id);
    Ok(())
}

/// Move documents to where the other linked PC has them (or back, for Undo). The background check
/// is paused while files move, then runs again.
#[tauri::command]
pub fn sync_follow(state: S, id: String, moves: Vec<sync::Move>) -> Cmd<sync::FollowResult> {
    let mut s = lock(&state);
    if s.active()?.id != id {
        return Err("The active library changed. Check the list again.".into());
    }
    s.stop_backup(&id);
    let result = s.active().map(|p| {
        let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
        let r = ingest::resources::Revs { db: &p.db, lib: &p.library, pack, release: &ingest::txn::RecycleBin };
        let out = sync::follow(&r, &moves);
        let ids: Vec<String> = moves.iter().map(|m| m.file_id.clone()).collect();
        let _ = sync::forget_moves(&p.db, &ids);
        out
    });
    s.restart_backup(&id);
    result
}

/// Keep documents where they are on this PC; the other PC is offered this place instead.
#[tauri::command]
pub fn sync_keep(state: S, id: String, moves: Vec<sync::Move>) -> Cmd<usize> {
    let s = lock(&state);
    let p = s.active()?;
    if p.id != id {
        return Err("The active library changed. Check the list again.".into());
    }
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    let r = ingest::resources::Revs { db: &p.db, lib: &p.library, pack, release: &ingest::txn::RecycleBin };
    let n = sync::keep(&r, &moves)?;
    let ids: Vec<String> = moves.iter().map(|m| m.file_id.clone()).collect();
    sync::forget_moves(&p.db, &ids)?;
    s.poke_backup(&id);
    Ok(n)
}

#[tauri::command]
pub fn sync_connect(
    app: AppHandle,
    state: S,
    id: String,
    path: Option<String>,
    create: bool,
) -> Cmd<serde_json::Value> {
    let mut s = lock(&state);
    let p = s.active()?;
    if p.id != id {
        return Err("The active library changed. Choose the folder again.".into());
    }
    let folder = path
        .as_deref()
        .map(std::path::Path::new)
        .map(file_registry::paths::canonical)
        .transpose()
        .map_err(|e| e.to_string())?;
    if let Some(dir) = &folder {
        if p.library.is_in_drive() {
            return Err("This library is SHULL Science, the same folder on every PC. It needs no sync folder.".into());
        }
        if let Some(reason) = crate::ingest_cmds::denied(&app, dir) {
            return Err(reason);
        }
        if sync::link(&p.db).is_some() {
            return Err("Disconnect this library before choosing another folder.".into());
        }
        s.check_link_folder(dir)?;
    }
    let teaching = p.kind == ProfileKind::Teaching;
    s.stop_backup(&id);
    let result = s.active().and_then(|p| {
        sync::configure(&p.db, folder.as_deref(), teaching, create)?;
        Ok(sync::status(&p.db))
    });
    s.restart_backup(&id);
    result
}
