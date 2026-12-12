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
        let names = lib
            .tree_children("")
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|e| e.name)
            .collect();
        roots.push((id, names));
    }
    Ok(roots)
}
type NamedLibrary = (String, String, file_registry::Library);
fn other_libraries(s: &AppState) -> Cmd<Vec<NamedLibrary>> {
    let mut libs = Vec::new();
    for p in s.store.list_profiles().map_err(|e| e.to_string())? {
        if !p.active && std::path::Path::new(&p.root_path).is_dir() {
            if let Ok(lib) = file_registry::Library::new(PathBuf::from(p.root_path)) {
                libs.push((p.name, p.id, lib));
            }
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
            .map(|(name, id, lib)| (name, id, library_ops::search(&lib, &query, 15)))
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
        if let Some(reason) = crate::ingest_cmds::denied(&app, dir) {
            return Err(reason);
        }
        if sync::link(&p.db).is_some() {
            return Err("Disconnect this library before choosing another folder.".into());
        }
        for pid in s.store.profile_ids().map_err(|e| e.to_string())? {
            let other = s
                .store
                .open_profile(&pid, &s.pack)
                .map_err(|e| e.to_string())?;
            let overlaps = |path: &std::path::Path| file_registry::paths::overlaps(dir, path);
            if overlaps(other.library.root())
                || sync::link(&other.db).is_some_and(|l| overlaps(&l.folder))
                || ingest::backup::destination(&other.db)?.is_some_and(|d| {
                    d.kind == "drive-desktop" && overlaps(std::path::Path::new(&d.location))
                })
                || ingest::jobs::outbox(&other.db)
                    .is_some_and(|(path, _)| overlaps(std::path::Path::new(&path)))
                || ingest::watched::list(&other.db)
                    .map_err(|e| e.to_string())?
                    .iter()
                    .any(|w| overlaps(std::path::Path::new(&w.path)))
            {
                return Err(
                    "Choose a separate sync folder outside libraries, backups and watched folders."
                        .into(),
                );
            }
        }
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

pub(crate) fn outside_links(s: &AppState, dir: &std::path::Path) -> Cmd<()> {
    for pid in s.store.profile_ids().map_err(|e| e.to_string())? {
        let profile = s
            .store
            .open_profile(&pid, &s.pack)
            .map_err(|e| e.to_string())?;
        if sync::link(&profile.db).is_some_and(|l| file_registry::paths::overlaps(dir, &l.folder)) {
            return Err("Choose a folder separate from the Home and school sync folder.".into());
        }
    }
    Ok(())
}
