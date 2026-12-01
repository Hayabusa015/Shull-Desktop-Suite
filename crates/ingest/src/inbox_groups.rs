//! Sort the Inbox in groups (0.6.1). A big import leaves hundreds of files waiting; deciding them
//! one by one isn't feasible. This clusters waiting files deterministically (no AI), by the folder
//! they came from, by a shared name pattern, or by file type, and files a whole group with one
//! decision. Each file still goes through `file_item`: the same checks (it hasn't changed since it
//! arrived, nothing is overwritten, history kept) as filing it on its own.

use crate::pipeline::{file_item, ignore_item, Ctx, FileTarget, InboxItem};
use file_registry::routing::Route;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum GroupBy {
    /// The folder each file came from (its download folder, or where Find & Import found it).
    Folder,
    /// A shared start to the name ("Lab_3.docx", "lab 7 key.pdf" → "lab…").
    Name,
    /// Word, PowerPoint, PDF, Excel, pictures, other.
    Type,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GroupItem {
    pub id: String,
    pub file_name: String,
    /// The library folder File Butler suggests for this file, if it has one.
    pub suggested_folder: Option<String>,
    pub present: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct InboxGroup {
    pub key: String,
    /// What the group is, in a few words ("Old Drive › Chemistry › Unit 3", "lab…", "Word documents").
    pub label: String,
    /// More detail: the full folder path, or the file types in it.
    pub detail: Option<String>,
    #[ts(type = "number")]
    pub count: u32,
    /// File types in the group, most common first ("docx", "pdf").
    pub types: Vec<String>,
    /// The folder most of the group's files would go to by their own suggestions.
    pub suggested_folder: Option<String>,
    /// How many files in the group have a suggestion of their own.
    #[ts(type = "number")]
    pub with_suggestion: u32,
    pub items: Vec<GroupItem>,
}

fn ext(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(_, e)| e.to_lowercase())
        .filter(|e| e.len() <= 5)
        .unwrap_or_default()
}

fn type_family(e: &str) -> &'static str {
    match e {
        "doc" | "docx" | "docm" | "odt" | "rtf" => "Word documents",
        "ppt" | "pptx" | "pptm" | "odp" | "key" => "PowerPoint presentations",
        "pdf" => "PDFs",
        "xls" | "xlsx" | "xlsm" | "csv" | "ods" => "Spreadsheets",
        "png" | "jpg" | "jpeg" | "gif" | "bmp" | "tif" | "tiff" | "heic" | "webp" | "svg" => {
            "Pictures"
        }
        "mp4" | "mov" | "m4v" | "avi" | "mp3" | "wav" | "m4a" => "Audio and video",
        "zip" | "7z" | "rar" => "Archives",
        "" => "Files without a type",
        _ => "Other files",
    }
}

/// The folder a waiting file came from.
pub fn origin_of(item: &InboxItem) -> String {
    if let Some(o) = item.proposal.as_ref().and_then(|p| p.origin.clone()) {
        return o;
    }
    // Imports made before 0.6.1 recorded the folder only in the reason text.
    if let Some(rest) = item
        .proposal
        .as_ref()
        .and_then(|p| p.reason.strip_prefix("Imported from "))
    {
        if let Some(i) = rest.find(". ") {
            return rest[..i].to_string();
        }
    }
    let p = item.src_path.replace('\\', "/");
    p.rsplit_once('/')
        .map(|(d, _)| d.to_string())
        .unwrap_or_default()
}

/// "C:/Users/m/Google Drive/Old/Chemistry/Unit 3" → "Old › Chemistry › Unit 3".
fn short_folder(path: &str) -> String {
    let parts: Vec<&str> = path
        .split(['/', '\\'])
        .filter(|s| !s.is_empty() && !s.ends_with(':'))
        .collect();
    let tail = &parts[parts.len().saturating_sub(3)..];
    if tail.is_empty() {
        path.to_string()
    } else {
        tail.join(" › ")
    }
}

/// The shared start of a name: the first word of three or more letters, ignoring copy markers
/// and numbers ("Lab_3 (2).docx" → "lab"). `None` when the name has no such word.
pub fn name_key(name: &str) -> Option<String> {
    let stem = name
        .rsplit_once('.')
        .map(|(a, _)| a)
        .unwrap_or(name)
        .to_lowercase();
    stem.split(|c: char| !c.is_alphabetic())
        .find(|w| w.chars().count() >= 3 && !matches!(*w, "copy" | "the" | "and" | "final" | "new"))
        .map(str::to_string)
}

