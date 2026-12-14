//! The typed command surface the UI may call. Each library command takes a path relative to the
//! active profile's root and resolves it through `Library`, which refuses anything outside it.

use crate::state::AppState;
use classify::RulePackInfo;
use file_registry::{Entry, EntryKind, IntegrityReport, Properties};
use serde::Serialize;
use settings::{ProfileKind, ProfileSummary};
use std::collections::BTreeMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub device_id: String,
    pub data_dir: String,
    pub rule_pack: RulePackInfo,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: S) -> Cmd<AppInfo> {
    let s = lock(&state);
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        device_id: s.store.device_id().map_err(|e| e.to_string())?,
        data_dir: s.data_dir.to_string_lossy().into(),
        rule_pack: s.pack.info(),
    })
}

#[tauri::command]
pub fn list_profiles(state: S) -> Cmd<Vec<ProfileSummary>> {
    lock(&state)
        .store
        .list_profiles()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_profile(
    app: AppHandle,
    state: S,
    name: String,
    kind: ProfileKind,
    root: String,
) -> Cmd<ProfileSummary> {
    let mut s = lock(&state);
    s.outside_links(std::path::Path::new(&root))?;
    let pack = s.pack.clone();
    let p = s
        .store
        .create_profile(
            &name,
            kind,
            std::path::Path::new(&root),
            (kind == ProfileKind::Teaching).then_some(&pack),
        )
        .map_err(|e| e.to_string())?;
    s.restart_backup(&p.id);
    s.restart_engine(&p.id);
    if s.active.is_none() {
        s.activate(&p.id)?;
        allow_assets(&app, &s);
    }
    crate::tray::refresh(&app, &s);
    Ok(p)
}

#[tauri::command]
pub fn switch_profile(app: AppHandle, state: S, id: String) -> Cmd<Vec<ProfileSummary>> {
    let mut s = lock(&state);
    s.activate(&id)?;
    allow_assets(&app, &s);
    crate::tray::refresh(&app, &s);
    s.store.list_profiles().map_err(|e| e.to_string())
}

/// Take a library off the list (Settings › Manage libraries). Only the entry goes: its folder, its
/// files and its database file stay exactly as they are. The open library can't be removed, nor the
/// only one that watches Content Factory's outbox. Its background workers are stopped off the main
/// thread, and the Google sign-in its backup kept (which no screen could reach any more) is
/// forgotten.
#[tauri::command]
pub fn remove_profile(app: AppHandle, state: S, id: String) -> Cmd<Vec<ProfileSummary>> {
    let (workers, list) = {
        let mut s = lock(&state);
        if s.active.as_ref().is_some_and(|p| p.id == id) {
            return Err(
                "This is the open library. Switch to another library first, then remove it.".into(),
            );
        }
        if s.sole_outbox(&id).is_some() {
            return Err("This library watches Content Factory's outbox. Open the library Content Factory should use, set the outbox there in Set up sync, then remove this one.".into());
        }
        let removed = s.store.remove_profile(&id).map_err(|e| e.to_string())?;
        let workers = s.forget_profile(&removed.id);
        crate::tray::refresh(&app, &s);
        (workers, s.store.list_profiles().map_err(|e| e.to_string())?)
    };
    {
        use drive_api::TokenStore;
        let _ = drive_api::CredentialStore::for_profile(&id).clear();
    }
    std::thread::spawn(move || drop(workers));
    Ok(list)
}

/// Image thumbnails are served through the asset protocol, scoped to the active profile's root only.
pub fn allow_assets(app: &AppHandle, s: &AppState) {
    if let Some(p) = &s.active {
        let _ = app
            .asset_protocol_scope()
            .allow_directory(p.library.root(), true);
        // LibreOffice previews are cached in the hidden .butler folder, which a plain directory
        // grant may not cover (leading-dot rules differ by platform). Allow that one folder too.
        let _ = app.asset_protocol_scope().allow_directory(
            p.library
                .root()
                .join(file_registry::library::BUTLER_DIR)
                .join("preview"),
            false,
        );
    }
}

#[tauri::command]
pub fn library_list(state: S, path: String) -> Cmd<Vec<Entry>> {
    lock(&state)
        .active()?
        .library
        .list_dir(&path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn library_tree(state: S, path: String) -> Cmd<Vec<Entry>> {
    lock(&state)
        .active()?
        .library
        .tree_children(&path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn library_properties(state: S, path: String, with_hash: bool) -> Cmd<Properties> {
    lock(&state)
        .active()?
        .library
        .properties(&path, with_hash)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn library_create_folder(state: S, parent: String, name: String) -> Cmd<Entry> {
    let s = lock(&state);
    let p = s.active()?;
    let e = p
        .library
        .create_folder(&parent, &name)
        .map_err(|e| e.to_string())?;
    let _ = p.db.log_activity(
        "library.folder-created",
        &format!("Folder created: {}", e.path),
        None,
    );
    Ok(e)
}

#[tauri::command]
pub fn library_rename(state: S, path: String, new_name: String) -> Cmd<Entry> {
    let s = lock(&state);
    let p = s.active()?;
    let e = p
        .library
        .rename(&path, &new_name)
        .map_err(|e| e.to_string())?;
    // Identity and history follow the file to its new name.
    ingest::library_ops::reindex_prefix(&p.db, &path, &e.path);
    let _ = p.db.log_activity(
        "library.renamed",
        &format!("Renamed {path} → {}", e.path),
        None,
    );
    Ok(e)
}

#[tauri::command]
pub fn library_recycle(state: S, paths: Vec<String>) -> Cmd<u32> {
    let s = lock(&state);
    let p = s.active()?;
    let mut n = 0;
    for path in &paths {
        p.library
            .move_to_recycle_bin(path)
            .map_err(|e| format!("{path}: {e}"))?;
        ingest::resources::on_recycled(&p.db, path);
        let _ = p.db.log_activity(
            "library.recycled",
            &format!("Moved to Recycle Bin: {path}"),
            None,
        );
        n += 1;
    }
    Ok(n)
}

/// Open with the default app (Word, PowerPoint, Acrobat...). Office is not required by Butler itself.
#[tauri::command]
pub fn open_entry(state: S, path: String) -> Cmd<()> {
    let abs = lock(&state)
        .active()?
        .library
        .resolve(&path)
        .map_err(|e| e.to_string())?;
    tauri_plugin_opener::open_path(abs, None::<&str>).map_err(|e| e.to_string())
}

/// Show in Windows Explorer with the item selected.
#[tauri::command]
pub fn reveal_entry(state: S, path: String) -> Cmd<()> {
    let abs = lock(&state)
        .active()?
        .library
        .resolve(&path)
        .map_err(|e| e.to_string())?;
    tauri_plugin_opener::reveal_item_in_dir(abs).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn absolute_path(state: S, path: String) -> Cmd<String> {
    Ok(lock(&state)
        .active()?
        .library
        .resolve(&path)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into())
}

#[tauri::command]
pub fn search_rebuild(state: S) -> Cmd<()> {
    let mut s = lock(&state);
    let pid = {
        let p = s.active()?;
        ingest::search::rebuild_index(&p.db).map_err(|e| e.to_string())?;
        let _ = p.db.log_activity(
            "search.rebuilt",
            "Search index rebuilt from the library; your files weren't affected",
            None,
        );
        p.id.clone()
    };
    // The library worker reads every file again in the background.
    s.restart_backup(&pid);
    Ok(())
}

#[tauri::command]
pub fn integrity_check(state: S) -> Cmd<IntegrityReport> {
    let s = lock(&state);
    let p = s.active()?;
    let r = p.db.integrity_check().map_err(|e| e.to_string())?;
    let _ = p.db.log_activity(
        "db.integrity",
        if r.ok {
            "Database integrity check passed"
        } else {
            "Database integrity check found problems"
        },
        None,
    );
    Ok(r)
}

#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DashboardStats {
    pub files: u32,
    pub folders: u32,
    #[ts(type = "number")]
    pub bytes: u64,
    pub by_kind: BTreeMap<String, u32>,
    pub by_course: BTreeMap<String, u32>,
    /// Files whose modified date falls on each of the last 14 days, oldest first.
    pub modified_per_day: Vec<u32>,
    /// True when the walk stopped at the safety cap.
    pub truncated: bool,
    pub resources: u32,
    pub backup_configured: bool,
}

const WALK_CAP: u32 = 50_000;

#[tauri::command]
pub fn dashboard_stats(state: S) -> Cmd<DashboardStats> {
    let s = lock(&state);
    let p = s.active()?;
    let mut st = DashboardStats {
        files: 0,
        folders: 0,
        bytes: 0,
        by_kind: BTreeMap::new(),
        by_course: BTreeMap::new(),
        modified_per_day: vec![0; 14],
        truncated: false,
        resources: 0,
        backup_configured: false,
    };
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let today = now_ms.div_euclid(86_400_000);
    let mut stack = vec![String::new()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = p.library.list_dir(&dir) else {
            continue;
        };
        for e in entries {
            if st.files + st.folders >= WALK_CAP {
                st.truncated = true;
                break;
            }
            if e.kind == EntryKind::Folder {
                st.folders += 1;
                stack.push(e.path);
                continue;
            }
            st.files += 1;
            st.bytes += e.size;
            *st.by_kind
                .entry(
                    serde_json::to_value(e.kind)
                        .unwrap()
                        .as_str()
                        .unwrap_or("other")
                        .to_string(),
                )
                .or_default() += 1;
            if let Some(c) = e.course {
                *st.by_course.entry(c).or_default() += 1;
            }
            if let Some(m) = e.modified {
                let age = today - m.div_euclid(86_400_000);
                if (0..14).contains(&age) {
                    st.modified_per_day[13 - age as usize] += 1;
                }
            }
        }
    }
    st.resources =
        p.db.conn
            .query_row("SELECT COUNT(*) FROM resources", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
    st.backup_configured =
        p.db.conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM backup_destinations)",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
    Ok(st)
}

#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub id: String,
    pub at: String,
    pub kind: String,
    pub summary: String,
}

#[tauri::command]
pub fn recent_activity(state: S, limit: u32) -> Cmd<Vec<ActivityEvent>> {
    let s = lock(&state);
    let p = s.active()?;
    let mut q = p
        .db
        .conn
        .prepare(
            "SELECT id, at, kind, summary FROM activity_events ORDER BY at DESC, id DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = q
        .query_map([limit.min(500)], |r| {
            Ok(ActivityEvent {
                id: r.get(0)?,
                at: r.get(1)?,
                kind: r.get(2)?,
                summary: r.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn default_library_root(app: AppHandle, kind: ProfileKind) -> Cmd<String> {
    // Windows always has Documents; fall back to <home>/Documents where a platform reports none.
    let docs = match app.path().document_dir() {
        Ok(d) => d,
        Err(_) => app
            .path()
            .home_dir()
            .map_err(|e| e.to_string())?
            .join("Documents"),
    };
    let leaf = match kind {
        ProfileKind::Teaching => "Teaching",
        ProfileKind::Personal => "Personal",
    };
    Ok(docs
        .join("Shull File Butler")
        .join(leaf)
        .to_string_lossy()
        .into())
}
