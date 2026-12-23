//! Content Factory jobs (ADR-0022): the outbox File Butler watches and the jobs it has read
//! (playbook A3), the File command and the SHULL Science folder it copies into (playbook A4,
//! ADR-0023 Part 1).

use crate::commands::{apart, change, off_thread};
use crate::state::AppState;
use classify::RulePack;
use ingest::jobs::filing::{self, FiledBadge, Filing};
use ingest::jobs::Job;
use serde::Serialize;
use settings::{AppStore, OpenProfile, ProfileKind};
use std::path::{Path, PathBuf};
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
            return Err("Choose the same outbox as Fenix.".into());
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
pub async fn outbox_set(app: AppHandle, path: Option<String>) -> Cmd<OutboxInfo> {
    off_thread(move || watch_outbox(&app, path)).await
}

fn watch_outbox(app: &AppHandle, path: Option<String>) -> Cmd<OutboxInfo> {
    let (p, _) = apart(app)?;
    if p.kind != ProfileKind::Teaching {
        return Err("Fenix jobs are filed by a teaching profile.".into());
    }
    let old = ingest::jobs::outbox(&p.db).map(|o| o.0);
    let state = app.state();
    let mut s = lock(&state);
    if let Some(new) = &path {
        let dir = Path::new(new);
        s.outside_links(dir)?;
        if !dir.is_dir() {
            return Err(format!("{new} isn't a folder."));
        }
        if let Some(why) = crate::ingest_cmds::denied(app, dir) {
            return Err(format!("{new} can't be watched: {why}."));
        }
    }
    if old.is_none() || old != path {
        if old.is_some() {
            // Another library may have the old outbox next: be done with it first, the app going on meanwhile.
            let watcher = s.take_engine(&p.id);
            drop(s);
            drop(watcher);
            s = lock(&state);
        }
        let done = swap_outbox(&s.store, &p, old.as_deref(), path.as_deref());
        s.restart_engine(&p.id);
        done?;
    }
    drop(s);
    outbox_get(state)
}

fn swap_outbox(store: &AppStore, p: &OpenProfile, old: Option<&str>, new: Option<&str>) -> Cmd<()> {
    if let Some(o) = old {
        store.release_watch(o).map_err(|e| e.to_string())?;
    }
    if let Some(n) = new {
        if let Err(e) = store.claim_watch(Path::new(n), &p.id) {
            if let Some(o) = old {
                let _ = store.claim_watch(Path::new(o), &p.id);
            }
            return Err(e.to_string());
        }
    }
    ingest::jobs::set_outbox(&p.db, new).map_err(|e| e.to_string())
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

/// The SHULL Science folder filing uses: the one chosen in Settings, else one found automatically. That is
/// looked for under every drive letter, which can take long (see `backup_view`).
fn shull_science_in_use(p: &OpenProfile, pack: &RulePack) -> (Option<String>, Option<PathBuf>) {
    if p.library.is_in_drive() {
        return (None, Some(p.library.root().to_path_buf())); // the library is that folder
    }
    let chosen = filing::shull_science(&p.db);
    let use_ = filing::shull_science_in_use(&p.db, pack);
    (chosen, use_)
}

#[tauri::command]
pub async fn shull_science_get(app: AppHandle) -> Cmd<ShullScienceInfo> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        let (chosen, in_use) = shull_science_in_use(&p, &pack);
        let detected = filing::detect_shull_science(&pack).map(|d| d.to_string_lossy().to_string());
        let problem = match &in_use {
            None => Some("No SHULL Science folder found. Is Google Drive for Desktop running? Choose the folder to file into.".to_string()),
            Some(d) => filing::check_shull_science(d, &pack).err(),
        };
        Ok(ShullScienceInfo {
            path: chosen,
            detected,
            problem,
            teaching: p.kind == ProfileKind::Teaching,
        })
    })
    .await
}

/// Choose the SHULL Science folder (None: find it automatically). It must hold `_Brand` and the three
/// course folders.
#[tauri::command]
pub async fn shull_science_set(app: AppHandle, path: Option<String>) -> Cmd<ShullScienceInfo> {
    {
        let state = app.state();
        let s = lock(&state);
        let p = s.active()?;
        if p.kind != ProfileKind::Teaching {
            return Err("Fenix jobs are filed by a teaching profile.".into());
        }
        if let Some(d) = &path {
            filing::check_shull_science(std::path::Path::new(d), &s.pack)?;
        }
        filing::set_shull_science(&p.db, path.as_deref()).map_err(|e| e.to_string())?;
    }
    shull_science_get(app).await
}

/// The File button, and Try again: file a Ready job on this PC and in SHULL Science.
#[tauri::command]
pub async fn jobs_file(
    app: AppHandle,
    job_id: String,
    on_progress: Channel<[usize; 3]>,
) -> Cmd<Filing> {
    change(app, move |p, pack| {
        let (_, drive) = shull_science_in_use(p, pack);
        crate::ingest_cmds::with_ctx(p, pack, |ctx| {
            filing::file_job_observed(ctx, drive.as_deref(), &job_id, Vec::new(), &|counts| {
                // The view can close while the copies are being verified.
                let _ = on_progress.send(counts);
            })
        })
    })
    .await
}

/// The Filed badge for a library file (None when no job filed it).
#[tauri::command]
pub async fn filed_badge(app: AppHandle, path: String) -> Cmd<Option<FiledBadge>> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        let (_, drive) = shull_science_in_use(&p, &pack);
        filing::filed_badge(&p.db, drive.as_deref(), &path)
    })
    .await
}
