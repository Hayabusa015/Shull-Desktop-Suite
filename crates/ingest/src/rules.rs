//! User rules (both profiles): "files like this, from here, go there". Deterministic, checked before
//! the WorkWork classifier, in priority order (first match wins). Created from Inbox decisions or in
//! the rules editor (Phase 5), where a rule can be tested against sample file names before it is
//! turned on. Every edit writes a new version number.

use file_registry::ProfileDb;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RuleMatch {
    /// Extensions without the dot, comma-separated: "pdf" or "pdf, docx".
    pub extension: Option<String>,
    /// Case-insensitive text the file name must contain.
    pub name_contains: Option<String>,
    /// Case-insensitive pattern for the whole name: `*` any text, `?` one character ("scan*.pdf").
    #[serde(default)]
    pub name_pattern: Option<String>,
    /// Case-insensitive text the file name must NOT contain.
    #[serde(default)]
    pub name_excludes: Option<String>,
    /// Only files arriving in this watched folder.
    pub watched_folder_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UserRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub matcher: RuleMatch,
    /// Library-relative destination folder.
    pub folder: String,
    /// "file": file it straight away; "suggest": put it in the Inbox with this folder suggested.
    #[serde(default = "file_mode")]
    pub mode: String,
    #[ts(type = "number")]
    #[serde(default)]
    pub priority: i64,
    #[ts(type = "number")]
    #[serde(default = "one")]
    pub version: i64,
}

fn file_mode() -> String {
    "file".into()
}
fn one() -> i64 {
    1
}

fn norm(s: &Option<String>) -> Option<String> {
    s.as_ref()
        .map(|x| x.trim().to_lowercase())
        .filter(|x| !x.is_empty())
}

/// `*` and `?` glob, case-insensitive, whole string.
pub fn glob(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let t: Vec<char> = text.to_lowercase().chars().collect();
    let (mut pi, mut ti, mut star, mut mark) = (0usize, 0usize, None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

impl RuleMatch {
    /// Something that narrows the match down (a folder-only rule would swallow everything).
    pub fn is_specific(&self) -> bool {
        norm(&self.extension).is_some()
            || norm(&self.name_contains).is_some()
            || norm(&self.name_pattern).is_some()
    }

    /// Why this matcher accepts or rejects a name, in plain words. `None` = it matches.
    pub fn explain(&self, file_name: &str, watched_folder_id: &str) -> Option<String> {
        if !self.is_specific() {
            return Some(
                "The rule needs an extension, a name pattern or text the name contains".into(),
            );
        }
        let l = file_name.to_lowercase();
        if let Some(exts) = norm(&self.extension) {
            let ext = l
                .rsplit_once('.')
                .map(|(_, x)| x.to_string())
                .unwrap_or_default();
            let list: Vec<String> = exts
                .split([',', ' ', ';'])
                .map(|e| e.trim().trim_start_matches('.').to_string())
                .filter(|e| !e.is_empty())
                .collect();
            if !list.contains(&ext) {
                return Some(format!("Not a .{} file", list.join(" / .")));
            }
        }
        if let Some(n) = norm(&self.name_contains) {
            if !l.contains(&n) {
                return Some(format!("The name doesn't contain \"{n}\""));
            }
        }
        if let Some(n) = norm(&self.name_excludes) {
            if l.contains(&n) {
                return Some(format!("The name contains \"{n}\", which this rule skips"));
            }
        }
        if let Some(p) = norm(&self.name_pattern) {
            if !glob(&p, file_name) {
                return Some(format!("The name doesn't fit the pattern \"{p}\""));
            }
        }
        if let Some(f) = &self.watched_folder_id {
            if f != watched_folder_id {
                return Some("It arrives in a different watched folder".into());
            }
        }
        None
    }

    pub fn matches(&self, file_name: &str, watched_folder_id: &str) -> bool {
        self.explain(file_name, watched_folder_id).is_none()
    }
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}

pub fn list(db: &ProfileDb) -> rusqlite::Result<Vec<UserRule>> {
    let mut st = db.conn.prepare("SELECT id, name, enabled, match_json, action_json, priority, version FROM classification_rules ORDER BY priority, created_at")?;
    let rows = st.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, bool>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, i64>(6)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, name, enabled, m, a, priority, version) = row?;
        let (Ok(matcher), Ok(action)) = (
            serde_json::from_str::<RuleMatch>(&m),
            serde_json::from_str::<serde_json::Value>(&a),
        ) else {
            continue;
        };
        let Some(folder) = action
            .get("folder")
            .and_then(|f| f.as_str())
            .map(String::from)
        else {
            continue;
        };
        let mode = action
            .get("mode")
            .and_then(|f| f.as_str())
            .unwrap_or("file")
            .to_string();
        out.push(UserRule {
            id,
            name,
            enabled,
            matcher,
            folder,
            mode,
            priority,
            version,
        });
    }
    Ok(out)
}

