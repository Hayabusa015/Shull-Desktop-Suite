//! Phase 4 commands: choose a backup destination (a Google Drive for Desktop folder, or Google Drive
//! through sign-in), see what is backed up, back up now, verify, restore, refresh from another
//! computer, and rebuild the library record from the backup. Profile data only through
//! `AppState::active()`. Long network work runs off the UI thread.

use crate::backup_worker::{built_in_client, oauth_client, provider_for};
use crate::commands::{apart, change, off_thread, revs};
use crate::state::AppState;
use drive_api::{CredentialStore, DriveApi, Endpoints, OAuthClient, Options, TokenStore};
use drive_provider::{destination_folder_name, detect_drive_roots, DesktopFolder};
use ingest::backup::{self, BackupStatus, NewerInBackup, RebuildStats};
use ingest::resources::{self, Revs};
use serde::Serialize;
use classify::RulePack;
use settings::OpenProfile;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct BackupView {
    pub status: BackupStatus,
    /// Google Drive for Desktop folders found on this computer ("G:\My Drive").
    pub drive_roots: Vec<String>,
    /// The folder File Butler creates inside Drive for this profile.
    pub folder_name: String,
    /// Google sign-in is possible in this copy of the app.
    pub google_available: bool,
    /// Signed in to Google for this profile (only meaningful with a Google destination).
    pub signed_in: bool,
}

/// Looks for Google Drive under every drive letter: one that stands for a network drive which isn't there
/// just now takes Windows a long time to give up on.
#[tauri::command]
pub async fn backup_view(app: AppHandle) -> Cmd<BackupView> {
    off_thread(move || {
        let (id, name, status, google_available) = {
            let state = app.state::<Mutex<AppState>>();
            let s = lock(&state);
            let p = s.active()?;
            let google = oauth_client(&s.store).is_some();
            (p.id.clone(), p.name.clone(), backup::status(&p.db)?, google)
        };
        Ok(BackupView {
            status,
            drive_roots: detect_drive_roots()
                .into_iter()
                .map(|p| p.display().to_string())
                .collect(),
            folder_name: destination_folder_name(&name),
            google_available,
            signed_in: CredentialStore::for_profile(&id).get().is_some(),
        })
    })
    .await
}

/// Back up into a Google Drive for Desktop folder. `root` is the Drive folder ("G:\My Drive");
/// File Butler uses its own "Shull File Butler\<profile>" folder inside it.
#[tauri::command]
pub async fn backup_use_folder(app: AppHandle, root: String) -> Cmd<BackupStatus> {
    off_thread(move || {
        let (p, _) = apart(&app)?;
        let root = PathBuf::from(root.trim());
        if !root.is_dir() {
            return Err(format!(
                "{} isn't a folder on this computer",
                root.display()
            ));
        }
        let dest =
            root.join(destination_folder_name(&p.name).replace('/', std::path::MAIN_SEPARATOR_STR));
        lock(&app.state()).outside_links(&dest)?;
        drive_provider::check_destination_name(&dest.to_string_lossy())
            .map_err(|e| e.to_string())?;
        if file_registry::paths::overlaps(&dest, p.library.root()) {
            return Err("The backup folder can't be inside your library, or contain it.".into());
        }
        for w in ingest::watched::list(&p.db).map_err(|e| e.to_string())? {
            if file_registry::paths::overlaps(&dest, std::path::Path::new(&w.path)) {
                return Err(format!("The backup folder overlaps a watched folder ({}). That would make Nest file its own backups.", w.path));
            }
        }
        let token = ulid::Ulid::new().to_string();
        DesktopFolder::new(&dest)
            .claim(&p.id, &token, &file_registry::time::now_rfc3339())
            .map_err(|e| e.to_string())?;
        backup::set_destination(
            &p.db,
            "drive-desktop",
            &dest.to_string_lossy(),
            &dest.to_string_lossy(),
            &token,
        )?;
        lock(&app.state()).restart_backup(&p.id);
        backup::status(&p.db)
    })
    .await
}

