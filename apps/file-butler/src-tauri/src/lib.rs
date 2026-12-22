mod backup_cmds;
mod backup_worker;
mod bridge;
mod commands;
mod diagnostics_cmds;
mod drive_check_cmds;
mod import_cmds;
mod ingest_cmds;
mod job_cmds;
mod library_cmds;
mod prefs;
mod revision_cmds;
mod rules_cmds;
mod setup_health;
mod state;
mod tray;
mod ui_cmds;
mod updates;

use state::AppState;
use std::sync::Mutex;
use tauri::{Manager, WindowEvent};

/// A few lines in the temp folder about how far start-up got, and any crash. File Butler has no
/// console window, so this is how a start-up problem on a user's PC (or the CI runner) is diagnosed.
/// It holds stage names and error text only, never file contents.
pub fn trace(stage: &str) {
    use std::io::Write;
    let p = std::env::temp_dir().join("shull-file-butler-startup.log");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(p)
    {
        let _ = writeln!(f, "{} {stage}", file_registry::time::now_rfc3339());
    }
}

/// A do-nothing plugin that records when start-up reaches it (plugins initialise in order).
fn mark<R: tauri::Runtime>(stage: &'static str) -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new(
        stage
            .split(':')
            .next()
            .unwrap_or("mark")
            .replace([' ', '+'], "-")
            .leak() as &str,
    )
    .setup(move |_, _| {
        trace(stage);
        Ok(())
    })
    .build()
}

