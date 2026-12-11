//! The PC and Drive check: teaching documents that are in the library on this PC but not in Google
//! Drive `SHULL Science/` (seen through the Drive for Desktop folder), or the other way round.
//!
//! Nothing else compares the two. Backup (Phase 4) copies the library into File Butler's own
//! "Shull File Butler" folder and verifies only those copies; the File command puts a Content
//! Factory job's documents in both places, but only that job's. Documents made or moved by hand
//! on one side never show up anywhere, which is what this check is for.
//!
//! Rules this module keeps:
//! - The check is read-only. It lists folders and reads sizes and dates; it never opens a file, so
//!   it never makes Drive for Desktop download an online-only one.
//! - Only the course folders are compared (`Chemistry/`, `Physics/`, `Geology/`): the library
//!   mirrors that part of the SHULL Science tree one-to-one (WorkWork DRIVE_ARCHITECTURE §1).
//!   `Unit 6` and `Unit 06 - …` folders count as the same unit, and likewise sections.
//! - A copy across happens only when Matt asks, one file at a time. It never replaces anything:
//!   a name already taken stops it. Both directions are read back and compared by SHA-256 before
//!   they count, and every copy is in History before it starts.
//! - Nothing on either side is ever deleted, moved or renamed here.

use crate::jobs::filing;
use crate::library_ops::KeepSource;
use crate::txn::{self, Options};
use crate::{filters, index, resources};
use classify::RulePack;
use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::{Library, ProfileDb};
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;
use ts_rs::TS;

/// Files looked at on each side before the check stops and says so.
pub const MAX_FILES: usize = 50_000;

/// Google Docs, Sheets, Slides and the like, as Drive for Desktop shows them: small link files.
/// They live only in Drive by nature, so they are listed apart and never copied.
const GOOGLE_NATIVE: &[&str] = &[
    "gdoc", "gsheet", "gslides", "gdraw", "gform", "gmap", "gsite", "gjam", "gtable", "gscript",
];

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ------------------------------------------------------------------------------------------------
// What the check reports

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum DriveCheckStatus {
    // On this PC, and nowhere in that course in SHULL Science.
    PcOnly,
    // In SHULL Science, and nowhere in that course on this PC.
    DriveOnly,
    // In the same place on both sides, but the two files are different sizes.
    Differs,
    // The same name and size on both sides, but in different folders.
    Elsewhere,
    // A Google Docs, Sheets or Slides file: it lives only in Drive.
    Google,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DriveCheckItem {
    pub name: String,
    pub status: DriveCheckStatus,
    // Library-relative path on this PC, '/'-separated.
    pub pc_path: Option<String>,
    // Path under SHULL Science, '/'-separated.
    pub drive_path: Option<String>,
    // Where Copy would put it on the other side (pc-only: under SHULL Science; drive-only: in the
    // library). Uses the other side's own unit and section folders where they exist.
    pub copy_to: Option<String>,
    #[ts(type = "number | null")]
    pub pc_size: Option<u64>,
    #[ts(type = "number | null")]
    pub drive_size: Option<u64>,
    #[ts(type = "number | null")]
    pub pc_modified: Option<i64>,
    #[ts(type = "number | null")]
    pub drive_modified: Option<i64>,
    // The Drive copy is online-only: copying it to this PC downloads it first.
    pub online_only: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DriveCheckGroup {
    pub course: String,
    pub unit: Option<u32>,
    // The unit folder's name ("Unit 06 - Nomenclature"), or "Other folders".
    pub label: String,
    pub items: Vec<DriveCheckItem>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DriveCheck {
    // The SHULL Science folder compared against, when there is one.
    pub shull_science: Option<String>,
    // Why there's no comparison, in plain words.
    pub problem: Option<String>,
    pub checked_at: String,
    pub pc_files: u32,
    pub drive_files: u32,
    // Files in the same place on both sides with the same size.
    pub same: u32,
    pub groups: Vec<DriveCheckGroup>,
    // More than MAX_FILES on a side: the check stopped early and the lists are incomplete.
    pub truncated: bool,
}

// ------------------------------------------------------------------------------------------------
// Walking one side

#[derive(Debug, Clone)]
struct Found {
    rel: String,
    name: String,
    size: u64,
    modified: Option<i64>,
    online_only: bool,
}

struct Side {
    // Normalised path -> the file.
    files: BTreeMap<String, Found>,
    // Normalised folder path -> its real path on this side.
    dirs: HashMap<String, String>,
    truncated: bool,
}

fn unit_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?i)^unit\s*0*(\d+)\b").unwrap())
}
fn section_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?i)^section\s*0*(\d+)\.0*(\d+)\b").unwrap())
}

