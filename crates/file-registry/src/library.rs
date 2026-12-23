//! Manual library operations on a profile's root folder (Phase 1).
//!
//! Every path the UI sends is *relative to the profile root* and is resolved here. Anything that
//! would leave the root (absolute paths, `..`, a symlink pointing outside) is refused, so a profile
//! cannot browse or change files outside its own library (ADR-0007, ADR-0008).
//! Removal is Recycle Bin only. Nothing here deletes permanently (ADR-0006 rule 7).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use ts_rs::TS;

/// Butler's own management folder inside a library root. Never listed.
pub const BUTLER_DIR: &str = ".butler";

#[derive(Debug, thiserror::Error)]
pub enum LibraryError {
    #[error("the path leaves the library: {0}")]
    OutsideRoot(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid name \"{name}\": {reason}")]
    InvalidName { name: String, reason: String },
    #[error("already exists: {0}")]
    Exists(String),
    #[error("Google Drive isn't open on this PC, so your SHULL Science folder can't be reached. Open Google Drive, then try again.")]
    DriveClosed,
    #[error("{0}")]
    Io(String),
}

impl From<std::io::Error> for LibraryError {
    fn from(e: std::io::Error) -> Self {
        LibraryError::Io(explain_io(&e))
    }
}

/// An I/O error in plain words for the cases a teacher can do something about. The lowest layer
/// does this, so the Windows error code is still there to read; every layer above shows the text.
pub fn explain_io(e: &std::io::Error) -> String {
    match e.raw_os_error() {
        // ENOSPC (Linux/macOS), ERROR_DISK_FULL and ERROR_HANDLE_DISK_FULL (Windows)
        Some(28) | Some(112) | Some(39) => "The disk is full. Nothing was moved or changed; free some space and Nest will try again.".into(),
        // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
        Some(32) | Some(33) => "Another program has the file open (often Word or a PDF reader). Close it and Nest will try again.".into(),
        // EACCES / ERROR_ACCESS_DENIED
        Some(13) | Some(5) => format!("Windows refused access ({e}). The file may be read-only or blocked by school settings."),
        _ => e.to_string(),
    }
}

#[derive(Debug, Clone, Copy, Serialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Folder,
    Document,
    Presentation,
    Spreadsheet,
    Pdf,
    Image,
    Text,
    Archive,
    Other,
}

