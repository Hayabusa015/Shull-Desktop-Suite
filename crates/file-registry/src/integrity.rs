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
}
