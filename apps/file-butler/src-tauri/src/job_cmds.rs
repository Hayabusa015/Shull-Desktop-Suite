//! Content Factory jobs (ADR-0022): the outbox File Butler watches and the jobs it has read
//! (playbook A3), the File command and the SHULL Science folder it copies into (playbook A4,
//! ADR-0023 Part 1).

use crate::state::AppState;
use ingest::jobs::filing::{self, FiledBadge, Filing};
use ingest::jobs::Job;
use serde::Serialize;
use settings::ProfileKind;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{ipc::Channel, AppHandle, Manager, State};
use ts_rs::TS;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct OutboxInfo {
    /// The outbox this profile watches; None when it has none (or isn't a teaching profile).
    pub path: Option<String>,
    /// Where Content Factory writes by default (`Documents\Shull\Content Factory Outbox`).
    pub default_path: Option<String>,
    pub teaching: bool,
}

#[tauri::command]
pub fn outbox_get(state: S) -> Cmd<OutboxInfo> {
    let s = lock(&state);
    let p = s.active()?;
    Ok(OutboxInfo {
        path: ingest::jobs::outbox(&p.db).map(|o| o.0),
        default_path: ingest::jobs::default_outbox().map(|d| d.to_string_lossy().into()),
        teaching: p.kind == ProfileKind::Teaching,
    })
}

/// Report when the configured outbox last published this profile's index.
#[tauri::command]
pub fn outbox_check(state: S) -> Cmd<String> {
    let (dir, root) = {
        let s = lock(&state);
        let p = s.active()?;
        let Some((path, true)) = ingest::jobs::outbox(&p.db) else {
            return Err("Choose the same outbox as Content Factory.".into());
        };
        if p.kind != ProfileKind::Teaching || !s.watching(&p.id) {
            return Err("Open a Teaching profile with file watching enabled.".into());
        }
        (PathBuf::from(path), p.library.root().to_path_buf())
    };
    filing::check_library_index(&dir, &root)
}

/// Watch this folder as the Content Factory outbox (None: stop watching it).
#[tauri::command]
pub fn outbox_set(app: AppHandle, state: S, path: Option<String>) -> Cmd<OutboxInfo> {
    let mut s = lock(&state);
    let (id, teaching, old) = {
        let p = s.active()?;
        (
            p.id.clone(),
            p.kind == ProfileKind::Teaching,
            ingest::jobs::outbox(&p.db).map(|o| o.0),
        )
    };
    if !teaching {
        return Err("Content Factory jobs are filed by a teaching profile.".into());
    }
    if let Some(p) = &path {
        let dir = std::path::Path::new(p);
        s.outside_links(dir)?;
        if !dir.is_dir() {
            return Err(format!("{p} isn't a folder."));
        }
        if let Some(why) = crate::ingest_cmds::denied(&app, dir) {
            return Err(format!("{p} can't be watched: {why}."));
        }
    }
    if old.is_some() && old == path {
        drop(s);
        return outbox_get(state);
    }
    if let Some(o) = &old {
        s.store.release_watch(o).map_err(|e| e.to_string())?;
    }
    if let Some(p) = &path {
        if let Err(e) = s.store.claim_watch(std::path::Path::new(p), &id) {
            if let Some(o) = &old {
                let _ = s.store.claim_watch(std::path::Path::new(o), &id);
            }
            return Err(e.to_string());
        }
    }
    ingest::jobs::set_outbox(&s.active()?.db, path.as_deref()).map_err(|e| e.to_string())?;
    s.restart_engine(&id);
    drop(s);
    outbox_get(state)
}

#[tauri::command]
pub fn jobs_list(state: S) -> Cmd<Vec<Job>> {
    let s = lock(&state);
    ingest::jobs::list(&s.active()?.db).map_err(|e| e.to_string())
}

#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ShullScienceInfo {
    /// The SHULL Science folder chosen in Settings.
    pub path: Option<String>,
    /// One found in a Google Drive for Desktop folder on this computer (used when none is chosen).
    pub detected: Option<String>,
    /// Why the folder in use can't be filed into right now, in plain words.
    pub problem: Option<String>,
    pub teaching: bool,
}

/// The SHULL Science folder filing uses: the one chosen in Settings, else one found automatically.
fn shull_science_in_use(s: &AppState) -> Cmd<(Option<String>, Option<PathBuf>)> {
    let p = s.active()?;
    if p.library.is_in_drive() {
        return Ok((None, Some(p.library.root().to_path_buf()))); // the library is that folder
    }
    let chosen = filing::shull_science(&p.db);
    let use_ = filing::shull_science_in_use(&p.db, &s.pack);
    Ok((chosen, use_))
}

#[tauri::command]
pub fn shull_science_get(state: S) -> Cmd<ShullScienceInfo> {
    let s = lock(&state);
    let teaching = s.active()?.kind == ProfileKind::Teaching;
    let (chosen, in_use) = shull_science_in_use(&s)?;
    let detected = filing::detect_shull_science(&s.pack).map(|d| d.to_string_lossy().to_string());
    let problem = match &in_use {
        None => Some("No SHULL Science folder found. Is Google Drive for Desktop running? Choose the folder to file into.".to_string()),
        Some(d) => filing::check_shull_science(d, &s.pack).err(),
    };
    Ok(ShullScienceInfo {
        path: chosen,
        detected,
        problem,
        teaching,
    })
}

/// Choose the SHULL Science folder (None: find it automatically). It must hold `_Brand` and the three
/// course folders.
#[tauri::command]
pub fn shull_science_set(state: S, path: Option<String>) -> Cmd<ShullScienceInfo> {
    {
        let s = lock(&state);
        let p = s.active()?;
        if p.kind != ProfileKind::Teaching {
            return Err("Content Factory jobs are filed by a teaching profile.".into());
        }
        if let Some(d) = &path {
            filing::check_shull_science(std::path::Path::new(d), &s.pack)?;
        }
        filing::set_shull_science(&p.db, path.as_deref()).map_err(|e| e.to_string())?;
    }
    shull_science_get(state)
}

/// The File button, and Try again: file a Ready job on this PC and in SHULL Science.
#[tauri::command]
pub async fn jobs_file(
    app: AppHandle,
    job_id: String,
    on_progress: Channel<[usize; 3]>,
) -> Cmd<Filing> {
    let profile_id = lock(&app.state()).active()?.id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state();
        let s = lock(&state);
        if s.active()?.id != profile_id {
            return Err("The library changed. Select the job again.".into());
        }
        let (_, drive) = shull_science_in_use(&s)?;
        crate::ingest_cmds::with_ctx(&s, |ctx| {
            filing::file_job_observed(ctx, drive.as_deref(), &job_id, Vec::new(), &|counts| {
                // The view can close while the copies are being verified.
                let _ = on_progress.send(counts);
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The Filed badge for a library file (None when no job filed it).
#[tauri::command]
pub fn filed_badge(state: S, path: String) -> Cmd<Option<FiledBadge>> {
    let s = lock(&state);
    let (_, drive) = shull_science_in_use(&s)?;
    filing::filed_badge(&s.active()?.db, drive.as_deref(), &path)
}
