//! Find & Import: bring existing documents in from places the user chooses (Downloads, a flash drive,
//! a Google Drive for Desktop folder, any folder).
//!
//! 1. **Scan** only the chosen roots: documents (and optionally images), hashed.
//! 2. **Group**
//!    - exact copies (same SHA-256) collapse to one;
//!    - *versions*: the same base name (browser decorations like " (1)" stripped) **in the same folder**
//!      with different content. The newest is kept (user's choice, 2026-11-26). Files that merely share a
//!      name in different folders are never treated as versions (brief: "never merge unrelated documents
//!      merely because their filenames are similar");
//!    - files already in the library (by content) are skipped.
//! 3. **Plan**: each kept file is classified (teaching profile) and routed like an automatic intake:
//!    *ready* (name and folder known) or *needs you* (copied to a "to sort" folder on this PC and put
//!    in the Inbox). "As-is" mode copies everything keeping its folder structure instead.
//! 4. **Execute**: verified copies (journaled, never overwriting). Sources are only read, except the
//!    optional Downloads cleanup, which sends redundant copies to the Recycle Bin, and only once their
//!    content is safely in the library.

use crate::index;
use crate::library_ops::{self, unique_path, KeepSource};
use crate::pipeline::Proposal;
use crate::txn::{self, Options, Release};
use classify::parse::strip_decorations;
use classify::{classify, FileFacts, RulePack, Status, Thresholds};
use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::{route, Library, ProfileDb, Route};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use ts_rs::TS;

pub const TO_SORT: &str = "Imported - To Sort";
const DOC_EXT: &[&str] = &[
    "docx", "doc", "docm", "pptx", "ppt", "pptm", "xlsx", "xls", "xlsm", "pdf", "odt", "odp",
    "ods", "rtf", "txt", "md", "csv",
];
const IMG_EXT: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "bmp", "tif", "tiff",
];
pub const SCAN_CAP: usize = 20_000;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ScanRoot {
    pub path: String,
    /// "downloads" | "drive" | "google-drive" | "folder". Only "downloads" roots may be cleaned up.
    pub kind: String,
}

#[derive(Debug, Clone)]
pub struct Found {
    pub path: PathBuf,
    pub root: usize,
    pub size: u64,
    pub mtime: i64,
    pub sha: String,
}

/// Walk the roots. `progress(found_so_far)` is called now and then. The library itself is skipped.
pub fn scan(
    roots: &[ScanRoot],
    library_root: &Path,
    include_images: bool,
    progress: &dyn Fn(usize, &str),
) -> (Vec<Found>, bool) {
    let (found, truncated, _) = scan_counting(roots, library_root, include_images, progress);
    (found, truncated)
}

