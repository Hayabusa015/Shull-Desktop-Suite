//! The typed command surface the UI may call. Each library command takes a path relative to the
//! active profile's root and resolves it through `Library`, which refuses anything outside it.

use crate::state::AppState;
use classify::{RulePack, RulePackInfo};
use file_registry::{Entry, IntegrityReport, Library, Properties};
use ingest::{resources::Revs, txn::RecycleBin};
use serde::Serialize;
use settings::{OpenProfile, ProfileKind, ProfileSummary};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, State};
use ts_rs::TS;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// Do something slow on a thread of its own. The other commands take turns on the window's thread, and all
/// of them need the app's lock: whatever waits there for Windows, for Google Drive or for a long read keeps
/// every screen waiting with it. So a slow command comes here, and lets go of the lock before the slow part.
pub(crate) async fn off_thread<T: Send + 'static>(
    f: impl FnOnce() -> Cmd<T> + Send + 'static,
) -> Cmd<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// The open library on a connection of its own, and the rules in use, for `off_thread`.
pub(crate) fn apart<R: Runtime>(app: &AppHandle<R>) -> Cmd<(OpenProfile, RulePack)> {
    let state = app.state::<Mutex<AppState>>();
    let s = lock(&state);
    Ok((s.active_apart()?, s.pack.clone()))
}

/// Change documents in the open library, off the window's thread, one change at a time: a second one waits
/// until the first is done. The app's lock used to see to that, and kept every screen waiting along with it.
/// What only looks never comes here, so it never waits.
pub(crate) async fn change<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    f: impl FnOnce(&OpenProfile, &RulePack) -> Cmd<T> + Send + 'static,
) -> Cmd<T> {
    static TURN: Mutex<()> = Mutex::new(());
    let asked_for = folder(&app)?;
    off_thread(move || {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        let (p, pack) = apart(&app)?;
        if p.library.root() != asked_for.root() {
            return Err("The library changed meanwhile, so nothing was done. Try again.".into());
        }
        f(&p, &pack)
    })
    .await
}

/// The rules for this library: only a teaching library has any.
pub(crate) fn rules<'a>(p: &OpenProfile, pack: &'a RulePack) -> Option<&'a RulePack> {
    (p.kind == ProfileKind::Teaching).then_some(pack)
}

/// What the document commands in `ingest` work with. What they replace goes to the Recycle Bin.
pub(crate) fn revs<'a>(p: &'a OpenProfile, pack: &'a RulePack) -> Revs<'a> {
    Revs {
        db: &p.db,
        lib: &p.library,
        pack: rules(p, pack),
        release: &RecycleBin,
    }
}

/// The open library's folder, for `off_thread`.
pub(crate) fn folder<R: Runtime>(app: &AppHandle<R>) -> Cmd<Library> {
    let state = app.state::<Mutex<AppState>>();
    let s = lock(&state);
    Ok(s.active()?.library.clone())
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
    let dir = std::path::Path::new(&root);
    // SHULL Science in Google Drive is the library itself, the same one on every PC (ADR-0029).
    let one = kind == ProfileKind::Teaching
        && dir
            .file_name()
            .is_some_and(|n| n.eq_ignore_ascii_case(ingest::jobs::filing::SHULL_SCIENCE))
        && ingest::jobs::filing::check_shull_science(dir, &pack).is_ok();
    let p = if one {
        s.store.create_profile_in_drive(&name, dir, &pack)
    } else {
        s.store.create_profile(
            &name,
            kind,
            dir,
            (kind == ProfileKind::Teaching).then_some(&pack),
        )
    }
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
            return Err("This library watches Fenix's outbox. Open the library Fenix should use, set the outbox there in Settings, then remove this one.".into());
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
            p.library.own_dir().join("preview"),
            false,
        );
    }
}

