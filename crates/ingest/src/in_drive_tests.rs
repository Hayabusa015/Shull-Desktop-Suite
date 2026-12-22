//! A library that is SHULL Science in Google Drive (ADR-0029), outside Content Factory's jobs:
//! Downloads, drag and drop, Find & Import, moves and clearing copies. Each leaves one whole copy of a
//! document in a course folder, and nothing else in Google Drive.

use crate::pipeline::{file_item, process, Ctx, FileTarget, Outcome, WatchedFolder};
use crate::resources::{self, Revs};
use crate::txn::{Options, Release};
use crate::{drive_save, duplicates, import_wizard, index, library_ops, rules};
use classify::{RulePack, Thresholds};
use file_registry::library::sha256_file;
use file_registry::{open_profile_db, Library, ProfileDb};
use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const UNIT: &str = "Physics/Unit 01 - Motion";
const IMAGE: &str = "geo_u02_s2.3_strata.png";
const SECTION: &str = "Physics/Unit 01 - Motion/Section 01.3 - Graphing Motion";

struct Bin(PathBuf);
impl Release for Bin {
    fn release(&self, src: &Path) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        let to = format!("{} {}", ulid::Ulid::new(), src.file_name().unwrap().to_string_lossy());
        fs::rename(src, self.0.join(to))
    }
}

struct Env {
    d: tempfile::TempDir,
    db: ProfileDb,
    lib: Library,
    pack: RulePack,
    downloads: WatchedFolder,
    bin: Bin,
}

fn env() -> Env {
    let d = tempfile::tempdir().unwrap();
    let mut db = open_profile_db(&d.path().join("p.db")).unwrap();
    let pack = RulePack::embedded();
    db.seed_from_rule_pack(&pack).unwrap();
    let drive = d.path().join("My Drive/SHULL Science");
    let folders = [
        SECTION,
        "Physics/Unit 02 - Forces",
        "Chemistry/Unit 01 - Matter",
        "Geology/Unit 01 - Rocks",
        "_Brand/Image Library/Geology",
    ];
    for f in folders {
        fs::create_dir_all(drive.join(f)).unwrap();
    }
    let lib = Library::in_drive(&drive, d.path().join("PC"))
        .unwrap()
        .with_courses(pack.courses.values().map(|c| (c.name.clone(), c.slug.clone())));
    let dl = d.path().join("Downloads");
    fs::create_dir_all(&dl).unwrap();
    let downloads =
        crate::watched::add(&db, &dl.to_string_lossy(), "downloads", false, None, 200).unwrap();
    let bin = Bin(d.path().join("bin"));
    Env { d, db, lib, pack, downloads, bin }
}

impl Env {
    fn ctx(&self) -> Ctx<'_> {
        Ctx {
            db: &self.db,
            lib: &self.lib,
            pack: Some(&self.pack),
            thresholds: Thresholds::default(),
            release: &self.bin,
            opts: Options::default(),
        }
    }
    fn revs(&self) -> Revs<'_> {
        Revs { db: &self.db, lib: &self.lib, pack: Some(&self.pack), release: &self.bin }
    }
    fn download(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let p = Path::new(&self.downloads.path).join(name);
        fs::write(&p, bytes).unwrap();
        p
    }
    /// A document that's in SHULL Science already, as the other PC would leave it.
    fn there(&self, rel: &str, bytes: &[u8]) -> PathBuf {
        let p = self.lib.root().join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        resources::sweep(&self.revs()).unwrap();
        p
    }
    fn drive(&self) -> BTreeMap<String, Vec<u8>> {
        files(self.lib.root())
    }
    fn listed(&self) -> Vec<String> {
        let mut q = self.db.conn.prepare("SELECT path FROM library_files ORDER BY path").unwrap();
        let v = q.query_map([], |r| r.get(0)).unwrap().flatten().collect();
        v
    }
    fn binned(&self) -> usize {
        fs::read_dir(&self.bin.0).map_or(0, |d| d.count())
    }
}

fn files(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut m = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            if e.path().is_dir() {
                stack.push(e.path());
            } else {
                let rel = e.path().strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                m.insert(rel, fs::read(e.path()).unwrap());
            }
        }
    }
    m
}

