use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum RegistryError {
    #[error("database error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("migration {version} ({name}) was edited after it was applied: recorded checksum {recorded}, file checksum {actual}")]
    MigrationEdited {
        version: i64,
        name: String,
        recorded: String,
        actual: String,
    },
    #[error("database schema version {found} is newer than this build understands ({known}); update File Butler")]
    SchemaTooNew { found: i64, known: i64 },
    #[error("{0}")]
    Other(String),
}

#[derive(Clone, Copy)]
pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

impl Migration {
    pub const fn clone_static(&self) -> Migration {
        Migration {
            version: self.version,
            name: self.name,
            sql: self.sql,
        }
    }
}

pub const PROFILE_MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "0001_profile_schema",
        sql: include_str!("../migrations/0001_profile_schema.sql"),
    },
    Migration {
        version: 2,
        name: "0002_ingest",
        sql: include_str!("../migrations/0002_ingest.sql"),
    },
    Migration {
        version: 3,
        name: "0003_resources",
        sql: include_str!("../migrations/0003_resources.sql"),
    },
    Migration {
        version: 4,
        name: "0004_backup",
        sql: include_str!("../migrations/0004_backup.sql"),
    },
    Migration {
        version: 5,
        name: "0005_search",
        sql: include_str!("../migrations/0005_search.sql"),
    },
    Migration {
        version: 6,
        name: "0006_generation_jobs",
        sql: include_str!("../migrations/0006_generation_jobs.sql"),
    },
    Migration {
        version: 7,
        name: "0007_filing",
        sql: include_str!("../migrations/0007_filing.sql"),
    },
    Migration {
        version: 8,
        name: "0008_file_requests",
        sql: include_str!("../migrations/0008_file_requests.sql"),
    },
    Migration {
        version: 9,
        name: "0009_sync_locations",
        sql: include_str!("../migrations/0009_sync_locations.sql"),
    },
];

fn checksum(sql: &str) -> String {
    hex::encode(Sha256::digest(sql.replace("\r\n", "\n").as_bytes()))
}

/// The window, the engine, the library check and the backup write to the same file, each over its own
/// connection. One that finds another writing asks again every few milliseconds, for half a minute at
/// most. SQLite's own waiting asks ten times a second and gives up after 5 seconds, so a part that
/// writes a lot (the first look at a large library) could keep a save out until it failed.
fn wait_for_turn(asked: i32) -> bool {
    std::thread::sleep(std::time::Duration::from_millis(5));
    asked < 6000
}

/// Open (creating if needed) a SQLite file with File Butler's pragmas and apply pending migrations.
pub fn open_with_migrations(
    path: &Path,
    migrations: &[Migration],
) -> Result<Connection, RegistryError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            RegistryError::Other(format!("cannot create {}: {e}", parent.display()))
        })?;
    }
    let mut conn = Connection::open(path)?;
    conn.busy_handler(Some(wait_for_turn))?;
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;",
    )?;
    migrate(&mut conn, migrations)?;
    // Every transaction takes the write lock before it reads anything, and so waits its turn. One that
    // reads first is refused at once ("database is locked") when another connection wrote in between.
    conn.set_transaction_behavior(rusqlite::TransactionBehavior::Immediate);
    Ok(conn)
}

pub fn migrate(conn: &mut Connection, migrations: &[Migration]) -> Result<(), RegistryError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
           version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)",
    )?;
    let known = migrations.iter().map(|m| m.version).max().unwrap_or(0);
    // Allow ordinary opens to share a read lock. Serialize upgrades before
    // checking which migrations another process has already committed.
    let current: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |r| r.get(0),
    )?;
    let behavior = if current < known {
        rusqlite::TransactionBehavior::Immediate
    } else {
        rusqlite::TransactionBehavior::Deferred
    };
    let tx = conn.transaction_with_behavior(behavior)?;
    let found: i64 = tx.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    if found > known {
        return Err(RegistryError::SchemaTooNew { found, known });
    }
    for m in migrations {
        let recorded: Option<String> = tx
            .query_row(
                "SELECT checksum FROM schema_migrations WHERE version = ?1",
                [m.version],
                |r| r.get(0),
            )
            .optional()?;
        let actual = checksum(m.sql);
        match recorded {
            Some(rec) if rec != actual => {
                return Err(RegistryError::MigrationEdited {
                    version: m.version,
                    name: m.name.into(),
                    recorded: rec,
                    actual,
                });
            }
            Some(_) => {}
            None => {
                tx.execute_batch(m.sql)?;
                tx.execute(
                    "INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?1, ?2, ?3, ?4)",
                    params![m.version, m.name, actual, crate::time::now_rfc3339()],
                )?;
            }
        }
    }
    tx.commit()?;
    Ok(())
}

/// One profile's database. Holding a `ProfileDb` is the only way to read a profile's registry.
pub struct ProfileDb {
    pub conn: Connection,
    pub path: PathBuf,
}

pub fn open_profile_db(path: &Path) -> Result<ProfileDb, RegistryError> {
    Ok(ProfileDb {
        conn: open_with_migrations(path, PROFILE_MIGRATIONS)?,
        path: path.to_path_buf(),
    })
}

