//! The background watcher for one profile (ADR-0001: keeps running with the window closed).
//!
//! Event-driven: the OS notifies changes (ReadDirectoryChangesW on Windows, via `notify`); there is no
//! continuous scanning. A light reconciliation pass over the watched folders runs at start and every
//! few minutes to catch anything a notification missed. A file is processed only once it is stable:
//! same size and modified time across one full stability interval, and openable without a writer.

use crate::pipeline::{process, Ctx, Outcome, WatchedFolder};
use crate::txn::{self, Options, RecycleBin};
use crate::{filters, index};
use classify::{RulePack, Thresholds};
use file_registry::{Library, ProfileDb};
use notify::{EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use ts_rs::TS;

type PendingFiles = HashMap<PathBuf, (Option<Snap>, Instant)>;

const RECONCILE_EVERY: Duration = Duration::from_secs(300);
const REINDEX_EVERY: Duration = Duration::from_secs(1800);
/// How often a library in Google Drive is checked for Drive being opened or closed, and jobs for a
/// save to go on with.
const LOOK_EVERY: Duration = Duration::from_secs(5);
/// A save File Butler goes on with by itself: how soon it's tried again, doubling up to the longest.
const RETRY_FIRST: Duration = Duration::from_secs(30);
const RETRY_LONGEST: Duration = Duration::from_secs(1800);
/// How often a job folder that couldn't be read is looked at again before the next full check.
const LOOK_AGAIN: u32 = 5;

/// When each waiting job may be tried again.
#[derive(Default)]
struct Retries(HashMap<String, (Instant, Duration)>);
impl Retries {
    fn due(&mut self, job: &str, now: Instant) -> bool {
        let (at, wait) = self
            .0
            .get(job)
            .copied()
            .unwrap_or((now, RETRY_FIRST));
        if now < at {
            return false;
        }
        self.0
            .insert(job.to_string(), (now + wait, (wait * 2).min(RETRY_LONGEST)));
        true
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct EngineEvent {
    pub profile_id: String,
    /// "filed" | "review" | "duplicate" | "failed" | "started" | "recovered" | "watch-error" | "job"
    pub kind: String,
    pub summary: String,
}

pub type Notify = Arc<dyn Fn(EngineEvent) + Send + Sync>;

pub struct Engine {
    stop: Arc<AtomicBool>,
    wake: Sender<PathBuf>,
    handle: Option<JoinHandle<()>>,
}

impl Engine {
    /// Ask the engine to look at a path now (e.g. after an Inbox decision changed the rules).
    pub fn poke(&self, p: PathBuf) {
        let _ = self.wake.send(p);
    }

    /// Tell it to stop. Doesn't wait until it has: dropping it does.
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.wake.send(PathBuf::new());
    }

    /// It was told to stop.
    pub fn stopping(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop();
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

pub struct EngineSetup {
    pub profile_id: String,
    pub db: ProfileDb,
    pub library: Library,
    pub pack: Option<RulePack>,
    pub thresholds: Thresholds,
    pub folders: Vec<WatchedFolder>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Snap {
    size: u64,
    mtime: i64,
}

fn snap(p: &Path) -> Option<Snap> {
    let md = fs::metadata(p).ok()?;
    md.is_file().then(|| Snap {
        size: md.len(),
        mtime: index::mtime_ms(p),
    })
}

/// A job folder is stable when its listing (names, sizes, times) stops changing.
fn snap_job(dir: &Path) -> Option<Snap> {
    use std::hash::{Hash, Hasher};
    let mut entries: Vec<(String, u64, i64)> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let md = e.metadata().ok()?;
            md.is_file().then(|| {
                (
                    e.file_name().to_string_lossy().to_string(),
                    md.len(),
                    index::mtime_ms(&e.path()),
                )
            })
        })
        .collect();
    entries.sort();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    entries.hash(&mut h);
    Some(Snap {
        size: h.finish() | 1, // never 0: an empty listing is still a listing
        mtime: entries.iter().map(|e| e.2).max().unwrap_or(0),
    })
}

/// True when no other process holds the file open for writing.
fn can_open(p: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // share_mode(FILE_SHARE_READ): fails while a writer (browser, Office) still has it open.
        fs::OpenOptions::new()
            .read(true)
            .share_mode(0x1)
            .open(p)
            .is_ok()
    }
    #[cfg(not(windows))]
    {
        fs::File::open(p).is_ok()
    }
}

/// Another number whenever another part of the program changed the database: the screens, or the backup's
/// look at the library.
fn changes_elsewhere(db: &file_registry::ProfileDb) -> i64 {
    db.conn
        .query_row("PRAGMA data_version", [], |r| r.get(0))
        .unwrap_or(0)
}

pub fn start(setup: EngineSetup, notify_ui: Notify) -> Engine {
    start_after(None, setup, notify_ui)
}

/// Start a library's watcher in place of `old`. Two never work on one library at the same time: the new
/// one begins when the old one has stopped. It waits for that in its own thread, since the old one may be
/// reading the whole library just now, and everything on screen waits for whoever calls this.
pub fn start_after(old: Option<Engine>, setup: EngineSetup, notify_ui: Notify) -> Engine {
    if let Some(e) = &old {
        e.stop();
    }
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = channel::<PathBuf>();
    let wake = tx.clone();
    let stop2 = stop.clone();
    let handle = std::thread::Builder::new()
        .name(format!("ingest-{}", setup.profile_id))
        .spawn(move || {
            drop(old);
            let stopping = || stop2.load(Ordering::SeqCst);
            if stopping() {
                return;
            }
            let EngineSetup { profile_id, db, library, pack, thresholds, folders } = setup;
            let emit = |kind: &str, summary: String| notify_ui(EngineEvent { profile_id: profile_id.clone(), kind: kind.into(), summary });
            let release = RecycleBin;
            // 1. Finish or undo anything interrupted last time. A library in Google Drive waits for
            // Drive to be open: until then its files can't be told from missing ones.
            let recover = || if let Ok(r) = txn::recover(&db, &release) {
                if r.completed + r.rolled_back > 0 || !r.needs_attention.is_empty() {
                    let msg = format!("Recovered {} interrupted move(s), rolled back {}{}", r.completed, r.rolled_back,
                        if r.needs_attention.is_empty() { String::new() } else { format!("; needs attention: {}", r.needs_attention.join("; ")) });
                    let _ = db.log_activity("ingest.recovered", &msg, None);
                    emit("recovered", msg);
                }
            };
            let mut open = library.reachable();
            if open {
                recover();
            }
            // 2. Know what the library holds: content index, identities, edits made in place.
            let sweep = |db: &file_registry::ProfileDb| {
                let r = crate::resources::Revs { db, lib: &library, pack: pack.as_ref(), release: &release };
                if let Ok(s) = crate::resources::sweep(&r) {
                    if s.in_place + s.adopted > 0 {
                        emit("swept", format!("{} edited in place, {} newly tracked", s.in_place, s.adopted));
                    }
                }
            };
            sweep(&db);
            if stopping() {
                return;
            }
            let ctx = Ctx { db: &db, lib: &library, pack: pack.as_ref(), thresholds, release: &release, opts: Options::default() };

            // 3. Watch. A folder that can't be watched is reported, never silently skipped.
            let tx_w = tx.clone();
            let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
                if let Ok(ev) = res {
                    if matches!(ev.kind, EventKind::Create(_) | EventKind::Modify(_)) {
                        for p in ev.paths {
                            let _ = tx_w.send(p);
                        }
                    }
                }
            });
            let mut watcher = match watcher {
                Ok(w) => Some(w),
                Err(e) => {
                    emit("watch-error", format!("File watching is unavailable: {e}. Folders are checked every few minutes instead."));
                    None
                }
            };
            let active: Vec<&WatchedFolder> = folders.iter().filter(|f| f.enabled).collect();
            for f in &active {
                if let Some(w) = watcher.as_mut() {
                    let mode = if f.recursive { RecursiveMode::Recursive } else { RecursiveMode::NonRecursive };
                    if let Err(e) = w.watch(Path::new(&f.path), mode) {
                        emit("watch-error", format!("Can't watch {}: {e}", f.path));
                    }
                }
            }
            emit("started", format!("Watching {} folder(s)", active.len()));

            let owner = |p: &Path| -> Option<&WatchedFolder> {
                active.iter().copied().filter(|f| {
                    let root = Path::new(&f.path);
                    p.parent() == Some(root) || (f.recursive && p.starts_with(root))
                }).max_by_key(|f| f.path.len())
            };
            let mut pending: PendingFiles = HashMap::new();
            let is_outbox = |f: &WatchedFolder| f.kind == crate::jobs::OUTBOX_KIND;
            let mut queue = |p: PathBuf, pending: &mut PendingFiles| {
                let Some(f) = owner(&p) else { return };
                // Anything in a Content Factory job folder means: read that job folder again.
                if is_outbox(f) {
                    if let Some(dir) = crate::jobs::job_dir_of(Path::new(&f.path), &p) {
                        // The Save button's request comes last and is renamed into place whole: nothing to wait for.
                        let saves = p.file_name().is_some_and(|n| n == crate::jobs::FILE_REQUEST);
                        let look = if saves {
                            (snap_job(&dir), Instant::now())
                        } else {
                            (None, Instant::now() + Duration::from_millis(f.stability_ms))
                        };
                        pending.insert(dir, look);
                    }
                    return;
                }
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                if name.is_empty() || filters::is_ignored(&name) || p.starts_with(library.root()) {
                    return;
                }
                pending.insert(p, (None, Instant::now() + Duration::from_millis(f.stability_ms)));
            };
            let reconcile = |pending: &mut PendingFiles, queue: &mut dyn FnMut(PathBuf, &mut PendingFiles)| {
                for f in &active {
                    let mut stack = vec![PathBuf::from(&f.path)];
                    while let Some(d) = stack.pop() {
                        let Ok(rd) = fs::read_dir(&d) else { continue };
                        for e in rd.flatten() {
                            let p = e.path();
                            match e.file_type() {
                                Ok(t) if t.is_dir() && f.recursive && !t.is_symlink() => stack.push(p),
                                Ok(t) if t.is_file() && !pending.contains_key(&p) => queue(p, pending),
                                _ => {}
                            }
                        }
                    }
                }
            };
            reconcile(&mut pending, &mut queue);
            // The outbox's library-index.json: what's in the library, for Content Factory. Rewritten
            // only when what it lists changed (playbook A4).
            let outboxes: Vec<PathBuf> = active.iter().filter(|f| is_outbox(f)).map(|f| PathBuf::from(&f.path)).collect();
            let refresh_index = || {
                for o in &outboxes {
                    if let Err(e) = crate::jobs::filing::write_library_index(&ctx, o) {
                        let _ = db.log_activity("job.warning", &format!("Couldn't update {}: {e}", crate::jobs::filing::LIBRARY_INDEX), None);
                    }
                }
            };
            let mut listed = changes_elsewhere(&db);
            refresh_index();
            // Saves that were interrupted, or only waited for Google Drive, are gone on with.
            let shull = || ctx.pack.and_then(|pack| crate::jobs::filing::shull_science_in_use(ctx.db, pack));
            let go_on = |retries: &mut Retries| {
                let done = crate::jobs::filing::file_waiting(&ctx, shull, |job| !stopping() && retries.due(job, Instant::now()));
                for f in &done {
                    let id = &f.job_id[f.job_id.len().saturating_sub(6)..];
                    if f.state == "filed" {
                        emit("job", format!("Job {id} is saved in SHULL Science"));
                    } else if !f.settled() {
                        emit("job", format!("Job {id} isn't saved completely and needs a look"));
                    }
                }
                if !done.is_empty() {
                    refresh_index();
                }
            };
            let mut retries = Retries::default();
            go_on(&mut retries);
            // Job folders that couldn't be read or answered, and how often each was tried.
            let mut again: HashMap<PathBuf, u32> = HashMap::new();
            let (mut last_reconcile, mut last_index, mut last_look) = (Instant::now(), Instant::now(), Instant::now());

            while !stopping() {
                match rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(p) if !p.as_os_str().is_empty() => queue(p, &mut pending),
                    Ok(_) => {}
                    Err(RecvTimeoutError::Disconnected) => break,
                    Err(RecvTimeoutError::Timeout) => {}
                }
                if stopping() {
                    break;
                }
                if last_look.elapsed() >= LOOK_EVERY {
                    last_look = Instant::now();
                    let was = std::mem::replace(&mut open, library.reachable());
                    if open && !was {
                        recover();
                        sweep(&db);
                        refresh_index();
                        retries = Retries::default();
                        emit("drive-open", "Google Drive is open".into());
                    } else if was && !open {
                        emit("drive-closed", "Google Drive isn't open on this PC".into());
                    }
                    go_on(&mut retries);
                    // What was sorted from the Inbox, renamed, moved or put back meanwhile is on the list too.
                    let now_at = changes_elsewhere(&db);
                    if now_at != listed {
                        listed = now_at;
                        refresh_index();
                    }
                }
                let now = Instant::now();
                let due: Vec<PathBuf> = pending.iter().filter(|(_, (_, at))| *at <= now).map(|(p, _)| p.clone()).collect();
                for p in due {
                    if stopping() {
                        break; // the rest waits where it is for the next watcher
                    }
                    let Some(f) = owner(&p) else {
                        pending.remove(&p);
                        continue;
                    };
                    if is_outbox(f) {
                        let cur = snap_job(&p);
                        let (prev, _) = pending[&p];
                        match cur {
                            None => {
                                pending.remove(&p);
                            }
                            Some(s) if Some(s) == prev => {
                                pending.remove(&p);
                                let looked = match crate::jobs::intake(&ctx, &p) {
                                    Ok(Some(j)) if j.receipt_written => {
                                        let id = &j.job_id[j.job_id.len() - 6..];
                                        let msg = match j.state.as_str() {
                                            "ready" => format!("Fenix job {id} is ready to save"),
                                            "waiting" => format!("Fenix job {id} is waiting for its documents"),
                                            _ => format!("Fenix job {id} needs a look: {}", j.problems.first().map(|x| x.message.as_str()).unwrap_or("")),
                                        };
                                        emit("job", msg);
                                        Ok(())
                                    }
                                    Ok(_) => Ok(()),
                                    Err(e) => Err(format!("Fenix job folder {}: {e}", p.display())),
                                };
                                let id = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                                let id = &id[id.len().saturating_sub(6)..];
                                // Content Factory's Save button (playbook A5): save the job if it asked.
                                let asked = match crate::jobs::request::act(&ctx, &p, shull) {
                                    Ok(Some(crate::jobs::request::Answer::Filed { state, .. })) => {
                                        emit("job", match state.as_str() {
                                            "filed" => format!("Fenix job {id} is saved"),
                                            "partly-filed" => format!("Fenix job {id} is partly saved"),
                                            _ => format!("Fenix job {id} couldn't be saved"),
                                        });
                                        Ok(())
                                    }
                                    Ok(Some(crate::jobs::request::Answer::Refused { reason, .. })) => {
                                        emit("job", format!("Fenix job {id}: {reason}"));
                                        Ok(())
                                    }
                                    Ok(None) => Ok(()),
                                    Err(e) => Err(format!("Fenix job {id} couldn't be saved: {e}")),
                                };
                                // Something was in the way (a file held open by another program, say): it's
                                // looked at again soon, a few times, and at every full check after that.
                                match looked.and(asked) {
                                    Ok(()) => {
                                        again.remove(&p);
                                    }
                                    Err(e) => {
                                        let n = again.entry(p.clone()).or_insert(0);
                                        *n += 1;
                                        if *n == 1 {
                                            emit("failed", e);
                                        }
                                        if *n <= LOOK_AGAIN {
                                            pending.insert(p, (None, now + LOOK_EVERY));
                                        }
                                    }
                                }
                            }
                            Some(s) => {
                                pending.insert(p, (Some(s), now + Duration::from_millis(f.stability_ms)));
                            }
                        }
                        continue;
                    }
                    if !library.reachable() {
                        // Filed once Google Drive is open; until then the download stays where it is.
                        pending.insert(p, (None, now + LOOK_EVERY));
                        continue;
                    }
                    let cur = snap(&p);
                    let (prev, _) = pending[&p];
                    match cur {
                        None => {
                            pending.remove(&p); // gone (moved away, or a temp that was renamed)
                        }
                        Some(s) if Some(s) == prev && s.size > 0 && can_open(&p) => {
                            pending.remove(&p);
                            let outcome = process(&ctx, f, &p);
                            let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                            if matches!(outcome, Outcome::Filed { .. } | Outcome::Revised { .. }) {
                                refresh_index();
                            }
                            match outcome {
                                Outcome::Filed { dest, .. } => emit("filed", format!("Filed {name} → {dest}")),
                                Outcome::Revised { dest, older: false, .. } => emit("revised", format!("New version of {dest} (previous kept)")),
                                Outcome::Revised { dest, older: true, .. } => emit("revised", format!("{name} is older than {dest}; kept in its history")),
                                Outcome::Review { reason, .. } => emit("review", format!("{name} needs a decision: {reason}")),
                                Outcome::Duplicate { of, .. } => emit("duplicate", format!("{name} is a copy of {of} (quarantined)")),
                                Outcome::Failed { error } => emit("failed", format!("{name}: {error}")),
                                Outcome::Ignored | Outcome::AlreadyHandled => {}
                            }
                        }
                        Some(s) => {
                            pending.insert(p, (Some(s), now + Duration::from_millis(f.stability_ms)));
                        }
                    }
                }
                if last_reconcile.elapsed() >= RECONCILE_EVERY {
                    reconcile(&mut pending, &mut queue);
                    refresh_index();
                    last_reconcile = Instant::now();
                }
                if last_index.elapsed() >= REINDEX_EVERY {
                    sweep(&db);
                    refresh_index();
                    last_index = Instant::now();
                }
            }
            drop(watcher);
        })
        .expect("spawn ingest thread");
    Engine {
        stop,
        wake,
        handle: Some(handle),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_waiting_save_is_tried_less_and_less_often_but_never_given_up() {
        let mut r = Retries::default();
        let start = Instant::now();
        let mut tried = vec![];
        for s in 0..7 * 3600 {
            if r.due("job", start + Duration::from_secs(s)) {
                tried.push(s);
            }
        }
        assert_eq!(tried[..7], [0, 30, 90, 210, 450, 930, 1890]);
        assert!(tried[7..].windows(2).all(|w| w[1] - w[0] == RETRY_LONGEST.as_secs()), "{tried:?}");
        assert!(r.due("another job", start), "each job has its own turn");
    }
}