pub fn kind_for(ext: &str) -> EntryKind {
    match ext.to_ascii_lowercase().as_str() {
        "doc" | "docx" | "odt" | "rtf" | "pages" => EntryKind::Document,
        "ppt" | "pptx" | "odp" | "key" => EntryKind::Presentation,
        "xls" | "xlsx" | "ods" | "csv" | "numbers" => EntryKind::Spreadsheet,
        "pdf" => EntryKind::Pdf,
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "heic" | "tif" | "tiff" => {
            EntryKind::Image
        }
        "txt" | "md" | "json" | "html" | "css" | "js" | "ts" | "py" => EntryKind::Text,
        "zip" | "7z" | "rar" | "tar" | "gz" => EntryKind::Archive,
        _ => EntryKind::Other,
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    /// Path relative to the library root, `/`-separated.
    pub path: String,
    pub kind: EntryKind,
    pub extension: String,
    #[ts(type = "number")]
    pub size: u64,
    /// Unix milliseconds.
    #[ts(type = "number | null")]
    pub modified: Option<i64>,
    /// Course slug when the entry sits under a course folder of a teaching library.
    pub course: Option<String>,
    pub has_children: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Properties {
    pub entry: Entry,
    pub absolute_path: String,
    #[ts(type = "number | null")]
    pub created: Option<i64>,
    pub read_only: bool,
    /// Only for files, computed on request.
    pub sha256: Option<String>,
    #[ts(type = "number")]
    pub item_count: u64,
}

#[derive(Debug, Clone)]
pub struct Library {
    root: PathBuf,
    /// The folder `.butler` is in: the library itself or, for a library in Google Drive, a folder on
    /// this PC.
    own: PathBuf,
    in_drive: bool,
    /// Lower-cased course folder name -> course slug (teaching profiles only).
    courses: Vec<(String, String)>,
}

impl Library {
    pub fn new(root: impl Into<PathBuf>) -> Result<Self, LibraryError> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        let root = crate::paths::canonical(&root)?;
        Ok(Library {
            own: root.clone(),
            root,
            in_drive: false,
            courses: Vec::new(),
        })
    }

    /// A library that is a folder in Google Drive, the same one on every PC (ADR-0029). `own` is a
    /// folder on this PC for what File Butler keeps for itself, so none of it goes into Drive. The
    /// Drive folder is never made here: when it isn't there, Google Drive isn't open, and the
    /// library opens anyway and says so (`reachable`).
    pub fn in_drive(root: impl Into<PathBuf>, own: impl Into<PathBuf>) -> Result<Self, LibraryError> {
        let (root, own) = (root.into(), own.into());
        fs::create_dir_all(&own)?;
        Ok(Library {
            root: if root.is_dir() {
                crate::paths::canonical(&root)?
            } else {
                root
            },
            own: crate::paths::canonical(&own)?,
            in_drive: true,
            courses: Vec::new(),
        })
    }

    /// Recognise `Chemistry/`, `Physics/`, `Geology/` (the WorkWork Drive tree's course level) as courses.
    pub fn with_courses(mut self, courses: impl IntoIterator<Item = (String, String)>) -> Self {
        self.courses = courses
            .into_iter()
            .map(|(name, slug)| (name.to_lowercase(), slug))
            .collect();
        self
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The library is a folder in Google Drive: Google keeps it the same on every PC, and keeps its
    /// own earlier versions of each file.
    pub fn is_in_drive(&self) -> bool {
        self.in_drive
    }

    /// Is this path among the documents? In Google Drive only the course folders hold them: the brand
    /// files and upload inbox beside them aren't documents, and nothing is kept loose at the top.
    pub fn holds_documents(&self, rel: &str) -> bool {
        let top = rel.trim_start_matches('/').split('/').next().unwrap_or("");
        !self.in_drive
            || self.courses.is_empty()
            || self.courses.iter().any(|(c, _)| c.eq_ignore_ascii_case(top))
    }

    /// The folders documents are looked for in: the whole library or, in Google Drive, only the
    /// course folders that are there.
    pub fn document_folders(&self) -> Vec<PathBuf> {
        if !self.in_drive || self.courses.is_empty() {
            return vec![self.root.clone()];
        }
        fs::read_dir(&self.root)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| {
                self.holds_documents(&e.file_name().to_string_lossy()) && e.path().is_dir()
            })
            .map(|e| e.path())
            .collect()
    }

    /// Whether the library folder can be reached now. Only a library in Google Drive can be out of
    /// reach: its documents are then unknown, not gone.
    pub fn reachable(&self) -> bool {
        !self.in_drive || self.root.is_dir()
    }

    /// The folder on this PC File Butler's own files are in: the library itself, or for one in Google
    /// Drive the folder beside it on this PC.
    pub fn on_this_pc(&self) -> &Path {
        &self.own
    }

    /// File Butler's own folder (`.butler`): earlier versions, previews, quarantine.
    pub fn own_dir(&self) -> PathBuf {
        self.own.join(BUTLER_DIR)
    }

    /// Where a stored path is: `.butler/…` in File Butler's own folder, anything else in the library.
    pub fn place(&self, rel: &str) -> PathBuf {
        self.base(rel).join(rel)
    }

    fn base(&self, rel: &str) -> &Path {
        if rel.split(['/', '\\']).next() == Some(BUTLER_DIR) {
            &self.own
        } else {
            &self.root
        }
    }

    /// Resolve a root-relative path, refusing anything that escapes the root.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf, LibraryError> {
        let rel = rel.replace('\\', "/");
        let p = Path::new(rel.trim_start_matches('/'));
        let base = self.base(rel.trim_start_matches('/'));
        if base == self.root && !self.reachable() {
            return Err(LibraryError::DriveClosed);
        }
        let mut out = base.to_path_buf();
        for c in p.components() {
            match c {
                Component::Normal(s) => out.push(s),
                Component::CurDir => {}
                _ => return Err(LibraryError::OutsideRoot(rel.clone())),
            }
        }
        // Symlinks / junctions: whatever exists must canonicalise inside the root.
        let mut probe = out.clone();
        while !probe.exists() {
            if !probe.pop() {
                break;
            }
        }
        if probe.exists() && !crate::paths::canonical(&probe)?.starts_with(self.real(base)) {
            return Err(LibraryError::OutsideRoot(rel));
        }
        Ok(out)
    }

    /// `base` as Windows spells it now. A Google Drive folder that wasn't there when the library
    /// opened couldn't be looked up then (a short name, a link), so it is once it's there.
    fn real(&self, base: &Path) -> PathBuf {
        if self.in_drive {
            if let Ok(c) = crate::paths::canonical(base) {
                return c;
            }
        }
        base.to_path_buf()
    }

    fn rel_of(&self, abs: &Path) -> String {
        abs.strip_prefix(&self.root)
            .unwrap_or(abs)
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    }

    fn course_of(&self, rel: &str) -> Option<String> {
        let first = rel.split('/').next()?.to_lowercase();
        self.courses
            .iter()
            .find(|(n, _)| *n == first)
            .map(|(_, s)| s.clone())
    }

    fn entry(&self, abs: &Path) -> Result<Entry, LibraryError> {
        let md = fs::metadata(abs)?;
        let name = abs
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let rel = self.rel_of(abs);
        let is_dir = md.is_dir();
        let extension = if is_dir {
            String::new()
        } else {
            abs.extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default()
        };
        let has_children = is_dir
            && fs::read_dir(abs)
                .map(|mut d| {
                    d.any(|e| {
                        e.map(|e| e.path().is_dir() && !hidden(&e.file_name().to_string_lossy()))
                            .unwrap_or(false)
                    })
                })
                .unwrap_or(false);
        Ok(Entry {
            kind: if is_dir {
                EntryKind::Folder
            } else {
                kind_for(&extension)
            },
            course: self.course_of(&rel),
            name,
            path: rel,
            extension,
            size: if is_dir { 0 } else { md.len() },
            modified: md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64),
            has_children,
        })
    }

    /// Direct children of a folder: folders first, then files, each by name.
    pub fn list_dir(&self, rel: &str) -> Result<Vec<Entry>, LibraryError> {
        let abs = self.resolve(rel)?;
        if !abs.is_dir() {
            return Err(LibraryError::NotFound(rel.into()));
        }
        let mut out = Vec::new();
        let root = self.real(&self.root);
        for e in fs::read_dir(&abs)? {
            let e = e?;
            let name = e.file_name().to_string_lossy().to_string();
            if hidden(&name) || ignored_system_file(&name) {
                continue;
            }
            // A child symlink pointing outside the root is skipped, not followed.
            if let Ok(c) = crate::paths::canonical(&e.path()) {
                if !c.starts_with(&root) {
                    continue;
                }
            }
            if let Ok(en) = self.entry(&e.path()) {
                out.push(en);
            }
        }
        out.sort_by(|a, b| {
            (a.kind != EntryKind::Folder)
                .cmp(&(b.kind != EntryKind::Folder))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(out)
    }

    /// Folders only, for the tree.
    pub fn tree_children(&self, rel: &str) -> Result<Vec<Entry>, LibraryError> {
        Ok(self
            .list_dir(rel)?
            .into_iter()
            .filter(|e| e.kind == EntryKind::Folder)
            .collect())
    }

    pub fn properties(&self, rel: &str, with_hash: bool) -> Result<Properties, LibraryError> {
        let abs = self.resolve(rel)?;
        if !abs.exists() {
            return Err(LibraryError::NotFound(rel.into()));
        }
        let md = fs::metadata(&abs)?;
        let entry = self.entry(&abs)?;
        let sha256 = if with_hash && md.is_file() {
            Some(sha256_file(&abs)?)
        } else {
            None
        };
        // Count exactly what the list shows (hidden, lock and system files excluded).
        let item_count = if md.is_dir() {
            self.list_dir(rel)?.len() as u64
        } else {
            0
        };
        Ok(Properties {
            entry,
            absolute_path: abs.to_string_lossy().to_string(),
            created: md
                .created()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64),
            read_only: md.permissions().readonly(),
            sha256,
            item_count,
        })
    }

    pub fn create_folder(&self, parent_rel: &str, name: &str) -> Result<Entry, LibraryError> {
        validate_name(name)?;
        let parent = self.resolve(parent_rel)?;
        if !parent.is_dir() {
            return Err(LibraryError::NotFound(parent_rel.into()));
        }
        let target = parent.join(name);
        if exists_case_insensitive(&parent, name)? {
            return Err(LibraryError::Exists(self.rel_of(&target)));
        }
        fs::create_dir(&target)?;
        self.entry(&target)
    }

    /// Rename in place (same folder). Refuses to overwrite, including a case-only clash on Windows.
    pub fn rename(&self, rel: &str, new_name: &str) -> Result<Entry, LibraryError> {
        validate_name(new_name)?;
        let src = self.resolve(rel)?;
        if !src.exists() || src == self.root {
            return Err(LibraryError::NotFound(rel.into()));
        }
        let parent = src
            .parent()
            .ok_or_else(|| LibraryError::NotFound(rel.into()))?
            .to_path_buf();
        let dst = parent.join(new_name);
        let same_name_ignoring_case = src
            .file_name()
            .map(|n| n.to_string_lossy().eq_ignore_ascii_case(new_name))
            .unwrap_or(false);
        if !same_name_ignoring_case && exists_case_insensitive(&parent, new_name)? {
            return Err(LibraryError::Exists(self.rel_of(&dst)));
        }
        fs::rename(&src, &dst)?;
        self.entry(&dst)
    }

    /// Move into another existing library folder under `new_name` (an in-place rename on this
    /// drive). Refuses to overwrite, including a case-only clash on Windows, and refuses to move a
    /// folder into itself.
    pub fn move_into(&self, rel: &str, dest_rel: &str, new_name: &str) -> Result<Entry, LibraryError> {
        validate_name(new_name)?;
        let src = self.resolve(rel)?;
        if !src.exists() || src == self.root {
            return Err(LibraryError::NotFound(rel.into()));
        }
        let dir = self.resolve(dest_rel)?;
        if !dir.is_dir() {
            return Err(LibraryError::NotFound(dest_rel.into()));
        }
        if dir.starts_with(&src) {
            return Err(LibraryError::Io("a folder can't be moved into itself".into()));
        }
        let dst = dir.join(new_name);
        if exists_case_insensitive(&dir, new_name)? {
            return Err(LibraryError::Exists(self.rel_of(&dst)));
        }
        fs::rename(&src, &dst)?;
        self.entry(&dst)
    }

    /// Send to the Recycle Bin (recoverable). Never a permanent delete.
    pub fn move_to_recycle_bin(&self, rel: &str) -> Result<(), LibraryError> {
        let p = self.resolve(rel)?;
        if !p.exists() || p == self.root {
            return Err(LibraryError::NotFound(rel.into()));
        }
        trash::delete(&p).map_err(|e| {
            LibraryError::Io(if self.in_drive {
                format!("Couldn't move it to Google Drive's trash: {e}")
            } else {
                format!("could not move to the Recycle Bin: {e}")
            })
        })
    }
}

