//! Keep the approved batch, including parking moves, until it finishes or is undone.
//! Intent is saved before each rename. Recovery only reconciles a verified move; it never
//! overwrites a file or infers another migration from partially changed unit numbers.
use super::*;
use file_registry::library::{sha256_file, validate_name};
use sha2::{Digest, Sha256};

const BATCH: &str = "renumber.batch";

#[derive(Clone, Serialize, Deserialize)]
struct Item {
    original: String,
    current: String,
    to: String,
    kind: String,
    /// The folder it moves into (tracked as folders above it move). None: renamed in place.
    #[serde(default)]
    dest: Option<String>,
    /// For a move, the folder it came from (tracked the same way), for Undo.
    #[serde(default)]
    home: Option<String>,
}

impl Item {
    /// Where it ends up: `to` in its destination folder, or in its own folder.
    fn target(&self) -> String {
        join(self.dest.as_deref().unwrap_or(parent(&self.current)), &self.to)
    }
    fn done(&self) -> bool {
        self.current == self.target()
    }
    /// Where Undo puts it back.
    fn origin(&self) -> String {
        join(self.home.as_deref().unwrap_or(parent(&self.current)), last(&self.original))
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Step {
    from: String,
    to: String,
    fingerprint: String,
}

#[derive(Serialize, Deserialize)]
struct Batch {
    items: Vec<Item>,
    commit: String,
    checked_before: Option<String>,
    undoing: bool,
    finished: bool,
    step: Option<Step>,
    /// Folders this batch made for moves, outermost first. Undo removes the ones left empty.
    #[serde(default)]
    created: Vec<String>,
}

fn load(db: &ProfileDb) -> Result<Option<Batch>, String> {
    let json: Option<String> = db
        .conn
        .query_row(
            "SELECT value_json FROM profile_settings WHERE key=?1",
            [BATCH],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    json.map(|j| serde_json::from_str(&j).map_err(|e| format!("Can't read the saved renames: {e}")))
        .transpose()
}

fn save(db: &ProfileDb, b: &Batch) -> Result<(), String> {
    let json = serde_json::to_string(b).map_err(|e| e.to_string())?;
    db.conn.execute(
        "INSERT INTO profile_settings (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
        params![BATCH, json],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

// Include the whole directory, including hidden entries, before parking or renaming it. Refuse
// links rather than reading outside the library. A changed/unrecognisable interrupted move stops.
fn fingerprint(lib: &Library, rel: &str) -> Result<String, String> {
    let path = lib.resolve(rel).map_err(|e| e.to_string())?;
    let md = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if md.file_type().is_symlink() {
        return Err(format!("{rel}: links cannot be renumbered"));
    }
    if md.is_file() {
        return sha256_file(&path).map_err(|e| e.to_string());
    }
    let mut names = fs::read_dir(&path)
        .map_err(|e| e.to_string())?
        .map(|e| e.map(|e| e.file_name()))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    names.sort();
    let mut hash = Sha256::new();
    hash.update(b"directory\0");
    for name in names {
        let name = name.to_str().ok_or("A file name isn't valid Unicode")?;
        hash.update(name.as_bytes());
        hash.update([0]);
        hash.update(fingerprint(lib, &join(rel, name))?.as_bytes());
    }
    Ok(hex::encode(hash.finalize()))
}

fn moved(db: &ProfileDb, b: &mut Batch, from: &str, to: &str) {
    library_ops::reindex_prefix(db, from, to);
    let prefix = format!("{from}/");
    let follow = |p: &mut String| {
        if p == from {
            *p = to.into();
        } else if p.starts_with(&prefix) {
            *p = format!("{to}{}", &p[from.len()..]);
        }
    };
    for item in &mut b.items {
        follow(&mut item.current);
        if let Some(d) = item.dest.as_mut() {
            follow(d);
        }
        if let Some(h) = item.home.as_mut() {
            follow(h);
        }
    }
    for c in &mut b.created {
        follow(c);
    }
}

fn recover(db: &ProfileDb, lib: &Library, b: &mut Batch) -> Result<(), String> {
    let Some(step) = b.step.clone() else {
        return Ok(());
    };
    let from = lib.resolve(&step.from).map_err(|e| e.to_string())?;
    if from.exists() && fingerprint(lib, &step.from)? == step.fingerprint {
        // The rename did not happen (including a destination that appeared meanwhile).
    } else if !from.exists()
        && fingerprint(lib, &step.to).ok().as_deref() == Some(step.fingerprint.as_str())
    {
        moved(db, b, &step.from, &step.to);
    } else {
        return Err(format!("An interrupted rename from {} to {} cannot be verified. Nothing else was renamed; restore the expected file before retrying.", step.from, step.to));
    }
    b.step = None;
    save(db, b)
}

fn pending(b: &Batch) -> Vec<RenumberItem> {
    b.items
        .iter()
        .filter(|i| !i.done())
        .map(|i| RenumberItem {
            path: i.current.clone(),
            to: i.to.clone(),
            dest: i.dest.clone(),
        })
        .collect()
}

fn undo(b: &Batch) -> Vec<RenumberItem> {
    b.items
        .iter()
        .filter(|i| i.current != i.origin())
        .map(|i| RenumberItem {
            path: i.current.clone(),
            to: last(&i.original).into(),
            dest: i.home.clone(),
        })
        .collect()
}

pub(super) fn plan(
    db: &ProfileDb,
    lib: &Library,
    pack: &RulePack,
) -> Result<Option<RenumberPlan>, String> {
    let Some(mut b) = load(db)? else {
        return Ok(None);
    };
    recover(db, lib, &mut b)?;
    if b.finished {
        return Ok(None);
    }
    if pending(&b).is_empty() {
        for i in &b.items {
            refresh_identities(db, Some(pack), &i.current);
        }
        finish(db, &mut b)?;
        return Ok(None);
    }
    let rows = b
        .items
        .iter()
        .filter(|i| !i.done())
        .map(|i| match &i.dest {
            Some(d) if d != parent(&i.current) => move_row(&i.current, last(&i.current), &i.to, &i.kind, d),
            _ => row(&i.current, last(&i.current), &i.to, &i.kind, "rename", None),
        })
        .collect();
    Ok(Some(RenumberPlan {
        from_commit: String::new(),
        to_commit: b.commit,
        moves: vec![],
        sections: vec![],
        rows,
    }))
}

pub(super) fn dismiss(db: &ProfileDb, pack: &RulePack) -> Result<(), String> {
    if load(db)?.is_some_and(|b| !b.finished) {
        return Err("Finish or undo the pending renames before dismissing them.".into());
    }
    mark_checked(db, pack).map_err(|e| e.to_string())
}

fn new_batch(
    db: &ProfileDb,
    lib: &Library,
    pack: Option<&RulePack>,
    items: &[RenumberItem],
) -> Result<Batch, String> {
    if pack.is_some_and(|p| {
        setting(db, CHECKED)
            .and_then(|j| serde_json::from_str::<String>(&j).ok())
            .is_some_and(|commit| commit == p.commit)
            && !super::leftover::covers(db, lib, p, items)
    }) {
        return Err("These rules were already applied. Refresh the renumber preview.".into());
    }
    let mut sources = HashSet::new();
    let mut targets = HashSet::new();
    let mut entries = vec![];
    let relative = |p: &str| {
        !p.contains('\\') && !p.split('/').any(|p| p == "." || p == ".." || p.is_empty())
    };
    for i in items {
        // A move into its own folder is a rename in place.
        let dest = i.dest.clone().filter(|d| d != parent(&i.path));
        if dest.is_none() && last(&i.path) == i.to {
            continue;
        }
        validate_name(&i.to).map_err(|e| e.to_string())?;
        let path = lib.resolve(&i.path).map_err(|e| e.to_string())?;
        if !path.exists() || path == lib.root() {
            return Err(format!("{}: not found", i.path));
        }
        if !relative(&i.path) {
            return Err("Renames need library-relative paths with forward slashes.".into());
        }
        if let Some(d) = &dest {
            if !relative(d) {
                return Err("Moves need library-relative folders with forward slashes.".into());
            }
            for part in d.split('/') {
                validate_name(part).map_err(|e| e.to_string())?;
            }
            let abs = lib.resolve(d).map_err(|e| e.to_string())?;
            if abs.starts_with(&path) {
                return Err(format!("{}: a folder can't move into itself", i.path));
            }
            if abs.exists() && !abs.is_dir() {
                return Err(format!("{d} isn't a folder"));
            }
        }
        let target = join(dest.as_deref().unwrap_or(parent(&i.path)), &i.to);
        if i.path.eq_ignore_ascii_case(&target) {
            return Err("A unit renumbering cannot be a case-only rename.".into());
        }
        if !sources.insert(i.path.to_lowercase()) || !targets.insert(target.to_lowercase()) {
            return Err(
                "Two renames use the same source or destination. Refresh the preview.".into(),
            );
        }
        entries.push(Item {
            original: i.path.clone(),
            current: i.path.clone(),
            to: i.to.clone(),
            kind: if path.is_dir() { "folder" } else { "file" }.into(),
            home: dest.as_ref().map(|_| parent(&i.path).to_string()),
            dest,
        });
    }
    entries.sort_by(|a, b| {
        depth(&b.original)
            .cmp(&depth(&a.original))
            .then(a.original.cmp(&b.original))
    });
    let checked_before = db
        .conn
        .query_row(
            "SELECT value_json FROM profile_settings WHERE key=?1",
            [CHECKED],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(Batch {
        items: entries,
        commit: pack.map_or(String::new(), |p| p.commit.clone()),
        checked_before,
        undoing: false,
        finished: false,
        step: None,
        created: vec![],
    })
}

/// Make the folders a move needs, recording each one before the batch goes on.
fn make_folders(db: &ProfileDb, lib: &Library, b: &mut Batch, dir: &str) -> Result<(), String> {
    let mut missing = vec![];
    let mut cursor = dir;
    while !cursor.is_empty() && !lib.resolve(cursor).map_err(|e| e.to_string())?.exists() {
        missing.push(cursor.to_string());
        cursor = parent(cursor);
    }
    for rel in missing.into_iter().rev() {
        let abs = lib.resolve(&rel).map_err(|e| e.to_string())?;
        fs::create_dir(&abs).map_err(|e| format!("{rel}: {e}"))?;
        b.created.push(rel);
        save(db, b)?;
    }
    Ok(())
}

/// After an Undo: remove the folders this batch made, if nothing is in them now.
fn remove_made_folders(lib: &Library, b: &mut Batch) {
    for rel in b.created.drain(..).rev() {
        if let Ok(abs) = lib.resolve(&rel) {
            let _ = fs::remove_dir(abs);
        }
    }
}

/// Rename or move `from` to the library-relative `target`.
fn rename_one(
    db: &ProfileDb,
    lib: &Library,
    b: &mut Batch,
    from: &str,
    target: &str,
    rename: &mut impl FnMut(&str, &str) -> Result<(), String>,
) -> Result<(), String> {
    if parent(target) != parent(from) {
        make_folders(db, lib, b, parent(target))?;
    }
    b.step = Some(Step {
        from: from.into(),
        to: target.into(),
        fingerprint: fingerprint(lib, from)?,
    });
    save(db, b)?;
    let result = rename(from, target);
    // Also reconcile an error after the OS rename, e.g. failure to read the new entry metadata.
    recover(db, lib, b)?;
    result
}

fn finish(db: &ProfileDb, b: &mut Batch) -> Result<(), String> {
    let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
    if b.undoing {
        match &b.checked_before {
            Some(json) => { tx.execute("INSERT INTO profile_settings (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json", params![CHECKED, json]) },
            None => tx.execute("DELETE FROM profile_settings WHERE key=?1", [CHECKED]),
        }.map_err(|e| e.to_string())?;
    } else if !b.commit.is_empty() {
        let json = serde_json::to_string(&b.commit).map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO profile_settings (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json", params![CHECKED, json]).map_err(|e| e.to_string())?;
    }
    b.finished = true;
    save(db, b)?;
    tx.commit().map_err(|e| e.to_string())
}

fn run(
    db: &ProfileDb,
    lib: &Library,
    pack: Option<&RulePack>,
    b: &mut Batch,
    rename: &mut impl FnMut(&str, &str) -> Result<(), String>,
) -> Result<RenumberResult, String> {
    let mut result = RenumberResult {
        renamed: 0,
        failed: vec![],
        undo: vec![],
    };
    for n in 0..b.items.len() {
        if b.items[n].done() {
            continue;
        }
        let from = b.items[n].current.clone();
        let target = b.items[n].target();
        let holder = b
            .items
            .iter()
            .find(|i| i.current.eq_ignore_ascii_case(&target) && !i.done())
            .map(|i| i.current.clone());
        let operation = (|| {
            if let Some(holder) = holder {
                let temp = join(parent(&holder), &format!("~renumber {}", ulid::Ulid::new()));
                rename_one(db, lib, b, &holder, &temp, rename)?;
            }
            // The target was worked out before any parking; recompute after it.
            let target = b.items[n].target();
            rename_one(db, lib, b, &from, &target, rename)
        })();
        match operation {
            Ok(()) => result.renamed += 1,
            Err(e) => {
                result.failed.push(format!("{from}: {e}"));
                break;
            }
        }
    }
    // Refresh after all parent moves, using each tracked final path rather than composing a swap
    // twice. Include parked entries in Undo even when no requested rename completed.
    for i in &b.items {
        let _ = index::add(db, lib, &i.current);
        refresh_identities(db, pack, &i.current);
    }
    result.undo = if b.undoing { pending(b) } else { undo(b) };
    if result.failed.is_empty() {
        if b.undoing {
            remove_made_folders(lib, b);
        }
        finish(db, b)?;
    }
    if result.renamed > 0 {
        let _ = db.log_activity(
            "library.renumbered",
            &format!(
                "Renamed {} items in the saved renumbering batch",
                result.renamed
            ),
            None,
        );
    }
    Ok(result)
}

pub(super) fn apply(
    db: &ProfileDb,
    lib: &Library,
    pack: Option<&RulePack>,
    items: &[RenumberItem],
    forward: bool,
) -> Result<RenumberResult, String> {
    apply_with(db, lib, pack, items, forward, &mut |from, target| {
        if parent(target) == parent(from) {
            lib.rename(from, last(target)).map(|_| ())
        } else {
            lib.move_into(from, parent(target), last(target)).map(|_| ())
        }
        .map_err(|e| e.to_string())
    })
}

fn apply_with(
    db: &ProfileDb,
    lib: &Library,
    pack: Option<&RulePack>,
    items: &[RenumberItem],
    forward: bool,
    rename: &mut impl FnMut(&str, &str) -> Result<(), String>,
) -> Result<RenumberResult, String> {
    let existing = load(db)?;
    let mut b = match existing {
        Some(mut b) if !b.finished || !forward => {
            recover(db, lib, &mut b)?;
            if !forward && !b.undoing {
                // Refuse an old toast belonging to a different completed batch.
                let keys = |items: &[RenumberItem]| -> HashSet<(String, String, Option<String>)> {
                    items
                        .iter()
                        .map(|i| (i.path.clone(), i.to.clone(), i.dest.clone()))
                        .collect()
                };
                if b.finished && keys(items) != keys(&undo(&b)) {
                    return Err("That Undo belongs to an older rename. Refresh the library.".into());
                }
                b.undoing = true;
                b.finished = false;
                for i in &mut b.items {
                    i.to = last(&i.original).into();
                    i.dest = i.home.clone();
                }
            } else if b.finished {
                return Err("This renumbering was already undone.".into());
            }
            b
        }
        _ if forward => new_batch(db, lib, pack, items)?,
        _ => return Err("There is no saved renumbering to undo.".into()),
    };
    save(db, &b)?;
    run(db, lib, pack, &mut b, rename)
}

#[cfg(test)]
mod tests;
