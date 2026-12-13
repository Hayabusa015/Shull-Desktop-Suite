//! The sync setup check behind the Set up sync wizard: one look across every library, Content
//! Factory, Google Drive for Desktop, SHULL Science, Home and school and backup, and what is wrong in
//! plain words.
//!
//! Reading only. Inactive libraries are seen through the folders they reserved (`AppState::reserved`),
//! never by opening their databases (ADR-0008). Content Factory's settings file and the library
//! index in its outbox are read, never written. The only command here that changes anything is
//! `sync_make_folder`, which makes one new empty folder for Home and school, after checks.

use crate::state::AppState;
use file_registry::paths::{identity, overlaps};
use ingest::jobs::filing;
use serde::Serialize;
use settings::ProfileKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

type Cmd<T> = Result<T, String>;
type S<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(s: &'a S) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|p| p.into_inner())
}

/// The folders one profile has reserved, as its background workers last read them.
#[derive(Debug, Clone, Default)]
pub struct Reserved {
    pub link: Option<PathBuf>,
    pub backup: Option<PathBuf>,
    pub outbox: Option<PathBuf>,
}

// ---------------------------------------------------------------------------------------------
// What the check looks at (plain data, so `diagnose` can be tested without a computer).

#[derive(Debug, Clone, Default)]
pub struct LibrarySnap {
    pub id: String,
    pub name: String,
    pub teaching: bool,
    pub root: PathBuf,
    pub active: bool,
    /// The Home and school folder.
    pub link: Option<PathBuf>,
    pub outbox: Option<PathBuf>,
    /// Where backups go: a folder, or a label like "Google Drive › Shull File Butler › Teaching".
    pub backup: Option<String>,
    /// False for an inactive library with no Drive for Desktop backup folder: a Google sign-in
    /// backup is only known while that library is open.
    pub backup_known: bool,
}

#[derive(Debug, Clone, Default)]
pub struct CfSnap {
    /// The outbox Content Factory uses on this computer: chosen in its settings, else its default.
    pub outbox: PathBuf,
    /// Content Factory has a settings file on this computer (it has been opened here).
    pub installed: bool,
    pub outbox_exists: bool,
    /// The library root the outbox's library index points at.
    pub index_library: Option<PathBuf>,
}

