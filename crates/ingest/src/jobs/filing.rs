//! The File command for a Content Factory job (playbook A4; ADR-0022 §4, ADR-0023 Part 1, ADR-0029).
//!
//! A library that is SHULL Science in Google Drive has one copy of a document, saved there once
//! (`drive_save`). For a library kept on this PC, filing a Ready job puts every output in two places:
//! - **the library on this PC**, under the WorkWork routing rules, with its resource identity:
//!   `new` makes a new resource, `companion` a new resource linked `companion-of` the one it goes
//!   with, `variant` adds variants to the existing resource, and `revision` makes a new revision of
//!   the existing resource's file. A revision goes through `resources::apply`, so the bytes it
//!   replaces are verified in the version store before the current file changes;
//! - **Google Drive `SHULL Science/`**, through the Drive for Desktop folder, at the place WorkWork's
//!   layout gives in *that* folder's own tree. A revision replaces File Butler's earlier copy by
//!   writing into the same file (Drive keeps the file ID and its own history), and only after the
//!   new revision is stored on the PC.
//!
//! Rules this module keeps:
//! - Nothing in `SHULL Science/` is ever deleted, moved, renamed or trashed. A name already taken by
//!   a file File Butler didn't write there stops that copy ("name taken"); nothing is replaced.
//! - The job folder is only read. Its documents stay where they are.
//! - Every Drive write is in History before it happens, and recorded as `pending` before its bytes
//!   are written, so an interrupted write is recognised as File Butler's own on Try again.
//! - Both copies are read back and compared by SHA-256 before they count.
//! - The receipt is rewritten after every output, so a power cut leaves an honest receipt, and Try
//!   again (the same command) finishes what's left.

use super::*;
use crate::resources::{self, Identity, Provenance, Revs};
use classify::{classify, FileFacts};
use file_registry::routing::{self, Route};
use file_registry::Library;
use std::collections::{HashMap, HashSet};
use std::io::{self, Read, Write};
use std::sync::Mutex;

pub const LIBRARY_INDEX: &str = "library-index.json";
const SHULL_SCIENCE_KEY: &str = "shull_science.path";
pub const SHULL_SCIENCE: &str = "SHULL Science";

const LIBRARY_INDEX_SCHEMA: &str =
    include_str!("../../../../packages/generation-schema/schema/library-index.schema.json");

/// Check the same handoff Content Factory reads, without triggering filing or a rewrite.
pub fn check_library_index(outbox: &Path, root: &Path) -> Result<String, String> {
    if !outbox.is_dir() {
        return Err("Outbox unavailable. Reconnect the folder or choose another outbox.".into());
    }
    let bytes = fs::read(outbox.join(LIBRARY_INDEX))
        .map_err(|e| format!("Cannot read the library index yet. Check again after File Butler finishes scanning. {e}"))?;
    let value: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Unreadable library index. Check folder permissions and retry.")?;
    if !library_index_validator().is_valid(&value) {
        return Err("The outbox contains an invalid library index.".into());
    }
    if value["libraryRoot"].as_str() != Some(root.to_string_lossy().as_ref()) {
        return Err("This outbox points to a different library. Check the Teaching profile and outbox in both apps.".into());
    }
    Ok(value["writtenAt"].as_str().unwrap_or_default().to_owned())
}

pub(crate) fn library_index_validator() -> &'static jsonschema::Validator {
    static V: OnceLock<jsonschema::Validator> = OnceLock::new();
    V.get_or_init(|| compile(LIBRARY_INDEX_SCHEMA))
}

// ---------------------------------------------------------------------------------------------
// What the receipt says about a filed output (receipt.schema.json, $defs/output).

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, rename = "JobOutputError")]
#[serde(rename_all = "camelCase")]
pub struct OutputError {
    pub code: String,
    pub message: String,
    /// Try again can fix it (Drive for Desktop started, a folder added, disk space freed).
    pub retryable: bool,
    /// For `name-taken`: the existing PC or SHULL Science file, so
    /// Content Factory can offer to replace exactly that file (by path and bytes).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub taken: Option<Taken>,
}

/// A conflict by SHA-256 and relative path. PC paths use the prefix pc: and Drive paths have no prefix.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, rename = "JobTakenFile")]
#[serde(rename_all = "camelCase")]
pub struct Taken {
    pub path: String,
    pub sha256: String,
}

/// Matt's go-ahead, from a File request, to replace one older copy on PC or in SHULL Science.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Replace {
    pub line: String,
    pub path: String,
    pub sha256: String,
}

fn err(code: &str, message: impl Into<String>, retryable: bool) -> OutputError {
    let mut message: String = message.into();
    let (code, retryable) = if message.ends_with("database is locked") {
        message = "File Butler was busy with something else. It saves this by itself in a moment.".into();
        (BUSY, true)
    } else {
        (code, retryable)
    };
    if message.chars().count() > 400 {
        message = message.chars().take(399).collect::<String>() + "…";
    }
    OutputError {
        code: code.into(),
        message,
        retryable,
        taken: None,
    }
}

/// An I/O failure as an output error, with the receipt's code for it.
fn io_err(e: &io::Error, what: &str) -> OutputError {
    let code = match e.kind() {
        io::ErrorKind::StorageFull => "disk-full",
        io::ErrorKind::PermissionDenied => "access-denied",
        _ if e.raw_os_error() == Some(28) || e.raw_os_error() == Some(112) => "disk-full",
        _ => "other",
    };
    err(code, format!("{what}: {}", crate::txn::explain_io(e)), true)
}

/// Why a document wasn't saved into SHULL Science.
fn save_err(e: &crate::drive_save::SaveFail, rel: &str) -> OutputError {
    use crate::drive_save::SaveFail;
    match e {
        SaveFail::NotStarted(io) => io_err(io, "Couldn't save into SHULL Science"),
        SaveFail::Loading => err(
            "drive-folder-missing",
            "Google Drive is still loading SHULL Science, so nothing is saved yet. File Butler saves it by itself once it has.",
            true,
        ),
        SaveFail::Taken => err("name-taken", e.message(rel), true),
        SaveFail::CutOff(_) => err(CUT_OFF, e.message(rel), true),
        SaveFail::Changed => err("other", e.message(rel), true),
    }
}

/// A save into Google Drive that was cut off half way: File Butler finishes it by itself.
const CUT_OFF: &str = "cut-off";

/// Another part of File Butler was writing its records for longer than a save waits.
const BUSY: &str = "busy";

/// A failure reported as text by the shared filing code.
fn text_err(e: String) -> OutputError {
    let code = if e.starts_with("The disk is full") {
        "disk-full"
    } else if e.ends_with(crate::drive_save::FINISHES) {
        CUT_OFF
    } else {
        "other"
    };
    err(code, e, true)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptCopy {
    pub path: String,
    pub verified: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptDriveCopy {
    pub path: String,
    pub verified: bool,
    /// Always "in-drive-folder": File Butler can't see Drive for Desktop's upload (ADR-0023 §6).
    pub upload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptFiled {
    pub at: String,
    pub resource_id: String,
    pub revision_id: String,
    pub pc: ReceiptCopy,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shull_science: Option<ReceiptDriveCopy>,
}

/// What the File command did, for the app (and the Ready view, playbook B1).
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, rename = "JobFiling")]
#[serde(rename_all = "camelCase")]
pub struct Filing {
    pub job_id: String,
    /// filed | partly-filed | failed
    pub state: String,
    pub outputs: Vec<OutputFiling>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, rename = "JobOutputFiling")]
#[serde(rename_all = "camelCase")]
pub struct OutputFiling {
    pub line: String,
    pub file: Option<String>,
    /// missing | matched | filed | failed
    pub status: String,
    /// Absolute path of the library copy, once stored and verified.
    pub pc_path: Option<String>,
    pub pc_verified: bool,
    /// Absolute path of the SHULL Science copy, once written and verified.
    pub shull_science_path: Option<String>,
    pub shull_science_verified: bool,
    pub error: Option<OutputError>,
}

// ---------------------------------------------------------------------------------------------
// The Filed badge (playbook B1): what became of a library file that a job filed.

/// What the details panel shows for a library file a Content Factory job filed.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, rename = "FiledBadge")]
#[serde(rename_all = "camelCase")]
pub struct FiledBadge {
    pub job_id: String,
    /// When File Butler stored the library copy.
    pub filed_at: Option<String>,
    pub pc_verified: bool,
    pub shull_science_verified: bool,
    /// Where the SHULL Science copy is (absolute), once it's there.
    pub shull_science_path: Option<String>,
    /// in-drive-folder | uploading | uploaded | unknown. File Butler can only see that the file is
    /// in the Drive for Desktop folder (ADR-0023 §6), so it says "uploaded" only if a receipt does.
    pub upload: String,
    /// The job's state: filed | partly-filed | failed | filing
    pub job_state: String,
    pub error: Option<OutputError>,
}