fn next_priority(db: &ProfileDb) -> rusqlite::Result<i64> {
    db.conn.query_row(
        "SELECT COALESCE(MAX(priority), 0) + 10 FROM classification_rules",
        [],
        |r| r.get(0),
    )
}

/// A rule learned from the Inbox: enabled straight away, last in priority.
pub fn add(
    db: &ProfileDb,
    name: &str,
    matcher: &RuleMatch,
    folder: &str,
) -> rusqlite::Result<String> {
    save(db, None, name, matcher, folder, "file", true)
        .map_err(|e| rusqlite::Error::InvalidParameterName(e))
}

/// Create (id `None`) or update a rule. An update bumps the version. Returns the id.
pub fn save(
    db: &ProfileDb,
    id: Option<&str>,
    name: &str,
    matcher: &RuleMatch,
    folder: &str,
    mode: &str,
    enabled: bool,
) -> Result<String, String> {
    if name.trim().is_empty() {
        return Err("Give the rule a name".into());
    }
    if !matcher.is_specific() {
        return Err("A rule needs an extension, a name pattern or text the name contains, so it can't catch everything".into());
    }
    if !["file", "suggest"].contains(&mode) {
        return Err("unknown rule mode".into());
    }
    let action = serde_json::json!({ "folder": folder, "mode": mode }).to_string();
    let m = serde_json::to_string(matcher).unwrap();
    match id {
        Some(id) => {
            let n = db
                .conn
                .execute(
                    "UPDATE classification_rules SET name=?1, match_json=?2, action_json=?3, enabled=?4, version=version+1, updated_at=?5 WHERE id=?6",
                    params![name.trim(), m, action, enabled, now(), id],
                )
                .map_err(|e| e.to_string())?;
            if n == 0 {
                return Err("That rule no longer exists".into());
            }
            Ok(id.to_string())
        }
        None => {
            let id = ulid::Ulid::new().to_string();
            db.conn
                .execute(
                    "INSERT INTO classification_rules (id, name, version, enabled, priority, match_json, action_json, created_at, updated_at) VALUES (?1,?2,1,?3,?4,?5,?6,?7,?7)",
                    params![id, name.trim(), enabled, next_priority(db).map_err(|e| e.to_string())?, m, action, now()],
                )
                .map_err(|e| e.to_string())?;
            Ok(id)
        }
    }
}

pub fn set_enabled(db: &ProfileDb, id: &str, enabled: bool) -> rusqlite::Result<()> {
    db.conn.execute(
        "UPDATE classification_rules SET enabled=?1, updated_at=?2 WHERE id=?3",
        params![enabled, now(), id],
    )?;
    Ok(())
}

pub fn remove(db: &ProfileDb, id: &str) -> rusqlite::Result<()> {
    db.conn
        .execute("DELETE FROM classification_rules WHERE id=?1", [id])?;
    Ok(())
}

