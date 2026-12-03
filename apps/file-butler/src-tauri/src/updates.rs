//! Updates (ADR-0020). File Butler asks one public address, the latest.json of the
//! shull-file-butler-releases repository, whether a newer version exists. It never sends file names
//! or anything from the library. A found update is downloaded only when the user clicks
//! "Update now"; the installer it gets is refused unless its signature matches the public key built
//! into this app and was made for exactly the version announced (`requireSignedVersion`).

use crate::prefs::Prefs;
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    pub version: String,
    /// The release notes, as published.
    pub notes: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current: String,
    pub available: Option<AvailableUpdate>,
    pub checked_at: Option<String>,
    /// The last check's problem, in plain words (offline, nothing published yet).
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    #[ts(type = "number")]
    pub downloaded: u64,
    #[ts(type = "number | null")]
    pub total: Option<u64>,
}

#[derive(Default)]
pub struct Updates {
    pending: Mutex<Option<Update>>,
    status: Mutex<UpdateStatus>,
    notified: Mutex<Option<String>>,
    last_check: Mutex<Option<Instant>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// An updater error in plain words.
pub fn explain(e: &tauri_plugin_updater::Error) -> String {
    use tauri_plugin_updater::Error as E;
    match e {
        E::ReleaseNotFound => "No update has been published yet.".into(),
        E::Reqwest(_) | E::Network(_) => {
            "Couldn't reach the update server. Check the internet connection; File Butler will try again later.".into()
        }
        E::Minisign(_) | E::MissingSignedVersion | E::SignedVersionMismatch { .. } => {
            "The downloaded update failed its signature check, so it was not installed.".into()
        }
        other => format!("Couldn't check for updates: {other}"),
    }
}

async fn check(app: &AppHandle) -> UpdateStatus {
    let u = app.state::<Updates>();
    let current = app.package_info().version.to_string();
    let result = match app.updater() {
        Ok(up) => up.check().await,
        Err(e) => Err(e),
    };
    *lock(&u.last_check) = Some(Instant::now());
    let mut st = UpdateStatus {
        current,
        checked_at: Some(file_registry::time::now_rfc3339()),
        ..Default::default()
    };
    match result {
        Ok(Some(update)) => {
            st.available = Some(AvailableUpdate {
                version: update.version.clone(),
                notes: update.body.clone(),
                date: update.date.map(|d| d.to_string()),
            });
            *lock(&u.pending) = Some(update);
        }
        Ok(None) => *lock(&u.pending) = None,
        Err(e) => st.error = Some(explain(&e)),
    }
    *lock(&u.status) = st.clone();
    st
}

#[tauri::command]
pub fn update_status(app: AppHandle, updates: State<Updates>) -> UpdateStatus {
    let mut s = lock(&updates.status).clone();
    s.current = app.package_info().version.to_string();
    s
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateStatus, String> {
    Ok(check(&app).await)
}

/// Download, verify and install the update found by the last check, then restart. Progress goes to
/// the UI as "update-progress" events. On Windows the installer runs in passive mode (a small
/// progress window, no questions) and File Butler starts again when it finishes; an interrupted
/// file operation is finished from its journal on the next start, as after any shutdown.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let update = lock(&app.state::<Updates>().pending)
        .clone()
        .ok_or("Check for updates first.")?;
    let mut downloaded: u64 = 0;
    let handle = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = handle.emit("update-progress", UpdateProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| explain(&e))?;
    crate::trace("update installed; restarting");
    app.restart();
}

/// Checks a minute and a half after start, then about once a day, while "check for updates" is on.
/// A new version is announced once (notification + "update-available" event); it is never
/// downloaded without the user.
pub fn start_background(app: AppHandle) {
    std::thread::Builder::new()
        .name("update-check".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_secs(90));
            loop {
                let wanted = app
                    .try_state::<Prefs>()
                    .map(|p| p.0.read().map(|g| g.check_updates).unwrap_or(true))
                    .unwrap_or(true);
                let due = lock(&app.state::<Updates>().last_check)
                    .map(|t| t.elapsed() >= Duration::from_secs(24 * 3600))
                    .unwrap_or(true);
                if wanted && due {
                    let st = tauri::async_runtime::block_on(check(&app));
                    if let Some(a) = st.available {
                        let u = app.state::<Updates>();
                        let mut seen = lock(&u.notified);
                        if seen.as_deref() != Some(a.version.as_str()) {
                            *seen = Some(a.version.clone());
                            crate::prefs::notify_event(
                                &app,
                                "update",
                                &format!(
                                    "File Butler {} is ready to install. Open Settings › Updates.",
                                    a.version
                                ),
                            );
                            let _ = app.emit("update-available", a);
                        }
                    }
                }
                std::thread::sleep(Duration::from_secs(3600));
            }
        })
        .ok();
}

