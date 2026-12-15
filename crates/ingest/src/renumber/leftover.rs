//! Unit folders left behind by a renumbering (SHULL-CHG-0172), found by name, not by rule history.
//!
//! The renumber offer compares the rules last checked with the rules in use. That misses a folder
//! still named for a unit's old number when the history can't show the move: a library that never
//! loaded the older rules, a PC that skipped the offer because the other linked PC had already
//! followed it (`sync::peer_followed`), or an old-numbered folder that arrived later through sync.
//! Filing then finds two folders for one unit number and stops (DRIVE_ARCHITECTURE §2: ask).
//!
//! A leftover is a top-level `Unit NN - Title` folder whose title is not unit NN's title in the rules
//! in use, but is exactly (ignoring case) the title of one other unit. It is offered as a unit move to
//! that number, through the same preview, approval and Undo as any renumbering. Sections and files
//! inside follow by exact title: from a stored older rule set when the profile has one, otherwise from
//! the section folders' titles and the files' topics. Anything less certain is left as it is and
//! listed. Nothing outside the leftover folder is touched.
use super::*;

/// Folders Matt chose to leave as they are ("Leave as is"), lower-cased library paths.
const LEFT: &str = "renumber.leftovers_left";

/// One leftover unit folder and the move that brings it in line.
pub(super) struct Leftover {
    /// Library-relative path of the folder, as it is now.
    pub path: String,
    pub name: String,
    pub unit: UnitMove,
}

fn left_as_is(db: &ProfileDb) -> HashSet<String> {
    setting(db, LEFT).and_then(|j| serde_json::from_str::<Vec<String>>(&j).ok()).unwrap_or_default().into_iter().collect()
}

/// Remember the leftovers Matt left as they are, so they aren't offered again.
pub(super) fn leave(db: &ProfileDb, lib: &Library, pack: &RulePack) -> Result<(), String> {
    let mut all = left_as_is(db);
    all.extend(find(db, lib, pack).into_iter().map(|l| l.path.to_lowercase()));
    let mut v: Vec<String> = all.into_iter().collect();
    v.sort();
    resources::set_setting(db, LEFT, &serde_json::to_string(&v).unwrap()).map_err(|e| e.to_string())
}

/// The newest stored rule set in which `course` numbered `title` as unit `n`.
fn stored_unit(db: &ProfileDb, course: &str, n: u32, title: &str) -> Option<RulePack> {
    let mut st = db.conn.prepare("SELECT payload_json FROM rule_pack ORDER BY loaded_at DESC").ok()?;
    let packs: Vec<String> = st.query_map([], |r| r.get(0)).ok()?.filter_map(|x| x.ok()).collect();
    packs.into_iter().filter_map(|j| serde_json::from_str::<RulePack>(&j).ok()).find(|p| {
        p.courses.get(course).is_some_and(|c| c.units.iter().any(|u| u.number == n && folder_title(&u.title).eq_ignore_ascii_case(title)))
    })
}

/// Every file and folder name under `dir`, recursively (library-relative paths not needed).
fn names_under(lib: &Library, dir: &str, out: &mut Vec<(String, bool)>) {
    let Ok(abs) = lib.resolve(dir) else { return };
    for (name, is_dir) in kids(&abs) {
        if is_dir {
            names_under(lib, &join(dir, &name), out);
        }
        out.push((name, is_dir));
    }
}

