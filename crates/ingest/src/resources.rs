//! Resource identity, variants, formats and revisions (ADR-0004, ADR-0016).
//!
//! A **resource** is one teaching document ("Physics 1.3 Lab"). A **variant** separates things that
//! are never revisions of each other: the answer key, parallel versions A/B/C, and differentiated
//! copies ("Modified", "Day 2"). A **resource file** is the one visible file per (variant, format):
//! a Word source and its PDF export are two formats of one variant. A **revision** is an immutable
//! snapshot of a resource file's bytes.
//!
//! Safety rules this module keeps:
//! - The content being replaced is in the version store, verified by hash, **before** the current
//!   file is replaced (acceptance test 12).
//! - Old revisions beyond current + 5 go to the Recycle Bin, never to permanent deletion; pinned
//!   revisions are exempt (acceptance test 4).
//! - A candidate match only becomes a revision when it is the single candidate with the same
//!   variant and format and nothing contradicts it. Similar names never merge (acceptance test 13).

use crate::docprops::{self, Stamp};
use crate::{drive_save, index};
use crate::txn::Release;
use classify::{parse_name, NameScope, RulePack};
use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use ts_rs::TS;

/// How long the library check keeps everything else that writes waiting at a time, and the pause in which
/// that gets its turn.
const LOCKED_AT_MOST: Duration = Duration::from_secs(1);
const TURN: Duration = Duration::from_millis(20);

/// Previous revisions kept per resource file, besides the current one and any pinned ones.
pub const KEEP_PREVIOUS: usize = 5;

pub struct Revs<'a> {
    pub db: &'a ProfileDb,
    pub lib: &'a Library,
    pub pack: Option<&'a RulePack>,
    pub release: &'a dyn Release,
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}
fn new_id() -> String {
    ulid::Ulid::new().to_string()
}

/// An id worked out from what it names, so two PCs that each start tracking the same document give
/// it the same id (a lesson's attached document then opens on both). `table` must not hold it yet;
/// if it does, the id is a fresh one, as before.
fn shared_id(db: &ProfileDb, table: &str, parts: &[&str]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(table.as_bytes());
    for p in parts {
        h.update([0u8]);
        h.update(p.as_bytes());
    }
    let mut b = [0u8; 16];
    b.copy_from_slice(&h.finalize()[..16]);
    let id = ulid::Ulid::from_bytes(b).to_string();
    if free_id(db, table, &id) {
        id
    } else {
        new_id()
    }
}

fn free_id(db: &ProfileDb, table: &str, id: &str) -> bool {
    db.conn
        .query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id=?1)"),
            [id],
            |r| r.get::<_, bool>(0),
        )
        .is_ok_and(|taken| !taken)
}

/// Is this a teaching document's identity (a WorkWork name in a known course)?
fn teaching(ident_key: &str) -> bool {
    ident_key.starts_with("t|")
}
/// Errors as text. File-system errors get the plain-language wording (disk full, file open in
/// another program, access denied), whichever step they came from.
fn e2s<E: std::fmt::Display + 'static>(e: E) -> String {
    match (&e as &dyn std::any::Any).downcast_ref::<std::io::Error>() {
        Some(io) => crate::txn::explain_io(io),
        None => e.to_string(),
    }
}

// ------------------------------------------------------------------------------------------------
// Settings

pub(crate) fn setting(db: &ProfileDb, key: &str) -> Option<String> {
    db.conn
        .query_row(
            "SELECT value_json FROM profile_settings WHERE key=?1",
            [key],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
}
pub(crate) fn set_setting(db: &ProfileDb, key: &str, json: &str) -> rusqlite::Result<()> {
    db.conn
        .execute("INSERT INTO profile_settings (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json", params![key, json])
        .map(|_| ())
}

/// This computer's id as recorded on revisions (created once per profile database).
pub fn device_id(db: &ProfileDb) -> String {
    if let Some(v) = setting(db, "device_id").and_then(|j| serde_json::from_str::<String>(&j).ok())
    {
        return v;
    }
    let id = new_id();
    let _ = set_setting(db, "device_id", &serde_json::to_string(&id).unwrap());
    id
}

/// Whether File Butler writes its identity stamp into Office files it files (default: yes).
pub fn stamping_enabled(db: &ProfileDb) -> bool {
    setting(db, "stamp_identity")
        .and_then(|j| serde_json::from_str::<bool>(&j).ok())
        .unwrap_or(true)
}
pub fn set_stamping(db: &ProfileDb, on: bool) -> rusqlite::Result<()> {
    set_setting(db, "stamp_identity", if on { "true" } else { "false" })
}

// ------------------------------------------------------------------------------------------------
// Identity

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub ident_key: String,
    pub title: String,
    pub course: Option<String>,
    pub doc_type: Option<String>,
    pub scope: String,
    pub is_key: bool,
    pub version: String,
    pub differentiation: String,
    pub format_role: &'static str,
    pub extension: String,
}

pub fn format_role(ext: &str) -> &'static str {
    match ext {
        "pdf" => "export",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "tif" | "tiff" | "heic" => {
            "image"
        }
        _ => "source",
    }
}

fn split_name(name: &str) -> (String, String) {
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i + 1..].to_lowercase()),
        _ => (name.to_string(), String::new()),
    }
}

fn parent_of(rel: &str) -> &str {
    rel.rsplit_once('/').map(|(a, _)| a).unwrap_or("")
}
fn name_of(rel: &str) -> &str {
    rel.rsplit_once('/').map(|(_, b)| b).unwrap_or(rel)
}

/// The course a library path sits under (its top folder named like a WorkWork course).
pub fn course_of_path(pack: Option<&RulePack>, rel: &str) -> Option<String> {
    let top = rel.split('/').next()?;
    pack?
        .courses
        .values()
        .find(|c| c.name.eq_ignore_ascii_case(top) || c.slug.eq_ignore_ascii_case(top))
        .map(|c| c.slug.clone())
}

/// How a file at `rel` is identified. A WorkWork name under a known course gives a teaching identity
/// (course, scope, code, type; variant from key, version and the text after the type). Anything else
/// is identified by its folder and its name without browser decorations such as " (2)".
pub fn identity(pack: Option<&RulePack>, rel: &str, course: Option<&str>) -> Identity {
    let name = name_of(rel);
    let (stem, ext) = split_name(name);
    let role = format_role(&ext);
    if let (Some(pack), Some(course)) = (pack, course) {
        if let Some(p) = parse_name(name, pack).filter(|p| !p.image && !p.legacy) {
            let (scope, code) = match &p.scope {
                NameScope::Section { code } => ("section", code.clone()),
                NameScope::Unit { number } => ("unit", number.to_string()),
                NameScope::Course => ("course", String::new()),
                // An exam name has no school year: its year folder tells this year's midterm
                // from last year's (SHULL-CHG-0166).
                NameScope::Exam { exam, units } => (
                    exam.as_str(),
                    format!(
                        "{}@{}",
                        units
                            .iter()
                            .map(|u| u.to_string())
                            .collect::<Vec<_>>()
                            .join(","),
                        rel.rsplit('/').nth(1).unwrap_or("").to_lowercase()
                    ),
                ),
            };
            let clean = classify::parse::strip_decorations(&stem);
            return Identity {
                ident_key: format!("t|{course}|{scope}|{code}|{}", p.doc_type.to_lowercase()),
                // The library's scope column knows section, unit and course: `Exams` is a
                // course-level folder (DRIVE_ARCHITECTURE §1), and the key above keeps the exam.
                title: clean,
                course: Some(course.to_string()),
                doc_type: Some(p.doc_type.clone()),
                scope: if matches!(p.scope, NameScope::Exam { .. }) {
                    "course".into()
                } else {
                    scope.into()
                },
                is_key: p.key,
                version: p.version.clone().unwrap_or_default().to_uppercase(),
                differentiation: p.topic.clone().unwrap_or_default().trim().to_lowercase(),
                format_role: role,
                extension: ext,
            };
        }
    }
    let clean = classify::parse::strip_decorations(&stem);
    Identity {
        ident_key: format!(
            "p|{}/{}",
            parent_of(rel).to_lowercase(),
            clean.to_lowercase()
        ),
        title: clean,
        course: course.map(String::from),
        doc_type: None,
        scope: "none".into(),
        is_key: false,
        version: String::new(),
        differentiation: String::new(),
        format_role: role,
        extension: ext,
    }
}

// ------------------------------------------------------------------------------------------------
// Rows

#[derive(Debug, Clone)]
pub struct FileRow {
    pub id: String,
    pub variant_id: String,
    pub resource_id: String,
    pub current_path: String,
    pub head: Option<RevRow>,
}

