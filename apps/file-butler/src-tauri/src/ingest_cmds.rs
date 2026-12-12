//! Commands for watched folders, the Inbox, rules and thresholds (Phase 2). Profile data is reached
//! only through `AppState::active()`.

use crate::state::AppState;
use classify::Thresholds;
use file_registry::Route;
use ingest::pipeline::{Ctx, FileTarget, InboxItem, Outcome, WatchedFolder};
use ingest::rules::UserRule;
use ingest::txn::{Options, RecycleBin};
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

/// System and app folders that may never be watched (ADR-0007: don't scan arbitrary system folders).
pub(crate) fn denied(app: &AppHandle, p: &Path) -> Option<String> {
    if p.parent().is_none() {
        return Some("a whole drive can't be watched".into());
    }
    let mut deny: Vec<PathBuf> = [
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramData",
        "APPDATA",
        "LOCALAPPDATA",
    ]
    .iter()
    .filter_map(|k| std::env::var_os(k).map(PathBuf::from))
    .collect();
    if let Ok(d) = app.path().app_data_dir() {
        deny.push(d);
    }
    for d in ["/etc", "/usr", "/bin", "/System", "/Library"] {
        deny.push(PathBuf::from(d));
    }
    let pid = file_registry::paths::identity(p);
    if let Some(d) = deny
        .iter()
        .find(|d| pid.starts_with(file_registry::paths::identity(d)))
    {
        return Some(format!("{} is a system or application folder", d.display()));
    }
    if let Ok(home) = app.path().home_dir() {
        if file_registry::paths::identity(p) == file_registry::paths::identity(&home) {
            return Some(
                "your whole user folder can't be watched; choose Downloads or a specific folder"
                    .into(),
            );
        }
    }
    None
}

#[tauri::command]
pub fn watched_list(state: S) -> Cmd<Vec<WatchedFolder>> {
    ingest::watched::list(&lock(&state).active()?.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn default_downloads(app: AppHandle) -> Cmd<String> {
    match app.path().download_dir() {
        Ok(p) => Ok(p.to_string_lossy().into()),
        Err(_) => app
            .path()
            .home_dir()
            .map(|h| h.join("Downloads").to_string_lossy().into())
            .map_err(|e| e.to_string()),
    }
}

#[tauri::command]
pub fn watched_add(
    app: AppHandle,
    state: S,
    path: String,
    kind: String,
    recursive: bool,
    course_hint: Option<String>,
) -> Cmd<WatchedFolder> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(format!("{path} isn't a folder"));
    }
    let p = file_registry::paths::canonical(&p).map_err(|e| e.to_string())?;
    if let Some(why) = denied(&app, &p) {
        return Err(format!("Can't watch this folder: {why}."));
    }
    if !["downloads", "ai-output", "custom"].contains(&kind.as_str()) {
        return Err("unknown folder kind".into());
    }
    let mut s = lock(&state);
    crate::library_cmds::outside_links(&s, &p)?;
    let pid = s.active()?.id.clone();
    if let Some(c) = &course_hint {
        if s.active()?.kind != ProfileKind::Teaching || !s.pack.courses.contains_key(c) {
            return Err("A course hint needs a teaching profile and a known course".into());
        }
    }
    if let Ok(Some(d)) = ingest::backup::destination(&s.active()?.db) {
        if d.kind == "drive-desktop"
            && file_registry::paths::overlaps(&p, std::path::Path::new(&d.location))
        {
            return Err("Can't watch this folder: it overlaps the backup folder, so File Butler would file its own backups.".into());
        }
    }
    s.store.claim_watch(&p, &pid).map_err(|e| e.to_string())?;
    let added = ingest::watched::add(
        &s.active()?.db,
        &p.to_string_lossy(),
        &kind,
        recursive,
        course_hint.as_deref(),
        3000,
    );
    match added {
        Ok(f) => {
            s.restart_engine(&pid);
            Ok(f)
        }
        Err(e) => {
            let _ = s.store.release_watch(&p.to_string_lossy());
            Err(e.to_string())
        }
    }
}

#[tauri::command]
pub fn watched_update(
    state: S,
    id: String,
    enabled: bool,
    recursive: bool,
    course_hint: Option<String>,
) -> Cmd<()> {
    let mut s = lock(&state);
    let pid = s.active()?.id.clone();
    ingest::watched::update(
        &s.active()?.db,
        &id,
        enabled,
        recursive,
        course_hint.as_deref(),
    )
    .map_err(|e| e.to_string())?;
    s.restart_engine(&pid);
    Ok(())
}

#[tauri::command]
pub fn watched_remove(state: S, id: String) -> Cmd<()> {
    let mut s = lock(&state);
    let pid = s.active()?.id.clone();
    if let Some(path) = ingest::watched::remove(&s.active()?.db, &id).map_err(|e| e.to_string())? {
        s.store.release_watch(&path).map_err(|e| e.to_string())?;
    }
    s.restart_engine(&pid);
    Ok(())
}