#[derive(Debug, Clone, Default)]
pub struct Snapshot {
    pub libraries: Vec<LibrarySnap>,
    pub cf: Option<CfSnap>,
    pub drive_roots: Vec<PathBuf>,
    pub shull_science: Option<PathBuf>,
    pub shull_science_problem: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// What the check reports.

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LibraryHealth {
    pub id: String,
    pub name: String,
    pub kind: ProfileKind,
    pub root: String,
    pub active: bool,
    pub link: Option<String>,
    pub outbox: Option<String>,
    pub backup: Option<String>,
    pub backup_known: bool,
    /// The library folder is SHULL Science itself, or inside it, or holds it.
    pub is_shull_science: bool,
    /// The library folder is inside a Google Drive for Desktop folder.
    pub in_drive: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ContentFactoryHealth {
    pub outbox: String,
    pub installed: bool,
    pub outbox_exists: bool,
    pub index_library: Option<String>,
    /// The library that watches Content Factory's outbox.
    pub watched_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SetupIssue {
    /// A stable name for tests and the wizard ("outbox-mismatch").
    pub code: String,
    /// "problem" (something doesn't work) or "advice" (works, but not as set up as it could be).
    pub severity: String,
    pub title: String,
    pub detail: String,
    /// The library it is about, when it is about one.
    pub library: Option<String>,
    /// The wizard step that fixes it: "library", "outbox", "shull-science", "sync", "backup",
    /// "drive" or "content-factory".
    pub step: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SetupHealth {
    pub libraries: Vec<LibraryHealth>,
    pub content_factory: Option<ContentFactoryHealth>,
    pub drive_roots: Vec<String>,
    pub shull_science: Option<String>,
    pub shull_science_problem: Option<String>,
    /// The library Content Factory files into: the one watching its outbox, else the best
    /// teaching library for it. None when there is no usable teaching library.
    pub cf_library: Option<String>,
    pub issues: Vec<SetupIssue>,
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}
fn same(a: &Path, b: &Path) -> bool {
    identity(a) == identity(b)
}

/// The teaching library Content Factory should file into.
fn cf_library<'a>(
    snap: &'a Snapshot,
    usable: &dyn Fn(&LibrarySnap) -> bool,
) -> Option<&'a LibrarySnap> {
    let teaching = || snap.libraries.iter().filter(|l| l.teaching);
    if let Some(cf) = &snap.cf {
        if let Some(l) =
            teaching().find(|l| l.outbox.as_deref().is_some_and(|o| same(o, &cf.outbox)))
        {
            return Some(l);
        }
        if let Some(i) = &cf.index_library {
            if let Some(l) = teaching().find(|l| same(&l.root, i) && usable(l)) {
                return Some(l);
            }
        }
    }
    teaching()
        .filter(|l| usable(l))
        .find(|l| l.name.eq_ignore_ascii_case("teaching"))
        .or_else(|| teaching().find(|l| usable(l)))
}

/// Everything that is wrong or could be better, in the wizard's order.
pub fn diagnose(snap: &Snapshot) -> SetupHealth {
    let in_shull = |p: &Path| {
        snap.shull_science
            .as_deref()
            .is_some_and(|ss| overlaps(p, ss))
    };
    let in_drive = |p: &Path| {
        snap.drive_roots
            .iter()
            .any(|r| identity(p).starts_with(identity(r)))
    };
    let usable = |l: &LibrarySnap| !in_shull(&l.root);
    let cf_lib = cf_library(snap, &usable);
    let mut issues = Vec::new();
    let mut add = |code: &str,
                   severity: &str,
                   title: String,
                   detail: String,
                   library: Option<&str>,
                   step: &str| {
        issues.push(SetupIssue {
            code: code.into(),
            severity: severity.into(),
            title,
            detail,
            library: library.map(Into::into),
            step: step.into(),
        })
    };

    // Google Drive for Desktop carries everything that crosses PCs.
    if snap.drive_roots.is_empty() {
        add("no-drive", "problem", "Google Drive for Desktop wasn't found on this PC".into(),
            "Home and school sync, backup and the SHULL Science copy all go through it. Install it or sign in to it, then check again.".into(),
            None, "drive");
    }

    // Libraries.
    if !snap.libraries.iter().any(|l| l.teaching) {
        add("no-teaching", "problem", "There's no Teaching library".into(),
            "Content Factory files into a Teaching library. Add one in Settings › Manage libraries; a folder in Documents is best.".into(),
            None, "library");
    }
    for l in &snap.libraries {
        if in_shull(&l.root) {
            add("library-is-shull-science", "problem",
                format!("The {} library is the SHULL Science folder", l.name),
                format!("{} is your shared SHULL Science folder. A library there means File Butler renames and files inside SHULL Science, and a Content Factory copy would land on top of the library version. Keep libraries in their own folder on this PC and let File Butler copy finished documents into SHULL Science. Nothing has been moved.", s(&l.root)),
                Some(&l.id), "library");
        } else if in_drive(&l.root) {
            add("library-in-drive", "advice",
                format!("The {} library is inside Google Drive", l.name),
                "Drive for Desktop and File Butler would both be changing the same files. A library in Documents with Home and school sync is safer.".into(),
                Some(&l.id), "library");
        }
    }
    if let (Some(cf), Some(active)) = (cf_lib, snap.libraries.iter().find(|l| l.active)) {
        if cf.id != active.id {
            add("other-library-open", "advice",
                format!("You're looking at the {} library", active.name),
                format!("Content Factory files into the {} library. Settings here are for the library that is open, so switch to {} to set it up.", cf.name, cf.name),
                Some(&cf.id), "library");
        }
    }

    // Content Factory's outbox.
    let mut watched_by = None;
    if let Some(cf) = &snap.cf {
        let watcher = snap
            .libraries
            .iter()
            .find(|l| l.outbox.as_deref().is_some_and(|o| same(o, &cf.outbox)));
        watched_by = watcher.map(|l| l.id.clone());
        if !cf.installed {
            add("cf-not-opened", "advice", "Content Factory hasn't been opened on this PC".into(),
                format!("File Butler expects its outbox at {}. Open Content Factory once, then check again.", s(&cf.outbox)),
                None, "content-factory");
        } else if !cf.outbox_exists {
            add(
                "cf-no-outbox",
                "problem",
                "Content Factory's outbox isn't made yet".into(),
                format!(
                    "In Content Factory, open Settings and choose Make the outbox ({}).",
                    s(&cf.outbox)
                ),
                None,
                "content-factory",
            );
        }
        match (watcher, cf_lib) {
            (Some(w), _) if in_shull(&w.root) => {} // reported above
            (Some(w), _) => {
                if let Some(i) = &cf.index_library {
                    if !same(i, &w.root) {
                        add("index-other-library", "advice", "The outbox still describes another library".into(),
                            format!("Content Factory reads {} from the outbox, but {} watches it. File Butler rewrites it after its next scan of {}.", s(i), w.name, w.name),
                            Some(&w.id), "outbox");
                    }
                }
            }
            (None, Some(lib)) => {
                let (code, detail) = match &lib.outbox {
                    Some(o) => ("outbox-mismatch", format!("Content Factory leaves finished documents in {}, but the {} library watches {}. Choose the same folder in both apps.", s(&cf.outbox), lib.name, s(o))),
                    None => ("outbox-unwatched", format!("Content Factory leaves finished documents in {}, but no library watches it, so nothing gets filed.", s(&cf.outbox))),
                };
                add(
                    code,
                    "problem",
                    "File Butler isn't watching Content Factory's outbox".into(),
                    detail,
                    Some(&lib.id),
                    "outbox",
                );
            }
            (None, None) => {}
        }
    }

    // SHULL Science.
    if let Some(p) = &snap.shull_science_problem {
        add(
            "shull-science",
            "problem",
            "SHULL Science isn't ready for filing".into(),
            p.clone(),
            None,
            "shull-science",
        );
    }

    // Home and school, and backup, for the library Content Factory uses.
    if let Some(lib) = cf_lib {
        match &lib.link {
            None => add("not-synced", "advice", format!("Home and school isn't set up for {}", lib.name),
                "Without it, documents filed on this PC stay on this PC. Your other PC connects to the same Drive folder.".into(),
                Some(&lib.id), "sync"),
            Some(f) if lib.active && !f.is_dir() => add("sync-folder-missing", "problem", "The Home and school folder can't be reached".into(),
                format!("{} isn't there. Is Google Drive for Desktop running and signed in?", s(f)),
                Some(&lib.id), "sync"),
            Some(f) if in_shull(f) => add("sync-in-shull-science", "problem", "Home and school uses a folder inside SHULL Science".into(),
                "Use a separate empty folder in My Drive.".into(), Some(&lib.id), "sync"),
            _ => {}
        }
        if lib.backup_known && lib.backup.is_none() {
            add("no-backup", "advice", format!("{} isn't backed up", lib.name),
                "A backup keeps a separate recovery copy in Google Drive, apart from Home and school.".into(),
                Some(&lib.id), "backup");
        }
    }

    SetupHealth {
        libraries: snap
            .libraries
            .iter()
            .map(|l| LibraryHealth {
                id: l.id.clone(),
                name: l.name.clone(),
                kind: if l.teaching {
                    ProfileKind::Teaching
                } else {
                    ProfileKind::Personal
                },
                root: s(&l.root),
                active: l.active,
                link: l.link.as_deref().map(s),
                outbox: l.outbox.as_deref().map(s),
                backup: l.backup.clone(),
                backup_known: l.backup_known,
                is_shull_science: in_shull(&l.root),
                in_drive: in_drive(&l.root),
            })
            .collect(),
        content_factory: snap.cf.as_ref().map(|cf| ContentFactoryHealth {
            outbox: s(&cf.outbox),
            installed: cf.installed,
            outbox_exists: cf.outbox_exists,
            index_library: cf.index_library.as_deref().map(s),
            watched_by,
        }),
        drive_roots: snap.drive_roots.iter().map(|p| s(p)).collect(),
        shull_science: snap.shull_science.as_deref().map(s),
        shull_science_problem: snap.shull_science_problem.clone(),
        cf_library: cf_lib.map(|l| l.id.clone()),
        issues,
    }
}

// ---------------------------------------------------------------------------------------------
// Reading this computer.

/// Content Factory's settings file (apps/content-factory/src/core/settings.mjs, settingsPath).
fn cf_settings_path(app: &AppHandle) -> Option<PathBuf> {
    let base = app.path().config_dir().ok()?; // Roaming AppData, Application Support, ~/.config
    let name = if cfg!(any(windows, target_os = "macos")) {
        "Shull Content Factory"
    } else {
        "shull-content-factory"
    };
    Some(base.join(name).join("settings.json"))
}

fn read_cf(settings: Option<PathBuf>) -> Option<CfSnap> {
    let default = ingest::jobs::default_outbox()?;
    let file = settings.and_then(|p| std::fs::read(p).ok());
    let installed = file.is_some();
    let chosen = file
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v["outbox"].as_str().map(str::to_owned))
        .filter(|o| !o.trim().is_empty())
        .map(PathBuf::from);
    let outbox = chosen.unwrap_or(default);
    let index_library = std::fs::read(outbox.join(filing::LIBRARY_INDEX))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v["libraryRoot"].as_str().map(PathBuf::from));
    Some(CfSnap {
        outbox_exists: outbox.is_dir(),
        outbox,
        installed,
        index_library,
    })
}

