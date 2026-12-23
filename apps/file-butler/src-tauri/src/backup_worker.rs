//! One background library worker per profile (search index and library checks), which also runs
//! backups when a destination is set. It has its own database connection
//! (opened in state.rs only) and never serves the UI. Every cycle: check the library (edits made in
//! place become revisions), then send due backup jobs until the queue is empty or the provider says
//! stop (offline, signed out, rate-limited). It wakes every two minutes, or at once when poked. For
//! a library in Google Drive it only checks the folder, every minute.

use classify::RulePack;
use drive_api::{CredentialStore, DriveApi, Endpoints, OAuthClient, Options};
use drive_provider::{BackupProvider, DesktopFolder};
use file_registry::{Library, ProfileDb};
use ingest::backup::{self, Destination};
use ingest::resources::{self, Revs};
use ingest::txn::RecycleBin;
use ingest::{EngineEvent, Notify};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

/// The OAuth client for Google sign-in: the one entered in Settings, else one built into this copy
/// of the app (`SHULL_GOOGLE_CLIENT_ID` / `SHULL_GOOGLE_CLIENT_SECRET` at build time), else none.
pub fn oauth_client(store: &settings::AppStore) -> Option<OAuthClient> {
    if let Ok(Some(v)) = store.get("googleOAuthClient") {
        if let Ok(c) = serde_json::from_value::<OAuthClient>(v) {
            if !c.client_id.trim().is_empty() {
                return Some(c);
            }
        }
    }
    built_in_client()
}

pub fn built_in_client() -> Option<OAuthClient> {
    option_env!("SHULL_GOOGLE_CLIENT_ID")
        .filter(|s| !s.is_empty())
        .map(|id| OAuthClient {
            client_id: id.into(),
            client_secret: option_env!("SHULL_GOOGLE_CLIENT_SECRET")
                .filter(|s| !s.is_empty())
                .map(String::from),
        })
}

pub fn provider_for(
    dest: &Destination,
    profile_id: &str,
    oauth: Option<&OAuthClient>,
) -> Result<Box<dyn BackupProvider>, String> {
    match dest.kind.as_str() {
        "drive-desktop" => Ok(Box::new(DesktopFolder::new(&dest.location))),
        "drive-api" => {
            let c = oauth.ok_or("Google sign-in isn't set up in this copy of Nest (Settings → Backup → Google sign-in).")?;
            Ok(Box::new(DriveApi::new(
                Endpoints::google(),
                c.clone(),
                Box::new(CredentialStore::for_profile(profile_id)),
                dest.location.clone(),
                dest.label.clone(),
                Options::default(),
            )))
        }
        k => Err(format!("unknown backup kind {k}")),
    }
}

pub struct BackupWorker {
    stop: Arc<AtomicBool>,
    wake: Sender<()>,
    handle: Option<JoinHandle<()>>,
}

impl BackupWorker {
    pub fn poke(&self) {
        let _ = self.wake.send(());
    }

    /// Tell it to stop. Doesn't wait until it has: dropping it does.
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.wake.send(());
    }
}

