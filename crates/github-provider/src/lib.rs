//! Interface for Repo Command (a future Shull Desktop Suite app). **Not implemented**: File Butler
//! does not talk to GitHub. This exists so the suite's shared contracts are settled early (ADR-0009).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoRef {
    pub owner: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoStatus {
    pub repo: RepoRef,
    pub default_branch: String,
    pub local_path: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub dirty: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum GitHubError {
    #[error("authentication needed")]
    AuthRequired,
    #[error("{0}")]
    Other(String),
}

pub trait GitHubProvider: Send + Sync {
    fn list_repos(&self) -> Result<Vec<RepoRef>, GitHubError>;
    fn status(&self, repo: &RepoRef) -> Result<RepoStatus, GitHubError>;
}
