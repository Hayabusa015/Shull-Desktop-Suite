//! Save a diagnostics report (Settings › Help). Content-free by construction: see
//! `ingest::diagnostics`. The credential store is never read here.

use crate::state::AppState;
use std::fmt::Write as _;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

type S<'a> = State<'a, Mutex<AppState>>;

fn startup_log_tail(home: Option<&str>) -> String {
    let p = std::env::temp_dir().join("shull-file-butler-startup.log");
    let text = std::fs::read_to_string(p).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    let tail = &lines[lines.len().saturating_sub(80)..];
    ingest::diagnostics::redact(&tail.join("\n"), home)
}

/// Build the report text.
pub fn build(app: &AppHandle, s: &AppState) -> String {
    let home = app
        .path()
        .home_dir()
        .ok()
        .map(|h| h.to_string_lossy().into_owned());
    let home = home.as_deref();
    let mut o = String::new();
    let _ = writeln!(o, "Shull File Butler diagnostics");
    let _ = writeln!(o, "Contains file names, counts and error messages. No document contents, no passwords or sign-in tokens.\n");
    let _ = writeln!(o, "version             {}", app.package_info().version);
    let _ = writeln!(
        o,
        "system              {} {}",
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    let _ = writeln!(
        o,
        "created             {}",
        file_registry::time::now_rfc3339()
    );
    let _ = writeln!(
        o,
        "data folder         {}",
        ingest::diagnostics::redact(&s.data_dir.to_string_lossy(), home)
    );
    let info = s.pack.info();
    let _ = writeln!(
        o,
        "rule pack           {} @ {} ({})",
        info.source, info.commit, info.committed_at
    );
    let p = crate::prefs::load(&s.store);
    let _ = writeln!(o, "preferences         start at sign-in {} · start in tray {} · notify inbox {} · notify backup {} · setup done {}", p.launch_at_startup, p.start_hidden, p.notify_review, p.notify_backup, p.setup_done);
    for pr in s.store.list_profiles().unwrap_or_default() {
        let _ = writeln!(
            o,
            "profile             {} ({:?}){} at {}",
            pr.name,
            pr.kind,
            if pr.active { " [active]" } else { "" },
            ingest::diagnostics::redact(&pr.root_path, home)
        );
    }
    let _ = writeln!(o);
    match s.active() {
        Ok(a) => {
            let kind = format!("{:?}", a.kind).to_lowercase();
            o.push_str(&ingest::diagnostics::profile_section(
                &a.db, &a.name, &kind, home,
            ));
            let _ = writeln!(o, "watcher running     {}", s.watching(&a.id));
        }
        Err(_) => {
            let _ = writeln!(o, "No profile is open.");
        }
    }
    let _ = writeln!(
        o,
        "\n-- Start-up log (last run) --\n{}",
        startup_log_tail(home)
    );
    o
}

/// Write the report to the Desktop (or Downloads, or home) and return its path.
#[tauri::command]
pub fn diagnostics_save(app: AppHandle, state: S) -> Result<String, String> {
    let text = {
        let s = state.lock().unwrap_or_else(|p| p.into_inner());
        build(&app, &s)
    };
    let dir = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().download_dir())
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    let stamp = file_registry::time::now_rfc3339().replace(':', "-");
    let stamp = stamp.get(..16).unwrap_or(&stamp).replace('T', " ");
    let path = dir.join(format!("File Butler diagnostics {stamp}.txt"));
    std::fs::write(&path, text).map_err(|e| ingest::txn::explain_io(&e))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Show the saved report in Explorer.
#[tauri::command]
pub async fn diagnostics_reveal(path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    // Only our own reports: this is not a general "reveal any path" command.
    let ok = p
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with("File Butler diagnostics ") && n.ends_with(".txt"));
    if !ok || !p.is_file() {
        return Err("That isn't a diagnostics report from Nest".into());
    }
    crate::commands::off_thread(move || {
        tauri_plugin_opener::reveal_item_in_dir(p).map_err(|e| e.to_string())
    })
    .await
}
