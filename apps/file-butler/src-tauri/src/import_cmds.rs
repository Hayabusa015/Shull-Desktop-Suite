//! Find & Import commands. Scanning and importing run off the UI thread and report progress as
//! "import-progress" events. Only folders the user picks are read (ADR-0007).

use crate::commands::{apart, change, off_thread, revs, rules};
use crate::state::AppState;
use ingest::import_wizard::{self, ExecuteRequest, ImportPlan, ImportReport, ScanRoot};
use ingest::txn::RecycleBin;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use ts_rs::TS;

#[derive(Serialize, Clone, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportSource {
    pub path: String,
    pub label: String,
    /// "downloads" | "drive" | "google-drive"
    pub kind: String,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    /// "scan" | "plan" | "import"
    pub phase: String,
    pub done: u32,
    pub total: u32,
    pub current: String,
}

/// Places worth offering: Downloads, Google Drive for Desktop, and other drives (flash drives). Looks under
/// every drive letter, which can take long (see `backup_view`).
#[tauri::command]
pub async fn import_sources(app: AppHandle) -> Result<Vec<ImportSource>, String> {
    off_thread(move || sources(&app)).await
}

fn sources(app: &AppHandle) -> Result<Vec<ImportSource>, String> {
    let mut out = Vec::new();
    // Windows always reports Downloads; elsewhere fall back to <home>/Downloads.
    let downloads = app
        .path()
        .download_dir()
        .ok()
        .or_else(|| app.path().home_dir().ok().map(|h| h.join("Downloads")));
    if let Some(d) = downloads {
        if d.is_dir() {
            out.push(ImportSource {
                path: d.to_string_lossy().into(),
                label: "Downloads".into(),
                kind: "downloads".into(),
            });
        }
    }
    let mut gdrive: Vec<PathBuf> = Vec::new();
    if let Ok(home) = app.path().home_dir() {
        for c in ["My Drive", "Google Drive", "Google Drive/My Drive"] {
            gdrive.push(home.join(c));
        }
    }
    #[cfg(windows)]
    {
        let system = std::env::var("SystemDrive")
            .unwrap_or_else(|_| "C:".into())
            .to_uppercase();
        for l in b'D'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", l as char));
            if !root.exists() || format!("{}:", l as char) == system {
                continue;
            }
            let my = root.join("My Drive");
            if my.is_dir() {
                gdrive.push(my);
                continue;
            }
            out.push(ImportSource {
                path: root.to_string_lossy().into(),
                label: format!("Drive {}: (flash drive or disk)", l as char),
                kind: "drive".into(),
            });
        }
    }
    #[cfg(not(windows))]
    {
        for base in ["/media", "/run/media", "/Volumes"] {
            let Ok(rd) = std::fs::read_dir(base) else {
                continue;
            };
            for e in rd.flatten() {
                let p = e.path();
                // /run/media/<user>/<volume> and /media/<user>/<volume>
                let vols: Vec<PathBuf> = std::fs::read_dir(&p)
                    .map(|r| {
                        r.flatten()
                            .map(|x| x.path())
                            .filter(|x| x.is_dir())
                            .collect()
                    })
                    .unwrap_or_default();
                for v in if vols.is_empty() {
                    vec![p.clone()]
                } else {
                    vols
                } {
                    out.push(ImportSource {
                        label: format!(
                            "{} (drive)",
                            v.file_name()
                                .map(|n| n.to_string_lossy().to_string())
                                .unwrap_or_default()
                        ),
                        path: v.to_string_lossy().into(),
                        kind: "drive".into(),
                    });
                }
            }
        }
    }
    for g in gdrive {
        if g.is_dir() && !out.iter().any(|s| Path::new(&s.path) == g) {
            out.push(ImportSource {
                path: g.to_string_lossy().into(),
                label: "Google Drive (My Drive)".into(),
                kind: "google-drive".into(),
            });
        }
    }
    Ok(out)
}

fn emit(app: &AppHandle, phase: &str, done: usize, total: usize, current: &str) {
    let _ = app.emit(
        "import-progress",
        ImportProgress {
            phase: phase.into(),
            done: done as u32,
            total: total as u32,
            current: current.into(),
        },
    );
}

/// Scan the chosen places and build a plan. Reads only; nothing is copied yet.
#[tauri::command]
pub async fn import_scan(
    app: AppHandle,
    roots: Vec<ScanRoot>,
    include_images: bool,
) -> Result<ImportPlan, String> {
    if roots.is_empty() {
        return Err("Choose at least one place to look.".into());
    }
    let mut checked = Vec::new();
    for r in roots {
        let p = PathBuf::from(&r.path);
        if !p.is_dir() {
            return Err(format!(
                "{} isn't available. Is the drive plugged in?",
                r.path
            ));
        }
        let c = file_registry::paths::canonical(&p).map_err(|e| e.to_string())?;
        if c.parent().is_some() {
            if let Some(why) = crate::ingest_cmds::denied(&app, &c) {
                if r.kind != "drive" {
                    return Err(format!("Can't search {}: {why}.", r.path));
                }
            }
        }
        checked.push(ScanRoot {
            path: c.to_string_lossy().into(),
            kind: r.kind,
        });
    }
    let lib_root = {
        let st = app.state::<Mutex<AppState>>();
        let s = st.lock().unwrap_or_else(|p| p.into_inner());
        s.active()?.library.root().to_path_buf()
    };
    let app2 = app.clone();
    off_thread(move || {
        let (found, truncated, online_only) =
            import_wizard::scan_counting(&checked, &lib_root, include_images, &|n, cur| {
                emit(&app2, "scan", n, 0, cur)
            });
        emit(&app2, "plan", found.len(), found.len(), "");
        let (p, pack) = apart(&app2)?;
        let _ = ingest::index::refresh(&p.db, &p.library);
        let mut plan = import_wizard::plan(
            &p.db,
            &p.library,
            rules(&p, &pack),
            ingest::watched::thresholds(&p.db),
            checked,
            found,
            truncated,
        );
        plan.online_only = online_only;
        let st = app2.state::<Mutex<AppState>>();
        let mut s = st.lock().unwrap_or_else(|p| p.into_inner());
        s.import_plan = Some((p.id, plan.clone()));
        Ok(plan)
    })
    .await
}

/// Carry out the confirmed plan.
#[tauri::command]
pub async fn import_execute(
    app: AppHandle,
    request: ExecuteRequest,
) -> Result<ImportReport, String> {
    change(app.clone(), move |p, pack| {
        let plan = {
            let st = app.state::<Mutex<AppState>>();
            let mut s = st.lock().unwrap_or_else(|p| p.into_inner());
            // Made for the library that was open then, which isn't always the one that's open now.
            s.import_plan.take().filter(|(id, _)| *id == p.id)
        };
        let (_, plan) = plan.ok_or("The scan expired. Scan again.")?;
        let rep =
            import_wizard::execute(&p.db, &p.library, &plan, &request, &RecycleBin, &|d, t| {
                emit(&app, "import", d, t, "")
            });
        let _ = ingest::resources::sweep(&revs(p, pack));
        Ok(rep)
    })
    .await
}
