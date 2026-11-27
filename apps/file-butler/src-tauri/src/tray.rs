//! System tray: the app keeps running when the window closes (ADR-0001). Quit lives here.
use crate::state::AppState;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

const TRAY_ID: &str = "main";

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_menu(app: &AppHandle, s: &AppState) -> tauri::Result<Menu<Wry>> {
    let open = MenuItem::with_id(app, "open", "Open File Butler", true, None::<&str>)?;
    let profiles = Submenu::with_id(app, "profiles", "Switch profile", true)?;
    for p in s.store.list_profiles().unwrap_or_default() {
        let label = if p.active {
            format!("● {}", p.name)
        } else {
            p.name.clone()
        };
        profiles.append(&MenuItem::with_id(
            app,
            format!("profile:{}", p.id),
            label,
            !p.active,
            None::<&str>,
        )?)?;
    }
    let quit = MenuItem::with_id(app, "quit", "Quit File Butler", true, None::<&str>)?;
    Menu::with_items(
        app,
        &[
            &open,
            &profiles,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<Mutex<AppState>>();
    let s = state.lock().unwrap_or_else(|p| p.into_inner());
    let menu = build_menu(app, &s)?;
    drop(s);
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(app.default_window_icon().cloned().expect("bundle icon"))
        .tooltip("Shull File Butler")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            id if id.starts_with("profile:") => {
                let pid = id.trim_start_matches("profile:").to_string();
                let state = app.state::<Mutex<AppState>>();
                let mut s = state.lock().unwrap_or_else(|p| p.into_inner());
                if s.activate(&pid).is_ok() {
                    crate::commands::allow_assets(app, &s);
                    refresh(app, &s);
                    let _ = app.emit("profile-changed", pid);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = ev
            {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn refresh(app: &AppHandle, s: &AppState) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY_ID), build_menu(app, s)) {
        let _ = tray.set_menu(Some(menu));
    }
}
