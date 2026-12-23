//! One home (ADR-0029): the check when the app opens, the unit folders, and moving this PC's library
//! to the SHULL Science folder in Google Drive. The slow parts run off the window's thread on their
//! own database connection, so the app stays usable while documents are compared or copied.

use crate::commands::{apart, change, off_thread};
use crate::state::{drive_moved, AppState};
use classify::RulePack;
use ingest::jobs::filing;
use ingest::one_home::{self, DriveStatus, MoveFailure, MovePick, MovePlan};
use serde::Serialize;
use settings::{OpenProfile, ProfileKind};
use std::sync::{Mutex, MutexGuard};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager};
use ts_rs::TS;

type Cmd<T> = Result<T, String>;

const TEACHING_ONLY: &str = "SHULL Science holds teaching documents. Open your teaching library first.";

fn lock(app: &AppHandle) -> MutexGuard<'_, AppState> {
    app.state::<Mutex<AppState>>()
        .inner()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
}

fn teaching(p: &OpenProfile) -> Cmd<()> {
    if p.kind != ProfileKind::Teaching {
        return Err(TEACHING_ONLY.into());
    }
    Ok(())
}

/// Is Google Drive open, has every new document reached Google, is every unit folder there. Finds
/// SHULL Science again when Drive for Desktop came up under another drive letter.
#[tauri::command]
pub async fn home_status(app: AppHandle) -> Cmd<DriveStatus> {
    off_thread(move || {
        let (open, pack) = {
            let s = lock(&app);
            let all = s.store.list_profiles().map_err(|e| e.to_string())?;
            (all.into_iter().find(|p| p.active), s.pack.clone())
        };
        if let Some((p, found)) = open.and_then(|p| drive_moved(&p, &pack).map(|f| (p, f))) {
            let mut s = lock(&app);
            if s.active()?.id == p.id {
                s.follow_drive(&p.id, &found)?;
                crate::commands::allow_assets(&app, &s);
            }
        }
        let (p, pack) = apart(&app)?;
        teaching(&p)?;
        Ok(one_home::status(&p.db, &p.library, &pack))
    })
    .await
}

/// Make the unit and section folders WorkWork names that SHULL Science doesn't have yet.
#[tauri::command]
pub async fn home_make_folders(app: AppHandle) -> Cmd<Vec<String>> {
    change(app, move |p, pack| {
        teaching(p)?;
        if !p.library.is_in_drive() {
            return Err("This library isn't in SHULL Science yet.".into());
        }
        one_home::make_folders(&p.db, &p.library, pack)
    })
    .await
}

/// What only this PC has, before its library becomes SHULL Science. Changes nothing.
#[tauri::command]
pub async fn home_plan(app: AppHandle) -> Cmd<MovePlan> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        teaching(&p)?;
        if p.library.is_in_drive() {
            return Err("This library is already in SHULL Science.".into());
        }
        Ok(one_home::plan(&p.db, &p.library, &pack))
    })
    .await
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct HomeMoved {
    /// The library is SHULL Science now. False when something couldn't be copied: nothing was
    /// switched over, and trying again goes on from there.
    pub done: bool,
    pub copied: u32,
    pub failed: Vec<MoveFailure>,
    /// This PC's old library folder. It's still there, and no longer used.
    pub old_folder: String,
    /// Other entries on the list for the same SHULL Science folder, taken off the list.
    pub removed: Vec<String>,
}

/// Copy the chosen documents into SHULL Science, then use that folder as the library. Nothing on
/// this PC is moved or removed.
#[tauri::command]
pub async fn home_move(
    app: AppHandle,
    picks: Vec<MovePick>,
    on_progress: Channel<[usize; 2]>,
) -> Cmd<HomeMoved> {
    change(app.clone(), move |p, pack| {
        teaching(p)?;
        if p.library.is_in_drive() {
            return Err("This library is already in SHULL Science.".into());
        }
        // Nothing may be filed into the old folder while it's being left.
        let workers = lock(&app).forget_profile(&p.id);
        drop(workers);
        let result = carry_and_switch(&app, p, pack, &picks, &on_progress);
        let mut s = lock(&app);
        if s.active.as_ref().is_some_and(|a| a.id == p.id) {
            s.activate(&p.id)?;
        }
        s.restart_backup(&p.id);
        s.restart_engine(&p.id);
        crate::commands::allow_assets(&app, &s);
        // The tray's menu can only be made on the window's thread, and that may be waiting for the lock.
        drop(s);
        let tray = app.clone();
        let _ = app.run_on_main_thread(move || crate::tray::refresh(&tray, &lock(&tray)));
        let _ = app.emit("profile-changed", ());
        result
    })
    .await
}

fn carry_and_switch(
    app: &AppHandle,
    p: &OpenProfile,
    pack: &RulePack,
    picks: &[MovePick],
    on_progress: &Channel<[usize; 2]>,
) -> Cmd<HomeMoved> {
    let root = filing::shull_science_in_use(&p.db, pack)
        .ok_or("The SHULL Science folder isn't on this PC yet. Open Google Drive, then try again.")?;
    let old_folder = p.library.root().to_string_lossy().to_string();
    let failed = one_home::carry(&p.db, &p.library, pack, picks, &|n| {
        let _ = on_progress.send([n, picks.len()]);
    })?;
    let copied = (picks.len() - failed.len()) as u32;
    if !failed.is_empty() {
        return Ok(HomeMoved {
            done: false,
            copied,
            failed,
            old_folder,
            removed: vec![],
        });
    }
    let (removed, workers) = {
        let mut s = lock(app);
        let gone = s
            .store
            .move_to_drive(&p.id, &root)
            .map_err(|e| e.to_string())?;
        let workers: Vec<_> = gone.iter().map(|g| s.forget_profile(&g.id)).collect();
        (gone, workers)
    };
    drop(workers);
    // The folder is shared by every PC and Google keeps earlier versions: no second route.
    ingest::sync::configure(&p.db, None, true, false)?;
    ingest::backup::clear_destination(&p.db)?;
    let _ = p.db.log_activity(
        "library.in-drive",
        &format!("The library is now {}. The old folder stays at {old_folder}", root.display()),
        None,
    );
    Ok(HomeMoved {
        done: true,
        copied,
        failed,
        old_folder,
        removed: removed.into_iter().map(|g| g.name).collect(),
    })
}
