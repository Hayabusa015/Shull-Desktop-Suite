//! Where a classified file goes in a teaching library.
//!
//! **Authority:** WorkWork `standards/DRIVE_ARCHITECTURE.md` §1 (tree, grammar, the layout test,
//! "What goes where") and §2 (routing rules). The local teaching library mirrors the `SHULL Science/`
//! tree so the two map one-to-one. This module is a mechanical reading of those rules; where they say
//! *stop and ask*, it returns `Stop` and the file goes to the Inbox. If WorkWork changes the rules,
//! this file is stale and must be updated to match (reported, not silently kept).
//!
//! Folder creation follows §2 rule 3 and SHULL-CHG-0104: `Unit ##` and `Section ##.#` folders, and the
//! four unit-level content folders in a new-layout unit. Nothing else is created. The course folder at
//! the library root is created if missing (the local library's equivalent of the course's Drive folder).

use crate::library::{ignored_system_file, Library};
use classify::{parse_name, Classification, RulePack};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    New,
    Legacy,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    /// Library-relative folder the file goes into.
    pub folder: String,
    pub file_name: String,
    /// Library-relative folders that will be created first, outermost first.
    pub create: Vec<String>,
    pub layout: Option<Layout>,
    /// The layout-test step that decided the layout (1-6), for the evidence trail.
    pub layout_step: Option<u8>,
    pub rule: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum Route {
    Place(Placement),
    /// WorkWork says to stop and ask. The reason is shown in the Inbox.
    Stop {
        reason: String,
    },
}

const NEW_LAYOUT_MARKERS: &[&str] = &["Test", "Worksheets", "Presentations + Guided Notes"];
const LEGACY_MARKERS: &[&str] = &["guided notes", "presentations", "tests-quizizz", "homework"];
/// Types whose place depends on the layout (step 4). Practice sets, activities and organizers aren't
/// here: one section's go loose in that section in both layouts, so they say nothing about the unit.
const LAYOUT_SENSITIVE: &[&str] = &[
    "Slides",
    "Guided_Notes",
    "Quiz",
    "Test",
];
const LABS: &str = "Labs-Case Studies-Projects";

