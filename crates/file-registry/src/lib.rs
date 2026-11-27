//! Per-profile registry (ADR-0004, ADR-0008). Each profile is its own SQLite file; nothing in this
//! crate can reach another profile's database.
pub mod db;
pub mod integrity;
pub mod library;
pub mod paths;
pub mod routing;
pub mod seed;
pub mod time;

pub use db::{open_profile_db, Migration, ProfileDb, RegistryError, PROFILE_MIGRATIONS};
pub use integrity::IntegrityReport;
pub use library::{Entry, EntryKind, Library, LibraryError, Properties};
pub use routing::{route, Layout, Placement, Route};