#[cfg(unix)]
fn same_file(p: &Path) -> u64 {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(p).unwrap().ino()
}
#[cfg(not(unix))]
fn same_file(_: &Path) -> u64 {
    0
}

#[test]
fn a_download_is_filed_once_and_only_then_leaves_downloads() {
    let e = env();
    let src = e.download("1.3 Lab - Motion Graphs (1).pdf", b"the lab");
    let o = process(&e.ctx(), &e.downloads, &src);
    let rel = format!("{SECTION}/P1.3 Lab - Motion Graphs.pdf");
    assert!(matches!(&o, Outcome::Filed { dest, .. } if *dest == rel), "{o:?}");
    assert_eq!(e.drive(), BTreeMap::from([(rel.clone(), b"the lab".to_vec())]));
    assert!(!src.exists());
    assert_eq!((e.binned(), e.listed()), (1, vec![rel.clone()]));
    let id = resources::file_by_path(&e.db, &rel).unwrap().expect("it has a history");
    assert_eq!(id.head.unwrap().sha, sha256_file(&e.lib.root().join(&rel)).unwrap());
    // The same bytes again: set aside on this PC, never a second copy in Google Drive.
    let again = e.download("1.3 Lab - Motion Graphs.pdf", b"the lab");
    let o = process(&e.ctx(), &e.downloads, &again);
    assert!(matches!(o, Outcome::Duplicate { .. }), "{o:?}");
    assert_eq!(e.drive().len(), 1);
    // And it's found again where it was set aside.
    let d = duplicates::list(&e.db, &e.lib).unwrap();
    assert_eq!(d.quarantined.len(), 1);
    let back = duplicates::put_back(&e.db, &e.lib, &d.quarantined[0].item_id, &e.bin).unwrap();
    assert_eq!(fs::read(back).unwrap(), b"the lab");
    assert_eq!(e.drive().len(), 1);
}

#[test]
fn a_newer_download_goes_into_the_same_document() {
    let e = env();
    let rel = format!("{SECTION}/P1.3 Lab - Motion Graphs.pdf");
    let dst = e.there(&rel, b"first");
    let file = same_file(&dst);
    let o = process(&e.ctx(), &e.downloads, &e.download("P1.3 Lab - Motion Graphs.pdf", b"second"));
    assert!(matches!(o, Outcome::Revised { older: false, .. }), "{o:?}");
    assert_eq!(e.drive(), BTreeMap::from([(rel, b"second".to_vec())]));
    assert_eq!(same_file(&dst), file, "Google keeps its link");
}

#[test]
fn a_download_cut_off_half_way_is_finished_and_never_lost() {
    let e = env();
    let big = vec![7u8; 200_000];
    let src = e.download("1.3 Lab - Motion Graphs.pdf", &big);
    drive_save::cut::next();
    let o = process(&e.ctx(), &e.downloads, &src);
    assert!(matches!(o, Outcome::Failed { .. }), "{o:?}");
    assert!(src.exists() && e.binned() == 0, "the download stays until the document is whole");
    // The next look finishes it, and the download is found to be the same document.
    resources::sweep(&e.revs()).unwrap();
    let rel = format!("{SECTION}/P1.3 Lab - Motion Graphs.pdf");
    assert_eq!(e.drive(), BTreeMap::from([(rel, big)]));
    let o = process(&e.ctx(), &e.downloads, &src);
    assert!(matches!(o, Outcome::Duplicate { .. }), "{o:?}");
    assert_eq!(e.drive().len(), 1);
}