/// A folder name as compared: case ignored, and `Unit 6` / `Unit 06 - Title` (and sections) alike.
fn norm_dir(name: &str) -> String {
    let t = name.trim();
    if let Some(c) = unit_re().captures(t) {
        if let Ok(n) = c[1].parse::<u32>() {
            return format!("unit {n:02}");
        }
    }
    if let Some(c) = section_re().captures(t) {
        if let (Ok(a), Ok(b)) = (c[1].parse::<u32>(), c[2].parse::<u32>()) {
            return format!("section {a:02}.{b}");
        }
    }
    t.to_lowercase()
}

/// A file's path as compared: every folder through `norm_dir`, the file name with case ignored.
fn norm_path(rel: &str) -> String {
    let parts: Vec<&str> = rel.split('/').collect();
    let (dirs, name) = parts.split_at(parts.len() - 1);
    let mut out: Vec<String> = dirs.iter().map(|d| norm_dir(d)).collect();
    out.push(name[0].trim().to_lowercase());
    out.join("/")
}

fn unit_of(rel: &str) -> Option<(u32, String)> {
    let parts: Vec<&str> = rel.split('/').collect();
    parts[..parts.len().saturating_sub(1)]
        .iter()
        .skip(1)
        .find_map(|d| {
            unit_re()
                .captures(d.trim())
                .and_then(|c| c[1].parse::<u32>().ok())
                .map(|n| (n, d.to_string()))
        })
}

fn skipped(name: &str) -> bool {
    name.starts_with('.')
        || name == BUTLER_DIR
        || filters::is_ignored(name)
        || name.to_lowercase().ends_with(".butler-tmp")
}

fn is_google(name: &str) -> bool {
    let l = name.to_lowercase();
    l.rsplit_once('.')
        .is_some_and(|(_, ext)| GOOGLE_NATIVE.contains(&ext))
}

fn mtime(md: &fs::Metadata) -> Option<i64> {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
}

/// The course folders in `root` and every file under them. Lists only; never opens a file.
fn walk(root: &Path, courses: &[String]) -> Side {
    let mut side = Side {
        files: BTreeMap::new(),
        dirs: HashMap::new(),
        truncated: false,
    };
    let Ok(rd) = fs::read_dir(root) else {
        return side;
    };
    let mut stack: Vec<(std::path::PathBuf, String)> = vec![];
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        if courses.iter().any(|c| c.eq_ignore_ascii_case(name.trim())) {
            stack.push((e.path(), name));
        }
    }
    let mut count = 0usize;
    while let Some((dir, rel)) = stack.pop() {
        side.dirs.insert(
            rel.split('/').map(norm_dir).collect::<Vec<_>>().join("/"),
            rel.clone(),
        );
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if skipped(&name) {
                continue;
            }
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let child = format!("{rel}/{name}");
            if ft.is_dir() {
                stack.push((e.path(), child));
                continue;
            }
            if count >= MAX_FILES {
                side.truncated = true;
                return side;
            }
            let Ok(md) = e.metadata() else { continue };
            count += 1;
            side.files.insert(
                norm_path(&child),
                Found {
                    rel: child,
                    name,
                    size: md.len(),
                    modified: mtime(&md),
                    online_only: file_registry::paths::is_online_only(&md),
                },
            );
        }
    }
    side
}

