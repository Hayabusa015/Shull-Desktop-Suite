use crate::db::{ProfileDb, RegistryError};
use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub ok: bool,
    #[ts(type = "number")]
    pub schema_version: i64,
    /// `PRAGMA integrity_check` lines other than "ok".
    pub integrity: Vec<String>,
    /// `PRAGMA foreign_key_check` rows, as "table rowid -> parent".
    pub foreign_keys: Vec<String>,
    /// Journal entries left pending by an interrupted operation (replayed in Phase 2).
    #[ts(type = "number")]
    pub pending_journal: i64,
    pub checked_at: String,
}

impl ProfileDb {
    /// Full integrity check. Read-only: it reports, it never repairs (DATA_MODEL.md "Integrity").
    pub fn integrity_check(&self) -> Result<IntegrityReport, RegistryError> {
        let mut integrity = Vec::new();
        {
            let mut st = self.conn.prepare("PRAGMA integrity_check")?;
            let rows = st.query_map([], |r| r.get::<_, String>(0))?;
            for r in rows {
                let line = r?;
                if line != "ok" {
                    integrity.push(line);
                }
            }
        }
        // SQLite looks at the search index through what this connection remembers of it, which the
        // library's worker may have added to since, and then reports damage that isn't there.
        let of_search = |l: &String| l.to_lowercase().contains("fts");
        if integrity.iter().any(of_search) && !self.search_index_damaged() {
            integrity.retain(|l| !of_search(l));
        }
        let mut foreign_keys = Vec::new();
        {
            let mut st = self.conn.prepare("PRAGMA foreign_key_check")?;
            let rows = st.query_map([], |r| {
                Ok(format!(
                    "{} row {} -> {}",
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<i64>>(1)?.unwrap_or(-1),
                    r.get::<_, String>(2)?
                ))
            })?;
            for r in rows {
                foreign_keys.push(r?);
            }
        }
        let pending_journal = self.conn.query_row(
            "SELECT COUNT(*) FROM fs_journal WHERE state='pending'",
            [],
            |r| r.get(0),
        )?;
        Ok(IntegrityReport {
            ok: integrity.is_empty() && foreign_keys.is_empty(),
            schema_version: self.schema_version()?,
            integrity,
            foreign_keys,
            pending_journal,
            checked_at: crate::time::now_rfc3339(),
        })
    }

    /// Whether either search index is damaged, by FTS5's own check, which reads the index afresh. A
    /// database that is busy says nothing about it. The index is built from the library, so damage
    /// loses nothing: it's built again.
    pub fn search_index_damaged(&self) -> bool {
        ["fts_docs", "fts_private"].iter().any(|t| {
            let check = format!("INSERT INTO {t}({t}) VALUES('integrity-check')");
            match self.conn.execute(&check, []) {
                Ok(_) => false,
                Err(e) => !matches!(
                    e.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
                ),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::db::open_profile_db;

    #[test]
    fn clean_db_passes_and_fk_violation_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_profile_db(&dir.path().join("p.db")).unwrap();
        let r = db.integrity_check().unwrap();
        assert!(r.ok, "{r:?}");
        db.conn.execute_batch("PRAGMA foreign_keys=OFF; INSERT INTO units (id, course_id, number, title) VALUES ('u','ghost',1,'x'); PRAGMA foreign_keys=ON;").unwrap();
        let r = db.integrity_check().unwrap();
        assert!(!r.ok);
        assert_eq!(r.foreign_keys.len(), 1);
    }
    /// The window's connection has looked at the index before the library's worker added to it.
    #[test]
    fn an_index_added_to_by_another_connection_is_not_called_damaged() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.db");
        let window = open_profile_db(&path).unwrap();
        let worker = open_profile_db(&path).unwrap();
        let add = |n: i64| {
            worker
                .conn
                .execute(
                    "INSERT INTO fts_docs(rowid, name, body) VALUES (?1, 'Practice Set', 'moles and mass')",
                    [n],
                )
                .unwrap();
        };
        add(1);
        assert!(window.integrity_check().unwrap().ok);
        for n in 2..40 {
            add(n);
        }
        let r = window.integrity_check().unwrap();
        assert!(r.ok, "{r:?}");

        // Real damage is still told apart, by both.
        worker
            .conn
            .execute_batch("DELETE FROM fts_docs_data WHERE id > 10")
            .unwrap();
        assert!(window.search_index_damaged());
        assert!(!window.integrity_check().unwrap().ok);
    }

    #[test]
    fn a_busy_database_is_not_a_damaged_index() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.db");
        let window = open_profile_db(&path).unwrap();
        let worker = open_profile_db(&path).unwrap();
        window
            .conn
            .execute_batch("PRAGMA busy_timeout = 1")
            .unwrap();
        worker.conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        assert!(!window.search_index_damaged());
    }
}
