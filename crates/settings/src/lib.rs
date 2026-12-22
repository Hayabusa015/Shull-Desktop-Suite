//! The app-level store (`app.db`). It knows *which* profiles exist and where their files are. It
//! holds no resource data: each profile's registry is its own database (ADR-0008).

use classify::RulePack;
use file_registry::db::{open_with_migrations, Migration};
use file_registry::{open_profile_db, Library, ProfileDb, RegistryError};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use ts_rs::TS;

pub const APP_MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "0001_app_schema",
        sql: "CREATE TABLE profiles (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
            kind TEXT NOT NULL CHECK (kind IN ('teaching','personal')),
            db_path TEXT NOT NULL UNIQUE,
            root_path TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL);
          CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
          CREATE TABLE devices (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, first_seen TEXT NOT NULL,
            clock_skew_ms INTEGER, is_this_device INTEGER NOT NULL DEFAULT 0);",
    },
    // A folder may be watched by one profile only (ADR-0008); the claim lives above the profiles.
    Migration {
        version: 2,
        name: "0002_watch_claims",
        sql: "CREATE TABLE watch_claims (
            path TEXT PRIMARY KEY,
            profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
            claimed_at TEXT NOT NULL);",
    },
    // A library that is a folder in Google Drive keeps File Butler's own files in this folder on the
    // PC (ADR-0029). NULL: the library is on this PC and holds them itself.
    Migration {
        version: 3,
        name: "0003_library_in_drive",
        sql: "ALTER TABLE profiles ADD COLUMN own_path TEXT;",
    },
];

/// Personal profile starter categories (user-editable).
pub const PERSONAL_CATEGORIES: &[&str] = &[
    "Family",
    "Coaching",
    "Software Projects",
    "Gaming",
    "Images",
    "Miscellaneous",
];