fn children(dir: &Path) -> Vec<(String, bool)> {
    let mut v: Vec<(String, bool)> = fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| {
                    (
                        e.file_name().to_string_lossy().to_string(),
                        e.path().is_dir(),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    v.retain(|(n, _)| !n.starts_with('.') && !ignored_system_file(n));
    v.sort();
    v
}

fn find_folder(dir: &Path, name: &str) -> Option<String> {
    children(dir)
        .into_iter()
        .find(|(n, d)| *d && n.eq_ignore_ascii_case(name))
        .map(|(n, _)| n)
}

/// Windows-safe folder title from a DECISIONS.md title (NAMING §2 illegal characters dropped).
fn folder_title(t: &str) -> String {
    classify::naming::clean(t)
}

/// The unit and section folders of the three courses that aren't in the library, outermost first,
/// named as filing would name them. A unit number with more than one folder, or a folder named for
/// another unit, is left to filing, which stops and asks. In Google Drive a course without its folder,
/// or without a single unit folder, is one Drive hasn't loaded yet: making them would give it two.
pub fn missing_folders(lib: &Library, pack: &RulePack) -> Vec<String> {
    let unit = Regex::new(r"(?i)^unit\s+\d").unwrap();
    let mut out = vec![];
    for course in pack.courses.values() {
        let dir = find_folder(lib.root(), &course.name);
        let course_dir = dir.clone().unwrap_or_else(|| course.name.clone());
        let units = children(&lib.root().join(&course_dir));
        if lib.is_in_drive() && !units.iter().any(|(x, d)| *d && unit.is_match(x)) {
            continue;
        }
        for u in &course.units {
            let n = u.number;
            let re = Regex::new(&format!(r"(?i)^unit\s+0*{n}(?:\D|$)")).unwrap();
            let have: Vec<&String> = units
                .iter()
                .filter(|(x, d)| *d && re.is_match(x))
                .map(|(x, _)| x)
                .collect();
            let unit_dir = match have.as_slice() {
                [] => {
                    let name = format!("Unit {n:02} - {}", folder_title(&u.title));
                    out.push(format!("{course_dir}/{name}"));
                    name
                }
                [one] => (*one).clone(),
                _ => continue,
            };
            let inside = children(&lib.root().join(&course_dir).join(&unit_dir));
            for s in &u.sections {
                let Some((a, b)) = s.code.split_once('.') else {
                    continue;
                };
                let re = Regex::new(&format!(
                    r"(?i)^section\s+0*{}\.{}(?:\D|$)",
                    regex::escape(a),
                    regex::escape(b)
                ))
                .unwrap();
                if !inside.iter().any(|(x, d)| *d && re.is_match(x)) {
                    out.push(format!(
                        "{course_dir}/{unit_dir}/Section {:02}.{b} - {}",
                        a.parse::<u32>().unwrap_or(0),
                        folder_title(&s.title)
                    ));
                }
            }
        }
    }
    out
}

/// The DRIVE_ARCHITECTURE §1 layout test, steps 1-6, first match wins.
pub fn layout_test(unit_dir: &Path, pack: &RulePack) -> Result<(Layout, u8), String> {
    if !unit_dir.exists() {
        return Ok((Layout::New, 1));
    }
    let kids = children(unit_dir);
    // Step 2. `Quiz` exists in both layouts, so only the other three folders mark a new-layout unit.
    if kids
        .iter()
        .any(|(n, d)| *d && NEW_LAYOUT_MARKERS.iter().any(|f| n.eq_ignore_ascii_case(f)))
    {
        return Ok((Layout::New, 2));
    }
    let section_re = Regex::new(r"(?i)^section\s+\d").unwrap();
    let legacy_folder = kids
        .iter()
        .any(|(n, d)| *d && LEGACY_MARKERS.contains(&n.to_lowercase().as_str()))
        || kids
            .iter()
            .filter(|(n, d)| *d && section_re.is_match(n))
            .any(|(n, _)| {
                children(&unit_dir.join(n)).iter().any(|(c, d)| {
                    *d && (c.eq_ignore_ascii_case("tests-quizizz")
                        || c.eq_ignore_ascii_case("homework"))
                })
            });
    if legacy_folder {
        return Ok((Layout::Legacy, 3));
    }
    // Steps 4 and 5: file types anywhere inside the unit.
    let mut unreadable = None;
    let mut stack = vec![unit_dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for (n, is_dir) in children(&d) {
            if is_dir {
                stack.push(d.join(&n));
                continue;
            }
            match parse_name(&n, pack) {
                Some(p) if LAYOUT_SENSITIVE.contains(&p.doc_type.as_str()) => {
                    return Ok((Layout::Legacy, 4))
                }
                Some(_) => {}
                None => {
                    unreadable.get_or_insert(n);
                }
            }
        }
    }
    if let Some(n) = unreadable {
        return Err(format!(
            "\"{n}\" in this unit has a name File Butler can't read a type from, so WorkWork's layout test can't decide the unit's layout (step 5: stop and ask)."
        ));
    }
    Ok((Layout::New, 6))
}

struct Tree<'a> {
    lib: &'a Library,
    create: Vec<String>,
}

impl Tree<'_> {
    /// Child folder of `parent` (library-relative) matching `pred`; created as `new_name` if absent.
    fn folder(
        &mut self,
        parent: &str,
        pred: impl Fn(&str) -> bool,
        new_name: &str,
        what: &str,
    ) -> Result<String, String> {
        let abs = self.lib.resolve(parent).map_err(|e| e.to_string())?;
        let matches: Vec<String> = children(&abs)
            .into_iter()
            .filter(|(n, d)| *d && pred(n))
            .map(|(n, _)| n)
            .collect();
        let join = |n: &str| {
            if parent.is_empty() {
                n.to_string()
            } else {
                format!("{parent}/{n}")
            }
        };
        match matches.len() {
            1 => Ok(join(&matches[0])),
            0 => {
                let p = join(new_name);
                self.create.push(p.clone());
                Ok(p)
            }
            _ => Err(format!("There are {} {what} folders that match ({}). WorkWork says ask rather than pick one.", matches.len(), matches.join(", "))),
        }
    }
}

