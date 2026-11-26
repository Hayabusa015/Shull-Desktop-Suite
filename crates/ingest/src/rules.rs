//! User rules (both profiles): "files like this, from here, go there". Created from Inbox decisions
//! in Phase 2; the full editor with test-against-samples is Phase 5. Rules are deterministic and
//! checked before the WorkWork classifier.

use file_registry::ProfileDb;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RuleMatch {
    /// Lower-case extension without the dot, e.g. "gcode".
    pub extension: Option<String>,
    /// Case-insensitive substring of the file name.
    pub name_contains: Option<String>,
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
}

impl RuleMatch {
    pub fn matches(&self, file_name: &str, watched_folder_id: &str) -> bool {
        let l = file_name.to_lowercase();
        let ext_ok = self.extension.as_ref().is_none_or(|e| l.rsplit_once('.').map(|(_, x)| x == e.to_lowercase()).unwrap_or(false));
        let name_ok = self.name_contains.as_ref().is_none_or(|n| l.contains(&n.to_lowercase()));
        let folder_ok = self.watched_folder_id.as_ref().is_none_or(|f| f == watched_folder_id);
        let specific = self.extension.is_some() || self.name_contains.is_some();
        specific && ext_ok && name_ok && folder_ok
    }
}

pub fn list(db: &ProfileDb) -> rusqlite::Result<Vec<UserRule>> {
    let mut st = db.conn.prepare("SELECT id, name, enabled, match_json, action_json FROM classification_rules ORDER BY priority, created_at")?;
    let rows = st.query_map([], |r| {
        let m: String = r.get(3)?;
        let a: String = r.get(4)?;
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, bool>(2)?, m, a))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, name, enabled, m, a) = row?;
        let (Ok(matcher), Ok(action)) = (serde_json::from_str::<RuleMatch>(&m), serde_json::from_str::<serde_json::Value>(&a)) else { continue };
        let Some(folder) = action.get("folder").and_then(|f| f.as_str()).map(String::from) else { continue };
        out.push(UserRule { id, name, enabled, matcher, folder });
    }
    Ok(out)
}

pub fn add(db: &ProfileDb, name: &str, matcher: &RuleMatch, folder: &str) -> rusqlite::Result<String> {
    let id = ulid::Ulid::new().to_string();
    let now = file_registry::time::now_rfc3339();
    db.conn.execute(
        "INSERT INTO classification_rules (id, name, version, enabled, priority, match_json, action_json, created_at, updated_at) VALUES (?1,?2,1,1,100,?3,?4,?5,?5)",
        params![id, name, serde_json::to_string(matcher).unwrap(), serde_json::json!({ "folder": folder }).to_string(), now],
    )?;
    Ok(id)
}

pub fn set_enabled(db: &ProfileDb, id: &str, enabled: bool) -> rusqlite::Result<()> {
    db.conn.execute("UPDATE classification_rules SET enabled=?1, updated_at=?2 WHERE id=?3", params![enabled, file_registry::time::now_rfc3339(), id])?;
    Ok(())
}

pub fn remove(db: &ProfileDb, id: &str) -> rusqlite::Result<()> {
    db.conn.execute("DELETE FROM classification_rules WHERE id=?1", [id])?;
    Ok(())
}

pub fn first_match(db: &ProfileDb, file_name: &str, watched_folder_id: &str) -> rusqlite::Result<Option<UserRule>> {
    Ok(list(db)?.into_iter().find(|r| r.enabled && r.matcher.matches(file_name, watched_folder_id)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching_needs_something_specific() {
        let m = RuleMatch { extension: Some("gcode".into()), name_contains: None, watched_folder_id: Some("w1".into()) };
        assert!(m.matches("benchy.GCODE", "w1"));
        assert!(!m.matches("benchy.gcode", "w2"));
        assert!(!m.matches("benchy.stl", "w1"));
        let any = RuleMatch { extension: None, name_contains: None, watched_folder_id: Some("w1".into()) };
        assert!(!any.matches("anything.pdf", "w1"), "a folder-only rule would swallow everything");
    }
}