#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    #[error(transparent)]
    Registry(#[from] RegistryError),
    #[error("database error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("{0}")]
    Invalid(String),
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum ProfileKind {
    Teaching,
    Personal,
}

impl ProfileKind {
    fn as_str(self) -> &'static str {
        match self {
            ProfileKind::Teaching => "teaching",
            ProfileKind::Personal => "personal",
        }
    }
    fn parse(s: &str) -> Self {
        if s == "teaching" {
            ProfileKind::Teaching
        } else {
            ProfileKind::Personal
        }
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSummary {
    pub id: String,
    pub name: String,
    pub kind: ProfileKind,
    pub root_path: String,
    /// The library is a folder in Google Drive, the same one on every PC (ADR-0029).
    pub in_drive: bool,
    /// The folder on this PC with File Butler's own files, for a library in Google Drive.
    pub own_path: Option<String>,
    pub active: bool,
}

pub struct AppStore {
    conn: Connection,
    data_dir: PathBuf,
}

impl AppStore {
    /// `data_dir` is the per-user app data folder (e.g. %APPDATA%\org.shull.filebutler).
    pub fn open(data_dir: &Path) -> Result<Self, SettingsError> {
        let conn = open_with_migrations(&data_dir.join("app.db"), APP_MIGRATIONS)?;
        let store = AppStore {
            conn,
            data_dir: data_dir.to_path_buf(),
        };
        store.device_id()?;
        Ok(store)
    }

    /// This computer's stable id, created once (used to order revisions across home and work, ADR-0004).
    pub fn device_id(&self) -> Result<String, SettingsError> {
        if let Some(id) = self
            .conn
            .query_row("SELECT id FROM devices WHERE is_this_device=1", [], |r| {
                r.get(0)
            })
            .optional()?
        {
            return Ok(id);
        }
        let id = ulid::Ulid::new().to_string();
        let name = std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "This computer".into());
        self.conn.execute(
            "INSERT INTO devices (id, name, first_seen, is_this_device) VALUES (?1,?2,?3,1)",
            params![id, name, file_registry::time::now_rfc3339()],
        )?;
        Ok(id)
    }

    pub fn list_profiles(&self) -> Result<Vec<ProfileSummary>, SettingsError> {
        let active = self.active_profile_id()?;
        let mut st = self
            .conn
            .prepare("SELECT id, name, kind, root_path, own_path FROM profiles ORDER BY created_at")?;
        let rows = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, name, kind, root_path, own_path) = row?;
            out.push(ProfileSummary {
                active: active.as_deref() == Some(id.as_str()),
                id,
                name,
                kind: ProfileKind::parse(&kind),
                root_path,
                in_drive: own_path.is_some(),
                own_path,
            });
        }
        Ok(out)
    }

    /// Create a profile with its own database file and library root.
    /// A root may not equal, contain, or sit inside another profile's root (ADR-0008).
    pub fn create_profile(
        &self,
        name: &str,
        kind: ProfileKind,
        root: &Path,
        pack: Option<&RulePack>,
    ) -> Result<ProfileSummary, SettingsError> {
        std::fs::create_dir_all(root).map_err(|e| {
            SettingsError::Invalid(format!("cannot create {}: {e}", root.display()))
        })?;
        self.add_profile(name, kind, root, pack, false)
    }

    /// Create a teaching library that is the SHULL Science folder in Google Drive (ADR-0029). The
    /// folder must already be there; only this PC's app folder gets anything new.
    pub fn create_profile_in_drive(
        &self,
        name: &str,
        root: &Path,
        pack: &RulePack,
    ) -> Result<ProfileSummary, SettingsError> {
        self.add_profile(name, ProfileKind::Teaching, root, Some(pack), true)
    }

    fn add_profile(
        &self,
        name: &str,
        kind: ProfileKind,
        root: &Path,
        pack: Option<&RulePack>,
        in_drive: bool,
    ) -> Result<ProfileSummary, SettingsError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(SettingsError::Invalid("a profile needs a name".into()));
        }
        let root = file_registry::paths::canonical(root)
            .map_err(|e| SettingsError::Invalid(e.to_string()))?;
        for p in self.list_profiles()? {
            let other = PathBuf::from(&p.root_path);
            if file_registry::paths::overlaps(&root, &other) {
                return Err(SettingsError::Invalid(format!(
                    "{} overlaps the library of profile \"{}\" ({}). Profiles keep separate folders.",
                    root.display(),
                    p.name,
                    other.display()
                )));
            }
            if p.name.eq_ignore_ascii_case(name) {
                return Err(SettingsError::Invalid(format!(
                    "a profile named \"{name}\" already exists"
                )));
            }
        }
        let id = ulid::Ulid::new().to_string();
        let own = in_drive.then(|| self.data_dir.join("libraries").join(&id));
        let db_path = self
            .data_dir
            .join("profiles")
            .join(format!("profile-{id}.db"));
        let mut db = open_profile_db(&db_path)?;
        match kind {
            ProfileKind::Teaching => db.seed_from_rule_pack(pack.ok_or_else(|| {
                SettingsError::Invalid("a teaching profile needs the WorkWork rule pack".into())
            })?)?,
            ProfileKind::Personal => db.seed_personal_categories(PERSONAL_CATEGORIES)?,
        }
        db.log_activity(
            "profile.created",
            &format!("Profile \"{name}\" created"),
            Some(&id),
        )?;
        self.conn.execute(
            "INSERT INTO profiles (id, name, kind, db_path, root_path, created_at, own_path) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![id, name, kind.as_str(), db_path.to_string_lossy(), root.to_string_lossy(), file_registry::time::now_rfc3339(), own.map(|o| o.to_string_lossy().to_string())],
        )?;
        if self.active_profile_id()?.is_none() {
            self.set_active(&id)?;
        }
        Ok(self
            .list_profiles()?
            .into_iter()
            .find(|p| p.id == id)
            .expect("just inserted"))
    }

    pub fn active_profile_id(&self) -> Result<Option<String>, SettingsError> {
        let v: Option<String> = self
            .conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key='activeProfile'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        Ok(v.and_then(|j| serde_json::from_str(&j).ok()))
    }

    pub fn set_active(&self, id: &str) -> Result<(), SettingsError> {
        let exists: bool = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM profiles WHERE id=?1)",
            [id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(SettingsError::Invalid(format!("no profile {id}")));
        }
        self.set("activeProfile", &serde_json::json!(id))
    }

    pub fn set(&self, key: &str, value: &serde_json::Value) -> Result<(), SettingsError> {
        self.conn.execute(
            "INSERT INTO app_settings (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
            params![key, value.to_string()],
        )?;
        Ok(())
    }

    pub fn get(&self, key: &str) -> Result<Option<serde_json::Value>, SettingsError> {
        let v: Option<String> = self
            .conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key=?1",
                [key],
                |r| r.get(0),
            )
            .optional()?;
        Ok(v.and_then(|j| serde_json::from_str(&j).ok()))
    }

    /// Open one profile: its database and its library. This is the only way the app reaches a
    /// profile's data, and the app holds exactly one open profile at a time.
    pub fn open_profile(&self, id: &str, pack: &RulePack) -> Result<OpenProfile, SettingsError> {
        type Row = (String, String, String, String, Option<String>);
        let (name, kind, db_path, root, own): Row = self
            .conn
            .query_row(
                "SELECT name, kind, db_path, root_path, own_path FROM profiles WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?
            .ok_or_else(|| SettingsError::Invalid(format!("no profile {id}")))?;
        let kind = ProfileKind::parse(&kind);
        let db = open_profile_db(Path::new(&db_path))?;
        let mut library = match own {
            Some(own) => Library::in_drive(&root, own),
            None => Library::new(&root),
        }
        .map_err(|e| SettingsError::Invalid(e.to_string()))?;
        if kind == ProfileKind::Teaching {
            library = library.with_courses(
                pack.courses
                    .values()
                    .map(|c| (c.name.clone(), c.slug.clone())),
            );
        }
        Ok(OpenProfile {
            id: id.to_string(),
            name,
            kind,
            db,
            library,
        })
    }
}