/// Where a file at `rel` on one side goes on the other: through the other side's own folders as
/// far as they match, then the rest of the path as it is.
fn target_on(other: &HashMap<String, String>, rel: &str) -> String {
    let parts: Vec<&str> = rel.split('/').collect();
    let (dirs, name) = parts.split_at(parts.len() - 1);
    let mut out = String::new();
    let mut key = String::new();
    let mut matching = true;
    for d in dirs {
        if !key.is_empty() {
            key.push('/');
        }
        key.push_str(&norm_dir(d));
        match other.get(&key).filter(|_| matching) {
            Some(real) => out = real.clone(),
            None => {
                matching = false;
                if !out.is_empty() {
                    out.push('/');
                }
                out.push_str(d);
            }
        }
    }
    if !out.is_empty() {
        out.push('/');
    }
    out.push_str(name[0]);
    out
}

fn course_names(pack: &RulePack) -> Vec<String> {
    let mut v: Vec<String> = pack.courses.values().map(|c| c.name.clone()).collect();
    v.sort();
    v
}

fn course_of(rel: &str, courses: &[String]) -> String {
    let first = rel.split('/').next().unwrap_or_default().trim();
    courses
        .iter()
        .find(|c| c.eq_ignore_ascii_case(first))
        .cloned()
        .unwrap_or_else(|| first.to_string())
}

// ------------------------------------------------------------------------------------------------
// The comparison

