//! Content Factory jobs (ADR-0022, playbook A3): the outbox File Butler watches, and the jobs it has
//! read. Filing a job (the File button) is playbook A4.

use crate::state::AppState;
use ingest::jobs::Job;
use serde::Serialize;
use settings::ProfileKind;
use std::sync::Mutex;
use tauri::{AppHandle, State};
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