/// Old code `n.k` -> new code, by exact title, from what is inside the folder: section folders
/// (`Section 07.1 - Mathematical Tools`) and file topics (`C7.1 Practice Set - Mathematical Tools.pdf`).
/// A code that points two ways is dropped.
fn sections_by_name(lib: &Library, course: &classify::rule_pack::Course, dir: &str, n: u32, to: u32) -> BTreeMap<String, String> {
    let Some(unit) = course.units.iter().find(|u| u.number == to) else { return BTreeMap::new() };
    let titled = |t: &str| -> Option<String> {
        let t = t.trim();
        let hits: Vec<&classify::rule_pack::Section> = unit
            .sections
            .iter()
            .filter(|s| folder_title(&s.title).eq_ignore_ascii_case(t) || s.short.as_deref().is_some_and(|x| folder_title(x).eq_ignore_ascii_case(t)))
            .collect();
        match hits.as_slice() {
            [one] => Some(one.code.clone()),
            _ => None,
        }
    };
    let letter = regex::escape(&course.letter);
    let section_re = Regex::new(r"(?i)^section\s+0*(\d+)\.(\d+)\s*-\s*(.+)$").unwrap();
    let file_re = Regex::new(&format!(r"(?i)^(?:{letter})?0*(\d+)\.(\d+)\D.*\s-\s(.+?)(?:\.[A-Za-z0-9]{{1,5}})?$")).unwrap();
    let mut names = vec![];
    names_under(lib, dir, &mut names);
    let mut found: BTreeMap<String, Option<String>> = BTreeMap::new();
    for (name, is_dir) in names {
        let caps = if is_dir { section_re.captures(&name) } else { file_re.captures(&name) };
        let Some(c) = caps else { continue };
        if c[1].parse::<u32>().ok() != Some(n) {
            continue;
        }
        let code = format!("{n}.{}", &c[2]);
        let Some(new_code) = titled(&c[3]) else { continue };
        found
            .entry(code)
            .and_modify(|v| if v.as_deref() != Some(new_code.as_str()) { *v = None })
            .or_insert(Some(new_code));
    }
    found.into_iter().filter_map(|(k, v)| v.map(|v| (k, v))).collect()
}

/// The leftover unit folders in the library, given the rules in use.
pub(super) fn find(db: &ProfileDb, lib: &Library, pack: &RulePack) -> Vec<Leftover> {
    let unit_re = Regex::new(r"(?i)^unit\s+0*(\d+)\s*-\s*(.+)$").unwrap();
    let left = left_as_is(db);
    let mut out = vec![];
    for (slug, course) in &pack.courses {
        let Some((cdir, _)) = kids(lib.root()).into_iter().find(|(n, d)| *d && n.eq_ignore_ascii_case(&course.name)) else {
            continue;
        };
        let Ok(abs) = lib.resolve(&cdir) else { continue };
        for (name, is_dir) in kids(&abs) {
            let Some(c) = unit_re.captures(&name).filter(|_| is_dir) else { continue };
            let Ok(n) = c[1].parse::<u32>() else { continue };
            let title = c[2].trim();
            let path = join(&cdir, &name);
            if left.contains(&path.to_lowercase()) {
                continue;
            }
            if course.units.iter().any(|u| u.number == n && folder_title(&u.title).eq_ignore_ascii_case(title)) {
                continue;
            }
            let hits: Vec<&classify::rule_pack::Unit> =
                course.units.iter().filter(|u| u.number != n && folder_title(&u.title).eq_ignore_ascii_case(title)).collect();
            let [to] = hits.as_slice() else { continue };
            let sections = match stored_unit(db, slug, n, title) {
                Some(old) => detect(&old, pack)
                    .into_iter()
                    .find(|m| &m.course == slug && m.from == n && m.to == to.number)
                    .map(|m| m.sections)
                    .unwrap_or_default(),
                None => BTreeMap::new(),
            };
            let sections = if sections.is_empty() { sections_by_name(lib, course, &path, n, to.number) } else { sections };
            out.push(Leftover {
                path,
                name: name.clone(),
                unit: UnitMove { course: slug.clone(), course_name: course.name.clone(), from: n, to: to.number, title: to.title.clone(), sections },
            });
        }
    }
    out
}

/// The renames for the leftovers: each folder to its unit's current name, and the section folders and
/// files inside it to their new codes. Rows are not yet checked for conflicts or sorted.
pub(super) fn rows(lib: &Library, pack: &RulePack, found: &[Leftover]) -> Vec<RenumberRow> {
    let mut rows = vec![];
    for l in found {
        let Some(course) = pack.courses.get(&l.unit.course) else { continue };
        let to = format!("Unit {:02} - {}", l.unit.to, folder_title(&l.unit.title));
        rows.push(row(&l.path, &l.name, &to, "folder", "rename", None));
        walk(lib, course, &[&l.unit], &l.path, &mut rows);
    }
    rows
}

/// Every item is a leftover folder or inside one: applying them is new work even when the rules in use
/// are already marked as followed.
pub(super) fn covers(db: &ProfileDb, lib: &Library, pack: &RulePack, items: &[RenumberItem]) -> bool {
    let folders: Vec<String> = find(db, lib, pack).into_iter().map(|l| l.path.to_lowercase()).collect();
    !items.is_empty()
        && items.iter().all(|i| {
            let p = i.path.to_lowercase();
            folders.iter().any(|f| p == *f || p.starts_with(&format!("{f}/")))
        })
}
