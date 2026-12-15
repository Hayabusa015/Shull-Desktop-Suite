//! Explicitly linked Drive for Desktop folders. A library ID belongs to the link,
//! never to the local database. Immutable content and one catalog per writer keep
//! offline edits separate. Never mirror a delete or replace a divergent copy.
use crate::{
    backup,
    resources::{self, Revs},
};
use drive_provider::{Manifest, ManifestFile, ManifestRevision};
use file_registry::{
    library::{sha256_file, validate_name},
    ProfileDb,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
};

mod follow;
pub use follow::{follow, keep, FollowResult, Move};

const LINK: &str = "sync.library";
const REPORT: &str = "sync.result";
const MARKER: &str = "library.json";
/// The rule sets the other linked PCs have already brought their libraries in line with.
const PEER_RULES: &str = "sync.peer_rules";

/// What this PC tells the others, beside its catalog (`<device>.state`). Older versions ignore it.
#[derive(Serialize, Deserialize, Default, PartialEq)]
struct PeerState {
    /// The WorkWork rules this library follows: after a renumbering is applied (or left as is) on one
    /// PC, the other PC gets the renames through sync instead of offering the same renumbering again.
    #[serde(default)]
    renumbered: Option<String>,
}

/// Another linked PC already followed (or left as is) the renumbering for these rules.
pub fn peer_followed(db: &ProfileDb, commit: &str) -> bool {
    link(db).is_some()
        && resources::setting(db, PEER_RULES)
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .is_some_and(|v| v.iter().any(|c| c == commit))
}

