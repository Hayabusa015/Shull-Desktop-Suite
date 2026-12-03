use classify::RulePack;
use ingest::{Engine, EngineSetup, Notify};
use settings::{AppStore, OpenProfile, ProfileKind};
use std::collections::HashMap;
use std::path::PathBuf;

/// Everything the commands touch. Exactly one profile is open for the UI at a time; the commands only
/// reach profile data through `active` (ADR-0008, acceptance test 14). Background ingest engines run
/// for every profile that watches folders, each on its own connection, and never serve the UI.
pub struct AppState {
    pub store: AppStore,
    pub pack: RulePack,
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
        let pack = RulePack::embedded();
        let mut s = AppState {
            store,
            pack,
            data_dir,
            active: None,
            import_plan: None,
            engines: HashMap::new(),
            backups: HashMap::new(),
            notify,
        };
        if let Some(id) = s.store.active_profile_id().map_err(|e| e.to_string())? {
            s.activate(&id)?;
        }
        for id in s.store.profile_ids().map_err(|e| e.to_string())? {
            s.restart_engine(&id);
            s.restart_backup(&id);
        }
        Ok(s)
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

    /// (Re)start the background watcher for one profile from its current watched folders. A profile
    /// with no enabled folders has no engine. The engine gets its own database connection.
    pub fn restart_engine(&mut self, profile_id: &str) {
        self.engines.remove(profile_id); // Drop stops and joins the old thread first
        let Ok(p) = self.store.open_profile(profile_id, &self.pack) else {
            return;
        };
        let folders = ingest::watched::list(&p.db).unwrap_or_default();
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

    pub fn poke_backup(&self, profile_id: &str) {
        if let Some(w) = self.backups.get(profile_id) {
            w.poke();
        }
    }

    pub fn watching(&self, profile_id: &str) -> bool {
        self.engines.contains_key(profile_id)
    }
}