#[test]
fn nothing_is_filed_beside_the_course_folders() {
    let e = env();
    let (home, before) = (e.lib.root().to_path_buf(), e.drive());
    let src = e.download("budget.xlsx", b"money");
    let xlsx = rules::RuleMatch { extension: Some("xlsx".into()), ..Default::default() };
    rules::add(&e.db, "Budget", &xlsx, "Other").unwrap();
    let o = process(&e.ctx(), &e.downloads, &src);
    assert!(matches!(&o, Outcome::Failed { error } if error == library_ops::IN_A_COURSE), "{o:?}");
    let r = library_ops::import(&e.db, &e.lib, &[src.clone()], "");
    assert_eq!(r[0].error.as_deref(), Some(library_ops::IN_A_COURSE));
    let lab = format!("{SECTION}/P1.3 Lab.pdf");
    e.there(&lab, b"lab");
    let r = library_ops::move_entries(&e.db, &e.lib, &[lab.clone()], "", &e.bin);
    assert_eq!(r[0].error.as_deref(), Some(library_ops::IN_A_COURSE));
    assert!(src.exists() && home.join(&lab).exists());
    fs::remove_file(home.join(&lab)).unwrap();
    assert_eq!(e.drive(), before);
}

#[test]
fn an_image_goes_to_the_image_library_and_isnt_followed_like_a_document() {
    let e = env();
    let o = process(&e.ctx(), &e.downloads, &e.download(IMAGE, b"a picture"));
    let rel = format!("_Brand/Image Library/Geology/{IMAGE}");
    assert!(matches!(&o, Outcome::Filed { dest, .. } if *dest == rel), "{o:?}");
    assert_eq!(e.drive(), BTreeMap::from([(rel, b"a picture".to_vec())]));
    assert!(e.listed().is_empty());
    assert_eq!(resources::sweep(&e.revs()).unwrap().missing, 0);
}

#[test]
fn dropped_in_and_moved_documents_stay_one_file() {
    let e = env();
    let src = e.d.path().join("worksheet.docx");
    fs::write(&src, b"sheet").unwrap();
    let r = library_ops::import(&e.db, &e.lib, &[src.clone()], UNIT);
    assert_eq!(r[0].error, None);
    let rel = format!("{UNIT}/worksheet.docx");
    assert_eq!(e.drive(), BTreeMap::from([(rel.clone(), b"sheet".to_vec())]));
    assert!(src.exists(), "the original stays");
    let r = library_ops::import(&e.db, &e.lib, &[src], UNIT);
    assert!(r[0].already_there, "{r:?}");
    // A move renames that one file, so Google keeps its link and its versions.
    resources::sweep(&e.revs()).unwrap();
    let file = same_file(&e.lib.root().join(&rel));
    let r = library_ops::move_entries(&e.db, &e.lib, &[rel], SECTION, &e.bin);
    assert_eq!(r[0].error, None);
    let to = format!("{SECTION}/worksheet.docx");
    assert_eq!(e.drive(), BTreeMap::from([(to.clone(), b"sheet".to_vec())]));
    assert_eq!(same_file(&e.lib.root().join(&to)), file);
    assert_eq!((e.listed(), e.binned()), (vec![to.clone()], 0));
    assert!(resources::file_by_path(&e.db, &to).unwrap().is_some());
}

#[test]
fn a_document_whose_save_was_cut_off_is_whole_before_it_is_moved() {
    let e = env();
    let src = e.d.path().join("big.docx");
    fs::write(&src, vec![5u8; 200_000]).unwrap();
    drive_save::cut::next();
    let r = library_ops::import(&e.db, &e.lib, &[src.clone()], UNIT);
    assert!(r[0].error.is_some());
    let r = library_ops::move_entries(&e.db, &e.lib, &[format!("{UNIT}/big.docx")], SECTION, &e.bin);
    assert_eq!(r[0].error, None);
    let whole = BTreeMap::from([(format!("{SECTION}/big.docx"), fs::read(&src).unwrap())]);
    assert_eq!(e.drive(), whole);
    drive_save::finish(&e.db, &e.lib);
    assert_eq!(e.drive(), whole, "and it isn't made a second time");
}