fn exchange_state(r: &Revs, folder: &Path, device: &str) -> Result<()> {
    let mine = PeerState {
        renumbered: crate::renumber::checked_commit(r.db),
    };
    let own = folder.join(format!("{device}.state"));
    let bytes = serde_json::to_vec(&mine).map_err(err)?;
    if fs::read(&own).ok().as_ref() != Some(&bytes) {
        let tmp = folder.join(format!("{}.tmp", uid()));
        fs::write(&tmp, &bytes).map_err(err)?;
        fs::rename(tmp, own).map_err(err)?;
    }
    let mut peers = Vec::new();
    for entry in fs::read_dir(folder).map_err(err)? {
        let path = entry.map_err(err)?.path();
        if path.extension().and_then(|s| s.to_str()) != Some("state")
            || path.file_stem().and_then(|s| s.to_str()) == Some(device)
        {
            continue;
        }
        let Ok(md) = fs::symlink_metadata(&path) else { continue };
        if !md.is_file() || md.len() > 4096 {
            continue;
        }
        if let Some(c) = fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice::<PeerState>(&b).ok())
            .and_then(|s| s.renumbered)
            .filter(|c| c.len() <= 128)
        {
            peers.push(c);
        }
    }
    peers.sort();
    peers.dedup();
    save(r.db, PEER_RULES, &peers)
}
type Result<T> = std::result::Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn uid() -> String {
    ulid::Ulid::new().to_string()
}
fn valid(s: &str) -> bool {
    ulid::Ulid::from_string(s).is_ok() && s.len() == 26
}
#[derive(Serialize, Deserialize, PartialEq)]
struct Marker {
    id: String,
    teaching: bool,
    format: u8,
}
#[derive(Serialize, Deserialize)]
pub struct Link {
    pub folder: PathBuf,
    marker: Marker,
}
#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Report {
    pub sent: usize,
    pub received: usize,
    pub issues: Vec<String>,
    pub checked: String,
    /// Documents in another place on the other PC, waiting for Matt to move them here too (or keep
    /// them where they are). Nothing moves until he chooses.
    #[serde(default)]
    pub moves: Vec<follow::Move>,
}
pub fn link(db: &ProfileDb) -> Option<Link> {
    serde_json::from_str(&resources::setting(db, LINK)?).ok()
}
pub fn status(db: &ProfileDb) -> serde_json::Value {
    let folder = link(db).map(|l| l.folder);
    let report =
        resources::setting(db, REPORT).and_then(|s| serde_json::from_str::<Report>(&s).ok());
    serde_json::json!({"folder":folder,"report":report})
}
fn regular(p: &Path) -> Result<()> {
    let md = fs::symlink_metadata(p).map_err(err)?;
    if !md.is_file() {
        return Err("Expected a regular file in the linked folder.".into());
    }
    Ok(())
}
fn read_marker(folder: &Path) -> Result<Marker> {
    let p = folder.join(MARKER);
    regular(&p).map_err(|_| {
        "Library unavailable. Check Drive for Desktop and wait for the folder to sync."
    })?;
    let m: Marker = serde_json::from_slice(&fs::read(p).map_err(err)?).map_err(err)?;
    if !valid(&m.id) || m.format != 1 {
        return Err("Unknown library format.".into());
    }
    Ok(m)
}
/// The Home and school folder at `folder`, if it is one: `Some(true)` for a teaching library's
/// folder, `Some(false)` for a personal one. Reads only its marker file.
pub fn marker_kind(folder: &Path) -> Option<bool> {
    read_marker(folder).ok().map(|m| m.teaching)
}
fn save(db: &ProfileDb, key: &str, value: &impl Serialize) -> Result<()> {
    resources::set_setting(db, key, &serde_json::to_string(value).map_err(err)?).map_err(err)
}
pub fn configure(
    db: &ProfileDb,
    folder: Option<&Path>,
    teaching: bool,
    create: bool,
) -> Result<()> {
    let Some(folder) = folder else {
        save(db, LINK, &())?;
        return save(db, REPORT, &());
    };
    drive_provider::check_destination_name(&folder.to_string_lossy()).map_err(err)?;
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Choose an existing folder.".into());
    }
    if create {
        if fs::read_dir(folder).map_err(err)?.next().is_some() {
            return Err("Create a new empty folder in My Drive, or connect to an existing File Butler library.".into());
        }
        let mut file = fs::File::create_new(folder.join(MARKER)).map_err(err)?;
        let marker = Marker {
            id: uid(),
            teaching,
            format: 1,
        };
        file.write_all(&serde_json::to_vec(&marker).map_err(err)?)
            .map_err(err)?;
        file.sync_all().map_err(err)?;
    }
    let marker = read_marker(folder)?;
    if marker.teaching != teaching {
        return Err("Teaching and personal files need separate sync folders.".into());
    }
    save(db, REPORT, &())?;
    save(
        db,
        LINK,
        &Link {
            folder: folder.to_owned(),
            marker,
        },
    )
}

fn safe_path(path: &str) -> Result<()> {
    for part in path.split('/') {
        if part.is_empty() || part.starts_with('.') || part.contains('\\') || part.starts_with("~$")
        {
            return Err("Hidden or invalid path.".into());
        }
        validate_name(part).map_err(err)?;
    }
    Ok(())
}
fn validate(f: &ManifestFile) -> Result<&ManifestRevision> {
    safe_path(&f.path)?;
    if !valid(&f.id)
        || !valid(&f.variant_id)
        || !f.extension.chars().all(|c| c.is_ascii_alphanumeric())
        || f.extension.len() > 16
    {
        return Err("Invalid file identity.".into());
    }
    let mut ids = HashSet::new();
    for rev in &f.revisions {
        if rev.size < 0
            || !valid(&rev.id)
            || rev.parent.as_ref().is_some_and(|p| !valid(p))
            || !ids.insert(&rev.id)
            || rev.sha256.len() != 64
            || !rev.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("Invalid revision in linked library.".into());
        }
    }
    f.revisions
        .iter()
        .find(|v| Some(&v.id) == f.head_revision_id.as_ref())
        .ok_or("Incomplete file record.".into())
}

