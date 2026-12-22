use classify::RulePack;
use ingest::{Engine, EngineSetup, Notify};
use settings::{AppStore, OpenProfile, ProfileKind};
use std::collections::HashMap;
use std::path::PathBuf;

/// Settings key for the WorkWork clone folder Matt chose. Unset: `Documents\Shull\WorkWork` if it's
/// a clone (ADR-0023 Part 2).
pub const CLONE_KEY: &str = "workwork.clone";

/// Everything the commands touch. Exactly one profile is open for the UI at a time; the commands only
/// reach profile data through `active` (ADR-0008, acceptance test 14). Background ingest engines run
/// for every profile that watches folders, each on its own connection, and never serve the UI.
pub struct AppState {
    // Only reserved paths cross worker boundaries. No inactive database handles.
    links: HashMap<String, PathBuf>,
    destinations: HashMap<String, PathBuf>,
    watches: HashMap<String, Vec<PathBuf>>,
    /// Each teaching profile's Content Factory outbox (also in `watches`), for the setup check.
    outboxes: HashMap<String, PathBuf>,
    pub store: AppStore,
    /// The rules in use: live from the WorkWork clone, or built in (`pack.origin` says which).
    pub pack: RulePack,
    /// Fingerprint of the clone's rule files and commit when `pack` was loaded.
    pub rules_fingerprint: Option<String>,
    pub data_dir: PathBuf,
    pub active: Option<OpenProfile>,
    /// The last Find & Import plan, waiting for the user to confirm it.
    pub import_plan: Option<ingest::import_wizard::ImportPlan>,
    engines: HashMap<String, Engine>,
    backups: HashMap<String, crate::backup_worker::BackupWorker>,
    notify: Notify,
}

impl AppState {
    pub fn new(data_dir: PathBuf, notify: Notify) -> Result<Self, String> {
        let store = AppStore::open(&data_dir).map_err(|e| e.to_string())?;
        let dir = clone_dir(&store);
        let rules_fingerprint = dir.as_deref().and_then(live_rules::fingerprint);
        let pack = live_rules::load(dir.as_deref());
        let mut s = AppState {
            store,
            pack,
            rules_fingerprint,
            data_dir,
            active: None,
            import_plan: None,
            links: HashMap::new(),
            destinations: HashMap::new(),
            watches: HashMap::new(),
            outboxes: HashMap::new(),
            engines: HashMap::new(),
            backups: HashMap::new(),
            notify,
        };
        for p in s.store.list_profiles().map_err(|e| e.to_string())? {
            s.locate_drive(&p)?;
        }
        if let Some(id) = s.store.active_profile_id().map_err(|e| e.to_string())? {
            s.activate(&id)?;
        }
        s.reseed();
        let ids = s.store.profile_ids().map_err(|e| e.to_string())?;
        for id in &ids {
            s.restart_backup(id);
        }
        for id in &ids {
            s.restart_engine(id);
        }
        Ok(s)
    }

