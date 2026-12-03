//! Seed a teaching profile from the WorkWork rule pack. Courses, units, sections and categories are
//! copied from the pack - which is itself generated from WorkWork - and never typed in here.
use crate::db::{ProfileDb, RegistryError};
use classify::RulePack;
use rusqlite::{params, OptionalExtension};

/// Category for images (standards/NAMING.md §3: images are not course documents).
pub const IMAGE_CATEGORY: &str = "Image";

impl ProfileDb {
    pub fn seed_from_rule_pack(&mut self, pack: &RulePack) -> Result<(), RegistryError> {
        let tx = self.conn.transaction()?;
        let now = crate::time::now_rfc3339();
        let already: Option<String> = tx
            .query_row(
                "SELECT id FROM rule_pack WHERE commit_sha = ?1",
                [&pack.commit],
                |r| r.get(0),
            )
            .optional()?;
        if already.is_none() {
            tx.execute(
                "INSERT INTO rule_pack (id, source_repo, commit_sha, generated_at, loaded_at, payload_json) VALUES (?1,?2,?3,?4,?5,?6)",
                params![ulid::Ulid::new().to_string(), pack.source, pack.commit, pack.committed_at, now, serde_json::to_string(pack).unwrap()],
            )?;
        }
        for c in pack.courses.values() {
            tx.execute(
                "INSERT INTO courses (id, slug, name, code) VALUES (?1,?2,?3,?4)
                 ON CONFLICT(slug) DO UPDATE SET name=excluded.name, code=excluded.code",
                params![ulid::Ulid::new().to_string(), c.slug, c.name, c.code],
            )?;
            let course_id: String =
                tx.query_row("SELECT id FROM courses WHERE slug=?1", [&c.slug], |r| {
                    r.get(0)
                })?;
            for u in &c.units {
                tx.execute(
                    "INSERT INTO units (id, course_id, number, title, short_title) VALUES (?1,?2,?3,?4,?5)
                     ON CONFLICT(course_id, number) DO UPDATE SET title=excluded.title, short_title=excluded.short_title",
                    params![ulid::Ulid::new().to_string(), course_id, u.number, u.title, u.short],
                )?;
                let unit_id: String = tx.query_row(
                    "SELECT id FROM units WHERE course_id=?1 AND number=?2",
                    params![course_id, u.number],
                    |r| r.get(0),
                )?;
                for s in &u.sections {
                    tx.execute(
                        "INSERT INTO sections (id, unit_id, code, title, short_title) VALUES (?1,?2,?3,?4,?5)
                         ON CONFLICT(unit_id, code) DO UPDATE SET title=excluded.title, short_title=excluded.short_title",
                        params![ulid::Ulid::new().to_string(), unit_id, s.code, s.title, s.short],
                    )?;
                }
            }
        }
        // Teaching categories are exactly the WorkWork NAMING types (Phase 0 Q5), plus Image (NAMING §3).
        for (i, t) in pack.types.iter().enumerate() {
            tx.execute(
                "INSERT INTO categories (id, name, naming_type, sort) VALUES (?1,?2,?3,?4)
                 ON CONFLICT(name) DO UPDATE SET naming_type=excluded.naming_type, sort=excluded.sort",
                params![ulid::Ulid::new().to_string(), t.replace('_', " "), t, i as i64],
            )?;
        }
        tx.execute(
            "INSERT INTO categories (id, name, naming_type, sort) VALUES (?1,?2,NULL,?3) ON CONFLICT(name) DO NOTHING",
            params![ulid::Ulid::new().to_string(), IMAGE_CATEGORY, pack.types.len() as i64],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Free categories for a personal profile (ADR-0008). User-editable later.
    pub fn seed_personal_categories(&mut self, names: &[&str]) -> Result<(), RegistryError> {
        let tx = self.conn.transaction()?;
        for (i, n) in names.iter().enumerate() {
            tx.execute(
                "INSERT INTO categories (id, name, naming_type, sort) VALUES (?1,?2,NULL,?3) ON CONFLICT(name) DO NOTHING",
                params![ulid::Ulid::new().to_string(), n, i as i64],
            )?;
        }
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::db::open_profile_db;
    use classify::RulePack;

    #[test]
    fn seeds_exactly_the_pack_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = open_profile_db(&dir.path().join("t.db")).unwrap();
        let pack = RulePack::embedded();
        db.seed_from_rule_pack(&pack).unwrap();
        db.seed_from_rule_pack(&pack).unwrap();
        let count = |sql: &str| -> i64 { db.conn.query_row(sql, [], |r| r.get(0)).unwrap() };
        let want_sections: usize = pack
            .courses
            .values()
            .map(|c| c.units.iter().map(|u| u.sections.len()).sum::<usize>())
            .sum();
        assert_eq!(count("SELECT COUNT(*) FROM courses"), 3);
        assert_eq!(
            count("SELECT COUNT(*) FROM sections") as usize,
            want_sections
        );
        assert_eq!(count("SELECT COUNT(*) FROM rule_pack"), 1);
        assert_eq!(
            count("SELECT COUNT(*) FROM categories") as usize,
            pack.types.len() + 1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM categories WHERE name='Unit Packet'"),
            0
        );
        assert!(db.integrity_check().unwrap().ok);
    }
}