/// Sign in to Google in the browser, then use "Shull File Butler/<profile>" in My Drive.
#[tauri::command]
pub async fn backup_google_connect(app: AppHandle) -> Cmd<BackupStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Mutex<AppState>>();
        let (pid, name, client) = {
            let s = st.lock().unwrap_or_else(|p| p.into_inner());
            let p = s.active()?;
            (
                p.id.clone(),
                p.name.clone(),
                oauth_client(&s.store)
                    .ok_or("Google sign-in isn't set up in this copy of Nest.")?,
            )
        };
        // The browser part runs without holding the app lock (it can take minutes).
        let store = CredentialStore::for_profile(&pid);
        drive_api::sign_in(
            &Endpoints::google(),
            &client,
            &store,
            &|url| tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string()),
            std::time::Duration::from_secs(300),
        )?;
        let boot = DriveApi::new(
            Endpoints::google(),
            client.clone(),
            Box::new(CredentialStore::for_profile(&pid)),
            "root".into(),
            String::new(),
            Options::default(),
        );
        let folder = boot
            .ensure_profile_folder(&name)
            .map_err(|e| e.to_string())?;
        let label = format!("Google Drive › Shull File Butler › {}", name.trim());
        let mut s = st.lock().unwrap_or_else(|p| p.into_inner());
        let status = {
            let p = s.active()?;
            if p.id != pid {
                return Err("The profile changed during sign-in; nothing was set up.".into());
            }
            backup::set_destination(
                &p.db,
                "drive-api",
                &folder,
                &label,
                &ulid::Ulid::new().to_string(),
            )?;
            backup::status(&p.db)?
        };
        s.restart_backup(&pid);
        Ok(status)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stop backing up (and forget the Google sign-in for this profile). Nothing in the backup is deleted.
#[tauri::command]
pub fn backup_off(state: S) -> Cmd<()> {
    let mut s = lock(&state);
    let pid = {
        let p = s.active()?;
        backup::clear_destination(&p.db)?;
        let _ = CredentialStore::for_profile(&p.id).clear();
        p.id.clone()
    };
    s.restart_backup(&pid);
    Ok(())
}

#[tauri::command]
pub fn backup_now(state: S) -> Cmd<()> {
    let s = lock(&state);
    let pid = s.active()?.id.clone();
    s.poke_backup(&pid);
    Ok(())
}

#[tauri::command]
pub fn backup_file_states(state: S, folder: String) -> Cmd<BTreeMap<String, String>> {
    backup::file_states(&lock(&state).active()?.db, &folder)
}

/// Run `f` with the open library and its backup.
fn with_provider<T>(
    app: &AppHandle,
    p: &OpenProfile,
    pack: &RulePack,
    f: impl FnOnce(
        &Revs,
        &dyn drive_provider::BackupProvider,
        &backup::Destination,
        &str,
    ) -> Result<T, String>,
) -> Cmd<T> {
    if p.library.is_in_drive() {
        return Err("This library is in Google Drive, which is its backup.".into());
    }
    let dest = backup::destination(&p.db)?.ok_or("Backup isn't set up for this profile.")?;
    let oauth = oauth_client(&lock(&app.state()).store);
    let provider = provider_for(&dest, &p.id, oauth.as_ref())?;
    f(&revs(p, pack), provider.as_ref(), &dest, &p.id)
}

#[tauri::command]
pub async fn backup_verify(app: AppHandle) -> Cmd<BTreeMap<String, u32>> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        with_provider(&app, &p, &pack, |r, p, d, _| backup::verify_all(r, p, d))
    })
    .await
}

/// Files whose backup has a newer version made on another computer.
#[tauri::command]
pub async fn backup_newer(app: AppHandle) -> Cmd<Vec<NewerInBackup>> {
    off_thread(move || {
        let (p, pack) = apart(&app)?;
        with_provider(&app, &p, &pack, |r, p, _, pid| {
            let ms = backup::read_manifests(p, pid)?;
            backup::newer_in_backup(r.db, &ms)
        })
    })
    .await
}