fn snapshot(app: &AppHandle, st: &AppState) -> Cmd<Snapshot> {
    let active = st.active.as_ref();
    let mut libraries = Vec::new();
    for p in st.store.list_profiles().map_err(|e| e.to_string())? {
        let r = st.reserved(&p.id);
        let mut lib = LibrarySnap {
            teaching: p.kind == ProfileKind::Teaching,
            root: PathBuf::from(&p.root_path),
            active: p.active,
            link: r.link,
            outbox: r.outbox,
            backup: r.backup.as_deref().map(s),
            backup_known: r.backup.is_some(),
            id: p.id,
            name: p.name,
        };
        // The open library is read from its own database, which is always current.
        if let Some(open) = active.filter(|o| o.id == lib.id) {
            lib.link = ingest::sync::link(&open.db).map(|l| l.folder);
            lib.outbox = ingest::jobs::outbox(&open.db).map(|o| PathBuf::from(o.0));
            lib.backup = ingest::backup::destination(&open.db)?.map(|d| d.label);
            lib.backup_known = true;
        }
        libraries.push(lib);
    }
    let (shull_science, shull_science_problem) = {
        let chosen = active
            .filter(|o| o.kind == ProfileKind::Teaching)
            .and_then(|o| filing::shull_science(&o.db))
            .map(PathBuf::from);
        let in_use = chosen.or_else(|| filing::detect_shull_science(&st.pack));
        let problem = match &in_use {
            None => Some("No SHULL Science folder was found in Google Drive for Desktop. If it's somewhere else, choose it.".to_string()),
            Some(d) => filing::check_shull_science(d, &st.pack).err(),
        };
        // A folder that fails the check is still SHULL Science for the library-overlap test.
        (
            in_use.or_else(|| {
                drive_provider::detect_drive_roots()
                    .into_iter()
                    .map(|r| r.join(filing::SHULL_SCIENCE))
                    .find(|p| p.is_dir())
            }),
            problem,
        )
    };
    Ok(Snapshot {
        libraries,
        cf: read_cf(cf_settings_path(app)),
        drive_roots: drive_provider::detect_drive_roots(),
        shull_science,
        shull_science_problem,
    })
}