/// As `scan`, also counting online-only cloud files that were skipped (reading them would make
/// Google Drive or OneDrive download them; only files already on this computer are looked at).
pub fn scan_counting(
    roots: &[ScanRoot],
    library_root: &Path,
    include_images: bool,
    progress: &dyn Fn(usize, &str),
) -> (Vec<Found>, bool, u32) {
    let mut online_only = 0u32;
    let mut out = Vec::new();
    let mut truncated = false;
    let lib_id = file_registry::paths::identity(library_root);
    for (ri, r) in roots.iter().enumerate() {
        let mut stack = vec![PathBuf::from(&r.path)];
        while let Some(d) = stack.pop() {
            if file_registry::paths::identity(&d).starts_with(&lib_id) {
                continue;
            }
            let Ok(rd) = fs::read_dir(&d) else { continue };
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.starts_with('.')
                    || name.starts_with('$')
                    || name == BUTLER_DIR
                    || crate::filters::is_ignored(&name)
                    || name.eq_ignore_ascii_case("System Volume Information")
                {
                    continue;
                }
                let Ok(ft) = e.file_type() else { continue };
                if ft.is_symlink() {
                    continue;
                }
                if ft.is_dir() {
                    stack.push(e.path());
                    continue;
                }
                let ext = name
                    .rsplit_once('.')
                    .map(|(_, x)| x.to_lowercase())
                    .unwrap_or_default();
                if !(DOC_EXT.contains(&ext.as_str())
                    || (include_images && IMG_EXT.contains(&ext.as_str())))
                {
                    continue;
                }
                let p = e.path();
                let Ok(md) = e.metadata() else { continue };
                if md.len() == 0 {
                    continue;
                }
                if file_registry::paths::is_online_only(&md) {
                    online_only += 1;
                    continue;
                }
                let Ok(sha) = sha256_file(&p) else { continue };
                out.push(Found {
                    size: md.len(),
                    mtime: index::mtime_ms(&p),
                    sha,
                    root: ri,
                    path: p,
                });
                if out.len() % 25 == 0 {
                    progress(out.len(), &name);
                }
                if out.len() >= SCAN_CAP {
                    return (out, true, online_only);
                }
            }
        }
        truncated |= false;
    }
    progress(out.len(), "");
    (out, truncated, online_only)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum Bucket {
    /// Recognised: WorkWork name and folder known.
    Ready,
    /// Will be copied to "Imported - To Sort" and listed in the Inbox.
    Needs,
    /// Exact copy of another scanned file.
    Duplicate,
    /// Older version of a newer file in the same folder.
    Older,
    /// Same content is already in the library.
    InLibrary,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub id: u32,
    pub source: String,
    pub file_name: String,
    #[ts(type = "number")]
    pub size: u64,
    #[ts(type = "number")]
    pub modified: i64,
    pub bucket: Bucket,
    /// Ready: library folder and name it will get. Needs: why it needs you.
    pub dest_folder: Option<String>,
    pub dest_name: Option<String>,
    pub reason: String,
    pub course: Option<String>,
    /// For duplicates/older/in-library: what it is a copy or older version of.
    pub kept_as: Option<String>,
    #[serde(skip)]
    pub sha: String,
    #[serde(skip)]
    pub root: usize,
    #[serde(skip)]
    pub proposal: Option<Proposal>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportPlan {
    pub roots: Vec<ScanRoot>,
    pub items: Vec<PlanItem>,
    pub scanned: u32,
    pub truncated: bool,
    /// True when any root is a Downloads folder (the cleanup option applies).
    pub has_downloads: bool,
    /// Online-only cloud files that weren't looked at (make them available offline to include them).
    #[serde(default)]
    pub online_only: u32,
}

fn version_key(p: &Path) -> (PathBuf, String) {
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], name[i..].to_lowercase()),
        _ => (name.as_str(), String::new()),
    };
    (
        p.parent().map(Path::to_path_buf).unwrap_or_default(),
        format!("{}{}", strip_decorations(stem).to_lowercase(), ext),
    )
}

fn decorated(p: &Path) -> bool {
    let name = p
        .file_stem()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    strip_decorations(&name) != name.trim()
}