/// Compare the library with a SHULL Science folder. Read-only.
pub fn compare(lib: &Library, drive: &Path, pack: &RulePack) -> DriveCheck {
    let courses = course_names(pack);
    let pc = walk(lib.root(), &courses);
    let dr = walk(drive, &courses);

    let mut items: Vec<(String, DriveCheckItem)> = vec![]; // (path that decides the group, item)
    let mut same = 0u32;
    // Unmatched Drive files by (course, name, size), for "in another folder".
    let mut loose: HashMap<(String, String, u64), Vec<String>> = HashMap::new();
    for (k, f) in &dr.files {
        if !pc.files.contains_key(k) {
            loose
                .entry((course_of(&f.rel, &courses), f.name.to_lowercase(), f.size))
                .or_default()
                .push(k.clone());
        }
    }
    let mut paired: HashSet<String> = HashSet::new();
    // Google files in Drive by path without the extension: a .docx or .pdf saved from one into the
    // same folder on this PC is that document, not one missing from Drive.
    let google_stems: HashSet<String> = dr
        .files
        .iter()
        .filter(|(_, f)| is_google(&f.name))
        .filter_map(|(k, _)| k.rsplit_once('.').map(|(s, _)| s.to_string()))
        .collect();
    let stem = |k: &str| {
        k.rsplit_once('.')
            .map(|(s, _)| s.to_string())
            .unwrap_or_else(|| k.to_string())
    };

    for (k, p) in &pc.files {
        if let Some(d) = dr.files.get(k) {
            if d.size == p.size {
                same += 1;
            } else {
                items.push((
                    p.rel.clone(),
                    DriveCheckItem {
                        name: p.name.clone(),
                        status: DriveCheckStatus::Differs,
                        pc_path: Some(p.rel.clone()),
                        drive_path: Some(d.rel.clone()),
                        copy_to: None,
                        pc_size: Some(p.size),
                        drive_size: Some(d.size),
                        pc_modified: p.modified,
                        drive_modified: d.modified,
                        online_only: d.online_only,
                    },
                ));
            }
            continue;
        }
        if google_stems.contains(&stem(k)) {
            same += 1;
            continue;
        }
        let lk = (course_of(&p.rel, &courses), p.name.to_lowercase(), p.size);
        let other = loose
            .get_mut(&lk)
            .and_then(|v| (!v.is_empty()).then(|| v.remove(0)));
        match other.and_then(|dk| dr.files.get(&dk).map(|d| (dk, d))) {
            Some((dk, d)) => {
                paired.insert(dk);
                items.push((
                    p.rel.clone(),
                    DriveCheckItem {
                        name: p.name.clone(),
                        status: DriveCheckStatus::Elsewhere,
                        pc_path: Some(p.rel.clone()),
                        drive_path: Some(d.rel.clone()),
                        copy_to: None,
                        pc_size: Some(p.size),
                        drive_size: Some(d.size),
                        pc_modified: p.modified,
                        drive_modified: d.modified,
                        online_only: d.online_only,
                    },
                ));
            }
            None => items.push((
                p.rel.clone(),
                DriveCheckItem {
                    name: p.name.clone(),
                    status: DriveCheckStatus::PcOnly,
                    pc_path: Some(p.rel.clone()),
                    drive_path: None,
                    copy_to: Some(target_on(&dr.dirs, &p.rel)),
                    pc_size: Some(p.size),
                    drive_size: None,
                    pc_modified: p.modified,
                    drive_modified: None,
                    online_only: false,
                },
            )),
        }
    }

    // The library's file names without their extension, per folder, so a Google Doc saved on this
    // PC as a .docx (or .pdf) isn't listed as missing.
    let pc_stems: HashSet<String> = pc.files.keys().map(|k| stem(k)).collect();
    for (k, d) in &dr.files {
        if pc.files.contains_key(k) || paired.contains(k) {
            continue;
        }
        let google = is_google(&d.name);
        if google {
            if pc_stems.contains(&stem(k)) {
                continue;
            }
        }
        items.push((
            d.rel.clone(),
            DriveCheckItem {
                name: d.name.clone(),
                status: if google {
                    DriveCheckStatus::Google
                } else {
                    DriveCheckStatus::DriveOnly
                },
                pc_path: None,
                drive_path: Some(d.rel.clone()),
                copy_to: (!google).then(|| target_on(&pc.dirs, &d.rel)),
                pc_size: None,
                drive_size: Some(d.size),
                pc_modified: None,
                drive_modified: d.modified,
                online_only: d.online_only,
            },
        ));
    }

    // Group by course, then unit.
    let mut groups: BTreeMap<(String, u32), DriveCheckGroup> = BTreeMap::new();
    for (rel, it) in items {
        let course = course_of(&rel, &courses);
        let unit = unit_of(&rel);
        let key = (
            course.clone(),
            unit.as_ref().map(|u| u.0).unwrap_or(u32::MAX),
        );
        let g = groups.entry(key).or_insert_with(|| DriveCheckGroup {
            course,
            unit: unit.as_ref().map(|u| u.0),
            label: unit
                .as_ref()
                .map(|u| u.1.clone())
                .unwrap_or_else(|| "Other folders".into()),
            items: vec![],
        });
        g.items.push(it);
    }
    let mut groups: Vec<DriveCheckGroup> = groups.into_values().collect();
    for g in &mut groups {
        g.items.sort_by_key(|i| {
            (
                i.status,
                i.pc_path
                    .clone()
                    .or_else(|| i.drive_path.clone())
                    .unwrap_or_default()
                    .to_lowercase(),
            )
        });
    }

    DriveCheck {
        shull_science: Some(drive.to_string_lossy().to_string()),
        problem: None,
        checked_at: file_registry::time::now_rfc3339(),
        pc_files: pc.files.len() as u32,
        drive_files: dr.files.len() as u32,
        same,
        groups,
        truncated: pc.truncated || dr.truncated,
    }
}

fn no_check(problem: String, folder: Option<String>) -> DriveCheck {
    DriveCheck {
        shull_science: folder,
        problem: Some(problem),
        checked_at: file_registry::time::now_rfc3339(),
        pc_files: 0,
        drive_files: 0,
        same: 0,
        groups: vec![],
        truncated: false,
    }
}

/// Run the check against the SHULL Science folder filing uses (chosen in Settings, else found).
pub fn run(db: &ProfileDb, lib: &Library, pack: &RulePack) -> DriveCheck {
    match filing::shull_science_in_use(db, pack) {
        None => no_check(
            "File Butler can't find the SHULL Science folder. Is Google Drive for Desktop running and signed in? You can also choose the folder in Settings › Content Factory.".into(),
            None,
        ),
        Some(d) => match filing::check_shull_science(&d, pack) {
            Err(m) => no_check(m, Some(d.to_string_lossy().to_string())),
            Ok(()) => compare(lib, &d, pack),
        },
    }
}

