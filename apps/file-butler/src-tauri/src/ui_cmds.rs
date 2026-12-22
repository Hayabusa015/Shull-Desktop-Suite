//! Commands behind the redesigned Files view: drag-and-drop moves, imports from Explorer, search,
//! previews, and folder/unit summaries. Profile data only through `AppState::active()`.

use crate::state::AppState;
use ingest::library_ops::{self, OpResult, SearchHit};
use ingest::summary::{self, FolderSummary};
use ingest::txn::RecycleBin;
use settings::ProfileKind;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// Move library entries into another library folder (journaled; never overwrites).
#[tauri::command]
pub fn library_move(state: S, paths: Vec<String>, dest: String) -> Cmd<Vec<OpResult>> {
    let s = lock(&state);
    let p = s.active()?;
    Ok(library_ops::move_entries(
        &p.db,
        &p.library,
        &paths,
        &dest,
        &RecycleBin,
    ))
}

/// Copy files or folders dropped from Explorer into a library folder (verified; originals untouched).
#[tauri::command]
pub fn library_import(state: S, paths: Vec<String>, dest: String) -> Cmd<Vec<OpResult>> {
    let s = lock(&state);
    let p = s.active()?;
    let sources: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    let out = library_ops::import(&p.db, &p.library, &sources, &dest);
    // Start version history for what came in.
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    let _ = ingest::resources::sweep(&ingest::resources::Revs {
        db: &p.db,
        lib: &p.library,
        pack,
        release: &RecycleBin,
    });
    Ok(out)
}

/// Files whose words can't be found yet, because File Butler hasn't read them.
#[tauri::command]
pub fn search_unread(state: S) -> Cmd<u32> {
    ingest::search::unread(&lock(&state).active()?.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn library_search(state: S, query: String) -> Cmd<Vec<SearchHit>> {
    let s = lock(&state);
    let p = s.active()?;
    Ok(library_ops::search_all(
        &p.db,
        &p.library,
        p.kind == ProfileKind::Personal,
        &query,
        30,
    ))
}

/// What the selected files would be renamed to (WorkWork names, or find and replace). Nothing changes.
#[tauri::command]
pub fn rename_plan(
    state: S,
    paths: Vec<String>,
    mode: ingest::rename::RenameMode,
) -> Cmd<Vec<ingest::rename::RenameRow>> {
    let s = lock(&state);
    let p = s.active()?;
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    Ok(ingest::rename::plan(&p.library, pack, &paths, &mode))
}

/// Rename the given files (never overwriting). Returns the reverse plan for Undo.
#[tauri::command]
pub fn rename_apply(
    state: S,
    items: Vec<ingest::rename::RenameItem>,
) -> Cmd<ingest::rename::RenameResult> {
    let s = lock(&state);
    let p = s.active()?;
    Ok(ingest::rename::apply(&p.db, &p.library, &items))
}

/// Office's embedded preview image, when the file has one.
#[tauri::command]
pub fn thumbnail(state: S, path: String) -> Cmd<Option<String>> {
    let s = lock(&state);
    let abs = s
        .active()?
        .library
        .resolve(&path)
        .map_err(|e| e.to_string())?;
    Ok(ingest::docprops::thumbnail_data_url(&abs))
}

/// The best preview of an Office file: embedded thumbnail, the Windows Shell thumbnail, or a PDF
/// made by LibreOffice when it's installed. Runs off the UI thread (a conversion takes seconds).
#[tauri::command]
pub async fn office_preview(
    app: tauri::AppHandle,
    path: String,
    size: u32,
) -> Cmd<ingest::preview::Preview> {
    use tauri::Manager;
    let (root, abs) = {
        let st = app.state::<Mutex<AppState>>();
        let s = lock(&st);
        let lib = &s.active()?.library;
        (
            lib.root().to_path_buf(),
            lib.resolve(&path).map_err(|e| e.to_string())?,
        )
    };
    tauri::async_runtime::spawn_blocking(move || Ok(ingest::preview::office_at(&root, &abs, size)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn folder_summary(state: S, path: String) -> Cmd<FolderSummary> {
    let s = lock(&state);
    let p = s.active()?;
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    summary::summarize(&p.library, pack, &path)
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
pub fn renumber_check(state: S) -> Cmd<Option<ingest::renumber::RenumberPlan>> {
    let s = lock(&state);
    let p = s.active()?;
    if p.kind != ProfileKind::Teaching {
        return Ok(None);
    }
    ingest::renumber::check(&p.db, &p.library, &s.pack)
}

/// Rename the approved rows (never overwriting) and remember that the library follows these rules.
/// Returns the reverse plan for Undo.
#[tauri::command]
pub fn renumber_apply(
    state: S,
    items: Vec<ingest::renumber::RenumberItem>,
    finish: bool,
) -> Cmd<ingest::renumber::RenumberResult> {
    let s = lock(&state);
    let p = s.active()?;
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    ingest::renumber::apply(&p.db, &p.library, pack, &items, finish)
}

/// Leave the library's numbers as they are: the offer isn't made again for these rules.
#[tauri::command]
pub fn renumber_dismiss(state: S) -> Cmd<()> {
    let s = lock(&state);
    let p = s.active()?;
    ingest::renumber::dismiss(&p.db, &p.library, &s.pack)
}
