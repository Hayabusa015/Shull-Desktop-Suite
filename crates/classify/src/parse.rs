//! Read a filename back into its parts: the inverse of `naming::document_name`.
//!
//! Grammar authority: WorkWork `standards/NAMING.md` §2 (document names) and §3 (image names).
//! Legacy `SHULL_`/`CHEM_U1_S1.2_...` names (pre-SHULL-CHG-0024) are recognised as weaker evidence.
//! Since SHULL-CHG-0148 a WorkWork name starts with a course letter (`P1.3 Lab`, `C Unit 2 Test`,
//! `G Reference - Rock Cycle.pdf`). Names from before 0148 have none; they are still read, and
//! `engine` decides their course from other evidence.

use crate::RulePack;
use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
#[serde(tag = "level", rename_all = "camelCase")]
pub enum NameScope {
    Section {
        code: String,
    },
    Unit {
        number: u32,
    },
    Course,
    /// A midterm or final exam (NAMING §2, SHULL-CHG-0166): `C Midterm Test A - Units 1-4`.
    /// `exam` is `midterm` or `final`; `units` ascending.
    Exam {
        exam: String,
        units: Vec<u32>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ParsedName {
    pub scope: NameScope,
    /// NAMING type in its underscore form (`Practice_Set`).
    pub doc_type: String,
    pub version: Option<String>,
    pub key: bool,
    /// Text after " - " (topic plus any descriptor), as written.
    pub topic: Option<String>,
    pub extension: String,
    /// A course stated by the name itself: the C/P/G letter, a legacy prefix or an image prefix.
    /// Names from before SHULL-CHG-0148 have none.
    pub course: Option<String>,
    pub legacy: bool,
    pub image: bool,
}

/// Browser and Explorer decorations that are not part of a document's name.
pub fn strip_decorations(stem: &str) -> String {
    let mut s = stem.trim().to_string();
    for p in ["Copy of ", "copy of "] {
        if let Some(rest) = s.strip_prefix(p) {
            s = rest.to_string();
        }
    }
    let re = crate::re(r"(?:\s*\(\d{1,3}\)|\s+-\s+Copy(?:\s*\(\d+\))?)+$");
    re.replace(&s, "").trim().to_string()
}

fn split_ext(file_name: &str) -> (String, String) {
    match file_name.rfind('.') {
        Some(i) if i > 0 => (
            file_name[..i].to_string(),
            file_name[i + 1..].to_lowercase(),
        ),
        _ => (file_name.to_string(), String::new()),
    }
}

const COURSE_PREFIX: &[(&str, &str)] = &[
    ("chem", "chemistry"),
    ("phys", "physics"),
    ("geo", "geology"),
];
fn letter_course(l: Option<regex::Match>) -> Option<String> {
    match l?.as_str().to_ascii_uppercase().as_str() {
        "C" => Some("chemistry".into()),
        "P" => Some("physics".into()),
        "G" => Some("geology".into()),
        _ => None,
    }
}
const IMAGE_EXT: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg"];

/// The units of an exam name: a range "1-4" or a list "1, 2 and 4" (NAMING §2). Two or more.
pub fn exam_units(text: &str) -> Option<Vec<u32>> {
    let t = text.trim();
    let range = crate::re(r"^(\d{1,2})-(\d{1,2})$");
    let mut v: Vec<u32> = if let Some(c) = range.captures(t) {
        let (a, b): (u32, u32) = (c[1].parse().ok()?, c[2].parse().ok()?);
        if b <= a {
            return None;
        }
        (a..=b).collect()
    } else {
        let list = crate::re(r"^\d{1,2}(?:,\s*\d{1,2})*\s+and\s+\d{1,2}$");
        if !list.is_match(t) {
            return None;
        }
        t.split(|ch: char| ch == ',' || ch.is_whitespace())
            .filter(|w| !w.is_empty() && *w != "and")
            .map(|w| w.parse().ok())
            .collect::<Option<Vec<u32>>>()?
    };
    let n = v.len();
    v.sort_unstable();
    v.dedup();
    (v.len() == n && n >= 2).then_some(v)
}

pub fn parse_name(file_name: &str, pack: &RulePack) -> Option<ParsedName> {
    let (raw_stem, ext) = split_ext(file_name);
    let stem = strip_decorations(&raw_stem);

    // Types, longest first so "Guided Notes" wins over a shorter overlap; spaces or underscores.
    let mut types: Vec<&String> = pack.types.iter().collect();
    types.sort_by_key(|t| std::cmp::Reverse(t.len()));
    let alt = types
        .iter()
        .map(|t| regex::escape(t).replace('_', "[ _]"))
        .collect::<Vec<_>>()
        .join("|");
    let canon = |found: &str| -> String {
        let f = found.replace(' ', "_").to_lowercase();
        pack.types
            .iter()
            .find(|t| t.to_lowercase() == f)
            .cloned()
            .unwrap_or_else(|| found.replace(' ', "_"))
    };
    let tail = r"(?:\s+([A-D]))?(?:\s+(Key))?(?:\s+-\s+(.+))?$";

    // Course-level: "Reference - Topic.pdf" (SHULL-CHG-0069).
    let course_re = crate::re(r"(?i)^(?:([CPG])\s+)?Reference\s+-\s+(.+)$");
    if ext == "pdf" {
        if let Some(c) = course_re.captures(&stem) {
            return Some(ParsedName {
                scope: NameScope::Course,
                doc_type: "Reference".into(),
                version: None,
                key: false,
                topic: Some(c[2].trim().to_string()),
                extension: ext,
                course: letter_course(c.get(1)),
                legacy: false,
                image: false,
            });
        }
    }
    // Exam-level: "C Midterm Test A Key - Units 1-4 Written.docx" (SHULL-CHG-0166, descriptor 0170).
    let exam_re = crate::re(
        r"(?i)^([CPG])\s+(Midterm|Final)\s+(Study[ _]Guide|Test)(?:\s+([A-D]))?(?:\s+(Key))?\s+-\s+Units\s+(.+?)(?:\s+(Written))?$",
    );
    if let Some(c) = exam_re.captures(&stem) {
        if let Some(units) = exam_units(&c[6]) {
            return Some(ParsedName {
                scope: NameScope::Exam {
                    exam: c[2].to_lowercase(),
                    units,
                },
                doc_type: canon(&c[3]),
                version: c.get(4).map(|m| m.as_str().to_uppercase()),
                key: c.get(5).is_some(),
                topic: c.get(7).map(|_| "Written".to_string()),
                extension: ext,
                course: letter_course(c.get(1)),
                legacy: false,
                image: false,
            });
        }
    }
    // Section-level: "1.3 Lab A Key - Topic".
    let section_re = crate::re(&format!(r"(?i)^([CPG])?(\d{{1,2}}\.\d)\s+({alt}){tail}"));
    if let Some(c) = section_re.captures(&stem) {
        return Some(ParsedName {
            scope: NameScope::Section {
                code: normalise_code(&c[2]),
            },
            doc_type: canon(&c[3]),
            version: c.get(4).map(|m| m.as_str().to_uppercase()),
            key: c.get(5).is_some(),
            topic: c.get(6).map(|m| m.as_str().trim().to_string()),
            extension: ext,
            course: letter_course(c.get(1)),
            legacy: false,
            image: false,
        });
    }
    // Unit-level: "Unit 1 Test B Key - Title".
    let unit_re = crate::re(&format!(
        r"(?i)^(?:([CPG])\s+)?Unit\s+0*(\d{{1,2}})\s+({alt}){tail}"
    ));
    if let Some(c) = unit_re.captures(&stem) {
        return Some(ParsedName {
            scope: NameScope::Unit {
                number: c[2].parse().ok()?,
            },
            doc_type: canon(&c[3]),
            version: c.get(4).map(|m| m.as_str().to_uppercase()),
            key: c.get(5).is_some(),
            topic: c.get(6).map(|m| m.as_str().trim().to_string()),
            extension: ext,
            course: letter_course(c.get(1)),
            legacy: false,
            image: false,
        });
    }
    // Image: "chem_u02_s2.5_spectra.png" / "geo_u03_quartz.png" (NAMING §3).
    let img_re = crate::re(r"^(chem|phys|geo)_u(\d{1,2})(?:_s(\d{1,2}\.\d))?_(.+)$");
    if IMAGE_EXT.contains(&ext.as_str()) {
        if let Some(c) = img_re.captures(&stem) {
            let course = COURSE_PREFIX
                .iter()
                .find(|(p, _)| *p == &c[1])
                .map(|(_, s)| s.to_string());
            let scope = match c.get(3) {
                Some(code) => NameScope::Section {
                    code: normalise_code(code.as_str()),
                },
                None => NameScope::Unit {
                    number: c[2].parse().ok()?,
                },
            };
            return Some(ParsedName {
                scope,
                doc_type: "Image".into(),
                version: None,
                key: false,
                topic: Some(c[4].to_string()),
                extension: ext,
                course,
                legacy: false,
                image: true,
            });
        }
    }
    // Legacy: "GEO_U1_S1.2-S1.4_Guided_Cornell_Notes", "SHULL_CHEM_U01_S1.5_Practice_Set".
    let legacy_re = crate::re(
        r"(?i)^(?:SHULL_)?(CHEM|PHYS|GEO)_U(\d{1,2})(?:_S(\d{1,2}\.\d)(-S?\d{1,2}\.\d)?)?_(.+)$",
    );
    if let Some(c) = legacy_re.captures(&stem) {
        let course = COURSE_PREFIX
            .iter()
            .find(|(p, _)| p.eq_ignore_ascii_case(&c[1]))
            .map(|(_, s)| s.to_string());
        let words = c[5].replace('_', " ");
        let type_re = crate::re(&format!(r"(?i)\b({alt})\b"));
        let doc_type = type_re.captures(&words).map(|t| canon(&t[1]))?;
        let unit: u32 = c[2].parse().ok()?;
        let scope = match (c.get(3), c.get(4)) {
            (Some(code), None) => NameScope::Section {
                code: normalise_code(code.as_str()),
            },
            _ => NameScope::Unit { number: unit },
        };
        return Some(ParsedName {
            scope,
            doc_type,
            version: None,
            key: crate::re(r"(?i)\bkey\b").is_match(&words),
            topic: None,
            extension: ext,
            course,
            legacy: true,
            image: false,
        });
    }
    None
}

/// "01.3" -> "1.3": the DECISIONS.md form (NAMING §2: section codes are not padded).
pub fn normalise_code(code: &str) -> String {
    match code.split_once('.') {
        Some((u, s)) => format!(
            "{}.{}",
            u.trim_start_matches('0').parse::<u32>().unwrap_or(0),
            s
        ),
        None => code.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(name: &str) -> Option<ParsedName> {
        parse_name(name, &RulePack::embedded())
    }

    #[test]
    fn exam_names_read_back() {
        let x = p("C Midterm Test A Key - Units 1-4 Written.docx").unwrap();
        assert_eq!(
            x.scope,
            NameScope::Exam {
                exam: "midterm".into(),
                units: vec![1, 2, 3, 4]
            }
        );
        assert_eq!(x.doc_type, "Test");
        assert_eq!(x.version.as_deref(), Some("A"));
        assert!(x.key);
        assert_eq!(x.topic.as_deref(), Some("Written"));
        assert_eq!(x.course.as_deref(), Some("chemistry"));
        let g = p("G Final Study Guide - Units 1, 2 and 4.pdf").unwrap();
        assert_eq!(
            g.scope,
            NameScope::Exam {
                exam: "final".into(),
                units: vec![1, 2, 4]
            }
        );
        assert_eq!(g.doc_type, "Study_Guide");
        assert_eq!(g.version, None);
        assert_eq!(g.topic, None);
        assert_eq!(exam_units("5-7"), Some(vec![5, 6, 7]));
        assert_eq!(exam_units("3"), None);
        assert_eq!(exam_units("4-2"), None);
        assert_eq!(exam_units("1, 1 and 2"), None);
        assert!(p("C Midterm Test A - Units 3.docx").is_none());
    }

    #[test]
    fn current_grammar_round_trips_the_workwork_vectors() {
        #[derive(serde::Deserialize)]
        struct V {
            input: crate::NameInput,
            expect: Option<String>,
        }
        #[derive(serde::Deserialize)]
        struct Vs {
            vectors: Vec<V>,
        }
        let vs: Vs = serde_json::from_str(include_str!(
            "../../../packages/rule-pack/naming-vectors.json"
        ))
        .unwrap();
        let mut n = 0;
        for v in vs.vectors {
            let Some(name) = v.expect else { continue };
            let got = p(&name).unwrap_or_else(|| panic!("could not parse a WorkWork name: {name}"));
            assert_eq!(got.doc_type, v.input.doc_type, "{name}");
            assert_eq!(got.key, v.input.key, "{name}");
            let want = match v.input.course.as_deref() {
                Some("chem") => Some("chemistry"),
                Some("phys") => Some("physics"),
                Some("geo") => Some("geology"),
                c => c,
            };
            assert_eq!(got.course.as_deref(), want, "{name}");
            assert_eq!(
                got.version.as_deref(),
                v.input.version.as_deref().filter(|s| !s.is_empty()),
                "{name}"
            );
            match got.scope {
                NameScope::Section { code } => assert_eq!(vec![code], v.input.sections, "{name}"),
                NameScope::Unit { number } => assert_eq!(Some(number), v.input.unit, "{name}"),
                NameScope::Course => assert_eq!(v.input.scope.as_deref(), Some("course"), "{name}"),
                NameScope::Exam { exam, .. } => {
                    assert_eq!(v.input.scope.as_deref(), Some(exam.as_str()), "{name}")
                }
            }
            n += 1;
        }
        assert!(n > 150);
    }

    #[test]
    fn course_letters_and_names_from_before_the_letter() {
        let a = p("P1.3 Lab - Motion Graphs.pdf").unwrap();
        assert_eq!(a.course.as_deref(), Some("physics"));
        assert_eq!(a.scope, NameScope::Section { code: "1.3".into() });
        let u = p("C Unit 2 Test B Key - Atoms.docx").unwrap();
        assert_eq!(u.course.as_deref(), Some("chemistry"));
        assert_eq!(u.scope, NameScope::Unit { number: 2 });
        assert!(u.key);
        let r = p("G Reference - Rock Cycle.pdf").unwrap();
        assert_eq!(r.course.as_deref(), Some("geology"));
        assert_eq!(r.topic.as_deref(), Some("Rock Cycle"));
        let old = p("1.3 Lab - Motion Graphs.pdf").unwrap();
        assert_eq!(old.course, None);
        assert!(
            !old.legacy,
            "a pre-0148 WorkWork name is not a legacy SHULL name"
        );
        assert_eq!(p("Unit 2 Test.docx").unwrap().course, None);
        assert!(
            p("X1.3 Lab.pdf").is_none(),
            "only C, P and G are course letters"
        );
    }

    #[test]
    fn decorations_are_stripped() {
        let a = p("1.3 Lab - Motion Graphs (1).pdf").unwrap();
        assert_eq!(a.topic.as_deref(), Some("Motion Graphs"));
        let b = p("Copy of 2.3 Practice Set Key - Electron Configs - Copy.docx").unwrap();
        assert!(b.key);
        assert_eq!(b.topic.as_deref(), Some("Electron Configs"));
    }

    #[test]
    fn versions_keys_and_types() {
        let q = p("1.2 Quiz A Key - Balancing.docx").unwrap();
        assert_eq!(
            (q.doc_type.as_str(), q.version.as_deref(), q.key),
            ("Quiz", Some("A"), true)
        );
        let g = p("Unit 3 Guided_Notes - Forces.pptx").unwrap();
        assert_eq!(g.doc_type, "Guided_Notes");
        assert_eq!(g.scope, NameScope::Unit { number: 3 });
        assert_eq!(
            p("01.3 Lab.pdf").unwrap().scope,
            NameScope::Section { code: "1.3".into() }
        );
    }

    #[test]
    fn images_legacy_and_unrecognised() {
        let i = p("chem_u02_s2.5_spectra.png").unwrap();
        assert!(i.image);
        assert_eq!(i.course.as_deref(), Some("chemistry"));
        let l = p("GEO_U1_S1.2_Guided_Notes.docx").unwrap();
        assert!(l.legacy);
        assert_eq!(l.course.as_deref(), Some("geology"));
        assert_eq!(l.doc_type, "Guided_Notes");
        assert!(
            p("GEO_U1_S1.2-S1.4_Guided_Cornell_Notes.docx").is_none(),
            "no NAMING type in it: unrecognised, not guessed"
        );
        assert!(p("lesson ideas.docx").is_none());
        assert!(
            p("Reference - Polyatomic Ions.docx").is_none(),
            "course-level names are always PDF"
        );
    }
}
