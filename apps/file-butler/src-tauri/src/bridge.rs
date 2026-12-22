//! One window: Content Factory shows File Butler's screens and talks to this running engine
//! (docs/architecture/ONE_APP_PLAN.md, stage 1; the connection itself is crates/engine-link).
//!
//! `file-butler.exe --bridge` joins that window to the engine. With `--start` it starts the engine first when it
//! isn't running, in the tray and without a window. A request runs the same command, on the same thread, behind
//! the same permission list as File Butler's own window. `bridge.json` in the data folder says where the program
//! is and what it speaks, so the window never has to run an older File Butler to find out.
use engine_link::{Engine, Progress, Reply};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::{webview::InvokeRequest, AppHandle, Listener, Manager, Runtime};

/// Raised when an older window could no longer use this engine, or the other way round.
pub const PROTOCOL: u32 = 1;

/// The commands another window may use. Every command is here or in [`OWN_WINDOW`] (a test compares both with
/// the list in lib.rs).
const ALLOWED: &[&str] = &[
    "app_info", "rules_set_clone", "rules_reload", "outbox_get", "outbox_check", "outbox_set", "jobs_list",
    "jobs_file", "filed_badge", "shull_science_get", "shull_science_set", "search_rebuild", "diagnostics_save",
    "diagnostics_reveal", "update_status", "update_check", "update_install", "prefs_get", "prefs_set",
    "list_profiles", "create_profile", "switch_profile", "remove_profile", "library_list", "library_tree",
    "library_properties", "library_create_folder", "library_rename", "library_recycle", "open_entry",
    "reveal_entry", "absolute_path", "integrity_check", "dashboard_stats", "recent_activity",
    "default_library_root", "watched_list", "default_downloads", "watched_add", "watched_update",
    "watched_remove", "inbox_list", "inbox_preview", "inbox_file", "inbox_ignore", "inbox_groups",
    "inbox_file_many", "inbox_ignore_many", "rules_list", "rule_set_enabled", "rule_remove", "rule_save",
    "rule_reorder", "rule_test", "rule_samples", "rule_suggestion", "thresholds_get", "thresholds_set",
    "course_catalog", "intake_status", "backup_view", "backup_use_folder", "backup_off", "backup_now",
    "backup_file_states", "backup_verify", "backup_newer", "backup_refresh", "backup_restore_file",
    "backup_recover", "oauth_client_get", "file_history", "revision_restore", "revision_pin", "revision_counts",
    "recent_revisions", "library_sweep", "stamping_get", "stamping_set", "duplicates_list", "duplicate_put_back",
    "duplicates_recycle", "duplicates_keep_one", "duplicates_cleanup_plan", "duplicates_cleanup", "drive_check",
    "drive_check_copy", "drive_check_reveal", "library_move", "library_import", "library_search",
    "search_unread",
    "library_links", "library_find", "sync_status", "sync_now", "sync_follow", "sync_keep", "sync_connect",
    "setup_health", "sync_find_folders", "sync_suggest_folder", "sync_make_folder", "rename_plan",
    "renumber_check", "renumber_apply", "renumber_dismiss", "rename_apply", "thumbnail", "office_preview",
    "folder_summary", "open_recycle_bin", "describe_name", "import_sources", "import_scan", "import_execute",
];

/// Signing in to Google, and the secret that needs, stay in File Butler's own window.
const OWN_WINDOW: &[&str] = &["backup_google_connect", "oauth_client_set"];

/// What happens in the engine that a window wants to hear about.
const EVENTS: &[&str] = &[
    "ingest", "rules", "profile-changed", "inbox-many", "dup-cleanup", "import-progress", "update-progress",
    "update-available",
];

/// How long a cold start may take before the window is told that File Butler didn't come up.
const PATIENCE: Duration = Duration::from_secs(60);

/// The engine's name, one for each signed-in user of the PC. The engine and the bridge both work it out.
fn name() -> String {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
    let mut h: u64 = 0xcbf2_9ce4_8422_2325; // FNV-1a: the same in every version of File Butler
    for b in home.to_string_lossy().to_lowercase().bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("shull-file-butler-{h:016x}")
}

/// What `file-butler.exe` was asked to do instead of opening: be the bridge, or start the engine for one.
/// Returns false when it should start as usual.
pub fn asked() -> bool {
    let has = |a: &str| std::env::args().skip(1).any(|x| x == a);
    let me = || std::env::current_exe();
    let done = if has("--bridge") {
        let (i, o) = (std::io::stdin(), std::io::stdout());
        if has("--start") {
            engine_link::bridge_or_start(&name(), i, o, || engine_link::start_apart(&me()?, "--start-engine"), PATIENCE)
        } else {
            engine_link::bridge(&name(), i, o)
        }
    } else if has("--start-engine") {
        me().and_then(|exe| engine_link::spawn_apart(&exe, &[ENGINE]))
    } else {
        return false;
    };
    if let Err(e) = done {
        eprintln!("File Butler isn't running: {e}");
        std::process::exit(2);
    }
    true
}