#[tauri::command]
pub async fn library_list<R: Runtime>(app: AppHandle<R>, path: String) -> Cmd<Vec<Entry>> {
    off_thread(move || folder(&app)?.list_dir(&path).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn library_tree(app: AppHandle, path: String) -> Cmd<Vec<Entry>> {
    off_thread(move || {
        folder(&app)?
            .tree_children(&path)
            .map_err(|e| e.to_string())
    })
    .await
}

/// `with_hash` reads the whole file, which Google Drive may have to fetch first.
#[tauri::command]
pub async fn library_properties(
    app: AppHandle,
    path: String,
    with_hash: bool,
) -> Cmd<Properties> {
    off_thread(move || {
        folder(&app)?
            .properties(&path, with_hash)
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn library_create_folder(app: AppHandle, parent: String, name: String) -> Cmd<Entry> {
    change(app, move |p, _| {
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
    })
    .await
}

#[tauri::command]
pub async fn library_rename(app: AppHandle, path: String, new_name: String) -> Cmd<Entry> {
    change(app, move |p, _| {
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
    })
    .await
}

/// Windows can ask about this one too (a file its Recycle Bin can't hold).
#[tauri::command]
pub async fn library_recycle(app: AppHandle, paths: Vec<String>) -> Cmd<u32> {
    change(app, move |p, _| {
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
    })
    .await
}

/// Open with the default app (Word, PowerPoint, Acrobat...). Office is not required by Butler itself.
///
/// With no program chosen for a kind of file yet, Windows asks which one to use, and says that the file is
/// open only once that's answered: minutes later, when the question came up behind another window.
#[tauri::command]
pub async fn open_entry(app: AppHandle, path: String) -> Cmd<()> {
    off_thread(move || {
        let abs = folder(&app)?.resolve(&path).map_err(|e| e.to_string())?;
        match tauri_plugin_opener::open_path(abs, None::<&str>) {
            Err(tauri_plugin_opener::Error::Io(e)) if closed_unanswered(&e) => Ok(()),
            r => r.map_err(|e| e.to_string()),
        }
    })
    .await
}

/// The question which program to use was closed without an answer (ERROR_CANCELLED): nothing went wrong.
fn closed_unanswered(e: &std::io::Error) -> bool {
    cfg!(windows) && e.raw_os_error() == Some(1223)
}

/// Show in Windows Explorer with the item selected.
#[tauri::command]
pub async fn reveal_entry(app: AppHandle, path: String) -> Cmd<()> {
    off_thread(move || {
        let abs = folder(&app)?.resolve(&path).map_err(|e| e.to_string())?;
        tauri_plugin_opener::reveal_item_in_dir(abs).map_err(|e| e.to_string())
    })
    .await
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

/// Reads the whole database.
#[tauri::command]
pub async fn integrity_check(app: AppHandle) -> Cmd<IntegrityReport> {
    off_thread(move || {
        let (p, _) = apart(&app)?;
        let r = p.db.integrity_check().map_err(|e| e.to_string())?;
        if !r.ok {
            let _ = p.db.log_activity(
                "db.integrity",
                "Database integrity check found problems",
                None,
            );
        }
        Ok(r)
    })
    .await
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
            // Before 0.9.0 every check that passed was written here, several a minute.
            "SELECT id, at, kind, summary FROM activity_events
             WHERE summary <> 'Database integrity check passed' ORDER BY at DESC, id DESC LIMIT ?1",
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

/// Looks for SHULL Science under every drive letter, which can take long (see `backup_view`).
#[tauri::command]
pub async fn default_library_root(app: AppHandle, kind: ProfileKind) -> Cmd<String> {
    off_thread(move || {
        if kind == ProfileKind::Teaching {
            let (roots, pack) = {
                let state = app.state::<Mutex<AppState>>();
                let s = lock(&state);
                let roots = s.store.library_roots().map_err(|e| e.to_string())?;
                (roots, s.pack.clone())
            };
            if let Some(d) = ingest::jobs::filing::detect_shull_science(&pack) {
                if !roots.iter().any(|(_, r)| file_registry::paths::overlaps(r, &d)) {
                    return Ok(d.to_string_lossy().into());
                }
            }
        }
        in_documents(&app, kind)
    })
    .await
}

fn in_documents(app: &AppHandle, kind: ProfileKind) -> Cmd<String> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::{poll_fn, Future};
    use std::path::Path;
    use std::pin::Pin;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::channel;
    use std::sync::Arc;
    use std::task::Poll;
    use std::time::Duration;
    use tauri::async_runtime::{block_on, spawn};
    use tauri::test::MockRuntime;

    const LONG: Duration = Duration::from_secs(10);

    /// The app with two libraries, "Home" open and "Club" beside it. Each holds one document.
    fn app(dir: &Path) -> (tauri::App<MockRuntime>, [String; 2]) {
        let mut s = AppState::new(dir.join("data"), Arc::new(|_| {})).unwrap();
        let ids = ["Home", "Club"].map(|name| {
            let root = dir.join(name);
            std::fs::create_dir_all(&root).unwrap();
            std::fs::write(root.join(format!("{name}.txt")), name).unwrap();
            let p = s.store.create_profile(name, ProfileKind::Personal, &root, None);
            p.unwrap().id
        });
        s.activate(&ids[0]).unwrap();
        let app = tauri::test::mock_app();
        app.manage(Mutex::new(s));
        (app, ids)
    }

    /// The answer, or a failed test: never a test that hangs.
    fn soon<T: Send + 'static>(f: impl Future<Output = T> + Send + 'static) -> T {
        let (tx, rx) = channel();
        spawn(async move {
            let _ = tx.send(f.await);
        });
        rx.recv_timeout(LONG / 2).expect("kept waiting")
    }

    /// Asked for now, answered later.
    async fn asked<T>(f: impl Future<Output = Cmd<T>>) -> Pin<Box<impl Future<Output = Cmd<T>>>> {
        let mut f = Box::pin(f);
        poll_fn(|cx| {
            assert!(f.as_mut().poll(cx).is_pending());
            Poll::Ready(())
        })
        .await;
        f
    }

    /// Windows asked which program opens a PDF, and no folder was shown until that was answered. A long
    /// copy did the same.
    #[test]
    fn folders_are_shown_while_a_change_goes_on() {
        let d = tempfile::tempdir().unwrap();
        let (app, _) = app(d.path());
        let app = app.handle().clone();
        let ((began, busy), (go_on, wait)) = (channel(), channel::<()>());
        let long = spawn(change(app.clone(), move |_, _| {
            began.send(()).unwrap();
            let _ = wait.recv_timeout(LONG);
            Ok("done")
        }));
        busy.recv_timeout(LONG).unwrap();
        let files = soon(library_list(app.clone(), String::new())).unwrap();
        assert_eq!(files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["Home.txt"]);
        // Nor does it hold the lock that everything else in the app needs.
        assert!(app.state::<Mutex<AppState>>().try_lock().is_ok());
        go_on.send(()).unwrap();
        assert_eq!(block_on(long).unwrap(), Ok("done"));
    }

    #[test]
    fn two_changes_never_run_at_the_same_time() {
        let d = tempfile::tempdir().unwrap();
        let (app, _) = app(d.path());
        let app = app.handle().clone();
        let at_work = Arc::new(AtomicBool::new(false));
        let changes: Vec<_> = (0..4)
            .map(|n| {
                let at_work = at_work.clone();
                spawn(change(app.clone(), move |_, _| {
                    let alone = !at_work.swap(true, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(60));
                    at_work.store(false, Ordering::SeqCst);
                    alone.then_some(n).ok_or_else(|| "two at once".to_string())
                }))
            })
            .collect();
        for (n, c) in changes.into_iter().enumerate() {
            assert_eq!(block_on(c).unwrap(), Ok(n));
        }
    }

    /// The paths a change is about belong to the library that was on screen when it was asked for.
    #[test]
    fn a_change_that_had_to_wait_is_not_made_in_another_library() {
        let d = tempfile::tempdir().unwrap();
        let (app, [_, club]) = app(d.path());
        let app = app.handle().clone();
        let ((began, busy), (go_on, wait)) = (channel(), channel::<()>());
        block_on(async {
            let at_work = asked(change(app.clone(), move |p, _| {
                began.send(()).unwrap();
                let _ = wait.recv_timeout(LONG);
                Ok(p.name.clone())
            }))
            .await;
            busy.recv_timeout(LONG).unwrap();
            let waiting = asked(change(app.clone(), |p, _| Ok(p.name.clone()))).await;
            lock(&app.state()).activate(&club).unwrap();
            go_on.send(()).unwrap();
            assert_eq!(at_work.await.unwrap(), "Home", "what was at work goes on where it was");
            assert!(waiting.await.unwrap_err().contains("The library changed"));
            let next = change(app.clone(), |p, _| Ok(p.name.clone())).await;
            assert_eq!(next.unwrap(), "Club");
        });
    }
}
