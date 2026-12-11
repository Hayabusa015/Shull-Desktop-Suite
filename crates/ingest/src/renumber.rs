//! Follow a WorkWork unit renumbering in the library (SHULL-CHG-0172: Chemistry U7 and U8 swapped).
//!
//! When the course rules change so that a unit's title now sits under a different number, the files
//! and folders already in the library still carry the old numbers. This module:
//! - **detects** the moves by comparing the rules last checked with the rules in use: a unit whose
//!   exact title now belongs to exactly one other number has moved, and its sections follow by title;
//! - **plans** the renames (unit folders, section folders, and files whose WorkWork name starts with
//!   a moved code), showing each one, and marking anything it isn't sure of as "check" instead of
//!   guessing;
//! - **applies** only the rows Matt approves, never overwriting, keeping each file's identity and
//!   history, and returns the reverse plan so it can be undone.
//!
//! Nothing changes until the plan is applied. A file whose section has no new home (a retired code)
//! is left where it is and listed.
mod batch;

use crate::{index, library_ops, resources};
use classify::RulePack;
use file_registry::{Library, ProfileDb};
use regex::Regex;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;
use ts_rs::TS;

/// profile_settings key: the rule-pack commit the library was last brought in line with.
const CHECKED: &str = "renumber.checked_commit";

/// One unit that moved number, with where each of its sections went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UnitMove {
    pub course: String,
    pub course_name: String,
    pub from: u32,
    pub to: u32,
    pub title: String,
    /// Old section code -> new code, matched by title. A code missing here has no new home.
    #[ts(type = "Record<string, string>")]
    pub sections: BTreeMap<String, String>,
}

