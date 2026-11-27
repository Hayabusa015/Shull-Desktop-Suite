//! What a folder is, for the Files header: a course, a unit (with its sections from DECISIONS.md
//! and how many of them have material), or a plain folder. Counts come from the files on disk;
//! course facts come only from the rule pack.

use classify::{parse_name, NameScope, RulePack};
use file_registry::Library;
use regex::Regex;
use serde::Serialize;
use std::fs;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SectionCount {
    pub code: String,
    pub title: String,
    pub files: u32,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FolderSummary {
    /// "root" | "course" | "unit" | "folder"
    pub kind: String,
    pub title: String,
    pub course: Option<String>,
    pub unit: Option<u32>,
    pub files: u32,
    pub folders: u32,
    #[ts(type = "number")]
    pub bytes: u64,
    /// Unit only: sections from DECISIONS.md with the files whose names carry that code.
    pub sections: Vec<SectionCount>,
    /// Unit only: files named at unit level (Unit N ...).
    pub unit_level_files: u32,
    /// Course only: units in DECISIONS.md, and how many have a folder here.
    pub units_total: u32,
    pub units_present: u32,
    pub truncated: bool,
}

const CAP: u32 = 20_000;

pub fn summarize(
    lib: &Library,
    pack: Option<&RulePack>,
    rel: &str,
) -> Result<FolderSummary, String> {
    let abs = lib.resolve(rel).map_err(|e| e.to_string())?;
    if !abs.is_dir() {
        return Err(format!("{rel} isn't a folder"));
    }
    let parts: Vec<&str> = rel.split('/').filter(|p| !p.is_empty()).collect();
    let title = parts
        .last()
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Library".into());
    let mut s = FolderSummary {
        kind: if parts.is_empty() {
            "root".into()
        } else {
            "folder".into()
        },
        title,
        course: None,
        unit: None,
        files: 0,
        folders: 0,
        bytes: 0,
        sections: vec![],
        unit_level_files: 0,
        units_total: 0,
        units_present: 0,
        truncated: false,
    };
    let course = pack.and_then(|p| {
        parts
            .first()
            .and_then(|c| p.courses.values().find(|x| x.name.eq_ignore_ascii_case(c)))
    });
    let unit_re = Regex::new(r"(?i)^unit\s+0*(\d{1,2})(?:\D|$)").unwrap();
    let unit = match (course, parts.get(1)) {
        (Some(c), Some(u)) if parts.len() == 2 => unit_re
            .captures(u)
            .and_then(|m| m[1].parse::<u32>().ok())
            .and_then(|n| c.units.iter().find(|x| x.number == n)),
        _ => None,
    };
    if let Some(c) = course {
        s.course = Some(c.slug.clone());
        if parts.len() == 1 {
            s.kind = "course".into();
            s.units_total = c.units.len() as u32;
            if let Ok(rd) = fs::read_dir(&abs) {
                let nums: std::collections::HashSet<u32> = rd
                    .flatten()
                    .filter(|e| e.path().is_dir())
                    .filter_map(|e| {
                        unit_re
                            .captures(&e.file_name().to_string_lossy())
                            .and_then(|m| m[1].parse().ok())
                    })
                    .collect();
                s.units_present =
                    c.units.iter().filter(|u| nums.contains(&u.number)).count() as u32;
            }
        }
    }
    if let Some(u) = unit {
        s.kind = "unit".into();
        s.unit = Some(u.number);
        s.sections = u
            .sections
            .iter()
            .map(|x| SectionCount {
                code: x.code.clone(),
                title: x.title.clone(),
                files: 0,
            })
            .collect();
    }
    let mut stack = vec![abs];
    while let Some(d) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || crate::filters::is_ignored(&name) {
                continue;
            }
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            if s.files + s.folders >= CAP {
                s.truncated = true;
                return Ok(s);
            }
            if ft.is_dir() {
                s.folders += 1;
                stack.push(e.path());
                continue;
            }
            s.files += 1;
            s.bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
            if let (Some(p), true) = (pack, s.kind == "unit") {
                match parse_name(&name, p).map(|x| x.scope) {
                    Some(NameScope::Section { code }) => {
                        if let Some(sc) = s.sections.iter_mut().find(|x| x.code == code) {
                            sc.files += 1;
                        }
                    }
                    Some(NameScope::Unit { number }) if Some(number) == s.unit => {
                        s.unit_level_files += 1
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_summary_counts_sections_from_decisions() {
        let d = tempfile::tempdir().unwrap();
        let lib = Library::new(d.path().join("L")).unwrap();
        let pack = RulePack::embedded();
        let u = lib.root().join("Physics/Unit 01 - Motion/Worksheets");
        fs::create_dir_all(&u).unwrap();
        fs::write(u.join("1.3 Practice Set - Motion Graphs.docx"), b"x").unwrap();
        fs::write(u.join("1.3 Practice Set Key - Motion Graphs.docx"), b"x").unwrap();
        fs::write(
            u.parent().unwrap().join("Unit 1 Test A - 1D Motion.docx"),
            b"x",
        )
        .unwrap();
        let s = summarize(&lib, Some(&pack), "Physics/Unit 01 - Motion").unwrap();
        assert_eq!(s.kind, "unit");
        assert_eq!(s.unit, Some(1));
        assert_eq!(s.files, 3);
        assert_eq!(s.unit_level_files, 1);
        let want = pack.courses["physics"]
            .units
            .iter()
            .find(|u| u.number == 1)
            .unwrap()
            .sections
            .len();
        assert_eq!(
            s.sections.len(),
            want,
            "every section from DECISIONS.md, even empty ones"
        );
        assert_eq!(
            s.sections.iter().find(|x| x.code == "1.3").unwrap().files,
            2
        );
        let c = summarize(&lib, Some(&pack), "Physics").unwrap();
        assert_eq!((c.kind.as_str(), c.units_present), ("course", 1));
        assert_eq!(
            summarize(&lib, None, "Physics/Unit 01 - Motion")
                .unwrap()
                .kind,
            "folder",
            "personal profiles have no units"
        );
    }
}