impl Drop for BackupWorker {
    fn drop(&mut self) {
        self.stop();
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// Start a library's worker in place of `old`: it begins when that one has stopped, and waits for it in its
/// own thread (see `ingest::start_after`).
pub fn start_after(
    old: Option<BackupWorker>,
    profile_id: String,
    db: ProfileDb,
    library: Library,
    pack: Option<RulePack>,
    oauth: Option<OAuthClient>,
    notify: Notify,
) -> BackupWorker {
    if let Some(w) = &old {
        w.stop();
    }
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = channel::<()>();
    let stop2 = stop.clone();
    let handle = std::thread::Builder::new()
        .name(format!("backup-{profile_id}"))
        .spawn(move || {
            drop(old);
            let stopping = || stop2.load(Ordering::SeqCst);
            if stopping() {
                return;
            }
            let emit = |kind: &str, summary: String| notify(EngineEvent { profile_id: profile_id.clone(), kind: kind.into(), summary });
            let release = RecycleBin;
            let mut last_stop: Option<String> = None;
            // Scans and photos indexed before they could be read (or while reading was off) are
            // read again now (ADR-0021). Does nothing where text recognition isn't available.
            // A damaged search index is rebuilt from the library (nothing is lost; ADR-0018).
            if ingest::search::repair_if_damaged(&db) {
                emit("search-rebuilt", "The search index was damaged and is being rebuilt. Your files weren't affected.".into());
            }
            let _ = ingest::search::forget_unread_scans(&db, pack.is_none());
            let mut answered = None;
            while !stopping() {
                let revs = Revs { db: &db, lib: &library, pack: pack.as_ref(), release: &release };
                let _ = resources::sweep(&revs);
                if stopping() {
                    break;
                }
                // A library in Google Drive is already the same folder on every PC, and Google keeps
                // its earlier versions: no Home and school sync, no backup copy (ADR-0029).
                let one = library.is_in_drive();
                let request = if one { None } else { ingest::sync::request(&db) };
                let report = if one { None } else { ingest::sync::run(&revs) };
                if let Some(result) = &report {
                    if result.received > 0 || result.sent > 0 {
                        emit("sync", format!("Received {} files and sent {} to the linked folder.", result.received, result.sent));
                    }
                }
                if ingest::sync::acknowledge(&revs, request.as_ref().map(|(_, token)| token.as_str()), report.as_ref()).is_ok() {
                    answered = request;
                }
                // Search index: a bounded slice of work per cycle; a big library catches up over a few.
                let private = pack.is_none();
                let mut more = true;
                for _ in 0..30 {
                    if stopping() || !more {
                        break;
                    }
                    more = matches!(ingest::search::update(&db, &library, private, Duration::from_secs(4)), Ok(s) if s.pending > 0);
                }
                if let (false, Ok(Some(dest))) = (one, backup::destination(&db)) {
                    match provider_for(&dest, &profile_id, oauth.as_ref()) {
                        Ok(p) => {
                            let (mut done, mut stopped) = (0u32, None);
                            for _ in 0..200 {
                                if stopping() {
                                    break;
                                }
                                match backup::run(&revs, p.as_ref(), &dest, &profile_id, 25) {
                                    Ok(st) => {
                                        done += st.verified + st.written;
                                        if st.stopped.is_some() {
                                            stopped = st.stopped.clone();
                                            break;
                                        }
                                        if st.verified + st.written + st.retried + st.failed == 0 {
                                            break;
                                        }
                                    }
                                    Err(e) => {
                                        stopped = Some(e);
                                        break;
                                    }
                                }
                            }
                            if stopping() {
                                break; // the backup folder may be another one by now
                            }
                            if done > 0 {
                                emit("backup", format!("Backed up {done} file{}", if done == 1 { "" } else { "s" }));
                            }
                            if stopped != last_stop {
                                if let Some(s) = &stopped {
                                    emit("backup-stopped", match s.as_str() {
                                        "offline" => "Backup is waiting for the internet connection".into(),
                                        "auth" => "Backup paused: sign in to Google Drive again".into(),
                                        "rate-limited" => "Google Drive asked Nest to slow down; backup continues shortly".into(),
                                        other => format!("Backup problem: {other}"),
                                    });
                                }
                                last_stop = stopped;
                            }
                        }
                        Err(e) => {
                            if last_stop.as_deref() != Some(e.as_str()) {
                                emit("backup-stopped", e.clone());
                                last_stop = Some(e);
                            }
                        }
                    }
                }
                if report.is_some() {
                    // Wake for a revision request without re-scanning the library on each poll.
                    for _ in 0..30 {
                        if stopping() || !matches!(rx.recv_timeout(Duration::from_secs(2)), Err(RecvTimeoutError::Timeout)) || ingest::sync::request(&db) != answered {
                            break;
                        }
                    }
                } else if matches!(rx.recv_timeout(Duration::from_secs(if one { 60 } else { 120 })), Err(RecvTimeoutError::Disconnected)) {
                    break;
                }
            }
        })
        .expect("spawn backup thread");
    BackupWorker {
        stop,
        wake: tx,
        handle: Some(handle),
    }
}