#[derive(Debug, Clone)]
pub struct RevRow {
    pub id: String,
    pub sha: String,
    pub size: i64,
    pub store_path: Option<String>,
    pub doc_modified_at: Option<String>,
    pub parent: Option<String>,
}

fn rev_row(db: &ProfileDb, id: &str) -> rusqlite::Result<Option<RevRow>> {
    db.conn
        .query_row("SELECT id, sha256, size, store_path, doc_modified_at, parent_revision_id FROM revisions WHERE id=?1", [id], |r| {
            Ok(RevRow { id: r.get(0)?, sha: r.get(1)?, size: r.get(2)?, store_path: r.get(3)?, doc_modified_at: r.get(4)?, parent: r.get(5)? })
        })
        .optional()
}

fn file_row_where(db: &ProfileDb, clause: &str, arg: &str) -> rusqlite::Result<Option<FileRow>> {
    let sql = format!(
        "SELECT f.id, f.variant_id, v.resource_id, f.current_path, f.current_revision_id FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE {clause}"
    );
    let r: Option<(String, String, String, String, Option<String>)> = db
        .conn
        .query_row(&sql, [arg], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .optional()?;
    Ok(match r {
        None => None,
        Some((id, variant_id, resource_id, current_path, head)) => {
            let head = match head {
                Some(h) => rev_row(db, &h)?,
                None => None,
            };
            Some(FileRow {
                id,
                variant_id,
                resource_id,
                current_path,
                head,
            })
        }
    })
}

pub fn file_by_path(db: &ProfileDb, rel: &str) -> rusqlite::Result<Option<FileRow>> {
    file_row_where(db, "f.current_path=?1", rel)
}
pub fn file_by_id(db: &ProfileDb, id: &str) -> rusqlite::Result<Option<FileRow>> {
    file_row_where(db, "f.id=?1", id)
}

// ------------------------------------------------------------------------------------------------
// Version store

fn store_rel(resource_id: &str, rev_id: &str, ext: &str) -> String {
    if ext.is_empty() {
        format!("{BUTLER_DIR}/versions/{resource_id}/{rev_id}")
    } else {
        format!("{BUTLER_DIR}/versions/{resource_id}/{rev_id}.{ext}")
    }
}

/// Copy `src` into the store as `rel`, flushed and verified against `sha`. Returns the store kind.
fn store_copy(
    lib: &Library,
    src: &Path,
    rel: &str,
    sha: &str,
    allow_link: bool,
) -> Result<&'static str, String> {
    let dst = lib.place(rel);
    if let Some(d) = dst.parent() {
        fs::create_dir_all(d).map_err(e2s)?;
    }
    if dst.exists() {
        if sha256_file(&dst).map(|h| h == sha).unwrap_or(false) {
            return Ok("copy");
        }
        return Err(format!("the version store already holds a different {rel}"));
    }
    if allow_link && fs::hard_link(src, &dst).is_ok() {
        // A hard link is the same file, so it needs no second read; it is re-verified by hash
        // before it is ever used to restore.
        return Ok("link");
    }
    let tmp = crate::txn::staging_path(&dst);
    fs::copy(src, &tmp).map_err(e2s)?;
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&tmp)
        .and_then(|f| f.sync_all())
        .map_err(e2s)?;
    let got = sha256_file(&tmp).map_err(e2s)?;
    if got != sha {
        let _ = fs::remove_file(&tmp);
        return Err(format!(
            "the stored copy did not match (expected {sha}, got {got})"
        ));
    }
    fs::rename(&tmp, &dst).map_err(e2s)?;
    Ok("copy")
}

/// Keep a copy of the document's current version in the version store. A library in Google Drive
/// keeps none: Google holds every version, and File Butler keeps only the one it is about to
/// replace (`apply`). Returns the stored path and kind.
fn keep_copy(
    r: &Revs,
    abs: &Path,
    resource_id: &str,
    rev_id: &str,
    ext: &str,
    sha: &str,
    allow_link: bool,
) -> Result<(Option<String>, Option<&'static str>), String> {
    if r.lib.is_in_drive() {
        return Ok((None, None));
    }
    let rel = store_rel(resource_id, rev_id, ext);
    let kind = store_copy(r.lib, abs, &rel, sha, allow_link)?;
    Ok((Some(rel), Some(kind)))
}

/// The stored bytes of a revision, if present and intact.
fn stored_ok(lib: &Library, rev: &RevRow) -> Option<PathBuf> {
    let p = lib.place(rev.store_path.as_ref()?);
    (sha256_file(&p).ok()? == rev.sha).then_some(p)
}

// ------------------------------------------------------------------------------------------------
// Hash lookups

/// Where content with this hash already lives: a library path, or a known revision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Known {
    InLibrary(String),
    /// An older revision of a library file (the path is the file's current path).
    OlderRevision {
        path: String,
        revision_id: String,
    },
}

pub fn lookup_hash(db: &ProfileDb, sha: &str) -> rusqlite::Result<Option<Known>> {
    if let Some(p) = index::find_by_hash(db, sha)? {
        return Ok(Some(Known::InLibrary(p)));
    }
    // A hash File Butler saw before stamping, or an earlier revision.
    let hit: Option<(String, String, String)> = db
        .conn
        .query_row(
            "SELECT r.id, f.current_path, r.state FROM file_hashes h JOIN revisions r ON r.id=h.first_revision_id JOIN resource_files f ON f.id=r.resource_file_id WHERE h.sha256=?1
             UNION ALL
             SELECT r.id, f.current_path, r.state FROM revisions r JOIN resource_files f ON f.id=r.resource_file_id WHERE r.sha256=?1
             LIMIT 1",
            [sha],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    Ok(hit.map(|(rid, path, state)| {
        if state == "current" {
            Known::InLibrary(path)
        } else {
            Known::OlderRevision {
                path,
                revision_id: rid,
            }
        }
    }))
}

fn note_hash(db: &ProfileDb, sha: &str, size: i64, rev_id: &str) -> rusqlite::Result<()> {
    db.conn
        .execute(
            "INSERT INTO file_hashes (sha256, size, first_revision_id, seen_count) VALUES (?1,?2,?3,1)
             ON CONFLICT(sha256) DO UPDATE SET seen_count = seen_count + 1",
            params![sha, size, rev_id],
        )
        .map(|_| ())
}

// ------------------------------------------------------------------------------------------------
// The matching ladder

/// What an incoming file is, relative to the library.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Match {
    /// Exact bytes already present (or an older revision of something present).
    Duplicate(Known),
    /// A new revision of this resource file. `why` is shown in Activity.
    Revision {
        file_id: String,
        why: String,
    },
    /// A new format or variant of an existing resource.
    Attach {
        resource_id: String,
    },
    NewResource,
    /// Could be a revision of more than one thing, or the evidence disagrees: ask.
    Ambiguous {
        reason: String,
    },
}

pub struct Incoming<'a> {
    pub path: &'a Path,
    pub sha: &'a str,
    pub identity: &'a Identity,
}

pub(crate) fn variant_id(
    db: &ProfileDb,
    resource_id: &str,
    id: &Identity,
) -> rusqlite::Result<Option<String>> {
    db.conn
        .query_row(
            "SELECT id FROM variants WHERE resource_id=?1 AND is_key=?2 AND version_letter=?3 AND differentiation=?4",
            params![resource_id, id.is_key as i64, id.version, id.differentiation],
            |r| r.get(0),
        )
        .optional()
}

pub(crate) fn file_in_variant(
    db: &ProfileDb,
    variant_id: &str,
    id: &Identity,
) -> rusqlite::Result<Option<String>> {
    db.conn
        .query_row(
            "SELECT id FROM resource_files WHERE variant_id=?1 AND format_role=?2 AND extension=?3",
            params![variant_id, id.format_role, id.extension],
            |r| r.get(0),
        )
        .optional()
}