    /// A library in Google Drive whose folder isn't where it was: Drive for Desktop can come up under
    /// another drive letter. When SHULL Science is found elsewhere on this PC, follow it. Returns
    /// whether it did.
    fn locate_drive(&self, p: &settings::ProfileSummary) -> Result<bool, String> {
        if !p.in_drive || std::path::Path::new(&p.root_path).is_dir() {
            return Ok(false);
        }
        let Some(found) = ingest::jobs::filing::detect_shull_science(&self.pack) else {
            return Ok(false);
        };
        self.store
            .drive_folder_is_at(&p.id, &found)
            .map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// `locate_drive` for a library already in use: it's opened again where it is now.
    pub fn follow_drive(&mut self, id: &str) -> Result<bool, String> {
        let all = self.store.list_profiles().map_err(|e| e.to_string())?;
        let Some(p) = all.iter().find(|p| p.id == id) else {
            return Ok(false);
        };
        if !self.locate_drive(p)? {
            return Ok(false);
        }
        if p.active {
            self.activate(id)?;
        }
        self.restart_backup(id);
        self.restart_engine(id);
        Ok(true)
    }

    /// Put newly loaded rules into use: every teaching profile's course list is brought up to date
    /// and every background worker restarts with them.
    pub fn apply_rules(&mut self, pack: RulePack, fingerprint: Option<String>) {
        self.pack = pack;
        self.rules_fingerprint = fingerprint;
        self.reseed();
        for id in self.store.profile_ids().unwrap_or_default() {
            self.restart_engine(&id);
            self.restart_backup(&id);
        }
    }

    /// Load the rules again from the clone now (Settings: Reload rules, or a new clone folder).
    pub fn reload_rules(&mut self) {
        let dir = clone_dir(&self.store);
        let fp = dir.as_deref().and_then(live_rules::fingerprint);
        let pack = live_rules::load(dir.as_deref());
        self.apply_rules(pack, fp);
    }

    /// Courses, units and short titles in each teaching profile follow the rules in use.
    fn reseed(&mut self) {
        for id in self.store.profile_ids().unwrap_or_default() {
            if let Ok(mut p) = self.store.open_profile(&id, &self.pack) {
                if p.kind == ProfileKind::Teaching {
                    let _ = p.db.seed_from_rule_pack(&self.pack);
                }
            }
        }
    }

    pub fn activate(&mut self, id: &str) -> Result<(), String> {
        // Drop the old profile first so its database is closed before another is opened.
        self.active = None;
        self.import_plan = None;
        let p = self
            .store
            .open_profile(id, &self.pack)
            .map_err(|e| e.to_string())?;
        self.store.set_active(id).map_err(|e| e.to_string())?;
        self.active = Some(p);
        Ok(())
    }

    pub fn active(&self) -> Result<&OpenProfile, String> {
        self.active
            .as_ref()
            .ok_or_else(|| "No profile is open. Create one in Settings.".to_string())
    }

    /// The open library again, on a connection of its own, for a slow command (comparing documents with
    /// SHULL Science, or copying them there) that must not hold up the app. Always the open library:
    /// a command can't name another one.
    pub fn active_apart(&self) -> Result<OpenProfile, String> {
        self.store
            .open_profile(&self.active()?.id, &self.pack)
            .map_err(|e| e.to_string())
    }

    /// (Re)start the background watcher for one profile from its current watched folders. A profile
    /// with no enabled folders has no engine. The engine gets its own database connection.
    pub fn restart_engine(&mut self, profile_id: &str) {
        self.engines.remove(profile_id); // Drop stops and joins the old thread first
        let Ok(p) = self.store.open_profile(profile_id, &self.pack) else {
            return;
        };
        let mut folders = ingest::watched::list(&p.db).unwrap_or_default();
        self.outboxes.remove(profile_id);
        if p.kind == ProfileKind::Teaching {
            if let Some(outbox) = self.outbox_folder(profile_id, &p) {
                self.outboxes
                    .insert(profile_id.into(), PathBuf::from(&outbox.path));
                folders.push(outbox);
            }
        }
        self.watches.insert(
            profile_id.into(),
            folders.iter().map(|f| PathBuf::from(&f.path)).collect(),
        );
        if !folders.iter().any(|f| f.enabled) {
            return;
        }
        let thresholds = ingest::watched::thresholds(&p.db);
        let pack = (p.kind == ProfileKind::Teaching).then(|| self.pack.clone());
        let setup = EngineSetup {
            profile_id: profile_id.to_string(),
            db: p.db,
            library: p.library,
            pack,
            thresholds,
            folders,
        };
        self.engines.insert(
            profile_id.to_string(),
            ingest::start(setup, self.notify.clone()),
        );
    }

    /// (Re)start the library worker for one profile: it keeps the registry and the search index up
    /// to date, and runs backups when a destination is set. It gets its own database connection and
    /// never serves the UI.
    pub fn restart_backup(&mut self, profile_id: &str) {
        self.backups.remove(profile_id); // Drop stops and joins the old thread first
        let Ok(p) = self.store.open_profile(profile_id, &self.pack) else {
            return;
        };
        let pack = (p.kind == ProfileKind::Teaching).then(|| self.pack.clone());
        self.links.remove(profile_id);
        if let Some(link) = ingest::sync::link(&p.db) {
            self.links.insert(profile_id.into(), link.folder);
        }
        self.destinations.remove(profile_id);
        if let Ok(Some(dest)) = ingest::backup::destination(&p.db) {
            if dest.kind == "drive-desktop" {
                self.destinations
                    .insert(profile_id.into(), PathBuf::from(dest.location));
            }
        }
        let oauth = crate::backup_worker::oauth_client(&self.store);
        let w = crate::backup_worker::start(
            profile_id.to_string(),
            p.db,
            p.library,
            pack,
            oauth,
            self.notify.clone(),
        );
        self.backups.insert(profile_id.to_string(), w);
    }

    /// The Content Factory outbox, watched like a watched folder (ADR-0022 §4). A teaching profile
    /// with none set takes `Documents\Shull\Content Factory Outbox` once it exists, unless another
    /// profile already watches it.
    fn outbox_folder(
        &self,
        profile_id: &str,
        p: &OpenProfile,
    ) -> Option<ingest::pipeline::WatchedFolder> {
        let (path, enabled) = match ingest::jobs::outbox(&p.db) {
            Some(o) => o,
            None => {
                let d = ingest::jobs::default_outbox().filter(|d| d.is_dir())?;
                self.outside_links(&d).ok()?;
                self.store.claim_watch(&d, profile_id).ok()?;
                let s = d.to_string_lossy().to_string();
                ingest::jobs::set_outbox(&p.db, Some(&s)).ok()?;
                (s, true)
            }
        };
        Some(ingest::pipeline::WatchedFolder {
            id: "content-factory-outbox".into(),
            path,
            kind: ingest::jobs::OUTBOX_KIND.into(),
            enabled,
            recursive: true,
            stability_ms: 2000,
            course_hint: None,
        })
    }

    pub fn outside_links(&self, dir: &std::path::Path) -> Result<(), String> {
        if self
            .links
            .values()
            .any(|l| file_registry::paths::overlaps(dir, l))
        {
            return Err("Choose a folder separate from the Home and school sync folder.".into());
        }
        Ok(())
    }

    /// The folders a profile has reserved (Home and school folder, Drive for Desktop backup folder,
    /// Content Factory outbox), as the background workers last read them. Paths only: no profile data.
    pub fn reserved(&self, profile_id: &str) -> crate::setup_health::Reserved {
        crate::setup_health::Reserved {
            link: self.links.get(profile_id).cloned(),
            backup: self.destinations.get(profile_id).cloned(),
            outbox: self.outboxes.get(profile_id).cloned(),
        }
    }

    pub fn check_link_folder(&self, dir: &std::path::Path) -> Result<(), String> {
        self.outside_links(dir)?;
        let roots = self.store.library_roots().map_err(|e| e.to_string())?;
        let paths = roots
            .iter()
            .map(|(_, path)| path)
            .chain(self.watches.values().flatten())
            .chain(self.destinations.values());
        for path in paths {
            if file_registry::paths::overlaps(dir, path) {
                return Err(
                    "Choose a separate sync folder outside libraries, backups and watched folders."
                        .into(),
                );
            }
        }
        Ok(())
    }

    /// A library came off the list: drop what its workers reserved and hand the workers back, so the
    /// caller can stop them after letting go of the state lock (stopping one waits for its thread,
    /// which may itself be waiting on the main thread). Once stopped, nothing reads or writes in its
    /// folder any more.
    pub fn forget_profile(&mut self, profile_id: &str) -> impl Send + 'static {
        self.links.remove(profile_id);
        self.destinations.remove(profile_id);
        self.watches.remove(profile_id);
        self.outboxes.remove(profile_id);
        (
            self.engines.remove(profile_id),
            self.backups.remove(profile_id),
        )
    }

    /// The Content Factory outbox this profile watches, when no other library watches it too.
    pub fn sole_outbox(&self, profile_id: &str) -> Option<PathBuf> {
        let o = self.outboxes.get(profile_id)?;
        let shared = self
            .outboxes
            .iter()
            .any(|(id, other)| id != profile_id && file_registry::paths::overlaps(o, other));
        (!shared).then(|| o.clone())
    }

    pub fn stop_backup(&mut self, profile_id: &str) {
        self.backups.remove(profile_id);
    }

    pub fn poke_backup(&self, profile_id: &str) {
        if let Some(w) = self.backups.get(profile_id) {
            w.poke();
        }
    }

    pub fn watching(&self, profile_id: &str) -> bool {
        self.engines.contains_key(profile_id)
    }
}

/// The WorkWork clone to read rules from: the folder chosen in Settings, else the usual place.
pub fn clone_dir(store: &AppStore) -> Option<PathBuf> {
    match store.get(CLONE_KEY).ok().flatten() {
        Some(serde_json::Value::String(p)) if !p.is_empty() => Some(PathBuf::from(p)),
        _ => live_rules::default_clone_dir(),
    }
}
