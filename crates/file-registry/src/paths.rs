//! Path identity on Windows and elsewhere.
//!
//! Windows makes naive path comparison wrong in three ways, all of which matter for "is this folder
//! inside that library?" checks:
//! - `std::fs::canonicalize` returns verbatim paths (`\\?\C:\...`) that never prefix-match ordinary ones;
//! - the same folder can be spelled with an 8.3 short name (`C:\Users\RUNNER~1\...`) or its long name;
//! - names compare case-insensitively.
//!
//! `canonical` strips the verbatim prefix where it is safe (via `dunce`). `identity` also works for a
//! path that doesn't exist yet, by canonicalising its nearest existing ancestor, and folds case on
//! Windows. Use `identity` only for comparison; store and display `canonical`.

use std::io;
use std::path::{Path, PathBuf};

/// Canonical form for storing and showing: symlinks and short names resolved, no `\\?\` prefix.
pub fn canonical(p: &Path) -> io::Result<PathBuf> {
    dunce::canonicalize(p)
}

/// Comparable identity of a path, existing or not.
pub fn identity(p: &Path) -> PathBuf {
    let mut existing = p.to_path_buf();
    let mut rest: Vec<std::ffi::OsString> = Vec::new();
    let base = loop {
        if let Ok(c) = dunce::canonicalize(&existing) {
            break c;
        }
        match (
            existing.file_name().map(|n| n.to_os_string()),
            existing.parent(),
        ) {
            (Some(name), Some(parent)) => {
                rest.push(name);
                existing = parent.to_path_buf();
            }
            _ => break p.to_path_buf(),
        }
    };
    let mut full = base;
    for part in rest.into_iter().rev() {
        full.push(part);
    }
    fold_case(full)
}

#[cfg(windows)]
fn fold_case(p: PathBuf) -> PathBuf {
    PathBuf::from(p.to_string_lossy().to_lowercase())
}
#[cfg(not(windows))]
fn fold_case(p: PathBuf) -> PathBuf {
    p
}

/// True for a cloud placeholder: a file that is listed locally but whose contents live online
/// (Google Drive "stream" files, OneDrive "online-only" files). Reading one makes Windows download
/// it, so scans that only need to look must skip it. Always false outside Windows.
pub fn is_online_only(md: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
        const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x40000;
        const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x400000;
        md.file_attributes()
            & (FILE_ATTRIBUTE_OFFLINE
                | FILE_ATTRIBUTE_RECALL_ON_OPEN
                | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS)
            != 0
    }
    #[cfg(not(windows))]
    {
        let _ = md;
        false
    }
}

/// True when `a` and `b` are the same folder or one contains the other.
pub fn overlaps(a: &Path, b: &Path) -> bool {
    let (a, b) = (identity(a), identity(b));
    a.starts_with(&b) || b.starts_with(&a)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlap_works_for_paths_that_do_not_exist_yet() {
        let d = tempfile::tempdir().unwrap();
        let lib = d.path().join("Lib");
        std::fs::create_dir_all(&lib).unwrap();
        let stored = canonical(&lib).unwrap();
        assert!(
            !stored.to_string_lossy().starts_with(r"\\?\"),
            "no verbatim prefix: {}",
            stored.display()
        );
        // The raw temp path (may be an 8.3 or symlinked spelling) vs. the canonical stored root.
        assert!(overlaps(
            &d.path().join("Lib").join("Inbox").join("deeper"),
            &stored
        ));
        assert!(overlaps(&stored, d.path()));
        assert!(!overlaps(&d.path().join("Other"), &stored));
        assert!(
            !overlaps(&d.path().join("Lib2"), &stored),
            "a sibling with a shared prefix is not inside"
        );
    }

    #[cfg(windows)]
    #[test]
    fn case_is_ignored_on_windows() {
        let d = tempfile::tempdir().unwrap();
        let lib = canonical(d.path()).unwrap();
        let upper = PathBuf::from(lib.to_string_lossy().to_uppercase());
        assert!(overlaps(&upper.join("X"), &lib));
    }
}