/// Run the ladder for an incoming file (ADR-0004 §Matching ladder). Never touches the filesystem.
pub fn match_incoming(r: &Revs, inc: &Incoming) -> Result<Match, String> {
    // 1. Exact bytes.
    if let Some(k) = lookup_hash(r.db, inc.sha).map_err(e2s)? {
        return Ok(Match::Duplicate(k));
    }
    // 2. File Butler's own stamp.
    if let Some(st) = docprops::read_stamp(inc.path) {
        let rid = st.resource_id.clone().unwrap_or_default();
        let exists: bool =
            r.db.conn
                .query_row("SELECT COUNT(*) FROM resources WHERE id=?1", [&rid], |x| {
                    x.get::<_, i64>(0)
                })
                .map_err(e2s)?
                > 0;
        if exists {
            let vid = match st.variant.clone() {
                Some(v) => Some(v),
                None => variant_id(r.db, &rid, inc.identity).map_err(e2s)?,
            };
            if let Some(vid) = vid {
                if let Some(fid) = file_in_variant(r.db, &vid, inc.identity).map_err(e2s)? {
                    return Ok(Match::Revision {
                        file_id: fid,
                        why: "it carries File Butler's identity for this document".into(),
                    });
                }
            }
            return Ok(Match::Attach { resource_id: rid });
        }
    }
    // 4. Conservative candidate: same identity key, variant and format.
    let resources: Vec<String> = {
        let mut q =
            r.db.conn
                .prepare("SELECT id FROM resources WHERE ident_key=?1 AND archived=0")
                .map_err(e2s)?;
        let v = q
            .query_map([&inc.identity.ident_key], |x| x.get(0))
            .map_err(e2s)?
            .collect::<Result<_, _>>()
            .map_err(e2s)?;
        v
    };
    let mut candidates = Vec::new();
    for rid in &resources {
        if let Some(vid) = variant_id(r.db, rid, inc.identity).map_err(e2s)? {
            if let Some(fid) = file_in_variant(r.db, &vid, inc.identity).map_err(e2s)? {
                candidates.push(fid);
            }
        }
    }
    match candidates.len() {
        0 => Ok(match resources.as_slice() {
            [one] => Match::Attach {
                resource_id: one.clone(),
            },
            [] => Match::NewResource,
            _ => Match::Ambiguous {
                reason: format!(
                    "{} documents in the library could be the one this belongs to",
                    resources.len()
                ),
            },
        }),
        1 => {
            let f = file_by_id(r.db, &candidates[0])
                .map_err(e2s)?
                .ok_or("resource file vanished")?;
            // Contradicting Office properties (title or author both present and different) stop it.
            let cur = docprops::read(&r.lib.root().join(&f.current_path));
            let new = docprops::read(inc.path);
            if let (Some(a), Some(b)) = (&cur, &new) {
                let differs = |x: &Option<String>, y: &Option<String>| matches!((x, y), (Some(x), Some(y)) if !x.trim().eq_ignore_ascii_case(y.trim()));
                if differs(&a.creator, &b.creator) {
                    return Ok(Match::Ambiguous { reason: format!("It has the same name as {} but a different author, so it may be a different document", f.current_path) });
                }
                if differs(&a.title, &b.title) {
                    return Ok(Match::Ambiguous { reason: format!("It has the same name as {} but a different title inside, so it may be a different document", f.current_path) });
                }
            }
            Ok(Match::Revision {
                file_id: f.id,
                why: "same course, section, type, version and format".into(),
            })
        }
        n => Ok(Match::Ambiguous {
            reason: format!("It matches {n} documents in the library equally well"),
        }),
    }
}

// ------------------------------------------------------------------------------------------------
// Ordering

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Order {
    Newer,
    Older,
    Unclear,
}

/// Seconds since the epoch for an ISO-8601 UTC timestamp (`2026-11-01T10:00:00Z`, fractions allowed).
pub fn epoch_secs(ts: &str) -> Option<i64> {
    let t = ts.trim();
    let (date, time) = t.split_once('T')?;
    let mut d = date.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, dd) = (d.next()??, d.next()??, d.next()??);
    let time = time.trim_end_matches('Z');
    let time = time.split(['+']).next()?;
    let mut tp = time.split(':');
    let (hh, mm) = (
        tp.next()?.parse::<i64>().ok()?,
        tp.next()?.parse::<i64>().ok()?,
    );
    let ss = tp
        .next()
        .and_then(|s| s.split('.').next())
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    // Days from civil (Howard Hinnant).
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + dd - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86400 + hh * 3600 + mm * 60 + ss)
}

/// Clock difference treated as "the same moment" (ADR-0004 skew margin).
pub const SKEW_SECS: i64 = 120;

/// Is the incoming copy newer than the current head? (ADR-0004 §Which revision is newest)
pub fn order(
    db: &ProfileDb,
    head: &RevRow,
    claimed_parent: Option<&str>,
    incoming_modified: Option<&str>,
) -> Order {
    // Lineage: a fast-forward from the head always wins.
    if claimed_parent == Some(head.id.as_str()) {
        return Order::Newer;
    }
    // A copy whose recorded parent is a later revision than the head can't be older than it.
    let head_ancestor = |rev: &str| -> bool {
        let mut cur = head.parent.clone();
        let mut guard = 0;
        while let Some(c) = cur {
            if c == rev {
                return true;
            }
            guard += 1;
            if guard > 10_000 {
                break;
            }
            cur = rev_row(db, &c).ok().flatten().and_then(|r| r.parent);
        }
        false
    };
    let forked = claimed_parent.map(head_ancestor).unwrap_or(false);
    match (
        head.doc_modified_at.as_deref().and_then(epoch_secs),
        incoming_modified.and_then(epoch_secs),
    ) {
        (Some(h), Some(i)) if i - h > SKEW_SECS => Order::Newer,
        (Some(h), Some(i)) if h - i > SKEW_SECS => Order::Older,
        (Some(_), Some(_)) => Order::Unclear,
        // Without document dates, a fork (two edits of one parent) can't be ordered safely.
        _ if forked => Order::Unclear,
        // A fresh arrival with no dates to compare is the newest thing File Butler has seen.
        _ => Order::Newer,
    }
}

// ------------------------------------------------------------------------------------------------
// Writes

fn ensure_resource(r: &Revs, id: &Identity) -> Result<String, String> {
    let rid = if teaching(&id.ident_key) {
        shared_id(r.db, "resources", &[&id.ident_key])
    } else {
        new_id()
    };
    r.db.conn
        .execute(
            "INSERT INTO resources (id, title, doc_type, scope, created_at, ident_key) VALUES (?1,?2,?3,?4,?5,?6)",
            params![rid, id.title, id.doc_type, id.scope, now(), id.ident_key],
        )
        .map_err(e2s)?;
    Ok(rid)
}

fn ensure_variant(r: &Revs, resource_id: &str, id: &Identity) -> Result<String, String> {
    if let Some(v) = variant_id(r.db, resource_id, id).map_err(e2s)? {
        return Ok(v);
    }
    let vid = if teaching(&id.ident_key) {
        let key = if id.is_key { "key" } else { "" };
        shared_id(r.db, "variants", &[resource_id, key, &id.version, &id.differentiation])
    } else {
        new_id()
    };
    r.db.conn
        .execute(
            "INSERT INTO variants (id, resource_id, is_key, version_letter, differentiation) VALUES (?1,?2,?3,?4,?5)",
            params![vid, resource_id, id.is_key as i64, id.version, id.differentiation],
        )
        .map_err(e2s)?;
    Ok(vid)
}

/// Replace `path` with a stamped copy of itself. Returns the new hash, or `None` when the file
/// can't be stamped (not Office, or the package couldn't be rewritten); the original is untouched.
fn stamp_in_place(path: &Path, stamp: &Stamp) -> Option<String> {
    if !docprops::stampable(path) {
        return None;
    }
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(".butler-stamp");
    let tmp = PathBuf::from(tmp);
    if docprops::write_stamped(path, &tmp, stamp).is_err() {
        let _ = fs::remove_file(&tmp);
        return None;
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(&tmp);
        return None;
    }
    sha256_file(path).ok()
}

fn mtime_size(p: &Path) -> (i64, i64) {
    (
        fs::metadata(p).map(|m| m.len() as i64).unwrap_or(0),
        index::mtime_ms(p),
    )
}

/// Changes that are kept together: on their own, or inside a caller's transaction (the sweep batches
/// adoptions). Rolled back unless committed.
struct Savepoint<'a> {
    db: &'a ProfileDb,
    /// Not inside another transaction. It takes the write lock at once then, and waits its turn for it:
    /// changes that read first are refused ("database is locked") when another connection wrote in between.
    alone: bool,
    done: bool,
}

impl<'a> Savepoint<'a> {
    fn new(db: &'a ProfileDb) -> Result<Self, String> {
        let alone = db.conn.is_autocommit();
        db.conn
            .execute_batch(if alone { "BEGIN IMMEDIATE" } else { "SAVEPOINT reg" })
            .map_err(e2s)?;
        Ok(Savepoint { db, alone, done: false })
    }
    fn commit(mut self) -> Result<(), String> {
        self.db
            .conn
            .execute_batch(if self.alone { "COMMIT" } else { "RELEASE reg" })
            .map_err(e2s)?;
        self.done = true;
        Ok(())
    }
}

