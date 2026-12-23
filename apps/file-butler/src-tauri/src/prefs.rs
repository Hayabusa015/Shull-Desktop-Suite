//! Preferences (Phase 5): start with Windows, start in the tray, and which events show a Windows
//! notification while File Butler's window isn't in front. Stored in app.db; kept in their own
//! lock so background threads can read them without touching the app state.

use serde::{Deserialize, Serialize};
use std::sync::RwLock;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt as _;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    /// Start File Butler when you sign in to Windows (it opens in the tray).
    pub launch_at_startup: bool,
    /// When started by Windows, stay in the tray instead of opening the window.
    pub start_hidden: bool,
    pub notify_review: bool,
    pub notify_filed: bool,
    pub notify_backup: bool,
    /// The first-run setup assistant has been completed (or skipped).
    pub setup_done: bool,
    /// Read scanned PDFs and photos with Windows text recognition (on this computer), to file them
    /// by their printed heading and find them by search. Student work is read for filing only.
    pub read_scans: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Preferences {
            launch_at_startup: false,
            start_hidden: true,
            notify_review: true,
            notify_filed: false,
            notify_backup: true,
            setup_done: false,
            read_scans: true,
        }
    }
}

pub struct Prefs(pub RwLock<Preferences>);

pub fn load(store: &settings::AppStore) -> Preferences {
    store
        .get("preferences")
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

/// Show a Windows notification for a background event, if the user wants one and the window isn't
/// already in front. Notifications carry the summary only (file names, never document content).
///
/// Only the window's thread knows whether the window is in front, and it's busy whenever a command waits
/// for the worker that reports this. So the rest happens there when it gets to it: no worker waits for it.
pub fn notify_event(app: &AppHandle, kind: &str, summary: &str) {
    let Some(p) = app
        .try_state::<Prefs>()
        .map(|p| p.0.read().map(|g| g.clone()).unwrap_or_default())
    else {
        return;
    };
    let wanted = match kind {
        "review" => p.notify_review,
        "filed" | "revised" => p.notify_filed,
        "backup-stopped" => p.notify_backup,
        _ => false,
    };
    if !wanted {
        return;
    }
    let title = match kind {
        "review" => "A file needs a decision",
        "filed" => "Filed",
        "revised" => "New version kept",
        _ => "Backup",
    };
    let (handle, summary) = (app.clone(), summary.to_string());
    let _ = app.run_on_main_thread(move || {
        let in_front = handle
            .get_webview_window("main")
            .map(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false))
            .unwrap_or(false);
        if !in_front {
            let _ = handle
                .notification()
                .builder()
                .title(title)
                .body(summary)
                .show();
        }
    });
}

type S<'a> = State<'a, std::sync::Mutex<crate::state::AppState>>;

#[tauri::command]
pub fn prefs_get(app: AppHandle, prefs: State<Prefs>) -> Result<Preferences, String> {
    let mut p = prefs.0.read().map_err(|e| e.to_string())?.clone();
    // The system setting is the truth for "launch at startup" (it can be changed in Task Manager).
    if let Ok(on) = app.autolaunch().is_enabled() {
        p.launch_at_startup = on;
    }
    Ok(p)
}

#[tauri::command]
pub fn prefs_set(
    app: AppHandle,
    state: S,
    prefs: State<Prefs>,
    value: Preferences,
) -> Result<Preferences, String> {
    let al = app.autolaunch();
    let r = if value.launch_at_startup {
        al.enable()
    } else {
        al.disable()
    };
    if let Err(e) = r {
        if value.launch_at_startup {
            return Err(format!(
                "Windows didn't allow Nest to start automatically: {e}"
            ));
        }
    }
    let was_reading = prefs.0.read().map(|p| p.read_scans).unwrap_or(true);
    {
        let mut s = state.lock().unwrap_or_else(|p| p.into_inner());
        s.store
            .set("preferences", &serde_json::to_value(&value).unwrap())
            .map_err(|e| e.to_string())?;
        ocr::set_enabled(value.read_scans);
        // Turned back on: the library worker re-reads scans it couldn't read before.
        if value.read_scans && !was_reading {
            if let Some(pid) = s.active().ok().map(|p| p.id.clone()) {
                s.restart_backup(&pid);
            }
        }
    }
    *prefs.0.write().map_err(|e| e.to_string())? = value.clone();
    Ok(value)
}