/// The badge for the library file at `path` (library-relative), from the latest job that filed it.
pub fn filed_badge(
    db: &file_registry::ProfileDb,
    shull_science: Option<&Path>,
    path: &str,
) -> Result<Option<FiledBadge>, String> {
    type FiledBadgeRow = (
        String,
        Option<String>,
        bool,
        bool,
        Option<String>,
        Option<String>,
        String,
    );
    let row: Option<FiledBadgeRow> = db
        .conn
        .query_row(
            "SELECT f.job_id, f.filed_at, f.pc_verified, f.drive_verified, f.drive_path, f.error_json, j.state
             FROM generation_job_files f JOIN generation_jobs j ON j.job_id=f.job_id
             WHERE f.pc_path=?1 AND f.pc_verified=1
             ORDER BY f.filed_at DESC, f.id DESC LIMIT 1",
            [path],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((job_id, filed_at, pc, drive, drive_path, error, job_state)) = row else {
        return Ok(None);
    };
    Ok(Some(FiledBadge {
        job_id,
        filed_at,
        pc_verified: pc,
        shull_science_verified: drive,
        shull_science_path: drive_path
            .filter(|_| drive)
            .and_then(|d| {
                shull_science.map(|s| s.join(d.replace('/', std::path::MAIN_SEPARATOR_STR)))
            })
            .map(|p| p.to_string_lossy().to_string()),
        upload: "in-drive-folder".into(),
        job_state,
        error: error.and_then(|j| serde_json::from_str(&j).ok()),
    }))
}

// ---------------------------------------------------------------------------------------------
// The SHULL Science folder (Drive for Desktop), per profile.

/// The SHULL Science folder this profile files into, if set.
pub fn shull_science(db: &file_registry::ProfileDb) -> Option<String> {
    db.conn
        .query_row(
            "SELECT value_json FROM profile_settings WHERE key=?1",
            [SHULL_SCIENCE_KEY],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|j| serde_json::from_str(&j).ok())
}

pub fn set_shull_science(
    db: &file_registry::ProfileDb,
    path: Option<&str>,
) -> rusqlite::Result<()> {
    match path {
        Some(p) => db.conn.execute(
            "INSERT INTO profile_settings (key, value_json) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
            params![SHULL_SCIENCE_KEY, serde_json::to_string(p).unwrap()],
        ),
        None => db.conn.execute(
            "DELETE FROM profile_settings WHERE key=?1",
            [SHULL_SCIENCE_KEY],
        ),
    }
    .map(|_| ())
}

/// Is `dir` the real SHULL Science folder? It must exist and hold `_Brand` and the three course
/// folders (ADR-0023 §2). `Err` says what's wrong, in plain words.
pub fn check_shull_science(dir: &Path, pack: &RulePack) -> Result<(), String> {
    match shull_science_lacks(dir, pack)?.as_slice() {
        [] => Ok(()),
        missing => Err(format!(
            "{} doesn't look like SHULL Science: it has no {} folder.",
            dir.display(),
            missing.join(", ")
        )),
    }
}

/// Which of `_Brand` and the course folders SHULL Science doesn't have.
fn shull_science_lacks(dir: &Path, pack: &RulePack) -> Result<Vec<String>, String> {
    if !dir.is_dir() {
        return Err(format!(
            "The SHULL Science folder isn't there ({}). Is Google Drive for Desktop running and signed in?",
            dir.display()
        ));
    }
    let kids: Vec<String> = fs::read_dir(dir)
        .map_err(|e| {
            format!(
                "Can't read the SHULL Science folder: {}",
                crate::txn::explain_io(&e)
            )
        })?
        .flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    let mut courses: Vec<String> = pack.courses.values().map(|c| c.name.clone()).collect();
    courses.sort();
    let mut need: Vec<String> = vec!["_Brand".into()];
    need.extend(courses);
    Ok(need
        .into_iter()
        .filter(|n| !kids.iter().any(|k| k.eq_ignore_ascii_case(n)))
        .collect())
}

/// The SHULL Science folder filing uses: the one chosen in Settings, else one found automatically.
pub fn shull_science_in_use(db: &file_registry::ProfileDb, pack: &RulePack) -> Option<PathBuf> {
    shull_science(db)
        .map(PathBuf::from)
        .or_else(|| detect_shull_science(pack))
}

/// `SHULL Science` inside a Drive for Desktop folder on this computer, if one checks out.
pub fn detect_shull_science(pack: &RulePack) -> Option<PathBuf> {
    drive_provider::detect_drive_roots()
        .into_iter()
        .map(|r| r.join(SHULL_SCIENCE))
        .find(|p| check_shull_science(p, pack).is_ok())
}

// ---------------------------------------------------------------------------------------------
// Test-only power cuts.

#[cfg(test)]
thread_local! {
    pub(super) static CRASH_AT: std::cell::RefCell<Option<&'static str>> = const { std::cell::RefCell::new(None) };
}
#[cfg(test)]
pub(super) const CRASHED: &str = "power cut (test)";

/// In tests, stop dead at `point`, as a power cut would: no clean-up, no final receipt.
fn power_cut(point: &'static str) -> Result<(), String> {
    #[cfg(test)]
    {
        let hit = CRASH_AT.with(|c| {
            let mut c = c.borrow_mut();
            if *c == Some(point) {
                *c = None;
                true
            } else {
                false
            }
        });
        if hit {
            return Err(CRASHED.into());
        }
    }
    let _ = point;
    Ok(())
}

/// In tests, File Butler is killed at `point`: nothing after it runs, not even dealing with an error.
fn killed(point: &'static str) {
    #[cfg(test)]
    if CRASH_AT.with(|c| *c.borrow() == Some(point)) {
        CRASH_AT.with(|c| *c.borrow_mut() = None);
        std::panic::panic_any(CRASHED);
    }
    let _ = point;
}

// ---------------------------------------------------------------------------------------------
// One output line, as recorded.

#[derive(Debug, Clone)]
struct Row {
    line: String,
    status: String,
    file_name: Option<String>,
    sha256: Option<String>,
    resource_id: Option<String>,
    revision_id: Option<String>,
    pc_path: Option<String>,
    pc_sha256: Option<String>,
    pc_verified: bool,
    drive_path: Option<String>,
    drive_verified: bool,
    filed_at: Option<String>,
    error: Option<OutputError>,
}

fn rows(db: &file_registry::ProfileDb, job_id: &str) -> Result<Vec<Row>, String> {
    let mut st = db
        .conn
        .prepare(
            "SELECT line, status, file_name, sha256, resource_id, revision_id, pc_path, pc_sha256, pc_verified,
                    drive_path, drive_verified, filed_at, error_json
             FROM generation_job_files WHERE job_id=?1 AND line IS NOT NULL ORDER BY id",
        )
        .map_err(|e| e.to_string())?;
    let v = st
        .query_map([job_id], |r| {
            let ej: Option<String> = r.get(12)?;
            Ok(Row {
                line: r.get(0)?,
                status: r.get(1)?,
                file_name: r.get(2)?,
                sha256: r.get(3)?,
                resource_id: r.get(4)?,
                revision_id: r.get(5)?,
                pc_path: r.get(6)?,
                pc_sha256: r.get(7)?,
                pc_verified: r.get(8)?,
                drive_path: r.get(9)?,
                drive_verified: r.get(10)?,
                filed_at: r.get(11)?,
                error: ej.and_then(|j| serde_json::from_str(&j).ok()),
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(v)
}

fn save(db: &file_registry::ProfileDb, job_id: &str, r: &Row) -> Result<(), String> {
    db.conn
        .execute(
            "UPDATE generation_job_files SET status=?1, resource_id=?2, revision_id=?3, pc_path=?4, pc_sha256=?5, pc_verified=?6,
                drive_path=?7, drive_verified=?8, filed_at=?9, error_json=?10 WHERE job_id=?11 AND line=?12",
            params![
                r.status,
                r.resource_id,
                r.revision_id,
                r.pc_path,
                r.pc_sha256,
                r.pc_verified,
                r.drive_path,
                r.drive_verified,
                r.filed_at,
                r.error.as_ref().map(|e| serde_json::to_string(e).unwrap()),
                job_id,
                r.line
            ],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The job folder's sub-folder with the documents a revision started from (Content Factory puts them there).
const STARTED_FROM: &str = "current";

/// Lines being filed: every matched output. An optional output that wasn't made stays "missing".
fn to_file(r: &Row) -> bool {
    r.status != "missing" || r.pc_verified
}

// ---------------------------------------------------------------------------------------------

/// Jobs being filed right now in this process (by profile database and job ID): File twice at
/// once files once.
static RUNNING: Mutex<Option<HashSet<String>>> = Mutex::new(None);

struct Claim(String);
impl Claim {
    fn take(job_id: &str) -> Option<Claim> {
        let mut g = RUNNING.lock().unwrap_or_else(|p| p.into_inner());
        g.get_or_insert_with(HashSet::new)
            .insert(job_id.to_string())
            .then(|| Claim(job_id.to_string()))
    }
}
impl Drop for Claim {
    fn drop(&mut self) {
        let mut g = RUNNING.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(s) = g.as_mut() {
            s.remove(&self.0);
        }
    }
}

struct Job<'a> {
    progress: &'a dyn Fn([usize; 3]),
    ctx: &'a Ctx<'a>,
    pack: &'a RulePack,
    job_id: String,
    dir: PathBuf,
    ticket: Ticket,
    ticket_sha: String,
    /// The SHULL Science folder, checked; or why there's no Drive copy.
    drive: Result<Library, OutputError>,
    /// Older copies in SHULL Science that Matt said to replace (File request `replace`).
    replace: Vec<Replace>,
    /// The Save request this answers, if it was asked for with one.
    request_id: Option<String>,
}

/// File a job: the File button, and Try again. `shull_science` is the Drive for Desktop folder
/// (`None` when it isn't set up: the PC copies are still made, and the receipt says Drive is missing).
pub fn file_job(ctx: &Ctx, shull_science: Option<&Path>, job_id: &str) -> Result<Filing, String> {
    file_job_replacing(ctx, shull_science, job_id, Vec::new())
}

/// File a job, replacing the older SHULL Science copies Matt named: each only while it is still at
/// that path with exactly those bytes. Its bytes are kept in the document's history first.
pub fn file_job_replacing(
    ctx: &Ctx,
    shull_science: Option<&Path>,
    job_id: &str,
    replace: Vec<Replace>,
) -> Result<Filing, String> {
    file_job_observed(ctx, shull_science, job_id, replace, &|_| {})
}

/// Notify the caller only after a receipt was persisted. Counts are [outputs, PC, Drive folder].
pub fn file_job_observed(
    ctx: &Ctx,
    shull_science: Option<&Path>,
    job_id: &str,
    replace: Vec<Replace>,
    progress: &dyn Fn([usize; 3]),
) -> Result<Filing, String> {
    file_with_request(ctx, shull_science, job_id, replace, None, progress)
}

/// `request`: the Save request it answers, and when that was pressed.
pub(super) fn file_with_request(
    ctx: &Ctx,
    shull_science: Option<&Path>,
    job_id: &str,
    replace: Vec<Replace>,
    request: Option<(&str, &str)>,
    progress: &dyn Fn([usize; 3]),
) -> Result<Filing, String> {
    let pack = ctx
        .pack
        .ok_or("Fenix jobs are filed by a teaching profile; this one isn't.")?;
    let _claim = Claim::take(&format!("{}|{job_id}", ctx.db.path.display()))
        .ok_or("This job is already being saved.")?;
    let (folder, state, ticket_sha): (String, String, Option<String>) = ctx
        .db
        .conn
        .query_row(
            "SELECT folder, state, ticket_sha256 FROM generation_jobs WHERE job_id=?1",
            [job_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("File Butler hasn't read this job.")?;
    let dir = PathBuf::from(&folder);
    match state.as_str() {
        // Read it once more: the folder may have changed since it was found ready.
        "ready" => {
            let now = intake(ctx, &dir)?.map(|i| i.state);
            if now.as_deref() != Some("ready") {
                return Err(format!(
                    "This job isn't ready to save any more ({}).",
                    now.as_deref().unwrap_or("its folder is gone")
                ));
            }
            // Ready can still mean a newer attempt than the one act() saw.
            if let Some((_, press)) = request {
                super::request::check_time(ctx, job_id, press)?;
            }
        }
        // Try again, or finishing after a power cut.
        "filing" | "partly-filed" | "failed" => {}
        "filed" => return Err("This job is already saved.".into()),
        other => return Err(format!("This job isn't ready to save ({other}).")),
    }
    let ticket_sha = ticket_sha.ok_or("The job's ticket couldn't be read.")?;
    let bytes = fs::read(dir.join(TICKET)).map_err(|e| format!("Can't read {TICKET}: {e}"))?;
    if hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&bytes)) != ticket_sha {
        return Err(
            "The job's ticket changed after File Butler read it; nothing was saved.".into(),
        );
    }
    let ticket: Ticket = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    // A library that is SHULL Science in Google Drive (ADR-0029): there is one copy, and it is there.
    let one = ctx.lib.is_in_drive();
    let drive = match shull_science.filter(|_| !one).or(one.then(|| ctx.lib.root())) {
        Some(_) if one && !ctx.lib.reachable() => Err(err(
            "drive-folder-missing",
            "Google Drive isn't open on this PC, so nothing is saved yet. Open Google Drive and File Butler saves it by itself.",
            true,
        )),
        None => Err(err(
            "drive-folder-missing",
            "The SHULL Science folder isn't set up in File Butler's Settings.",
            true,
        )),
        Some(d) => check_shull_science(d, pack)
            .map_err(|m| {
                let m = match shull_science_lacks(d, pack) {
                    Ok(lacks) if one => format!(
                        "Google Drive doesn't show the {} folder in SHULL Science yet, so nothing is saved. File Butler saves it by itself once it does.",
                        lacks.join(", ")
                    ),
                    _ => m,
                };
                err("drive-folder-missing", m, true)
            })
            .and_then(|_| {
                Library::new(d)
                    .map(|l| {
                        l.with_courses(
                            pack.courses
                                .values()
                                .map(|c| (c.name.clone(), c.slug.clone())),
                        )
                    })
                    .map_err(|e| err("drive-folder-missing", e.to_string(), true))
            }),
    };
    let job = Job {
        progress,
        ctx,
        pack,
        job_id: job_id.to_string(),
        dir,
        ticket,
        ticket_sha,
        drive,
        replace,
        request_id: request.map(|(id, _)| id.to_string()),
    };
    job.run()
}

/// Is this job being filed right now?
pub(super) fn running(ctx: &Ctx, job_id: &str) -> bool {
    RUNNING
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .as_ref()
        .is_some_and(|s| s.contains(&format!("{}|{job_id}", ctx.db.path.display())))
}

/// Does this failure only wait, for Google Drive or for File Butler itself? It goes on by itself then.
fn waits(code: &str) -> bool {
    matches!(code, "drive-folder-missing" | CUT_OFF | BUSY)
}

/// Go on with the jobs nobody has to press anything for: a save that was interrupted (File Butler was
/// closed or updated, the power went) and, for a library in Google Drive, one that only waits for
/// Drive. Matt's go-ahead to replace a document goes with it. `due` says whether a job may be tried
/// again yet. Returns the jobs tried.
pub fn file_waiting(
    ctx: &Ctx,
    shull_science: impl Fn() -> Option<PathBuf>,
    mut due: impl FnMut(&str) -> bool,
) -> Vec<Filing> {
    let Some(pack) = ctx.pack else { return vec![] };
    let jobs: Vec<(String, String, Option<String>)> = ctx
        .db
        .conn
        .prepare(
            "SELECT j.job_id, j.state, (SELECT group_concat(COALESCE(json_extract(f.error_json,'$.code'),'')) FROM generation_job_files f
                                        WHERE f.job_id=j.job_id AND f.status='failed')
             FROM generation_jobs j WHERE j.state IN ('filing','failed','partly-filed') ORDER BY j.updated_at",
        )
        .and_then(|mut q| q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect())
        .unwrap_or_default();
    let (cut_off, waiting): (Vec<_>, Vec<_>) = jobs
        .into_iter()
        .filter(|(id, _, _)| !running(ctx, id))
        .filter(|(_, state, codes)| {
            state == "filing"
                || ctx.lib.is_in_drive()
                    && codes.as_deref().is_some_and(|c| c.split(',').all(waits))
        })
        .partition(|(_, state, _)| state == "filing");
    // Only when it can work: Drive is open, its folders have loaded, and it takes what was cut off.
    let ready = !waiting.is_empty()
        && ctx.lib.reachable()
        && check_shull_science(ctx.lib.root(), pack).is_ok()
        && {
            crate::drive_save::finish(ctx.db, ctx.lib);
            crate::drive_save::waiting_all(ctx.db).is_empty()
        };
    cut_off
        .iter()
        .chain(waiting.iter().filter(|_| ready))
        .filter(|(id, _, _)| due(id))
        .filter_map(|(id, _, _)| {
            let replace = super::request::approved(ctx, id);
            file_with_request(ctx, shull_science().as_deref(), id, replace, None, &|_| {}).ok()
        })
        .collect()
}

impl Filing {
    /// Nothing for Matt to do: it's filed, or File Butler goes on with it by itself.
    pub fn settled(&self) -> bool {
        self.outputs.iter().filter_map(|o| o.error.as_ref()).all(|e| waits(&e.code))
    }
}

impl Job<'_> {
    fn revs(&self) -> Revs<'_> {
        Revs {
            db: self.ctx.db,
            lib: self.ctx.lib,
            pack: Some(self.pack),
            release: self.ctx.release,
        }
    }

    fn run(&self) -> Result<Filing, String> {
        let db = self.ctx.db;
        killed("before it saves");
        // The press is answered in the same step as saving begins: killed before it, the next start finds
        // the request unanswered; after it, a save to go on with.
        db.conn
            .execute(
                "UPDATE generation_jobs SET state='filing', updated_at=?1, file_request_id=COALESCE(?3, file_request_id),
                    file_request_problem=CASE WHEN ?3 IS NULL THEN file_request_problem END,
                    file_request_state=CASE WHEN ?3 IS NULL THEN file_request_state END WHERE job_id=?2",
                params![now(), self.job_id, self.request_id],
            )
            .map_err(|e| e.to_string())?;
        killed("as it starts to save");
        let mut all = rows(db, &self.job_id)?;
        for r in all.iter_mut().filter(|r| to_file(r) && r.status != "filed") {
            r.status = "filing".into();
            r.error = None;
            save(db, &self.job_id, r)?;
        }
        self.receipt("filing", &all)?;

        for res in &self.ticket.resources {
            // Each document changed since the job started from it is saved over only when Matt says so,
            // and until then nothing else of it is saved either.
            let changed = self.changed_since(res, &all)?;
            let asked = changed.iter().any(|(line, t)| !self.approved(line, t));
            // The resource the line's outputs belong to: the existing one, or the one its first
            // output created on an earlier try.
            let mut resource_id: Option<String> = match res.intent.as_str() {
                "revision" | "variant" => res.existing.as_ref().map(|e| e.resource_id.clone()),
                _ => all
                    .iter()
                    .filter(|r| r.line.starts_with(&format!("{}.", res.line)))
                    .find_map(|r| r.resource_id.clone()),
            };
            for o in &res.outputs {
                let Some(i) = all.iter().position(|r| r.line == o.line) else {
                    continue;
                };
                if !to_file(&all[i]) || all[i].status == "filed" {
                    continue;
                }
                let mut row = all[i].clone();
                let stop = match changed.get(&o.line) {
                    Some(there) if !self.approved(&o.line, there) => Some(OutputError {
                        taken: Some(there.clone()),
                        ..err(
                            "revision-conflict",
                            "This document was changed after this job started from it, so nothing was saved over it. Replace it, and the changed version is kept as an earlier one. Or start a new revision from it as it is now.",
                            true,
                        )
                    }),
                    None if asked => Some(err(
                        "revision-conflict",
                        "Not saved yet: another file of this document was changed after this job started.",
                        true,
                    )),
                    _ => None,
                };
                if let Some(e) = stop {
                    row.status = "failed".into();
                    row.error = Some(e);
                } else {
                    self.file_output(res, o, &mut row, &mut resource_id)?;
                }
                save(db, &self.job_id, &row)?;
                all[i] = row;
                self.receipt("filing", &all)?;
            }
        }

        let filing: Vec<&Row> = all.iter().filter(|r| to_file(r)).collect();
        let state = if !filing.is_empty() && filing.iter().all(|r| r.status == "filed") {
            "filed"
        } else if filing.iter().any(|r| r.pc_verified) {
            "partly-filed"
        } else {
            "failed"
        };
        let problems: Vec<Problem> = filing
            .iter()
            .filter_map(|r| {
                r.error.as_ref().map(|e| {
                    problem(
                        receipt_code(&e.code),
                        Some(&r.line),
                        r.file_name.as_deref(),
                        e.message.clone(),
                    )
                })
            })
            .collect();
        // The receipt first: a save File Butler has done with is never looked at again, so Fenix has to know by then.
        self.receipt(state, &all)?;
        killed("as it finishes");
        db.conn
            .execute(
                "UPDATE generation_jobs SET state=?1, problems_json=?2, updated_at=?3 WHERE job_id=?4",
                params![
                    state,
                    serde_json::to_string(&problems).unwrap(),
                    now(),
                    self.job_id
                ],
            )
            .map_err(|e| e.to_string())?;
        let n = filing.len();
        let msg = match state {
            "filed" => format!(
                "Saved Fenix job {}: {n} document{} {}",
                short(&self.job_id),
                if n == 1 { "" } else { "s" },
                if self.ctx.lib.is_in_drive() {
                    "in SHULL Science"
                } else {
                    "on this PC and in SHULL Science"
                }
            ),
            _ => format!(
                "Fenix job {} {}: {}",
                short(&self.job_id),
                if state == "failed" {
                    "couldn't be saved"
                } else {
                    "is partly saved"
                },
                problems.first().map(|p| p.message.as_str()).unwrap_or("")
            ),
        };
        let _ = db.log_activity(&format!("job.{state}"), &msg, Some(&self.job_id));
        if let Some(outbox) = self.dir.parent() {
            if let Err(e) = write_library_index(self.ctx, outbox) {
                let _ = db.log_activity(
                    "job.warning",
                    &format!("Couldn't update {LIBRARY_INDEX}: {e}"),
                    None,
                );
            }
        }
        Ok(Filing {
            job_id: self.job_id.clone(),
            state: state.into(),
            outputs: all.iter().map(|r| self.outcome(r)).collect(),
        })
    }

    fn outcome(&self, r: &Row) -> OutputFiling {
        OutputFiling {
            line: r.line.clone(),
            file: r.file_name.clone(),
            status: r.status.clone(),
            pc_path: r
                .pc_path
                .as_ref()
                .filter(|_| r.pc_verified)
                .and_then(|p| self.ctx.lib.resolve(p).ok())
                .map(|p| p.to_string_lossy().to_string()),
            pc_verified: r.pc_verified,
            shull_science_path: r
                .drive_path
                .as_ref()
                .filter(|_| r.drive_verified)
                .and_then(|p| self.drive.as_ref().ok()?.resolve(p).ok())
                .map(|p| p.to_string_lossy().to_string()),
            shull_science_verified: r.drive_verified,
            error: r.error.clone(),
        }
    }

    /// The documents a revision would go over that aren't the ones it started from any more, by ticket
    /// line: edited since, in Word or on the other PC. Noticed here, before anything is written over them.
    /// What this job saved itself doesn't count.
    fn changed_since(
        &self,
        res: &TicketResource,
        all: &[Row],
    ) -> Result<HashMap<String, Taken>, String> {
        let mut changed = HashMap::new();
        let Some(from) = res.existing.as_ref().filter(|_| res.intent == "revision") else {
            return Ok(changed);
        };
        for o in &res.outputs {
            let Some(row) = all
                .iter()
                .find(|r| r.line == o.line && to_file(r) && r.revision_id.is_none())
            else {
                continue;
            };
            // Which document it is, and one that can't be read, are for the save itself to explain.
            let Ok(Some(file)) = self.revision_target(&from.resource_id, o) else {
                continue;
            };
            let Ok(Some(f)) = resources::up_to_date(&self.revs(), &file) else {
                continue;
            };
            let Some(head) = &f.head else { continue };
            let gone = !self.ctx.lib.resolve(&f.current_path).is_ok_and(|p| p.is_file());
            if gone
                || head.id == from.revision_id
                || row.sha256.as_deref().is_some_and(|sha| self.holds(&f, sha))
                || !self.moved_on(&f, head, &from.revision_id, &o.expected_name)?
            {
                continue;
            }
            changed.insert(
                o.line.clone(),
                Taken {
                    path: self.approval_path(&f.current_path),
                    sha256: head.sha.clone(),
                },
            );
        }
        Ok(changed)
    }

    /// Is this document's current version a later one than the job started from? The job folder keeps the
    /// copies it started from (`current/`), so those are compared.
    fn moved_on(
        &self,
        f: &resources::FileRow,
        head: &resources::RevRow,
        started_from: &str,
        name: &str,
    ) -> Result<bool, String> {
        let copies = self.dir.join(STARTED_FROM);
        let copy = sha256_file(&copies.join(name)).ok();
        if copy.as_ref() == Some(&head.sha) {
            return Ok(false);
        }
        let mut q = self
            .ctx
            .db
            .conn
            .prepare("SELECT id, sha256, observed_at FROM revisions WHERE resource_file_id=?1")
            .map_err(|e| e.to_string())?;
        let known: Vec<(String, String, String)> = q
            .query_map([&f.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .and_then(|v| v.collect())
            .map_err(|e| e.to_string())?;
        // It started from an earlier version of this document.
        if known
            .iter()
            .any(|(id, sha, _)| id == started_from || copy.as_ref() == Some(sha))
        {
            return Ok(true);
        }
        // The document wasn't there when the job started, or its copy was altered: is the version there
        // now from after that?
        let time = |s: &str| chrono::DateTime::parse_from_rfc3339(s).ok();
        let seen = known.iter().find(|(id, _, _)| *id == head.id);
        Ok(copies.is_dir()
            && seen
                .and_then(|(_, _, at)| time(at))
                .zip(time(&self.ticket.created_at))
                .is_some_and(|(at, made)| at > made))
    }

    /// A document as a Save request names it: Drive paths as they are, PC paths with `pc:` (a colon is
    /// illegal in a Windows file name, so the two can't be mixed up).
    fn approval_path(&self, rel: &str) -> String {
        if self.ctx.lib.is_in_drive() {
            rel.to_string()
        } else {
            format!("pc:{rel}")
        }
    }

    /// Did Matt say to replace exactly this document, as it is now?
    fn approved(&self, line: &str, there: &Taken) -> bool {
        self.replace
            .iter()
            .any(|r| r.line == line && r.path == there.path && r.sha256 == there.sha256)
    }

    /// File one output: the PC copy (unless an earlier try stored it), then the Drive copy. A library
    /// in Google Drive has one copy, so there it is saved once.
    fn file_output(
        &self,
        res: &TicketResource,
        o: &TicketOutput,
        row: &mut Row,
        resource_id: &mut Option<String>,
    ) -> Result<(), String> {
        row.error = None;
        let one = self.ctx.lib.is_in_drive();
        if one {
            if let Err(e) = &self.drive {
                row.status = "failed".into();
                row.error = Some(e.clone());
                return Ok(());
            }
            // On this PC only, from before the library was SHULL Science: save it there now.
            row.pc_verified &= row.drive_verified;
        }
        if !row.pc_verified {
            match self.file_pc(res, o, row, resource_id) {
                Ok(()) => {}
                Err(e) => {
                    row.status = "failed".into();
                    row.error = Some(e);
                    return Ok(());
                }
            }
            save(self.ctx.db, &self.job_id, row)?;
            // The receipt says "on this PC" as soon as it's true.
            self.receipt("filing", &rows(self.ctx.db, &self.job_id)?)?;
        }
        power_cut("after-pc")?;
        if one {
            row.drive_path = row.pc_path.clone();
            row.drive_verified = true;
        }
        if !row.drive_verified {
            match self.file_drive(o, row) {
                Ok(()) => {}
                Err(e) if e.code == "crash" => return Err(e.message),
                Err(e) => {
                    row.status = "failed".into();
                    row.error = Some(e);
                    return Ok(());
                }
            }
        }
        row.status = "filed".into();
        Ok(())
    }

    // -----------------------------------------------------------------------------------------
    // The PC copy

    fn identity(&self, rel: &str) -> Identity {
        resources::identity(Some(self.pack), rel, Some(&self.ticket.course))
    }

    /// Where the ticket line goes: its WorkWork classification, from the ticket (already checked
    /// against DECISIONS.md and NAMING.md at intake), routed by `file_registry::routing`.
    fn classification(&self, res: &TicketResource, o: &TicketOutput) -> classify::Classification {
        let t = &self.ticket;
        let mut c = classify(
            &FileFacts {
                file_name: o.expected_name.clone(),
                folder_course_hint: Some(t.course.clone()),
                ..Default::default()
            },
            self.pack,
            self.ctx.thresholds,
        );
        c.course = Some(t.course.clone());
        c.doc_type = Some(t.doc_type.clone());
        c.scope = Some(res.scope.clone());
        c.unit = t.unit;
        c.section = (res.sections.len() == 1).then(|| res.sections[0].clone());
        c.key = o.role == "key";
        c.version = o.version.clone();
        c
    }

    /// The folder for a line, in the PC library or SHULL Science: an exam goes to
    /// `[Course]/Exams/<year> Midterm|Final/` (SHULL-CHG-0166), anything else by its classification.
    fn route(
        &self,
        lib: &file_registry::Library,
        res: &TicketResource,
        o: &TicketOutput,
        name: &str,
    ) -> Route {
        match &self.ticket.exam {
            Some(x) => routing::route_exam(
                lib,
                self.pack,
                &self.ticket.course,
                &x.scope,
                &x.school_year,
                name,
            ),
            None => routing::route(lib, self.pack, &self.classification(res, o), name),
        }
    }

    fn file_pc(
        &self,
        res: &TicketResource,
        o: &TicketOutput,
        row: &mut Row,
        resource_id: &mut Option<String>,
    ) -> Result<(), OutputError> {
        let db = self.ctx.db;
        let name = row
            .file_name
            .clone()
            .ok_or_else(|| err("missing-output", "This output wasn't made.", false))?;
        let sha = row.sha256.clone().unwrap_or_default();
        let src = self.dir.join(&name);
        // The job's document must still be what intake matched.
        match sha256_file(&src) {
            Ok(h) if h == sha => {}
            Ok(_) => {
                return Err(err(
                    "unreadable-file",
                    format!("{name} changed in the job folder after it was checked, so it wasn't saved."),
                    false,
                ))
            }
            Err(e) => {
                return Err(err(
                    "unreadable-file",
                    format!("{name} can't be read: {e}"),
                    true,
                ))
            }
        }

        let one = self.ctx.lib.is_in_drive();
        if one {
            crate::drive_save::finish(db, self.ctx.lib); // a save that was cut off on an earlier try
        }

        if res.intent == "revision" {
            let rid = res
                .existing
                .as_ref()
                .map(|e| e.resource_id.clone())
                .unwrap_or_default();
            if let Some(file_id) = self.revision_target(&rid, o)? {
                return self.revise(&file_id, &src, &sha, o, row);
            }
            // The resource has no file of this variant and format yet (a key added in a revision):
            // it joins the resource as a new one.
            *resource_id = Some(rid);
        }
        // variant and revision: the existing resource. new and companion: the one the line's first
        // output made (none yet for the first).
        let attach = resource_id.clone();

        let route = self.route(self.ctx.lib, res, o, &o.expected_name);
        let p = match route {
            Route::Place(p) => p,
            Route::Stop { reason } => return Err(err("layout-stop", reason, true)),
        };
        let folder = self
            .ctx
            .lib
            .resolve(&p.folder)
            .map_err(|e| err("other", e.to_string(), false))?;
        let dst = folder.join(&o.expected_name);
        let rel = index::rel_path(self.ctx.lib, &dst);
        let id = self.identity(&rel);
        if let Some(a) = &attach {
            // An existing resource can't take a second file of the same variant and format.
            if let Some(v) =
                resources::variant_id(db, a, &id).map_err(|e| err("other", e.to_string(), false))?
            {
                if let Some(f) = resources::file_in_variant(db, &v, &id)
                    .map_err(|e| err("other", e.to_string(), false))?
                {
                    let existing = resources::file_by_id(db, &f)
                        .map_err(|e| err("other", e.to_string(), false))?;
                    if !matches!(existing, Some(x) if x.current_path == rel) {
                        return Err(err(
                            "name-taken",
                            format!(
                                "{} already has a {} file of this kind; nothing was replaced.",
                                self.title(a),
                                id.extension.to_uppercase()
                            ),
                            false,
                        ));
                    }
                }
            }
        }

        if !one {
            // In Google Drive the save itself makes it.
            fs::create_dir_all(&folder).map_err(|e| io_err(&e, "Can't make the folder"))?;
        }

        let mut tracked =
            resources::file_by_path(db, &rel).map_err(|e| err("other", e.to_string(), false))?;
        if let (true, Some(f)) = (one, &tracked) {
            // Moved on the other PC: it isn't at this name any more, and stays where it is.
            tracked = resources::up_to_date(&self.revs(), &f.id)
                .map_err(text_err)?
                .filter(|f| f.current_path == rel);
        }
        let mut saved = None;
        if dst
            .try_exists()
            .map_err(|e| io_err(&e, "Can't check the library copy"))?
        {
            if !fs::symlink_metadata(&dst)
                .map_err(|e| io_err(&e, "Can't check the library copy"))?
                .is_file()
            {
                return Err(err(
                    "other",
                    "Only regular library files can be replaced.",
                    false,
                ));
            }
            let cur = sha256_file(&dst).map_err(|e| err("unreadable-file", e.to_string(), true))?;
            if let Some(f) = &tracked {
                if self.holds(f, &sha) && f.head.as_ref().is_some_and(|h| h.sha == cur) {
                    return self.record_pc(
                        row,
                        &f.resource_id,
                        f.head.as_ref().map(|h| h.id.clone()),
                        &rel,
                        res,
                        resource_id,
                    );
                }
            }
            if tracked.is_some() || cur != sha {
                let there = Taken {
                    path: self.approval_path(&rel),
                    sha256: cur.clone(),
                };
                if !self.approved(&o.line, &there) {
                    let mut e = err("name-taken", if one {
                        format!("SHULL Science/{rel} is already there. Replace it, and the one there now is kept as an earlier version.")
                    } else {
                        format!("On this PC, {rel} already exists. Replace it to keep the previous copy in version history.")
                    }, true);
                    e.taken = Some(there);
                    return Err(e);
                }
                let revs = self.revs();
                if tracked.is_none() {
                    resources::register(&revs, &rel, &cur, &id, attach.as_deref(), false, false)
                        .map_err(text_err)?;
                }
                let f = resources::file_by_path(db, &rel)
                    .map_err(|e| err("other", e.to_string(), false))?
                    .ok_or_else(|| err("other", "Cannot keep the older library copy.", true))?;
                let rev = resources::replace_pc(&revs, &f.id, &rel, &cur, &src, &sha)
                    .map_err(text_err)?;
                return self.record_pc(row, &f.resource_id, Some(rev), &rel, res, resource_id);
            }
        } else if let (true, Some(f)) = (one, &tracked) {
            // Taken out of SHULL Science earlier and made again now: it goes back in its place.
            let rev = resources::apply(&self.revs(), &f.id, &src, &sha, Provenance::Generated, false)
                .map_err(text_err)?;
            return self.record_pc(row, &f.resource_id, Some(rev), &rel, res, resource_id);
        } else if one {
            saved = Some(
                crate::drive_save::save(db, self.ctx.lib, &rel, &src, &sha, None)
                    .map_err(|e| save_err(&e, &rel))?,
            );
        } else if tracked.is_some() {
            return Err(err(
                "other",
                "The tracked library copy is missing. Check its location and try again.",
                true,
            ));
        } else {
            copy_no_clobber(&src, &dst, &sha).map_err(|e| match e {
                CopyFail::Taken => err(
                    "name-taken",
                    format!("{rel} appeared while filing; nothing was replaced."),
                    true,
                ),
                CopyFail::Io(e) => io_err(&e, "Couldn't copy it into the library"),
                CopyFail::Mismatch => err(
                    "other",
                    "The library copy didn't match the job's document.",
                    true,
                ),
            })?;
        }
        let stamp = resources::stamping_enabled(db);
        let reg = resources::register(
            &self.revs(),
            &rel,
            &sha,
            &id,
            attach.as_deref(),
            stamp,
            false,
        )
        .map_err(text_err)?;
        if let Some(s) = saved {
            s.done();
            let _ = index::add(db, self.ctx.lib, &rel);
        }
        self.record_pc(
            row,
            &reg.resource_id,
            Some(reg.revision_id),
            &rel,
            res,
            resource_id,
        )
    }

    /// Whether library file `f` already holds this job document (an earlier try filed it).
    fn holds(&self, f: &resources::FileRow, sha: &str) -> bool {
        let Some(h) = &f.head else { return false };
        if h.sha == sha {
            return true;
        }
        // Stamped on filing: the job document's hash points at the revision made from it.
        self.ctx
            .db
            .conn
            .query_row(
                "SELECT first_revision_id FROM file_hashes WHERE sha256=?1",
                [sha],
                |r| r.get::<_, Option<String>>(0),
            )
            .ok()
            .flatten()
            .is_some_and(|rid| rid == h.id)
    }

    fn title(&self, resource_id: &str) -> String {
        self.ctx
            .db
            .conn
            .query_row(
                "SELECT title FROM resources WHERE id=?1",
                [resource_id],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| "That document".into())
    }

    /// The existing file a revision output replaces: same variant and format in the resource.
    fn revision_target(
        &self,
        resource_id: &str,
        o: &TicketOutput,
    ) -> Result<Option<String>, OutputError> {
        let id = self.identity(&o.expected_name);
        let db = self.ctx.db;
        if let Some(v) = resources::variant_id(db, resource_id, &id)
            .map_err(|e| err("other", e.to_string(), false))?
        {
            if let Some(f) = resources::file_in_variant(db, &v, &id)
                .map_err(|e| err("other", e.to_string(), false))?
            {
                return Ok(Some(f));
            }
        }
        // The short title (part of the variant's name) may have changed since: fall back to the one
        // file with the same key, version and format.
        let mut st = db
            .conn
            .prepare(
                "SELECT f.id FROM resource_files f JOIN variants v ON v.id=f.variant_id
                 WHERE v.resource_id=?1 AND v.is_key=?2 AND v.version_letter=?3 AND f.extension=?4",
            )
            .map_err(|e| err("other", e.to_string(), false))?;
        let found: Vec<String> = st
            .query_map(
                params![resource_id, id.is_key as i64, id.version, id.extension],
                |r| r.get(0),
            )
            .map_err(|e| err("other", e.to_string(), false))?
            .flatten()
            .collect();
        match found.len() {
            0 => Ok(None),
            1 => Ok(Some(found[0].clone())),
            n => Err(err(
                "revision-conflict",
                format!("{} has {n} files this could be a new version of; File Butler won't guess which.", self.title(resource_id)),
                false,
            )),
        }
    }

    /// A new revision of an existing library file. `resources::apply` stores the bytes being
    /// replaced (verified) before it replaces the current file.
    fn revise(
        &self,
        file_id: &str,
        src: &Path,
        sha: &str,
        o: &TicketOutput,
        row: &mut Row,
    ) -> Result<(), OutputError> {
        let db = self.ctx.db;
        let f = resources::up_to_date(&self.revs(), file_id)
            .map_err(text_err)?
            .ok_or_else(|| {
                err(
                    "resource-not-found",
                    "That document is no longer in the library.",
                    false,
                )
            })?;
        // An earlier try may have stored it already (a power cut before it was recorded here).
        let rev_id = match self.origin_of(&o.line).filter(|_| self.holds(&f, sha)) {
            Some(r) => r,
            None if self.holds(&f, sha) => {
                f.head.as_ref().map(|h| h.id.clone()).unwrap_or_default()
            }
            None => {
                let there = Taken {
                    path: self.approval_path(&f.current_path),
                    sha256: f.head.as_ref().map(|h| h.sha.clone()).unwrap_or_default(),
                };
                if self.approved(&o.line, &there) {
                    resources::replace_pc(
                        &self.revs(),
                        file_id,
                        &f.current_path,
                        &there.sha256,
                        src,
                        sha,
                    )
                } else {
                    resources::apply(
                        &self.revs(),
                        file_id,
                        src,
                        sha,
                        Provenance::Generated,
                        resources::stamping_enabled(db),
                    )
                }
                .map_err(text_err)?
            }
        };
        let f = resources::file_by_id(db, file_id)
            .map_err(|e| err("other", e.to_string(), false))?
            .ok_or_else(|| {
                err(
                    "resource-not-found",
                    "That document is no longer in the library.",
                    false,
                )
            })?;
        let rel = f.current_path.clone();
        self.verify_pc(row, &f.resource_id, &rel, &rev_id)?;
        self.note_origin(&rev_id, &o.line);
        Ok(())
    }

    fn origin_of(&self, line: &str) -> Option<String> {
        self.ctx
            .db
            .conn
            .query_row(
                "SELECT revision_id FROM revision_origins WHERE job_id=?1 AND line=?2",
                params![self.job_id, line],
                |r| r.get(0),
            )
            .ok()
    }

    fn note_origin(&self, rev_id: &str, line: &str) {
        let _ = self.ctx.db.conn.execute(
            "INSERT OR IGNORE INTO revision_origins (revision_id, job_id, line, workwork_commit) VALUES (?1,?2,?3,?4)",
            params![rev_id, self.job_id, line, self.ticket.workwork.commit],
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn record_pc(
        &self,
        row: &mut Row,
        resource: &str,
        rev_id: Option<String>,
        rel: &str,
        res: &TicketResource,
        resource_id: &mut Option<String>,
    ) -> Result<(), OutputError> {
        let rev_id =
            rev_id.ok_or_else(|| err("other", "The library copy has no version yet.", true))?;
        if resource_id.is_none() && res.intent == "companion" {
            if let Some(e) = &res.existing {
                let _ = self.ctx.db.conn.execute(
                    "INSERT OR IGNORE INTO resource_relationships (id, from_resource_id, to_resource_id, kind) VALUES (?1,?2,?3,'companion-of')",
                    params![ulid::Ulid::new().to_string(), resource, e.resource_id],
                );
            }
        }
        *resource_id = Some(resource.to_string());
        self.verify_pc(row, resource, rel, &rev_id)?;
        self.note_origin(&rev_id, &row.line);
        Ok(())
    }

    /// Read the library copy back and compare it with the stored revision's fingerprint.
    fn verify_pc(
        &self,
        row: &mut Row,
        resource: &str,
        rel: &str,
        rev_id: &str,
    ) -> Result<(), OutputError> {
        let want: String = self
            .ctx
            .db
            .conn
            .query_row("SELECT sha256 FROM revisions WHERE id=?1", [rev_id], |r| {
                r.get(0)
            })
            .map_err(|e| err("other", e.to_string(), true))?;
        let abs = self
            .ctx
            .lib
            .resolve(rel)
            .map_err(|e| err("other", e.to_string(), false))?;
        let got = sha256_file(&abs).map_err(|e| err("unreadable-file", e.to_string(), true))?;
        if got != want {
            return Err(err(
                "other",
                format!("The library copy of {rel} didn't match when read back."),
                true,
            ));
        }
        row.resource_id = Some(resource.to_string());
        row.revision_id = Some(rev_id.to_string());
        row.pc_path = Some(rel.to_string());
        row.pc_sha256 = Some(got);
        row.pc_verified = true;
        row.filed_at.get_or_insert_with(now);
        Ok(())
    }

    // -----------------------------------------------------------------------------------------
    // The SHULL Science copy

    /// Keep an older SHULL Science copy's bytes in the document's history, then move it to the
    /// Recycle Bin (Drive for Desktop sends it to Drive's trash), so its name is free for the new
    /// version. Only ever for a file Matt named, still at that path with exactly those bytes.
    fn replace_older(
        &self,
        drive_rel: &str,
        dst: &Path,
        cur: &str,
        file_id: Option<&str>,
    ) -> Result<(), OutputError> {
        let fid = file_id.ok_or_else(|| {
            err("other", format!("SHULL Science/{drive_rel} wasn't replaced: the library copy isn't tracked yet, so the older version couldn't be kept first."), true)
        })?;
        let _ = self.ctx.db.log_activity(
            "drive.replace-older",
            &format!("Keeping the older SHULL Science/{drive_rel} in the document's history, then moving it to the Recycle Bin, as asked (Fenix job {})", short(&self.job_id)),
            Some(&self.job_id),
        );
        resources::keep_as_history(&self.revs(), fid, dst, cur).map_err(|e| {
            err("other", format!("SHULL Science/{drive_rel} wasn't replaced: its older version couldn't be kept first ({e})."), true)
        })?;
        if dst.exists() {
            return Err(err(
                "access-denied",
                format!("The older SHULL Science/{drive_rel} is kept in the document's history, but it couldn't be moved to the Recycle Bin. Close it if it's open, then Try again."),
                true,
            ));
        }
        Ok(())
    }

    fn file_drive(&self, o: &TicketOutput, row: &mut Row) -> Result<(), OutputError> {
        let dl = self.drive.as_ref().map_err(|e| e.clone())?;
        let db = self.ctx.db;
        let rel_pc = row.pc_path.clone().unwrap_or_default();
        let src = self
            .ctx
            .lib
            .resolve(&rel_pc)
            .map_err(|e| err("other", e.to_string(), false))?;
        let sha = row.pc_sha256.clone().unwrap_or_default();
        let file_id = resources::file_by_path(db, &rel_pc)
            .ok()
            .flatten()
            .map(|f| f.id);

        // A document File Butler has put in SHULL Science before keeps its place (and its Drive
        // file): a revision replaces that copy. Otherwise WorkWork's layout, in the Drive tree.
        let earlier: Option<String> = file_id.as_ref().and_then(|fid| {
            db.conn
                .query_row(
                    "SELECT path FROM shull_science_copies WHERE resource_file_id=?1 ORDER BY written_at DESC LIMIT 1",
                    [fid],
                    |r| r.get(0),
                )
                .ok()
        });
        let drive_rel = match earlier.or_else(|| row.drive_path.clone()) {
            Some(p) => p,
            None => {
                let res = self
                    .ticket
                    .resources
                    .iter()
                    .find(|r| r.outputs.iter().any(|x| x.line == o.line))
                    .ok_or_else(|| err("other", "line not on the ticket", false))?;
                let name = rel_pc
                    .rsplit('/')
                    .next()
                    .unwrap_or(&o.expected_name)
                    .to_string();
                let p = match self.route(dl, res, o, &name) {
                    Route::Place(p) => p,
                    Route::Stop { reason } => {
                        return Err(err(
                            "layout-stop",
                            format!("Not copied to SHULL Science: {reason}"),
                            true,
                        ))
                    }
                };
                for c in &p.create {
                    let abs = dl
                        .resolve(c)
                        .map_err(|e| err("other", e.to_string(), false))?;
                    if !abs.exists() {
                        let _ = db.log_activity(
                            "drive.folder",
                            &format!(
                                "Making the folder SHULL Science/{c} (Fenix job {})",
                                short(&self.job_id)
                            ),
                            Some(&self.job_id),
                        );
                        crate::drive_save::make_folder(dl, &abs).map_err(|e| match e {
                            crate::drive_save::SaveFail::NotStarted(io) => {
                                io_err(&io, "Can't make the SHULL Science folder")
                            }
                            e => err("drive-folder-missing", e.message(c), true),
                        })?;
                    }
                }
                if p.folder.is_empty() {
                    name
                } else {
                    format!("{}/{name}", p.folder)
                }
            }
        };
        row.drive_path = Some(drive_rel.clone());
        let dst = dl
            .resolve(&drive_rel)
            .map_err(|e| err("other", e.to_string(), false))?;
        let entry: Option<(String, Option<String>, String)> = db
            .conn
            .query_row(
                "SELECT sha256, previous_sha256, state FROM shull_science_copies WHERE path=?1",
                [&drive_rel],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| err("other", e.to_string(), true))?;

        let record = |state: &str, previous: Option<&str>| -> Result<(), OutputError> {
            db.conn
                .execute(
                    "INSERT INTO shull_science_copies (path, resource_file_id, revision_id, sha256, previous_sha256, state, job_id, written_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
                     ON CONFLICT(path) DO UPDATE SET resource_file_id=excluded.resource_file_id, revision_id=excluded.revision_id,
                        sha256=excluded.sha256, previous_sha256=excluded.previous_sha256, state=excluded.state,
                        job_id=excluded.job_id, written_at=excluded.written_at",
                    params![drive_rel, file_id, row.revision_id, sha, previous, state, self.job_id, now()],
                )
                .map(|_| ())
                .map_err(|e| err("other", e.to_string(), true))
        };

        // Put the record back as it was before a write that never started.
        let forget = |before: &Option<(String, Option<String>, String)>| {
            let _ = match before {
                None => db.conn.execute("DELETE FROM shull_science_copies WHERE path=?1", [&drive_rel]),
                Some((s, p, st)) => db.conn.execute(
                    "UPDATE shull_science_copies SET sha256=?1, previous_sha256=?2, state=?3 WHERE path=?4",
                    params![s, p, st, drive_rel],
                ),
            };
        };

        let mut fresh = !dst.exists();
        if !fresh {
            let cur = sha256_file(&dst).map_err(|e| err("unreadable-file", e.to_string(), true))?;
            if cur != sha {
                // Replace only File Butler's own copy: the exact bytes it wrote last, or a write of
                // its own that was cut off. A cut-off write is recognised by its bytes (still the old
                // version, or the start of these bytes), never by the pending record alone: a file
                // someone else put there after a failed try is theirs.
                let ours = match &entry {
                    Some((s, _, st)) if st == "done" => *s == cur,
                    Some((s, prev, _)) => {
                        prev.as_deref() == Some(cur.as_str())
                            || (*s == sha && cut_off_copy(&dst, &src))
                    }
                    None => false,
                };
                let asked = self
                    .replace
                    .iter()
                    .any(|r| r.line == o.line && r.path == drive_rel && r.sha256 == cur);
                if !ours && asked {
                    // Matt said to replace exactly this file: keep its bytes, recycle it, then write
                    // the new copy as if the name were free.
                    self.replace_older(&drive_rel, &dst, &cur, file_id.as_deref())?;
                    fresh = true;
                } else if !ours {
                    let mut e = err(
                        "name-taken",
                        format!("SHULL Science/{drive_rel} is already there and File Butler didn't put it there, so it wasn't replaced. Replace the older copy, or rename one of them, then Try again."),
                        true,
                    );
                    e.taken = Some(Taken {
                        path: drive_rel.clone(),
                        sha256: cur,
                    });
                    return Err(e);
                } else {
                    let previous = match &entry {
                        Some((_, p, st)) if st == "pending" => p.clone(),
                        _ => Some(cur.clone()),
                    };
                    let _ = db.log_activity(
                    "drive.replace",
                    &format!("Replacing SHULL Science/{drive_rel} with the new version (Fenix job {}, WorkWork commit {})", short(&self.job_id), &self.ticket.workwork.commit[..7.min(self.ticket.workwork.commit.len())]),
                    Some(&self.job_id),
                );
                    record("pending", previous.as_deref())?;
                    write_into(&src, &dst, false).map_err(|e| match e {
                        WriteFail::Open(e) => {
                            forget(&entry);
                            io_err(&e, "Couldn't write into SHULL Science")
                        }
                        WriteFail::Io(e) => io_err(&e, "Couldn't write into SHULL Science"),
                        WriteFail::Crash => err("crash", CRASH_MSG, false),
                    })?;
                }
            }
        }
        if fresh {
            let _ = db.log_activity(
                "drive.write",
                &format!("Copying {} into SHULL Science/{drive_rel} (Fenix job {}, WorkWork commit {})", o.expected_name, short(&self.job_id), &self.ticket.workwork.commit[..7.min(self.ticket.workwork.commit.len())]),
                Some(&self.job_id),
            );
            record("pending", None)?;
            write_into(&src, &dst, true).map_err(|e| match e {
                // The file was never opened, so nothing of File Butler's is there: forget the pending
                // record, or a file someone else puts at this name would later look like ours.
                WriteFail::Open(e) => {
                    forget(&entry);
                    if e.kind() == io::ErrorKind::AlreadyExists {
                        err("name-taken", format!("SHULL Science/{drive_rel} appeared while filing; nothing was replaced."), true)
                    } else {
                        io_err(&e, "Couldn't write into SHULL Science")
                    }
                }
                WriteFail::Io(e) if e.kind() == io::ErrorKind::AlreadyExists => err(
                    "name-taken",
                    format!(
                        "SHULL Science/{drive_rel} appeared while filing; nothing was replaced."
                    ),
                    true,
                ),
                WriteFail::Io(e) => io_err(&e, "Couldn't write into SHULL Science"),
                WriteFail::Crash => err("crash", CRASH_MSG, false),
            })?;
        }
        let got = sha256_file(&dst).map_err(|e| err("unreadable-file", e.to_string(), true))?;
        if got != sha {
            return Err(err(
                "other",
                format!(
                    "The SHULL Science copy of {} didn't match when read back. Try again.",
                    o.expected_name
                ),
                true,
            ));
        }
        record("done", None)?;
        row.drive_verified = true;
        Ok(())
    }

    // -----------------------------------------------------------------------------------------

    fn receipt(&self, state: &str, all: &[Row]) -> Result<(), String> {
        let pc_abs = |rel: &str| {
            self.ctx
                .lib
                .resolve(rel)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| rel.to_string())
        };
        let outputs =
            all.iter()
                .map(|r| {
                    let filed = match (&r.resource_id, &r.revision_id, &r.pc_path) {
                        (Some(res), Some(rev), Some(pc)) if r.pc_verified => Some(ReceiptFiled {
                            at: r.filed_at.clone().unwrap_or_else(now),
                            resource_id: res.clone(),
                            revision_id: rev.clone(),
                            pc: ReceiptCopy {
                                path: pc_abs(pc),
                                verified: true,
                            },
                            shull_science: r.drive_path.as_ref().filter(|_| r.drive_verified).map(
                                |d| ReceiptDriveCopy {
                                    path: self
                                        .drive
                                        .as_ref()
                                        .ok()
                                        .and_then(|l| l.resolve(d).ok())
                                        .map(|p| p.to_string_lossy().to_string())
                                        .unwrap_or_else(|| d.clone()),
                                    verified: true,
                                    upload: "in-drive-folder".into(),
                                },
                            ),
                        }),
                        _ => None,
                    };
                    let status = match r.status.as_str() {
                        "filing" | "filed" | "failed" | "matched" | "missing" => r.status.clone(),
                        _ => "missing".into(),
                    };
                    ReceiptOutput {
                        line: r.line.clone(),
                        status: status.clone(),
                        file: r.file_name.clone().filter(|_| status != "missing"),
                        sha256: r.sha256.clone().filter(|_| status != "missing"),
                        filed,
                        error: r.error.clone().or_else(|| {
                            (status == "failed").then(|| err("other", "Not filed.", true))
                        }),
                    }
                })
                .collect();
        let unexpected: Vec<Unexpected> = {
            let mut st = self
                .ctx
                .db
                .conn
                .prepare("SELECT file_name, sha256 FROM generation_job_files WHERE job_id=?1 AND status='unexpected'")
                .map_err(|e| e.to_string())?;
            let v = st
                .query_map([&self.job_id], |r| {
                    Ok(Unexpected {
                        file: r.get(0)?,
                        sha256: r.get(1)?,
                        inbox: true,
                    })
                })
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            v
        };
        let problems = all
            .iter()
            .filter_map(|r| {
                r.error.as_ref().map(|e| {
                    problem(
                        receipt_code(&e.code),
                        Some(&r.line),
                        r.file_name.as_deref(),
                        e.message.clone(),
                    )
                })
            })
            .collect();
        let receipt = Receipt {
            schema: "shull.generation/1".into(),
            kind: "receipt".into(),
            job_id: self.job_id.clone(),
            ticket_sha256: self.ticket_sha.clone(),
            written_at: now(),
            sequence: 0,
            file_butler: file_butler(self.ctx),
            state: state.into(),
            problems,
            outputs,
            unexpected,
            file_request_id: None,
        };
        write_receipt(self.ctx, &self.dir, &self.job_id, receipt)?;
        (self.progress)([
            all.iter().filter(|r| to_file(r)).count(),
            all.iter().filter(|r| r.pc_verified).count(),
            all.iter().filter(|r| r.drive_verified).count(),
        ]);
        Ok(())
    }
}

const CRASH_MSG: &str = "power cut";

/// The receipt's problem codes are a fixed list; anything else is "other".
fn receipt_code(code: &str) -> &str {
    match code {
        "schema"
        | "ticket-changed"
        | "unknown-section"
        | "unknown-type"
        | "name-mismatch"
        | "missing-output"
        | "unexpected-file"
        | "duplicate-output"
        | "revision-conflict"
        | "resource-not-found"
        | "unreadable-file"
        | "drive-folder-missing"
        | "name-taken"
        | "disk-full"
        | "access-denied"
        | "layout-stop"
        | "file-request" => code,
        _ => "other",
    }
}

// ---------------------------------------------------------------------------------------------
// Copies

enum CopyFail {
    Taken,
    Io(io::Error),
    Mismatch,
}

/// Copy into the library without ever replacing a file: a temporary file beside the destination,
/// flushed and verified, then committed with a hard link (fails if the name exists).
fn copy_no_clobber(src: &Path, dst: &Path, sha: &str) -> Result<(), CopyFail> {
    let tmp = crate::txn::staging_path(dst);
    let res = (|| {
        fs::copy(src, &tmp).map_err(CopyFail::Io)?;
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&tmp)
            .and_then(|f| f.sync_all())
            .map_err(CopyFail::Io)?;
        if sha256_file(&tmp).map(|h| h != sha).unwrap_or(true) {
            return Err(CopyFail::Mismatch);
        }
        crate::txn::commit_no_clobber(&tmp, dst).map_err(|e| match e {
            crate::txn::TxnError::Collision(_) => CopyFail::Taken,
            other => CopyFail::Io(io::Error::other(other.to_string())),
        })
    })();
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    res
}

enum WriteFail {
    /// The destination couldn't be opened: nothing was written.
    Open(io::Error),
    Io(io::Error),
    Crash,
}

/// Is `dst` what a cut-off write of `src` leaves: the start of `src`'s bytes, possibly followed by
/// zeros (space the file system allocated before the power went), and no longer than `src`?
fn cut_off_copy(dst: &Path, src: &Path) -> bool {
    let (Ok(d), Ok(s)) = (fs::read(dst), fs::read(src)) else {
        return false;
    };
    if d.len() > s.len() {
        return false;
    }
    let same = d.iter().zip(&s).take_while(|(a, b)| a == b).count();
    d[same..].iter().all(|&b| b == 0)
}

/// Write `src`'s bytes into `dst` in SHULL Science. `create`: a new file (refused if the name is
/// taken). Otherwise the existing file is written over in place: same file, so Drive keeps its ID,
/// links and its own version history. No temporary files, renames or deletions in SHULL Science.
fn write_into(src: &Path, dst: &Path, create: bool) -> Result<(), WriteFail> {
    let mut input = fs::File::open(src).map_err(WriteFail::Open)?;
    let mut out = if create {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dst)
    } else {
        fs::OpenOptions::new().write(true).truncate(true).open(dst)
    }
    .map_err(WriteFail::Open)?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = input.read(&mut buf).map_err(WriteFail::Io)?;
        if n == 0 {
            break;
        }
        if power_cut("mid-drive").is_err() {
            // Half a chunk reaches the disk, then the power goes.
            let _ = out.write_all(&buf[..n / 2]);
            let _ = out.sync_all();
            return Err(WriteFail::Crash);
        }
        out.write_all(&buf[..n]).map_err(WriteFail::Io)?;
    }
    out.sync_all().map_err(WriteFail::Io)?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// library-index.json (schema: packages/generation-schema/schema/library-index.schema.json)

pub(super) fn file_butler(ctx: &Ctx) -> ReceiptFileButler {
    ReceiptFileButler {
        version: app_version(),
        rules: ctx.pack.map(|p| p.commit.clone()).unwrap_or_default(),
        rules_source: if ctx.pack.is_some_and(|p| p.origin.live) {
            "clone".into()
        } else {
            "built-in".into()
        },
    }
}

/// Write the outbox's `library-index.json`: what's in this profile's library, so Content Factory can
/// show what exists and pick a resource to revise without reading File Butler's database. Written
/// atomically, and only when what it lists changed. Teaching resources only.
pub fn write_library_index(ctx: &Ctx, outbox: &Path) -> Result<bool, String> {
    let db = ctx.db;
    let mut st = db
        .conn
        .prepare(
            "SELECT r.id, r.doc_type, r.ident_key, v.is_key, v.version_letter, v.differentiation,
                    f.extension, f.current_path, f.current_revision_id, rv.sha256
             FROM resources r JOIN variants v ON v.resource_id=r.id JOIN resource_files f ON f.variant_id=v.id
             LEFT JOIN revisions rv ON rv.id=f.current_revision_id
             -- What's in the library is what's on disk: recycling a document's PDF doesn't take its
             -- Word file off the list.
             JOIN library_files l ON l.path=f.current_path
             WHERE r.ident_key LIKE 't|%'
             ORDER BY r.ident_key, r.id, v.is_key, v.version_letter, v.differentiation, f.extension",
        )
        .map_err(|e| e.to_string())?;
    type Line = (
        String,
        Option<String>,
        String,
        bool,
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    );
    let lines: Vec<Line> = st
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get::<_, i64>(3)? != 0,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
                r.get(9)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let sep = std::path::MAIN_SEPARATOR.to_string();
    let mut resources: Vec<serde_json::Value> = Vec::new();
    for l in lines {
        let (id, doc_type, key, is_key, version, topic, ext, path, rev, sha) = l;
        // Named after its first file, and student copies come first: never after the key while there is one.
        let name = path.rsplit('/').next().unwrap_or(&path);
        let title = classify::parse::strip_decorations(name.rsplit_once('.').map_or(name, |(n, _)| n));
        let file = serde_json::json!({
            "role": if is_key { "key" } else { "student" },
            "version": version,
            "topic": topic,
            "format": ext,
            "path": path.replace('/', &sep),
            "revisionId": rev,
            "sha256": sha,
        });
        if let Some(last) = resources.last_mut().filter(|x| x["resourceId"] == id) {
            last["files"].as_array_mut().unwrap().push(file);
            continue;
        }
        // ident_key: t|<course>|<scope>|<code or unit>|<type>
        let parts: Vec<&str> = key.split('|').collect();
        let course = parts.get(1).copied().unwrap_or("");
        let scope = parts.get(2).copied().unwrap_or("course");
        let code = parts.get(3).copied().unwrap_or("");
        let unit: Option<u32> = match scope {
            "section" => code.split('.').next().and_then(|u| u.parse().ok()),
            "unit" => code.parse().ok(),
            _ => None,
        };
        resources.push(serde_json::json!({
            "resourceId": id,
            "title": title,
            "course": course,
            "scope": scope,
            "unit": unit,
            "sections": if scope == "section" { vec![code.to_string()] } else { vec![] },
            "type": doc_type,
            "files": [file],
        }));
    }
    let body = serde_json::json!({
        "schema": "shull.generation/1",
        "kind": "library-index",
        "writtenAt": now(),
        "fileButler": file_butler(ctx),
        "libraryRoot": ctx.lib.root().to_string_lossy(),
        "resources": resources,
    });
    let path = outbox.join(LIBRARY_INDEX);
    let same = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .is_some_and(|mut old| {
            let mut new = body.clone();
            old.as_object_mut().map(|o| o.remove("writtenAt"));
            new.as_object_mut().map(|o| o.remove("writtenAt"));
            old == new
        });
    if same {
        return Ok(false);
    }
    let tmp = outbox.join(format!(".{LIBRARY_INDEX}.{}.tmp", ulid::Ulid::new()));
    let bytes = serde_json::to_vec_pretty(&body).unwrap();
    let res = (|| -> io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(&bytes)?;
        f.sync_all()?;
        drop(f);
        crate::txn::put(&tmp, &path)
    })();
    if let Err(e) = res {
        let _ = fs::remove_file(&tmp); // our own temporary file
        return Err(crate::txn::explain_io(&e));
    }
    Ok(true)
}

#[cfg(test)]
#[path = "filing_tests.rs"]
pub(crate) mod tests;
#[cfg(test)]
#[path = "one_home_tests.rs"]
mod one_home_tests;
