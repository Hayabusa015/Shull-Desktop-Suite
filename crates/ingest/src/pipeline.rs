//! The ingestion pipeline for one stable file (PHASE0_PLAN §3.4, stages 3-12), and the Inbox actions.
//!
//! The source is never removed until its destination is written and verified (`txn`; `drive_save` for a
//! library in Google Drive). A file is only
//! filed automatically when the evidence clears the auto threshold *and* WorkWork's routing rules give
//! a destination without asking. Everything else waits in the Inbox, untouched, in its download folder.

use crate::docprops;
use crate::drive_save::{self, SaveFail};
use crate::index;
use crate::resources::{self, Incoming, Known, Match, Order, Provenance, Revs};
use crate::rules::{self, RuleMatch};
use crate::txn::{self, Options, Release, TxnError};
use classify::{classify, Classification, Evidence, FileFacts, RulePack, Status, Thresholds};
use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::{route, Library, Placement, ProfileDb, Route};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WatchedFolder {
    pub id: String,
    pub path: String,
    /// "downloads" | "ai-output" | "custom"
    pub kind: String,
    pub enabled: bool,
    pub recursive: bool,
    #[ts(type = "number")]
    pub stability_ms: u64,
    pub course_hint: Option<String>,
}

pub struct Ctx<'a> {
    pub db: &'a ProfileDb,
    pub lib: &'a Library,
    /// The WorkWork rule pack for a teaching profile; `None` for a personal profile.
    pub pack: Option<&'a RulePack>,
    pub thresholds: Thresholds,
    pub release: &'a dyn Release,
    pub opts: Options,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub classification: Option<Classification>,
    pub route: Option<Route>,
    pub rule: Option<String>,
    pub reason: String,
    /// When this could be a new version of a library file, that file's path. The Inbox offers
    /// "Save as a new version" for it.
    #[serde(default)]
    pub revision_of: Option<String>,
    /// The folder a file was imported from (Find & Import), for grouping the Inbox.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub origin: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum Outcome {
    Ignored,
    AlreadyHandled,
    Filed {
        item_id: String,
        dest: String,
    },
    /// A new version of a file already in the library (`older`: kept in history, current unchanged).
    Revised {
        item_id: String,
        dest: String,
        older: bool,
    },
    Duplicate {
        item_id: String,
        of: String,
    },
    Review {
        item_id: String,
        reason: String,
    },
    Failed {
        error: String,
    },
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}

fn log(db: &ProfileDb, kind: &str, summary: &str, subject: Option<&str>) {
    let _ = db.log_activity(kind, summary, subject);
}