#[test]
fn find_and_import_keeps_undecided_files_on_this_pc() {
    let e = env();
    let usb = e.d.path().join("USB");
    fs::create_dir_all(&usb).unwrap();
    fs::write(usb.join("1.3 Lab - Motion Graphs.pdf"), b"lab").unwrap();
    fs::write(usb.join("scan0001.pdf"), b"mystery").unwrap();
    let roots =
        vec![import_wizard::ScanRoot { path: usb.to_string_lossy().into(), kind: "drive".into() }];
    let plan = || {
        let (found, trunc) = import_wizard::scan(&roots, e.lib.root(), false, &|_, _| {});
        index::refresh(&e.db, &e.lib).unwrap();
        let t = Thresholds::default();
        import_wizard::plan(&e.db, &e.lib, Some(&e.pack), t, roots.clone(), found, trunc)
    };
    let run = |p: &import_wizard::ImportPlan| {
        let req = import_wizard::ExecuteRequest {
            ids: p.items.iter().map(|i| i.id).collect(),
            mode: "organize".into(),
            target: None,
            cleanup_downloads: false,
            merge_contents: false,
        };
        import_wizard::execute(&e.db, &e.lib, p, &req, &e.bin, &|_, _| {})
    };
    let r = run(&plan());
    assert_eq!((r.filed, r.to_sort, r.errors.len()), (1, 1, 0), "{r:?}");
    let lab = format!("{SECTION}/P1.3 Lab - Motion Graphs.pdf");
    assert_eq!(e.drive(), BTreeMap::from([(lab.clone(), b"lab".to_vec())]));
    let waiting = crate::inbox(&e.db).unwrap();
    assert_eq!(waiting.len(), 1);
    let at = PathBuf::from(&waiting[0].src_path);
    assert!(at.starts_with(e.lib.on_this_pc()) && !at.starts_with(e.lib.root()));
    assert_eq!(fs::read(&at).unwrap(), b"mystery");
    // The same flash drive again brings nothing in twice.
    let again = plan();
    assert!(again.items.iter().all(|i| i.bucket == import_wizard::Bucket::InLibrary), "{again:#?}");
    assert_eq!(run(&again).to_sort, 0);
    // Filing it from the Inbox puts it in the course folder that was chosen.
    let t = FileTarget::Folder {
        folder: UNIT.into(),
        new_name: None,
        remember_extension: false,
    };
    file_item(&e.ctx(), &waiting[0].id, &t).unwrap();
    assert_eq!(e.drive().len(), 2);
    assert!(e.drive().contains_key(&format!("{UNIT}/scan0001.pdf")));
}

#[test]
fn clearing_copies_keeps_every_unit_and_section_folder() {
    let e = env();
    e.there(&format!("{SECTION}/P1.3 Lab.pdf"), b"lab");
    e.there("Physics/Unit 02 - Forces/Section 02.1 - Free-Body/P1.3 Lab (2).pdf", b"lab");
    let plan = duplicates::cleanup_plan(&e.db, &e.lib).unwrap();
    assert_eq!((plan.files, plan.empty_folders.len()), (1, 0), "{plan:#?}");
    let keep: Vec<_> = plan
        .groups
        .iter()
        .map(|g| duplicates::KeepChoice { sha256: g.sha256.clone(), keep: g.keep.clone() })
        .collect();
    let r = duplicates::cleanup_apply(&e.db, &e.lib, &keep, &e.bin, |_, _| {});
    assert_eq!((r.removed, r.folders), (1, 0), "{r:?}");
    assert_eq!(e.drive().keys().collect::<Vec<_>>(), [&format!("{SECTION}/P1.3 Lab.pdf")]);
    assert!(e.lib.root().join("Physics/Unit 02 - Forces/Section 02.1 - Free-Body").is_dir());
}

/// `_` stands for any letter in a database search: moving `Unit_1` must not take `Unit 1` along.
#[test]
fn moving_a_folder_changes_only_the_records_under_it() {
    let e = env();
    e.there("Physics/Unit_1/a.docx", b"a");
    e.there("Physics/Unit 1/b.docx", b"b");
    let r = library_ops::move_entries(&e.db, &e.lib, &["Physics/Unit_1".into()], "Chemistry", &e.bin);
    assert_eq!(r[0].error, None);
    let now = ["Chemistry/Unit_1/a.docx", "Physics/Unit 1/b.docx"];
    assert_eq!(e.listed(), now);
    for p in now {
        assert!(resources::file_by_path(&e.db, p).unwrap().is_some(), "{p}");
    }
}