/// Look across both apps and every library, and say what is wrong.
#[tauri::command]
pub async fn setup_health(app: AppHandle) -> Cmd<SetupHealth> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Mutex<AppState>>();
        let s = st.lock().unwrap_or_else(|p| p.into_inner());
        snapshot(&app, &s).map(|snap| diagnose(&snap))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LinkFolder {
    pub path: String,
    pub teaching: bool,
}

/// Home and school folders already in My Drive (made on another PC), for "Connect this PC".
/// Looks two folders deep in each Drive for Desktop folder, skipping SHULL Science, and reads only
/// each folder's marker file.
pub fn find_link_folders(roots: &[PathBuf]) -> Vec<LinkFolder> {
    fn walk(dir: &Path, depth: u8, out: &mut Vec<LinkFolder>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.')
                || name.eq_ignore_ascii_case(filing::SHULL_SCIENCE)
                || !e.file_type().is_ok_and(|t| t.is_dir())
            {
                continue;
            }
            let p = e.path();
            if let Some(teaching) = ingest::sync::marker_kind(&p) {
                out.push(LinkFolder {
                    path: s(&p),
                    teaching,
                });
            } else if depth > 1 {
                walk(&p, depth - 1, out);
            }
        }
    }
    let mut out = Vec::new();
    for r in roots {
        walk(r, 2, &mut out);
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

#[tauri::command]
pub async fn sync_find_folders() -> Cmd<Vec<LinkFolder>> {
    tauri::async_runtime::spawn_blocking(
        || find_link_folders(&drive_provider::detect_drive_roots()),
    )
    .await
    .map_err(|e| e.to_string())
}

/// The folder name used for a library's Home and school folder in My Drive. Separate from backup's
/// "Shull File Butler" folder on purpose: one syncs between PCs, the other is a recovery copy.
pub const LINK_PARENT: &str = "Shull Home and School";

/// A new folder for the first PC: `<My Drive>\Shull Home and School\<library>`, numbered when that
/// name is taken by a folder that isn't empty.
pub fn suggest_link_folder(root: &Path, library: &str) -> PathBuf {
    let clean = drive_provider::destination_folder_name(library);
    let clean = clean.rsplit('/').next().unwrap_or(library);
    let parent = root.join(LINK_PARENT);
    (1..100)
        .map(|n| {
            parent.join(if n == 1 {
                clean.to_string()
            } else {
                format!("{clean} {n}")
            })
        })
        .find(|p| !p.exists() || std::fs::read_dir(p).is_ok_and(|mut d| d.next().is_none()))
        .unwrap_or_else(|| parent.join(clean))
}

#[tauri::command]
pub fn sync_suggest_folder(state: S) -> Cmd<Option<String>> {
    let s_ = lock(&state);
    let name = s_.active()?.name.clone();
    Ok(drive_provider::detect_drive_roots()
        .first()
        .map(|r| s(&suggest_link_folder(r, &name))))
}

/// Make one new empty folder for Home and school. Refused inside SHULL Science, overlapping a
/// library, watched folder, backup or another sync folder, or when the folder is there and not empty.
/// Nothing is moved, copied or replaced.
#[tauri::command]
pub fn sync_make_folder(app: AppHandle, state: S, path: String) -> Cmd<String> {
    let st = lock(&state);
    st.active()?;
    let dir = PathBuf::from(path.trim());
    if !dir.is_absolute() {
        return Err(
            "Choose a full folder path, like G:\\My Drive\\Shull Home and School\\Teaching.".into(),
        );
    }
    if drive_provider::check_destination_name(&dir.to_string_lossy()).is_err() {
        return Err("Home and school can't use a folder inside SHULL Science. Choose a new empty folder elsewhere in My Drive.".into());
    }
    if let Some(why) = crate::ingest_cmds::denied(&app, &dir) {
        return Err(why);
    }
    st.check_link_folder(&dir)?;
    if dir.exists() {
        if !dir.is_dir() {
            return Err(format!("{} is a file, not a folder.", dir.display()));
        }
        if std::fs::read_dir(&dir)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
        {
            return Err(format!(
                "{} isn't empty. Home and school on your first PC needs a new empty folder.",
                dir.display()
            ));
        }
    } else {
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
    }
    file_registry::paths::canonical(&dir)
        .map(|p| s(&p))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib(id: &str, name: &str, root: &str) -> LibrarySnap {
        LibrarySnap {
            id: id.into(),
            name: name.into(),
            teaching: true,
            root: root.into(),
            backup_known: true,
            ..Default::default()
        }
    }
    fn codes(h: &SetupHealth) -> Vec<&str> {
        h.issues.iter().map(|i| i.code.as_str()).collect()
    }
    const OUTBOX: &str = "/home/t/Documents/Shull/Content Factory Outbox";
    const DRIVE: &str = "/drive/My Drive";
    const SS: &str = "/drive/My Drive/SHULL Science";

    /// Matt's PC on 12 Dec 2026: "Personal" (a teaching library) is SHULL Science itself and is open;
    /// "Teaching" in Documents watches the outbox. Nothing syncs or backs up yet.
    fn matts_pc() -> Snapshot {
        let mut teaching = lib(
            "t",
            "Teaching",
            "/home/t/Documents/Shull File Butler/Teaching",
        );
        teaching.outbox = Some(OUTBOX.into());
        let mut personal = lib("p", "Personal", SS);
        personal.active = true;
        Snapshot {
            libraries: vec![teaching, personal],
            cf: Some(CfSnap {
                outbox: OUTBOX.into(),
                installed: true,
                outbox_exists: true,
                index_library: Some("/home/t/Documents/Shull File Butler/Teaching".into()),
            }),
            drive_roots: vec![DRIVE.into()],
            shull_science: Some(SS.into()),
            shull_science_problem: None,
        }
    }

    #[test]
    fn matts_pc_finds_the_shull_science_library_and_points_at_teaching() {
        let h = diagnose(&matts_pc());
        assert_eq!(h.cf_library.as_deref(), Some("t"));
        assert_eq!(
            codes(&h),
            [
                "library-is-shull-science",
                "other-library-open",
                "not-synced",
                "no-backup"
            ]
        );
        let ss = &h.issues[0];
        assert_eq!(ss.library.as_deref(), Some("p"));
        assert_eq!(ss.severity, "problem");
        assert!(ss.detail.contains("Nothing has been moved"));
        assert!(h
            .libraries
            .iter()
            .any(|l| l.id == "p" && l.is_shull_science));
        assert_eq!(h.content_factory.unwrap().watched_by.as_deref(), Some("t"));
    }

    #[test]
    fn all_set_up_has_nothing_to_say() {
        let mut snap = matts_pc();
        snap.libraries.retain(|l| l.id == "t");
        let t = &mut snap.libraries[0];
        t.active = true;
        t.link = Some(std::env::temp_dir()); // a folder that exists
        t.backup = Some("/drive/My Drive/Shull File Butler/Teaching".into());
        assert!(diagnose(&snap).issues.is_empty());
    }

    #[test]
    fn outbox_watched_by_no_one_or_another_folder() {
        let mut snap = matts_pc();
        snap.libraries[0].outbox = None;
        let h = diagnose(&snap);
        assert!(codes(&h).contains(&"outbox-unwatched"));
        assert_eq!(
            h.cf_library.as_deref(),
            Some("t"),
            "the index still names Teaching"
        );

        snap.libraries[0].outbox = Some("/home/t/Elsewhere".into());
        let h = diagnose(&snap);
        let i = h
            .issues
            .iter()
            .find(|i| i.code == "outbox-mismatch")
            .unwrap();
        assert!(i.detail.contains("/home/t/Elsewhere") && i.detail.contains(OUTBOX));
        assert_eq!(i.step, "outbox");
    }

    #[test]
    fn a_library_inside_shull_science_is_never_recommended_for_content_factory() {
        let mut snap = matts_pc();
        snap.libraries.retain(|l| l.id == "p");
        snap.cf.as_mut().unwrap().index_library = Some(SS.into());
        let h = diagnose(&snap);
        assert_eq!(h.cf_library, None);
        assert!(
            !codes(&h).contains(&"outbox-unwatched"),
            "no usable library to watch it"
        );
        assert!(codes(&h).contains(&"library-is-shull-science"));
    }

    #[test]
    fn library_in_my_drive_is_advice_not_a_problem() {
        let mut snap = matts_pc();
        snap.libraries[1].root = "/drive/My Drive/Teaching 2".into();
        let h = diagnose(&snap);
        let i = h
            .issues
            .iter()
            .find(|i| i.code == "library-in-drive")
            .unwrap();
        assert_eq!(i.severity, "advice");
        assert!(!codes(&h).contains(&"library-is-shull-science"));
    }

    #[test]
    fn no_drive_no_shull_science_and_no_content_factory() {
        let mut snap = matts_pc();
        snap.drive_roots.clear();
        snap.shull_science = None;
        snap.shull_science_problem = Some("No SHULL Science folder was found.".into());
        snap.cf.as_mut().unwrap().installed = false;
        let h = diagnose(&snap);
        assert_eq!(codes(&h)[0], "no-drive");
        assert!(codes(&h).contains(&"shull-science"));
        assert!(codes(&h).contains(&"cf-not-opened"));
        assert!(
            !codes(&h).contains(&"library-is-shull-science"),
            "unknown SHULL Science: no overlap claim"
        );
    }

    #[test]
    fn unknown_backup_of_an_inactive_library_is_not_reported_missing() {
        let mut snap = matts_pc();
        snap.libraries[0].backup_known = false;
        assert!(!codes(&diagnose(&snap)).contains(&"no-backup"));
    }

    #[test]
    fn suggested_folder_skips_a_name_already_used() {
        let d = tempfile::tempdir().unwrap();
        let first = suggest_link_folder(d.path(), "Teaching");
        assert_eq!(first, d.path().join(LINK_PARENT).join("Teaching"));
        std::fs::create_dir_all(&first).unwrap();
        assert_eq!(
            suggest_link_folder(d.path(), "Teaching"),
            first,
            "an empty folder can be used"
        );
        std::fs::write(first.join("library.json"), "{}").unwrap();
        assert_eq!(
            suggest_link_folder(d.path(), "Teaching"),
            d.path().join(LINK_PARENT).join("Teaching 2")
        );
        assert_eq!(
            suggest_link_folder(d.path(), "A/B").file_name().unwrap(),
            "A B"
        );
    }

    #[test]
    fn finds_home_and_school_folders_made_on_the_other_pc() {
        let d = tempfile::tempdir().unwrap();
        let made = d.path().join("My Drive").join(LINK_PARENT).join("Teaching");
        std::fs::create_dir_all(&made).unwrap();
        let marker =
            serde_json::json!({"id": ulid::Ulid::new().to_string(), "teaching": true, "format": 1});
        std::fs::write(made.join("library.json"), marker.to_string()).unwrap();
        // A marker inside SHULL Science is never offered.
        let hidden = d.path().join("My Drive").join("SHULL Science").join("x");
        std::fs::create_dir_all(&hidden).unwrap();
        std::fs::copy(made.join("library.json"), hidden.join("library.json")).unwrap();
        // Matt's home PC made "Butler Link Teaching" at the top of My Drive (12 Dec 2026).
        let top = d.path().join("My Drive").join("Butler Link Teaching");
        std::fs::create_dir_all(&top).unwrap();
        std::fs::copy(made.join("library.json"), top.join("library.json")).unwrap();
        let found = find_link_folders(&[d.path().join("My Drive")]);
        let paths: Vec<&str> = found.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, [s(&top), s(&made)]);
        assert!(found.iter().all(|f| f.teaching));
    }
}