impl ProfileDb {
    pub fn schema_version(&self) -> Result<i64, RegistryError> {
        Ok(self.conn.query_row(
            "SELECT COALESCE(MAX(version),0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )?)
    }

    pub fn log_activity(
        &self,
        kind: &str,
        summary: &str,
        subject: Option<&str>,
    ) -> Result<(), RegistryError> {
        self.conn.execute(
            "INSERT INTO activity_events (id, at, kind, subject_id, summary) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![ulid::Ulid::new().to_string(), crate::time::now_rfc3339(), kind, subject, summary],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_schema_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.db");
        let db = open_profile_db(&p).unwrap();
        assert_eq!(db.schema_version().unwrap(), 9);
        let fk: i64 = db
            .conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);
        drop(db);
        let db = open_profile_db(&p).unwrap();
        assert_eq!(db.schema_version().unwrap(), 9);
        let n: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 9);
    }

    #[test]
    fn edited_migration_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.db");
        drop(open_profile_db(&p).unwrap());
        let edited = [
            Migration {
                version: 1,
                name: "0001_profile_schema",
                sql: "CREATE TABLE x(y);",
            },
            PROFILE_MIGRATIONS[1].clone_static(),
            PROFILE_MIGRATIONS[2].clone_static(),
            PROFILE_MIGRATIONS[3].clone_static(),
            PROFILE_MIGRATIONS[4].clone_static(),
            PROFILE_MIGRATIONS[5].clone_static(),
            PROFILE_MIGRATIONS[6].clone_static(),
            PROFILE_MIGRATIONS[7].clone_static(),
            PROFILE_MIGRATIONS[8].clone_static(),
        ];
        let err = open_with_migrations(&p, &edited).unwrap_err();
        assert!(
            matches!(err, RegistryError::MigrationEdited { version: 1, .. }),
            "{err}"
        );
    }

    #[test]
    fn failed_upgrade_rolls_back_schema_and_ledger_together() {
        let mut db = Connection::open_in_memory().unwrap();
        let migrations = [
            Migration { version: 1, name: "first", sql: "CREATE TABLE example(id INTEGER);" },
            Migration { version: 2, name: "broken", sql: "INSERT INTO missing VALUES (1);" },
        ];
        assert!(migrate(&mut db, &migrations).is_err());
        let applied: i64 = db.query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(applied, 0);
        migrate(&mut db, &migrations[..1]).unwrap();
        let count: i64 = db.query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1);
        let rows: i64 = db.query_row("SELECT COUNT(*) FROM example", [], |r| r.get(0)).unwrap();
        assert_eq!(rows, 0);
    }

    /// The window, the engine, the library check and the backup each have their own connection.
    #[test]
    fn a_change_that_reads_first_waits_its_turn() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.db");
        let db = open_profile_db(&p).unwrap();
        let add = "INSERT INTO profile_settings (key, value_json) VALUES (?1,'1')";
        let tx = db.conn.unchecked_transaction().unwrap();
        tx.query_row("SELECT COUNT(*) FROM profile_settings", [], |r| r.get::<_, i64>(0))
            .unwrap();
        let other = std::thread::spawn(move || {
            open_profile_db(&p).unwrap().conn.execute(add, ["theirs"]).map(|_| ())
        });
        std::thread::sleep(std::time::Duration::from_millis(300));
        tx.execute(add, ["mine"]).unwrap();
        tx.commit().unwrap();
        other.join().unwrap().unwrap();
    }

    /// The first look at a large library leaves only moments in between: a save gets in at one of them.
    #[test]
    fn a_save_gets_its_turn_while_another_part_keeps_writing() {
        use std::time::{Duration, Instant};
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.db");
        let db = open_profile_db(&p).unwrap();
        let (started, going) = std::sync::mpsc::channel();
        let other = std::thread::spawn(move || {
            let db = open_profile_db(&p).unwrap();
            loop {
                let tx = db.conn.unchecked_transaction().unwrap();
                if started.send(()).is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(340));
                tx.commit().unwrap();
                std::thread::sleep(Duration::from_millis(10));
            }
        });
        going.recv().unwrap();
        let at = Instant::now();
        db.log_activity("test", "a save", None).unwrap();
        assert!(at.elapsed() < Duration::from_millis(1400), "{:?}", at.elapsed());
        drop(going);
        other.join().unwrap();
    }

    #[test]
    fn newer_schema_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.db");
        let db = open_profile_db(&p).unwrap();
        db.conn
            .execute(
                "INSERT INTO schema_migrations VALUES (99,'future','x','now')",
                [],
            )
            .unwrap();
        drop(db);
        assert!(matches!(
            open_profile_db(&p),
            Err(RegistryError::SchemaTooNew { found: 99, .. })
        ));
    }

    #[test]
    fn foreign_keys_are_enforced() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_profile_db(&dir.path().join("p.db")).unwrap();
        let r = db.conn.execute(
            "INSERT INTO units (id, course_id, number, title) VALUES ('u','missing',1,'x')",
            [],
        );
        assert!(r.is_err());
    }
}

#[cfg(test)]
mod fts_probe {
    #[test]
    fn fts5_with_contentless_delete_is_available() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE VIRTUAL TABLE t USING fts5(a, content='', contentless_delete=1); INSERT INTO t(rowid,a) VALUES (1,'hello world'); DELETE FROM t WHERE rowid=1;").unwrap();
        let v: String = c
            .query_row("select sqlite_version()", [], |r| r.get(0))
            .unwrap();
        eprintln!("sqlite {v}");
    }
}