#[tauri::command]
pub async fn backup_refresh(app: AppHandle, file_id: String) -> Cmd<String> {
    change(app.clone(), move |p, pack| {
        with_provider(&app, p, pack, |r, p, _, pid| {
            let ms = backup::read_manifests(p, pid)?;
            backup::refresh(r, p, &ms, &file_id)
        })
    })
    .await
}

/// After the database was lost: rebuild documents, versions and links from the backup, then put
/// back any files missing from the library. Refused if this profile already tracks files.
#[tauri::command]
pub async fn backup_recover(app: AppHandle) -> Cmd<RebuildStats> {
    change(app.clone(), move |p, pack| with_provider(&app, p, pack, |r, p, d, pid| {
        let tracked: i64 = r.db.conn.query_row("SELECT COUNT(*) FROM revisions", [], |x| x.get(0)).map_err(|e| e.to_string())?;
        let ms = backup::read_manifests(p, pid)?;
        if ms.is_empty() {
            return Err("The backup has no Nest records for this profile yet.".into());
        }
        if tracked > 0 && !ms.iter().any(|m| m.files.iter().any(|f| f.revisions.iter().any(|rv| r.db.conn.query_row("SELECT COUNT(*) FROM revisions WHERE id=?1", [&rv.id], |x| x.get::<_, i64>(0)).unwrap_or(0) == 0))) {
            return Err("Everything in the backup is already in this library's record.".into());
        }
        let st = backup::rebuild(r.db, r.lib, Some(d), &ms)?;
        let missing: Vec<String> = {
            let mut q = r.db.conn.prepare("SELECT f.id, f.current_path FROM resource_files f JOIN remote_mappings m ON m.resource_file_id=f.id").map_err(|e| e.to_string())?;
            let v: Vec<(String, String)> = q.query_map([], |x| Ok((x.get(0)?, x.get(1)?))).map_err(|e| e.to_string())?.collect::<Result<_, _>>().map_err(|e| e.to_string())?;
            v.into_iter().filter(|(_, path)| !r.lib.root().join(path).exists()).map(|(id, _)| id).collect()
        };
        for id in missing {
            let _ = backup::restore_file(r, p, d, &id);
        }
        let _ = resources::sweep(r);
        Ok(st)
    }))
    .await
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct OAuthInfo {
    pub client_id: Option<String>,
    pub has_secret: bool,
    /// Provided by this build of the app (nothing to enter).
    pub built_in: bool,
}

#[tauri::command]
pub fn oauth_client_get(state: S) -> Cmd<OAuthInfo> {
    let s = lock(&state);
    let c = oauth_client(&s.store);
    Ok(OAuthInfo {
        client_id: c.as_ref().map(|c| c.client_id.clone()),
        has_secret: c
            .as_ref()
            .map(|c| c.client_secret.is_some())
            .unwrap_or(false),
        built_in: built_in_client().is_some() && c == built_in_client(),
    })
}

/// Use your own Google Cloud OAuth client ("Desktop app" type). Stored in File Butler's settings;
/// never logged.
#[tauri::command]
pub fn oauth_client_set(state: S, client_id: String, client_secret: Option<String>) -> Cmd<()> {
    let id = client_id.trim();
    if !id.is_empty() && !id.ends_with(".apps.googleusercontent.com") {
        return Err("That doesn't look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).".into());
    }
    let s = lock(&state);
    let v = if id.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::to_value(OAuthClient {
            client_id: id.into(),
            client_secret: client_secret
                .map(|x| x.trim().to_string())
                .filter(|x| !x.is_empty()),
        })
        .unwrap()
    };
    s.store
        .set("googleOAuthClient", &v)
        .map_err(|e| e.to_string())
}