/// One section that moved to another code on its own (Content Factory's curriculum board), outside any
/// unit that moved as a whole: its old code now has another title or is gone, and exactly one other code
/// in the same course has its exact title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SectionMove {
    pub course: String,
    pub course_name: String,
    pub from: String,
    pub to: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenumberRow {
    /// Library-relative path, as it is now.
    pub path: String,
    pub from: String,
    pub to: String,
    /// "folder" | "file"
    pub kind: String,
    /// "rename" | "conflict" | "check"
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenumberPlan {
    pub from_commit: String,
    pub to_commit: String,
    pub moves: Vec<UnitMove>,
    /// Sections that moved on their own (see SectionMove).
    pub sections: Vec<SectionMove>,
    pub rows: Vec<RenumberRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenumberItem {
    pub path: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenumberResult {
    pub renamed: u32,
    pub failed: Vec<String>,
    /// Apply these (with `apply`) to undo, in this order.
    pub undo: Vec<RenumberItem>,
}

// ------------------------------------------------------------------------------------------------
// Detect

/// Units that moved number between `old` and `new`, per course. A unit counts as moved only when its
/// number now has a different title and exactly one other number has its old title, exactly.
pub fn detect(old: &RulePack, new: &RulePack) -> Vec<UnitMove> {
    let mut out = vec![];
    for (slug, oc) in &old.courses {
        let Some(nc) = new.courses.get(slug) else { continue };
        for ou in &oc.units {
            let same_number = nc.units.iter().find(|u| u.number == ou.number);
            if same_number.is_some_and(|u| u.title == ou.title) {
                continue;
            }
            let hits: Vec<_> = nc.units.iter().filter(|u| u.title == ou.title && u.number != ou.number).collect();
            let [nu] = hits.as_slice() else { continue };
            let mut sections = BTreeMap::new();
            for os in &ou.sections {
                let found: Vec<_> = nu.sections.iter().filter(|s| s.title == os.title).collect();
                if let [ns] = found.as_slice() {
                    sections.insert(os.code.clone(), ns.code.clone());
                }
            }
            out.push(UnitMove {
                course: slug.clone(),
                course_name: nc.name.clone(),
                from: ou.number,
                to: nu.number,
                title: ou.title.clone(),
                sections,
            });
        }
    }
    out
}

/// Sections that moved on their own between `old` and `new`, outside the units in `units` (which moved
/// as a whole and carry their sections with them). Anything less certain than an exact, unique title
/// match is left alone.
pub fn detect_sections(old: &RulePack, new: &RulePack, units: &[UnitMove]) -> Vec<SectionMove> {
    let mut out = vec![];
    for (slug, oc) in &old.courses {
        let Some(nc) = new.courses.get(slug) else { continue };
        let live: Vec<&classify::rule_pack::Section> = nc.units.iter().flat_map(|u| u.sections.iter()).collect();
        for ou in &oc.units {
            if units.iter().any(|m| &m.course == slug && m.from == ou.number) {
                continue;
            }
            for os in &ou.sections {
                if live.iter().any(|x| x.code == os.code && x.title == os.title) {
                    continue;
                }
                let hits: Vec<_> = live.iter().filter(|x| x.title == os.title && x.code != os.code).collect();
                if let [ns] = hits.as_slice() {
                    out.push(SectionMove { course: slug.clone(), course_name: nc.name.clone(), from: os.code.clone(), to: ns.code.clone(), title: os.title.clone() });
                }
            }
        }
    }
    out.sort_by(|a, b| (&a.course, &a.from).cmp(&(&b.course, &b.from)));
    out
}

fn setting(db: &ProfileDb, key: &str) -> Option<String> {
    db.conn
        .query_row("SELECT value_json FROM profile_settings WHERE key=?1", [key], |r| r.get(0))
        .optional()
        .ok()
        .flatten()
}

fn stored_pack(db: &ProfileDb, commit: &str) -> Option<RulePack> {
    let json: String = db
        .conn
        .query_row("SELECT payload_json FROM rule_pack WHERE commit_sha=?1", [commit], |r| r.get(0))
        .optional()
        .ok()
        .flatten()?;
    serde_json::from_str(&json).ok()
}

/// The rules to compare against: the ones last checked, else the newest other set this profile loaded.
fn baseline(db: &ProfileDb, current: &str) -> Option<RulePack> {
    if let Some(c) = setting(db, CHECKED).and_then(|j| serde_json::from_str::<String>(&j).ok()) {
        return if c == current { None } else { stored_pack(db, &c) };
    }
    let commit: String = db
        .conn
        .query_row(
            "SELECT commit_sha FROM rule_pack WHERE commit_sha != ?1 ORDER BY loaded_at DESC LIMIT 1",
            [current],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()?;
    stored_pack(db, &commit)
}

/// Record that the library follows the rules in use (after applying, or when Matt leaves it as is).
pub fn mark_checked(db: &ProfileDb, pack: &RulePack) -> rusqlite::Result<()> {
    db.conn
        .execute(
            "INSERT INTO profile_settings (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
            params![CHECKED, serde_json::to_string(&pack.commit).unwrap()],
        )
        .map(|_| ())
}

/// The renumbering to offer, if the rules changed since the library was last checked and anything in
/// the library still carries an old number. With nothing to rename, the new rules are marked checked.
pub fn check(db: &ProfileDb, lib: &Library, pack: &RulePack) -> Result<Option<RenumberPlan>, String> {
    if let Some(plan) = batch::plan(db, lib, pack)? { return Ok(Some(plan)); }
    let Some(old) = baseline(db, &pack.commit) else { return Ok(None) };
    let moves = detect(&old, pack);
    let sections = detect_sections(&old, pack, &moves);
    let rows = if moves.is_empty() && sections.is_empty() { vec![] } else { plan_all(lib, pack, &moves, &sections) };
    if rows.is_empty() {
        let _ = mark_checked(db, pack);
        return Ok(None);
    }
    Ok(Some(RenumberPlan { from_commit: old.commit, to_commit: pack.commit.clone(), moves, sections, rows }))
}

// ------------------------------------------------------------------------------------------------
// Plan

fn folder_title(t: &str) -> String {
    classify::naming::clean(t)
}

fn kids(dir: &Path) -> Vec<(String, bool)> {
    let mut v: Vec<(String, bool)> = fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| (e.file_name().to_string_lossy().to_string(), e.path().is_dir()))
                .collect()
        })
        .unwrap_or_default();
    v.retain(|(n, _)| !n.starts_with('.') && !file_registry::library::ignored_system_file(n));
    v.sort();
    v
}

fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() { name.to_string() } else { format!("{parent}/{name}") }
}

fn depth(p: &str) -> usize {
    p.matches('/').count()
}

/// Every rename the moves call for in the library, deepest first.
pub fn plan_rows(lib: &Library, pack: &RulePack, moves: &[UnitMove]) -> Vec<RenumberRow> {
    let mut rows = vec![];
    let mut courses: Vec<&str> = moves.iter().map(|m| m.course.as_str()).collect();
    courses.sort();
    courses.dedup();
    for slug in courses {
        let Some(course) = pack.courses.get(slug) else { continue };
        let ms: Vec<&UnitMove> = moves.iter().filter(|m| m.course == slug).collect();
        let Some((cdir, _)) = kids(lib.root()).into_iter().find(|(n, d)| *d && n.eq_ignore_ascii_case(&course.name)) else {
            continue;
        };
        walk(lib, course, &ms, &cdir, &mut rows);
    }
    mark_conflicts(lib, &mut rows);
    rows.sort_by(|a, b| depth(&b.path).cmp(&depth(&a.path)).then(a.path.cmp(&b.path)));
    rows
}