/// Group, dedupe, classify and route. Nothing is written.
pub fn plan(
    db: &ProfileDb,
    lib: &Library,
    pack: Option<&RulePack>,
    thresholds: Thresholds,
    roots: Vec<ScanRoot>,
    found: Vec<Found>,
    truncated: bool,
) -> ImportPlan {
    let scanned = found.len() as u32;
    let mut items: Vec<PlanItem> = Vec::new();
    let mk =
        |id: u32, f: &Found, bucket: Bucket, reason: String, kept_as: Option<String>| PlanItem {
            id,
            source: f.path.to_string_lossy().into(),
            file_name: f.path.file_name().unwrap().to_string_lossy().into(),
            size: f.size,
            modified: f.mtime,
            bucket,
            dest_folder: None,
            dest_name: None,
            reason,
            course: None,
            kept_as,
            sha: f.sha.clone(),
            root: f.root,
            proposal: None,
        };
    // 1. Exact copies: keep one per content. Prefer an undecorated name, then the newest.
    let mut by_sha: BTreeMap<String, Vec<&Found>> = BTreeMap::new();
    for f in &found {
        by_sha.entry(f.sha.clone()).or_default().push(f);
    }
    let mut reps: Vec<&Found> = Vec::new();
    let mut next = 0u32;
    for group in by_sha.values() {
        let mut g = group.clone();
        g.sort_by_key(|f| {
            (
                decorated(&f.path),
                std::cmp::Reverse(f.mtime),
                f.path.clone(),
            )
        });
        reps.push(g[0]);
        for d in &g[1..] {
            items.push(mk(
                next,
                d,
                Bucket::Duplicate,
                "Exact copy (same content)".into(),
                Some(g[0].path.to_string_lossy().into()),
            ));
            next += 1;
        }
    }
    // 2. Versions: same base name in the same folder, different content: newest wins.
    let mut fams: HashMap<(PathBuf, String), Vec<&Found>> = HashMap::new();
    for r in &reps {
        fams.entry(version_key(&r.path)).or_default().push(r);
    }
    let mut keep: Vec<&Found> = Vec::new();
    for fam in fams.values() {
        let mut f = fam.clone();
        f.sort_by_key(|x| (std::cmp::Reverse(x.mtime), decorated(&x.path)));
        keep.push(f[0]);
        for o in &f[1..] {
            items.push(mk(
                next,
                o,
                Bucket::Older,
                "Older version: a newer copy in the same folder is imported instead".into(),
                Some(f[0].path.to_string_lossy().into()),
            ));
            next += 1;
        }
    }
    keep.sort_by(|a, b| a.path.cmp(&b.path));
    // 3. Already in the library; 4. classify and route the rest.
    let mut reserved: HashSet<String> = HashSet::new();
    for f in keep {
        let id = next;
        next += 1;
        if let Ok(Some(at)) = index::find_by_hash(db, &f.sha) {
            items.push(mk(
                id,
                f,
                Bucket::InLibrary,
                "Already in your library".into(),
                Some(at),
            ));
            continue;
        }
        if let Some(at) = waits_in_inbox(db, lib, &f.sha) {
            let why = "Already waiting in the Inbox".into();
            items.push(mk(id, f, Bucket::InLibrary, why, Some(at)));
            continue;
        }
        let name = f.path.file_name().unwrap().to_string_lossy().to_string();
        let mut item = mk(id, f, Bucket::Needs, String::new(), None);
        let Some(pack) = pack else {
            item.reason = "Personal profile: you choose where it goes".into();
            items.push(item);
            continue;
        };
        let props = crate::docprops::read(&f.path).unwrap_or_default();
        let mut facts = FileFacts {
            file_name: name.clone(),
            folder_course_hint: None,
            title: props.title,
            subject: props.subject,
            keywords: props.keywords,
            content_head: None,
            content_from_scan: false,
        };
        let mut c = classify(&facts, pack, thresholds);
        // Only read inside the document when the name alone isn't enough (keeps big scans quick).
        if c.status != classify::Status::Auto {
            if let Some((h, src)) = crate::search::head_with_source(&f.path) {
                facts.content_head = Some(h);
                facts.content_from_scan = src == crate::search::Source::Scan;
                c = classify(&facts, pack, thresholds);
            }
        }
        let target = c.proposed_name.clone().unwrap_or_else(|| name.clone());
        let r = c.course.as_ref().map(|_| route(lib, pack, &c, &target));
        item.course = c.course.clone();
        match (&c.status, &r) {
            (Status::Auto, Some(Route::Place(p))) => {
                let key = format!("{}/{}", p.folder, p.file_name).to_lowercase();
                if reserved.insert(key) {
                    item.bucket = Bucket::Ready;
                    item.dest_folder = Some(p.folder.clone());
                    item.dest_name = Some(p.file_name.clone());
                    item.reason = p.rule.clone();
                } else {
                    item.reason =
                        "Another file in this import gets the same name and folder".into();
                }
            }
            (_, Some(Route::Stop { reason })) => item.reason = reason.clone(),
            _ => item.reason = c.reason.clone().unwrap_or_else(|| "Not recognised".into()),
        }
        item.proposal = Some(Proposal {
            classification: Some(c),
            route: r,
            rule: None,
            reason: item.reason.clone(),
            revision_of: None,
            origin: None,
        });
        items.push(item);
    }
    items.sort_by_key(|i| (i.bucket as u8, i.file_name.to_lowercase()));
    let has_downloads = roots.iter().any(|r| r.kind == "downloads");
    ImportPlan {
        roots,
        items,
        scanned,
        truncated,
        has_downloads,
        online_only: 0,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteRequest {
    /// Ready/Needs items to import (ids from the plan).
    pub ids: Vec<u32>,
    /// "organize" (WorkWork names and folders) or "as-is" (keep folder structure under `target`).
    pub mode: String,
    pub target: Option<String>,
    /// Send redundant copies in Downloads roots to the Recycle Bin after a safe import.
    pub cleanup_downloads: bool,
    /// As-is only: put the scanned folder's *contents* at `target` (merging with folders already
    /// there) instead of a folder named after it. For bringing in an organized library such as
    /// Drive's SHULL Science, whose Chemistry/Unit … folders match the library's (0.6.2).
    #[serde(default)]
    pub merge_contents: bool,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub filed: u32,
    pub to_sort: u32,
    pub copied_as_is: u32,
    pub skipped: u32,
    pub cleaned: u32,
    pub errors: Vec<String>,
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}

fn copy_in(
    db: &ProfileDb,
    lib: &Library,
    src: &Path,
    sha: &str,
    folder_rel: &str,
    name: &str,
) -> Result<(), String> {
    if !lib.holds_documents(folder_rel) {
        return Err(library_ops::IN_A_COURSE.into());
    }
    let folder = lib.resolve(folder_rel).map_err(|e| e.to_string())?;
    let target = folder.join(name);
    if target.exists() && sha256_file(&target).map(|h| h == sha).unwrap_or(false) {
        return Ok(()); // identical file already there
    }
    library_ops::copy_in(db, lib, src, &unique_path(&folder, name).0, sha).map(|_| ())
}

/// Copy a file that needs a decision to the "to sort" folder. It waits there, on this PC, until it's
/// filed from the Inbox: nothing undecided goes into Google Drive.
fn copy_to_sort(
    db: &ProfileDb,
    lib: &Library,
    src: &Path,
    sha: &str,
    day: &str,
    name: &str,
) -> Result<PathBuf, String> {
    let (dst, _) = unique_path(&lib.on_this_pc().join(TO_SORT).join(day), name);
    let copy = Options {
        force_copy: true,
        ..Default::default()
    };
    txn::move_file(db, src, &dst, sha, None, &KeepSource, copy).map_err(|e| e.to_string())?;
    if !lib.is_in_drive() {
        let _ = index::add(db, lib, &index::rel_path(lib, &dst));
    }
    Ok(dst)
}

/// This content already waits in the Inbox from an earlier import, on this PC.
fn waits_in_inbox(db: &ProfileDb, lib: &Library, sha: &str) -> Option<String> {
    let to_sort = lib.on_this_pc().join(TO_SORT);
    let mut q = db
        .conn
        .prepare("SELECT src_path FROM ingest_items WHERE sha256=?1 AND status='review'")
        .ok()?;
    let at: Vec<String> = q.query_map([sha], |r| r.get(0)).ok()?.flatten().collect();
    at.into_iter()
        .find(|p| Path::new(p).starts_with(&to_sort) && Path::new(p).exists())
}

/// Carry out a plan. `progress(done, total)` is called per file.
pub fn execute(
    db: &ProfileDb,
    lib: &Library,
    plan: &ImportPlan,
    req: &ExecuteRequest,
    recycle: &dyn Release,
    progress: &dyn Fn(usize, usize),
) -> ImportReport {
    let mut rep = ImportReport::default();
    let chosen: HashSet<u32> = req.ids.iter().copied().collect();
    let as_is = req.mode == "as-is";
    let target = req.target.clone().unwrap_or_default();
    let day = &now()[..10];
    let total = chosen.len();
    let mut safe: HashSet<String> = HashSet::new(); // contents now safely in the library
    for it in plan.items.iter().filter(|i| i.bucket == Bucket::InLibrary) {
        safe.insert(it.sha.clone());
    }
    crate::drive_save::finish(db, lib); // documents cut off on an earlier try
    let mut done = 0;
    for it in plan
        .items
        .iter()
        .filter(|i| chosen.contains(&i.id) && matches!(i.bucket, Bucket::Ready | Bucket::Needs))
    {
        let src = PathBuf::from(&it.source);
        let res: Result<(), String> = (|| {
            if as_is {
                let root = Path::new(&plan.roots[it.root].path);
                let rel_parent = src
                    .parent()
                    .and_then(|p| p.strip_prefix(root).ok())
                    .map(|p| {
                        p.components()
                            .map(|c| c.as_os_str().to_string_lossy().to_string())
                            .collect::<Vec<_>>()
                            .join("/")
                    })
                    .unwrap_or_default();
                let root_name = root
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| "Imported drive".into());
                let mut folder = match (req.merge_contents, target.is_empty()) {
                    (true, _) => target.clone(),
                    (false, true) => root_name.clone(),
                    (false, false) => format!("{target}/{root_name}"),
                };
                if folder.is_empty() && rel_parent.is_empty() {
                    // Loose files at the top of the scanned folder: never straight into the library root.
                    folder = root_name.clone();
                }
                if !rel_parent.is_empty() {
                    folder = if folder.is_empty() {
                        rel_parent.clone()
                    } else {
                        format!("{folder}/{rel_parent}")
                    };
                }
                copy_in(db, lib, &src, &it.sha, &folder, &it.file_name)?;
                rep.copied_as_is += 1;
            } else if it.bucket == Bucket::Ready {
                copy_in(
                    db,
                    lib,
                    &src,
                    &it.sha,
                    it.dest_folder.as_deref().unwrap(),
                    it.dest_name.as_deref().unwrap(),
                )?;
                rep.filed += 1;
            } else {
                let abs = copy_to_sort(db, lib, &src, &it.sha, day, &it.file_name)?;
                // The copy waits in the Inbox, where it can be identified and filed like any download.
                let mut p = it.proposal.clone().unwrap_or(Proposal {
                    classification: None,
                    route: None,
                    rule: None,
                    reason: it.reason.clone(),
                    revision_of: None,
                    origin: None,
                });
                p.origin = src.parent().map(|x| x.display().to_string());
                p.reason = format!(
                    "Imported from {}. {}",
                    src.parent()
                        .map(|x| x.display().to_string())
                        .unwrap_or_default(),
                    it.reason
                );
                db.conn
                    .execute(
                        "INSERT INTO ingest_items (id, watched_folder_id, src_path, stage, sha256, status, updated_at, original_name, size, mtime_ms, proposal_json, created_at)
                         VALUES (?1, NULL, ?2, 'classified', ?3, 'review', ?4, ?5, ?6, ?7, ?8, ?4)",
                        params![ulid::Ulid::new().to_string(), abs.to_string_lossy(), it.sha, now(), it.file_name, it.size as i64, it.modified, serde_json::to_string(&p).unwrap()],
                    )
                    .map_err(|e| e.to_string())?;
                rep.to_sort += 1;
            }
            Ok(())
        })();
        match res {
            Ok(()) => {
                safe.insert(it.sha.clone());
            }
            Err(e) => rep.errors.push(format!("{}: {e}", it.file_name)),
        }
        done += 1;
        progress(done, total);
    }
    rep.skipped = plan
        .items
        .iter()
        .filter(|i| !(chosen.contains(&i.id) && matches!(i.bucket, Bucket::Ready | Bucket::Needs)))
        .count() as u32;

    if req.cleanup_downloads {
        // Only files in Downloads roots, and only when the same content (or, for an older version,
        // its newer sibling) is now safely in the library.
        // An older version is covered when its newer sibling is safe; an exact copy is covered when
        // its content is safe or the file it copies is a covered older version.
        let by_source: HashMap<&str, &PlanItem> =
            plan.items.iter().map(|i| (i.source.as_str(), i)).collect();
        let covered = |it: &PlanItem| -> bool {
            let mut cur = it;
            for _ in 0..4 {
                if safe.contains(&cur.sha) && cur.bucket != Bucket::Older {
                    return true;
                }
                match (
                    cur.bucket,
                    cur.kept_as.as_deref().and_then(|k| by_source.get(k)),
                ) {
                    (Bucket::Older | Bucket::Duplicate, Some(next)) => cur = next,
                    _ => return safe.contains(&cur.sha),
                }
            }
            false
        };
        for it in &plan.items {
            if plan.roots[it.root].kind != "downloads" {
                continue;
            }
            let ok = covered(it);
            if ok && Path::new(&it.source).exists() {
                match recycle.release(Path::new(&it.source)) {
                    Ok(()) => rep.cleaned += 1,
                    Err(e) => rep.errors.push(format!("cleanup {}: {e}", it.file_name)),
                }
            }
        }
    }
    let _ = db.log_activity(
        "import.done",
        &format!("Imported {} filed, {} to sort, {} as-is; {} skipped; {} Downloads copies to the Recycle Bin", rep.filed, rep.to_sort, rep.copied_as_is, rep.skipped, rep.cleaned),
        None,
    );
    rep
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;
    use std::io;
    use std::sync::Mutex;
    use std::time::{Duration, SystemTime};

    struct Bin(PathBuf, Mutex<u32>);
    impl Release for Bin {
        fn release(&self, src: &Path) -> io::Result<()> {
            fs::create_dir_all(&self.0)?;
            let mut n = self.1.lock().unwrap();
            *n += 1;
            fs::rename(
                src,
                self.0.join(format!(
                    "{n}-{}",
                    src.file_name().unwrap().to_string_lossy()
                )),
            )
        }
    }
    fn write(p: &Path, bytes: &[u8], age_s: u64) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, bytes).unwrap();
        let t = SystemTime::now() - Duration::from_secs(age_s);
        fs::File::options()
            .write(true)
            .open(p)
            .unwrap()
            .set_modified(t)
            .unwrap();
    }

    struct Env {
        d: tempfile::TempDir,
        db: ProfileDb,
        lib: Library,
        dl: PathBuf,
        usb: PathBuf,
    }
    fn env() -> Env {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Library")).unwrap();
        let dl = d.path().join("Downloads");
        let usb = d.path().join("USB");
        // Repeated Claude downloads: three identical copies, and an edited newer one.
        write(&dl.join("1.3 Lab - Motion Graphs.pdf"), b"v1", 300);
        write(&dl.join("1.3 Lab - Motion Graphs (1).pdf"), b"v1", 200);
        write(&dl.join("1.3 Lab - Motion Graphs (2).pdf"), b"v1", 100);
        write(
            &dl.join("1.3 Lab - Motion Graphs (3).pdf"),
            b"v2 edited",
            10,
        );
        write(&dl.join("scan0001.pdf"), b"mystery", 50);
        // Flash drive: two different Notes.docx in different folders must stay separate.
        write(&usb.join("Unit 1/Notes.docx"), b"unit one notes", 1000);
        write(&usb.join("Unit 2/Notes.docx"), b"unit two notes", 900);
        write(&usb.join("Unit 2/photo.png"), b"img", 900);
        Env {
            db,
            lib,
            dl,
            usb,
            d,
        }
    }
    fn roots(e: &Env) -> Vec<ScanRoot> {
        vec![
            ScanRoot {
                path: e.dl.to_string_lossy().into(),
                kind: "downloads".into(),
            },
            ScanRoot {
                path: e.usb.to_string_lossy().into(),
                kind: "drive".into(),
            },
        ]
    }
    fn make_plan(e: &Env) -> ImportPlan {
        let (found, trunc) = scan(&roots(e), e.lib.root(), false, &|_, _| {});
        index::refresh(&e.db, &e.lib).unwrap();
        plan(
            &e.db,
            &e.lib,
            Some(&RulePack::embedded()),
            Thresholds::default(),
            roots(e),
            found,
            trunc,
        )
    }
    fn by<'a>(p: &'a ImportPlan, b: Bucket) -> Vec<&'a PlanItem> {
        p.items.iter().filter(|i| i.bucket == b).collect()
    }

    #[test]
    fn repeated_downloads_collapse_and_the_newest_version_wins() {
        let e = env();
        let p = make_plan(&e);
        assert_eq!(p.scanned, 7, "images excluded unless asked");
        assert_eq!(by(&p, Bucket::Duplicate).len(), 2, "two exact copies of v1");
        let older = by(&p, Bucket::Older);
        assert_eq!(older.len(), 1);
        assert_eq!(
            older[0].file_name, "1.3 Lab - Motion Graphs.pdf",
            "the undecorated v1 is the older version"
        );
        let ready = by(&p, Bucket::Ready);
        assert_eq!(ready.len(), 1, "{:#?}", p.items);
        assert_eq!(ready[0].file_name, "1.3 Lab - Motion Graphs (3).pdf");
        assert_eq!(
            ready[0].dest_name.as_deref(),
            Some("P1.3 Lab - Motion Graphs.pdf")
        );
        assert!(ready[0]
            .dest_folder
            .as_deref()
            .unwrap()
            .starts_with("Physics/Unit 01"));
        // Same name, different folders: both kept, neither an "older version".
        let needs: Vec<&str> = by(&p, Bucket::Needs)
            .iter()
            .map(|i| i.source.as_str())
            .collect();
        assert_eq!(
            needs.iter().filter(|s| s.ends_with("Notes.docx")).count(),
            2
        );
        assert!(needs.iter().any(|s| s.ends_with("scan0001.pdf")));
    }

    #[test]
    fn execute_files_sorts_and_cleans_only_downloads() {
        let e = env();
        let p = make_plan(&e);
        let ids: Vec<u32> = p
            .items
            .iter()
            .filter(|i| matches!(i.bucket, Bucket::Ready | Bucket::Needs))
            .map(|i| i.id)
            .collect();
        let bin = Bin(e.d.path().join("bin"), Mutex::new(0));
        let r = execute(
            &e.db,
            &e.lib,
            &p,
            &ExecuteRequest {
                ids,
                mode: "organize".into(),
                target: None,
                cleanup_downloads: true,
                merge_contents: false,
            },
            &bin,
            &|_, _| {},
        );
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!((r.filed, r.to_sort), (1, 3));
        // The lab is filed with its WorkWork name and the newest content.
        let lab = fs::read_dir(e.lib.root().join("Physics"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let found: Vec<_> = walk(&lab)
            .into_iter()
            .filter(|p| p.ends_with("P1.3 Lab - Motion Graphs.pdf"))
            .collect();
        assert_eq!(fs::read(&found[0]).unwrap(), b"v2 edited");
        // Unresolved files wait in the Inbox, as copies inside the library.
        assert_eq!(crate::pipeline::inbox(&e.db).unwrap().len(), 3);
        assert!(crate::pipeline::inbox(&e.db)
            .unwrap()
            .iter()
            .all(|i| i.src_path.contains(TO_SORT) && i.present));
        // Downloads emptied into the Recycle Bin: v1 copies, the old version, the imported files.
        assert_eq!(fs::read_dir(&e.dl).unwrap().count(), 0, "Downloads cleaned");
        assert_eq!(r.cleaned, 5);
        // The flash drive was only read.
        assert!(
            e.usb.join("Unit 1/Notes.docx").exists() && e.usb.join("Unit 2/Notes.docx").exists()
        );
        // A second run finds everything already in the library.
        let p2 = make_plan(&e);
        assert!(
            by(&p2, Bucket::Ready).is_empty() && by(&p2, Bucket::Needs).is_empty(),
            "{:#?}",
            p2.items
        );
    }

    #[test]
    fn nothing_is_cleaned_unless_it_is_safely_in_the_library() {
        let e = env();
        let p = make_plan(&e);
        let bin = Bin(e.d.path().join("bin"), Mutex::new(0));
        // Import nothing, but ask for cleanup: no file may be removed.
        let r = execute(
            &e.db,
            &e.lib,
            &p,
            &ExecuteRequest {
                ids: vec![],
                mode: "organize".into(),
                target: None,
                cleanup_downloads: true,
                merge_contents: false,
            },
            &bin,
            &|_, _| {},
        );
        assert_eq!(r.cleaned, 0);
        assert_eq!(fs::read_dir(&e.dl).unwrap().count(), 5);
    }

    #[test]
    fn as_is_mode_keeps_the_folder_structure() {
        let e = env();
        let (found, t) = scan(
            &[ScanRoot {
                path: e.usb.to_string_lossy().into(),
                kind: "drive".into(),
            }],
            e.lib.root(),
            true,
            &|_, _| {},
        );
        let p = plan(
            &e.db,
            &e.lib,
            None,
            Thresholds::default(),
            vec![ScanRoot {
                path: e.usb.to_string_lossy().into(),
                kind: "drive".into(),
            }],
            found,
            t,
        );
        let ids: Vec<u32> = p.items.iter().map(|i| i.id).collect();
        let bin = Bin(e.d.path().join("bin"), Mutex::new(0));
        let r = execute(
            &e.db,
            &e.lib,
            &p,
            &ExecuteRequest {
                ids,
                mode: "as-is".into(),
                target: Some("Old Files".into()),
                cleanup_downloads: true,
                merge_contents: false,
            },
            &bin,
            &|_, _| {},
        );
        assert_eq!(r.copied_as_is, 3);
        assert!(e
            .lib
            .root()
            .join("Old Files/USB/Unit 1/Notes.docx")
            .exists());
        assert!(e.lib.root().join("Old Files/USB/Unit 2/photo.png").exists());
        assert_eq!(r.cleaned, 0, "a drive root is never cleaned");
    }

    #[test]
    fn merge_contents_puts_an_organized_folder_straight_into_the_library() {
        let e = env();
        // The library already has a "Unit 1" folder with one file in it.
        fs::create_dir_all(e.lib.root().join("Unit 1")).unwrap();
        fs::write(e.lib.root().join("Unit 1/already.docx"), b"already here").unwrap();
        let roots = vec![ScanRoot {
            path: e.usb.to_string_lossy().into(),
            kind: "drive".into(),
        }];
        let (found, t) = scan(&roots, e.lib.root(), true, &|_, _| {});
        let p = plan(&e.db, &e.lib, None, Thresholds::default(), roots, found, t);
        let ids: Vec<u32> = p.items.iter().map(|i| i.id).collect();
        let bin = Bin(e.d.path().join("bin"), Mutex::new(0));
        let r = execute(
            &e.db,
            &e.lib,
            &p,
            &ExecuteRequest {
                ids,
                mode: "as-is".into(),
                target: None,
                cleanup_downloads: false,
                merge_contents: true,
            },
            &bin,
            &|_, _| {},
        );
        assert_eq!(r.copied_as_is, 3);
        // USB/Unit 1/Notes.docx lands in the library's own Unit 1, beside what was there.
        assert!(e.lib.root().join("Unit 1/Notes.docx").exists());
        assert!(e.lib.root().join("Unit 1/already.docx").exists());
        assert!(e.lib.root().join("Unit 2/photo.png").exists());
        assert!(
            !e.lib.root().join("USB").join("Unit 1").exists(),
            "no extra folder named after the drive"
        );
    }

    fn walk(d: &Path) -> Vec<PathBuf> {
        let mut out = vec![];
        let mut st = vec![d.to_path_buf()];
        while let Some(x) = st.pop() {
            for e in fs::read_dir(&x).unwrap().flatten() {
                if e.path().is_dir() {
                    st.push(e.path())
                } else {
                    out.push(e.path())
                }
            }
        }
        out
    }
}