/// Move a rule one place earlier (`up`) or later in the order. First match wins.
pub fn reorder(db: &ProfileDb, id: &str, up: bool) -> Result<(), String> {
    let rules = list(db).map_err(|e| e.to_string())?;
    let i = rules
        .iter()
        .position(|r| r.id == id)
        .ok_or("That rule no longer exists")?;
    let j = if up {
        i.checked_sub(1)
    } else {
        (i + 1 < rules.len()).then_some(i + 1)
    };
    let Some(j) = j else { return Ok(()) };
    let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
    // Renumber densely in the new order so equal priorities can't tie.
    let mut order: Vec<&UserRule> = rules.iter().collect();
    order.swap(i, j);
    for (n, r) in order.iter().enumerate() {
        db.conn
            .execute(
                "UPDATE classification_rules SET priority=?1 WHERE id=?2",
                params![(n as i64 + 1) * 10, r.id],
            )
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

pub fn first_match(
    db: &ProfileDb,
    file_name: &str,
    watched_folder_id: &str,
) -> rusqlite::Result<Option<UserRule>> {
    Ok(list(db)?
        .into_iter()
        .find(|r| r.enabled && r.matcher.matches(file_name, watched_folder_id)))
}

// ------------------------------------------------------------------------------------------------
// Testing a rule before turning it on

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub name: String,
    /// The watched folder it arrived in, when known.
    pub watched_folder_id: Option<String>,
    /// Where it came from: "inbox", "recent" or "typed".
    pub source: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SampleResult {
    pub name: String,
    pub source: String,
    /// The draft rule accepts this name.
    pub matches: bool,
    /// Why not, when it doesn't.
    pub why_not: Option<String>,
    /// An earlier enabled rule would catch it first (the draft would never see it).
    pub shadowed_by: Option<String>,
}

/// Run a draft rule (not yet saved, or an edited copy of `editing`) against sample names.
pub fn test(
    db: &ProfileDb,
    draft: &RuleMatch,
    editing: Option<&str>,
    samples: &[Sample],
) -> rusqlite::Result<Vec<SampleResult>> {
    let rules = list(db)?;
    // Rules ahead of the draft: all enabled rules for a new rule; those before it when editing.
    let ahead: Vec<&UserRule> = match editing.and_then(|id| rules.iter().position(|r| r.id == id)) {
        Some(i) => rules[..i].iter().filter(|r| r.enabled).collect(),
        None => rules.iter().filter(|r| r.enabled).collect(),
    };
    Ok(samples
        .iter()
        .map(|s| {
            let wf = s.watched_folder_id.clone().unwrap_or_default();
            let why_not = draft.explain(&s.name, &wf);
            let shadowed_by = if why_not.is_none() {
                ahead
                    .iter()
                    .find(|r| r.matcher.matches(&s.name, &wf))
                    .map(|r| r.name.clone())
            } else {
                None
            };
            SampleResult {
                name: s.name.clone(),
                source: s.source.clone(),
                matches: why_not.is_none(),
                why_not,
                shadowed_by,
            }
        })
        .collect())
}

/// Real names to test against: what is waiting in the Inbox, then recent arrivals.
pub fn samples(db: &ProfileDb, limit: u32) -> rusqlite::Result<Vec<Sample>> {
    let mut q = db.conn.prepare(
        "SELECT COALESCE(original_name, ''), watched_folder_id, status FROM ingest_items WHERE COALESCE(original_name,'') != ''
         ORDER BY CASE status WHEN 'review' THEN 0 ELSE 1 END, COALESCE(created_at, updated_at) DESC LIMIT ?1",
    )?;
    let rows = q.query_map([limit * 3], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for row in rows {
        let (name, wf, status) = row?;
        if seen.insert(name.to_lowercase()) {
            out.push(Sample {
                name,
                watched_folder_id: wf,
                source: if status == "review" {
                    "inbox".into()
                } else {
                    "recent".into()
                },
            });
        }
        if out.len() as u32 >= limit {
            break;
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------------------------------------
// Learning from the Inbox

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RuleSuggestion {
    pub name: String,
    pub matcher: RuleMatch,
    pub folder: String,
    /// How many files you've put there by hand that this rule would have caught.
    pub count: u32,
    pub examples: Vec<String>,
}

/// The longest shared beginning of the names, if it's a meaningful word part (4+ letters).
fn common_prefix(names: &[String]) -> Option<String> {
    let first = names.first()?.to_lowercase();
    let mut n = first.len();
    for x in &names[1..] {
        let x = x.to_lowercase();
        n = n.min(
            first
                .chars()
                .zip(x.chars())
                .take_while(|(a, b)| a == b)
                .count(),
        );
    }
    let p: String = first.chars().take(n).collect();
    let p = p.trim_end_matches(|c: char| !c.is_alphabetic()).to_string();
    (p.chars().filter(|c| c.is_alphabetic()).count() >= 4).then_some(p)
}

/// After you file an Inbox item into a folder by hand: if you've done the same with this kind of
/// file before (same extension, same folder), suggest a rule so it happens on its own next time.
/// Nothing is created until you accept.
pub fn suggest_from_history(
    db: &ProfileDb,
    item_id: &str,
) -> rusqlite::Result<Option<RuleSuggestion>> {
    let row: Option<(String, Option<String>, Option<String>)> = db
        .conn
        .query_row("SELECT COALESCE(original_name,''), dest_path, watched_folder_id FROM ingest_items WHERE id=?1 AND status='filed'", [item_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    let Some((name, Some(dest), wf)) = row else {
        return Ok(None);
    };
    let folder = dest
        .rsplit_once('/')
        .map(|(a, _)| a.to_string())
        .unwrap_or_default();
    let Some(ext) = name.rsplit_once('.').map(|(_, e)| e.to_lowercase()) else {
        return Ok(None);
    };
    if first_match(db, &name, wf.as_deref().unwrap_or(""))?.is_some() {
        return Ok(None); // a rule already handles it
    }
    let mut q = db.conn.prepare(
        "SELECT COALESCE(original_name,''), dest_path FROM ingest_items WHERE status='filed' AND dest_path LIKE ?1 || '/%'
         AND proposal_json LIKE '%You chose the folder%' ORDER BY COALESCE(created_at, updated_at) DESC LIMIT 200",
    )?;
    let names: Vec<String> = q
        .query_map([&folder], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .filter_map(|r| r.ok())
        .filter(|(n, d)| {
            d.rsplit_once('/').map(|(p, _)| p) == Some(folder.as_str())
                && n.to_lowercase().ends_with(&format!(".{ext}"))
        })
        .map(|(n, _)| n)
        .collect();
    if names.len() < 2 {
        return Ok(None);
    }
    let stems: Vec<String> = names
        .iter()
        .map(|n| {
            n.rsplit_once('.')
                .map(|(a, _)| a.to_string())
                .unwrap_or_else(|| n.clone())
        })
        .collect();
    let prefix = common_prefix(&stems);
    let matcher = RuleMatch {
        extension: Some(ext.clone()),
        name_pattern: prefix.as_ref().map(|p| format!("{p}*.{ext}")),
        watched_folder_id: wf,
        ..Default::default()
    };
    let leaf = folder.rsplit('/').next().unwrap_or(&folder).to_string();
    let label = match &prefix {
        Some(p) => format!("“{p}…” files → {leaf}"),
        None => format!(".{ext} files → {leaf}"),
    };
    Ok(Some(RuleSuggestion {
        name: label,
        matcher,
        folder,
        count: names.len() as u32,
        examples: names.into_iter().take(3).collect(),
    }))
}

pub fn get(db: &ProfileDb, id: &str) -> rusqlite::Result<Option<UserRule>> {
    Ok(list(db)?.into_iter().find(|r| r.id == id))
}

pub fn exists(db: &ProfileDb, id: &str) -> bool {
    db.conn
        .query_row(
            "SELECT 1 FROM classification_rules WHERE id=?1",
            [id],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;

    fn m(
        ext: Option<&str>,
        contains: Option<&str>,
        pattern: Option<&str>,
        excludes: Option<&str>,
    ) -> RuleMatch {
        RuleMatch {
            extension: ext.map(String::from),
            name_contains: contains.map(String::from),
            name_pattern: pattern.map(String::from),
            name_excludes: excludes.map(String::from),
            watched_folder_id: None,
        }
    }

    #[test]
    fn matching_needs_something_specific() {
        let mm = RuleMatch {
            extension: Some("gcode".into()),
            name_contains: None,
            name_pattern: None,
            name_excludes: None,
            watched_folder_id: Some("w1".into()),
        };
        assert!(mm.matches("benchy.GCODE", "w1"));
        assert!(!mm.matches("benchy.gcode", "w2"));
        assert!(!mm.matches("benchy.stl", "w1"));
        let any = RuleMatch {
            watched_folder_id: Some("w1".into()),
            ..Default::default()
        };
        assert!(
            !any.matches("anything.pdf", "w1"),
            "a folder-only rule would swallow everything"
        );
    }

    #[test]
    fn extensions_patterns_and_exclusions() {
        assert!(m(Some("pdf, .docx"), None, None, None).matches("a.DOCX", ""));
        assert!(!m(Some("pdf, docx"), None, None, None).matches("a.pptx", ""));
        assert!(m(None, None, Some("scan*.pdf"), None).matches("Scan0001.pdf", ""));
        assert!(!m(None, None, Some("scan*.pdf"), None).matches("myscan.pdf", ""));
        assert!(m(None, None, Some("IMG_????.jpg"), None).matches("img_1234.JPG", ""));
        let r = m(Some("pdf"), Some("receipt"), None, Some("draft"));
        assert!(r.matches("Costco receipt.pdf", ""));
        assert_eq!(
            r.explain("receipt draft.pdf", "").as_deref(),
            Some("The name contains \"draft\", which this rule skips")
        );
        assert_eq!(
            r.explain("receipt.png", "").as_deref(),
            Some("Not a .pdf file")
        );
        assert!(glob("*", "") && glob("a*b*c", "aXXbYc") && !glob("a*b", "ac"));
    }

    #[test]
    fn save_versions_reorder_and_test_against_samples() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let a = save(
            &db,
            None,
            "Receipts",
            &m(Some("pdf"), Some("receipt"), None, None),
            "Finance",
            "file",
            true,
        )
        .unwrap();
        let b = save(
            &db,
            None,
            "All PDFs",
            &m(Some("pdf"), None, None, None),
            "Misc",
            "suggest",
            true,
        )
        .unwrap();
        assert!(save(
            &db,
            None,
            "Everything",
            &RuleMatch::default(),
            "Misc",
            "file",
            true
        )
        .is_err());
        save(
            &db,
            Some(&a),
            "Receipts",
            &m(Some("pdf"), Some("receipt"), None, Some("draft")),
            "Finance",
            "file",
            true,
        )
        .unwrap();
        let r = get(&db, &a).unwrap().unwrap();
        assert_eq!(r.version, 2);
        assert_eq!(get(&db, &b).unwrap().unwrap().mode, "suggest");
        let samples = vec![
            Sample {
                name: "Costco receipt.pdf".into(),
                watched_folder_id: None,
                source: "typed".into(),
            },
            Sample {
                name: "notes.pdf".into(),
                watched_folder_id: None,
                source: "typed".into(),
            },
            Sample {
                name: "photo.jpg".into(),
                watched_folder_id: None,
                source: "typed".into(),
            },
        ];
        // Testing "All PDFs" (second): the receipt is caught first by "Receipts".
        let t = test(&db, &r_match(&db, &b), Some(&b), &samples).unwrap();
        assert_eq!(t[0].shadowed_by.as_deref(), Some("Receipts"));
        assert!(t[1].matches && t[1].shadowed_by.is_none());
        assert!(!t[2].matches && t[2].why_not.is_some());
        // Move "All PDFs" first: now nothing shadows it, and it catches the receipt.
        reorder(&db, &b, true).unwrap();
        assert_eq!(list(&db).unwrap()[0].id, b);
        assert_eq!(
            first_match(&db, "Costco receipt.pdf", "")
                .unwrap()
                .unwrap()
                .id,
            b
        );
        let t = test(&db, &r_match(&db, &b), Some(&b), &samples).unwrap();
        assert!(t[0].shadowed_by.is_none());
        set_enabled(&db, &b, false).unwrap();
        assert_eq!(
            first_match(&db, "Costco receipt.pdf", "")
                .unwrap()
                .unwrap()
                .id,
            a
        );
    }

    fn r_match(db: &ProfileDb, id: &str) -> RuleMatch {
        get(db, id).unwrap().unwrap().matcher
    }
}
