//! Deterministic classification (ADR-0003). Every conclusion carries the evidence for it, and a
//! confidence that only routes the file (auto-file / suggest / ask). Confidence never proves identity.
//!
//! Course facts come only from the rule pack (WorkWork DECISIONS.md). A code the pack does not map is
//! never filed automatically (WorkWork CLAUDE.md §3), and a short title is never invented.

use crate::naming::{clean, document_name, NameInput};
use crate::parse::{parse_name, strip_decorations, NameScope, ParsedName};
use crate::RulePack;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Thresholds {
    /// At or above: filed without asking.
    pub auto: f32,
    /// At or above: a suggestion in the Inbox. Below: unclassified in the Inbox.
    pub suggest: f32,
}

impl Default for Thresholds {
    fn default() -> Self {
        Thresholds {
            auto: 0.9,
            suggest: 0.6,
        }
    }
}

/// What is known about a file before classification. Document content is never required.
#[derive(Debug, Clone, Default)]
pub struct FileFacts {
    pub file_name: String,
    /// Course suggested by the watched folder it arrived in.
    pub folder_course_hint: Option<String>,
    /// Office core properties, when the file has them.
    pub title: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    /// The first part of the document's text (its heading, chip and first lines), when it has text.
    /// Used only as evidence; never stored by the classifier.
    pub content_head: Option<String>,
    /// `content_head` was read from a scan or photo by text recognition. A misread digit could
    /// point at the wrong section, so a file identified this way is always suggested, never filed
    /// on its own.
    pub content_from_scan: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Auto,
    Suggest,
    Unresolved,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Evidence {
    pub signal: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Classification {
    pub status: Status,
    pub confidence: f32,
    pub course: Option<String>,
    pub unit: Option<u32>,
    pub section: Option<String>,
    /// "section" | "unit" | "course" | "image"
    pub scope: Option<String>,
    pub doc_type: Option<String>,
    pub version: Option<String>,
    pub key: bool,
    /// The WorkWork filename this file should have.
    pub proposed_name: Option<String>,
    pub evidence: Vec<Evidence>,
    /// Why it was not filed automatically, in plain words.
    pub reason: Option<String>,
}

impl Classification {
    fn unresolved(reason: impl Into<String>, evidence: Vec<Evidence>) -> Self {
        Classification {
            status: Status::Unresolved,
            confidence: 0.0,
            course: None,
            unit: None,
            section: None,
            scope: None,
            doc_type: None,
            version: None,
            key: false,
            proposed_name: None,
            evidence,
            reason: Some(reason.into()),
        }
    }
}

fn ev(signal: &str, detail: impl Into<String>) -> Evidence {
    Evidence {
        signal: signal.into(),
        detail: detail.into(),
    }
}

fn norm(s: &str) -> String {
    clean(s).to_lowercase()
}

/// Words of `topic` not already in `short` (case-insensitive): what remains is a descriptor.
fn leftover(topic: &str, short: Option<&str>) -> Option<String> {
    let have: std::collections::HashSet<String> = short
        .unwrap_or("")
        .split_whitespace()
        .map(|w| w.to_lowercase())
        .collect();
    let rest: Vec<&str> = topic
        .split_whitespace()
        .filter(|w| !have.contains(&w.to_lowercase()))
        .collect();
    (!rest.is_empty()).then(|| rest.join(" "))
}

struct Candidate {
    slug: String,
    score: f32,
    notes: Vec<Evidence>,
    unit: u32,
    short: Option<String>,
}

/// How far into the document's text to look for its heading and code chip.
const HEAD_CHARS: usize = 600;

/// Courses the document's opening text names ("Chemistry", "Physics", "Geology", or a course code).
fn courses_named_in(text: &str, pack: &RulePack) -> Vec<String> {
    let t = text.to_lowercase();
    let words: Vec<&str> = t
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    pack.courses
        .values()
        .filter(|c| {
            let name = c.name.to_lowercase();
            let code = c.code.to_lowercase();
            words.iter().any(|w| *w == name)
                || (code.len() >= 3 && words.iter().any(|w| *w == code))
                || (c.slug == "geology" && t.contains("earth science"))
        })
        .map(|c| c.slug.clone())
        .collect()
}

/// A WorkWork-style name read from inside the document: the `U# / S#.#` chip (or a heading such as
/// "7.2 Practice Set – The Mole" or "Unit 4 Reading"), plus the document type in its heading.
/// Returns the name it implies, with the evidence, or None when the text doesn't say both.
pub fn name_from_content(
    head: &str,
    title: Option<&str>,
    ext: &str,
    pack: &RulePack,
) -> Option<(String, Vec<Evidence>)> {
    let mut text: String = head.chars().take(HEAD_CHARS).collect();
    if let Some(t) = title {
        text = format!("{t} \n {text}");
    }
    let types: Vec<String> = pack.types.iter().map(|t| t.replace('_', " ")).collect();
    let type_alt = types
        .iter()
        .map(|t| regex::escape(t))
        .collect::<Vec<_>>()
        .join("|");
    let mut ev_out = Vec::new();
    // 1. A heading that is itself a WorkWork name: "7.2 Practice Set B Key - The Mole".
    let heading = crate::re(&format!(
        r"(?i)\b(\d{{1,2}}\.\d{{1,2}}|unit\s+\d{{1,2}})\s+({type_alt})(\s+[A-C])?(\s+key)?(?:\s*[-–—:]\s*([A-Za-z][^\n|•·]{{1,40}}?))?(?:\s{{2,}}|\s*[\n|•·]|$)"
    ));
    if let Some(c) = heading.captures(&text) {
        let code = c[1].trim();
        let ty = types
            .iter()
            .find(|t| t.eq_ignore_ascii_case(c[2].trim()))
            .cloned()
            .unwrap_or_else(|| c[2].to_string());
        let version = c
            .get(3)
            .map(|v| format!(" {}", v.as_str().trim().to_uppercase()))
            .unwrap_or_default();
        let key = if c.get(4).is_some() { " Key" } else { "" };
        let topic = c
            .get(5)
            .map(|t| format!(" - {}", t.as_str().trim()))
            .unwrap_or_default();
        let code = if code.to_lowercase().starts_with("unit") {
            format!("Unit {}", code.split_whitespace().last().unwrap_or(""))
        } else {
            code.to_string()
        };
        ev_out.push(ev(
            "document heading",
            format!("the document's heading reads \"{}\"", c[0].trim()),
        ));
        return Some((format!("{code} {ty}{version}{key}{topic}.{ext}"), ev_out));
    }
    // 2. The code chip ("U7 / S7.2") plus a document type named near the top.
    let chip = crate::re(r"(?i)\bU(\d{1,2})\s*/\s*S(\d{1,2})\.(\d{1,2})\b");
    let c = chip.captures(&text)?;
    if c[1] != c[2] {
        return None; // a chip whose unit and section disagree is broken; never file by it
    }
    let code = format!("{}.{}", &c[2], &c[3]);
    let ty_re = crate::re(&format!(r"(?i)\b({type_alt})\b"));
    let ty_m = ty_re.find(&text)?;
    let ty = types
        .iter()
        .find(|t| t.eq_ignore_ascii_case(ty_m.as_str()))
        .cloned()?;
    let key = if crate::re(r"(?i)\banswer\s+key\b|\bkey\b").is_match(&text) {
        " Key"
    } else {
        ""
    };
    ev_out.push(ev(
        "document code",
        format!("the document carries the code chip {}", c[0].trim()),
    ));
    Some((format!("{code} {ty}{key}.{ext}"), ev_out))
}

pub fn classify(facts: &FileFacts, pack: &RulePack, t: Thresholds) -> Classification {
    let mut evidence = Vec::new();
    let mut base_from_name = true;
    let parsed = match parse_name(&facts.file_name, pack) {
        Some(p) => p,
        None => {
            // The name says nothing usable: read the document's own heading and code chip.
            let ext = facts
                .file_name
                .rsplit_once('.')
                .map(|(_, e)| e.to_lowercase())
                .unwrap_or_default();
            let found = facts
                .content_head
                .as_deref()
                .and_then(|h| name_from_content(h, facts.title.as_deref(), &ext, pack));
            match found.and_then(|(n, e)| parse_name(&n, pack).map(|p| (p, e))) {
                Some((p, e)) if !p.image => {
                    evidence.push(ev("filename", "doesn't follow the WorkWork naming grammar"));
                    evidence.extend(e);
                    base_from_name = false;
                    p
                }
                _ => {
                    evidence.push(ev(
                        "filename",
                        "does not follow the WorkWork naming grammar",
                    ));
                    return Classification::unresolved(
                        "The name doesn't say what this is. Choose where it goes.",
                        evidence,
                    );
                }
            }
        }
    };
    if parsed.image {
        return classify_image(&parsed, pack, evidence);
    }
    if let NameScope::Exam { exam, units } = &parsed.scope {
        // An exam is filed by school year (DRIVE_ARCHITECTURE §1, SHULL-CHG-0166), which its name
        // doesn't say. Content Factory's exam jobs carry the year; a loose exam file is asked about.
        let which = if exam == "final" { "Final" } else { "Midterm" };
        let course = parsed
            .course
            .as_deref()
            .and_then(|l| pack.courses.get(l))
            .map(|c| c.name.clone());
        evidence.push(ev(
            "filename",
            format!(
                "WorkWork exam name: {which} {}, units {}",
                parsed.doc_type.replace('_', " "),
                units
                    .iter()
                    .map(|u| u.to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
        let mut c = Classification::unresolved(
            format!(
                "This is a{} {which} exam file. Exams go in [Course]/Exams/<school year> {which}, and the name doesn't say the school year. Choose where it goes.",
                course.map(|n| format!(" {n}")).unwrap_or_default()
            ),
            evidence,
        );
        c.course = parsed.course.clone();
        c.doc_type = Some(parsed.doc_type.clone());
        c.scope = Some(exam.clone());
        return c;
    }
    if base_from_name {
        evidence.push(ev(
            "filename",
            if parsed.legacy {
                format!(
                    "legacy SHULL name, type {}",
                    parsed.doc_type.replace('_', " ")
                )
            } else {
                format!("WorkWork name, type {}", parsed.doc_type.replace('_', " "))
            },
        ));
    }
    let named_courses = facts
        .content_head
        .as_deref()
        .map(|h| courses_named_in(&h.chars().take(HEAD_CHARS).collect::<String>(), pack))
        .unwrap_or_default();
    let meta = [&facts.title, &facts.subject, &facts.keywords]
        .iter()
        .filter_map(|x| x.as_deref())
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let topic_n = parsed.topic.as_deref().map(norm);

    // Candidate courses: those whose DECISIONS.md maps this code / unit / reference topic.
    // A current WorkWork name's C/P/G letter names the course outright (SHULL-CHG-0148).
    let lettered = if parsed.legacy {
        None
    } else {
        parsed.course.as_deref()
    };
    let mut cands: Vec<Candidate> = Vec::new();
    for c in pack.courses.values() {
        if lettered.is_some_and(|l| l != c.slug) {
            continue;
        }
        let (unit, short) = match &parsed.scope {
            NameScope::Section { code } => match pack.section(&c.slug, code) {
                Some((u, s)) => (u.number, s.short.clone()),
                None => continue,
            },
            NameScope::Unit { number } => match c.units.iter().find(|u| u.number == *number) {
                Some(u) => (u.number, u.short.clone()),
                None => continue,
            },
            NameScope::Course => match c.reference_titles.iter().find(|r| Some(norm(r)) == topic_n)
            {
                Some(r) => (0, Some(r.clone())),
                None => continue,
            },
            NameScope::Exam { .. } => continue,
        };
        let mut cand = Candidate {
            slug: c.slug.clone(),
            score: 0.0,
            notes: Vec::new(),
            unit,
            short: short.clone(),
        };
        if let (Some(tn), Some(sh)) = (&topic_n, &short) {
            let shn = norm(sh);
            if *tn == shn {
                cand.score += 0.5;
                cand.notes.push(ev(
                    "short title",
                    format!("\"{sh}\" is {}'s short title for this code", c.name),
                ));
            } else if tn.starts_with(&format!("{shn} ")) {
                cand.score += 0.4;
                cand.notes.push(ev(
                    "short title",
                    format!("starts with {}'s short title \"{sh}\"", c.name),
                ));
            }
        }
        if lettered == Some(c.slug.as_str()) {
            cand.score += 0.45;
            cand.notes.push(ev(
                "course letter",
                format!("name starts with {}'s course letter", c.name),
            ));
        } else if parsed.course.as_deref() == Some(c.slug.as_str()) {
            cand.score += 0.45;
            cand.notes.push(ev(
                "legacy prefix",
                format!("name starts with the {} prefix", c.code),
            ));
        }
        if facts.folder_course_hint.as_deref() == Some(c.slug.as_str()) {
            cand.score += 0.4;
            cand.notes.push(ev(
                "watched folder",
                format!("arrived in a folder marked {}", c.name),
            ));
        }
        if !meta.is_empty() && meta.contains(&c.name.to_lowercase()) {
            cand.score += 0.25;
            cand.notes.push(ev(
                "document properties",
                format!("title/subject/keywords mention {}", c.name),
            ));
        }
        // The document's opening text names exactly this course (naming several decides nothing).
        if named_courses.len() == 1 && named_courses[0] == c.slug {
            cand.score += 0.35;
            cand.notes.push(ev(
                "document text",
                format!("the document's opening text names {}", c.name),
            ));
        }
        cands.push(cand);
    }

    if cands.is_empty() {
        let what = match &parsed.scope {
            NameScope::Section { code } => format!("section {code}"),
            NameScope::Unit { number } => format!("Unit {number}"),
            NameScope::Course => format!(
                "Reference topic \"{}\"",
                parsed.topic.clone().unwrap_or_default()
            ),
            NameScope::Exam { exam, .. } => format!("The {exam} exam"),
        };
        let unmapped: Vec<String> = match &parsed.scope {
            NameScope::Section { code } => pack
                .courses
                .values()
                .filter(|c| c.unmapped_codes.contains(code))
                .map(|c| c.name.clone())
                .collect(),
            _ => vec![],
        };
        let lettered_name = lettered
            .and_then(|l| pack.courses.get(l))
            .map(|c| c.name.clone());
        let reason = if let Some(n) = lettered_name.filter(|_| unmapped.is_empty()) {
            format!("{what} isn't in {n}'s DECISIONS.md, so it can't be filed automatically.")
        } else if unmapped.is_empty() {
            format!(
                "{what} isn't in any course's DECISIONS.md, so it can't be filed automatically."
            )
        } else {
            format!("{what} appears in {}'s DECISIONS.md but WorkWork's curriculum reader doesn't place it in a unit, so it can't be filed automatically.", unmapped.join(", "))
        };
        evidence.push(ev("course decisions", reason.clone()));
        let mut c = Classification::unresolved(reason, evidence);
        c.doc_type = Some(parsed.doc_type.clone());
        return c;
    }

    let unique = cands.len() == 1;
    if unique {
        cands[0].score += 0.3;
        let name = pack.courses[&cands[0].slug].name.clone();
        cands[0]
            .notes
            .push(ev("course decisions", format!("only {name} has this code")));
    }
    cands.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap());
    let best = &cands[0];
    let ambiguous = cands.len() > 1 && best.score - cands[1].score < 0.15;

    // A name read from inside the document counts a little less than a file name, so it files
    // without asking only when the short title or the course text also agrees.
    let base = if !base_from_name {
        0.4
    } else if parsed.legacy {
        0.45
    } else {
        0.55
    };
    let mut confidence = (base + best.score).min(1.0);
    evidence.extend(best.notes.iter().cloned());
    let mut reason = None;
    if ambiguous {
        let names: Vec<String> = cands
            .iter()
            .take_while(|c| best.score - c.score < 0.15)
            .map(|c| pack.courses[&c.slug].name.clone())
            .collect();
        confidence = confidence.min(0.55);
        reason = Some(format!(
            "Could be {}. Nothing in the file says which course.",
            names.join(" or ")
        ));
        evidence.push(ev(
            "course decisions",
            format!("{} all have this code", names.join(", ")),
        ));
    }

    // The WorkWork name: the short title from DECISIONS.md, never the file's own wording shortened.
    let (section, unit, scope_s) = match &parsed.scope {
        NameScope::Section { code } => (Some(code.clone()), Some(best.unit), "section"),
        NameScope::Unit { number } => (None, Some(*number), "unit"),
        NameScope::Course => (None, None, "course"),
        NameScope::Exam { .. } => (None, None, "exam"),
    };
    let descriptor = parsed
        .topic
        .as_deref()
        .map(strip_decorations)
        .and_then(|tp| leftover(&tp, best.short.as_deref()));
    let input = NameInput {
        course: Some(best.slug.clone()),
        doc_type: parsed.doc_type.clone(),
        sections: section.clone().into_iter().collect(),
        unit,
        topic: if scope_s == "section" || scope_s == "course" {
            best.short.clone()
        } else {
            None
        },
        unit_title: if scope_s == "unit" {
            best.short.clone()
        } else {
            None
        },
        version: parsed.version.clone(),
        key: parsed.key,
        extension: Some(parsed.extension.clone()),
        descriptor: if scope_s == "course" {
            None
        } else {
            descriptor
        },
        scope: (scope_s == "course").then(|| "course".into()),
    };
    let proposed_name = match document_name(&input) {
        Ok(n) => Some(n),
        Err(e) => {
            confidence = confidence.min(0.55);
            reason.get_or_insert(format!("The WorkWork name can't be built: {e}"));
            None
        }
    };
    if !base_from_name && facts.content_from_scan && reason.is_none() {
        reason = Some("Read from a scan: check the suggestion before filing.".into());
    }
    if !base_from_name && reason.is_none() && confidence < t.auto {
        reason = Some(
            "Identified from the document's own heading: check the suggestion before filing."
                .into(),
        );
    }
    if parsed.legacy && reason.is_none() {
        reason = Some("Legacy SHULL name: check the suggestion before filing.".into());
    }
    let status = if confidence >= t.auto && reason.is_none() {
        Status::Auto
    } else if confidence >= t.suggest {
        Status::Suggest
    } else {
        Status::Unresolved
    };
    if status != Status::Auto && reason.is_none() {
        reason = Some("Not certain enough to file without asking.".into());
    }
    Classification {
        status,
        confidence: (confidence * 100.0).round() / 100.0,
        course: (!ambiguous).then(|| best.slug.clone()),
        unit: if ambiguous { None } else { unit },
        section,
        scope: Some(scope_s.into()),
        doc_type: Some(parsed.doc_type.clone()),
        version: parsed.version.clone(),
        key: parsed.key,
        proposed_name: if ambiguous { None } else { proposed_name },
        evidence,
        reason,
    }
}

fn classify_image(p: &ParsedName, pack: &RulePack, mut evidence: Vec<Evidence>) -> Classification {
    let course = p.course.clone().filter(|c| pack.courses.contains_key(c));
    evidence.push(ev("filename", "image named by the NAMING §3 image grammar"));
    match course {
        Some(c) => Classification {
            status: Status::Auto,
            confidence: 0.95,
            course: Some(c),
            unit: None,
            section: None,
            scope: Some("image".into()),
            doc_type: Some("Image".into()),
            version: None,
            key: false,
            proposed_name: None,
            evidence,
            reason: None,
        },
        None => Classification::unresolved("The image name doesn't give a known course.", evidence),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(name: &str) -> Classification {
        classify(
            &FileFacts {
                file_name: name.into(),
                ..Default::default()
            },
            &RulePack::embedded(),
            Thresholds::default(),
        )
    }
    fn with(name: &str, f: impl FnOnce(&mut FileFacts)) -> Classification {
        let mut facts = FileFacts {
            file_name: name.into(),
            ..Default::default()
        };
        f(&mut facts);
        classify(&facts, &RulePack::embedded(), Thresholds::default())
    }

    #[test]
    fn short_title_identifies_the_course_and_files_automatically() {
        // Physics 1.3 short title is "Motion Graphs"; Geology also has a 1.3, so the title decides.
        let r = c("1.3 Lab - Motion Graphs (1).pdf");
        assert_eq!(r.status, Status::Auto, "{r:?}");
        assert_eq!(r.course.as_deref(), Some("physics"));
        assert_eq!(
            r.proposed_name.as_deref(),
            Some("P1.3 Lab - Motion Graphs.pdf")
        );
        assert!(r.evidence.iter().any(|e| e.signal == "short title"));
    }

    #[test]
    fn a_bare_code_shared_by_courses_is_asked_not_guessed() {
        let r = c("2.3 Lab.pdf");
        assert_ne!(r.status, Status::Auto);
        assert!(r.course.is_none());
        assert!(r.reason.unwrap().contains(" or "));
    }

    #[test]
    fn the_course_letter_settles_a_shared_code() {
        let r = c("G2.3 Lab.pdf");
        assert_eq!(r.course.as_deref(), Some("geology"), "{r:?}");
        assert!(r.evidence.iter().any(|e| e.signal == "course letter"));
        assert!(r.proposed_name.unwrap().starts_with("G2.3 Lab"));
        // A letter for a course that doesn't have the code is refused, not moved to another course.
        let pack = RulePack::embedded();
        if pack.section("physics", "9.8").is_none() && pack.section("geology", "9.8").is_some() {
            let x = c("P9.8 Lab.pdf");
            assert_eq!(x.status, Status::Unresolved, "{x:?}");
            assert!(x.reason.unwrap().contains("Physics"));
        }
        let u = c("P Unit 4 Reading Key - Work & Energy.pdf");
        assert_eq!(u.course.as_deref(), Some("physics"));
        assert_eq!(
            u.proposed_name.as_deref(),
            Some("P Unit 4 Reading Key - Work & Energy.pdf")
        );
    }

    #[test]
    fn folder_hint_resolves_the_course_but_never_invents_a_title() {
        let r = with("2.3 Lab.pdf", |f| {
            f.folder_course_hint = Some("geology".into())
        });
        assert_eq!(r.course.as_deref(), Some("geology"));
        let pack = RulePack::embedded();
        let short = pack.section("geology", "2.3").unwrap().1.short.clone();
        assert_eq!(
            r.proposed_name.unwrap(),
            match short {
                Some(s) => format!("G2.3 Lab - {s}.pdf"),
                None => "G2.3 Lab.pdf".into(),
            }
        );
    }

    #[test]
    fn unmapped_codes_are_never_auto_filed() {
        let r = c("1.1 Practice Set - Matter & Changes.docx"); // Chemistry 1.1: unmapped by WorkWork's parser today
        let pack = RulePack::embedded();
        if pack.courses["chemistry"]
            .unmapped_codes
            .contains(&"1.1".to_string())
        {
            assert_ne!(r.course.as_deref(), Some("chemistry"));
        }
        let r = c("14.9 Lab.pdf");
        assert_eq!(r.status, Status::Unresolved);
        assert!(r.reason.unwrap().contains("DECISIONS.md"));
    }

    #[test]
    fn keys_versions_and_descriptors_survive_into_the_name() {
        let r = c("1.3 Lab B Key - Motion Graphs Day 2.pdf");
        assert_eq!(
            r.proposed_name.as_deref(),
            Some("P1.3 Lab B Key - Motion Graphs Day 2.pdf")
        );
        assert!(r.key);
        let u = c("Unit 4 Reading Key - Work & Energy.pdf");
        assert_eq!(u.course.as_deref(), Some("physics"));
        assert_eq!(
            u.proposed_name.as_deref(),
            Some("P Unit 4 Reading Key - Work & Energy.pdf")
        );
    }

    #[test]
    fn course_reference_and_images_and_unknowns() {
        let r = c("Reference - Polyatomic Ions.pdf");
        assert_eq!(r.course.as_deref(), Some("chemistry"));
        assert_eq!(r.status, Status::Auto);
        let i = c("geo_u02_s2.3_strata.png");
        assert_eq!(
            (i.course.as_deref(), i.scope.as_deref()),
            (Some("geology"), Some("image"))
        );
        let u = c("scan0001.pdf");
        assert_eq!(u.status, Status::Unresolved);
    }

    fn content(name: &str, head: &str) -> Classification {
        with(name, |f| f.content_head = Some(head.into()))
    }

    #[test]
    fn a_meaningless_name_is_identified_by_the_documents_heading() {
        // Physics 1.3's short title is "Motion Graphs": heading plus title agreement files it.
        let r = content(
            "physics lab (3).pdf",
            "1.3 Lab - Motion Graphs\nName: ____  Period: __\nPurpose: describe motion",
        );
        assert_eq!(r.course.as_deref(), Some("physics"), "{r:?}");
        assert_eq!(
            r.proposed_name.as_deref(),
            Some("P1.3 Lab - Motion Graphs.pdf")
        );
        assert_eq!(r.status, Status::Auto, "{r:?}");
        assert!(r.evidence.iter().any(|e| e.signal == "document heading"));
        // A unit-level heading.
        let u = content("download.pdf", "Unit 4 Reading Key - Work & Energy\n...");
        assert_eq!(u.course.as_deref(), Some("physics"));
        assert_eq!(
            u.proposed_name.as_deref(),
            Some("P Unit 4 Reading Key - Work & Energy.pdf")
        );
    }

    #[test]
    fn the_code_chip_and_course_text_identify_a_document_but_ask_first() {
        let r = content(
            "untitled.docx",
            "U1 / S1.3   PHYSICS\nLab\nPosition and velocity",
        );
        assert_eq!(r.course.as_deref(), Some("physics"), "{r:?}");
        assert_eq!(
            r.proposed_name.as_deref(),
            Some("P1.3 Lab - Motion Graphs.docx")
        );
        assert_eq!(
            r.status,
            Status::Suggest,
            "a chip without the title is suggested, not auto-filed"
        );
        assert!(r.evidence.iter().any(|e| e.signal == "document code"));
        // A chip whose unit and section disagree is never used.
        assert_eq!(
            content("untitled.docx", "U2 / S1.3 Lab Physics").status,
            Status::Unresolved
        );
        // No document type near the top: nothing to go on.
        assert_eq!(
            content("untitled.docx", "U1 / S1.3 Physics").status,
            Status::Unresolved
        );
        // Text that just mentions a code in passing isn't a heading.
        assert_eq!(
            content("notes.docx", "We'll review this on Friday before the quiz.").status,
            Status::Unresolved
        );
    }

    #[test]
    fn course_named_in_the_text_settles_a_shared_code() {
        let r = content("2.3 Lab.pdf", "2.3 Lab\nGeology · Relative Dating");
        assert_eq!(r.course.as_deref(), Some("geology"), "{r:?}");
        // Naming two courses decides nothing.
        let both = content("2.3 Lab.pdf", "Chemistry and Geology overlap here");
        assert!(both.course.is_none());
    }

    #[test]
    fn legacy_names_are_suggested_never_auto() {
        let r = c("SHULL_GEO_U02_S2.3_Activity.docx");
        assert_eq!(r.course.as_deref(), Some("geology"));
        assert_eq!(r.status, Status::Suggest, "{r:?}");
    }

    #[test]
    fn a_heading_read_from_a_scan_is_only_ever_suggested() {
        let pack = RulePack::embedded();
        let head = "Physics · Unit 1: Motion\n1.3 Lab - Motion Graphs\nU1 / S1.3\nName: ______";
        let text = classify(
            &FileFacts {
                file_name: "lab (3).pdf".into(),
                content_head: Some(head.into()),
                ..Default::default()
            },
            &pack,
            Thresholds::default(),
        );
        let scan = classify(
            &FileFacts {
                file_name: "Scan_20261201_0832.pdf".into(),
                content_head: Some(head.into()),
                content_from_scan: true,
                ..Default::default()
            },
            &pack,
            Thresholds::default(),
        );
        assert_eq!(
            scan.proposed_name.as_deref(),
            Some("P1.3 Lab - Motion Graphs.pdf"),
            "{scan:?}"
        );
        assert_eq!(scan.status, Status::Suggest, "{scan:?}");
        assert_eq!(
            scan.reason.as_deref(),
            Some("Read from a scan: check the suggestion before filing.")
        );
        assert_eq!(text.proposed_name, scan.proposed_name);
    }

    #[test]
    fn a_loose_exam_file_is_asked_about_because_its_name_has_no_school_year() {
        let x = c("P Final Test B - Units 1-6 Written.docx");
        assert_eq!(x.status, Status::Unresolved);
        assert_eq!(x.course.as_deref(), Some("physics"));
        assert_eq!(x.doc_type.as_deref(), Some("Test"));
        assert!(x.reason.unwrap().contains("Exams/<school year> Final"));
    }
}