fn walk(lib: &Library, course: &classify::rule_pack::Course, ms: &[&UnitMove], dir: &str, rows: &mut Vec<RenumberRow>) {
    let unit_re = Regex::new(r"(?i)^unit\s+0*(\d+)\s*-\s*(.+)$").unwrap();
    let section_re = Regex::new(r"(?i)^section\s+0*(\d+)\.(\d+)\s*-\s*(.+)$").unwrap();
    let Ok(abs) = lib.resolve(dir) else { return };
    let top = depth(dir) == 0;
    for (name, is_dir) in kids(&abs) {
        let path = join(dir, &name);
        if is_dir {
            if let Some(c) = unit_re.captures(&name).filter(|_| top) {
                let n: u32 = c[1].parse().unwrap_or(0);
                if let Some(m) = ms.iter().find(|m| m.from == n) {
                    let expected = folder_title(&m.title);
                    let new_unit = course.units.iter().find(|u| u.number == m.to);
                    let to = format!("Unit {:02} - {}", m.to, folder_title(new_unit.map(|u| u.title.as_str()).unwrap_or(&m.title)));
                    let (status, reason) = if c[2].trim().eq_ignore_ascii_case(&expected) {
                        ("rename", None)
                    } else {
                        ("check", Some(format!("Its name doesn't say \"{expected}\", so File Butler won't guess what's in it.")))
                    };
                    rows.push(row(&path, &name, &to, "folder", status, reason));
                }
            } else if let Some(c) = section_re.captures(&name) {
                let code = format!("{}.{}", c[1].parse::<u32>().unwrap_or(0), &c[2]);
                if let Some(m) = ms.iter().find(|m| m.from.to_string() == c[1].trim_start_matches('0')) {
                    match m.sections.get(&code) {
                        Some(new_code) => {
                            let (u, s) = new_code.split_once('.').unwrap_or((new_code, ""));
                            let title = course
                                .units
                                .iter()
                                .flat_map(|u| u.sections.iter())
                                .find(|x| &x.code == new_code)
                                .map(|x| folder_title(&x.title))
                                .unwrap_or_else(|| c[3].to_string());
                            let to = format!("Section {:02}.{s} - {title}", u.parse::<u32>().unwrap_or(0));
                            let (status, reason) = if c[3].trim().eq_ignore_ascii_case(&title) {
                                ("rename", None)
                            } else {
                                ("check", Some(format!("Its name doesn't say \"{title}\", so File Butler won't guess what's in it.")))
                            };
                            rows.push(row(&path, &name, &to, "folder", status, reason));
                        }
                        None => rows.push(row(&path, &name, &name, "folder", "check", Some(format!("Section {code} has no place in the new Unit {}. Left as it is.", m.to)))),
                    }
                }
            }
            walk(lib, course, ms, &path, rows);
        } else if let Some(r) = file_row(course, ms, &path, &name) {
            rows.push(r);
        }
    }
}

fn row(path: &str, from: &str, to: &str, kind: &str, status: &str, reason: Option<String>) -> RenumberRow {
    RenumberRow { path: path.into(), from: from.into(), to: to.into(), kind: kind.into(), status: status.into(), reason }
}

/// A file whose WorkWork name starts with a moved section code ("C7.1 …", "7.1 …") or a moved unit
/// ("C Unit 7 …", "Unit 7 …"). Everything after the number is kept: it describes the file's content,
/// which moves with it.
fn file_row(course: &classify::rule_pack::Course, ms: &[&UnitMove], path: &str, name: &str) -> Option<RenumberRow> {
    let letter = regex::escape(&course.letter);
    let section = Regex::new(&format!(r"(?i)^({letter})?0*(\d+)\.(\d+)(\D.*)$")).unwrap();
    let unit = Regex::new(&format!(r"(?i)^((?:{letter}\s+)?unit\s+)0*(\d+)(\D.*)$")).unwrap();
    if let Some(c) = section.captures(name) {
        let n: u32 = c[2].parse().ok()?;
        let m = ms.iter().find(|m| m.from == n)?;
        let code = format!("{n}.{}", &c[3]);
        return Some(match m.sections.get(&code) {
            Some(nc) => row(path, name, &format!("{}{nc}{}", c.get(1).map_or("", |x| x.as_str()), &c[4]), "file", "rename", None),
            None => row(path, name, name, "file", "check", Some(format!("Section {code} has no place in the new Unit {}. Left as it is.", m.to))),
        });
    }
    if let Some(c) = unit.captures(name) {
        let n: u32 = c[2].parse().ok()?;
        let m = ms.iter().find(|m| m.from == n)?;
        return Some(row(path, name, &format!("{}{}{}", &c[1], m.to, &c[3]), "file", "rename", None));
    }
    None
}

