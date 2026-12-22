//! One home (ADR-0029): the teaching library is the SHULL Science folder in Google Drive, the same
//! folder on every PC. This is what gets a PC there, once, and what the check when the app opens
//! reads:
//!
//! - `plan`: the documents in this PC's own library that SHULL Science doesn't have, or has another
//!   version of. Compared by content, so a document that was renamed or moved isn't listed.
//! - `carry`: put the chosen ones in SHULL Science. Nothing on this PC is changed or removed.
//! - `status`: is Drive open, has every new document reached Google, is every unit folder there.

use crate::jobs::filing;
use crate::{drive_save, filters};
use classify::{classify, FileFacts, RulePack, Thresholds};
use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::routing::{self, Route};
use file_registry::{Library, ProfileDb};
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;
use ts_rs::TS;

/// Files listed in one place before it stops and says so.
const MAX_FILES: usize = 50_000;

/// Google Docs, Sheets, Slides and the like, as Drive for Desktop shows them: small link files.
/// They live only in Drive.
const GOOGLE_NATIVE: &[&str] = &[
    "gdoc", "gsheet", "gslides", "gdraw", "gform", "gmap", "gsite", "gjam", "gtable", "gscript",
];

// ------------------------------------------------------------------------------------------------
// Listing one place

#[derive(Debug, Clone)]
struct Found {
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub modified: Option<i64>,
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

/// A path as compared: every part through `norm_dir`.
fn norm_path(rel: &str) -> String {
    rel.split('/').map(norm_dir).collect::<Vec<_>>().join("/")
}

/// A document's path as compared: its folder through `norm_path`, its own name without case.
fn norm_file(rel: &str) -> String {
    let (folder, name) = rel.rsplit_once('/').unwrap_or(("", rel));
    format!("{}/{}", norm_path(folder), name.to_lowercase())
}

/// Are these two documents of one name in the same unit, and not in two different sections of it?
fn same_unit(a: &str, b: &str) -> bool {
    let place = |rel: &str| {
        let parts: Vec<String> = rel.split('/').map(norm_dir).collect();
        let folders = parts.split_last().map_or(&[][..], |(_, f)| f);
        let unit = folders.get(1).filter(|u| u.starts_with("unit ")).cloned();
        (unit, folders.iter().find(|f| f.starts_with("section ")).cloned())
    };
    let ((ua, sa), (ub, sb)) = (place(a), place(b));
    ua.is_some() && ua == ub && (sa.is_none() || sb.is_none() || sa == sb)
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

/// Everything under the course folders of one place, as it is on disk.
#[derive(Default)]
struct Listing {
    pub files: Vec<Found>,
    /// Every folder, the course folders included.
    pub dirs: Vec<String>,
    /// Folders and files that couldn't be read: what's in them is unknown, not missing.
    pub unread: Vec<String>,
    pub truncated: bool,
}

/// The course folders in `root` and every file under them. Lists only; never opens a file.
fn list(root: &Path, courses: &[String]) -> Listing {
    let mut out = Listing::default();
    let Ok(rd) = fs::read_dir(root) else {
        out.unread.push(root.to_string_lossy().to_string());
        return out;
    };
    let mut stack: Vec<(std::path::PathBuf, String)> = vec![];
    for e in rd {
        let Ok(e) = e else {
            out.unread.push(root.to_string_lossy().to_string());
            continue;
        };
        let name = e.file_name().to_string_lossy().to_string();
        if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        if courses.iter().any(|c| c.eq_ignore_ascii_case(name.trim())) {
            stack.push((e.path(), name));
        }
    }
    while let Some((dir, rel)) = stack.pop() {
        out.dirs.push(rel.clone());
        let Ok(rd) = fs::read_dir(&dir) else {
            out.unread.push(rel);
            continue;
        };
        for e in rd {
            let Ok(e) = e else {
                out.unread.push(rel.clone());
                continue;
            };
            let name = e.file_name().to_string_lossy().to_string();
            if skipped(&name) {
                continue;
            }
            let child = format!("{rel}/{name}");
            let Ok(ft) = e.file_type() else {
                out.unread.push(child);
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                stack.push((e.path(), child));
                continue;
            }
            if out.files.len() >= MAX_FILES {
                out.truncated = true;
                return out;
            }
            let Ok(md) = e.metadata() else {
                out.unread.push(child);
                continue;
            };
            out.files.push(Found {
                rel: child,
                name,
                size: md.len(),
                modified: mtime(&md),
            });
        }
    }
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
// What only this PC has

#[derive(Debug, Clone, Copy, Serialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum MoveKind {
    /// SHULL Science doesn't have it.
    New,
    /// SHULL Science has a different version of it.
    Differs,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MoveItem {
    pub kind: MoveKind,
    pub name: String,
    pub course: String,
    /// The unit folder in SHULL Science, or the first folder when it isn't in a unit.
    pub unit: String,
    /// Where it is in this PC's library.
    pub path: String,
    /// Where it goes in SHULL Science.
    pub to: String,
    /// The SHA-256 of the version in SHULL Science, for `Differs`.
    pub over: Option<String>,
    /// File Butler suggests putting this PC's version in SHULL Science.
    pub suggested: bool,
    /// Why, when it doesn't.
    pub why: Option<String>,
    #[ts(type = "number")]
    pub size: u64,
    #[ts(type = "number | null")]
    pub pc_modified: Option<i64>,
    #[ts(type = "number | null")]
    pub drive_modified: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MovePlan {
    /// This PC's library folder now.
    pub from: String,
    pub shull_science: Option<String>,
    /// Why it can't be done just now, in plain words.
    pub problem: Option<String>,
    /// Documents already the same in both.
    pub same: u32,
    /// Documents in SHULL Science that this PC's library doesn't have. They need nothing.
    pub only_in_drive: u32,
    /// Files outside the course folders (older imports). They stay in the old folder.
    pub left_behind: u32,
    pub items: Vec<MoveItem>,
}

fn target_on(dirs: &HashMap<String, String>, rel: &str) -> String {
    let (folder, name) = rel.rsplit_once('/').unwrap_or(("", rel));
    let (mut out, mut key, mut matching) = (String::new(), String::new(), true);
    for d in folder.split('/').filter(|d| !d.is_empty()) {
        if !key.is_empty() {
            key.push('/');
        }
        key.push_str(&norm_dir(d));
        match dirs.get(&key).filter(|_| matching) {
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
    if out.is_empty() {
        name.into()
    } else {
        format!("{out}/{name}")
    }
}

struct Destination {
    to: String,
    /// The name itself says which unit it's for.
    known: bool,
    /// Why WorkWork's rules can't place it. `to` is then the same place it has here.
    why: Option<&'static str>,
}

/// Where WorkWork's rules put this document in SHULL Science.
fn destination(
    drive: &Library,
    pack: &RulePack,
    dirs: &HashMap<String, String>,
    f: &Found,
    course: &str,
) -> Destination {
    let slug = pack
        .courses
        .values()
        .find(|c| c.name.eq_ignore_ascii_case(course))
        .map(|c| c.slug.clone());
    let c = classify(
        &FileFacts {
            file_name: f.name.clone(),
            folder_course_hint: slug,
            ..Default::default()
        },
        pack,
        Thresholds::default(),
    );
    let known = c.unit.is_some() || c.section.is_some();
    match routing::route(drive, pack, &c, &f.name) {
        Route::Place(p) if !p.folder.is_empty() => Destination {
            to: format!("{}/{}", p.folder, f.name),
            known: true,
            why: None,
        },
        _ => Destination {
            to: target_on(dirs, &f.rel),
            known,
            why: Some(if known {
                "WorkWork's rules can't tell which folder it goes in."
            } else {
                "Its name doesn't say which unit it belongs to."
            }),
        },
    }
}

/// A second download or copy: "… (1).docx", "… - Copy.pdf".
fn second_copy(name: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?i)(\(\d+\)| - copy( \(\d+\))?)\.[a-z0-9]+$").unwrap())
        .is_match(name)
}

const CLASSROOM: &[&str] = &["docx", "doc", "pdf", "pptx", "ppt", "xlsx", "xls"];

/// File Butler put this document in SHULL Science before, and it isn't there now: it was taken out.
fn taken_out(db: &ProfileDb, rel: &str) -> bool {
    db.conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM shull_science_copies s JOIN resource_files f ON f.id=s.resource_file_id
              WHERE f.current_path=?1 AND s.state='done')",
            [rel],
            |r| r.get(0),
        )
        .unwrap_or(false)
}

/// The contents that were imported to this PC from SHULL Science. One that is still the same here has
/// nothing new in it: where SHULL Science doesn't have it any more, or has another, that is on purpose.
fn from_shull_science(db: &ProfileDb, lib: &Library) -> HashSet<String> {
    let plain = |p: &str| p.replace('\\', "/").to_lowercase();
    let inside = plain(&format!("/{}/", filing::SHULL_SCIENCE));
    let library = plain(&format!("{}/", lib.root().to_string_lossy()));
    let rows = db
        .conn
        .prepare("SELECT src, expected_sha256 FROM fs_journal WHERE op='move' AND state='done' AND expected_sha256 IS NOT NULL")
        .and_then(|mut q| {
            q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<Result<Vec<_>, _>>()
        });
    rows.unwrap_or_default()
        .into_iter()
        .filter(|(src, _)| {
            let src = plain(src);
            src.contains(&inside) && !src.starts_with(&library)
        })
        .map(|(_, sha)| sha)
        .collect()
}

pub fn plan(db: &ProfileDb, lib: &Library, pack: &RulePack) -> MovePlan {
    let mut out = MovePlan {
        from: lib.root().to_string_lossy().to_string(),
        ..Default::default()
    };
    let Some(root) = filing::shull_science_in_use(db, pack) else {
        out.problem = Some("The SHULL Science folder isn't on this PC yet. Open Google Drive and sign in to the account that has SHULL Science, then check again.".into());
        return out;
    };
    out.shull_science = Some(root.to_string_lossy().to_string());
    if let Err(e) = filing::check_shull_science(&root, pack) {
        out.problem = Some(e);
        return out;
    }
    if file_registry::paths::identity(&root) == file_registry::paths::identity(lib.root()) {
        return out; // already the same folder: only the switch is left
    }
    if file_registry::paths::overlaps(&root, lib.root()) {
        out.problem = Some("This library is a folder inside SHULL Science, or holds it. Make a teaching library for SHULL Science itself in Settings instead.".into());
        return out;
    }
    let courses = course_names(pack);
    let drive_lib = match drive_library(&root, lib, pack) {
        Ok(l) => l,
        Err(e) => {
            out.problem = Some(e);
            return out;
        }
    };
    let (pc, dr) = (list(lib.root(), &courses), list(&root, &courses));
    if dr.truncated || !dr.unread.is_empty() {
        out.problem = Some(format!(
            "Google Drive hasn't finished loading SHULL Science ({} couldn't be read). Give it a minute, then check again.",
            dr.unread.first().map_or("part of it", |x| x.as_str())
        ));
        return out;
    }
    let dirs: HashMap<String, String> =
        dr.dirs.iter().map(|d| (norm_path(d), d.clone())).collect();

    // Drive's documents by course and size: only the ones that could be the same are opened.
    let mut by_size: HashMap<(String, u64), Vec<&Found>> = HashMap::new();
    let mut by_name: HashMap<(String, String), Vec<&Found>> = HashMap::new();
    let by_path: HashMap<String, &Found> =
        dr.files.iter().map(|f| (norm_file(&f.rel), f)).collect();
    for f in &dr.files {
        let c = course_of(&f.rel, &courses);
        by_size.entry((c.clone(), f.size)).or_default().push(f);
        by_name.entry((c, f.name.to_lowercase())).or_default().push(f);
    }
    let mut hashes: HashMap<String, Option<String>> = HashMap::new();
    let mut hash = |f: &Found| -> Option<String> {
        hashes
            .entry(f.rel.clone())
            .or_insert_with(|| sha256_file(&root.join(&f.rel)).ok())
            .clone()
    };
    let imported = from_shull_science(db, lib);
    let mut matched: Vec<&str> = vec![];
    for f in &pc.files {
        if is_google(&f.name) {
            continue;
        }
        let course = course_of(&f.rel, &courses);
        let mine = sha256_file(&lib.root().join(&f.rel)).ok();
        let twin = by_size
            .get(&(course.clone(), f.size))
            .into_iter()
            .flatten()
            .find(|d| mine.is_some() && hash(d) == mine);
        if let Some(d) = twin {
            matched.push(&d.rel);
            out.same += 1;
            continue;
        }
        let untouched = mine.is_some_and(|h| imported.contains(&h));
        // The same document in another version: the one by its name in the same folder, where the
        // rules put it, or in the same unit. In another unit only when the name itself says which
        // unit it's for: two units can both have a "Study Guide.docx".
        let there = destination(&drive_lib, pack, &dirs, f, &course);
        let named = by_name.get(&(course.clone(), f.name.to_lowercase()));
        let named = named.map_or(&[][..], |v| v.as_slice());
        let other = by_path
            .get(&norm_file(&f.rel))
            .or_else(|| by_path.get(&norm_file(&there.to)))
            .or_else(|| named.iter().find(|d| same_unit(&d.rel, &f.rel)))
            .or_else(|| named.first().filter(|_| there.known && named.len() == 1));
        let mut item = MoveItem {
            kind: MoveKind::New,
            name: f.name.clone(),
            course: course.clone(),
            unit: String::new(),
            path: f.rel.clone(),
            to: String::new(),
            over: None,
            suggested: true,
            why: None,
            size: f.size,
            pc_modified: f.modified,
            drive_modified: None,
        };
        if let Some(d) = other {
            matched.push(&d.rel);
            item.kind = MoveKind::Differs;
            item.to = d.rel.clone();
            item.over = hash(d);
            item.drive_modified = d.modified;
            item.suggested = f.modified > d.modified && !untouched;
            item.why = (!item.suggested).then(|| "The one in SHULL Science is newer.".into());
        } else {
            item.to = there.to;
            item.why = if second_copy(&f.name) {
                Some("It looks like a second copy.".into())
            } else if !f
                .name
                .rsplit_once('.')
                .is_some_and(|(_, e)| CLASSROOM.contains(&e.to_lowercase().as_str()))
            {
                Some("It isn't a Word, PowerPoint, Excel or PDF document.".into())
            } else if untouched || taken_out(db, &f.rel) {
                Some("It was in SHULL Science before and was taken out.".into())
            } else {
                there.why.map(String::from)
            };
            item.suggested = item.why.is_none();
        }
        item.unit = item.to.split('/').nth(1).unwrap_or_default().to_string();
        out.items.push(item);
    }
    // Two on this PC for one place in SHULL Science: the newest.
    let mut newest: HashMap<String, Option<i64>> = HashMap::new();
    for i in out.items.iter().filter(|i| i.suggested) {
        let n = newest.entry(i.to.to_lowercase()).or_default();
        *n = (*n).max(i.pc_modified);
    }
    let mut chosen: HashSet<String> = HashSet::new();
    for i in out.items.iter_mut().filter(|i| i.suggested) {
        let place = i.to.to_lowercase();
        if newest[&place] != i.pc_modified || !chosen.insert(place) {
            i.suggested = false;
            i.why = Some("Another one on this PC goes to the same place.".into());
        }
    }
    matched.sort_unstable();
    matched.dedup();
    out.only_in_drive = (dr.files.len() - matched.len()) as u32;
    let all: i64 = db
        .conn
        .query_row("SELECT COUNT(*) FROM library_files", [], |r| r.get(0))
        .unwrap_or(0);
    out.left_behind = (all - pc.files.len() as i64).max(0) as u32;
    out.items
        .sort_by_key(|i| (i.course.clone(), norm_path(&i.to), i.path.clone()));
    out
}

/// SHULL Science as the library will be, with File Butler's own files kept where they are now.
fn drive_library(root: &Path, lib: &Library, pack: &RulePack) -> Result<Library, String> {
    Library::in_drive(root, lib.on_this_pc())
        .map(|l| {
            l.with_courses(
                pack.courses
                    .values()
                    .map(|c| (c.name.clone(), c.slug.clone())),
            )
        })
        .map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MovePick {
    pub path: String,
    pub to: String,
    pub over: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MoveFailure {
    pub path: String,
    pub message: String,
}

/// Put the chosen documents in SHULL Science. Each is noted in History first, written once and read
/// back. A version that is replaced stays in Google Drive's own version history. Returns what
/// couldn't be done.
pub fn carry(
    db: &ProfileDb,
    lib: &Library,
    pack: &RulePack,
    picks: &[MovePick],
    progress: &dyn Fn(usize),
) -> Result<Vec<MoveFailure>, String> {
    let root = filing::shull_science_in_use(db, pack)
        .ok_or("The SHULL Science folder isn't on this PC yet. Open Google Drive, then try again.")?;
    filing::check_shull_science(&root, pack)?;
    let drive = drive_library(&root, lib, pack)?;
    let mut failed = vec![];
    for (n, p) in picks.iter().enumerate() {
        let one = || -> Result<(), String> {
            let src = lib.resolve(&p.path).map_err(|e| e.to_string())?;
            let sha = sha256_file(&src).map_err(|e| e.to_string())?;
            let _ = db.log_activity(
                "drive.write",
                &if p.over.is_some() {
                    format!("Replacing SHULL Science/{} with this PC's newer version", p.to)
                } else {
                    format!("Copying {} into SHULL Science/{}", p.path, p.to)
                },
                None,
            );
            drive_save::save(db, &drive, &p.to, &src, &sha, p.over.as_deref())
                .map_err(|e| e.message(&p.to))?
                .done();
            Ok(())
        };
        if let Err(message) = one() {
            failed.push(MoveFailure {
                path: p.path.clone(),
                message,
            });
        }
        progress(n + 1);
    }
    Ok(failed)
}

// ------------------------------------------------------------------------------------------------
// The check when the app opens

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatus {
    /// The library is SHULL Science in Google Drive.
    pub one_home: bool,
    /// Google Drive is open and the folder can be read.
    pub open: bool,
    pub folder: String,
    /// Documents in the course folders, as File Butler last counted them.
    pub documents: u32,
    /// New documents that haven't reached Google yet.
    pub uploading: Vec<String>,
    /// New documents that have. Zero with none uploading: it couldn't be told, so nothing is claimed.
    pub uploaded: u32,
    /// Documents whose save was cut off or waits for Google Drive.
    pub waiting: Vec<String>,
    /// Unit and section folders WorkWork's rules name that aren't in SHULL Science.
    pub missing_folders: Vec<String>,
}

/// Google Drive for desktop gives a new file a made-up ID until it has uploaded it.
fn reached_google(p: &Path) -> Option<bool> {
    #[cfg(windows)]
    {
        let mut s = p.as_os_str().to_os_string();
        s.push(":user.drive.id");
        let id = fs::read_to_string(s).ok()?;
        let id = id.trim_matches(|c: char| c == '\0' || c.is_whitespace());
        (!id.is_empty()).then(|| !id.starts_with("local"))
    }
    #[cfg(not(windows))]
    {
        let _ = p;
        None
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// How far back a document counts as new for the upload check, and how many are looked at.
const NEW_MS: i64 = 14 * 24 * 3600 * 1000;
const NEW_MAX: i64 = 200;

pub fn status(db: &ProfileDb, lib: &Library, pack: &RulePack) -> DriveStatus {
    status_with(db, lib, pack, &reached_google)
}

fn status_with(
    db: &ProfileDb,
    lib: &Library,
    pack: &RulePack,
    reached: &dyn Fn(&Path) -> Option<bool>,
) -> DriveStatus {
    let mut st = DriveStatus {
        one_home: lib.is_in_drive(),
        open: lib.reachable(),
        folder: lib.root().to_string_lossy().to_string(),
        waiting: drive_save::waiting_all(db),
        ..Default::default()
    };
    if !st.one_home {
        return st;
    }
    st.waiting.extend(waiting_jobs(db));
    st.documents = db
        .conn
        .query_row("SELECT COUNT(*) FROM library_files", [], |r| r.get(0))
        .unwrap_or(0);
    if !st.open {
        return st;
    }
    let since = now_ms() - NEW_MS;
    let new: Vec<String> = db
        .conn
        .prepare("SELECT path FROM library_files WHERE mtime_ms>?1 ORDER BY mtime_ms DESC LIMIT ?2")
        .and_then(|mut q| q.query_map(params![since, NEW_MAX], |r| r.get(0))?.collect())
        .unwrap_or_default();
    for rel in new {
        match reached(&lib.root().join(&rel)) {
            Some(true) => st.uploaded += 1,
            Some(false) => st.uploading.push(rel),
            None => {}
        }
    }
    if !lib.document_folders().is_empty() {
        st.missing_folders = routing::missing_folders(lib, pack);
    }
    st
}

/// Documents of jobs whose save waits for Google Drive. (One that was cut off is in the caller's list.)
fn waiting_jobs(db: &ProfileDb) -> Vec<String> {
    db.conn
        .prepare(
            "SELECT f.file_name FROM generation_job_files f JOIN generation_jobs j ON j.job_id=f.job_id
             WHERE j.state IN ('failed','partly-filed') AND f.status='failed' AND f.file_name IS NOT NULL
               AND json_extract(f.error_json,'$.code')='drive-folder-missing' ORDER BY f.id",
        )
        .and_then(|mut q| q.query_map([], |r| r.get(0))?.collect())
        .unwrap_or_default()
}

/// Make the unit and section folders that are missing. Only ever folders WorkWork's rules name.
pub fn make_folders(db: &ProfileDb, lib: &Library, pack: &RulePack) -> Result<Vec<String>, String> {
    if !lib.reachable() || lib.document_folders().is_empty() {
        return Err(file_registry::library::LibraryError::DriveClosed.to_string());
    }
    let missing = routing::missing_folders(lib, pack);
    if !missing.is_empty() {
        drive_save::settle::wait();
        if routing::missing_folders(lib, pack) != missing {
            return Err(drive_save::LOADING.into());
        }
    }
    for rel in &missing {
        let _ = db.log_activity(
            "drive.folder",
            &format!("Making the folder SHULL Science/{rel}"),
            None,
        );
        fs::create_dir_all(lib.resolve(rel).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Couldn't make {rel}: {}", crate::txn::explain_io(&e)))?;
    }
    Ok(missing)
}

#[cfg(test)]
#[path = "one_home_tests.rs"]
mod tests;