impl AppStore {
    /// Library roots of every profile (a watched folder may not overlap any of them), and the folder
    /// on this PC a library in Google Drive keeps its own files in.
    pub fn library_roots(&self) -> Result<Vec<(String, PathBuf)>, SettingsError> {
        Ok(self
            .list_profiles()?
            .into_iter()
            .flat_map(|p| {
                let own = p.own_path.map(|o| (p.name.clone(), PathBuf::from(o)));
                std::iter::once((p.name, PathBuf::from(p.root_path))).chain(own)
            })
            .collect())
    }

    /// From now on this library is `root`, a folder in Google Drive (ADR-0029). The folder it was
    /// stays on this PC untouched, with the earlier versions File Butler kept in it. Another entry
    /// on the list for the same Drive folder is taken off (only the entry: nothing on disk changes).
    pub fn move_to_drive(&self, id: &str, root: &Path) -> Result<Vec<ProfileSummary>, SettingsError> {
        let root = file_registry::paths::canonical(root)
            .map_err(|e| SettingsError::Invalid(e.to_string()))?;
        let all = self.list_profiles()?;
        let p = all
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| SettingsError::Invalid(format!("no profile {id}")))?;
        let (same, over): (Vec<_>, Vec<_>) = all
            .iter()
            .filter(|o| {
                o.id != id && file_registry::paths::overlaps(&root, Path::new(&o.root_path))
            })
            .partition(|o| {
                file_registry::paths::identity(&root)
                    == file_registry::paths::identity(Path::new(&o.root_path))
            });
        if let Some(o) = over.first() {
            return Err(SettingsError::Invalid(format!(
                "The \"{}\" library is a folder inside SHULL Science ({}). Take it off the list in Settings first; its files stay where they are.",
                o.name, o.root_path
            )));
        }
        let own = match &p.own_path {
            Some(o) => o.clone(),
            // It was this Drive folder already: File Butler's own files go to this PC from now on.
            None if file_registry::paths::identity(&root)
                == file_registry::paths::identity(Path::new(&p.root_path)) =>
            {
                let o = self.data_dir.join("libraries").join(id);
                o.to_string_lossy().to_string()
            }
            None => p.root_path.clone(),
        };
        let tx = self.conn.unchecked_transaction()?;
        for o in &same {
            tx.execute("DELETE FROM watch_claims WHERE profile_id=?1", [&o.id])?;
            tx.execute("DELETE FROM profiles WHERE id=?1", [&o.id])?;
        }
        tx.execute(
            "UPDATE profiles SET root_path=?1, own_path=?2 WHERE id=?3",
            params![root.to_string_lossy(), own, id],
        )?;
        tx.commit()?;
        Ok(same.into_iter().cloned().collect())
    }

    /// Google Drive gave the same folder another path (a new drive letter): follow it.
    pub fn drive_folder_is_at(&self, id: &str, root: &Path) -> Result<(), SettingsError> {
        self.conn.execute(
            "UPDATE profiles SET root_path=?1 WHERE id=?2 AND own_path IS NOT NULL",
            params![root.to_string_lossy(), id],
        )?;
        Ok(())
    }

    /// Claim a folder for one profile's watcher. Refused if it equals, contains or sits inside a folder
    /// another profile watches (ADR-0008: one owner per folder) or any profile's library.
    pub fn claim_watch(&self, path: &Path, profile_id: &str) -> Result<(), SettingsError> {
        for (name, root) in self.library_roots()? {
            if file_registry::paths::overlaps(path, &root) {
                return Err(SettingsError::Invalid(format!(
                    "{} overlaps the \"{name}\" library ({}). Watch an incoming folder such as Downloads, not a library.",
                    path.display(),
                    root.display()
                )));
            }
        }
        let mut st = self.conn.prepare("SELECT w.path, w.profile_id, p.name FROM watch_claims w JOIN profiles p ON p.id = w.profile_id")?;
        let claims: Vec<(String, String, String)> = st
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        for (other, owner, name) in claims {
            let o = PathBuf::from(&other);
            if file_registry::paths::overlaps(path, &o) {
                let who = if owner == profile_id {
                    "this profile".to_string()
                } else {
                    format!("the \"{name}\" profile")
                };
                return Err(SettingsError::Invalid(format!(
                    "{} overlaps {other}, already watched by {who}.",
                    path.display()
                )));
            }
        }
        self.conn.execute(
            "INSERT INTO watch_claims (path, profile_id, claimed_at) VALUES (?1, ?2, ?3)",
            params![
                path.to_string_lossy(),
                profile_id,
                file_registry::time::now_rfc3339()
            ],
        )?;
        Ok(())
    }

    pub fn release_watch(&self, path: &str) -> Result<(), SettingsError> {
        self.conn
            .execute("DELETE FROM watch_claims WHERE path=?1", [path])?;
        Ok(())
    }

    /// Take a library off File Butler's list. Only the entry goes: the library folder, every file in
    /// it and the profile's own database file are left exactly where they are, so nothing on disk
    /// changes. The open library can't be removed (switch to another one first). Its watched-folder
    /// claims go with it, so another library may watch those folders.
    pub fn remove_profile(&self, id: &str) -> Result<ProfileSummary, SettingsError> {
        let p = self
            .list_profiles()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| {
                SettingsError::Invalid("That library isn't on the list any more.".into())
            })?;
        if p.active {
            return Err(SettingsError::Invalid(format!(
                "{} is the open library. Switch to another library first, then remove it.",
                p.name
            )));
        }
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM watch_claims WHERE profile_id=?1", [id])?;
        tx.execute("DELETE FROM profiles WHERE id=?1", [id])?;
        tx.commit()?;
        Ok(p)
    }

    pub fn profile_ids(&self) -> Result<Vec<String>, SettingsError> {
        Ok(self.list_profiles()?.into_iter().map(|p| p.id).collect())
    }
}

