//! Commands behind the redesigned Files view: drag-and-drop moves, imports from Explorer, search,
//! previews, and folder/unit summaries. Profile data only through `AppState::active()`.

use crate::commands::{apart, change, folder, off_thread, revs, rules};
use crate::state::AppState;
use ingest::library_ops::{self, OpResult, SearchHit};
use ingest::summary::{self, FolderSummary};
use ingest::txn::RecycleBin;
use settings::ProfileKind;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, State};

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// Move library entries into another library folder (journaled; never overwrites).
#[tauri::command]
pub async fn library_move(app: AppHandle, paths: Vec<String>, dest: String) -> Cmd<Vec<OpResult>> {
    change(app, move |p, _| {
        Ok(library_ops::move_entries(
            &p.db,
            &p.library,
            &paths,
            &dest,
            &RecycleBin,
        ))
    })
    .await
}

/// Copy files or folders dropped from Explorer into a library folder (verified; originals untouched).
#[tauri::command]
pub async fn library_import(
    app: AppHandle,
    paths: Vec<String>,
    dest: String,
) -> Cmd<Vec<OpResult>> {
    change(app, move |p, pack| {
        let sources: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        let out = library_ops::import(&p.db, &p.library, &sources, &dest);
        // Start version history for what came in.
        let _ = ingest::resources::sweep(&revs(p, pack));
        Ok(out)
    })
    .await
}

/// Files whose words can't be found yet, because File Butler hasn't read them.
#[tauri::command]
pub fn search_unread(state: S) -> Cmd<u32> {
    ingest::search::unread(&lock(&state).active()?.db).map_err(|e| e.to_string())
}

/// Goes through every folder of the library.
#[tauri::command]
pub async fn library_search(app: AppHandle, query: String) -> Cmd<Vec<SearchHit>> {
    off_thread(move || {
        let (p, _) = apart(&app)?;
        Ok(library_ops::search_all(
            &p.db,
            &p.library,
            p.kind == ProfileKind::Personal,
            &query,
            30,
        ))
    })
    .await
}

/// What the selected files would be renamed to (WorkWork names, or find and replace). Nothing changes.
/// Reads the start of each one, which Google Drive may have to fetch first.
#[tauri::command]
pub async fn rename_plan(
    app: AppHandle,
    paths: Vec<String>,
    mode: ingest::rename::RenameMode,
) -> Cmd<Vec<ingest::rename::RenameRow>> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        Ok(ingest::rename::plan(&p.library, rules(&p, &pack), &paths, &mode))
    })
    .await
}

/// Rename the given files (never overwriting). Returns the reverse plan for Undo.
#[tauri::command]
pub async fn rename_apply(
    app: AppHandle,
    items: Vec<ingest::rename::RenameItem>,
) -> Cmd<ingest::rename::RenameResult> {
    change(app, move |p, _| Ok(ingest::rename::apply(&p.db, &p.library, &items))).await
}

/// Office's embedded preview image, when the file has one. Reads the file, which Google Drive may have to
/// fetch first.
#[tauri::command]
pub async fn thumbnail(app: AppHandle, path: String) -> Cmd<Option<String>> {
    off_thread(move || {
        let abs = folder(&app)?.resolve(&path).map_err(|e| e.to_string())?;
        Ok(ingest::docprops::thumbnail_data_url(&abs))
    })
    .await
}

/// The best preview of an Office file: embedded thumbnail, the Windows Shell thumbnail, or a PDF
/// made by LibreOffice when it's installed. Runs off the UI thread (a conversion takes seconds).
#[tauri::command]
pub async fn office_preview(
    app: AppHandle,
    path: String,
    size: u32,
) -> Cmd<ingest::preview::Preview> {
    off_thread(move || {
        let lib = folder(&app)?;
        let abs = lib.resolve(&path).map_err(|e| e.to_string())?;
        Ok(ingest::preview::office_at(&lib.own_dir(), &abs, size))
    })
    .await
}

/// Goes through every folder below this one.
#[tauri::command]
pub async fn folder_summary(app: AppHandle, path: String) -> Cmd<FolderSummary> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        summary::summarize(&p.library, rules(&p, &pack), &path)
    })
    .await
}

/// Open the Windows Recycle Bin, where everything File Butler removes can be restored.
#[tauri::command]
pub fn open_recycle_bin() -> Cmd<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("shell:RecycleBinFolder")
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        Err("The Recycle Bin shortcut is available on Windows.".into())
    }
}

/// What a file's name says it is (WorkWork grammar), for the details panel.
#[derive(serde::Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct NameInfo {
    pub doc_type: Option<String>,
    pub section: Option<String>,
    pub unit: Option<u32>,
    pub key: bool,
    pub version: Option<String>,
}

#[tauri::command]
pub fn describe_name(state: S, name: String) -> Cmd<NameInfo> {
    let s = lock(&state);
    let p = classify::parse_name(&name, &s.pack);
    Ok(match p {
        Some(p) => NameInfo {
            doc_type: Some(p.doc_type.replace('_', " ")),
            section: match &p.scope {
                classify::NameScope::Section { code } => Some(code.clone()),
                _ => None,
            },
            unit: match &p.scope {
                classify::NameScope::Unit { number } => Some(*number),
                _ => None,
            },
            key: p.key,
            version: p.version,
        },
        None => NameInfo {
            doc_type: None,
            section: None,
            unit: None,
            key: false,
            version: None,
        },
    })
}

/// When WorkWork moved units to new numbers since the library was last checked (SHULL-CHG-0172), the
/// renames that bring the library in line. None when nothing in the library needs to change.
#[tauri::command]
pub async fn renumber_check(
    app: AppHandle,
) -> Cmd<Option<ingest::renumber::RenumberPlan>> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        if p.kind != ProfileKind::Teaching {
            return Ok(None);
        }
        ingest::renumber::check(&p.db, &p.library, &pack)
    })
    .await
}

/// Rename the approved rows (never overwriting) and remember that the library follows these rules.
/// Returns the reverse plan for Undo.
#[tauri::command]
pub async fn renumber_apply(
    app: AppHandle,
    items: Vec<ingest::renumber::RenumberItem>,
    finish: bool,
) -> Cmd<ingest::renumber::RenumberResult> {
    change(app, move |p, pack| {
        ingest::renumber::apply(&p.db, &p.library, rules(p, pack), &items, finish)
    })
    .await
}

/// Leave the library's numbers as they are: the offer isn't made again for these rules.
#[tauri::command]
pub async fn renumber_dismiss(app: AppHandle) -> Cmd<()> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        ingest::renumber::dismiss(&p.db, &p.library, &pack)
    })
    .await
}