impl Drop for Savepoint<'_> {
    fn drop(&mut self) {
        if !self.done {
            let _ = self.db.conn.execute_batch(if self.alone {
                "ROLLBACK"
            } else {
                "ROLLBACK TO reg; RELEASE reg"
            });
        }
    }
}

pub struct Registered {
    pub resource_id: String,
    pub file_id: String,
    pub revision_id: String,
    pub sha: String,
}

/// Register a file that is already at `rel` in the library as a new resource file (new resource,
/// or a new variant/format of `attach`). `stamp`: write the identity into Office files. `adopt`:
/// the file was already in the library (stored by hard link where possible, never stamped).
pub fn register(
    r: &Revs,
    rel: &str,
    sha: &str,
    id: &Identity,
    attach: Option<&str>,
    stamp: bool,
    adopt: bool,
) -> Result<Registered, String> {
    let seen = Seen::read(&r.lib.resolve(rel).map_err(e2s)?);
    register_seen(r, rel, sha, id, attach, stamp, adopt, &seen)
}

/// What a document says about itself. Read before anything is locked: opening a file can take a while.
struct Seen {
    modified: Option<String>,
    revision: Option<String>,
}

impl Seen {
    fn read(abs: &Path) -> Self {
        Seen {
            modified: docprops::read(abs).and_then(|p| p.modified),
            revision: docprops::read_stamp(abs).and_then(|s| s.revision),
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn register_seen(
    r: &Revs,
    rel: &str,
    sha: &str,
    id: &Identity,
    attach: Option<&str>,
    stamp: bool,
    adopt: bool,
    seen: &Seen,
) -> Result<Registered, String> {
    let abs = r.lib.resolve(rel).map_err(e2s)?;
    let tx = Savepoint::new(r.db)?;
    let resource_id = match attach {
        Some(a) => a.to_string(),
        None => ensure_resource(r, id)?,
    };
    let variant = ensure_variant(r, &resource_id, id)?;
    if file_in_variant(r.db, &variant, id).map_err(e2s)?.is_some() {
        // Two library files can't both be this variant+format: keep the newcomer as its own resource.
        drop(tx);
        if attach.is_some() {
            return register_seen(r, rel, sha, id, None, stamp, adopt, seen);
        }
        return Err("that variant already has a file in this format".into());
    }
    let (file_id, rev_id) = if teaching(&id.ident_key) {
        let f = shared_id(r.db, "resource_files", &[&variant, &id.extension]);
        // A document File Butler stamped on another PC says which version it is.
        let v = seen
            .revision
            .clone()
            .filter(|c| adopt && ulid::Ulid::from_string(c).is_ok() && free_id(r.db, "revisions", c))
            .unwrap_or_else(|| shared_id(r.db, "revisions", &[&f, sha]));
        (f, v)
    } else {
        (new_id(), new_id())
    };
    let mut final_sha = sha.to_string();
    // A document in Google Drive is saved exactly as it was checked, in one write.
    if stamp && !adopt && !r.lib.is_in_drive() {
        if let Some(h) = stamp_in_place(
            &abs,
            &Stamp {
                resource_id: Some(resource_id.clone()),
                variant: Some(variant.clone()),
                revision: Some(rev_id.clone()),
            },
        ) {
            final_sha = h;
        }
    }
    let (srel, kind) = keep_copy(r, &abs, &resource_id, &rev_id, &id.extension, &final_sha, adopt)?;
    let (size, mtime) = mtime_size(&abs);
    r.db.conn
        .execute(
            "INSERT INTO resource_files (id, variant_id, format_role, extension, current_path, current_revision_id, seen_size, seen_mtime_ms) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![file_id, variant, id.format_role, id.extension, rel, rev_id, size, mtime],
        )
        .map_err(e2s)?;
    r.db.conn
        .execute(
            "INSERT INTO revisions (id, resource_file_id, parent_revision_id, sha256, size, store_path, device_id, observed_at, doc_modified_at, provenance, pinned, state, file_name, claimed_parent, store_kind)
             VALUES (?1,?2,NULL,?3,?4,?5,?6,?7,?8,?9,0,'current',?10,?11,?12)",
            params![rev_id, file_id, final_sha, size, srel, device_id(r.db), now(), seen.modified, if adopt { "manual" } else { "ingest" }, name_of(rel), seen.revision, kind],
        )
        .map_err(e2s)?;
    note_hash(r.db, &final_sha, size, &rev_id).map_err(e2s)?;
    if final_sha != sha {
        note_hash(r.db, sha, size, &rev_id).map_err(e2s)?;
    }
    tx.commit()?;
    if !adopt || final_sha != sha {
        let _ = index::add(r.db, r.lib, rel);
    }
    Ok(Registered {
        resource_id,
        file_id,
        revision_id: rev_id,
        sha: final_sha,
    })
}

/// The current file differs from its recorded head (saved in place outside File Butler): record it.
/// Returns the new head, or the old one when nothing changed.
fn capture_in_place(r: &Revs, f: &FileRow) -> Result<Option<RevRow>, String> {
    let abs = r.lib.resolve(&f.current_path).map_err(e2s)?;
    if !abs.exists() || drive_save::waiting(r.db, &f.current_path) {
        return Ok(f.head.clone());
    }
    let sha = sha256_file(&abs).map_err(e2s)?;
    if f.head.as_ref().map(|h| h.sha == sha).unwrap_or(false) {
        return Ok(f.head.clone());
    }
    let rev_id = shared_id(r.db, "revisions", &[&f.id, &sha]);
    let ext = split_name(name_of(&f.current_path)).1;
    let (srel, kind) = keep_copy(r, &abs, &f.resource_id, &rev_id, &ext, &sha, false)?;
    let (size, mtime) = mtime_size(&abs);
    let modified = docprops::read(&abs).and_then(|p| p.modified);
    let claimed = docprops::read_stamp(&abs).and_then(|s| s.revision);
    // Another connection (the backup worker or the intake engine) may be recording the same edit:
    // take the write lock, and re-check the head inside it so the edit is recorded exactly once.
    r.db.conn.execute_batch("BEGIN IMMEDIATE").map_err(e2s)?;
    let still: Option<(Option<String>, Option<String>)> = r
        .db
        .conn
        .query_row("SELECT f.current_revision_id, rv.sha256 FROM resource_files f LEFT JOIN revisions rv ON rv.id=f.current_revision_id WHERE f.id=?1", [&f.id], |x| Ok((x.get(0)?, x.get(1)?)))
        .optional()
        .map_err(|e| { let _ = r.db.conn.execute_batch("ROLLBACK"); e2s(e) })?;
    let head_now = still.as_ref().and_then(|(id, _)| id.clone());
    if head_now != f.head.as_ref().map(|h| h.id.clone())
        || still.as_ref().and_then(|(_, s)| s.as_deref()) == Some(sha.as_str())
    {
        let _ = r.db.conn.execute_batch("ROLLBACK");
        // The other connection may have recorded this very version, with this stored copy.
        if let (true, Some(srel)) = (free_id(r.db, "revisions", &rev_id), &srel) {
            let _ = fs::remove_file(r.lib.place(srel));
        }
        return match head_now {
            Some(h) => rev_row(r.db, &h).map_err(e2s),
            None => Ok(None),
        };
    }
    let res = (|| -> Result<(), String> {
        r.db.conn.execute("UPDATE revisions SET state='archived' WHERE resource_file_id=?1 AND state='current'", [&f.id]).map_err(e2s)?;
        r.db.conn
        .execute(
            "INSERT INTO revisions (id, resource_file_id, parent_revision_id, sha256, size, store_path, device_id, observed_at, doc_modified_at, provenance, pinned, state, file_name, claimed_parent, store_kind)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'in-place',0,'current',?10,?11,?12)",
            params![rev_id, f.id, f.head.as_ref().map(|h| h.id.clone()), sha, size, srel, device_id(r.db), now(), modified, name_of(&f.current_path), claimed, kind],
        )
        .map_err(e2s)?;
        r.db.conn.execute("UPDATE resource_files SET current_revision_id=?1, seen_size=?2, seen_mtime_ms=?3 WHERE id=?4", params![rev_id, size, mtime, f.id]).map_err(e2s)?;
        note_hash(r.db, &sha, size, &rev_id).map_err(e2s)?;
        Ok(())
    })();
    match res {
        Ok(()) => r.db.conn.execute_batch("COMMIT").map_err(e2s)?,
        Err(e) => {
            let _ = r.db.conn.execute_batch("ROLLBACK");
            return Err(e);
        }
    }
    let _ = index::add(r.db, r.lib, &f.current_path);
    let _ = r.db.log_activity(
        "revision.in-place",
        &format!("Recorded an edit made in place: {}", f.current_path),
        Some(&f.id),
    );
    rev_row(r.db, &rev_id).map_err(e2s)
}

/// The document as it is and where it is now: the other PC (or Word, or File Explorer) may have edited,
/// renamed or moved it since the last library check. An edit made in place is recorded first.
pub fn up_to_date(r: &Revs, file_id: &str) -> Result<Option<FileRow>, String> {
    let row = || file_by_id(r.db, file_id).map_err(e2s);
    let Some(mut f) = row()? else { return Ok(None) };
    if r.lib.reachable() && !r.lib.place(&f.current_path).exists() {
        sweep(r)?;
        let Some(now) = row()? else { return Ok(None) };
        f = now;
    }
    capture_in_place(r, &f)?;
    row()
}

/// How a new revision arrived.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provenance {
    Ingest,
    Restore,
    /// Fetched from the backup because another computer has a newer revision.
    Refresh,
    /// A Content Factory job's output, filed by the File command. Recorded as an ingest; the job's
    /// copy is never released: it stays in the job folder (ADR-0022 §6).
    Generated,
}

/// Make `src` (bytes `sha`) the current content of resource file `file_id`.
///
/// In Google Drive (`Library::is_in_drive`) steps 2 to 4 are one write into the document itself.
///
/// Order of operations: (1) the content being replaced is captured and verified in the store;
/// (2) the new content is copied to a temporary file beside the current one and verified, stamped
/// if allowed; (3) the new content is stored and verified; (4) the temporary file replaces the
/// current file; (5) the database records it; (6) the incoming source is released (ingest only);
/// (7) old revisions are pruned to current + 5.
pub fn apply(
    r: &Revs,
    file_id: &str,
    src: &Path,
    sha: &str,
    prov: Provenance,
    stamp: bool,
) -> Result<String, String> {
    apply_as(r, file_id, src, sha, prov, stamp, None)
}

/// As `apply`, keeping a revision id chosen elsewhere (a refresh keeps the other computer's id so
/// both computers' revision chains stay identical).
pub fn apply_as(
    r: &Revs,
    file_id: &str,
    src: &Path,
    sha: &str,
    prov: Provenance,
    stamp: bool,
    keep_id: Option<&str>,
) -> Result<String, String> {
    apply_guarded(r, file_id, src, sha, prov, stamp, (keep_id, None, None))
}

pub(crate) fn apply_synced(
    r: &Revs,
    file_id: &str,
    src: &Path,
    sha: &str,
    id: &str,
    expected: &str,
) -> Result<String, String> {
    apply_guarded(
        r,
        file_id,
        src,
        sha,
        Provenance::Refresh,
        false,
        (Some(id), Some(expected), None),
    )
}

/// An explicit PC replacement is scoped to the reviewed location and bytes.
pub(crate) fn replace_pc(
    r: &Revs,
    file_id: &str,
    rel: &str,
    approved: &str,
    src: &Path,
    sha: &str,
) -> Result<String, String> {
    let f = file_by_id(r.db, file_id)
        .map_err(e2s)?
        .ok_or("File no longer tracked")?;
    if f.current_path != rel {
        return Err("The library file moved. Try again.".into());
    }
    let head = capture_in_place(r, &f)?
        .filter(|h| h.sha == approved)
        .ok_or("The library copy changed. Try again.")?;
    apply_guarded(
        r,
        file_id,
        src,
        sha,
        Provenance::Generated,
        stamping_enabled(r.db),
        (None, Some(&head.id), Some(rel)),
    )
}

fn apply_guarded(
    r: &Revs,
    file_id: &str,
    src: &Path,
    sha: &str,
    prov: Provenance,
    stamp: bool,
    (keep_id, expected, path): (Option<&str>, Option<&str>, Option<&str>),
) -> Result<String, String> {
    let f = file_by_id(r.db, file_id)
        .map_err(e2s)?
        .ok_or("That document is no longer tracked")?;
    if path.is_some_and(|p| p != f.current_path) {
        return Err("The library file moved. Try again.".into());
    }
    let head = capture_in_place(r, &f)?;
    let cur = r.lib.resolve(&f.current_path).map_err(e2s)?;
    if expected.is_some() && expected != head.as_ref().map(|h| h.id.as_str()) {
        return Err("The local copy changed during sync. Both versions kept.".into());
    }
    // (1) The bytes being replaced must be safe in the store first.
    if let (Some(h), true) = (&head, cur.exists()) {
        if stored_ok(r.lib, h).is_none() {
            let ext = split_name(name_of(&f.current_path)).1;
            let srel = store_rel(&f.resource_id, &h.id, &ext);
            store_copy(r.lib, &cur, &srel, &h.sha, false)?;
            r.db.conn
                .execute(
                    "UPDATE revisions SET store_path=?1, store_kind='copy' WHERE id=?2",
                    params![srel, h.id],
                )
                .map_err(e2s)?;
        }
    }
    // (2) Stage the new content beside the current file.
    if sha256_file(src).map_err(e2s)? != sha {
        return Err(
            "The incoming file changed while it was being processed; nothing was replaced".into(),
        );
    }
    let rev_id = keep_id
        .map(String::from)
        .unwrap_or_else(|| shared_id(r.db, "revisions", &[&f.id, sha]));
    // In Google Drive the new version is written into the document itself (one write; Google keeps
    // its link and its history). On this PC it is staged, stored, then swapped in.
    let (new_sha, srel, saved) = if r.lib.is_in_drive() {
        let over = match &head {
            Some(h) if cur.exists() => Some(h.sha.as_str()),
            _ => None,
        };
        let s = drive_save::save(r.db, r.lib, &f.current_path, src, sha, over)
            .map_err(|e| e.message(&f.current_path))?;
        (sha.to_string(), None, Some(s))
    } else {
        let (h, srel) = swap_in(r, &f, &head, &cur, src, sha, &rev_id, stamp, expected.is_some())?;
        (h, Some(srel), None)
    };
    // (5) Record.
    let (size, mtime) = mtime_size(&cur);
    let modified = docprops::read(&cur).and_then(|p| p.modified);
    let claimed = docprops::read_stamp(src).and_then(|s| s.revision);
    let tx = r.db.conn.unchecked_transaction().map_err(e2s)?;
    r.db.conn
        .execute(
            "UPDATE revisions SET state='archived' WHERE resource_file_id=?1 AND state='current'",
            [&f.id],
        )
        .map_err(e2s)?;
    r.db.conn
        .execute(
            "INSERT INTO revisions (id, resource_file_id, parent_revision_id, sha256, size, store_path, device_id, observed_at, doc_modified_at, provenance, pinned, state, file_name, claimed_parent, store_kind)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,'current',?11,?12,?13)",
            params![rev_id, f.id, head.as_ref().map(|h| h.id.clone()), new_sha, size, srel, device_id(r.db), now(), modified, match prov { Provenance::Ingest | Provenance::Generated => "ingest", Provenance::Restore => "restore", Provenance::Refresh => "refresh" }, name_of(&f.current_path), claimed, srel.as_ref().map(|_| "copy")],
        )
        .map_err(e2s)?;
    r.db.conn.execute("UPDATE resource_files SET current_revision_id=?1, seen_size=?2, seen_mtime_ms=?3 WHERE id=?4", params![rev_id, size, mtime, f.id]).map_err(e2s)?;
    r.db.conn
        .execute(
            "UPDATE resources SET archived=0 WHERE id=?1",
            [&f.resource_id],
        )
        .map_err(e2s)?;
    note_hash(r.db, &new_sha, size, &rev_id).map_err(e2s)?;
    if new_sha != sha {
        note_hash(r.db, sha, size, &rev_id).map_err(e2s)?;
    }
    tx.commit().map_err(e2s)?;
    if let Some(s) = saved {
        s.done();
    }
    let _ = index::add(r.db, r.lib, &f.current_path);
    // (6) Release the incoming source.
    if prov == Provenance::Ingest {
        if let Err(e) = r.release.release(src) {
            let _ = r.db.log_activity("revision.warning", &format!("The new version is filed, but its download couldn't be moved to the Recycle Bin: {e}"), Some(&f.id));
        }
    }
    // (7) Prune.
    prune(r, &f.id)?;
    Ok(rev_id)
}

/// Replace a library file on this PC: stage the new content beside it, store it, then swap it in.
/// Returns the new file's hash (File Butler's stamp changes it) and its stored copy.
#[allow(clippy::too_many_arguments)]
fn swap_in(
    r: &Revs,
    f: &FileRow,
    head: &Option<RevRow>,
    cur: &Path,
    src: &Path,
    sha: &str,
    rev_id: &str,
    stamp: bool,
    guarded: bool,
) -> Result<(String, String), String> {
    if let Some(d) = cur.parent() {
        fs::create_dir_all(d).map_err(e2s)?;
    }
    let tmp = crate::txn::staging_path(cur);
    let mut staged = false;
    if stamp && docprops::stampable(cur) {
        staged = docprops::write_stamped(
            src,
            &tmp,
            &Stamp {
                resource_id: Some(f.resource_id.clone()),
                variant: Some(f.variant_id.clone()),
                revision: Some(rev_id.to_string()),
            },
        )
        .is_ok();
    }
    if !staged {
        let _ = fs::remove_file(&tmp);
        fs::copy(src, &tmp).map_err(e2s)?;
    }
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&tmp)
        .and_then(|x| x.sync_all())
        .map_err(e2s)?;
    let new_sha = sha256_file(&tmp).map_err(e2s)?;
    if !staged && new_sha != sha {
        let _ = fs::remove_file(&tmp);
        return Err("The staged copy didn't match; nothing was replaced".into());
    }
    // (3) Store it.
    let ext = split_name(name_of(&f.current_path)).1;
    let srel = store_rel(&f.resource_id, rev_id, &ext);
    if let Err(e) = store_copy(r.lib, &tmp, &srel, &new_sha, false) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    if guarded && sha256_file(cur).ok().as_ref() != head.as_ref().map(|h| &h.sha) {
        let _ = fs::remove_file(&tmp);
        return Err("The local copy changed before replacement.".into());
    }
    // (4) Replace. If the file is open in Word this fails and nothing has changed.
    if let Err(e) = fs::rename(&tmp, cur) {
        let _ = fs::remove_file(&tmp);
        let _ = fs::remove_file(r.lib.place(&srel));
        return Err(format!(
            "Couldn't replace {}: {}",
            f.current_path,
            crate::txn::explain_io(&e)
        ));
    }
    Ok((new_sha, srel))
}

/// Keep an incoming copy that is *older* than the current file as history, without replacing it.
pub fn keep_as_history(r: &Revs, file_id: &str, src: &Path, sha: &str) -> Result<String, String> {
    let f = file_by_id(r.db, file_id)
        .map_err(e2s)?
        .ok_or("That document is no longer tracked")?;
    let rev_id = new_id();
    let ext = split_name(name_of(&f.current_path)).1;
    let srel = store_rel(&f.resource_id, &rev_id, &ext);
    store_copy(r.lib, src, &srel, sha, false)?;
    let size = fs::metadata(src).map(|m| m.len() as i64).unwrap_or(0);
    let modified = docprops::read(src).and_then(|p| p.modified);
    let claimed = docprops::read_stamp(src).and_then(|s| s.revision);
    r.db.conn
        .execute(
            "INSERT INTO revisions (id, resource_file_id, parent_revision_id, sha256, size, store_path, device_id, observed_at, doc_modified_at, provenance, pinned, state, file_name, claimed_parent, store_kind)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'ingest',0,'archived',?10,?11,'copy')",
            params![rev_id, f.id, Option::<String>::None, sha, size, srel, device_id(r.db), now(), modified, src.file_name().map(|n| n.to_string_lossy().to_string()), claimed],
        )
        .map_err(e2s)?;
    note_hash(r.db, sha, size, &rev_id).map_err(e2s)?;
    if let Err(e) = r.release.release(src) {
        let _ = r.db.log_activity(
            "revision.warning",
            &format!("Kept an older copy in history, but couldn't recycle the download: {e}"),
            Some(&f.id),
        );
    }
    prune(r, &f.id)?;
    Ok(rev_id)
}

/// Keep the current revision plus the newest `KEEP_PREVIOUS` unpinned earlier ones. Older stored
/// copies go to the Recycle Bin (recoverable) and their revisions are marked `pruned`.
pub fn prune(r: &Revs, file_id: &str) -> Result<u32, String> {
    let olds: Vec<(String, Option<String>)> = {
        let mut q = r
            .db
            .conn
            .prepare("SELECT id, store_path FROM revisions WHERE resource_file_id=?1 AND state='archived' AND pinned=0 ORDER BY observed_at DESC, id DESC")
            .map_err(e2s)?;
        let v = q
            .query_map([file_id], |x| Ok((x.get(0)?, x.get(1)?)))
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        v
    };
    let mut n = 0;
    for (id, store) in olds.into_iter().skip(KEEP_PREVIOUS) {
        if let Some(s) = store {
            let p = r.lib.place(&s);
            if p.exists() {
                r.release
                    .release(&p)
                    .map_err(|e| format!("Couldn't move an old version to the Recycle Bin: {e}"))?;
            }
        }
        r.db.conn
            .execute(
                "UPDATE revisions SET state='pruned', store_path=NULL WHERE id=?1",
                [&id],
            )
            .map_err(e2s)?;
        n += 1;
    }
    if n > 0 {
        let _ = r.db.log_activity(
            "revision.pruned",
            &format!(
                "Moved {n} old version{} to the Recycle Bin (current + {KEEP_PREVIOUS} kept)",
                if n == 1 { "" } else { "s" }
            ),
            Some(file_id),
        );
    }
    Ok(n)
}

/// Make an earlier revision current again. The current content is kept in history first.
pub fn restore(r: &Revs, revision_id: &str, stamp: bool) -> Result<String, String> {
    let (file_id, state): (String, String) =
        r.db.conn
            .query_row(
                "SELECT resource_file_id, state FROM revisions WHERE id=?1",
                [revision_id],
                |x| Ok((x.get(0)?, x.get(1)?)),
            )
            .optional()
            .map_err(e2s)?
            .ok_or("That version doesn't exist")?;
    if state == "current" {
        return Err("That version is already the current one".into());
    }
    if state == "pruned" {
        return Err(
            "That version was moved to the Recycle Bin. Restore it from there first.".into(),
        );
    }
    let rev = rev_row(r.db, revision_id).map_err(e2s)?.ok_or("missing")?;
    let src = stored_ok(r.lib, &rev)
        .ok_or("The stored copy of that version is missing or damaged, so it can't be restored")?;
    let new_id = apply(r, &file_id, &src, &rev.sha, Provenance::Restore, stamp)?;
    let path: String =
        r.db.conn
            .query_row(
                "SELECT current_path FROM resource_files WHERE id=?1",
                [&file_id],
                |x| x.get(0),
            )
            .map_err(e2s)?;
    let _ = r.db.log_activity(
        "revision.restored",
        &format!("Restored an earlier version of {path}"),
        Some(&file_id),
    );
    Ok(new_id)
}

pub fn set_pinned(db: &ProfileDb, revision_id: &str, pinned: bool) -> Result<(), String> {
    let n = db
        .conn
        .execute(
            "UPDATE revisions SET pinned=?1 WHERE id=?2 AND state!='pruned'",
            params![pinned as i64, revision_id],
        )
        .map_err(e2s)?;
    if n == 0 {
        return Err("That version can't be pinned".into());
    }
    Ok(())
}

// ------------------------------------------------------------------------------------------------
// Library moves and the consistency sweep

/// A library file or folder moved from `old` to `new` (library-relative). Keeps identity attached,
/// and counts the move so a linked PC can tell that this is the newest location (sync).
pub fn on_moved(db: &ProfileDb, old: &str, new: &str) {
    let _ = db.conn.execute(
        "UPDATE resource_files SET current_path = ?2 || substr(current_path, length(?1) + 1), location_seq = location_seq + 1 WHERE current_path = ?1 OR substr(current_path, 1, length(?1) + 1) = ?1 || '/'",
        params![old, new],
    );
}

/// A library file or folder went to the Recycle Bin: its resources are archived (history stays), and
/// the lists of what's in the library no longer have it.
pub fn on_recycled(db: &ProfileDb, rel: &str) {
    let _ = db.conn.execute(
        "DELETE FROM library_files WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/'",
        [rel],
    );
    let _ = db.conn.execute(
        "UPDATE resources SET archived=1 WHERE id IN (SELECT v.resource_id FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE f.current_path = ?1 OR substr(f.current_path, 1, length(?1) + 1) = ?1 || '/')",
        [rel],
    );
}

#[derive(Debug, Default, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SweepStats {
    pub adopted: u32,
    pub in_place: u32,
    pub moved: u32,
    pub missing: u32,
}

