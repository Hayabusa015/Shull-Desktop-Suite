//! Watched folders of one profile (stored in that profile's database). Cross-profile ownership and
//! the system-folder deny-list are checked by the app before `add` (ADR-0007, ADR-0008).

use crate::pipeline::WatchedFolder;
use file_registry::ProfileDb;
use rusqlite::params;

pub fn list(db: &ProfileDb) -> rusqlite::Result<Vec<WatchedFolder>> {
    let mut st = db.conn.prepare("SELECT id, path, kind, enabled, recursive, stability_ms, course_hint FROM watched_folders ORDER BY COALESCE(created_at,''), path")?;
    let rows = st.query_map([], |r| {
        Ok(WatchedFolder {
            id: r.get(0)?,
            path: r.get(1)?,
            kind: r.get(2)?,
            enabled: r.get(3)?,
            recursive: r.get(4)?,
            stability_ms: r.get::<_, i64>(5)? as u64,
            course_hint: r.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn add(
    db: &ProfileDb,
    path: &str,
    kind: &str,
    recursive: bool,
    course_hint: Option<&str>,
    stability_ms: u64,
) -> rusqlite::Result<WatchedFolder> {
    let id = ulid::Ulid::new().to_string();
    db.conn.execute(
        "INSERT INTO watched_folders (id, path, kind, enabled, recursive, stability_ms, course_hint, created_at) VALUES (?1,?2,?3,1,?4,?5,?6,?7)",
        params![id, path, kind, recursive, stability_ms as i64, course_hint, file_registry::time::now_rfc3339()],
    )?;
    let _ = db.log_activity("watch.added", &format!("Watching {path}"), Some(&id));
    Ok(list(db)?
        .into_iter()
        .find(|f| f.id == id)
        .expect("just inserted"))
}

pub fn update(
    db: &ProfileDb,
    id: &str,
    enabled: bool,
    recursive: bool,
    course_hint: Option<&str>,
) -> rusqlite::Result<()> {
    db.conn.execute(
        "UPDATE watched_folders SET enabled=?1, recursive=?2, course_hint=?3 WHERE id=?4",
        params![enabled, recursive, course_hint, id],
    )?;
    Ok(())
}

/// Stop watching. Items already in the Inbox keep their record (the foreign key is set null).
pub fn remove(db: &ProfileDb, id: &str) -> rusqlite::Result<Option<String>> {
    let path: Option<String> = db
        .conn
        .query_row("SELECT path FROM watched_folders WHERE id=?1", [id], |r| {
            r.get(0)
        })
        .ok();
    db.conn
        .execute("DELETE FROM watched_folders WHERE id=?1", [id])?;
    if let Some(p) = &path {
        let _ = db.log_activity("watch.removed", &format!("Stopped watching {p}"), Some(id));
    }
    Ok(path)
}

/// Confidence thresholds for this profile (profile_settings key `thresholds`), defaulting to 0.90/0.60.
pub fn thresholds(db: &ProfileDb) -> classify::Thresholds {
    db.conn
        .query_row(
            "SELECT value_json FROM profile_settings WHERE key='thresholds'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|j| serde_json::from_str(&j).ok())
        .unwrap_or_default()
}

pub fn set_thresholds(db: &ProfileDb, t: classify::Thresholds) -> Result<(), String> {
    if !(0.5..=1.0).contains(&t.auto) || !(0.0..=1.0).contains(&t.suggest) || t.suggest > t.auto {
        return Err(
            "Auto-file must be between 0.50 and 1.00, and at or above the suggestion level.".into(),
        );
    }
    db.conn
        .execute(
            "INSERT INTO profile_settings (key, value_json) VALUES ('thresholds', ?1) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
            [serde_json::to_string(&t).unwrap()],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}