#[cfg(test)]
mod tests {
    /// The only update address is the public releases repository, over https, with a signing key
    /// and version-bound signatures required (acceptance test 18's allow-list for this crate).
    #[test]
    fn updates_come_only_from_the_signed_releases_repository() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let up = &conf["plugins"]["updater"];
        let eps = up["endpoints"].as_array().unwrap();
        assert_eq!(eps.len(), 1);
        assert_eq!(eps[0], "https://github.com/Hayabusa015/shull-file-butler-releases/releases/latest/download/latest.json");
        assert_eq!(up["requireSignedVersion"], true);
        assert!(up["pubkey"].as_str().unwrap().len() > 100);
        for k in [
            "dangerousInsecureTransportProtocol",
            "dangerousAcceptInvalidCerts",
            "dangerousAcceptInvalidHostnames",
            "allowDowngrades",
        ] {
            assert!(up.get(k).is_none() || up[k] == false, "{k} must stay off");
        }
    }

    // ---- The real updater against a local server, with a test-only key pair (the release key's
    // private half never enters the repository). Fixtures: tests/fixtures/updater.
    use std::io::{Read, Write};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri_plugin_updater::UpdaterExt;

    const PUB: &str = include_str!("../tests/fixtures/updater/test-key.pub");
    const PAYLOAD: &[u8] = include_bytes!("../tests/fixtures/updater/payload.bin");
    const SIG_090: &str = include_str!("../tests/fixtures/updater/payload-0.9.0.sig");

    /// A tiny HTTP server on `l`: path -> (status, body).
    fn run(l: std::net::TcpListener, routes: Vec<(String, u16, Vec<u8>)>) {
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                let (code, body) = routes
                    .iter()
                    .find(|r| r.0 == path)
                    .map(|r| (r.1, r.2.clone()))
                    .unwrap_or((404, b"not found".to_vec()));
                let _ = write!(
                    s,
                    "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all(&body);
            }
        });
    }

    fn listener() -> (std::net::TcpListener, String) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        (l, base)
    }

    fn manifest(base: &str, version: &str, sig: &str, file: &str) -> Vec<u8> {
        serde_json::json!({
            "version": version, "notes": "Test notes", "pub_date": "2026-12-01T00:00:00Z",
            "platforms": { "windows-x86_64": { "signature": sig.trim(), "url": format!("{base}/{file}") } }
        }).to_string().into_bytes()
    }

    fn app(endpoint: &str) -> tauri::App<MockRuntime> {
        let mut ctx = mock_context(noop_assets());
        ctx.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({ "pubkey": PUB.trim(), "endpoints": [endpoint], "requireSignedVersion": true, "dangerousInsecureTransportProtocol": true }),
        );
        mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(ctx)
            .unwrap()
    }

    async fn check(
        app: &tauri::App<MockRuntime>,
    ) -> Result<Option<tauri_plugin_updater::Update>, tauri_plugin_updater::Error> {
        app.updater_builder()
            .target("windows-x86_64")
            .build()
            .unwrap()
            .check()
            .await
    }

    /// Serves latest.json announcing `version` (the installer is always signed for 0.9.0) and the
    /// installer bytes `body`. Returns the latest.json URL.
    fn server(version: &str, body: &[u8]) -> String {
        let (l, base) = listener();
        let routes = vec![
            (
                "/latest.json".to_string(),
                200,
                manifest(&base, version, SIG_090, "setup.exe"),
            ),
            ("/setup.exe".to_string(), 200, body.to_vec()),
        ];
        run(l, routes);
        format!("{base}/latest.json")
    }

    #[test]
    fn a_signed_update_is_found_and_verifies() {
        let app = app(&server("0.9.0", PAYLOAD));
        tauri::async_runtime::block_on(async {
            let u = check(&app)
                .await
                .unwrap()
                .expect("0.9.0 is newer than 0.1.0");
            assert_eq!(u.version, "0.9.0");
            assert_eq!(u.body.as_deref(), Some("Test notes"));
            let bytes = u.download(|_, _| {}, || {}).await.unwrap();
            assert_eq!(bytes, PAYLOAD);
        });
    }

    #[test]
    fn a_tampered_installer_is_refused() {
        let app = app(&server("0.9.0", b"something else entirely"));
        tauri::async_runtime::block_on(async {
            let u = check(&app).await.unwrap().unwrap();
            let e = u.download(|_, _| {}, || {}).await.unwrap_err();
            assert_eq!(
                super::explain(&e),
                "The downloaded update failed its signature check, so it was not installed."
            );
        });
    }

    #[test]
    fn an_announced_version_must_match_the_signed_one() {
        // The endpoint claims 0.9.5, but the installer was signed for 0.9.0.
        let app = app(&server("0.9.5", PAYLOAD));
        tauri::async_runtime::block_on(async {
            let u = check(&app).await.unwrap().unwrap();
            let e = u.download(|_, _| {}, || {}).await.unwrap_err();
            assert!(
                matches!(e, tauri_plugin_updater::Error::SignedVersionMismatch { .. }),
                "{e}"
            );
            assert!(super::explain(&e).contains("signature check"));
        });
    }

    #[test]
    fn an_older_version_is_not_offered() {
        let app = app(&server("0.0.9", PAYLOAD));
        tauri::async_runtime::block_on(async {
            assert!(check(&app).await.unwrap().is_none());
        });
    }

    #[test]
    fn nothing_published_yet_reads_plainly() {
        let (l, base) = listener();
        run(l, vec![]);
        let app = app(&format!("{base}/latest.json"));
        tauri::async_runtime::block_on(async {
            let Err(e) = check(&app).await else {
                panic!("expected an error")
            };
            assert_eq!(super::explain(&e), "No update has been published yet.");
        });
    }
}