pub struct OpenProfile {
    pub id: String,
    pub name: String,
    pub kind: ProfileKind,
    pub db: ProfileDb,
    pub library: Library,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_library_moves_to_the_shull_science_folder_in_google_drive() {
        let (d, s, pack) = setup();
        let (old, drive) = (d.path().join("Teaching"), d.path().join("G/SHULL Science"));
        let t = s
            .create_profile("Teaching", ProfileKind::Teaching, &old, Some(&pack))
            .unwrap();
        std::fs::create_dir_all(&drive).unwrap();
        std::fs::write(old.join("a.pdf"), b"a").unwrap();
        let twin = s
            .create_profile("SHULL Science", ProfileKind::Teaching, &drive, Some(&pack))
            .unwrap();
        // The other entry for the same folder goes; nothing on disk does.
        let gone = s.move_to_drive(&t.id, &drive).unwrap();
        assert_eq!(gone.len(), 1);
        assert_eq!(gone[0].id, twin.id);
        assert!(old.join("a.pdf").is_file());
        let p = s.open_profile(&t.id, &pack).unwrap();
        assert!(p.library.is_in_drive() && p.library.reachable());
        assert!(p.library.root().ends_with("SHULL Science"));
        assert!(p.library.own_dir().starts_with(file_registry::paths::canonical(&old).unwrap()));
        // Neither folder may be watched for incoming files.
        assert!(s.claim_watch(&drive, &t.id).is_err());
        assert!(s.claim_watch(&old, &t.id).is_err());
        // Google Drive closed: the library still opens, and the Drive folder isn't made.
        std::fs::remove_dir_all(&drive).unwrap();
        let p = s.open_profile(&t.id, &pack).unwrap();
        assert!(!p.library.reachable() && !drive.exists());
        // Back under another drive letter.
        let h = d.path().join("H/SHULL Science");
        std::fs::create_dir_all(&h).unwrap();
        s.drive_folder_is_at(&t.id, &h).unwrap();
        assert!(s.open_profile(&t.id, &pack).unwrap().library.reachable());
    }