fn blob(folder: &Path, sha: &str) -> PathBuf {
    folder.join(format!("{sha}.data"))
}
// Sync runs in the background. Rehash changed blobs, without rereading the
// entire linked library every cycle. Incoming files are always checked again.
fn verified_blob(path: &Path, sha: &str) -> Result<bool> {
    use std::sync::{Mutex, OnceLock};
    use std::time::SystemTime;
    static VERIFIED: OnceLock<Mutex<HashMap<PathBuf, SystemTime>>> = OnceLock::new();
    let cache = VERIFIED.get_or_init(Default::default);
    let modified = fs::metadata(path).map_err(err)?.modified().ok();
    if let Some(stamp) = modified {
        if cache.lock().map_err(err)?.get(path) == Some(&stamp) {
            return Ok(true);
        }
    }
    if sha256_file(path).map_err(err)? != sha {
        return Ok(false);
    }
    if let Some(stamp) = modified {
        let mut entries = cache.lock().map_err(err)?;
        if entries.len() >= 50_000 {
            entries.clear();
        }
        entries.insert(path.to_owned(), stamp);
    }
    Ok(true)
}

fn publish(folder: &Path, r: &Revs, m: &mut Manifest, report: &mut Report) -> Result<()> {
    for f in &mut m.files {
        f.remote_id = None;
        let head = validate(f)?;
        let to = blob(folder, &head.sha256);
        if to.exists() {
            regular(&to)?;
            if fs::metadata(&to).map_err(err)?.len() != head.size as u64 {
                return Err(format!("{}: incomplete linked copy. Check Drive.", f.path));
            }
            if !verified_blob(&to, &head.sha256)? {
                return Err(format!("{}: linked copy failed verification. Check Drive.", f.path));
            }
            continue;
        }
        let src = r.lib.resolve(&f.path).map_err(err)?;
        regular(&src)?;
        let tmp = folder.join(format!("{}.tmp", uid()));
        let result: Result<()> = (|| {
            fs::copy(&src, &tmp).map_err(err)?;
            if sha256_file(&tmp).map_err(err)? != head.sha256 {
                return Err(format!("{} changed during sync. Retrying.", f.path));
            }
            fs::rename(&tmp, &to).map_err(err)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result?;
        report.sent += 1;
    }
    // The catalog only changes when the resources change.
    m.written_at.clear();
    Ok(())
}

fn receive(
    r: &Revs,
    folder: &Path,
    m: &Manifest,
    f: &ManifestFile,
    moves: &mut Vec<Move>,
) -> Result<bool> {
    let rev = validate(f)?;
    let dest = r.lib.resolve(&f.path).map_err(err)?;
    let local:Option<(String,String,String,bool,u32)>=r.db.conn.query_row(
 "SELECT f.current_path,v.id,rv.id,r.archived,f.location_seq FROM resource_files f JOIN variants v ON f.variant_id=v.id JOIN resources r ON r.id=v.resource_id JOIN revisions rv ON rv.id=f.current_revision_id WHERE f.id=?1",
 [&f.id],|x|Ok((x.get(0)?,x.get(1)?,x.get(2)?,x.get(3)?,x.get(4)?))).optional().map_err(err)?;
    let src = blob(folder, &rev.sha256);
    if local.as_ref().map_or(true, |(_, _, id, _, _)| *id != rev.id) {
        let mut check =
            r.db.conn
                .prepare("SELECT resource_file_id,sha256 FROM revisions WHERE id=?1")
                .map_err(err)?;
        for v in &f.revisions {
            let prior = check
                .query_row([&v.id], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .optional()
                .map_err(err)?;
            if prior.is_some_and(|(file, sha)| file != f.id || sha != v.sha256) {
                return Err("Inconsistent revision identity. Check both copies.".into());
            }
        }
    }
    if let Some((path, variant, head, archived, seq)) = local {
        if archived {
            return Ok(false);
        }
        if variant != f.variant_id {
            return Err("Different locations. Review both copies.".into());
        }
        if path != f.path {
            // The copy with the higher move count has the newer place. A lower count means this PC
            // moved it since: the other PC is offered this PC's place instead. Content waits until
            // both copies are in the same place.
            if f.location_seq >= seq {
                moves.push(Move {
                    file_id: f.id.clone(),
                    from: path,
                    to: f.path.clone(),
                    seq: f.location_seq,
                    both: f.location_seq == seq,
                });
            }
            return Ok(false);
        }
        if f.location_seq > seq {
            r.db.conn
                .execute(
                    "UPDATE resource_files SET location_seq=?1 WHERE id=?2",
                    params![f.location_seq, f.id],
                )
                .map_err(err)?;
        }
        if head == rev.id {
            return Ok(false);
        }
        // A slow PC must never roll a newer local version back.
        if r.db
            .conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM revisions WHERE id=?1 AND resource_file_id=?2)",
                params![rev.id, f.id],
                |x| x.get::<_, bool>(0),
            )
            .map_err(err)?
        {
            return Ok(false);
        }
        let mut chain = Vec::new();
        let mut cursor = rev;
        while cursor.id != head {
            if chain.len() >= f.revisions.len() {
                return Err("Invalid revision chain.".into());
            }
            chain.push(cursor);
            cursor=f.revisions.iter().find(|v|Some(&v.id)==cursor.parent.as_ref()).ok_or("Both PCs edited this file. Both versions are kept. Review the originals before continuing.")?;
        }
        regular(&dest)?;
        regular(&src)?;
        if sha256_file(&dest).map_err(err)? != cursor.sha256 {
            return Err("Local edits detected. Recheck after saving.".into());
        }
        if sha256_file(&src).map_err(err)? != rev.sha256 {
            return Err("Waiting for the matching Drive copy.".into());
        }
        for v in chain.iter().rev().take(chain.len() - 1) {
            r.db.conn.execute("INSERT OR IGNORE INTO revisions (id,resource_file_id,parent_revision_id,sha256,size,device_id,observed_at,provenance,state,file_name) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'archived',?9)",params![v.id,f.id,v.parent,v.sha256,v.size,v.device_id,v.observed_at,v.provenance,v.file_name]).map_err(err)?;
        }
        resources::apply_synced(r, &f.id, &src, &rev.sha256, &rev.id, &head)?;
        if chain.len() > 1 {
            r.db.conn.execute("UPDATE revisions SET parent_revision_id=?1 WHERE id=?2 AND resource_file_id=?3",params![rev.parent,rev.id,f.id]).map_err(err)?;
        }
    } else {
        if dest.exists() {
            return Err("Same name, different file. Both copies kept.".into());
        }
        regular(&src)?;
        if sha256_file(&src).map_err(err)? != rev.sha256 {
            return Err("Waiting for Drive to finish copying.".into());
        }
        let mut one = m.clone();
        one.files = vec![f.clone()];
        one.variants.retain(|v| v.id == f.variant_id);
        if one.variants.len() != 1 {
            return Err("Invalid document variant.".into());
        }
        let parent = dest.parent().ok_or("Missing parent")?;
        fs::create_dir_all(parent).map_err(err)?;
        let tmp = parent.join(format!(".{}.butler-tmp", uid()));
        let result: Result<()> = (|| {
            fs::copy(&src, &tmp).map_err(err)?;
            if sha256_file(&tmp).map_err(err)? != rev.sha256 {
                return Err("Downloaded bytes changed.".into());
            }
            // Create without replacing a file which appeared during the transfer.
            fs::hard_link(&tmp, &dest).map_err(err)?;
            match backup::rebuild(r.db, r.lib, None, &[one]) {
                Ok(st) if st.files == 1 => {
                    r.db.conn
                        .execute(
                            "UPDATE resource_files SET location_seq=?1 WHERE id=?2",
                            params![f.location_seq, f.id],
                        )
                        .map_err(err)?;
                    Ok(())
                }
                _ => Err("File preserved on disk. Check for an existing library entry.".into()),
            }
        })();
        let _ = fs::remove_file(tmp);
        result?;
        let _ = crate::index::add(r.db, r.lib, &f.path);
    }
    let _ = r.db.log_activity(
        "sync.received",
        &format!("Received {}", f.path),
        Some(&f.id),
    );
    Ok(true)
}

pub fn cycle(r: &Revs, l: &Link) -> Result<Report> {
    let folder = &l.folder;
    if file_registry::paths::overlaps(folder, r.lib.root()) {
        return Err("The linked folder overlaps this library.".into());
    }
    if read_marker(folder)? != l.marker || l.marker.teaching != r.pack.is_some() {
        return Err("Wrong library. Reconnect the original folder.".into());
    }
    let mut report = Report::default();
    let device = resources::device_id(r.db);
    let own = folder.join(format!("{device}.catalog"));
    let mut incoming: HashMap<String, Vec<(Manifest, ManifestFile)>> = HashMap::new();
    for entry in fs::read_dir(folder).map_err(err)? {
        let path = entry.map_err(err)?.path();
        if path == own || path.extension().and_then(|s| s.to_str()) != Some("catalog") {
            continue;
        }
        regular(&path)?;
        let docs: Vec<Manifest> =
            serde_json::from_slice(&fs::read(&path).map_err(err)?).map_err(err)?;
        for mut m in docs {
            if m.profile_id != l.marker.id
                || !valid(&m.resource.id)
                || m.format != drive_provider::MANIFEST_FORMAT
            {
                return Err("A catalog belongs to another library.".into());
            }
            for f in std::mem::take(&mut m.files) {
                validate(&f)?;
                incoming
                    .entry(f.id.clone())
                    .or_default()
                    .push((m.clone(), f));
            }
        }
    }
    for entries in incoming.values() {
        // Multiple peers can have identical content but different move histories.
        // Choose the newest location before deduplicating equal revision IDs.
        let mut candidates: Vec<_> = entries.iter().collect();
        candidates.sort_by_key(|(_, file)| std::cmp::Reverse(file.location_seq));
        let mut heads = HashSet::new();
        let tips: Vec<_> = candidates
            .into_iter()
            .filter(|(_, f)| {
                let id = f.head_revision_id.as_ref().unwrap();
                heads.insert(id)
                    && !entries.iter().any(|(_, other)| {
                        other.head_revision_id != f.head_revision_id
                            && other.revisions.iter().any(|v| &v.id == id)
                    })
            })
            .collect();
        if tips.len() != 1 {
            report.issues.push(format!(
                "{}: conflicting copies on other PCs.",
                entries[0].1.path
            ));
            continue;
        }
        let (m, f) = tips[0];
        if entries.iter().any(|(_, peer)| {
            peer.head_revision_id == f.head_revision_id
                && peer.location_seq == f.location_seq
                && peer.path != f.path
        }) {
            report.issues.push(format!("{}: conflicting locations on other PCs.", f.path));
            continue;
        }
        match receive(r, folder, m, f, &mut report.moves) {
            Ok(true) => report.received += 1,
            Ok(false) => {}
            Err(e) => report.issues.push(format!("{}: {e}", f.path)),
        }
    }
    let mut stmt =
        r.db.conn
            .prepare("SELECT id FROM resources WHERE archived=0 ORDER BY id")
            .map_err(err)?;
    let ids = stmt
        .query_map([], |x| x.get::<_, String>(0))
        .map_err(err)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(err)?;
    drop(stmt);
    let mut docs = Vec::new();
    let mut failed = HashSet::new();
    for id in ids {
        let mut m = backup::manifest(r.db, &l.marker.id, &id)?;
        if m.files.is_empty() {
            continue;
        }
        if let Err(error) = publish(folder, r, &mut m, &mut report) {
            report.issues.push(format!("{}: {error}", m.resource.title));
            failed.insert(id);
            continue;
        }
        docs.push(m);
    }
    // Keep the last published entries for locked or incomplete documents.
    if !failed.is_empty() && own.exists() {
        regular(&own)?;
        let prior: Vec<Manifest> =
            serde_json::from_slice(&fs::read(&own).map_err(err)?).map_err(err)?;
        docs.extend(
            prior
                .into_iter()
                .filter(|m| failed.contains(&m.resource.id)),
        );
        docs.sort_by(|a, b| a.resource.id.cmp(&b.resource.id));
    }
    let bytes = serde_json::to_vec(&docs).map_err(err)?;
    if fs::read(&own).ok().as_ref() != Some(&bytes) {
        let tmp = folder.join(format!("{}.tmp", uid()));
        fs::write(&tmp, bytes).map_err(err)?;
        fs::rename(tmp, own).map_err(err)?;
    }
    if let Err(e) = exchange_state(r, folder, &device) {
        report.issues.push(format!("Couldn't share renumbering status: {e}"));
    }
    report.moves.sort_by(|a, b| a.to.cmp(&b.to));
    Ok(report)
}
pub fn run(r: &Revs) -> Option<Report> {
    let l = link(r.db)?;
    let mut report = cycle(r, &l).unwrap_or_else(|e| Report {
        issues: vec![e],
        ..Report::default()
    });
    report.checked = file_registry::time::now_rfc3339();
    let _ = save(r.db, REPORT, &report);
    Some(report)
}

/// Take documents Matt has dealt with (moved here too, or kept) out of the last check's list, so it
/// doesn't show them again before the next check.
pub fn forget_moves(db: &ProfileDb, file_ids: &[String]) -> Result<()> {
    let Some(mut report) =
        resources::setting(db, REPORT).and_then(|s| serde_json::from_str::<Report>(&s).ok())
    else {
        return Ok(());
    };
    report.moves.retain(|m| !file_ids.contains(&m.file_id));
    save(db, REPORT, &report)
}

// Content Factory can ask for a fresh check, but cannot choose any file or folder. The answer
// (`sync-status.json`) holds the count of problems and, since 0.8.6, each problem's line ("<path or
// title>: <what>"), so Content Factory only stops a revision for a problem with that document.
pub fn request(db: &ProfileDb) -> Option<(PathBuf, String)> {
    let (path, true) = crate::jobs::outbox(db)? else {
        return None;
    };
    let dir = PathBuf::from(path);
    let file = dir.join("sync-request.txt");
    let md = fs::symlink_metadata(&file).ok()?;
    if !md.is_file() || md.len() > 64 {
        return None;
    }
    let nonce = fs::read_to_string(&file).ok()?;
    if nonce.is_empty()
        || !nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return None;
    }
    Some((dir, nonce))
}

pub fn acknowledge(r: &Revs, nonce: Option<&str>, report: Option<&Report>) -> Result<()> {
    if r.pack.is_none() {
        return Ok(());
    }
    let Some((path, true)) = crate::jobs::outbox(r.db) else {
        return Ok(());
    };
    let dir = PathBuf::from(path);
    let status = dir.join("sync-status.json");
    if report.is_none() && !status.exists() {
        return Ok(());
    }
    let ctx = crate::Ctx {
        db: r.db,
        lib: r.lib,
        pack: r.pack,
        release: r.release,
        thresholds: crate::watched::thresholds(r.db),
        opts: crate::txn::Options::default(),
    };
    crate::jobs::filing::write_library_index(&ctx, &dir)?;
    let body = serde_json::json!({"enabled":report.is_some(),"nonce":nonce,"checked":report.map(|v|&v.checked),"issues":report.map(|v|v.issues.len()).unwrap_or(0),"issueList":report.map(|v|&v.issues)});
    let tmp = dir.join(format!(".{}.tmp", uid()));
    fs::write(&tmp, body.to_string()).map_err(err)?;
    fs::rename(tmp, status).map_err(err)
}