/// A document is at another library path now.
fn follow(r: &Revs, file_id: &str, to: &str) -> Result<(), String> {
    r.db.conn
        .execute(
            "UPDATE resource_files SET current_path=?1, location_seq=location_seq+1 WHERE id=?2",
            params![to, file_id],
        )
        .map(|_| ())
        .map_err(e2s)
}

/// Which gone documents are untracked ones now, by name alone: the same course, code, type, key,
/// version, topic and format. Only one to one; two of either are left as they are.
fn moved_and_edited(r: &Revs, gone: &[(String, String)]) -> Result<Vec<(String, String)>, String> {
    if gone.is_empty() {
        return Ok(vec![]);
    }
    let same = |rel: &str| {
        let i = identity(r.pack, rel, course_of_path(r.pack, rel).as_deref());
        teaching(&i.ident_key).then_some((i.ident_key, i.is_key, i.version, i.differentiation, i.extension))
    };
    let mut q = r
        .db
        .conn
        .prepare("SELECT path FROM library_files WHERE path NOT IN (SELECT current_path FROM resource_files)")
        .map_err(e2s)?;
    let new: Vec<String> = q
        .query_map([], |x| x.get(0))
        .map_err(e2s)?
        .collect::<Result<_, _>>()
        .map_err(e2s)?;
    let mut by: HashMap<_, (Vec<&String>, Vec<&String>)> = HashMap::new();
    for (id, path) in gone {
        if let Some(k) = same(path) {
            by.entry(k).or_default().0.push(id);
        }
    }
    for path in &new {
        if let Some(e) = same(path).and_then(|k| by.get_mut(&k)) {
            e.1.push(path);
        }
    }
    Ok(by
        .into_values()
        .filter(|(g, n)| g.len() == 1 && n.len() == 1)
        .map(|(g, n)| (g[0].clone(), n[0].clone()))
        .collect())
}