/// When a folder matching unit `n` (or only the folder `only`) is named for another unit in the rules in use (left
/// behind by a renumbering, SHULL-CHG-0172), say which, so Matt knows what to fix. Still a stop: File
/// Butler doesn't file into either until the folder is renamed.
fn leftover_note(lib: &Library, course: &classify::rule_pack::Course, course_dir: &str, n: u32, only: Option<&str>) -> Option<String> {
    let re = Regex::new(r"(?i)^unit\s+0*(\d+)\s*-\s*(.+)$").unwrap();
    let abs = lib.resolve(course_dir).ok()?;
    children(&abs).into_iter().filter(|(name, d)| *d && only.map_or(true, |o| o == name)).find_map(|(name, _)| {
        let c = re.captures(&name)?;
        if c[1].parse::<u32>().ok()? != n {
            return None;
        }
        let title = c[2].trim();
        let other = course.units.iter().find(|u| u.number != n && folder_title(&u.title).eq_ignore_ascii_case(title))?;
        Some(format!(
            "\"{name}\" is named for Unit {} now, after WorkWork renumbered the units. Rename it with the renumber offer at the top of File Butler, then try again.",
            other.number
        ))
    })
}

pub fn route(lib: &Library, pack: &RulePack, c: &Classification, file_name: &str) -> Route {
    match route_inner(lib, pack, c, file_name) {
        Ok(p) => Route::Place(p),
        Err(reason) => Route::Stop { reason },
    }
}

/// A midterm or final exam: `[Course]/Exams/<YYYY-YY> Midterm|Final/` (DRIVE_ARCHITECTURE §1,
/// SHULL-CHG-0166). File Butler creates `Exams` and the year folder the first time it files an exam,
/// and reuses an existing one whatever its letter case. Every file of the exam (student, key, PDF)
/// goes in the same folder; an exam is never filed in its first unit's folder.
pub fn route_exam(
    lib: &Library,
    pack: &RulePack,
    course_slug: &str,
    exam_scope: &str,
    school_year: &str,
    file_name: &str,
) -> Route {
    match route_exam_inner(lib, pack, course_slug, exam_scope, school_year, file_name) {
        Ok(p) => Route::Place(p),
        Err(reason) => Route::Stop { reason },
    }
}

/// The year folder's name: `2026-27 Midterm`, `2026-27 Final`.
pub fn exam_folder_name(exam_scope: &str, school_year: &str) -> Option<String> {
    let which = match exam_scope {
        "midterm" => "Midterm",
        "final" => "Final",
        _ => return None,
    };
    Regex::new(r"^\d{4}-\d{2}$")
        .unwrap()
        .is_match(school_year)
        .then(|| format!("{school_year} {which}"))
}

fn route_exam_inner(
    lib: &Library,
    pack: &RulePack,
    course_slug: &str,
    exam_scope: &str,
    school_year: &str,
    file_name: &str,
) -> Result<Placement, String> {
    let course = pack
        .courses
        .get(course_slug)
        .ok_or("The course isn't in the rule pack.")?;
    let year = exam_folder_name(exam_scope, school_year).ok_or(format!(
        "\"{exam_scope}\" for {school_year} isn't a midterm or final in a YYYY-YY school year."
    ))?;
    let mut t = Tree {
        lib,
        create: vec![],
    };
    let course_dir = t.folder(
        "",
        |n| n.eq_ignore_ascii_case(&course.name),
        &course.name,
        "course",
    )?;
    let exams = t.folder(
        &course_dir,
        |n| n.eq_ignore_ascii_case("Exams"),
        "Exams",
        "Exams",
    )?;
    let folder = t.folder(
        &exams,
        |n| n.eq_ignore_ascii_case(&year),
        &year,
        "exam year",
    )?;
    Ok(Placement {
        folder,
        file_name: file_name.into(),
        create: t.create,
        layout: None,
        layout_step: None,
        rule: format!(
            "{} exam → [Course]/Exams/{year} (SHULL-CHG-0166)",
            if exam_scope == "final" {
                "Final"
            } else {
                "Midterm"
            }
        ),
    })
}