/// Every rename for units that moved and sections that moved on their own, deepest first.
pub fn plan_all(lib: &Library, pack: &RulePack, moves: &[UnitMove], sections: &[SectionMove]) -> Vec<RenumberRow> {
    let mut rows = plan_rows(lib, pack, moves);
    let mut courses: Vec<&str> = sections.iter().map(|m| m.course.as_str()).collect();
    courses.sort();
    courses.dedup();
    for slug in courses {
        let Some(course) = pack.courses.get(slug) else { continue };
        let ms: Vec<&SectionMove> = sections.iter().filter(|m| m.course == slug).collect();
        let Some((cdir, _)) = kids(lib.root()).into_iter().find(|(n, d)| *d && n.eq_ignore_ascii_case(&course.name)) else {
            continue;
        };
        walk_sections(lib, course, &ms, &cdir, &mut rows);
    }
    let mut seen = HashSet::new();
    rows.retain(|r| seen.insert(r.path.to_lowercase()));
    mark_conflicts(lib, &mut rows);
    rows.sort_by(|a, b| depth(&b.path).cmp(&depth(&a.path)).then(a.path.cmp(&b.path)));
    rows
}

fn unit_of(code: &str) -> &str {
    code.split_once('.').map_or(code, |(u, _)| u)
}

/// Section folders and files named for a section that moved on its own. Within the same unit they're
/// renamed in place. A section that moved to another unit would have to move to that unit's folder,
/// which File Butler doesn't do yet: those are listed as "check" and left as they are.
fn walk_sections(lib: &Library, course: &classify::rule_pack::Course, ms: &[&SectionMove], dir: &str, rows: &mut Vec<RenumberRow>) {
    let section_re = Regex::new(r"(?i)^section\s+0*(\d+)\.(\d+)\s*-\s*(.+)$").unwrap();
    let letter = regex::escape(&course.letter);
    let file_re = Regex::new(&format!(r"(?i)^({letter})?0*(\d+)\.(\d+)(\D.*)$")).unwrap();
    let Ok(abs) = lib.resolve(dir) else { return };
    let elsewhere = |m: &SectionMove| {
        Some(format!(
            "{} is now {}, in Unit {}. File Butler renames inside a unit's folder but doesn't move documents to another unit's folder yet, so this is left as it is.",
            m.from,
            m.to,
            unit_of(&m.to)
        ))
    };
    for (name, is_dir) in kids(&abs) {
        let path = join(dir, &name);
        if is_dir {
            if let Some(c) = section_re.captures(&name) {
                let code = format!("{}.{}", c[1].parse::<u32>().unwrap_or(0), &c[2]);
                if let Some(m) = ms.iter().find(|m| m.from == code) {
                    if unit_of(&m.to) != unit_of(&m.from) {
                        rows.push(row(&path, &name, &name, "folder", "check", elsewhere(m)));
                        continue;
                    }
                    let (u, s) = m.to.split_once('.').unwrap_or((&m.to, ""));
                    let title = folder_title(&m.title);
                    let to = format!("Section {:02}.{s} - {title}", u.parse::<u32>().unwrap_or(0));
                    let (status, reason) = if c[3].trim().eq_ignore_ascii_case(&title) {
                        ("rename", None)
                    } else {
                        ("check", Some(format!("Its name doesn't say \"{title}\", so File Butler won't guess what's in it.")))
                    };
                    rows.push(row(&path, &name, &to, "folder", status, reason));
                }
            }
            walk_sections(lib, course, ms, &path, rows);
        } else if let Some(c) = file_re.captures(&name) {
            let code = format!("{}.{}", c[2].parse::<u32>().unwrap_or(0), &c[3]);
            if let Some(m) = ms.iter().find(|m| m.from == code) {
                if unit_of(&m.to) != unit_of(&m.from) {
                    rows.push(row(&path, &name, &name, "file", "check", elsewhere(m)));
                } else {
                    rows.push(row(&path, &name, &format!("{}{}{}", c.get(1).map_or("", |x| x.as_str()), m.to, &c[4]), "file", "rename", None));
                }
            }
        }
    }
}

