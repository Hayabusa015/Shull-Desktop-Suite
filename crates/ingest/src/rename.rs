//! Bulk rename with preview (Phase 5). Two ways to propose names, then one way to apply them:
//! - **WorkWork names**: what the classifier would name each file (teaching profile), e.g.
//!   `chem_u7_practice (2).docx` → `7.2 Practice Set.docx`. A file it can't name is left alone.
//! - **Find and replace** in the names of the selected files.
//!
//! Nothing changes until the plan is applied. Applying never overwrites (a taken name is refused),
//! keeps each file's identity and history, and returns the reverse plan so it can be undone.

use crate::{index, resources};
use classify::{classify, FileFacts, RulePack, Status, Thresholds};
use file_registry::library::validate_name;
use file_registry::{Library, ProfileDb};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RenameMode {
    Workwork,
    #[serde(rename_all = "camelCase")]
    Replace {
        find: String,
        replace: String,
        match_case: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenameRow {
    pub path: String,
    pub from: String,
    pub to: String,
    /// "rename" | "same" | "conflict" | "invalid" | "unknown"
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenameItem {
    pub path: String,
    pub to: String,
}

fn parent(p: &str) -> &str {
    p.rsplit_once('/').map(|(a, _)| a).unwrap_or("")
}
fn name(p: &str) -> &str {
    p.rsplit('/').next().unwrap_or(p)
}

fn replace_ci(s: &str, find: &str, rep: &str) -> String {
    if find.is_empty() {
        return s.to_string();
    }
    let lower = s.to_lowercase();
    let f = find.to_lowercase();
    // Byte offsets are only safe when lower-casing kept the length (ASCII names); otherwise fall
    // back to exact-case replacement.
    if lower.len() != s.len() {
        return s.replace(find, rep);
    }
    let mut out = String::new();
    let mut i = 0;
    while let Some(k) = lower[i..].find(&f) {
        out.push_str(&s[i..i + k]);
        out.push_str(rep);
        i += k + f.len();
    }
    out.push_str(&s[i..]);
    out
}

/// What each selected file would be called. Folders are skipped.
pub fn plan(
    lib: &Library,
    pack: Option<&RulePack>,
    paths: &[String],
    mode: &RenameMode,
) -> Vec<RenameRow> {
    let mut rows: Vec<RenameRow> = paths
        .iter()
        .filter(|p| lib.resolve(p).map(|a| a.is_file()).unwrap_or(false))
        .map(|p| {
            let from = name(p).to_string();
            let (to, reason) = match mode {
                RenameMode::Workwork => match pack {
                    None => (
                        from.clone(),
                        Some("WorkWork names are for the teaching profile".to_string()),
                    ),
                    Some(pack) => {
                        let course = resources::course_of_path(Some(pack), p);
                        let head = lib
                            .resolve(p)
                            .ok()
                            .and_then(|a| crate::search::head_with_source(&a));
                        let c = classify(
                            &FileFacts {
                                file_name: from.clone(),
                                folder_course_hint: course,
                                content_head: head.as_ref().map(|h| h.0.clone()),
                                content_from_scan: head
                                    .as_ref()
                                    .is_some_and(|h| h.1 == crate::search::Source::Scan),
                                ..Default::default()
                            },
                            pack,
                            Thresholds::default(),
                        );
                        match (&c.proposed_name, &c.status) {
                            (Some(n), Status::Auto | Status::Suggest) => (n.clone(), None),
                            _ => (
                                from.clone(),
                                Some(c.reason.unwrap_or_else(|| {
                                    "File Butler can't tell what this is from its name".into()
                                })),
                            ),
                        }
                    }
                },
                RenameMode::Replace {
                    find,
                    replace,
                    match_case,
                } => {
                    let (stem, ext) = match from.rfind('.') {
                        Some(i) if i > 0 => (&from[..i], &from[i..]),
                        _ => (from.as_str(), ""),
                    };
                    // The extension is never touched, so a file can't change type by accident.
                    let new_stem = if *match_case {
                        stem.replace(find.as_str(), replace)
                    } else {
                        replace_ci(stem, find, replace)
                    };
                    (format!("{}{ext}", new_stem.trim()), None)
                }
            };
            RenameRow {
                path: p.clone(),
                from,
                to,
                status: String::new(),
                reason,
            }
        })
        .collect();
    // Statuses, checking clashes with existing files and with each other.
    let mut claimed: HashSet<String> = HashSet::new();
    let mut dir_names: std::collections::HashMap<String, HashSet<String>> =
        std::collections::HashMap::new();
    for r in rows.iter_mut() {
        let key = |n: &str, dir: &str| format!("{}/{}", dir, n).to_lowercase();
        r.status = if r.to == r.from {
            if r.reason.is_some() {
                "unknown".into()
            } else {
                "same".into()
            }
        } else if let Err(e) = validate_name(&r.to) {
            r.reason = Some(e.to_string());
            "invalid".into()
        } else {
            let dir = parent(&r.path);
            let target = if dir.is_empty() {
                r.to.clone()
            } else {
                format!("{dir}/{}", r.to)
            };
            // Windows names ignore case, so compare against the folder's names case-insensitively.
            let existing = dir_names.entry(dir.to_string()).or_insert_with(|| {
                lib.resolve(dir)
                    .ok()
                    .and_then(|d| std::fs::read_dir(d).ok())
                    .map(|rd| {
                        rd.flatten()
                            .map(|e| e.file_name().to_string_lossy().to_lowercase())
                            .collect()
                    })
                    .unwrap_or_default()
            });
            let taken_on_disk = r.to.to_lowercase() != r.from.to_lowercase()
                && (existing.contains(&r.to.to_lowercase()) || lib.resolve(&target).is_err());
            if taken_on_disk || !claimed.insert(key(&r.to, dir)) {
                r.reason = Some(format!("{} is already taken in this folder", r.to));
                "conflict".into()
            } else {
                "rename".into()
            }
        };
    }
    rows
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    pub renamed: u32,
    pub failed: Vec<String>,
    /// Apply this to undo.
    pub undo: Vec<RenameItem>,
}

/// Rename each item (never overwriting). Identity, history and the search index follow the file.
pub fn apply(db: &ProfileDb, lib: &Library, items: &[RenameItem]) -> RenameResult {
    let mut res = RenameResult {
        renamed: 0,
        failed: vec![],
        undo: vec![],
    };
    for it in items {
        let from = name(&it.path).to_string();
        if from == it.to {
            continue;
        }
        match lib.rename(&it.path, &it.to) {
            Ok(e) => {
                crate::library_ops::reindex_prefix(db, &it.path, &e.path);
                let _ = index::add(db, lib, &e.path);
                res.renamed += 1;
                res.undo.push(RenameItem {
                    path: e.path.clone(),
                    to: from,
                });
            }
            Err(e) => res.failed.push(format!("{}: {e}", it.path)),
        }
    }
    if res.renamed > 0 {
        let _ = db.log_activity(
            "library.renamed",
            &format!(
                "Renamed {} file{}",
                res.renamed,
                if res.renamed == 1 { "" } else { "s" }
            ),
            None,
        );
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;
    use std::fs;

    fn env() -> (tempfile::TempDir, ProfileDb, Library) {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        fs::create_dir_all(lib.root().join("Physics")).unwrap();
        (d, db, lib)
    }

    #[test]
    fn workwork_names_from_messy_downloads() {
        let (_d, _db, lib) = env();
        let pack = RulePack::embedded();
        fs::write(
            lib.root().join("Physics/1.3 Lab - Motion Graphs (2).pdf"),
            b"a",
        )
        .unwrap();
        fs::write(lib.root().join("Physics/lesson ideas.docx"), b"b").unwrap();
        let rows = plan(
            &lib,
            Some(&pack),
            &[
                "Physics/1.3 Lab - Motion Graphs (2).pdf".into(),
                "Physics/lesson ideas.docx".into(),
                "Physics".into(),
            ],
            &RenameMode::Workwork,
        );
        assert_eq!(rows.len(), 2, "folders are skipped");
        assert_eq!(
            (rows[0].to.as_str(), rows[0].status.as_str()),
            ("P1.3 Lab - Motion Graphs.pdf", "rename")
        );
        assert_eq!(rows[1].status, "unknown");
        assert!(rows[1].reason.is_some());
        let none = plan(
            &lib,
            None,
            &["Physics/lesson ideas.docx".into()],
            &RenameMode::Workwork,
        );
        assert_eq!(none[0].status, "unknown");
    }

    #[test]
    fn find_replace_keeps_extensions_and_refuses_clashes() {
        let (_d, db, lib) = env();
        for n in [
            "Draft quiz.docx",
            "draft test.docx",
            "Quiz.docx",
            "Draft.pdf",
        ] {
            fs::write(lib.root().join("Physics").join(n), n).unwrap();
        }
        let paths: Vec<String> = ["Draft quiz.docx", "draft test.docx", "Draft.pdf"]
            .iter()
            .map(|n| format!("Physics/{n}"))
            .collect();
        let rows = plan(
            &lib,
            None,
            &paths,
            &RenameMode::Replace {
                find: "draft ".into(),
                replace: "".into(),
                match_case: false,
            },
        );
        assert_eq!(rows[0].to, "quiz.docx");
        assert_eq!(
            rows[0].status, "conflict",
            "Quiz.docx exists (Windows ignores case)"
        );
        assert_eq!(
            (rows[1].to.as_str(), rows[1].status.as_str()),
            ("test.docx", "rename")
        );
        assert_eq!(
            rows[2].status, "same",
            "\"Draft.pdf\" has no \"draft \" in it"
        );
        let bad = plan(
            &lib,
            None,
            &paths[1..2],
            &RenameMode::Replace {
                find: "test".into(),
                replace: "a:b".into(),
                match_case: true,
            },
        );
        assert_eq!(bad[0].status, "invalid");
        // Two files can't be given the same new name.
        let same = plan(
            &lib,
            None,
            &paths[..2],
            &RenameMode::Replace {
                find: "quiz".into(),
                replace: "x".into(),
                match_case: false,
            },
        );
        let same2 = plan(
            &lib,
            None,
            &paths[..2],
            &RenameMode::Replace {
                find: "test".into(),
                replace: "x".into(),
                match_case: false,
            },
        );
        assert_eq!(same[0].to, "Draft x.docx");
        assert_eq!(same2[1].to, "draft x.docx");
        // Apply, then undo.
        index::refresh(&db, &lib).unwrap();
        let items: Vec<RenameItem> = rows
            .iter()
            .filter(|r| r.status == "rename")
            .map(|r| RenameItem {
                path: r.path.clone(),
                to: r.to.clone(),
            })
            .collect();
        let res = apply(&db, &lib, &items);
        assert_eq!(res.renamed, 1);
        assert!(lib.root().join("Physics/test.docx").exists());
        let back = apply(&db, &lib, &res.undo);
        assert_eq!(back.renamed, 1);
        assert!(lib.root().join("Physics/draft test.docx").exists());
    }

    #[test]
    fn identity_and_history_follow_the_rename() {
        let (_d, db, lib) = env();
        let pack = RulePack::embedded();
        fs::write(
            lib.root().join("Physics/1.3 Lab - Motion Graphs (2).pdf"),
            b"lab",
        )
        .unwrap();
        let bin = crate::library_ops::KeepSource;
        let r = resources::Revs {
            db: &db,
            lib: &lib,
            pack: Some(&pack),
            release: &bin,
        };
        resources::sweep(&r).unwrap();
        let before = resources::file_by_path(&db, "Physics/1.3 Lab - Motion Graphs (2).pdf")
            .unwrap()
            .unwrap()
            .id;
        let rows = plan(
            &lib,
            Some(&pack),
            &["Physics/1.3 Lab - Motion Graphs (2).pdf".into()],
            &RenameMode::Workwork,
        );
        apply(
            &db,
            &lib,
            &[RenameItem {
                path: rows[0].path.clone(),
                to: rows[0].to.clone(),
            }],
        );
        let after = resources::file_by_path(&db, "Physics/P1.3 Lab - Motion Graphs.pdf")
            .unwrap()
            .unwrap()
            .id;
        assert_eq!(before, after);
        assert_eq!(
            resources::sweep(&r).unwrap().adopted,
            0,
            "not re-adopted as a new file"
        );
    }
}