pub fn run() {
    if bridge::asked() {
        return;
    }
    let _ = std::fs::remove_file(std::env::temp_dir().join("shull-file-butler-startup.log"));
    trace(&format!("start {}", env!("CARGO_PKG_VERSION")));
    std::panic::set_hook(Box::new(|info| trace(&format!("PANIC {info}"))));
    trace("building");
    tauri::Builder::default()
        .channel_interceptor(|_, channel, _, body| bridge::progress(channel.0, body))
        // A second launch focuses the running instance instead of starting another core.
        .plugin(mark("plugins: start"))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // Unless Content Factory's window started it, and this one was quicker.
            if !args.iter().any(|a| a == bridge::ENGINE) {
                tray::show_main(app)
            }
        }))
        .plugin(mark("single-instance ready"))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(mark("opener + dialog ready"))
        .plugin(tauri_plugin_notification::init())
        .plugin(mark("notification ready"))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(mark("autostart ready"))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(mark("updater ready"))
        .setup(|app| {
            trace("setup");
            let data_dir = app.path().app_data_dir()?;
            ingest::jobs::set_app_version(&app.package_info().version.to_string());
            // Background ingest events go to the UI as "ingest" events (the UI filters by profile).
            let handle = app.handle().clone();
            let notify: ingest::Notify = std::sync::Arc::new(move |ev: ingest::EngineEvent| {
                use tauri::Emitter;
                prefs::notify_event(&handle, &ev.kind, &ev.summary);
                let _ = handle.emit("ingest", ev);
            });
            // The scan-reading switch applies before any background work starts.
            if let Ok(store) = settings::AppStore::open(&data_dir) {
                ocr::set_enabled(prefs::load(&store).read_scans);
            }
            let state =
                AppState::new(data_dir, notify).map_err(|e| -> Box<dyn std::error::Error> {
                    trace(&format!("state error: {e}"));
                    e.into()
                })?;
            trace("state ready");
            let loaded = prefs::load(&state.store);
            ocr::set_enabled(loaded.read_scans);
            app.manage(prefs::Prefs(std::sync::RwLock::new(loaded)));
            // Started by Windows at sign-in: stay in the tray if that's the preference.
            let by_windows = std::env::args().any(|a| a == "--minimized");
            let hidden = (by_windows && prefs::load(&state.store).start_hidden)
                || std::env::args().any(|a| a == bridge::ENGINE);

            commands::allow_assets(app.handle(), &state);
            app.manage(Mutex::new(state));
            rules_cmds::watch(app.handle().clone());
            tray::install(app.handle())?;
            app.manage(updates::Updates::default());
            updates::start_background(app.handle().clone());
            trace("setup done");
            // The window is built last, so filing and backups are already running while WebView2
            // starts (that can take many seconds on a cold machine). When Windows starts File Butler
            // at sign-in with "start in the tray" on, the window is built hidden.
            if let Some(cfg) = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
            {
                let w = tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?
                    .visible(!hidden)
                    .build()?;
                let _ = w;
            }
            trace("window created");
            bridge::serve(app.handle().clone());
            if let Err(e) = bridge::announce(
                &app.path().app_data_dir()?,
                &app.package_info().version.to_string(),
            ) {
                trace(&format!("bridge.json: {e}"));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window hides it; the core keeps running in the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            rules_cmds::rules_set_clone,
            rules_cmds::rules_reload,
            job_cmds::outbox_get,
            job_cmds::outbox_check,
            job_cmds::outbox_set,
            job_cmds::jobs_list,
            job_cmds::jobs_file,
            job_cmds::filed_badge,
            job_cmds::shull_science_get,
            job_cmds::shull_science_set,
            commands::search_rebuild,
            diagnostics_cmds::diagnostics_save,
            diagnostics_cmds::diagnostics_reveal,
            updates::update_status,
            updates::update_check,
            updates::update_install,
            prefs::prefs_get,
            prefs::prefs_set,
            commands::list_profiles,
            commands::create_profile,
            commands::switch_profile,
            commands::remove_profile,
            commands::library_list,
            commands::library_tree,
            commands::library_properties,
            commands::library_create_folder,
            commands::library_rename,
            commands::library_recycle,
            commands::open_entry,
            commands::reveal_entry,
            commands::absolute_path,
            commands::integrity_check,
            commands::dashboard_stats,
            commands::recent_activity,
            commands::default_library_root,
            ingest_cmds::watched_list,
            ingest_cmds::default_downloads,
            ingest_cmds::watched_add,
            ingest_cmds::watched_update,
            ingest_cmds::watched_remove,
            ingest_cmds::inbox_list,
            ingest_cmds::inbox_preview,
            ingest_cmds::inbox_file,
            ingest_cmds::inbox_ignore,
            ingest_cmds::inbox_groups,
            ingest_cmds::inbox_file_many,
            ingest_cmds::inbox_ignore_many,
            ingest_cmds::rules_list,
            ingest_cmds::rule_set_enabled,
            ingest_cmds::rule_remove,
            ingest_cmds::rule_save,
            ingest_cmds::rule_reorder,
            ingest_cmds::rule_test,
            ingest_cmds::rule_samples,
            ingest_cmds::rule_suggestion,
            ingest_cmds::thresholds_get,
            ingest_cmds::thresholds_set,
            ingest_cmds::course_catalog,
            ingest_cmds::intake_status,
            backup_cmds::backup_view,
            backup_cmds::backup_use_folder,
            backup_cmds::backup_google_connect,
            backup_cmds::backup_off,
            backup_cmds::backup_now,
            backup_cmds::backup_file_states,
            backup_cmds::backup_verify,
            backup_cmds::backup_newer,
            backup_cmds::backup_refresh,
            backup_cmds::backup_restore_file,
            backup_cmds::backup_recover,
            backup_cmds::oauth_client_get,
            backup_cmds::oauth_client_set,
            revision_cmds::file_history,
            revision_cmds::revision_restore,
            revision_cmds::revision_pin,
            revision_cmds::revision_counts,
            revision_cmds::recent_revisions,
            revision_cmds::library_sweep,
            revision_cmds::stamping_get,
            revision_cmds::stamping_set,
            revision_cmds::duplicates_list,
            revision_cmds::duplicate_put_back,
            revision_cmds::duplicates_recycle,
            revision_cmds::duplicates_keep_one,
            revision_cmds::duplicates_cleanup_plan,
            revision_cmds::duplicates_cleanup,
            drive_check_cmds::drive_check,
            drive_check_cmds::drive_check_copy,
            drive_check_cmds::drive_check_reveal,
            ui_cmds::library_move,
            ui_cmds::library_import,
            ui_cmds::library_search,
            ui_cmds::search_unread,
            library_cmds::library_links,
            library_cmds::library_find,
            library_cmds::sync_status,
            library_cmds::sync_now,
            library_cmds::sync_follow,
            library_cmds::sync_keep,
            library_cmds::sync_connect,
            setup_health::setup_health,
            setup_health::sync_find_folders,
            setup_health::sync_suggest_folder,
            setup_health::sync_make_folder,
            ui_cmds::rename_plan,
            ui_cmds::renumber_check,
            ui_cmds::renumber_apply,
            ui_cmds::renumber_dismiss,
            ui_cmds::rename_apply,
            ui_cmds::thumbnail,
            ui_cmds::office_preview,
            ui_cmds::folder_summary,
            ui_cmds::open_recycle_bin,
            ui_cmds::describe_name,
            import_cmds::import_sources,
            import_cmds::import_scan,
            import_cmds::import_execute,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            trace(&format!("run error: {e}"));
            panic!("error while running Shull File Butler: {e}")
        });
}
