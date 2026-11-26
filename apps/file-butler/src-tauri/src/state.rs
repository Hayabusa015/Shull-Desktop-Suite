use classify::RulePack;
use settings::{AppStore, OpenProfile};
use std::path::PathBuf;

/// Everything the commands touch. Exactly one profile is open at a time; the commands only ever
/// reach profile data through `active` (ADR-0008, acceptance test 14).
pub struct AppState {
    pub store: AppStore,
    pub pack: RulePack,
    pub data_dir: PathBuf,
    pub active: Option<OpenProfile>,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Result<Self, String> {
        let store = AppStore::open(&data_dir).map_err(|e| e.to_string())?;
        let pack = RulePack::embedded();
        let mut s = AppState { store, pack, data_dir, active: None };
        if let Some(id) = s.store.active_profile_id().map_err(|e| e.to_string())? {
            s.activate(&id)?;
        }
        Ok(s)
    }

    pub fn activate(&mut self, id: &str) -> Result<(), String> {
        // Drop the old profile first so its database is closed before another is opened.
        self.active = None;
        let p = self.store.open_profile(id, &self.pack).map_err(|e| e.to_string())?;
        self.store.set_active(id).map_err(|e| e.to_string())?;
        self.active = Some(p);
        Ok(())
    }

    pub fn active(&self) -> Result<&OpenProfile, String> {
        self.active.as_ref().ok_or_else(|| "No profile is open. Create one in Settings.".to_string())
    }
}
