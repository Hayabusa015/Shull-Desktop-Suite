//! File ingestion (Phase 2, ADR-0006): watched folders, stability, hashing, classification and
//! journaled moves into the library. No AI and no network (acceptance test 18).
pub mod backup;
pub mod drive_save;
pub mod one_home;
pub mod diagnostics;
pub mod docprops;
pub mod duplicates;
pub mod engine;
pub mod filters;
pub mod import_wizard;
pub mod inbox_groups;
pub mod jobs;
pub mod index;
pub mod library_ops;
pub mod pipeline;
pub mod preview;
pub mod rename;
pub mod renumber;
pub mod resources;
pub mod rules;
pub mod search;
pub mod summary;
pub mod sync;
pub mod txn;
pub mod watched;

pub use engine::{start, start_after, Engine, EngineEvent, EngineSetup, Notify};
pub use pipeline::{
    file_item, ignore_item, inbox, preview, process, Ctx, FileTarget, InboxItem, Outcome, Proposal,
    WatchedFolder,
};

#[cfg(test)]
mod in_drive_tests;