/// A rename into a name that is taken (Windows ignores case) is a conflict, unless the entry holding
/// that name is itself being renamed away.
fn mark_conflicts(lib: &Library, rows: &mut [RenumberRow]) {
    let leaving: HashSet<String> = rows.iter().filter(|r| r.status == "rename").map(|r| r.path.to_lowercase()).collect();
    for r in rows.iter_mut().filter(|r| r.status == "rename") {
        let parent = r.path.rsplit_once('/').map_or("", |(p, _)| p).to_string();
        let target = join(&parent, &r.to);
        if target.to_lowercase() == r.path.to_lowercase() {
            continue;
        }
        let Ok(abs) = lib.resolve(&parent) else { continue };
        let taken = kids(&abs).into_iter().any(|(n, _)| n.eq_ignore_ascii_case(&r.to));
        if taken && !leaving.contains(&target.to_lowercase()) {
            r.status = "conflict".into();
            r.reason = Some(format!("\"{}\" is already there. Nothing is overwritten.", r.to));
        }
    }
}

// ------------------------------------------------------------------------------------------------
// Apply

/// Apply or resume the approved batch. With finish=false, undo that batch instead.
/// The saved journal includes parking moves and survives a partial failure or restart.
pub fn apply(db: &ProfileDb, lib: &Library, pack: Option<&RulePack>, items: &[RenumberItem], finish: bool) -> Result<RenumberResult, String> {
    batch::apply(db, lib, pack, items, finish)
}

pub fn dismiss(db: &ProfileDb, pack: &RulePack) -> Result<(), String> {
    batch::dismiss(db, pack)
}

fn parent(p: &str) -> &str {
    p.rsplit_once('/').map_or("", |(a, _)| a)
}
fn last(p: &str) -> &str {
    p.rsplit_once('/').map_or(p, |(_, b)| b)
}

