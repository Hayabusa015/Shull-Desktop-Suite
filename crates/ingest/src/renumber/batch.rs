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
    for item in &mut b.items {
        if item.current == from {
            item.current = to.into();
        } else if item.current.starts_with(&prefix) {
            item.current = format!("{to}{}", &item.current[from.len()..]);
        }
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
        .filter(|i| last(&i.current) != i.to)
        .map(|i| RenumberItem {
            path: i.current.clone(),
            to: i.to.clone(),
        })
        .collect()
}

fn undo(b: &Batch) -> Vec<RenumberItem> {
    b.items
        .iter()
        .filter(|i| last(&i.current) != last(&i.original))
        .map(|i| RenumberItem {
            path: i.current.clone(),
            to: last(&i.original).into(),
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
        .filter(|i| last(&i.current) != i.to)
        .map(|i| row(&i.current, last(&i.current), &i.to, &i.kind, "rename", None))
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
    }) {
        return Err("These rules were already applied. Refresh the renumber preview.".into());
    }
    let mut sources = HashSet::new();
    let mut targets = HashSet::new();
    let mut entries = vec![];
    for i in items.iter().filter(|i| last(&i.path) != i.to) {
        validate_name(&i.to).map_err(|e| e.to_string())?;
        let path = lib.resolve(&i.path).map_err(|e| e.to_string())?;
        if !path.exists() || path == lib.root() {
            return Err(format!("{}: not found", i.path));
        }
        if i.path.contains('\\')
            || i.path
                .split('/')
                .any(|p| p == "." || p == ".." || p.is_empty())
        {
            return Err("Renames need library-relative paths with forward slashes.".into());
        }
        if i.path.eq_ignore_ascii_case(&join(parent(&i.path), &i.to)) {
            return Err("A unit renumbering cannot be a case-only rename.".into());
        }
        if !sources.insert(i.path.to_lowercase())
            || !targets.insert(join(parent(&i.path), &i.to).to_lowercase())
        {
            return Err(
                "Two renames use the same source or destination. Refresh the preview.".into(),
            );
        }
        entries.push(Item {
            original: i.path.clone(),
            current: i.path.clone(),
            to: i.to.clone(),
            kind: if path.is_dir() { "folder" } else { "file" }.into(),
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
    })
}

fn rename_one(
    db: &ProfileDb,
    lib: &Library,
    b: &mut Batch,
    from: &str,
    to: &str,
    rename: &mut impl FnMut(&str, &str) -> Result<(), String>,
) -> Result<(), String> {
    b.step = Some(Step {
        from: from.into(),
        to: join(parent(from), to),
        fingerprint: fingerprint(lib, from)?,
    });
    save(db, b)?;
    let result = rename(from, to);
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
        let from = b.items[n].current.clone();
        let to = b.items[n].to.clone();
        if last(&from) == to {
            continue;
        }
        let target = join(parent(&from), &to);
        let holder = b
            .items
            .iter()
            .find(|i| i.current.eq_ignore_ascii_case(&target) && last(&i.current) != i.to)
            .map(|i| i.current.clone());
        let operation = (|| {
            if let Some(holder) = holder {
                let temp = format!("~renumber {}", ulid::Ulid::new());
                rename_one(db, lib, b, &holder, &temp, rename)?;
            }
            rename_one(db, lib, b, &from, &to, rename)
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
    apply_with(db, lib, pack, items, forward, &mut |from, to| {
        lib.rename(from, to).map(|_| ()).map_err(|e| e.to_string())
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
                let keys = |items: &[RenumberItem]| -> HashSet<(String, String)> {
                    items
                        .iter()
                        .map(|i| (i.path.clone(), i.to.clone()))
                        .collect()
                };
                if b.finished && keys(items) != keys(&undo(&b)) {
                    return Err("That Undo belongs to an older rename. Refresh the library.".into());
                }
                b.undoing = true;
                b.finished = false;
                for i in &mut b.items {
                    i.to = last(&i.original).into();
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