fn hidden(name: &str) -> bool {
    name.starts_with('.') || name == BUTLER_DIR
}

/// Office lock files and OS clutter are never shown (the same list the Phase 2 stability stage ignores).
pub fn ignored_system_file(name: &str) -> bool {
    let l = name.to_lowercase();
    l.starts_with("~$")
        || l == "desktop.ini"
        || l == "thumbs.db"
        || l.ends_with(".crdownload")
        || l.ends_with(".part")
        || l.ends_with(".tmp")
        || l.ends_with(".butler-tmp")
}

fn exists_case_insensitive(dir: &Path, name: &str) -> Result<bool, LibraryError> {
    let want = name.to_lowercase();
    for e in fs::read_dir(dir)? {
        if e?.file_name().to_string_lossy().to_lowercase() == want {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Windows-safe names. The illegal character list is WorkWork standards/NAMING.md §2.
pub fn validate_name(name: &str) -> Result<(), LibraryError> {
    let bad = |reason: &str| {
        Err(LibraryError::InvalidName {
            name: name.into(),
            reason: reason.into(),
        })
    };
    if name.trim().is_empty() {
        return bad("a name cannot be empty");
    }
    if let Some(c) = name.chars().find(|c| {
        matches!(c, ':' | '/' | '\\' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
    }) {
        return bad(&format!(
            "\"{c}\" is not allowed in Windows or synced-folder names"
        ));
    }
    if name.ends_with('.') || name.ends_with(' ') || name.starts_with(' ') {
        return bad("a name cannot start with a space or end with a space or dot");
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    const RESERVED: &[&str] = &[
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.contains(&stem.as_str()) {
        return bad("that name is reserved by Windows");
    }
    if name == BUTLER_DIR {
        return bad("that name is reserved by Nest");
    }
    if name.chars().count() > 200 {
        return bad("the name is too long");
    }
    Ok(())
}

pub fn sha256_file(p: &Path) -> Result<String, LibraryError> {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn lib() -> (tempfile::TempDir, Library) {
        let d = tempfile::tempdir().unwrap();
        let l = Library::new(d.path().join("Library"))
            .unwrap()
            .with_courses([("Chemistry".into(), "chemistry".into())]);
        fs::create_dir_all(l.root().join("Chemistry/Unit 01 - Matter")).unwrap();
        fs::write(
            l.root().join("Chemistry/Unit 01 - Matter/1.1 Slides.pptx"),
            b"x",
        )
        .unwrap();
        fs::write(l.root().join("Chemistry/~$1.1 Slides.pptx"), b"lock").unwrap();
        fs::create_dir_all(l.root().join(BUTLER_DIR)).unwrap();
        fs::write(l.root().join("notes.txt"), b"hello").unwrap();
        (d, l)
    }

    #[test]
    fn a_library_in_google_drive_keeps_its_own_files_on_this_pc_and_says_when_drive_is_closed() {
        let d = tempfile::tempdir().unwrap();
        let (drive, own) = (d.path().join("SHULL Science"), d.path().join("own"));
        let l = Library::in_drive(&drive, &own).unwrap();
        // Google Drive isn't open: nothing is made, and nothing reads as an empty library.
        assert!(!drive.exists() && !l.reachable());
        assert!(matches!(l.list_dir(""), Err(LibraryError::DriveClosed)));
        assert!(matches!(l.resolve("Physics/a.pdf"), Err(LibraryError::DriveClosed)));
        let kept = l.resolve(".butler/versions/x.pdf").unwrap();
        assert!(kept.ends_with("own/.butler/versions/x.pdf"));
        // It opens: the same library is there.
        fs::create_dir_all(drive.join("Physics")).unwrap();
        assert!(l.reachable());
        assert_eq!(l.list_dir("").unwrap()[0].name, "Physics");
        fs::create_dir_all(l.own_dir().join("versions")).unwrap();
        assert_eq!(l.place(".butler/versions"), l.own_dir().join("versions"));
        assert!(!drive.join(".butler").exists());
    }

    #[cfg(unix)]
    #[test]
    fn drive_opening_later_under_another_spelling_of_its_folder_still_works() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir_all(d.path().join("real")).unwrap();
        std::os::unix::fs::symlink(d.path().join("real"), d.path().join("link")).unwrap();
        let drive = d.path().join("link/SHULL Science");
        let l = Library::in_drive(&drive, d.path().join("own")).unwrap();
        fs::create_dir_all(drive.join("Physics")).unwrap();
        fs::write(drive.join("Physics/a.pdf"), b"x").unwrap();
        assert_eq!(l.list_dir("").unwrap()[0].path, "Physics");
        assert_eq!(l.list_dir("Physics").unwrap()[0].path, "Physics/a.pdf");
        assert!(l.resolve("Physics/new.pdf").is_ok());
        // Still nothing outside the library.
        std::os::unix::fs::symlink(d.path().join("own"), drive.join("out")).unwrap();
        assert!(matches!(l.resolve("out/x.pdf"), Err(LibraryError::OutsideRoot(_))));
        assert!(l.list_dir("").unwrap().iter().all(|e| e.name != "out"));
    }

    #[test]
    fn lists_folders_first_and_hides_butler_and_lock_files() {
        let (_d, l) = lib();
        let root = l.list_dir("").unwrap();
        assert_eq!(
            root.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["Chemistry", "notes.txt"]
        );
        assert!(root[0].has_children);
        let chem = l.list_dir("Chemistry").unwrap();
        assert_eq!(chem.len(), 1, "lock file must be hidden: {chem:?}");
        let unit = l.list_dir("Chemistry/Unit 01 - Matter").unwrap();
        assert_eq!(unit[0].kind, EntryKind::Presentation);
        assert_eq!(unit[0].course.as_deref(), Some("chemistry"));
        assert_eq!(unit[0].path, "Chemistry/Unit 01 - Matter/1.1 Slides.pptx");
    }

    #[test]
    fn refuses_to_leave_the_root() {
        let (d, l) = lib();
        fs::write(d.path().join("secret.txt"), b"no").unwrap();
        assert!(matches!(
            l.resolve("../secret.txt"),
            Err(LibraryError::OutsideRoot(_))
        ));
        assert!(matches!(
            l.list_dir("Chemistry/../../"),
            Err(LibraryError::OutsideRoot(_))
        ));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(d.path(), l.root().join("escape")).unwrap();
            assert!(matches!(
                l.resolve("escape/secret.txt"),
                Err(LibraryError::OutsideRoot(_))
            ));
            assert!(l.list_dir("").unwrap().iter().all(|e| e.name != "escape"));
        }
    }

    #[test]
    fn create_rename_and_refuse_clobber() {
        let (_d, l) = lib();
        l.create_folder("Chemistry", "Unit 02 - Electrons").unwrap();
        assert!(matches!(
            l.create_folder("Chemistry", "unit 02 - electrons"),
            Err(LibraryError::Exists(_))
        ));
        assert!(matches!(
            l.create_folder("", "Bad:Name"),
            Err(LibraryError::InvalidName { .. })
        ));
        assert!(matches!(
            l.create_folder("", "CON"),
            Err(LibraryError::InvalidName { .. })
        ));
        fs::write(l.root().join("a.txt"), b"a").unwrap();
        assert!(matches!(
            l.rename("a.txt", "notes.txt"),
            Err(LibraryError::Exists(_))
        ));
        assert_eq!(
            fs::read(l.root().join("notes.txt")).unwrap(),
            b"hello",
            "existing file untouched"
        );
        let e = l.rename("a.txt", "b.txt").unwrap();
        assert_eq!(e.path, "b.txt");
        l.rename("b.txt", "B.txt").unwrap(); // case-only rename of itself is allowed
    }

    #[test]
    fn properties_and_hash() {
        let (_d, l) = lib();
        let p = l.properties("notes.txt", true).unwrap();
        assert_eq!(
            p.sha256.as_deref(),
            Some("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824")
        );
        assert_eq!(p.entry.size, 5);
        let f = l.properties("Chemistry", false).unwrap();
        assert_eq!(f.item_count, 1);
    }
}

#[cfg(test)]
mod explain_tests {
    #[test]
    fn library_errors_keep_the_plain_wording_of_the_os_error() {
        let locked = super::LibraryError::from(std::io::Error::from_raw_os_error(32)).to_string();
        assert!(
            locked.starts_with("Another program has the file open"),
            "{locked}"
        );
        let full = super::LibraryError::from(std::io::Error::from_raw_os_error(112)).to_string();
        assert!(full.starts_with("The disk is full"), "{full}");
    }
}
