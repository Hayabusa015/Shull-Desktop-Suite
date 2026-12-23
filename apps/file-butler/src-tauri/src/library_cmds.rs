//! A unified picker reads labels and file names across libraries. Opening a result
//! activates its owning library before normal file commands can run.
use crate::commands::{apart, change, off_thread, revs};
use crate::state::AppState;
use ingest::{
    library_ops::{self, SearchHit},
    sync,
};
use settings::ProfileKind;
use std::{path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Manager, State};
type S<'a> = State<'a, Mutex<AppState>>;
type Cmd<T> = Result<T, String>;
fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

#[tauri::command]
pub async fn library_links(app: AppHandle) -> Cmd<Vec<(String, Vec<String>)>> {
    off_thread(move || {
        let mut roots = Vec::new();
        for (_, id, lib) in other_libraries(&app)? {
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
    })
    .await
}
type NamedLibrary = (String, String, PathBuf);
fn other_libraries(app: &AppHandle) -> Cmd<Vec<NamedLibrary>> {
    let all = lock(&app.state()).store.list_profiles();
    Ok(all
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|p| !p.active && std::path::Path::new(&p.root_path).is_dir())
        .map(|p| (p.name, p.id, PathBuf::from(p.root_path)))
        .collect())
}

type LibraryMatches = (String, String, Vec<SearchHit>);
#[tauri::command]
pub async fn library_find(app: AppHandle, query: String) -> Cmd<Vec<LibraryMatches>> {
    off_thread(move || {
        Ok(other_libraries(&app)?
            .into_iter()
            .map(|(name, id, lib)| (name, id, library_ops::search_names(&lib, &query, 15)))
            .collect())
    })
    .await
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
pub async fn sync_follow(app: AppHandle, id: String, moves: Vec<sync::Move>) -> Cmd<sync::FollowResult> {
    change(app.clone(), move |p, pack| {
        if p.id != id {
            return Err("The active library changed. Check the list again.".into());
        }
        let worker = lock(&app.state()).take_backup(&id);
        drop(worker);
        let out = sync::follow(&revs(p, pack), &moves);
        let ids: Vec<String> = moves.iter().map(|m| m.file_id.clone()).collect();
        let _ = sync::forget_moves(&p.db, &ids);
        lock(&app.state()).restart_backup(&id);
        Ok(out)
    })
    .await
}

/// Keep documents where they are on this PC; the other PC is offered this place instead.
#[tauri::command]
pub async fn sync_keep(app: AppHandle, id: String, moves: Vec<sync::Move>) -> Cmd<usize> {
    change(app.clone(), move |p, pack| {
        if p.id != id {
            return Err("The active library changed. Check the list again.".into());
        }
        let n = sync::keep(&revs(p, pack), &moves)?;
        let ids: Vec<String> = moves.iter().map(|m| m.file_id.clone()).collect();
        sync::forget_moves(&p.db, &ids)?;
        lock(&app.state()).poke_backup(&id);
        Ok(n)
    })
    .await
}

#[tauri::command]
pub async fn sync_connect(
    app: AppHandle,
    id: String,
    path: Option<String>,
    create: bool,
) -> Cmd<serde_json::Value> {
    off_thread(move || {
        let (p, _) = apart(&app)?;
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
            lock(&app.state()).check_link_folder(dir)?;
        }
        // The library worker is stopped while this changes, without keeping the app waiting for it.
        let worker = lock(&app.state()).take_backup(&id);
        drop(worker);
        let teaching = p.kind == ProfileKind::Teaching;
        let result = sync::configure(&p.db, folder.as_deref(), teaching, create)
            .map(|_| sync::status(&p.db));
        lock(&app.state()).restart_backup(&id);
        result
    })
    .await
}