/// Recompute the identity of every teaching resource with a file at or under `prefix`.
fn refresh_identities(db: &ProfileDb, pack: Option<&RulePack>, prefix: &str) {
    let Ok(mut st) = db.conn.prepare(
        "SELECT v.resource_id, f.current_path FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE f.current_path = ?1 OR f.current_path LIKE ?1 || '/%'",
    ) else {
        return;
    };
    let rows: Vec<(String, String)> = st
        .query_map([prefix], |r| Ok((r.get(0)?, r.get(1)?)))
        .map(|it| it.filter_map(|x| x.ok()).collect())
        .unwrap_or_default();
    for (rid, path) in rows {
        let course = resources::course_of_path(pack, &path);
        let id = resources::identity(pack, &path, course.as_deref());
        if id.ident_key.starts_with("t|") {
            let _ = db.conn.execute("UPDATE resources SET ident_key=?2, title=?3 WHERE id=?1", params![rid, id.ident_key, id.title]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;

    /// The embedded pack with Chemistry U7 and U8 swapped back, as the rules were before SHULL-CHG-0172.
    pub(super) fn before(after: &RulePack) -> RulePack {
        let mut old = after.clone();
        old.commit = "before".into();
        let chem = old.courses.get_mut("chemistry").unwrap();
        let u7 = chem.units.iter().position(|u| u.number == 7).unwrap();
        let u8 = chem.units.iter().position(|u| u.number == 8).unwrap();
        let (a, b) = (chem.units[u7].clone(), chem.units[u8].clone());
        let renum = |mut u: classify::rule_pack::Unit, n: u32| {
            u.number = n;
            for s in &mut u.sections {
                let k = s.code.split_once('.').unwrap().1.to_string();
                s.code = format!("{n}.{k}");
            }
            u
        };
        chem.units[u7] = renum(b, 7);
        chem.units[u8] = renum(a, 8);
        old
    }

    fn env() -> (tempfile::TempDir, ProfileDb, Library) {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        (d, db, lib)
    }

    fn mk(lib: &Library, rel: &str) {
        let p = lib.root().join(rel);
        if rel.contains('.') && !rel.ends_with('/') && Path::new(rel).extension().is_some_and(|e| e.len() <= 4) {
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, rel).unwrap();
        } else {
            fs::create_dir_all(p).unwrap();
        }
    }

    #[test]
    fn detects_the_swap_and_matches_sections_by_title() {
        let new = RulePack::embedded();
        let old = before(&new);
        let moves = detect(&old, &new);
        assert_eq!(moves.len(), 2, "{moves:?}");
        let mole = moves.iter().find(|m| m.title.starts_with("The Mole")).unwrap();
        assert_eq!((mole.from, mole.to), (7, 8));
        assert_eq!(mole.sections.get("7.3").map(String::as_str), Some("8.3"));
        let rx = moves.iter().find(|m| m.title == "Chemical Reactions").unwrap();
        assert_eq!((rx.from, rx.to), (8, 7));
        assert!(detect(&new, &new).is_empty(), "no change, no moves");
    }

    #[test]
    fn plans_folders_and_files_then_applies_and_undoes() {
        let (_d, db, lib) = env();
        let new = RulePack::embedded();
        let old = before(&new);
        for rel in [
            "Chemistry/Unit 07 - The Mole & Chemical Quantities/C Unit 7 Reading - The Mole.pdf",
            "Chemistry/Unit 07 - The Mole & Chemical Quantities/Section 07.3 - Mole Conversions/C7.3 Practice Set - Mole Conversions.docx",
            "Chemistry/Unit 07 - The Mole & Chemical Quantities/Worksheets/C7.1 Practice Set Key - Mathematical Tools.pdf",
            "Chemistry/Unit 08 - Chemical Reactions/Section 08.2 - Balancing Equations/C8.2 Guided Notes - Balancing Equations.docx",
            "Chemistry/Unit 06 - Nomenclature/C6.1 Practice Set - Ionic Names.docx",
            "Physics/Unit 07 - Momentum/P7.1 Practice Set - Momentum.docx",
        ] {
            mk(&lib, rel);
        }
        let moves = detect(&old, &new);
        let rows = plan_rows(&lib, &new, &moves);
        let to: Vec<(&str, &str)> = rows.iter().map(|r| (r.from.as_str(), r.to.as_str())).collect();
        assert!(to.contains(&("Unit 07 - The Mole & Chemical Quantities", "Unit 08 - The Mole & Chemical Quantities")), "{to:?}");
        assert!(to.contains(&("Unit 08 - Chemical Reactions", "Unit 07 - Chemical Reactions")));
        assert!(to.contains(&("Section 07.3 - Mole Conversions", "Section 08.3 - Mole Conversions")));
        assert!(to.contains(&("Section 08.2 - Balancing Equations", "Section 07.2 - Balancing Equations")));
        assert!(to.contains(&("C Unit 7 Reading - The Mole.pdf", "C Unit 8 Reading - The Mole.pdf")));
        assert!(to.contains(&("C7.1 Practice Set Key - Mathematical Tools.pdf", "C8.1 Practice Set Key - Mathematical Tools.pdf")));
        assert!(to.contains(&("C8.2 Guided Notes - Balancing Equations.docx", "C7.2 Guided Notes - Balancing Equations.docx")));
        assert!(!to.iter().any(|(f, _)| f.contains("C6.1") || f.contains("P7.1") || f.contains("Momentum")), "other units and courses untouched");
        assert!(rows.iter().all(|r| r.status == "rename"), "{rows:?}");
        assert!(depth(&rows[0].path) >= depth(&rows.last().unwrap().path), "deepest first");

        let items: Vec<RenumberItem> = rows.iter().map(|r| RenumberItem { path: r.path.clone(), to: r.to.clone() }).collect();
        let res = apply(&db, &lib, Some(&new), &items, true).unwrap();
        assert!(res.failed.is_empty(), "{:?}", res.failed);
        assert_eq!(res.renamed as usize, items.len());
        let root = lib.root();
        assert!(root.join("Chemistry/Unit 08 - The Mole & Chemical Quantities/C Unit 8 Reading - The Mole.pdf").exists());
        assert!(root.join("Chemistry/Unit 08 - The Mole & Chemical Quantities/Section 08.3 - Mole Conversions/C8.3 Practice Set - Mole Conversions.docx").exists());
        assert!(root.join("Chemistry/Unit 07 - Chemical Reactions/Section 07.2 - Balancing Equations/C7.2 Guided Notes - Balancing Equations.docx").exists());
        assert!(!root.join("Chemistry/Unit 07 - The Mole & Chemical Quantities").exists());
        assert!(plan_rows(&lib, &new, &[]).is_empty());

        let back = apply(&db, &lib, Some(&new), &res.undo, false).unwrap();
        assert!(back.failed.is_empty(), "{:?}", back.failed);
        assert!(root.join("Chemistry/Unit 07 - The Mole & Chemical Quantities/Section 07.3 - Mole Conversions/C7.3 Practice Set - Mole Conversions.docx").exists());
        assert!(root.join("Chemistry/Unit 08 - Chemical Reactions/Section 08.2 - Balancing Equations/C8.2 Guided Notes - Balancing Equations.docx").exists());
    }

    #[test]
    fn retired_sections_and_odd_names_are_listed_not_guessed() {
        let (_d, _db, lib) = env();
        let new = RulePack::embedded();
        let mut old = before(&new);
        // An old section with no new home.
        let chem = old.courses.get_mut("chemistry").unwrap();
        let u8i = chem.units.iter().position(|u| u.number == 8).unwrap();
        chem.units[u8i].sections.push(classify::rule_pack::Section { code: "8.9".into(), title: "Gone".into(), short: None });
        mk(&lib, "Chemistry/Unit 08 - Chemical Reactions/C8.9 Practice Set - Gone.docx");
        mk(&lib, "Chemistry/Unit 07 - My mole stuff/notes.docx");
        let rows = plan_rows(&lib, &new, &detect(&old, &new));
        let gone = rows.iter().find(|r| r.from.starts_with("C8.9")).unwrap();
        assert_eq!(gone.status, "check");
        let odd = rows.iter().find(|r| r.from == "Unit 07 - My mole stuff").unwrap();
        assert_eq!(odd.status, "check");
    }

    #[test]
    fn a_taken_name_is_a_conflict() {
        let (_d, _db, lib) = env();
        let new = RulePack::embedded();
        let old = before(&new);
        mk(&lib, "Chemistry/Unit 07 - The Mole & Chemical Quantities/C Unit 7 Reading - The Mole.pdf");
        // Something that isn't moving already holds the new name (a folder, which is never renamed here).
        fs::create_dir_all(lib.root().join("Chemistry/Unit 07 - The Mole & Chemical Quantities/C Unit 8 Reading - The Mole.pdf")).unwrap();
        let rows = plan_rows(&lib, &new, &detect(&old, &new));
        let r = rows.iter().find(|r| r.from == "C Unit 7 Reading - The Mole.pdf").unwrap();
        assert_eq!(r.status, "conflict");
    }

    /// The embedded pack with Physics 3.5 Friction moved into Unit 4 as 4.2 (4.2–4.4 move down one),
    /// as Content Factory's curriculum board would write it.
    fn friction_moved(old: &RulePack) -> RulePack {
        let mut new = old.clone();
        new.commit = "after-board".into();
        let p = new.courses.get_mut("physics").unwrap();
        let u3 = p.units.iter().position(|u| u.number == 3).unwrap();
        let u4 = p.units.iter().position(|u| u.number == 4).unwrap();
        let fi = p.units[u3].sections.iter().position(|s| s.title == "Friction").unwrap();
        let mut friction = p.units[u3].sections.remove(fi);
        friction.code = "4.2".into();
        for s in p.units[u4].sections.iter_mut().skip(1) {
            let k: u32 = s.code.split_once('.').unwrap().1.parse().unwrap();
            s.code = format!("4.{}", k + 1);
        }
        p.units[u4].sections.insert(1, friction);
        new
    }

    #[test]
    fn a_section_moved_on_its_own_renames_within_its_unit_and_lists_the_one_that_left() {
        let (_d, db, lib) = env();
        let old = RulePack::embedded();
        let new = friction_moved(&old);
        let units = detect(&old, &new);
        assert!(units.is_empty(), "no unit moved as a whole: {units:?}");
        let secs = detect_sections(&old, &new, &units);
        let pairs: Vec<(&str, &str)> = secs.iter().map(|m| (m.from.as_str(), m.to.as_str())).collect();
        assert_eq!(pairs, vec![("3.5", "4.2"), ("4.2", "4.3"), ("4.3", "4.4"), ("4.4", "4.5")]);
        assert!(detect_sections(&new, &new, &[]).is_empty(), "no change, no moves");
        let ke = new.courses["physics"].units.iter().find(|u| u.number == 4).unwrap().sections[2].title.clone();
        let fr = folder_title("Friction");
        let ke_folder = folder_title(&ke);
        for rel in [
            format!("Physics/Unit 03 - Forces and Motion/Section 03.5 - {fr}/P3.5 Practice Set - Friction.docx"),
            format!("Physics/Unit 04 - Work, Energy & Power/Section 04.2 - {ke_folder}/P4.2 Guided Notes - KE.docx"),
            "Physics/Unit 04 - Work, Energy & Power/P4.3 Quiz - PE.docx".to_string(),
            "Physics/Unit 04 - Work, Energy & Power/P4.1 Quiz - Work.docx".to_string(),
            "Chemistry/Unit 04 - Chemical Bonding/C4.2 Practice Set - Ionic Bonding.docx".to_string(),
        ] {
            mk(&lib, &rel);
        }
        let rows = plan_all(&lib, &new, &units, &secs);
        let find = |from: &str| rows.iter().find(|r| r.from == from).unwrap_or_else(|| panic!("{from}: {rows:?}"));
        assert_eq!(find(&format!("Section 04.2 - {ke_folder}")).to, format!("Section 04.3 - {ke_folder}"));
        assert_eq!(find("P4.2 Guided Notes - KE.docx").to, "P4.3 Guided Notes - KE.docx");
        assert_eq!(find("P4.3 Quiz - PE.docx").to, "P4.4 Quiz - PE.docx");
        // The section that went to another unit is listed, never moved or renamed.
        let left = find(&format!("Section 03.5 - {fr}"));
        assert_eq!((left.status.as_str(), left.to.as_str()), ("check", left.from.as_str()));
        assert!(left.reason.as_deref().unwrap().contains("Unit 4"));
        assert!(!rows.iter().any(|r| r.from.starts_with("P3.5") && r.status == "rename"), "its documents stay as they are");
        assert!(!rows.iter().any(|r| r.from.starts_with("P4.1") || r.from.starts_with("C4.2")), "unmoved sections and other courses untouched");

        let items: Vec<RenumberItem> = rows.iter().filter(|r| r.status == "rename").map(|r| RenumberItem { path: r.path.clone(), to: r.to.clone() }).collect();
        let res = apply(&db, &lib, Some(&new), &items, true).unwrap();
        assert!(res.failed.is_empty(), "{:?}", res.failed);
        let root = lib.root();
        assert!(root.join(format!("Physics/Unit 04 - Work, Energy & Power/Section 04.3 - {ke_folder}/P4.3 Guided Notes - KE.docx")).exists());
        assert!(root.join("Physics/Unit 04 - Work, Energy & Power/P4.4 Quiz - PE.docx").exists());
        assert!(root.join(format!("Physics/Unit 03 - Forces and Motion/Section 03.5 - {fr}/P3.5 Practice Set - Friction.docx")).exists());
        let back = apply(&db, &lib, Some(&new), &res.undo, false).unwrap();
        assert!(back.failed.is_empty(), "{:?}", back.failed);
        assert!(root.join(format!("Physics/Unit 04 - Work, Energy & Power/Section 04.2 - {ke_folder}/P4.2 Guided Notes - KE.docx")).exists());
    }

    #[test]
    fn check_offers_a_section_move_from_the_stored_rules() {
        let (_d, mut db, lib) = env();
        let old = RulePack::embedded();
        let mut old = old.clone();
        old.commit = "before-board".into();
        let new = friction_moved(&old);
        db.seed_from_rule_pack(&old).unwrap();
        db.seed_from_rule_pack(&new).unwrap();
        mk(&lib, "Physics/Unit 04 - Work, Energy & Power/P4.4 Quiz - Energy.docx");
        let plan = check(&db, &lib, &new).unwrap().expect("a plan");
        assert!(plan.moves.is_empty());
        assert_eq!(plan.sections.len(), 4);
        assert!(plan.rows.iter().any(|r| r.to == "P4.5 Quiz - Energy.docx"));
    }

    #[test]
    fn check_uses_the_stored_rules_and_remembers() {
        let (_d, mut db, lib) = env();
        let new = RulePack::embedded();
        let old = before(&new);
        db.seed_from_rule_pack(&old).unwrap();
        db.seed_from_rule_pack(&new).unwrap();
        mk(&lib, "Chemistry/Unit 07 - The Mole & Chemical Quantities/C7.2 Practice Set - The Mole.docx");
        let plan = check(&db, &lib, &new).unwrap().expect("a plan");
        assert_eq!(plan.from_commit, "before");
        assert!(!plan.rows.is_empty());
        mark_checked(&db, &new).unwrap();
        assert!(check(&db, &lib, &new).unwrap().is_none(), "once checked, not offered again");
    }
}
