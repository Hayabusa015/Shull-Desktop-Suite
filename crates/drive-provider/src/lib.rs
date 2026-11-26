//! Backup provider interface (ADR-0005). **Interface only in Phase 1**; the Google Drive for
//! Desktop and Drive API implementations are Phase 4.
//!
//! Binding decisions already taken:
//! - One provider controls a destination; claims are exclusive. No provider is ever both source
//!   and target, so no synchronisation loop is possible.
//! - Teaching backups go to File Butler's own destination, never into WorkWork's canonical
//!   `SHULL Science/` library (Phase 0 Q1).
//! - The Drive API provider uses the `drive.file` scope, updates by file ID, never deletes and
//!   recreates, and never reports an upload as done unless verified.

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderKind {
    DriveDesktop,
    DriveApi,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Destination {
    pub id: String,
    /// A local folder for DriveDesktop, a Drive folder ID for DriveApi.
    pub location: String,
    pub allow_listed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claim {
    pub destination_id: String,
    pub provider: ProviderKind,
    pub profile_id: String,
    pub device_id: String,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupJob {
    pub id: String,
    pub resource_file_id: String,
    pub revision_id: String,
    pub sha256: String,
    pub md5: String,
    pub size: u64,
    /// Persisted before the first byte so an interrupted upload resumes instead of restarting.
    pub resumable_session: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum PutOutcome {
    /// Written and verified remotely (e.g. Drive md5Checksum matched).
    Confirmed { remote_id: String },
    /// Written to a local sync folder; cloud arrival cannot be verified by this provider.
    WrittenLocalOnly { path: String },
    /// Partially uploaded; resume with this session.
    Partial { session: String, bytes_confirmed: u64 },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Verification {
    Confirmed,
    LocalOnly,
    Mismatch,
    Missing,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteMapping {
    pub resource_file_id: String,
    pub remote_id: String,
}

/// One entry of the backup manifest used for restore and database-loss recovery.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestEntry {
    pub resource_id: String,
    pub resource_file_id: String,
    pub revision_id: String,
    pub sha256: String,
    pub remote_id: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    #[error("destination is already controlled by another provider or profile")]
    AlreadyClaimed,
    #[error("destination is not on this profile's allow-list")]
    NotAllowListed,
    #[error("authentication needed")]
    AuthRequired,
    #[error("rate limited; retry after {0} ms")]
    RateLimited(u64),
    #[error("offline")]
    Offline,
    #[error("{0}")]
    Other(String),
}

pub trait BackupProvider: Send + Sync {
    fn kind(&self) -> ProviderKind;
    fn claim_destination(&self, dest: &Destination, profile_id: &str, device_id: &str) -> Result<Claim, ProviderError>;
    /// Idempotent per (resource_file_id, revision_id).
    fn put(&self, job: &BackupJob, src: &Path, existing: Option<&RemoteMapping>) -> Result<PutOutcome, ProviderError>;
    fn verify(&self, mapping: &RemoteMapping, sha256: &str) -> Result<Verification, ProviderError>;
    fn list_manifest(&self) -> Result<Vec<ManifestEntry>, ProviderError>;
    fn fetch(&self, entry: &ManifestEntry, to: &Path) -> Result<(), ProviderError>;
}