fn suggestion(item: &InboxItem) -> Option<String> {
    match item.proposal.as_ref()?.route.as_ref()? {
        Route::Place(p) => Some(p.folder.clone()),
        Route::Stop { .. } => None,
    }
}

/// Group the waiting files. Largest groups first; files that share nothing with another are
/// gathered into one "Everything else" group at the end.
pub fn group(items: &[InboxItem], by: GroupBy) -> Vec<InboxGroup> {
    let mut buckets: BTreeMap<String, Vec<&InboxItem>> = BTreeMap::new();
    for it in items {
        let k = match by {
            GroupBy::Folder => origin_of(it),
            GroupBy::Name => name_key(&it.file_name).unwrap_or_default(),
            GroupBy::Type => type_family(&ext(&it.file_name)).to_string(),
        };
        buckets.entry(k).or_default().push(it);
    }
    let mut groups: Vec<InboxGroup> = Vec::new();
    let mut rest: Vec<&InboxItem> = Vec::new();
    for (k, v) in buckets {
        if (v.len() < 2 && by != GroupBy::Type) || (by == GroupBy::Name && k.is_empty()) {
            rest.extend(v);
            continue;
        }
        let (label, detail) = match by {
            GroupBy::Folder => (short_folder(&k), Some(k.clone())),
            GroupBy::Name => (format!("Names starting “{k}”"), None),
            GroupBy::Type => (k.clone(), None),
        };
        groups.push(build(format!("{by:?}:{k}"), label, detail, &v));
    }
    groups.sort_by(|a, b| b.count.cmp(&a.count).then(a.label.cmp(&b.label)));
    if !rest.is_empty() {
        groups.push(build(
            "rest".into(),
            "Everything else".into(),
            Some("Files that don't share a folder or name with any other".into()),
            &rest,
        ));
    }
    groups
}

fn build(key: String, label: String, detail: Option<String>, v: &[&InboxItem]) -> InboxGroup {
    let mut types: BTreeMap<String, u32> = BTreeMap::new();
    let mut sugg: BTreeMap<String, u32> = BTreeMap::new();
    let mut items = Vec::with_capacity(v.len());
    for it in v {
        *types.entry(ext(&it.file_name)).or_default() += 1;
        let s = suggestion(it);
        if let Some(f) = &s {
            *sugg.entry(f.clone()).or_default() += 1;
        }
        items.push(GroupItem {
            id: it.id.clone(),
            file_name: it.file_name.clone(),
            suggested_folder: s,
            present: it.present,
        });
    }
    items.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
    let mut types: Vec<(String, u32)> = types.into_iter().filter(|(e, _)| !e.is_empty()).collect();
    types.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let with_suggestion = sugg.values().sum();
    let suggested_folder = sugg
        .into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0)))
        .map(|(f, _)| f);
    InboxGroup {
        key,
        label,
        detail,
        count: v.len() as u32,
        types: types.into_iter().map(|(e, _)| e).collect(),
        suggested_folder,
        with_suggestion,
        items,
    }
}

#[derive(Debug, Clone, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ManyTarget {
    /// Every chosen file into this library folder, keeping its name.
    #[serde(rename_all = "camelCase")]
    Folder { folder: String },
    /// Each chosen file where File Butler suggests; files without a suggestion are left waiting.
    Suggested,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ManyResult {
    #[ts(type = "number")]
    pub filed: u32,
    /// Left waiting because they had no suggestion (Suggested only).
    #[ts(type = "number")]
    pub skipped: u32,
    /// "name: reason" for each file that couldn't be filed; it stays in the Inbox.
    pub failed: Vec<String>,
}

/// File many waiting files with one decision. Each is filed on its own (the same checks as one
/// file); one failure doesn't stop the rest.
pub fn file_many(
    ctx: &Ctx,
    items: &[InboxItem],
    ids: &[String],
    target: &ManyTarget,
    mut progress: impl FnMut(u32, u32),
) -> ManyResult {
    let mut r = ManyResult::default();
    let total = ids.len() as u32;
    for (n, id) in ids.iter().enumerate() {
        let name = items
            .iter()
            .find(|i| &i.id == id)
            .map(|i| i.file_name.clone())
            .unwrap_or_else(|| id.clone());
        let t = match target {
            ManyTarget::Folder { folder } => FileTarget::Folder {
                folder: folder.clone(),
                new_name: None,
                remember_extension: false,
            },
            ManyTarget::Suggested => {
                if items
                    .iter()
                    .find(|i| &i.id == id)
                    .and_then(suggestion)
                    .is_none()
                {
                    r.skipped += 1;
                    progress(n as u32 + 1, total);
                    continue;
                }
                FileTarget::Suggested
            }
        };
        match file_item(ctx, id, &t) {
            Ok(_) => r.filed += 1,
            Err(e) => r.failed.push(format!("{name}: {e}")),
        }
        progress(n as u32 + 1, total);
    }
    r
}

