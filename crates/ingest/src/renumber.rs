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
use crate::{index, library_ops, resources};
use classify::RulePack;
use file_registry::{Library, ProfileDb};
use regex::Regex;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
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
pub fn check(db: &ProfileDb, lib: &Library, pack: &RulePack) -> Option<RenumberPlan> {
    let old = baseline(db, &pack.commit)?;
    let moves = detect(&old, pack);
    let rows = if moves.is_empty() { vec![] } else { plan_rows(lib, pack, &moves) };
    if rows.is_empty() {
        let _ = mark_checked(db, pack);
        return None;
    }
    Some(RenumberPlan { from_commit: old.commit, to_commit: pack.commit.clone(), moves, rows })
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

/// Rename each item, deepest first, never overwriting. When a target name is held by another item
/// still to be renamed, that item is parked under a temporary name first. Identity, history and the
/// search index follow each file, and each teaching file's identity is recomputed from its new name.
pub fn apply(db: &ProfileDb, lib: &Library, pack: Option<&RulePack>, items: &[RenumberItem]) -> RenumberResult {
    let mut res = RenumberResult { renamed: 0, failed: vec![], undo: vec![] };
    let mut items: Vec<RenumberItem> = items.iter().filter(|i| last(&i.path) != i.to).cloned().collect();
    items.sort_by(|a, b| depth(&b.path).cmp(&depth(&a.path)).then(a.path.cmp(&b.path)));
    // Where each original path ends up, for parked entries and for the undo list.
    let mut current: HashMap<String, String> = items.iter().map(|i| (i.path.clone(), i.path.clone())).collect();
    let sources: HashSet<String> = items.iter().map(|i| i.path.to_lowercase()).collect();
    for (n, it) in items.iter().enumerate() {
        let target = join(parent(&it.path), &it.to);
        if target.to_lowercase() != it.path.to_lowercase() && sources.contains(&target.to_lowercase()) {
            let holder = items.iter().find(|x| x.path.to_lowercase() == target.to_lowercase()).unwrap();
            let at = current[&holder.path].clone();
            if at.to_lowercase() == target.to_lowercase() {
                let temp = format!("~renumber {n} {}", last(&at));
                match lib.rename(&at, &temp) {
                    Ok(e) => {
                        library_ops::reindex_prefix(db, &at, &e.path);
                        current.insert(holder.path.clone(), e.path);
                    }
                    Err(e) => {
                        res.failed.push(format!("{}: {e}", it.path));
                        continue;
                    }
                }
            }
        }
        let from = current[&it.path].clone();
        match lib.rename(&from, &it.to) {
            Ok(e) => {
                library_ops::reindex_prefix(db, &from, &e.path);
                let _ = index::add(db, lib, &e.path);
                current.insert(it.path.clone(), e.path);
                res.renamed += 1;
            }
            Err(e) => res.failed.push(format!("{}: {e}", it.path)),
        }
    }
    // Final paths: deeper items were renamed before their folders, so carry each folder rename down.
    let done: Vec<(String, String)> = items
        .iter()
        .filter(|i| last(&current[&i.path]) == i.to)
        .map(|i| (i.path.clone(), current[&i.path].clone()))
        .collect();
    let final_of = |orig: &str| -> String {
        let mut p = current.get(orig).cloned().unwrap_or_else(|| orig.to_string());
        for (o, n) in &done {
            if p.len() > o.len() && p.to_lowercase().starts_with(&format!("{}/", o.to_lowercase())) {
                p = format!("{n}{}", &p[o.len()..]);
            }
        }
        p
    };
    for (orig, _) in &done {
        let now = final_of(orig);
        res.undo.push(RenumberItem { path: now, to: last(orig).to_string() });
    }
    res.undo.sort_by(|a, b| depth(&b.path).cmp(&depth(&a.path)).then(a.path.cmp(&b.path)));
    if res.renamed > 0 {
        for (_, n) in &done {
            refresh_identities(db, pack, &final_of_new(n, &done));
        }
        let _ = db.log_activity(
            "library.renumbered",
            &format!("Renumbered {} file{} and folder{} to follow WorkWork", res.renamed, if res.renamed == 1 { "" } else { "s" }, if res.renamed == 1 { "" } else { "s" }),
            None,
        );
    }
    res
}

/// A folder renamed early (deepest first) may sit under a folder renamed later: give its final path.
fn final_of_new(p: &str, done: &[(String, String)]) -> String {
    let mut p = p.to_string();
    for (o, n) in done {
        if p.len() > o.len() && p.to_lowercase().starts_with(&format!("{}/", o.to_lowercase())) {
            p = format!("{n}{}", &p[o.len()..]);
        }
    }
    p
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
    fn before(after: &RulePack) -> RulePack {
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
        let res = apply(&db, &lib, Some(&new), &items);
        assert!(res.failed.is_empty(), "{:?}", res.failed);
        assert_eq!(res.renamed as usize, items.len());
        let root = lib.root();
        assert!(root.join("Chemistry/Unit 08 - The Mole & Chemical Quantities/C Unit 8 Reading - The Mole.pdf").exists());
        assert!(root.join("Chemistry/Unit 08 - The Mole & Chemical Quantities/Section 08.3 - Mole Conversions/C8.3 Practice Set - Mole Conversions.docx").exists());
        assert!(root.join("Chemistry/Unit 07 - Chemical Reactions/Section 07.2 - Balancing Equations/C7.2 Guided Notes - Balancing Equations.docx").exists());
        assert!(!root.join("Chemistry/Unit 07 - The Mole & Chemical Quantities").exists());
        assert!(plan_rows(&lib, &new, &[]).is_empty());

        let back = apply(&db, &lib, Some(&new), &res.undo);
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

    #[test]
    fn check_uses_the_stored_rules_and_remembers() {
        let (_d, mut db, lib) = env();
        let new = RulePack::embedded();
        let old = before(&new);
        db.seed_from_rule_pack(&old).unwrap();
        db.seed_from_rule_pack(&new).unwrap();
        mk(&lib, "Chemistry/Unit 07 - The Mole & Chemical Quantities/C7.2 Practice Set - The Mole.docx");
        let plan = check(&db, &lib, &new).expect("a plan");
        assert_eq!(plan.from_commit, "before");
        assert!(!plan.rows.is_empty());
        mark_checked(&db, &new).unwrap();
        assert!(check(&db, &lib, &new).is_none(), "once checked, not offered again");
    }
}
