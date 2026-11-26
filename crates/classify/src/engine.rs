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
        Thresholds { auto: 0.9, suggest: 0.6 }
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
            status: Status::Unresolved, confidence: 0.0, course: None, unit: None, section: None, scope: None,
            doc_type: None, version: None, key: false, proposed_name: None, evidence, reason: Some(reason.into()),
        }
    }
}

fn ev(signal: &str, detail: impl Into<String>) -> Evidence {
    Evidence { signal: signal.into(), detail: detail.into() }
}

fn norm(s: &str) -> String {
    clean(s).to_lowercase()
}

/// Words of `topic` not already in `short` (case-insensitive): what remains is a descriptor.
fn leftover(topic: &str, short: Option<&str>) -> Option<String> {
    let have: std::collections::HashSet<String> = short.unwrap_or("").split_whitespace().map(|w| w.to_lowercase()).collect();
    let rest: Vec<&str> = topic.split_whitespace().filter(|w| !have.contains(&w.to_lowercase())).collect();
    (!rest.is_empty()).then(|| rest.join(" "))
}

struct Candidate {
    slug: String,
    score: f32,
    notes: Vec<Evidence>,
    unit: u32,
    short: Option<String>,
}

pub fn classify(facts: &FileFacts, pack: &RulePack, t: Thresholds) -> Classification {
    let mut evidence = Vec::new();
    let Some(parsed) = parse_name(&facts.file_name, pack) else {
        evidence.push(ev("filename", "does not follow the WorkWork naming grammar"));
        return Classification::unresolved("The name doesn't say what this is. Choose where it goes.", evidence);
    };
    if parsed.image {
        return classify_image(&parsed, pack, evidence);
    }
    evidence.push(ev(
        "filename",
        if parsed.legacy { format!("legacy SHULL name, type {}", parsed.doc_type.replace('_', " ")) } else { format!("WorkWork name, type {}", parsed.doc_type.replace('_', " ")) },
    ));
    let meta = [&facts.title, &facts.subject, &facts.keywords].iter().filter_map(|x| x.as_deref()).collect::<Vec<_>>().join(" ").to_lowercase();
    let topic_n = parsed.topic.as_deref().map(norm);

    // Candidate courses: those whose DECISIONS.md maps this code / unit / reference topic.
    let mut cands: Vec<Candidate> = Vec::new();
    for c in pack.courses.values() {
        let (unit, short) = match &parsed.scope {
            NameScope::Section { code } => match pack.section(&c.slug, code) {
                Some((u, s)) => (u.number, s.short.clone()),
                None => continue,
            },
            NameScope::Unit { number } => match c.units.iter().find(|u| u.number == *number) {
                Some(u) => (u.number, u.short.clone()),
                None => continue,
            },
            NameScope::Course => match c.reference_titles.iter().find(|r| Some(norm(r)) == topic_n) {
                Some(r) => (0, Some(r.clone())),
                None => continue,
            },
        };
        let mut cand = Candidate { slug: c.slug.clone(), score: 0.0, notes: Vec::new(), unit, short: short.clone() };
        if let (Some(tn), Some(sh)) = (&topic_n, &short) {
            let shn = norm(sh);
            if *tn == shn {
                cand.score += 0.5;
                cand.notes.push(ev("short title", format!("\"{sh}\" is {}'s short title for this code", c.name)));
            } else if tn.starts_with(&format!("{shn} ")) {
                cand.score += 0.4;
                cand.notes.push(ev("short title", format!("starts with {}'s short title \"{sh}\"", c.name)));
            }
        }
        if parsed.course.as_deref() == Some(c.slug.as_str()) {
            cand.score += 0.45;
            cand.notes.push(ev("legacy prefix", format!("name starts with the {} prefix", c.code)));
        }
        if facts.folder_course_hint.as_deref() == Some(c.slug.as_str()) {
            cand.score += 0.4;
            cand.notes.push(ev("watched folder", format!("arrived in a folder marked {}", c.name)));
        }
        if !meta.is_empty() && meta.contains(&c.name.to_lowercase()) {
            cand.score += 0.25;
            cand.notes.push(ev("document properties", format!("title/subject/keywords mention {}", c.name)));
        }
        cands.push(cand);
    }

    if cands.is_empty() {
        let what = match &parsed.scope {
            NameScope::Section { code } => format!("section {code}"),
            NameScope::Unit { number } => format!("Unit {number}"),
            NameScope::Course => format!("Reference topic \"{}\"", parsed.topic.clone().unwrap_or_default()),
        };
        let unmapped: Vec<String> = match &parsed.scope {
            NameScope::Section { code } => pack.courses.values().filter(|c| c.unmapped_codes.contains(code)).map(|c| c.name.clone()).collect(),
            _ => vec![],
        };
        let reason = if unmapped.is_empty() {
            format!("{what} isn't in any course's DECISIONS.md, so it can't be filed automatically.")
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
        cands[0].notes.push(ev("course decisions", format!("only {name} has this code")));
    }
    cands.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap());
    let best = &cands[0];
    let ambiguous = cands.len() > 1 && best.score - cands[1].score < 0.15;

    let base = if parsed.legacy { 0.45 } else { 0.55 };
    let mut confidence = (base + best.score).min(1.0);
    evidence.extend(best.notes.iter().cloned());
    let mut reason = None;
    if ambiguous {
        let names: Vec<String> = cands.iter().take_while(|c| best.score - c.score < 0.15).map(|c| pack.courses[&c.slug].name.clone()).collect();
        confidence = confidence.min(0.55);
        reason = Some(format!("Could be {}. Nothing in the file says which course.", names.join(" or ")));
        evidence.push(ev("course decisions", format!("{} all have this code", names.join(", "))));
    }

    // The WorkWork name: the short title from DECISIONS.md, never the file's own wording shortened.
    let (section, unit, scope_s) = match &parsed.scope {
        NameScope::Section { code } => (Some(code.clone()), Some(best.unit), "section"),
        NameScope::Unit { number } => (None, Some(*number), "unit"),
        NameScope::Course => (None, None, "course"),
    };
    let descriptor = parsed.topic.as_deref().map(strip_decorations).and_then(|tp| leftover(&tp, best.short.as_deref()));
    let input = NameInput {
        doc_type: parsed.doc_type.clone(),
        sections: section.clone().into_iter().collect(),
        unit,
        topic: if scope_s == "section" || scope_s == "course" { best.short.clone() } else { None },
        unit_title: if scope_s == "unit" { best.short.clone() } else { None },
        version: parsed.version.clone(),
        key: parsed.key,
        extension: Some(parsed.extension.clone()),
        descriptor: if scope_s == "course" { None } else { descriptor },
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
            status: Status::Auto, confidence: 0.95, course: Some(c), unit: None, section: None, scope: Some("image".into()),
            doc_type: Some("Image".into()), version: None, key: false, proposed_name: None, evidence, reason: None,
        },
        None => Classification::unresolved("The image name doesn't give a known course.", evidence),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(name: &str) -> Classification {
        classify(&FileFacts { file_name: name.into(), ..Default::default() }, &RulePack::embedded(), Thresholds::default())
    }
    fn with(name: &str, f: impl FnOnce(&mut FileFacts)) -> Classification {
        let mut facts = FileFacts { file_name: name.into(), ..Default::default() };
        f(&mut facts);
        classify(&facts, &RulePack::embedded(), Thresholds::default())
    }

    #[test]
    fn short_title_identifies_the_course_and_files_automatically() {
        // Physics 1.3 short title is "Motion Graphs"; Geology also has a 1.3, so the title decides.
        let r = c("1.3 Lab - Motion Graphs (1).pdf");
        assert_eq!(r.status, Status::Auto, "{r:?}");
        assert_eq!(r.course.as_deref(), Some("physics"));
        assert_eq!(r.proposed_name.as_deref(), Some("1.3 Lab - Motion Graphs.pdf"));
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
    fn folder_hint_resolves_the_course_but_never_invents_a_title() {
        let r = with("2.3 Lab.pdf", |f| f.folder_course_hint = Some("geology".into()));
        assert_eq!(r.course.as_deref(), Some("geology"));
        let pack = RulePack::embedded();
        let short = pack.section("geology", "2.3").unwrap().1.short.clone();
        assert_eq!(r.proposed_name.unwrap(), match short { Some(s) => format!("2.3 Lab - {s}.pdf"), None => "2.3 Lab.pdf".into() });
    }

    #[test]
    fn unmapped_codes_are_never_auto_filed() {
        let r = c("1.1 Practice Set - Matter & Changes.docx"); // Chemistry 1.1: unmapped by WorkWork's parser today
        let pack = RulePack::embedded();
        if pack.courses["chemistry"].unmapped_codes.contains(&"1.1".to_string()) {
            assert_ne!(r.course.as_deref(), Some("chemistry"));
        }
        let r = c("14.9 Lab.pdf");
        assert_eq!(r.status, Status::Unresolved);
        assert!(r.reason.unwrap().contains("DECISIONS.md"));
    }

    #[test]
    fn keys_versions_and_descriptors_survive_into_the_name() {
        let r = c("1.3 Lab B Key - Motion Graphs Day 2.pdf");
        assert_eq!(r.proposed_name.as_deref(), Some("1.3 Lab B Key - Motion Graphs Day 2.pdf"));
        assert!(r.key);
        let u = c("Unit 4 Reading Key - Work & Energy.pdf");
        assert_eq!(u.course.as_deref(), Some("physics"));
        assert_eq!(u.proposed_name.as_deref(), Some("Unit 4 Reading Key - Work & Energy.pdf"));
    }

    #[test]
    fn course_reference_and_images_and_unknowns() {
        let r = c("Reference - Polyatomic Ions.pdf");
        assert_eq!(r.course.as_deref(), Some("chemistry"));
        assert_eq!(r.status, Status::Auto);
        let i = c("geo_u02_s2.3_strata.png");
        assert_eq!((i.course.as_deref(), i.scope.as_deref()), (Some("geology"), Some("image")));
        let u = c("scan0001.pdf");
        assert_eq!(u.status, Status::Unresolved);
    }

    #[test]
    fn legacy_names_are_suggested_never_auto() {
        let r = c("SHULL_GEO_U02_S2.3_Activity.docx");
        assert_eq!(r.course.as_deref(), Some("geology"));
        assert_eq!(r.status, Status::Suggest, "{r:?}");
    }
}