    #[test]
    fn a_library_set_up_on_shull_science_before_keeps_its_own_files_on_the_pc_from_now_on() {
        let (d, s, pack) = setup();
        let drive = d.path().join("G/SHULL Science");
        let t = s
            .create_profile("Teaching", ProfileKind::Teaching, &drive, Some(&pack))
            .unwrap();
        assert!(s.move_to_drive(&t.id, &drive).unwrap().is_empty());
        let p = s.open_profile(&t.id, &pack).unwrap();
        assert!(p.library.is_in_drive());
        assert!(!p.library.own_dir().starts_with(p.library.root()));
    }

    #[test]
    fn a_new_pc_opens_shull_science_and_makes_nothing_in_it() {
        let (d, s, pack) = setup();
        let drive = d.path().join("G/SHULL Science");
        assert!(s.create_profile_in_drive("Teaching", &drive, &pack).is_err());
        assert!(!drive.exists());
        std::fs::create_dir_all(&drive).unwrap();
        let t = s.create_profile_in_drive("Teaching", &drive, &pack).unwrap();
        assert!(t.in_drive && t.active);
        let p = s.open_profile(&t.id, &pack).unwrap();
        assert!(p.library.own_dir().starts_with(file_registry::paths::canonical(d.path()).unwrap()));
        assert_eq!(std::fs::read_dir(&drive).unwrap().count(), 0);
    }

    #[test]
    fn removing_a_library_drops_only_its_entry_and_never_the_open_one() {
        let (d, s, pack) = setup();
        let t = s
            .create_profile(
                "Teaching",
                ProfileKind::Teaching,
                &d.path().join("Teaching"),
                Some(&pack),
            )
            .unwrap();
        let g = s
            .create_profile(
                "SHULL Science (Google Drive)",
                ProfileKind::Teaching,
                &d.path().join("SHULL Science"),
                Some(&pack),
            )
            .unwrap();
        std::fs::write(
            d.path()
                .join("SHULL Science/C4.2 Slides - Ionic Bonding.pptx"),
            b"slides",
        )
        .unwrap();
        let downloads = d.path().join("Downloads");
        std::fs::create_dir_all(&downloads).unwrap();
        s.claim_watch(&downloads, &g.id).unwrap();
        let db_file: String = s
            .conn
            .query_row("SELECT db_path FROM profiles WHERE id=?1", [&g.id], |r| {
                r.get(0)
            })
            .unwrap();
        let listing = |p: &Path| {
            let mut v: Vec<_> = std::fs::read_dir(p)
                .unwrap()
                .map(|e| e.unwrap().file_name())
                .collect();
            v.sort();
            v
        };
        let before = listing(&d.path().join("SHULL Science"));

        // The open library stays.
        let e = s.remove_profile(&t.id).unwrap_err().to_string();
        assert!(e.contains("open library"), "{e}");
        assert_eq!(s.profile_ids().unwrap().len(), 2);

        let gone = s.remove_profile(&g.id).unwrap();
        assert_eq!(gone.name, "SHULL Science (Google Drive)");
        assert_eq!(s.profile_ids().unwrap(), vec![t.id.clone()]);
        assert!(s.active_profile_id().unwrap().as_deref() == Some(t.id.as_str()));
        // Nothing on disk changed: the folder, its files and the profile database are all still there.
        assert_eq!(listing(&d.path().join("SHULL Science")), before);
        assert_eq!(
            std::fs::read(
                d.path()
                    .join("SHULL Science/C4.2 Slides - Ionic Bonding.pptx")
            )
            .unwrap(),
            b"slides"
        );
        assert!(Path::new(&db_file).is_file());
        // Its watched folder is free for another library, and removing it twice says so plainly.
        s.claim_watch(&downloads, &t.id).unwrap();
        assert!(s
            .remove_profile(&g.id)
            .unwrap_err()
            .to_string()
            .contains("isn't on the list"));
    }

    fn setup() -> (tempfile::TempDir, AppStore, RulePack) {
        let d = tempfile::tempdir().unwrap();
        let s = AppStore::open(&d.path().join("data")).unwrap();
        (d, s, RulePack::embedded())
    }

    #[test]
    fn device_id_is_stable() {
        let d = tempfile::tempdir().unwrap();
        let a = AppStore::open(d.path()).unwrap().device_id().unwrap();
        let b = AppStore::open(d.path()).unwrap().device_id().unwrap();
        assert_eq!(a, b);
    }