/// Bring the registry in line with the library (DATA_MODEL §Integrity): adopt files that aren't
/// tracked yet, record edits made in place, follow files moved outside File Butler, and archive
/// resources whose files are gone. Nothing in the library is changed by a sweep.
pub fn sweep(r: &Revs) -> Result<SweepStats, String> {
    let mut st = SweepStats::default();
    if !r.lib.reachable() {
        return Ok(st); // Google Drive is closed: the documents are out of reach, not gone
    }
    drive_save::finish(r.db, r.lib);
    index::refresh(r.db, r.lib).map_err(e2s)?;
    let files: Vec<(String, String, Option<i64>, Option<i64>)> = {
        let mut q =
            r.db.conn
                .prepare("SELECT id, current_path, seen_size, seen_mtime_ms FROM resource_files")
                .map_err(e2s)?;
        let v = q
            .query_map([], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?, x.get(3)?)))
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        v
    };
    let mut gone: Vec<(String, String)> = vec![];
    for (id, path, size, mtime) in files {
        if !index::loaded(r.lib, &path) {
            continue; // Google Drive hasn't loaded that course yet: unknown, not gone
        }
        let abs = r.lib.root().join(&path);
        if abs.exists() {
            let (s, m) = mtime_size(&abs);
            if Some(s) != size || Some(m) != mtime {
                let f = file_by_id(r.db, &id).map_err(e2s)?.ok_or("vanished")?;
                let before = f.head.as_ref().map(|h| h.id.clone());
                let after = capture_in_place(r, &f)?.map(|h| h.id);
                if after != before {
                    st.in_place += 1;
                    prune(r, &id)?;
                } else {
                    r.db.conn
                        .execute(
                            "UPDATE resource_files SET seen_size=?1, seen_mtime_ms=?2 WHERE id=?3",
                            params![s, m, id],
                        )
                        .map_err(e2s)?;
                }
            }
            continue;
        }
        // Gone from its path: moved (same bytes elsewhere, untracked), or removed.
        let head_sha: Option<String> = r
            .db
            .conn
            .query_row("SELECT r.sha256 FROM resource_files f JOIN revisions r ON r.id=f.current_revision_id WHERE f.id=?1", [&id], |x| x.get(0))
            .optional()
            .map_err(e2s)?;
        let moved_to: Option<String> = match &head_sha {
            Some(sha) => r
                .db
                .conn
                .query_row(
                    "SELECT path FROM library_files WHERE sha256=?1 AND path NOT IN (SELECT current_path FROM resource_files) ORDER BY path LIMIT 1",
                    [sha],
                    |x| x.get(0),
                )
                .optional()
                .map_err(e2s)?,
            None => None,
        };
        match moved_to {
            Some(np) => {
                follow(r, &id, &np)?;
                st.moved += 1;
            }
            None => gone.push((id, path)),
        }
    }
    // Moved and edited since the last look (both on the other PC, say): the bytes don't tell, but the
    // name does, when one document is gone and one new one is the same document by name and course.
    for (id, np) in moved_and_edited(r, &gone)? {
        follow(r, &id, &np)?;
        if let Some(f) = file_by_id(r.db, &id).map_err(e2s)? {
            capture_in_place(r, &f)?;
            prune(r, &id)?;
        }
        gone.retain(|(g, _)| *g != id);
        st.moved += 1;
    }
    for (id, _) in &gone {
        let n = r
            .db
            .conn
            .execute("UPDATE resources SET archived=1 WHERE archived=0 AND id=(SELECT v.resource_id FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE f.id=?1)", [id])
            .map_err(e2s)?;
        st.missing += n as u32;
    }
    // Adopt untracked library files.
    let untracked: Vec<(String, String)> = {
        let mut q = r
            .db
            .conn
            .prepare("SELECT path, sha256 FROM library_files WHERE path NOT IN (SELECT current_path FROM resource_files) ORDER BY path")
            .map_err(e2s)?;
        let v = q
            .query_map([], |x| Ok((x.get(0)?, x.get(1)?)))
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        v
    };
    // Adoption in batches, each in one commit. What the files say about themselves is read before the
    // lock is taken, and it's held for a moment only: a document being saved meanwhile waits for it.
    let mut left = &untracked[..];
    while !left.is_empty() {
        let batch = &left[..left.len().min(250)];
        let seen: Vec<Option<Seen>> = batch
            .iter()
            .map(|(path, _)| r.lib.resolve(path).ok().map(|p| Seen::read(&p)))
            .collect();
        let alone = r.db.conn.is_autocommit();
        let tx = alone.then(|| r.db.conn.unchecked_transaction().ok()).flatten();
        let (since, mut n) = (Instant::now(), 0);
        for ((path, sha), seen) in batch.iter().zip(&seen) {
            if n > 0 && since.elapsed() > LOCKED_AT_MOST {
                break;
            }
            n += 1;
            // The engine and the backup look through the library side by side: what the other one has
            // started tracking meanwhile is done.
            let tracked: bool = r
                .db
                .conn
                .query_row("SELECT EXISTS(SELECT 1 FROM resource_files WHERE current_path=?1)", [path], |x| x.get(0))
                .map_err(e2s)?;
            if tracked {
                continue;
            }
            let course = course_of_path(r.pack, path);
            let id = identity(r.pack, path, course.as_deref());
            // Adoption attaches formats/variants to a resource only when exactly one resource has this
            // identity; it never turns a file into a revision of another.
            let attach: Option<String> = {
                let mut q =
                    r.db.conn
                        .prepare("SELECT id FROM resources WHERE ident_key=?1 AND archived=0 LIMIT 2")
                        .map_err(e2s)?;
                let v: Vec<String> = q
                    .query_map([&id.ident_key], |x| x.get(0))
                    .map_err(e2s)?
                    .collect::<Result<_, _>>()
                    .map_err(e2s)?;
                if v.len() == 1 {
                    v.into_iter().next()
                } else {
                    None
                }
            };
            let Some(seen) = seen else { continue };
            match register_seen(r, path, sha, &id, attach.as_deref(), false, true, seen) {
                Ok(_) => st.adopted += 1,
                Err(e) => {
                    let _ = r.db.log_activity(
                        "resource.warning",
                        &format!("Couldn't start tracking {path}: {e}"),
                        None,
                    );
                }
            }
        }
        if let Some(tx) = tx {
            tx.commit().map_err(e2s)?;
        }
        left = &left[n..];
        if alone && !left.is_empty() {
            std::thread::sleep(TURN);
        }
    }
    // A document that's back in the library (put back, or copied in again) is one of its documents
    // again, with the history it had.
    r.db.conn
        .execute(
            "UPDATE resources SET archived=0 WHERE archived=1
             AND EXISTS(SELECT 1 FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE v.resource_id=resources.id)
             AND NOT EXISTS(SELECT 1 FROM resource_files f JOIN variants v ON v.id=f.variant_id
                            WHERE v.resource_id=resources.id AND f.current_path NOT IN (SELECT path FROM library_files))",
            [],
        )
        .map_err(e2s)?;
    if st.adopted + st.in_place + st.moved + st.missing > 0 {
        let _ = r.db.log_activity(
            "resource.sweep",
            &format!(
                "Library check: {} newly tracked, {} edited in place, {} moved, {} missing",
                st.adopted, st.in_place, st.moved, st.missing
            ),
            None,
        );
    }
    Ok(st)
}