// ------------------------------------------------------------------------------------------------
// Copying across, only when asked

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum DriveCopyDirection {
    ToDrive,
    ToPc,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DriveCopyRequest {
    pub direction: DriveCopyDirection,
    // Path on the side it's copied from.
    pub from: String,
    // Path on the side it's copied to (the report's copyTo).
    pub to: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DriveCopyOutcome {
    pub from: String,
    pub to: String,
    pub ok: bool,
    pub message: String,
}

/// A path a copy may use: inside a course folder, with the same file name on both sides, and
/// nothing hidden or File Butler's own along the way.
fn check_paths(from: &str, to: &str, courses: &[String]) -> Result<(), String> {
    for p in [from, to] {
        let parts: Vec<&str> = p.split(['/', '\\']).collect();
        if parts.len() < 2 || parts.iter().any(|c| c.trim().is_empty() || skipped(c)) {
            return Err(format!("{p} isn't a document in a course folder."));
        }
        if !courses
            .iter()
            .any(|c| c.eq_ignore_ascii_case(parts[0].trim()))
        {
            return Err(format!("{p} isn't in a course folder."));
        }
    }
    let name = |p: &str| p.rsplit(['/', '\\']).next().unwrap_or_default().to_string();
    if name(from) != name(to) {
        return Err("A copy keeps the document's name.".into());
    }
    if is_google(&name(from)) {
        return Err(
            "Google Docs, Sheets and Slides live only in Drive, so they aren't copied.".into(),
        );
    }
    Ok(())
}

enum WriteFail {
    // Nothing was written (the file wasn't created).
    Open(io::Error),
    // The file was created, then writing failed.
    Io(io::Error),
}

/// Write `src` into a new file at `dst`. Never replaces a file already there.
fn write_new(src: &Path, dst: &Path) -> Result<(), WriteFail> {
    let mut input = fs::File::open(src).map_err(WriteFail::Open)?;
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dst)
        .map_err(WriteFail::Open)?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = input.read(&mut buf).map_err(WriteFail::Io)?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(WriteFail::Io)?;
    }
    out.sync_all().map_err(WriteFail::Io)
}

fn to_drive(
    db: &ProfileDb,
    lib: &Library,
    drive: &Library,
    from: &str,
    to: &str,
) -> Result<String, String> {
    let src = lib.resolve(from).map_err(e2s)?;
    if !src.is_file() {
        return Err(format!("{from} isn't on this PC any more."));
    }
    let dst = drive.resolve(to).map_err(e2s)?;
    if dst.exists() {
        return Err(format!(
            "SHULL Science/{to} is already there, so nothing was copied."
        ));
    }
    let sha = sha256_file(&src).map_err(e2s)?;
    let file_id = resources::file_by_path(db, from)
        .ok()
        .flatten()
        .map(|f| f.id);
    if let Some(parent) = dst.parent() {
        if !parent.exists() {
            let folder = to.rsplit_once('/').map(|(f, _)| f).unwrap_or(to);
            let _ = db.log_activity(
                "drive.folder",
                &format!("Making the folder SHULL Science/{folder} (PC and Drive check)"),
                None,
            );
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Can't make the SHULL Science folder: {}",
                    txn::explain_io(&e)
                )
            })?;
        }
    }
    let _ = db.log_activity(
        "drive.write",
        &format!("Copying {from} from this PC into SHULL Science/{to} (PC and Drive check)"),
        None,
    );
    // Recorded before the bytes are written, so a cut-off write is recognised as File Butler's own.
    let record = |state: &str| {
        db.conn
            .execute(
                "INSERT INTO shull_science_copies (path, resource_file_id, revision_id, sha256, previous_sha256, state, job_id, written_at)
                 VALUES (?1,?2,NULL,?3,NULL,?4,NULL,?5)
                 ON CONFLICT(path) DO UPDATE SET resource_file_id=excluded.resource_file_id, revision_id=NULL,
                    sha256=excluded.sha256, previous_sha256=NULL, state=excluded.state, job_id=NULL,
                    written_at=excluded.written_at",
                params![to, file_id, sha, state, file_registry::time::now_rfc3339()],
            )
            .map(|_| ())
            .map_err(e2s)
    };
    record("pending")?;
    match write_new(&src, &dst) {
        Ok(()) => {}
        Err(WriteFail::Open(e)) => {
            let _ = db
                .conn
                .execute("DELETE FROM shull_science_copies WHERE path=?1", [to]);
            return Err(if e.kind() == io::ErrorKind::AlreadyExists {
                format!("SHULL Science/{to} appeared just now, so nothing was copied.")
            } else {
                format!("Couldn't write into SHULL Science: {}", txn::explain_io(&e))
            });
        }
        Err(WriteFail::Io(e)) => {
            return Err(format!(
                "Couldn't finish writing SHULL Science/{to}: {}",
                txn::explain_io(&e)
            ))
        }
    }
    let got = sha256_file(&dst).map_err(e2s)?;
    if got != sha {
        return Err(format!(
            "The SHULL Science copy of {from} didn't match when read back."
        ));
    }
    record("done")?;
    Ok(format!("Copied to SHULL Science/{to}"))
}