/// Started for another window: stay in the tray, whatever the preferences say.
pub const ENGINE: &str = "--engine";

/// Progress of the requests under way, by the number their channel was given (see [`progress`]).
static UNDER_WAY: Mutex<Option<HashMap<u32, Progress>>> = Mutex::new(None);
static NEXT: AtomicU32 = AtomicU32::new(0xE000_0000);

/// Commands report progress through a channel to the page that called. For a request over the bridge, that is
/// the other window. Everything else goes on to File Butler's own page.
pub fn progress(channel: u32, body: &InvokeResponseBody) -> bool {
    let to = UNDER_WAY.lock().unwrap().as_ref().and_then(|m| m.get(&channel).cloned());
    match (to, body) {
        (Some(to), InvokeResponseBody::Json(j)) => {
            to.send(serde_json::from_str(j).unwrap_or(Value::Null));
            true
        }
        (to, _) => to.is_some(),
    }
}

struct Bridge(#[allow(dead_code)] Engine);

/// Listen for windows. File Butler works as before when this fails; the other window then says it can't reach it.
/// After an update the File Butler that just closed can hold the name for a moment, so this tries for a while.
pub fn serve<R: Runtime>(app: AppHandle<R>) {
    std::thread::spawn(move || {
        let until = Instant::now() + PATIENCE;
        let engine = loop {
            let handle = app.clone();
            match Engine::start(&name(), move |cmd, args, reply| answer(&handle, cmd, args, reply)) {
                Ok(engine) => break engine,
                Err(e) if Instant::now() > until => return crate::trace(&format!("bridge: {e}")),
                Err(_) => std::thread::sleep(Duration::from_millis(500)),
            }
        };
        app.manage(Bridge(engine));
        for e in EVENTS {
            let handle = app.clone();
            app.listen_any(*e, move |ev| {
                let payload = serde_json::from_str(ev.payload()).unwrap_or(Value::Null);
                handle.state::<Bridge>().0.event(e, payload);
            });
        }
        crate::trace("bridge ready");
    });
}

/// Tell the other window where this program is and what it speaks.
pub fn announce(data_dir: &std::path::Path, version: &str) -> std::io::Result<()> {
    let about = json!({
        "protocol": PROTOCOL,
        "version": version,
        "program": std::env::current_exe()?,
        "startedAt": file_registry::time::now_rfc3339(),
    });
    let (file, part) = (data_dir.join("bridge.json"), data_dir.join("bridge.json.part"));
    std::fs::write(&part, format!("{about:#}\n"))?;
    std::fs::rename(part, file)
}

fn answer<R: Runtime>(app: &AppHandle<R>, cmd: String, args: Value, reply: Reply) {
    match cmd.as_str() {
        "hello" => {
            return reply.send(Ok(json!({
                "protocol": PROTOCOL,
                "version": app.package_info().version.to_string(),
                "commands": ALLOWED,
            })))
        }
        "pick_folder" | "pick_files" => return pick(app, cmd == "pick_files", reply),
        "preview_piece" => {
            let app = app.clone();
            std::thread::spawn(move || reply.send(preview_piece(&app, &args).map_err(Into::into)));
            return;
        }
        c if OWN_WINDOW.contains(&c) => {
            return reply.send(Err("Sign in to Google in File Butler's own window: choose Open File Butler from its icon near the clock.".into()))
        }
        c if !ALLOWED.contains(&c) => return reply.send(Err(format!("This File Butler doesn't know \"{c}\". Update File Butler.").into())),
        _ => {}
    }
    // On the main thread, where File Butler's own page has its commands run.
    let (on_main, handle) = (app.clone(), app.clone());
    let _ = on_main.run_on_main_thread(move || run(&handle, cmd, args, reply));
}

fn run<R: Runtime>(app: &AppHandle<R>, cmd: String, mut args: Value, reply: Reply) {
    let Some(page) = app.get_webview_window("main") else {
        return reply.send(Err("File Butler is still starting. Try again in a moment.".into()));
    };
    // A progress channel arrives as {"channel":true} and gets a number of this engine's own.
    let mut channel = None;
    if let Some(a) = args.as_object_mut().and_then(|m| m.values_mut().find(|v| v["channel"] == json!(true))) {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        *a = json!(format!("__CHANNEL__:{n}"));
        UNDER_WAY.lock().unwrap().get_or_insert_with(HashMap::new).insert(n, reply.progress());
        channel = Some(n);
    }
    let request = InvokeRequest {
        cmd,
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().expect("a URL"),
        body: InvokeBody::Json(if args.is_null() { json!({}) } else { args }),
        headers: Default::default(),
        invoke_key: app.invoke_key().to_string(),
    };
    let respond = move |_, _, r: InvokeResponse, _, _| {
        if let (Some(n), Some(m)) = (channel, UNDER_WAY.lock().unwrap().as_mut()) {
            m.remove(&n);
        }
        reply.send(match r {
            InvokeResponse::Ok(InvokeResponseBody::Json(j)) => Ok(serde_json::from_str(&j).unwrap_or(Value::Null)),
            InvokeResponse::Ok(InvokeResponseBody::Raw(b)) => Ok(json!(b)),
            InvokeResponse::Err(e) => Err(e.0),
        });
    };
    page.as_ref().clone().on_message(request, Box::new(respond));
}

/// File Butler's own page shows pictures and PDFs straight from the disk. Another window gets them in pieces, and
/// only from the folders that page may read.
fn preview_piece<R: Runtime>(app: &AppHandle<R>, args: &Value) -> Result<Value, String> {
    use base64::Engine as _;
    use std::io::{Read, Seek, SeekFrom};
    let path = std::path::PathBuf::from(args["path"].as_str().unwrap_or_default());
    if !app.asset_protocol_scope().is_allowed(&path) {
        return Err("That file isn't in the open library.".into());
    }
    let read = || {
        let mut f = std::fs::File::open(&path)?;
        let size = f.metadata()?.len();
        f.seek(SeekFrom::Start(args["from"].as_u64().unwrap_or(0)))?;
        let mut piece = Vec::new();
        f.take(PIECE).read_to_end(&mut piece)?;
        Ok::<_, std::io::Error>(json!({ "size": size, "data": base64::engine::general_purpose::STANDARD.encode(piece) }))
    };
    read().map_err(|e| e.to_string())
}

/// How much of a file goes in one answer. A multiple of three, so the pieces can be decoded one by one.
const PIECE: u64 = 3 * 256 * 1024;

/// Windows' own folder or file window, in front of the window that asked.
fn pick<R: Runtime>(app: &AppHandle<R>, files: bool, reply: Reply) {
    use tauri_plugin_dialog::DialogExt;
    let mut d = app.dialog().file();
    if let Some(w) = in_front() {
        d = d.set_parent(&w);
    }
    if files {
        d.pick_files(move |p| reply.send(Ok(json!(p.unwrap_or_default().iter().map(ToString::to_string).collect::<Vec<_>>()))));
    } else {
        d.pick_folder(move |p| reply.send(Ok(json!(p.map(|p| p.to_string())))));
    }
}

#[cfg(not(windows))]
fn in_front() -> Option<tauri::Window> {
    None
}

/// The window on top right now: the one whose button was just pressed. Without it the folder window would open
/// behind, because this engine has no window of its own on screen.
#[cfg(windows)]
fn in_front() -> Option<InFront> {
    // SAFETY: takes nothing and returns a window's number, or none.
    let w = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    std::num::NonZeroIsize::new(w as isize).map(InFront)
}

#[cfg(windows)]
struct InFront(std::num::NonZeroIsize);

#[cfg(windows)]
mod handles {
    use super::InFront;
    use raw_window_handle::{
        DisplayHandle, HandleError, HasDisplayHandle, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
    };
    impl HasWindowHandle for InFront {
        fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
            // SAFETY: Windows checks the number when the folder window opens; a window that has closed is refused.
            Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(self.0))) })
        }
    }
    impl HasDisplayHandle for InFront {
        fn display_handle(&self) -> Result<DisplayHandle<'_>, HandleError> {
            Ok(DisplayHandle::windows())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A new command has to be put on one of the two lists by hand.
    #[test]
    fn every_command_is_allowed_or_kept_to_file_butlers_own_window() {
        let lib = include_str!("lib.rs");
        let list = lib.split("generate_handler![").nth(1).unwrap().split(']').next().unwrap();
        let mut real: Vec<&str> = list.split(',').filter_map(|c| c.trim().rsplit("::").next()).filter(|c| !c.is_empty()).collect();
        let mut ours: Vec<&str> = ALLOWED.iter().chain(OWN_WINDOW).copied().collect();
        real.sort();
        ours.sort();
        assert!(real.len() > 100, "the list was read");
        assert_eq!(real, ours);
    }

    /// Every event the page listens for is passed on.
    #[test]
    fn every_event_the_page_listens_for_is_passed_on() {
        let api = include_str!("../../src/api.ts");
        let mut heard: Vec<&str> = api.split("=> when('").skip(1).map(|p| p.split('\'').next().unwrap()).collect();
        let mut passed_on = EVENTS.to_vec();
        heard.sort();
        passed_on.sort();
        assert_eq!(heard, passed_on);
    }

    #[test]
    fn the_name_is_the_same_every_time_and_plain() {
        assert_eq!(name(), name());
        assert!(name().bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
    }

    #[test]
    fn a_piece_can_be_decoded_on_its_own() {
        assert_eq!(PIECE % 3, 0);
    }
}