/// Leave many waiting files where they are (the same as "Leave it" on each).
pub fn ignore_many(db: &file_registry::ProfileDb, ids: &[String]) -> ManyResult {
    let mut r = ManyResult::default();
    for id in ids {
        match ignore_item(db, id) {
            Ok(()) => r.filed += 1,
            Err(e) => r.failed.push(format!("{id}: {e}")),
        }
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pipeline::Proposal;

    fn item(
        id: &str,
        name: &str,
        origin: Option<&str>,
        src: &str,
        folder: Option<&str>,
    ) -> InboxItem {
        InboxItem {
            id: id.into(),
            src_path: src.into(),
            file_name: name.into(),
            size: 1,
            arrived_at: String::new(),
            watched_folder_id: None,
            present: true,
            proposal: Some(Proposal {
                classification: None,
                route: folder.map(|f| {
                    Route::Place(file_registry::routing::Placement {
                        folder: f.into(),
                        file_name: name.into(),
                        create: vec![],
                        layout: None,
                        layout_step: None,
                        rule: String::new(),
                    })
                }),
                rule: None,
                reason: origin
                    .map(|o| format!("Imported from {o}. Needs you"))
                    .unwrap_or_default(),
                revision_of: None,
                origin: None,
            }),
        }
    }

    #[test]
    fn groups_by_where_files_came_from() {
        let items = vec![
            item(
                "1",
                "Lab_3.docx",
                Some("C:/Users/m/Old Drive/Chemistry/Unit 3"),
                "x",
                Some("Chemistry/Unit 03"),
            ),
            item(
                "2",
                "notes.pdf",
                Some("C:/Users/m/Old Drive/Chemistry/Unit 3"),
                "x",
                Some("Chemistry/Unit 03"),
            ),
            item(
                "3",
                "quiz.docx",
                Some("C:/Users/m/Old Drive/Chemistry/Unit 3"),
                "x",
                None,
            ),
            item("4", "a.docx", None, "C:/Users/m/Downloads/a.docx", None),
            item("5", "b.docx", None, "C:/Users/m/Downloads/b.docx", None),
            item("6", "lonely.pptx", Some("C:/elsewhere"), "x", None),
        ];
        let g = group(&items, GroupBy::Folder);
        assert_eq!(g[0].label, "Old Drive › Chemistry › Unit 3");
        assert_eq!(g[0].count, 3);
        assert_eq!(g[0].suggested_folder.as_deref(), Some("Chemistry/Unit 03"));
        assert_eq!(g[0].with_suggestion, 2);
        assert_eq!(g[1].label, "Users › m › Downloads");
        assert_eq!(g.last().unwrap().label, "Everything else");
        assert_eq!(g.last().unwrap().count, 1);
        assert_eq!(
            g.iter().map(|x| x.count).sum::<u32>(),
            6,
            "every file is in exactly one group"
        );
    }

    #[test]
    fn groups_by_name_and_type() {
        let items = vec![
            item("1", "Lab_3 (2).docx", None, "d/1", None),
            item("2", "lab 7 key.pdf", None, "d/2", None),
            item("3", "Copy of Lab 9.docx", None, "d/3", None),
            item("4", "IMG_2041.jpg", None, "d/4", None),
            item("5", "IMG_2042.jpg", None, "d/5", None),
            item("6", "2024.pdf", None, "d/6", None),
        ];
        let n = group(&items, GroupBy::Name);
        assert_eq!(n[0].label, "Names starting “lab”");
        assert_eq!(n[0].count, 3);
        assert_eq!(n[1].label, "Names starting “img”");
        assert_eq!(n.last().unwrap().label, "Everything else");
        let t = group(&items, GroupBy::Type);
        assert_eq!(t[0].label, "PDFs");
        assert!(t.iter().any(|g| g.label == "Pictures" && g.count == 2));
        assert_eq!(t.iter().map(|x| x.count).sum::<u32>(), 6);
    }

    #[test]
    fn name_keys_ignore_numbers_and_copy_markers() {
        assert_eq!(name_key("Copy of Lab_3 (2).docx").as_deref(), Some("lab"));
        assert_eq!(
            name_key("2.3 Practice Set.docx").as_deref(),
            Some("practice")
        );
        assert_eq!(name_key("12 34.pdf"), None);
    }
}