/// Process one file that the watcher has seen settle. Idempotent per (path, content).
pub fn process(ctx: &Ctx, folder: &WatchedFolder, path: &Path) -> Outcome {
    match process_inner(ctx, folder, path) {
        Ok(o) => o,
        Err(e) => {
            log(
                ctx.db,
                "ingest.error",
                &format!("Could not process {}: {e}", file_name(path)),
                None,
            );
            Outcome::Failed { error: e }
        }
    }
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn process_inner(ctx: &Ctx, folder: &WatchedFolder, path: &Path) -> Result<Outcome, String> {
    let name = file_name(path);
    let Ok(md) = fs::metadata(path) else {
        return Ok(Outcome::Ignored);
    };
    if !md.is_file() || md.len() == 0 || crate::filters::is_ignored(&name) {
        return Ok(Outcome::Ignored);
    }
    let sha = sha256_file(path).map_err(|e| e.to_string())?;
    let src = path.to_string_lossy().to_string();

    // Idempotency: this exact file was already put in the Inbox or ignored.
    let seen: Option<String> = ctx
        .db
        .conn
        .query_row("SELECT status FROM ingest_items WHERE src_path=?1 AND sha256=?2 AND status IN ('review','ignored') LIMIT 1", params![src, sha], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if seen.is_some() {
        return Ok(Outcome::AlreadyHandled);
    }
    // An earlier attempt at this same file that failed (locked, disk full...) is retried, not piled up.
    ctx.db
        .conn
        .execute("DELETE FROM ingest_items WHERE src_path=?1 AND sha256=?2 AND status IN ('processing','failed')", params![src, sha])
        .map_err(|e| e.to_string())?;
    let item_id = ulid::Ulid::new().to_string();
    ctx.db
        .conn
        .execute(
            "INSERT INTO ingest_items (id, watched_folder_id, src_path, stage, sha256, status, updated_at, original_name, size, mtime_ms, created_at)
             VALUES (?1,?2,?3,'hashed',?4,'processing',?5,?6,?7,?8,?5)",
            params![item_id, folder.id, src, sha, now(), name, md.len() as i64, index::mtime_ms(path)],
        )
        .map_err(|e| e.to_string())?;

    // Stage 5: exact duplicate of something already in the library (or of an earlier version).
    if let Some(k) = resources::lookup_hash(ctx.db, &sha).map_err(|e| e.to_string())? {
        return quarantine(ctx, &item_id, path, &sha, &describe(&k));
    }

    // Stages 6-8: user rule, else WorkWork classification and routing.
    let (proposal, placement) = propose(ctx, folder, path, &name);
    match placement {
        Some(p) => file_to(ctx, &item_id, path, &sha, &p, &proposal, "rule-or-auto"),
        None => {
            set_review(ctx.db, &item_id, &proposal)?;
            log(
                ctx.db,
                "ingest.review",
                &format!("Waiting in the Inbox: {name}. {}", proposal.reason),
                Some(&item_id),
            );
            Ok(Outcome::Review {
                item_id,
                reason: proposal.reason,
            })
        }
    }
}

/// What File Butler would do with this file, and the placement if it may do it without asking.
fn propose(
    ctx: &Ctx,
    folder: &WatchedFolder,
    path: &Path,
    name: &str,
) -> (Proposal, Option<Placement>) {
    if let Ok(Some(rule)) = rules::first_match(ctx.db, name, &folder.id) {
        let p = Placement {
            folder: rule.folder.clone(),
            file_name: name.to_string(),
            create: vec![],
            layout: None,
            layout_step: None,
            rule: format!("Your rule \"{}\"", rule.name),
        };
        let suggest = rule.mode == "suggest";
        let reason = if suggest {
            format!("Your rule \"{}\" suggests {}", rule.name, rule.folder)
        } else {
            format!("Matched your rule \"{}\"", rule.name)
        };
        return (
            Proposal {
                classification: None,
                route: Some(Route::Place(p.clone())),
                rule: Some(rule.id),
                reason,
                revision_of: None,
                origin: None,
            },
            (!suggest).then_some(p),
        );
    }
    let Some(pack) = ctx.pack else {
        return (Proposal { classification: None, route: None, rule: None, reason: "No rule matches this file yet. Choose a folder (and optionally make it a rule).".into(), revision_of: None, origin: None }, None);
    };
    let props = docprops::read(path).unwrap_or_default();
    let facts = FileFacts {
        file_name: name.to_string(),
        folder_course_hint: folder.course_hint.clone(),
        title: props.title,
        subject: props.subject,
        keywords: props.keywords,
        content_head: None,
        content_from_scan: false,
    };
    let mut facts = facts;
    let mut c = classify(&facts, pack, ctx.thresholds);
    // The name alone wasn't enough: read the document's heading, code chip and course text.
    if c.status != Status::Auto {
        if let Some((h, src)) = crate::search::head_with_source(path) {
            facts.content_head = Some(h);
            facts.content_from_scan = src == crate::search::Source::Scan;
            c = classify(&facts, pack, ctx.thresholds);
        }
    }
    let target_name = c.proposed_name.clone().unwrap_or_else(|| name.to_string());
    let r = c
        .course
        .as_ref()
        .map(|_| route(ctx.lib, pack, &c, &target_name));
    let reason = match (&c.status, &r) {
        (_, Some(Route::Stop { reason })) => reason.clone(),
        (Status::Auto, Some(Route::Place(_))) => "Filed automatically".into(),
        _ => c
            .reason
            .clone()
            .unwrap_or_else(|| "Needs a decision".into()),
    };
    let placement = match (&c.status, &r) {
        (Status::Auto, Some(Route::Place(p))) => Some(p.clone()),
        _ => None,
    };
    (
        Proposal {
            classification: Some(c),
            route: r,
            rule: None,
            reason,
            revision_of: None,
            origin: None,
        },
        placement,
    )
}

fn describe(k: &Known) -> String {
    match k {
        Known::InLibrary(p) => p.clone(),
        Known::OlderRevision { path, .. } => format!("an earlier version of {path}"),
    }
}

fn revs<'a>(ctx: &'a Ctx<'a>) -> Revs<'a> {
    Revs {
        db: ctx.db,
        lib: ctx.lib,
        pack: ctx.pack,
        release: ctx.release,
    }
}

fn set_review(db: &ProfileDb, item_id: &str, p: &Proposal) -> Result<(), String> {
    db.conn
        .execute("UPDATE ingest_items SET status='review', stage='classified', proposal_json=?1, updated_at=?2 WHERE id=?3", params![serde_json::to_string(p).unwrap(), now(), item_id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn quarantine(
    ctx: &Ctx,
    item_id: &str,
    src: &Path,
    sha: &str,
    of: &str,
) -> Result<Outcome, String> {
    let day = &now()[..10];
    let qdir = ctx
        .lib
        .own_dir()
        .join("quarantine")
        .join(day);
    let dst = unique_path(&qdir, &file_name(src));
    txn::move_file(ctx.db, src, &dst, sha, Some(item_id), ctx.release, ctx.opts)
        .map_err(|e| e.to_string())?;
    // `.butler/…`, wherever File Butler's own folder is (`Library::place`).
    let kept = format!("{BUTLER_DIR}/quarantine/{day}/{}", file_name(&dst));
    ctx.db
        .conn
        .execute("UPDATE ingest_items SET status='duplicate', stage='done', dest_path=?1, updated_at=?2 WHERE id=?3", params![kept, now(), item_id])
        .map_err(|e| e.to_string())?;
    log(
        ctx.db,
        "ingest.duplicate",
        &format!(
            "{} is an exact copy of {of}; moved to quarantine (recoverable)",
            file_name(src)
        ),
        Some(item_id),
    );
    Ok(Outcome::Duplicate {
        item_id: item_id.into(),
        of: of.into(),
    })
}

fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .unwrap()
}

/// Stage 9-12: identity (ADR-0004 ladder), then either a new revision of an existing file or a
/// verified move to the placement; then the resource record, decision record and activity.
fn file_to(
    ctx: &Ctx,
    item_id: &str,
    src: &Path,
    sha: &str,
    p: &Placement,
    proposal: &Proposal,
    decided_by: &str,
) -> Result<Outcome, String> {
    let folder_abs = ctx.lib.resolve(&p.folder).map_err(|e| e.to_string())?;
    // Images go to _Brand/Image Library (NAMING §3): saved there, and not followed like a document.
    let document = ctx.lib.holds_documents(&p.folder);
    let image = proposal
        .classification
        .as_ref()
        .is_some_and(|c| c.scope.as_deref() == Some("image"));
    if !document && !image {
        return Err(crate::library_ops::IN_A_COURSE.into());
    }
    drive_save::finish(ctx.db, ctx.lib); // this document, when it was cut off on an earlier try
    let dst = folder_abs.join(&p.file_name);
    let rel = index::rel_path(ctx.lib, &dst);
    let r = revs(ctx);
    let course = proposal
        .classification
        .as_ref()
        .and_then(|c| c.course.clone())
        .or_else(|| resources::course_of_path(ctx.pack, &rel));
    let id = resources::identity(ctx.pack, &rel, course.as_deref());
    let stamp = resources::stamping_enabled(ctx.db);
    let review = |reason: String, revision_of: Option<String>| -> Result<Outcome, String> {
        let mut pr = proposal.clone();
        pr.reason = reason.clone();
        pr.revision_of = revision_of;
        set_review(ctx.db, item_id, &pr)?;
        log(
            ctx.db,
            "ingest.review",
            &format!("Waiting in the Inbox: {}. {reason}", file_name(src)),
            Some(item_id),
        );
        Ok(Outcome::Review {
            item_id: item_id.into(),
            reason,
        })
    };
    let mut attach: Option<String> = None;
    match resources::match_incoming(
        &r,
        &Incoming {
            path: src,
            sha,
            identity: &id,
        },
    )? {
        Match::Duplicate(k) => return quarantine(ctx, item_id, src, sha, &describe(&k)),
        Match::Ambiguous { reason } => return review(reason, None),
        Match::Revision { file_id, why } => {
            let f = resources::file_by_id(ctx.db, &file_id)
                .map_err(|e| e.to_string())?
                .ok_or("tracked file vanished")?;
            // A name-only identity (personal files, unclassified names) never replaces a file on
            // its own: "Scan.pdf" twice is as likely two documents as two versions. Ask.
            if id.ident_key.starts_with("p|") && decided_by != "user" {
                return review(format!("A different file named like this is already at {}. Is this a new version of it?", f.current_path), Some(f.current_path));
            }
            let claimed = crate::docprops::read_stamp(src).and_then(|s| s.revision);
            let modified = crate::docprops::read(src).and_then(|p| p.modified);
            let ord = f
                .head
                .as_ref()
                .map(|h| resources::order(ctx.db, h, claimed.as_deref(), modified.as_deref()))
                .unwrap_or(Order::Newer);
            let older = match ord {
                Order::Unclear => {
                    return review(
                        format!(
                        "It looks like a version of {} but File Butler can't tell which is newer",
                        f.current_path
                    ),
                        Some(f.current_path),
                    )
                }
                Order::Newer => {
                    resources::apply(&r, &file_id, src, sha, Provenance::Ingest, stamp)?;
                    false
                }
                Order::Older => {
                    resources::keep_as_history(&r, &file_id, src, sha)?;
                    true
                }
            };
            ctx.db
                .conn
                .execute("UPDATE ingest_items SET status='filed', stage='done', dest_path=?1, proposal_json=?2, updated_at=?3 WHERE id=?4", params![f.current_path, serde_json::to_string(proposal).unwrap(), now(), item_id])
                .map_err(|e| e.to_string())?;
            record_decision(ctx, sha, p, proposal, decided_by);
            let msg = if older {
                format!(
                    "{} is an older copy of {}; kept in its history, current file unchanged",
                    file_name(src),
                    f.current_path
                )
            } else {
                format!(
                    "New version of {} from {} ({why}); the previous version is kept",
                    f.current_path,
                    file_name(src)
                )
            };
            log(ctx.db, "revision.new", &msg, Some(item_id));
            return Ok(Outcome::Revised {
                item_id: item_id.into(),
                dest: f.current_path,
                older,
            });
        }
        Match::Attach { resource_id } => attach = Some(resource_id),
        Match::NewResource => {}
    }
    if dst.exists() {
        if sha256_file(&dst).map(|h| h == sha).unwrap_or(false) {
            return quarantine(ctx, item_id, src, sha, &rel);
        }
        let tracked = resources::file_by_path(ctx.db, &rel)
            .ok()
            .flatten()
            .map(|_| rel.clone());
        return review(format!("A different document is already at {rel}. File Butler never overwrites a file it can't identify as an earlier version."), tracked);
    }
    let taken = || format!("{rel} appeared while filing; nothing was overwritten");
    let saved = if ctx.lib.is_in_drive() {
        match drive_save::save(ctx.db, ctx.lib, &rel, src, sha, None) {
            Ok(s) => Some(s),
            Err(SaveFail::Taken) => return Err(taken()),
            Err(e) => return Err(e.message(&rel)),
        }
    } else {
        match txn::move_file(ctx.db, src, &dst, sha, Some(item_id), ctx.release, ctx.opts) {
            Ok(_) => None,
            Err(TxnError::Collision(_)) => return Err(taken()),
            Err(e) => return Err(e.to_string()),
        }
    };
    if document {
        if let Err(e) = resources::register(&r, &rel, sha, &id, attach.as_deref(), stamp, false) {
            log(
                ctx.db,
                "resource.warning",
                &format!("Filed {rel}, but couldn't start its version history: {e}"),
                Some(item_id),
            );
        }
    }
    let copied = saved.is_some();
    if let Some(s) = saved {
        s.done();
    }
    let _ = index::add(ctx.db, ctx.lib, &rel);
    ctx.db
        .conn
        .execute("UPDATE ingest_items SET status='filed', stage='done', dest_path=?1, proposal_json=?2, updated_at=?3 WHERE id=?4", params![rel, serde_json::to_string(proposal).unwrap(), now(), item_id])
        .map_err(|e| e.to_string())?;
    // It is whole in Google Drive; only now does the download go (recoverably).
    if copied {
        if let Err(e) = ctx.release.release(src) {
            log(
                ctx.db,
                "ingest.warning",
                &format!(
                    "Filed {rel}, but {} couldn't be moved to the Recycle Bin: {e}",
                    file_name(src)
                ),
                Some(item_id),
            );
        }
    }
    record_decision(ctx, sha, p, proposal, decided_by);
    let orig = file_name(src);
    let renamed = if orig != p.file_name {
        format!(" as {}", p.file_name)
    } else {
        String::new()
    };
    log(
        ctx.db,
        "ingest.filed",
        &format!("Filed {orig}{renamed} → {}", p.folder),
        Some(item_id),
    );
    Ok(Outcome::Filed {
        item_id: item_id.into(),
        dest: rel,
    })
}

fn record_decision(ctx: &Ctx, sha: &str, p: &Placement, proposal: &Proposal, decided_by: &str) {
    let (by, conf, evidence) = match (&proposal.classification, decided_by) {
        (_, "user") => (
            "user",
            1.0,
            serde_json::to_string(&proposal.classification.as_ref().map(|c| &c.evidence)).unwrap(),
        ),
        (Some(c), _) if proposal.rule.is_none() => (
            "rule",
            c.confidence as f64,
            serde_json::to_string(&c.evidence).unwrap(),
        ),
        _ => (
            "rule",
            1.0,
            serde_json::to_string(&vec![Evidence {
                signal: "user rule".into(),
                detail: p.rule.clone(),
            }])
            .unwrap(),
        ),
    };
    let _ = ctx.db.conn.execute(
        "INSERT INTO classification_decisions (id, sha256, resource_id, rule_id, decided_by, confidence, evidence_json, decided_at) VALUES (?1,?2,NULL,?3,?4,?5,?6,?7)",
        params![ulid::Ulid::new().to_string(), sha, proposal.rule, by, conf, evidence, now()],
    );
}

// ------------------------------------------------------------------------------------------------
// Inbox

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub id: String,
    pub src_path: String,
    pub file_name: String,
    #[ts(type = "number")]
    pub size: i64,
    pub arrived_at: String,
    pub watched_folder_id: Option<String>,
    pub proposal: Option<Proposal>,
    /// False when the file is no longer where it arrived (moved or deleted outside File Butler).
    pub present: bool,
}

pub fn inbox(db: &ProfileDb) -> rusqlite::Result<Vec<InboxItem>> {
    let mut st = db.conn.prepare(
        "SELECT id, src_path, COALESCE(original_name,''), COALESCE(size,0), COALESCE(created_at, updated_at), watched_folder_id, proposal_json
         FROM ingest_items WHERE status='review' ORDER BY created_at DESC",
    )?;
    let rows = st.query_map([], |r| {
        let pj: Option<String> = r.get(6)?;
        let src: String = r.get(1)?;
        Ok(InboxItem {
            id: r.get(0)?,
            present: Path::new(&src).exists(),
            src_path: src,
            file_name: r.get(2)?,
            size: r.get(3)?,
            arrived_at: r.get(4)?,
            watched_folder_id: r.get(5)?,
            proposal: pj.and_then(|j| serde_json::from_str(&j).ok()),
        })
    })?;
    rows.collect()
}

/// What the user chose in the Inbox.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileTarget {
    /// Accept File Butler's suggestion as it stands.
    Suggested,
    /// A teaching document identified by hand. Course facts are still checked against the rule pack.
    #[serde(rename_all = "camelCase")]
    Teaching {
        course: String,
        scope: String,
        unit: Option<u32>,
        section: Option<String>,
        doc_type: String,
        version: Option<String>,
        key: bool,
        descriptor: Option<String>,
    },
    /// Save it as a new version of this library file (its name and place stay; the current content
    /// moves to the file's history first).
    #[serde(rename_all = "camelCase")]
    NewVersion { path: String },
    /// Any library folder; keeps the file's name unless a new one is given.
    #[serde(rename_all = "camelCase")]
    Folder {
        folder: String,
        new_name: Option<String>,
        remember_extension: bool,
    },
}

fn load_item(
    db: &ProfileDb,
    id: &str,
) -> Result<(String, String, String, String, Option<Proposal>), String> {
    db.conn
        .query_row(
            "SELECT src_path, sha256, COALESCE(original_name,''), COALESCE(watched_folder_id,''), proposal_json FROM ingest_items WHERE id=?1 AND status='review'",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, Option<String>>(4)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .map(|(a, b, c, d, e)| (a, b, c, d, e.and_then(|j| serde_json::from_str(&j).ok())))
        .ok_or_else(|| "That Inbox item is gone or already handled.".into())
}

/// Classification for a hand-identified teaching document. Unknown codes are refused, never invented.
pub fn manual_classification(
    pack: &RulePack,
    t: &FileTarget,
    extension: &str,
) -> Result<Classification, String> {
    let FileTarget::Teaching {
        course,
        scope,
        unit,
        section,
        doc_type,
        version,
        key,
        descriptor,
    } = t
    else {
        return Err("not a teaching target".into());
    };
    let c = pack.courses.get(course).ok_or("Unknown course")?;
    if !pack.types.contains(doc_type) {
        return Err(format!("\"{doc_type}\" isn't a WorkWork document type"));
    }
    let (unit_n, short, sections) = match scope.as_str() {
        "section" => {
            let code = section.clone().ok_or("Choose a section")?;
            let (u, s) = pack.section(course, &code).ok_or(format!(
                "Section {code} isn't mapped in {}'s DECISIONS.md",
                c.name
            ))?;
            (Some(u.number), s.short.clone(), vec![code])
        }
        "unit" => {
            let n = unit.ok_or("Choose a unit")?;
            let u = c
                .units
                .iter()
                .find(|u| u.number == n)
                .ok_or(format!("Unit {n} isn't in {}'s DECISIONS.md", c.name))?;
            (Some(n), u.short.clone(), vec![])
        }
        "course" => (None, None, vec![]),
        other => return Err(format!("unknown scope {other}")),
    };
    let input = classify::NameInput {
        course: Some(course.clone()),
        doc_type: doc_type.clone(),
        sections: sections.clone(),
        unit: unit_n,
        topic: if scope == "section" {
            short.clone()
        } else if scope == "course" {
            descriptor.clone()
        } else {
            None
        },
        unit_title: if scope == "unit" { short.clone() } else { None },
        version: version.clone().filter(|v| !v.is_empty()),
        key: *key,
        extension: Some(extension.to_lowercase()),
        descriptor: if scope == "course" {
            None
        } else {
            descriptor.clone().filter(|d| !d.trim().is_empty())
        },
        scope: (scope == "course").then(|| "course".into()),
    };
    let name = classify::document_name(&input).map_err(|e| e.to_string())?;
    Ok(Classification {
        status: Status::Auto,
        confidence: 1.0,
        course: Some(course.clone()),
        unit: unit_n,
        section: sections.first().cloned(),
        scope: Some(scope.clone()),
        doc_type: Some(doc_type.clone()),
        version: input.version,
        key: *key,
        proposed_name: Some(name),
        evidence: vec![Evidence {
            signal: "you".into(),
            detail: "identified in the Inbox".into(),
        }],
        reason: None,
    })
}

/// Where a target would put the file, without doing it.
pub fn preview(ctx: &Ctx, item_id: &str, t: &FileTarget) -> Result<Route, String> {
    let (_, _, name, _, proposal) = load_item(ctx.db, item_id)?;
    Ok(target_route(ctx, &name, proposal.as_ref(), t)?.0)
}

fn target_route(
    ctx: &Ctx,
    name: &str,
    proposal: Option<&Proposal>,
    t: &FileTarget,
) -> Result<(Route, Proposal), String> {
    match t {
        FileTarget::Suggested => {
            let p = proposal.ok_or("There's no suggestion for this file. Choose where it goes.")?;
            // A suggestion from one of your rules: its folder, if it still exists.
            if let (Some(rid), Some(Route::Place(pl))) = (&p.rule, &p.route) {
                let abs = ctx.lib.resolve(&pl.folder).map_err(|e| e.to_string())?;
                if !abs.is_dir() {
                    return Err(format!(
                        "The suggested folder {} no longer exists. Choose where it goes.",
                        pl.folder
                    ));
                }
                return Ok((
                    Route::Place(pl.clone()),
                    Proposal {
                        classification: None,
                        route: Some(Route::Place(pl.clone())),
                        rule: Some(rid.clone()),
                        reason: "You accepted your rule's suggestion".into(),
                        revision_of: None,
                        origin: None,
                    },
                ));
            }
            let c = p
                .classification
                .as_ref()
                .filter(|c| c.course.is_some() && c.proposed_name.is_some())
                .ok_or("The suggestion is incomplete. Choose the course and section.")?;
            let pack = ctx.pack.ok_or("No rule pack")?;
            let r = route(ctx.lib, pack, c, c.proposed_name.as_ref().unwrap());
            Ok((
                r.clone(),
                Proposal {
                    classification: Some(c.clone()),
                    route: Some(r),
                    rule: None,
                    reason: "You accepted the suggestion".into(),
                    revision_of: None,
                    origin: None,
                },
            ))
        }
        FileTarget::Teaching { .. } => {
            let pack = ctx.pack.ok_or("This profile has no WorkWork rules")?;
            let ext = name.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
            let c = manual_classification(pack, t, ext)?;
            let r = route(ctx.lib, pack, &c, c.proposed_name.as_ref().unwrap());
            Ok((
                r.clone(),
                Proposal {
                    classification: Some(c),
                    route: Some(r),
                    rule: None,
                    reason: "You identified it".into(),
                    revision_of: None,
                    origin: None,
                },
            ))
        }
        FileTarget::NewVersion { path } => {
            let p = Placement {
                folder: path
                    .rsplit_once('/')
                    .map(|(a, _)| a.to_string())
                    .unwrap_or_default(),
                file_name: path.rsplit('/').next().unwrap_or(path).to_string(),
                create: vec![],
                layout: None,
                layout_step: None,
                rule: "New version".into(),
            };
            Ok((
                Route::Place(p.clone()),
                Proposal {
                    classification: None,
                    route: Some(Route::Place(p)),
                    rule: None,
                    reason: "A new version of this file".into(),
                    revision_of: Some(path.clone()),
                    origin: None,
                },
            ))
        }
        FileTarget::Folder {
            folder, new_name, ..
        } => {
            let abs = ctx.lib.resolve(folder).map_err(|e| e.to_string())?;
            if !abs.is_dir() {
                return Err(format!("{folder} isn't a folder in the library"));
            }
            let fname = new_name
                .clone()
                .filter(|n| !n.trim().is_empty())
                .unwrap_or_else(|| name.to_string());
            file_registry::library::validate_name(&fname).map_err(|e| e.to_string())?;
            let p = Placement {
                folder: folder.clone(),
                file_name: fname,
                create: vec![],
                layout: None,
                layout_step: None,
                rule: "You chose the folder".into(),
            };
            Ok((
                Route::Place(p.clone()),
                Proposal {
                    classification: None,
                    route: Some(Route::Place(p)),
                    rule: None,
                    reason: "You chose the folder".into(),
                    revision_of: None,
                    origin: None,
                },
            ))
        }
    }
}

/// File an Inbox item. The file must still be the one that arrived (same SHA-256).
pub fn file_item(ctx: &Ctx, item_id: &str, t: &FileTarget) -> Result<Outcome, String> {
    let (src, sha, name, folder_id, proposal) = load_item(ctx.db, item_id)?;
    let src = PathBuf::from(src);
    if !src.exists() {
        return Err(format!("{name} is no longer in its download folder."));
    }
    if sha256_file(&src).map_err(|e| e.to_string())? != sha {
        return Err(format!(
            "{name} changed since it arrived. File Butler will look at it again."
        ));
    }
    if let FileTarget::NewVersion { path } = t {
        let f = resources::file_by_path(ctx.db, path)
            .map_err(|e| e.to_string())?
            .ok_or(format!("{path} isn't a tracked library file"))?;
        let r = revs(ctx);
        resources::apply(
            &r,
            &f.id,
            &src,
            &sha,
            Provenance::Ingest,
            resources::stamping_enabled(ctx.db),
        )?;
        ctx.db
            .conn
            .execute("UPDATE ingest_items SET status='filed', stage='done', dest_path=?1, updated_at=?2 WHERE id=?3", params![f.current_path, now(), item_id])
            .map_err(|e| e.to_string())?;
        log(
            ctx.db,
            "revision.new",
            &format!(
                "You saved {name} as a new version of {}; the previous version is kept",
                f.current_path
            ),
            Some(item_id),
        );
        return Ok(Outcome::Revised {
            item_id: item_id.into(),
            dest: f.current_path,
            older: false,
        });
    }
    let (r, mut prop) = target_route(ctx, &name, proposal.as_ref(), t)?;
    let Route::Place(p) = r else {
        let Route::Stop { reason } = r else {
            unreachable!()
        };
        return Err(reason);
    };
    if let FileTarget::Folder {
        folder,
        remember_extension: true,
        ..
    } = t
    {
        if let Some((_, ext)) = name.rsplit_once('.') {
            let m = RuleMatch {
                extension: Some(ext.to_lowercase()),
                watched_folder_id: (!folder_id.is_empty()).then_some(folder_id),
                ..Default::default()
            };
            let rid = rules::add(
                ctx.db,
                &format!(".{} files → {folder}", ext.to_lowercase()),
                &m,
                folder,
            )
            .map_err(|e| e.to_string())?;
            prop.rule = Some(rid);
        }
    }
    file_to(ctx, item_id, &src, &sha, &p, &prop, "user")
}

/// Leave the file where it is and stop asking about it.
pub fn ignore_item(db: &ProfileDb, item_id: &str) -> Result<(), String> {
    let n = db.conn.execute("UPDATE ingest_items SET status='ignored', updated_at=?1 WHERE id=?2 AND status='review'", params![now(), item_id]).map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("That Inbox item is gone or already handled.".into());
    }
    log(
        db,
        "ingest.ignored",
        "Left a file in its download folder (ignored)",
        Some(item_id),
    );
    Ok(())
}