    /// Acceptance test 14 (profile isolation), storage half.
    #[test]
    fn profiles_have_separate_databases_and_roots() {
        let (d, s, pack) = setup();
        let t = s
            .create_profile(
                "Teaching",
                ProfileKind::Teaching,
                &d.path().join("Teaching"),
                Some(&pack),
            )
            .unwrap();
        let p = s
            .create_profile(
                "Personal",
                ProfileKind::Personal,
                &d.path().join("Personal"),
                None,
            )
            .unwrap();
        assert!(t.active, "first profile becomes active");
        std::fs::write(d.path().join("Personal/family-photo.jpg"), b"x").unwrap();
        std::fs::write(d.path().join("Teaching/1.1 Slides.pptx"), b"y").unwrap();

        let tp = s.open_profile(&t.id, &pack).unwrap();
        let pp = s.open_profile(&p.id, &pack).unwrap();
        assert_ne!(tp.db.path, pp.db.path);
        let teaching_names: Vec<_> = tp
            .library
            .list_dir("")
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(teaching_names, ["1.1 Slides.pptx"]);
        assert!(tp.library.resolve("../Personal/family-photo.jpg").is_err());
        // Teaching registry carries the WorkWork categories; personal carries its own and no courses.
        let n = |db: &ProfileDb, sql: &str| -> i64 {
            db.conn.query_row(sql, [], |r| r.get(0)).unwrap()
        };
        assert_eq!(n(&tp.db, "SELECT COUNT(*) FROM courses"), 3);
        assert_eq!(n(&pp.db, "SELECT COUNT(*) FROM courses"), 0);
        assert_eq!(
            n(
                &pp.db,
                "SELECT COUNT(*) FROM categories WHERE name='Gaming'"
            ),
            1
        );
        assert_eq!(
            n(
                &tp.db,
                "SELECT COUNT(*) FROM categories WHERE name='Gaming'"
            ),
            0
        );
    }

    #[test]
    fn overlapping_roots_and_duplicate_names_are_refused() {
        let (d, s, pack) = setup();
        s.create_profile(
            "Teaching",
            ProfileKind::Teaching,
            &d.path().join("Lib"),
            Some(&pack),
        )
        .unwrap();
        assert!(s
            .create_profile(
                "Inside",
                ProfileKind::Personal,
                &d.path().join("Lib/Sub"),
                None
            )
            .is_err());
        assert!(s
            .create_profile("Outside", ProfileKind::Personal, d.path(), None)
            .is_err());
        assert!(s
            .create_profile(
                "teaching",
                ProfileKind::Personal,
                &d.path().join("Other"),
                None
            )
            .is_err());
        assert!(s
            .create_profile("NoPack", ProfileKind::Teaching, &d.path().join("T2"), None)
            .is_err());
    }

    #[test]
    fn a_folder_is_watched_by_one_profile_only_and_never_a_library() {
        let (d, s, pack) = setup();
        let t = s
            .create_profile("T", ProfileKind::Teaching, &d.path().join("T"), Some(&pack))
            .unwrap();
        let p = s
            .create_profile("P", ProfileKind::Personal, &d.path().join("P"), None)
            .unwrap();
        let dl = d.path().join("Downloads");
        std::fs::create_dir_all(dl.join("sub")).unwrap();
        s.claim_watch(&dl, &t.id).unwrap();
        assert!(
            s.claim_watch(&dl, &p.id).is_err(),
            "same folder, other profile"
        );
        assert!(
            s.claim_watch(&dl.join("sub"), &p.id).is_err(),
            "nested inside another profile's folder"
        );
        assert!(
            s.claim_watch(&d.path().join("T").join("Inbox"), &t.id)
                .is_err(),
            "inside a library"
        );
        s.release_watch(&dl.to_string_lossy()).unwrap();
        s.claim_watch(&dl, &p.id).unwrap();
    }

    #[test]
    fn switching_profiles() {
        let (d, s, pack) = setup();
        let a = s
            .create_profile("A", ProfileKind::Personal, &d.path().join("A"), None)
            .unwrap();
        let b = s
            .create_profile("B", ProfileKind::Teaching, &d.path().join("B"), Some(&pack))
            .unwrap();
        assert_eq!(
            s.active_profile_id().unwrap().as_deref(),
            Some(a.id.as_str())
        );
        s.set_active(&b.id).unwrap();
        assert_eq!(
            s.active_profile_id().unwrap().as_deref(),
            Some(b.id.as_str())
        );
        assert!(s.set_active("nope").is_err());
    }
}
