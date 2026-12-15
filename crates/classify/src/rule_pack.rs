//! The WorkWork rule pack (ADR-0002, ADR-0023). Built by packages/rule-pack/build.mjs, either live
//! from a WorkWork clone (crates/live-rules) or, as the built-in fallback, by compile.mjs from a
//! pinned commit. This module only reads it. It never adds, shortens or guesses a course fact.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

pub const EMBEDDED: &str = include_str!("../../../packages/rule-pack/rule-pack.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RulePack {
    pub source: String,
    pub commit: String,
    #[serde(rename = "committedAt")]
    pub committed_at: String,
    #[serde(rename = "maxTopic")]
    pub max_topic: usize,
    pub types: Vec<String>,
    pub courses: BTreeMap<String, Course>,
    /// Where this pack came from. Not part of the JSON: set by whoever loaded it.
    #[serde(skip)]
    pub origin: RulesOrigin,
}

/// Where the rules in use came from (ADR-0023 Part 2 §4: shown, never silent).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RulesOrigin {
    /// True when read live from a WorkWork clone; false for the pack built into File Butler.
    pub live: bool,
    /// The WorkWork clone folder: the one read, or the one that couldn't be read.
    pub clone_path: Option<String>,
    /// The clone has uncommitted edits to the curriculum or naming files (they are in use).
    /// None when git isn't available to tell.
    pub local_changes: Option<bool>,
    /// Why the built-in pack is in use instead of the clone. None when no clone is set up.
    pub fallback_reason: Option<String>,
    /// File Butler's own naming code disagrees with WorkWork's shull_name.cjs at this commit.
    pub naming_drift: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Course {
    pub slug: String,
    pub name: String,
    pub code: String,
    /// C, P or G (SHULL-CHG-0148).
    #[serde(default)]
    pub letter: String,
    #[serde(rename = "unmappedCodes", default)]
    pub unmapped_codes: Vec<String>,
    #[serde(rename = "referenceTitles", default)]
    pub reference_titles: Vec<String>,
    /// The course's "Reference folder" table in its DECISIONS.md (SHULL-CHG-0194): files of these
    /// types go to `[Course]/Reference/` whatever their scope. Empty for a course with no table.
    #[serde(rename = "referenceFolder", default)]
    pub reference_folder: Vec<ReferenceFolderRow>,
    pub units: Vec<Unit>,
}

/// One row of a course's "Reference folder" table (SHULL-CHG-0194).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReferenceFolderRow {
    #[serde(rename = "type")]
    pub doc_type: String,
    /// The word the file's topic ends with (the flowchart template's `Flowchart`); `None` means
    /// every file of the type.
    #[serde(default)]
    pub descriptor: Option<String>,
}

impl Course {
    /// Whether this course's "Reference folder" table sends a file of `doc_type` named `file_name`
    /// to `[Course]/Reference/` (SHULL-CHG-0194). The descriptor is the last word of the topic, the
    /// text after the last " - " in the name.
    pub fn files_in_reference(&self, doc_type: &str, file_name: &str) -> bool {
        let stem = file_name.rsplit_once('.').map_or(file_name, |(s, _)| s);
        let last = stem
            .rsplit_once(" - ")
            .and_then(|(_, topic)| topic.split_whitespace().last());
        self.reference_folder.iter().any(|r| {
            r.doc_type.eq_ignore_ascii_case(doc_type)
                && match &r.descriptor {
                    None => true,
                    Some(d) => last.is_some_and(|w| w.eq_ignore_ascii_case(d)),
                }
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Unit {
    pub number: u32,
    pub title: String,
    pub short: Option<String>,
    pub warning: Option<String>,
    pub sections: Vec<Section>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub code: String,
    pub title: String,
    pub short: Option<String>,
}

/// What the UI shows about the rule pack in Settings and in filing evidence.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RulePackInfo {
    pub source: String,
    pub commit: String,
    pub committed_at: String,
    pub courses: Vec<CourseInfo>,
    pub types: Vec<String>,
    pub origin: RulesOrigin,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CourseInfo {
    pub slug: String,
    pub name: String,
    pub letter: String,
    pub units: u32,
    pub sections: u32,
    /// Codes present in DECISIONS.md that WorkWork's parser did not place in a unit.
    /// Butler will not auto-file these.
    pub unmapped_codes: Vec<String>,
}

impl RulePack {
    pub fn embedded() -> Self {
        serde_json::from_str(EMBEDDED).expect("embedded rule pack is valid JSON")
    }

    pub fn from_json(s: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(s)
    }

    /// The unit and section for a code, only if WorkWork's decisions file maps it.
    pub fn section(&self, course: &str, code: &str) -> Option<(&Unit, &Section)> {
        self.courses
            .get(course)?
            .units
            .iter()
            .find_map(|u| u.sections.iter().find(|s| s.code == code).map(|s| (u, s)))
    }

    pub fn info(&self) -> RulePackInfo {
        RulePackInfo {
            source: self.source.clone(),
            commit: self.commit.clone(),
            committed_at: self.committed_at.clone(),
            types: self.types.clone(),
            origin: self.origin.clone(),
            courses: self
                .courses
                .values()
                .map(|c| CourseInfo {
                    slug: c.slug.clone(),
                    name: c.name.clone(),
                    letter: c.letter.clone(),
                    units: c.units.len() as u32,
                    sections: c.units.iter().map(|u| u.sections.len() as u32).sum(),
                    unmapped_codes: c.unmapped_codes.clone(),
                })
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_pack_loads_with_all_three_courses() {
        let p = RulePack::embedded();
        assert_eq!(p.source, "Hayabusa015/WorkWork");
        assert_eq!(p.commit.len(), 40);
        for c in ["chemistry", "physics", "geology"] {
            assert!(p.courses.contains_key(c), "{c} missing");
        }
        assert!(p.types.iter().any(|t| t == "Practice_Set"));
        let letters: Vec<&str> = p.courses.values().map(|c| c.letter.as_str()).collect();
        assert_eq!(letters, ["C", "G", "P"]);
        assert!(!p.origin.live);
    }

    #[test]
    fn mapped_and_unmapped_codes() {
        let p = RulePack::embedded();
        // Geology U4 is Plate Tectonics (WorkWork decision); 4.1 must be mapped.
        let (u, _) = p.section("geology", "4.1").expect("geology 4.1 mapped");
        assert_eq!(u.number, 4);
        // A code that appears in no decisions file is never invented.
        assert!(p.section("geology", "11.1").is_none());
        // Whatever the parser could not place is reported, not silently placed.
        for code in &p.courses["chemistry"].unmapped_codes {
            assert!(p.section("chemistry", code).is_none());
        }
    }
}