fn to_pc(
    db: &ProfileDb,
    lib: &Library,
    drive: &Library,
    from: &str,
    to: &str,
) -> Result<String, String> {
    let src = drive.resolve(from).map_err(e2s)?;
    if !src.is_file() {
        return Err(format!("SHULL Science/{from} isn't there any more."));
    }
    let dst = lib.resolve(to).map_err(e2s)?;
    if dst.exists() {
        return Err(format!(
            "{to} is already on this PC, so nothing was copied."
        ));
    }
    let _ = db.log_activity(
        "drive.copy-in",
        &format!("Copying SHULL Science/{from} onto this PC at {to} (PC and Drive check)"),
        None,
    );
    // Reading an online-only file makes Drive for Desktop download it.
    let sha = sha256_file(&src).map_err(e2s)?;
    txn::move_file(
        db,
        &src,
        &dst,
        &sha,
        None,
        &KeepSource,
        Options {
            force_copy: true,
            ..Default::default()
        },
    )
    .map_err(e2s)?;
    let _ = index::add(db, lib, to);
    Ok(format!("Copied to {to} on this PC"))
}

/// Copy the files Matt chose across, one by one. Each succeeds or fails on its own.
pub fn copy_across(
    db: &ProfileDb,
    lib: &Library,
    pack: &RulePack,
    requests: &[DriveCopyRequest],
) -> Result<Vec<DriveCopyOutcome>, String> {
    let dir = filing::shull_science_in_use(db, pack)
        .ok_or("File Butler can't find the SHULL Science folder, so nothing was copied.")?;
    filing::check_shull_science(&dir, pack)?;
    let courses = course_names(pack);
    let drive = Library::new(dir.clone()).map_err(e2s)?;
    Ok(requests
        .iter()
        .map(|r| {
            let done = check_paths(&r.from, &r.to, &courses).and_then(|_| match r.direction {
                DriveCopyDirection::ToDrive => to_drive(db, lib, &drive, &r.from, &r.to),
                DriveCopyDirection::ToPc => to_pc(db, lib, &drive, &r.from, &r.to),
            });
            let (ok, message) = match done {
                Ok(m) => (true, m),
                Err(m) => (false, m),
            };
            DriveCopyOutcome {
                from: r.from.clone(),
                to: r.to.clone(),
                ok,
                message,
            }
        })
        .collect())
}

/// The full path of a SHULL Science document the check listed, for Show in folder. Only a file in a
/// course folder; nothing outside SHULL Science.
pub fn drive_path(
    db: &ProfileDb,
    pack: &RulePack,
    rel: &str,
) -> Result<std::path::PathBuf, String> {
    let dir = filing::shull_science_in_use(db, pack)
        .ok_or("File Butler can't find the SHULL Science folder.")?;
    check_paths(rel, rel, &course_names(pack))?;
    let p = Library::new(dir).map_err(e2s)?.resolve(rel).map_err(e2s)?;
    if !p.is_file() {
        return Err(format!("SHULL Science/{rel} isn't there any more."));
    }
    Ok(p)
}

#[cfg(test)]
mod tests;
