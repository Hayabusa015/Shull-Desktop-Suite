//! Backup providers (ADR-0005, ADR-0017).
//!
//! This crate holds the provider interface and **Provider A**, which writes into a Google Drive for
//! Desktop folder. It has no network code. The Drive API provider (Provider B) lives in `drive-api`,
//! the only crate in the workspace allowed to make HTTP requests (acceptance test 18).
//!
//! Binding decisions:
//! - One provider controls a destination; claims are exclusive. No provider is ever both source and
//!   target, so no synchronisation loop is possible.
//! - Backups go to File Butler's own destination, never into WorkWork's `SHULL Science/` library
//!   (Phase 0, Q1). `check_destination_name` refuses it by name.
//! - An upload is never reported as done unless verified. A sync folder can only say "written".

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderKind {
    DriveDesktop,
    DriveApi,
}

impl ProviderKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ProviderKind::DriveDesktop => "drive-desktop",
            ProviderKind::DriveApi => "drive-api",
        }
    }
}

/// What a provider is asked to store: one revision of one resource file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupJob {
    pub id: String,
    pub resource_id: String,
    pub resource_file_id: String,
    pub revision_id: String,
    pub variant_id: String,
    pub profile_id: String,
    /// Library-relative path of the file (how it is laid out at a folder destination).
    pub library_path: String,
    pub sha256: String,
    pub md5: String,
    pub size: u64,
    /// Persisted before the first byte so an interrupted upload resumes instead of restarting.
    pub resumable_session: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum PutOutcome {
    /// Written and verified remotely (Drive's md5Checksum matched).
    Confirmed { remote_id: String },
    /// Written into a local sync folder; arrival in the cloud can't be verified by this provider.
    WrittenLocalOnly { remote_id: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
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

#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    #[error("this backup folder already belongs to another profile or computer setup")]
    AlreadyClaimed,
    #[error("{0}")]
    NotAllowed(String),
    #[error("sign-in to Google Drive is needed")]
    AuthRequired,
    #[error("Google Drive asked to slow down; retrying in {0} s")]
    RateLimited(u64),
    #[error("offline: {0}")]
    Offline(String),
    #[error("the backup copy is missing")]
    Missing,
    #[error("{0}")]
    Other(String),
}

impl From<io::Error> for ProviderError {
    fn from(e: io::Error) -> Self {
        ProviderError::Other(e.to_string())
    }
}

/// Called with a resumable session as soon as it exists, before any bytes are sent.
pub type SaveSession<'a> = &'a dyn Fn(&str);

pub trait BackupProvider: Send + Sync {
    fn kind(&self) -> ProviderKind;
    /// A human description of where backups go ("G:\My Drive\Shull File Butler\Teaching").
    fn describe(&self) -> String;
    /// Store `src` as this job's revision. Idempotent per (resource_file_id, revision_id): a retry
    /// after a lost response must not create a second remote file.
    fn put(
        &self,
        job: &BackupJob,
        src: &Path,
        existing: Option<&RemoteMapping>,
        save_session: SaveSession,
    ) -> Result<PutOutcome, ProviderError>;
    fn verify(
        &self,
        mapping: &RemoteMapping,
        sha256: &str,
        md5: &str,
    ) -> Result<Verification, ProviderError>;
    /// Write a resource's manifest (identity, variants, revision chain). Returns its remote id.
    fn put_manifest(
        &self,
        resource_id: &str,
        json: &[u8],
        existing: Option<&str>,
    ) -> Result<String, ProviderError>;
    /// Every manifest at the destination, as raw JSON.
    fn list_manifests(&self) -> Result<Vec<Vec<u8>>, ProviderError>;
    /// Download a backed-up file to `to` (restore and second-computer refresh).
    fn fetch(&self, remote_id: &str, to: &Path) -> Result<(), ProviderError>;
}

// ------------------------------------------------------------------------------------------------
// The manifest (ADR-0005 §Restore): everything needed to rebuild a resource's identity and history.

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: u32,
    pub profile_id: String,
    pub resource: ManifestResource,
    pub variants: Vec<ManifestVariant>,
    pub files: Vec<ManifestFile>,
    pub written_at: String,
    pub device_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestResource {
    pub id: String,
    pub title: String,
    pub ident_key: Option<String>,
    pub doc_type: Option<String>,
    pub scope: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestVariant {
    pub id: String,
    pub is_key: bool,
    pub version_letter: String,
    pub differentiation: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFile {
    pub id: String,
    pub variant_id: String,
    pub format_role: String,
    pub extension: String,
    pub path: String,
    pub head_revision_id: Option<String>,
    /// Where the current revision is at the destination.
    pub remote_id: Option<String>,
    /// Oldest first.
    pub revisions: Vec<ManifestRevision>,
    /// How many times the file has moved or been renamed, counted across linked PCs (sync). The
    /// copy with the higher number has the newer location. Left out while 0, so older manifests and
    /// older File Butler versions read the same.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub location_seq: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestRevision {
    pub id: String,
    pub parent: Option<String>,
    pub sha256: String,
    pub size: i64,
    pub observed_at: String,
    pub doc_modified_at: Option<String>,
    pub provenance: String,
    pub device_id: String,
    pub file_name: Option<String>,
}

pub const MANIFEST_FORMAT: u32 = 1;

// ------------------------------------------------------------------------------------------------
// Destination rules

/// Refuses WorkWork's canonical library and anything named like it (Phase 0, Q1).
pub fn check_destination_name(location: &str) -> Result<(), ProviderError> {
    let norm = location.replace('\\', "/").to_lowercase();
    if norm.split('/').any(|c| c.trim() == "shull science") {
        return Err(ProviderError::NotAllowed(
            "Backups never go into \"SHULL Science\": that's WorkWork's library. File Butler uses its own \"Shull File Butler\" folder.".into(),
        ));
    }
    Ok(())
}

/// The folder name File Butler uses inside Drive for a profile.
pub fn destination_folder_name(profile_name: &str) -> String {
    let clean: String = profile_name
        .chars()
        .map(|c| {
            if r#"<>:"/\|?*"#.contains(c) || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect();
    format!("Shull File Butler/{}", clean.trim())
}

pub fn sha256_of(p: &Path) -> io::Result<String> {
    let mut f = fs::File::open(p)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

pub fn md5_of(p: &Path) -> io::Result<String> {
    use md5::Digest as _;
    let mut f = fs::File::open(p)?;
    let mut h = md5::Md5::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

// ------------------------------------------------------------------------------------------------
// Provider A: a Google Drive for Desktop folder

pub const CLAIM_FILE: &str = ".butler-destination.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClaimRecord {
    pub profile_id: String,
    pub provider: ProviderKind,
    pub token: String,
    pub claimed_at: String,
}

/// Writes organised current files to `<root>/files/<library path>` and manifests to
/// `<root>/.butler/manifest/<resource>.json`. Drive for Desktop uploads them; this provider can only
/// say "written to the sync folder", never "in the cloud".
pub struct DesktopFolder {
    pub root: PathBuf,
}

impl DesktopFolder {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        DesktopFolder { root: root.into() }
    }

    /// Claim the folder for one profile. A folder claimed by another profile or provider is refused.
    pub fn claim(
        &self,
        profile_id: &str,
        token: &str,
        now: &str,
    ) -> Result<ClaimRecord, ProviderError> {
        check_destination_name(&self.root.to_string_lossy())?;
        fs::create_dir_all(&self.root)?;
        let p = self.root.join(CLAIM_FILE);
        if let Ok(text) = fs::read_to_string(&p) {
            if let Ok(c) = serde_json::from_str::<ClaimRecord>(&text) {
                if c.profile_id == profile_id && c.provider == ProviderKind::DriveDesktop {
                    return Ok(c);
                }
                return Err(ProviderError::AlreadyClaimed);
            }
        }
        let c = ClaimRecord {
            profile_id: profile_id.into(),
            provider: ProviderKind::DriveDesktop,
            token: token.into(),
            claimed_at: now.into(),
        };
        fs::write(&p, serde_json::to_vec_pretty(&c).unwrap())?;
        Ok(c)
    }

    fn rel_to_abs(&self, remote_id: &str) -> Result<PathBuf, ProviderError> {
        if remote_id.split('/').any(|c| c == ".." || c.is_empty())
            || remote_id.starts_with('/')
            || remote_id.contains('\\')
            || remote_id.contains(':')
        {
            return Err(ProviderError::Other(format!(
                "unsafe backup path {remote_id}"
            )));
        }
        Ok(self.root.join(remote_id))
    }

    fn write_verified(&self, src: &Path, dst: &Path, sha: &str) -> Result<(), ProviderError> {
        if let Some(d) = dst.parent() {
            fs::create_dir_all(d)?;
        }
        let mut tmp = dst.as_os_str().to_os_string();
        tmp.push(".butler-tmp");
        let tmp = PathBuf::from(tmp);
        fs::copy(src, &tmp)?;
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&tmp)?
            .sync_all()?;
        if sha256_of(&tmp)? != sha {
            let _ = fs::remove_file(&tmp);
            return Err(ProviderError::Other(
                "the copy in the backup folder didn't match; it will be retried".into(),
            ));
        }
        fs::rename(&tmp, dst)?;
        Ok(())
    }
}

/// Likely Google Drive for Desktop "My Drive" folders on this computer, best first.
pub fn detect_drive_roots() -> Vec<PathBuf> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        for letter in b'D'..=b'Z' {
            let p = PathBuf::from(format!("{}:\\My Drive", letter as char));
            if p.is_dir() {
                out.push(p);
            }
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let home = PathBuf::from(home);
        for c in ["Google Drive/My Drive", "My Drive", "Google Drive"] {
            let p = home.join(c);
            if p.is_dir() {
                out.push(p);
            }
        }
    }
    out.dedup();
    out
}

impl BackupProvider for DesktopFolder {
    fn kind(&self) -> ProviderKind {
        ProviderKind::DriveDesktop
    }
    fn describe(&self) -> String {
        self.root.display().to_string()
    }

    fn put(
        &self,
        job: &BackupJob,
        src: &Path,
        existing: Option<&RemoteMapping>,
        _save: SaveSession,
    ) -> Result<PutOutcome, ProviderError> {
        let remote_id = format!("files/{}", job.library_path);
        let dst = self.rel_to_abs(&remote_id)?;
        // The file moved in the library since its last backup: move the backup copy too, so the
        // backup mirrors the library instead of collecting stale copies.
        if let Some(m) = existing.filter(|m| m.remote_id != remote_id) {
            if let Ok(old) = self.rel_to_abs(&m.remote_id) {
                if old.exists() && !dst.exists() {
                    if let Some(d) = dst.parent() {
                        fs::create_dir_all(d)?;
                    }
                    let _ = fs::rename(&old, &dst);
                }
            }
        }
        if dst.exists() && sha256_of(&dst).map(|h| h == job.sha256).unwrap_or(false) {
            return Ok(PutOutcome::WrittenLocalOnly { remote_id });
        }
        self.write_verified(src, &dst, &job.sha256)?;
        Ok(PutOutcome::WrittenLocalOnly { remote_id })
    }

    fn verify(
        &self,
        mapping: &RemoteMapping,
        sha256: &str,
        _md5: &str,
    ) -> Result<Verification, ProviderError> {
        let p = self.rel_to_abs(&mapping.remote_id)?;
        if !p.exists() {
            return Ok(Verification::Missing);
        }
        Ok(if sha256_of(&p)? == sha256 {
            Verification::LocalOnly
        } else {
            Verification::Mismatch
        })
    }

    fn put_manifest(
        &self,
        resource_id: &str,
        json: &[u8],
        _existing: Option<&str>,
    ) -> Result<String, ProviderError> {
        let rid = format!(".butler/manifest/{resource_id}.json");
        let p = self.rel_to_abs(&rid)?;
        if let Some(d) = p.parent() {
            fs::create_dir_all(d)?;
        }
        let tmp = p.with_extension("json.butler-tmp");
        fs::write(&tmp, json)?;
        fs::rename(&tmp, &p)?;
        Ok(rid)
    }

    fn list_manifests(&self) -> Result<Vec<Vec<u8>>, ProviderError> {
        let dir = self.root.join(".butler/manifest");
        let mut out = Vec::new();
        let Ok(rd) = fs::read_dir(&dir) else {
            return Ok(out);
        };
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().map(|x| x == "json").unwrap_or(false) {
                out.push(fs::read(&p)?);
            }
        }
        Ok(out)
    }

    fn fetch(&self, remote_id: &str, to: &Path) -> Result<(), ProviderError> {
        let p = self.rel_to_abs(remote_id)?;
        if !p.exists() {
            return Err(ProviderError::Missing);
        }
        if let Some(d) = to.parent() {
            fs::create_dir_all(d)?;
        }
        fs::copy(&p, to)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(path: &str, src: &Path) -> BackupJob {
        BackupJob {
            id: "j".into(),
            resource_id: "R".into(),
            resource_file_id: "F".into(),
            revision_id: "V1".into(),
            variant_id: "VA".into(),
            profile_id: "P".into(),
            library_path: path.into(),
            sha256: sha256_of(src).unwrap(),
            md5: md5_of(src).unwrap(),
            size: fs::metadata(src).unwrap().len(),
            resumable_session: None,
        }
    }

    #[test]
    fn refuses_shull_science_and_foreign_claims() {
        assert!(check_destination_name("G:\\My Drive\\SHULL Science\\Butler").is_err());
        assert!(check_destination_name("G:\\My Drive\\Shull File Butler\\Teaching").is_ok());
        let d = tempfile::tempdir().unwrap();
        let f = DesktopFolder::new(d.path().join("Shull File Butler/Teaching"));
        let c = f.claim("P1", "tok", "now").unwrap();
        assert_eq!(
            f.claim("P1", "other", "later").unwrap(),
            c,
            "re-claiming by its owner is fine"
        );
        assert!(matches!(
            f.claim("P2", "x", "now"),
            Err(ProviderError::AlreadyClaimed)
        ));
        assert_eq!(
            destination_folder_name("Teaching: 2026"),
            "Shull File Butler/Teaching  2026"
        );
    }

    #[test]
    fn mirrors_files_follows_moves_and_round_trips_manifests() {
        let d = tempfile::tempdir().unwrap();
        let f = DesktopFolder::new(d.path().join("dest"));
        let src = d.path().join("a.pdf");
        fs::write(&src, b"v1").unwrap();
        let j = job("Physics/1.3 Lab.pdf", &src);
        let out = f.put(&j, &src, None, &|_| {}).unwrap();
        assert_eq!(
            out,
            PutOutcome::WrittenLocalOnly {
                remote_id: "files/Physics/1.3 Lab.pdf".into()
            }
        );
        let m = RemoteMapping {
            resource_file_id: "F".into(),
            remote_id: "files/Physics/1.3 Lab.pdf".into(),
        };
        assert_eq!(
            f.verify(&m, &j.sha256, &j.md5).unwrap(),
            Verification::LocalOnly
        );
        // Moved in the library: the backup copy moves (no stale duplicate).
        let j2 = job("Physics/Unit 1/1.3 Lab.pdf", &src);
        f.put(&j2, &src, Some(&m), &|_| {}).unwrap();
        assert!(!d.path().join("dest/files/Physics/1.3 Lab.pdf").exists());
        assert!(d
            .path()
            .join("dest/files/Physics/Unit 1/1.3 Lab.pdf")
            .exists());
        // Manifests.
        f.put_manifest("R", b"{\"a\":1}", None).unwrap();
        assert_eq!(f.list_manifests().unwrap(), vec![b"{\"a\":1}".to_vec()]);
        let back = d.path().join("restored.pdf");
        f.fetch("files/Physics/Unit 1/1.3 Lab.pdf", &back).unwrap();
        assert_eq!(fs::read(back).unwrap(), b"v1");
        assert!(f.fetch("../escape", &d.path().join("x")).is_err());
    }
}