// ------------------------------------------------------------------------------------------------
// Reads for the UI

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RevisionInfo {
    pub id: String,
    pub observed_at: String,
    pub doc_modified_at: Option<String>,
    #[ts(type = "number")]
    pub size: i64,
    /// "ingest" | "in-place" | "restore" | "manual"
    pub provenance: String,
    /// "current" | "archived" | "pruned" | "conflict"
    pub state: String,
    pub pinned: bool,
    pub file_name: Option<String>,
    /// Stored copy present and intact.
    pub restorable: bool,
    pub this_device: bool,
    /// Where it came from, when that was a Content Factory job: "Content Factory job 9EER30,
    /// WorkWork commit 8c102fa".
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FormatInfo {
    pub path: String,
    pub format_role: String,
    pub extension: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FileHistory {
    pub resource_id: String,
    pub file_id: String,
    pub title: String,
    /// "Answer key", "Version B", "Modified"… empty for the main variant.
    pub variant: String,
    /// Other formats of the same variant (e.g. the PDF of this Word file).
    pub formats: Vec<FormatInfo>,
    /// Other variants of the same resource (key, versions, differentiated copies).
    pub siblings: Vec<FormatInfo>,
    pub revisions: Vec<RevisionInfo>,
    pub keep: u32,
}

fn variant_label(is_key: bool, version: &str, diff: &str) -> String {
    let mut parts = Vec::new();
    if !version.is_empty() {
        parts.push(format!("Version {version}"));
    }
    if is_key {
        parts.push("Answer key".into());
    }
    if !diff.is_empty() {
        parts.push(diff.to_string());
    }
    parts.join(" · ")
}

pub fn history(r: &Revs, rel: &str) -> Result<Option<FileHistory>, String> {
    let Some(f) = file_by_path(r.db, rel).map_err(e2s)? else {
        return Ok(None);
    };
    let (title, is_key, version, diff): (String, bool, String, String) = r
        .db
        .conn
        .query_row(
            "SELECT res.title, v.is_key, v.version_letter, v.differentiation FROM variants v JOIN resources res ON res.id=v.resource_id WHERE v.id=?1",
            [&f.variant_id],
            |x| Ok((x.get(0)?, x.get::<_, i64>(1)? != 0, x.get(2)?, x.get(3)?)),
        )
        .map_err(e2s)?;
    let fmt = |sql: &str, arg: &str, not: &str| -> Result<Vec<FormatInfo>, String> {
        let mut q = r.db.conn.prepare(sql).map_err(e2s)?;
        let v = q
            .query_map(params![arg, not], |x| {
                Ok(FormatInfo {
                    path: x.get(0)?,
                    format_role: x.get(1)?,
                    extension: x.get(2)?,
                })
            })
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        Ok(v)
    };
    let formats = fmt("SELECT current_path, format_role, extension FROM resource_files WHERE variant_id=?1 AND id!=?2 ORDER BY format_role", &f.variant_id, &f.id)?;
    let siblings = fmt(
        "SELECT f.current_path, f.format_role, f.extension FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE v.resource_id=?1 AND v.id!=?2 ORDER BY f.current_path",
        &f.resource_id,
        &f.variant_id,
    )?;
    let me = device_id(r.db);
    let mut q = r
        .db
        .conn
        .prepare("SELECT r.id, r.observed_at, r.doc_modified_at, r.size, r.provenance, r.state, r.pinned, r.file_name, r.store_path, r.sha256, r.device_id, o.job_id, o.workwork_commit
                  FROM revisions r LEFT JOIN revision_origins o ON o.revision_id=r.id WHERE r.resource_file_id=?1 ORDER BY r.observed_at DESC, r.id DESC")
        .map_err(e2s)?;
    let revisions = q
        .query_map([&f.id], |x| {
            let store: Option<String> = x.get(8)?;
            let sha: String = x.get(9)?;
            let dev: String = x.get(10)?;
            let job: Option<String> = x.get(11)?;
            let commit: Option<String> = x.get(12)?;
            let origin = job.map(|j| {
                let short = &j[j.len().saturating_sub(6)..];
                match commit.as_deref().filter(|c| !c.is_empty()) {
                    Some(c) => format!(
                        "Fenix job {short}, WorkWork commit {}",
                        &c[..7.min(c.len())]
                    ),
                    None => format!("Fenix job {short}"),
                }
            });
            Ok((
                RevisionInfo {
                    id: x.get(0)?,
                    observed_at: x.get(1)?,
                    doc_modified_at: x.get(2)?,
                    size: x.get(3)?,
                    provenance: x.get(4)?,
                    state: x.get(5)?,
                    pinned: x.get::<_, i64>(6)? != 0,
                    file_name: x.get(7)?,
                    restorable: false,
                    this_device: dev == me,
                    origin,
                },
                store,
                sha,
            ))
        })
        .map_err(e2s)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(e2s)?
        .into_iter()
        .map(|(mut info, store, sha)| {
            info.restorable = info.state == "archived"
                && store
                    .map(|s| {
                        sha256_file(&r.lib.place(&s))
                            .map(|h| h == sha)
                            .unwrap_or(false)
                    })
                    .unwrap_or(false);
            info
        })
        .collect();
    Ok(Some(FileHistory {
        resource_id: f.resource_id,
        file_id: f.id,
        title,
        variant: variant_label(is_key, &version, &diff),
        formats,
        siblings,
        revisions,
        keep: KEEP_PREVIOUS as u32,
    }))
}

/// Number of kept versions (current + archived) for each tracked file in a folder.
pub fn revision_counts(db: &ProfileDb, folder: &str) -> Result<Vec<(String, u32)>, String> {
    let like = if folder.is_empty() {
        "%".to_string()
    } else {
        format!("{folder}/%")
    };
    let mut q = db
        .conn
        .prepare(
            "SELECT f.current_path, COUNT(r.id) FROM resource_files f JOIN revisions r ON r.resource_file_id=f.id AND r.state IN ('current','archived')
             WHERE f.current_path LIKE ?1 GROUP BY f.id",
        )
        .map_err(e2s)?;
    let v = q
        .query_map([like], |x| {
            Ok((x.get::<_, String>(0)?, x.get::<_, i64>(1)? as u32))
        })
        .map_err(e2s)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(e2s)?;
    Ok(v.into_iter()
        .filter(|(p, _)| parent_of(p) == folder)
        .collect())
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RecentRevision {
    pub path: String,
    pub title: String,
    pub revision_id: String,
    pub observed_at: String,
    pub provenance: String,
    pub versions: u32,
}

/// The latest new versions across the library, newest first (the Revisions view).
pub fn recent_revisions(db: &ProfileDb, limit: u32) -> Result<Vec<RecentRevision>, String> {
    let mut q = db
        .conn
        .prepare(
            "SELECT f.current_path, res.title, r.id, r.observed_at, r.provenance,
                    (SELECT COUNT(*) FROM revisions x WHERE x.resource_file_id=f.id AND x.state IN ('current','archived'))
             FROM revisions r JOIN resource_files f ON f.id=r.resource_file_id JOIN variants v ON v.id=f.variant_id JOIN resources res ON res.id=v.resource_id
             WHERE r.provenance IN ('ingest','in-place','restore') AND r.parent_revision_id IS NOT NULL
             ORDER BY r.observed_at DESC, r.id DESC LIMIT ?1",
        )
        .map_err(e2s)?;
    let v = q
        .query_map([limit], |x| {
            Ok(RecentRevision {
                path: x.get(0)?,
                title: x.get(1)?,
                revision_id: x.get(2)?,
                observed_at: x.get(3)?,
                provenance: x.get(4)?,
                versions: x.get::<_, i64>(5)? as u32,
            })
        })
        .map_err(e2s)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(e2s)?;
    Ok(v)
}

#[cfg(test)]
mod tests;
