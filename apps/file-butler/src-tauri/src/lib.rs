mod commands;
mod state;
mod tray;

use state::AppState;
use std::sync::Mutex;
use tauri::{Manager, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        // A second launch focuses the running instance instead of starting another core.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| tray::show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let state = AppState::new(data_dir).map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            commands::allow_assets(app.handle(), &state);
            app.manage(Mutex::new(state));
            tray::install(app.handle())?;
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
            commands::list_profiles,
            commands::create_profile,
            commands::switch_profile,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shull File Butler");
}