fn route_inner(
    lib: &Library,
    pack: &RulePack,
    c: &Classification,
    file_name: &str,
) -> Result<Placement, String> {
    let slug = c.course.as_deref().ok_or("The course isn't known.")?;
    let course = pack
        .courses
        .get(slug)
        .ok_or("The course isn't in the rule pack.")?;
    let mut t = Tree {
        lib,
        create: vec![],
    };
    let scope = c.scope.as_deref().unwrap_or("");
    let doc_type = c.doc_type.as_deref().unwrap_or("");

    if scope == "image" {
        // NAMING §3: images live in _Brand/Image Library/<Course>/, never in a course folder. Not created here.
        let brand = find_folder(lib.root(), "_Brand").ok_or("There's no _Brand folder in the library for images (NAMING §3). Create it or choose a folder.")?;
        let il = find_folder(&lib.root().join(&brand), "Image Library")
            .ok_or("There's no _Brand/Image Library folder.")?;
        let cf = find_folder(&lib.root().join(&brand).join(&il), &course.name).ok_or(format!(
            "There's no _Brand/Image Library/{} folder.",
            course.name
        ))?;
        return Ok(Placement {
            folder: format!("{brand}/{il}/{cf}"),
            file_name: file_name.into(),
            create: vec![],
            layout: None,
            layout_step: None,
            rule: "NAMING §3: images go to _Brand/Image Library".into(),
        });
    }

    let course_dir = t.folder(
        "",
        |n| n.eq_ignore_ascii_case(&course.name),
        &course.name,
        "course",
    )?;

    // A course-level Reference file (SHULL-CHG-0069), or a file of a type the course's "Reference
    // folder" table lists, whatever its scope (SHULL-CHG-0194). The folder is never created.
    let by_table = scope != "course" && course.files_in_reference(doc_type, file_name);
    if scope == "course" || by_table {
        let abs = lib.resolve(&course_dir).map_err(|e| e.to_string())?;
        let r = find_folder(&abs, "Reference").ok_or(format!(
            "{} has no Reference folder. WorkWork doesn't create it (SHULL-CHG-0069); add it, then file this again.",
            course.name
        ))?;
        return Ok(Placement {
            folder: format!("{course_dir}/{r}"),
            file_name: file_name.into(),
            create: t.create,
            layout: None,
            layout_step: None,
            rule: if by_table {
                format!(
                    "{} Reference folder table: {} → [Course]/Reference (SHULL-CHG-0194)",
                    course.name,
                    doc_type.replace('_', " ")
                )
            } else {
                "Course-level Reference → [Course]/Reference (SHULL-CHG-0069)".into()
            },
        });
    }

    let n = c.unit.ok_or("The unit isn't known.")?;
    let unit = course
        .units
        .iter()
        .find(|u| u.number == n)
        .ok_or(format!("Unit {n} isn't in {}'s DECISIONS.md.", course.name))?;
    let unit_re = Regex::new(&format!(r"(?i)^unit\s+0*{n}(?:\D|$)")).unwrap();
    let unit_dir = t
        .folder(
            &course_dir,
            |x| unit_re.is_match(x),
            &format!("Unit {n:02} - {}", folder_title(&unit.title)),
            "unit",
        )
        .map_err(|e| leftover_note(lib, course, &course_dir, n, None).map_or(e.clone(), |note| format!("{e} {note}")))?;
    // The one folder for this number is named for another unit: filing there would put the document
    // in the wrong unit's folder.
    if !t.create.contains(&unit_dir) {
        let name = unit_dir.rsplit('/').next().unwrap_or(&unit_dir);
        if let Some(note) = leftover_note(lib, course, &course_dir, n, Some(name)) {
            return Err(note);
        }
    }
    let unit_abs = lib.resolve(&unit_dir).map_err(|e| e.to_string())?;
    let (layout, step) = layout_test(&unit_abs, pack)?;

    let section_dir = |t: &mut Tree| -> Result<String, String> {
        let code = c.section.clone().ok_or("The section isn't known.")?;
        let (u, s) = code.split_once('.').ok_or("bad section code")?;
        let s_obj = unit
            .sections
            .iter()
            .find(|x| x.code == code)
            .ok_or(format!("Section {code} isn't in Unit {n}."))?;
        let re = Regex::new(&format!(
            r"(?i)^section\s+0*{}\.{}(?:\D|$)",
            regex::escape(u),
            regex::escape(s)
        ))
        .unwrap();
        t.folder(
            &unit_dir,
            |x| re.is_match(x),
            &format!(
                "Section {:02}.{s} - {}",
                u.parse::<u32>().unwrap_or(0),
                folder_title(&s_obj.title)
            ),
            "section",
        )
    };
    let single = scope == "section";
    // The parent a loose file goes in: its section if single-section, else the unit.
    let loose = |t: &mut Tree| -> Result<String, String> {
        if single {
            section_dir(t)
        } else {
            Ok(unit_dir.clone())
        }
    };

    let (folder, rule) = match layout {
        Layout::New => {
            let content = match doc_type {
                "Slides" | "Guided_Notes" => Some("Presentations + Guided Notes"),
                "Quiz" => Some("Quiz"),
                "Test" => Some("Test"),
                // One section's go loose in the section, below; only a set with no single section
                // uses Worksheets.
                "Practice_Set" | "Activity" | "Organizer" if !single => Some("Worksheets"),
                _ => None,
            };
            if let Some(f) = content {
                // Reuse before create, case-insensitively; created on demand (SHULL-CHG-0104).
                let p = t.folder(&unit_dir, |x| x.eq_ignore_ascii_case(f), f, "content")?;
                (
                    p,
                    format!("New-layout unit: {} → {f}", doc_type.replace('_', " ")),
                )
            } else if matches!(doc_type, "Lab" | "Rubric") && single {
                let sec = section_dir(&mut t)?;
                let sec_abs = lib.resolve(&sec).map_err(|e| e.to_string())?;
                match find_folder(&sec_abs, LABS) {
                    Some(l) => (
                        format!("{sec}/{l}"),
                        format!("Labs and rubrics → Section/{LABS}"),
                    ),
                    None => (
                        sec,
                        format!("Labs and rubrics → loose in the section ({LABS} not present)"),
                    ),
                }
            } else {
                (
                    loose(&mut t)?,
                    match doc_type {
                        "Practice_Set" | "Activity" | "Organizer" => {
                            format!("New-layout unit: {} for one section → loose in the section", doc_type.replace('_', " "))
                        }
                        _ => "No row in the new-layout table → loose in the section or unit".into(),
                    },
                )
            }
        }
        Layout::Legacy => {
            let unit_folder = match doc_type {
                "Guided_Notes" => Some("Guided Notes"),
                "Slides" => Some("Presentations"),
                "Quiz" | "Test" => Some("Quiz"),
                _ => None,
            };
            if let Some(f) = unit_folder {
                match find_folder(&unit_abs, f) {
                    Some(x) => (format!("{unit_dir}/{x}"), format!("Legacy unit: {} → {f}", doc_type.replace('_', " "))),
                    None => (unit_dir.clone(), format!("Legacy unit: {f} folder not present → loose in the unit (nothing is created)")),
                }
            } else if matches!(doc_type, "Lab" | "Rubric") && single {
                let sec = section_dir(&mut t)?;
                let sec_abs = lib.resolve(&sec).map_err(|e| e.to_string())?;
                match find_folder(&sec_abs, LABS) {
                    Some(l) => (
                        format!("{sec}/{l}"),
                        format!("Legacy unit: labs → Section/{LABS}"),
                    ),
                    None => (sec, "Legacy unit: labs → loose in the section".into()),
                }
            } else {
                (
                    loose(&mut t)?,
                    "Legacy unit: loose in the section (single section) or unit".into(),
                )
            }
        }
    };
    Ok(Placement {
        folder,
        file_name: file_name.into(),
        create: t.create,
        layout: Some(layout),
        layout_step: Some(step),
        rule,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use classify::{classify, FileFacts, Thresholds};

    fn setup() -> (tempfile::TempDir, Library, RulePack) {
        let d = tempfile::tempdir().unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        (d, lib, RulePack::embedded())
    }
    fn cls(name: &str, hint: Option<&str>) -> Classification {
        classify(
            &FileFacts {
                file_name: name.into(),
                folder_course_hint: hint.map(Into::into),
                ..Default::default()
            },
            &RulePack::embedded(),
            Thresholds::default(),
        )
    }
    fn place(lib: &Library, pack: &RulePack, name: &str, hint: Option<&str>) -> Route {
        let c = cls(name, hint);
        route(lib, pack, &c, c.proposed_name.as_deref().unwrap_or(name))
    }
    fn unit_dir(pack: &RulePack, slug: &str, n: u32) -> String {
        let c = &pack.courses[slug];
        format!(
            "{}/Unit {n:02} - {}",
            c.name,
            folder_title(&c.units.iter().find(|u| u.number == n).unwrap().title)
        )
    }

    #[test]
    fn a_folder_named_for_another_unit_is_named_in_the_stop_and_never_filed_into() {
        let (_d, lib, pack) = setup();
        // Left behind by the Chemistry U7/U8 swap (SHULL-CHG-0172), double space and all.
        fs::create_dir_all(lib.root().join("Chemistry/Unit 07 -  The Mole & Chemical Quantities/Worksheets")).unwrap();
        let Route::Stop { reason } = place(&lib, &pack, "C Unit 7 Slides - Chemical Reactions.pptx", None) else {
            panic!("the only Unit 07 folder is The Mole's: filing there would misfile")
        };
        assert!(reason.contains("named for Unit 8 now"), "{reason}");
        fs::create_dir_all(lib.root().join(unit_dir(&pack, "chemistry", 7))).unwrap();
        let Route::Stop { reason } = place(&lib, &pack, "C Unit 7 Slides - Chemical Reactions.pptx", None) else {
            panic!("two Unit 07 folders")
        };
        assert!(reason.contains("2 unit folders that match"), "{reason}");
        assert!(reason.contains("\"Unit 07 -  The Mole & Chemical Quantities\" is named for Unit 8 now"), "{reason}");
    }

    #[test]
    fn every_section_of_every_course_has_a_folder_name_windows_accepts() {
        // WorkWork's reader ran the last section of a unit on into the text after the list: "Section 15.6 - …" came
        // out 5,000 characters long, and the first document filed there failed (build.mjs, sectionTitle).
        let (_d, lib, pack) = setup();
        let mut seen = 0;
        for course in pack.courses.values() {
            for s in course.units.iter().flat_map(|u| &u.sections) {
                let name = format!("{}{} Practice Set - Topic.docx", course.letter, s.code);
                let p = match place(&lib, &pack, &name, None) {
                    Route::Place(p) => p,
                    other => panic!("{name}: {other:?}"),
                };
                let folder = p.folder.rsplit('/').next().unwrap();
                assert!(folder.starts_with("Section ") && folder.chars().count() <= 90, "{} characters: {:.120}", folder.chars().count(), folder);
                assert!(!folder.contains("Section count") && !folder.contains("out of 10"), "{folder}");
                fs::create_dir_all(lib.root().join(&p.folder)).unwrap();
                seen += 1;
            }
        }
        assert!(seen > 150, "{seen} sections");
    }

    #[test]
    fn a_practice_set_goes_in_its_section_and_leaves_the_unit_new_layout() {
        let (_d, lib, pack) = setup();
        let ud = unit_dir(&pack, "physics", 1);
        for name in ["1.3 Practice Set - Motion Graphs.docx", "1.3 Practice Set Key - Motion Graphs.docx", "1.3 Activity - Motion Graphs.docx"] {
            let Route::Place(p) = place(&lib, &pack, name, None) else { panic!("{name}") };
            assert_eq!(p.layout, Some(Layout::New), "{name}");
            assert!(p.folder.starts_with(&format!("{ud}/Section 01.3 - ")), "{}", p.folder);
            assert_eq!(p.create.last(), Some(&p.folder).filter(|_| !p.create.is_empty()));
            fs::create_dir_all(lib.root().join(&p.folder)).unwrap();
            fs::write(lib.root().join(&p.folder).join(name), b"x").unwrap();
        }
        // The filed practice sets don't turn the unit into a legacy one.
        let Route::Place(q) = place(&lib, &pack, "1.3 Quiz - Motion Graphs.docx", None) else { panic!() };
        assert_eq!((q.layout, q.layout_step), (Some(Layout::New), Some(6)));
        assert_eq!(q.folder, format!("{ud}/Quiz"));
        // An existing Worksheets folder doesn't draw one section's set back in.
        fs::create_dir_all(lib.root().join(&ud).join("Worksheets")).unwrap();
        let Route::Place(p) = place(&lib, &pack, "1.3 Practice Set - Motion Graphs.docx", None) else { panic!() };
        assert!(p.folder.starts_with(&format!("{ud}/Section 01.3 - ")), "{}", p.folder);
    }

    #[test]
    fn a_whole_unit_practice_set_uses_worksheets_made_on_demand() {
        let (_d, lib, pack) = setup();
        let Route::Place(p) = place(&lib, &pack, "Unit 1 Practice Set - 1D Motion.docx", Some("physics")) else {
            panic!()
        };
        let ud = unit_dir(&pack, "physics", 1);
        assert_eq!((p.layout, p.layout_step), (Some(Layout::New), Some(1)));
        assert_eq!(p.folder, format!("{ud}/Worksheets"));
        assert_eq!(p.create, vec!["Physics".to_string(), ud.clone(), format!("{ud}/Worksheets")]);
    }

    #[test]
    fn legacy_unit_files_loose_without_creating_content_folders() {
        let (_d, lib, pack) = setup();
        let ud = unit_dir(&pack, "physics", 1);
        fs::create_dir_all(lib.root().join(&ud).join("Guided Notes")).unwrap();
        // Slides in a legacy unit with no Presentations folder → loose in the unit, nothing created.
        let Route::Place(p) = place(&lib, &pack, "1.3 Slides - Motion Graphs.pptx", None) else {
            panic!()
        };
        assert_eq!((p.layout, p.layout_step), (Some(Layout::Legacy), Some(3)));
        assert_eq!(p.folder, ud);
        assert!(p.create.is_empty());
        // Guided notes → the existing Guided Notes folder, matched case-insensitively.
        let Route::Place(g) = place(&lib, &pack, "Unit 1 Guided Notes - 1D Motion.docx", None)
        else {
            panic!()
        };
        assert_eq!(g.folder, format!("{ud}/Guided Notes"));
        // Homework in a legacy unit → loose in the section (created per §2 rule 3).
        let Route::Place(h) = place(&lib, &pack, "1.3 Practice Set - Motion Graphs.docx", None)
        else {
            panic!()
        };
        assert!(
            h.folder.starts_with(&format!("{ud}/Section 01.3 - ")),
            "{}",
            h.folder
        );
    }

    #[test]
    fn existing_files_decide_the_layout_and_unreadable_files_stop() {
        let (_d, lib, pack) = setup();
        let ud = unit_dir(&pack, "physics", 1);
        fs::create_dir_all(lib.root().join(&ud)).unwrap();
        fs::write(lib.root().join(&ud).join("1.1 Quiz.docx"), b"q").unwrap();
        let Route::Place(p) = place(&lib, &pack, "1.3 Lab - Motion Graphs.pdf", None) else {
            panic!()
        };
        assert_eq!(p.layout_step, Some(4));
        fs::remove_file(lib.root().join(&ud).join("1.1 Quiz.docx")).unwrap();
        fs::write(lib.root().join(&ud).join("notes from tuesday.docx"), b"?").unwrap();
        let r = place(&lib, &pack, "1.3 Lab - Motion Graphs.pdf", None);
        assert!(
            matches!(r, Route::Stop { ref reason } if reason.contains("step 5")),
            "{r:?}"
        );
    }

    #[test]
    fn new_layout_markers_and_labs_folder() {
        let (_d, lib, pack) = setup();
        let ud = unit_dir(&pack, "physics", 1);
        fs::create_dir_all(lib.root().join(&ud).join("tEST")).unwrap();
        let secs = lib
            .root()
            .join(&ud)
            .join("Section 01.3 - Motion Graphs")
            .join("Labs-Case Studies-Projects");
        fs::create_dir_all(&secs).unwrap();
        let Route::Place(t) = place(&lib, &pack, "Unit 1 Test A - 1D Motion.docx", None) else {
            panic!()
        };
        assert_eq!(t.layout_step, Some(2));
        assert_eq!(
            t.folder,
            format!("{ud}/tEST"),
            "reuse the existing folder whatever its case, never a near-duplicate"
        );
        let Route::Place(l) = place(&lib, &pack, "1.3 Lab - Motion Graphs.pdf", None) else {
            panic!()
        };
        assert_eq!(
            l.folder,
            format!("{ud}/Section 01.3 - Motion Graphs/Labs-Case Studies-Projects")
        );
        assert!(l.create.is_empty());
    }

    #[test]
    fn two_matching_unit_folders_stop() {
        let (_d, lib, pack) = setup();
        fs::create_dir_all(lib.root().join("Physics/Unit 01 - Motion")).unwrap();
        fs::create_dir_all(lib.root().join("Physics/Unit 1 - old")).unwrap();
        let r = place(&lib, &pack, "1.3 Lab - Motion Graphs.pdf", None);
        assert!(matches!(r, Route::Stop { .. }), "{r:?}");
        // and Unit 10 is not mistaken for Unit 1
        fs::remove_dir(lib.root().join("Physics/Unit 1 - old")).unwrap();
        fs::create_dir_all(lib.root().join("Physics/Unit 10 - Modern")).unwrap();
        let Route::Place(p) = place(&lib, &pack, "1.3 Lab - Motion Graphs.pdf", None) else {
            panic!()
        };
        assert!(p.folder.starts_with("Physics/Unit 01 - Motion"));
    }

    #[test]
    fn course_reference_needs_an_existing_reference_folder() {
        let (_d, lib, pack) = setup();
        assert!(matches!(
            place(&lib, &pack, "Reference - Polyatomic Ions.pdf", None),
            Route::Stop { .. }
        ));
        fs::create_dir_all(lib.root().join("Chemistry/reference")).unwrap();
        let Route::Place(p) = place(&lib, &pack, "Reference - Polyatomic Ions.pdf", None) else {
            panic!()
        };
        assert_eq!(p.folder, "Chemistry/reference");
    }

    /// The embedded pack with Chemistry's "Reference folder" table, as WorkWork's
    /// `referenceFolder()` reads it from courses/chemistry/DECISIONS.md (SHULL-CHG-0194).
    fn with_chem_table(mut pack: RulePack) -> RulePack {
        use classify::rule_pack::ReferenceFolderRow;
        pack.courses.get_mut("chemistry").unwrap().reference_folder = vec![
            ReferenceFolderRow { doc_type: "Reference".into(), descriptor: None },
            ReferenceFolderRow { doc_type: "Organizer".into(), descriptor: Some("Flowchart".into()) },
        ];
        pack
    }

    #[test]
    fn chemistry_reference_sheets_and_flowcharts_of_any_scope_go_to_the_reference_folder() {
        let (_d, lib, pack) = setup();
        let pack = with_chem_table(pack);
        let place = |name: &str| {
            let c = cls(name, None);
            route(&lib, &pack, &c, c.proposed_name.as_deref().unwrap_or(name))
        };
        // Never created: no Reference folder, no filing.
        assert!(matches!(place("C Unit 6 Reference - Nomenclature Toolkit.pdf"), Route::Stop { .. }));
        fs::create_dir_all(lib.root().join("Chemistry/Reference")).unwrap();
        for name in [
            "C Unit 6 Reference - Nomenclature Toolkit.pdf",
            "C Unit 7 Reference - Chemical Reactions Toolkit.pdf",
            "C Unit 6 Organizer - Nomenclature Flowchart.pdf",
            "C Reference - Polyatomic Ions.pdf",
        ] {
            let Route::Place(p) = place(name) else { panic!("{name}") };
            assert_eq!(p.folder, "Chemistry/Reference", "{name}");
            assert!(p.create.iter().all(|f| !f.starts_with("Chemistry/Unit")), "{name}: {:?}", p.create);
        }
        // An organizer that isn't a flowchart keeps its usual folder.
        let Route::Place(o) = place("C Unit 6 Organizer - Naming Ionic Compounds.pdf") else { panic!() };
        assert_ne!(o.folder, "Chemistry/Reference");
    }

    #[test]
    fn a_course_without_the_table_files_unit_reference_sheets_in_the_unit() {
        let (_d, lib, pack) = setup();
        let pack = with_chem_table(pack);
        fs::create_dir_all(lib.root().join("Physics/Reference")).unwrap();
        let c = cls("P Unit 3 Reference.pdf", None);
        let Route::Place(p) = route(&lib, &pack, &c, c.proposed_name.as_deref().unwrap_or("P Unit 3 Reference.pdf")) else {
            panic!("{c:?}")
        };
        assert!(p.folder.starts_with("Physics/Unit 03"), "{}", p.folder);
    }

    #[test]
    fn exam_goes_to_exams_year_folder_created_first_time_and_reused_case_insensitively() {
        let (_d, lib, pack) = setup();
        let Route::Place(p) = route_exam(
            &lib,
            &pack,
            "chemistry",
            "midterm",
            "2026-27",
            "C Midterm Test A - Units 1-4.docx",
        ) else {
            panic!()
        };
        assert_eq!(p.folder, "Chemistry/Exams/2026-27 Midterm");
        assert_eq!(
            p.create,
            vec![
                "Chemistry",
                "Chemistry/Exams",
                "Chemistry/Exams/2026-27 Midterm"
            ]
        );

        // An existing folder is reused whatever its case; only the missing year folder is made.
        fs::create_dir_all(lib.root().join("Chemistry/exams/2026-27 midterm")).unwrap();
        let Route::Place(p) = route_exam(&lib, &pack, "chemistry", "midterm", "2026-27", "x.docx")
        else {
            panic!()
        };
        assert_eq!(p.folder, "Chemistry/exams/2026-27 midterm");
        assert!(p.create.is_empty());
        let Route::Place(p) = route_exam(&lib, &pack, "chemistry", "final", "2026-27", "x.docx")
        else {
            panic!()
        };
        assert_eq!(p.folder, "Chemistry/exams/2026-27 Final");
        assert_eq!(p.create, vec!["Chemistry/exams/2026-27 Final"]);

        assert!(matches!(
            route_exam(&lib, &pack, "chemistry", "quarter", "2026-27", "x.docx"),
            Route::Stop { .. }
        ));
        assert!(matches!(
            route_exam(&lib, &pack, "chemistry", "final", "2026", "x.docx"),
            Route::Stop { .. }
        ));
    }
}