pub(crate) fn with_ctx<T>(
    s: &AppState,
    f: impl FnOnce(&Ctx) -> Result<T, String>,
) -> Result<T, String> {
    let p = s.active()?;
    let release = RecycleBin;
    let pack = (p.kind == ProfileKind::Teaching).then_some(&s.pack);
    let ctx = Ctx {
        db: &p.db,
        lib: &p.library,
        pack,
        thresholds: ingest::watched::thresholds(&p.db),
        release: &release,
        opts: Options::default(),
    };
    f(&ctx)
}

#[tauri::command]
pub fn inbox_list(state: S) -> Cmd<Vec<InboxItem>> {
    ingest::inbox(&lock(&state).active()?.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn inbox_preview(state: S, id: String, target: FileTarget) -> Cmd<Route> {
    let s = lock(&state);
    with_ctx(&s, |ctx| ingest::preview(ctx, &id, &target))
}

#[tauri::command]
pub fn inbox_file(state: S, id: String, target: FileTarget) -> Cmd<Outcome> {
    let mut s = lock(&state);
    let out = with_ctx(&s, |ctx| ingest::file_item(ctx, &id, &target))?;
    // A new "remember" rule changes what the watcher should do with files already waiting.
    if matches!(
        target,
        FileTarget::Folder {
            remember_extension: true,
            ..
        }
    ) {
        let pid = s.active()?.id.clone();
        s.restart_engine(&pid);
    }
    Ok(out)
}

/// The waiting files in groups, to decide many at once (0.6.1).
#[tauri::command]
pub fn inbox_groups(
    state: S,
    by: ingest::inbox_groups::GroupBy,
) -> Cmd<Vec<ingest::inbox_groups::InboxGroup>> {
    let items = ingest::inbox(&lock(&state).active()?.db).map_err(|e| e.to_string())?;
    Ok(ingest::inbox_groups::group(&items, by))
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ManyProgress {
    #[ts(type = "number")]
    pub done: u32,
    #[ts(type = "number")]
    pub total: u32,
}

/// File many waiting files with one decision; progress goes to the UI as "inbox-many" events.
/// Runs off the main thread so the window stays responsive.
#[tauri::command]
pub async fn inbox_file_many(
    app: AppHandle,
    ids: Vec<String>,
    target: ingest::inbox_groups::ManyTarget,
) -> Cmd<ingest::inbox_groups::ManyResult> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Emitter;
        let state = app.state::<Mutex<AppState>>();
        let s = state.lock().unwrap_or_else(|p| p.into_inner());
        let items = ingest::inbox(&s.active()?.db).map_err(|e| e.to_string())?;
        let r = with_ctx(&s, |ctx| {
            Ok(ingest::inbox_groups::file_many(
                ctx,
                &items,
                &ids,
                &target,
                |done, total| {
                    let _ = app.emit("inbox-many", ManyProgress { done, total });
                },
            ))
        })?;
        if r.filed > 0 {
            let _ = s.active()?.db.log_activity(
                "ingest.filed_many",
                &format!(
                    "Filed {} waiting file{} in one go",
                    r.filed,
                    if r.filed == 1 { "" } else { "s" }
                ),
                None,
            );
        }
        Ok(r)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Leave many waiting files where they are.
#[tauri::command]
pub fn inbox_ignore_many(state: S, ids: Vec<String>) -> Cmd<ingest::inbox_groups::ManyResult> {
    Ok(ingest::inbox_groups::ignore_many(
        &lock(&state).active()?.db,
        &ids,
    ))
}

#[tauri::command]
pub fn inbox_ignore(state: S, id: String) -> Cmd<()> {
    ingest::ignore_item(&lock(&state).active()?.db, &id)
}

#[tauri::command]
pub fn rules_list(state: S) -> Cmd<Vec<UserRule>> {
    ingest::rules::list(&lock(&state).active()?.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rule_set_enabled(state: S, id: String, enabled: bool) -> Cmd<()> {
    let mut s = lock(&state);
    ingest::rules::set_enabled(&s.active()?.db, &id, enabled).map_err(|e| e.to_string())?;
    let pid = s.active()?.id.clone();
    s.restart_engine(&pid);
    Ok(())
}

/// Create or edit a rule (an edit writes a new version). The folder must exist in the library.
#[tauri::command]
pub fn rule_save(
    state: S,
    id: Option<String>,
    name: String,
    matcher: ingest::rules::RuleMatch,
    folder: String,
    mode: String,
    enabled: bool,
) -> Cmd<UserRule> {
    let mut s = lock(&state);
    let rid = {
        let p = s.active()?;
        let abs = p.library.resolve(&folder).map_err(|e| e.to_string())?;
        if folder.trim().is_empty() || !abs.is_dir() {
            return Err("Choose a folder in your library for this rule".into());
        }
        ingest::rules::save(
            &p.db,
            id.as_deref(),
            &name,
            &matcher,
            &folder,
            &mode,
            enabled,
        )?
    };
    let pid = s.active()?.id.clone();
    s.restart_engine(&pid);
    ingest::rules::get(&s.active()?.db, &rid)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "rule vanished".into())
}

#[tauri::command]
pub fn rule_reorder(state: S, id: String, up: bool) -> Cmd<()> {
    let mut s = lock(&state);
    ingest::rules::reorder(&s.active()?.db, &id, up)?;
    let pid = s.active()?.id.clone();
    s.restart_engine(&pid);
    Ok(())
}

/// Try a draft rule against sample names without saving or enabling it.
#[tauri::command]
pub fn rule_test(
    state: S,
    matcher: ingest::rules::RuleMatch,
    editing: Option<String>,
    samples: Vec<ingest::rules::Sample>,
) -> Cmd<Vec<ingest::rules::SampleResult>> {
    ingest::rules::test(
        &lock(&state).active()?.db,
        &matcher,
        editing.as_deref(),
        &samples,
    )
    .map_err(|e| e.to_string())
}

/// After filing an Inbox item by hand: a rule that would do it automatically next time, if you've
/// done the same before. Nothing is created until you accept.
#[tauri::command]
pub fn rule_suggestion(state: S, item_id: String) -> Cmd<Option<ingest::rules::RuleSuggestion>> {
    ingest::rules::suggest_from_history(&lock(&state).active()?.db, &item_id)
        .map_err(|e| e.to_string())
}

/// Real file names to test with: the Inbox first, then recent arrivals.
#[tauri::command]
pub fn rule_samples(state: S) -> Cmd<Vec<ingest::rules::Sample>> {
    ingest::rules::samples(&lock(&state).active()?.db, 30).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rule_remove(state: S, id: String) -> Cmd<()> {
    let mut s = lock(&state);
    ingest::rules::remove(&s.active()?.db, &id).map_err(|e| e.to_string())?;
    let pid = s.active()?.id.clone();
    s.restart_engine(&pid);
    Ok(())
}

#[tauri::command]
pub fn thresholds_get(state: S) -> Cmd<Thresholds> {
    Ok(ingest::watched::thresholds(&lock(&state).active()?.db))
}

#[tauri::command]
pub fn thresholds_set(state: S, auto: f32, suggest: f32) -> Cmd<()> {
    let mut s = lock(&state);
    ingest::watched::set_thresholds(&s.active()?.db, Thresholds { auto, suggest })?;
    let pid = s.active()?.id.clone();
    s.restart_engine(&pid);
    Ok(())
}

/// Courses, units, sections and types for the Inbox pickers: straight from the WorkWork rule pack.
#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub types: Vec<String>,
    pub courses: Vec<CatalogCourse>,
}
#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CatalogCourse {
    pub slug: String,
    pub name: String,
    pub reference_titles: Vec<String>,
    pub units: Vec<CatalogUnit>,
}
#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CatalogUnit {
    pub number: u32,
    pub title: String,
    pub sections: Vec<CatalogSection>,
}
#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSection {
    pub code: String,
    pub title: String,
}

#[tauri::command]
pub fn course_catalog(state: S) -> Cmd<Catalog> {
    let s = lock(&state);
    Ok(Catalog {
        types: s.pack.types.clone(),
        courses: s
            .pack
            .courses
            .values()
            .map(|c| CatalogCourse {
                slug: c.slug.clone(),
                name: c.name.clone(),
                reference_titles: c.reference_titles.clone(),
                units: c
                    .units
                    .iter()
                    .map(|u| CatalogUnit {
                        number: u.number,
                        title: u.title.clone(),
                        sections: u
                            .sections
                            .iter()
                            .map(|x| CatalogSection {
                                code: x.code.clone(),
                                title: x.title.clone(),
                            })
                            .collect(),
                    })
                    .collect(),
            })
            .collect(),
    })
}

#[derive(Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct IntakeStatus {
    pub inbox: u32,
    pub watched: u32,
    pub running: bool,
    pub filed_today: u32,
}

#[tauri::command]
pub fn intake_status(state: S) -> Cmd<IntakeStatus> {
    let s = lock(&state);
    let p = s.active()?;
    let q = |sql: &str| -> Result<u32, String> {
        p.db.conn
            .query_row(sql, [], |r| r.get(0))
            .map_err(|e| e.to_string())
    };
    Ok(IntakeStatus {
        inbox: q("SELECT COUNT(*) FROM ingest_items WHERE status='review'")?,
        watched: q("SELECT COUNT(*) FROM watched_folders WHERE enabled=1")?,
        running: s.watching(&p.id),
        filed_today: q("SELECT COUNT(*) FROM ingest_items WHERE status='filed' AND substr(updated_at,1,10)=substr(strftime('%Y-%m-%dT%H:%M:%fZ','now'),1,10)")?,
    })
}
