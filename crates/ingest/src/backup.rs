//! The backup queue, manifests, verification states, refresh from another computer, and rebuilding
//! the registry from a backup after the database is lost (ADR-0005, ADR-0017).
//!
//! Local files are authoritative; the backup is a copy. Nothing here ever deletes a library file,
//! and nothing pulls from the backup unless the user asks (restore, refresh or recover).
//!
//! States a revision's backup can be in, shown separately in the UI:
//!   queued → written (in a sync folder; cloud arrival unverified) → verified (remote checksum matched)
//! plus retry / paused (sign-in needed) / failed / superseded (a newer revision replaced it).

use crate::resources::{self, Provenance, Revs};
use drive_provider::{
    md5_of, BackupJob, BackupProvider, Manifest, ManifestFile, ManifestResource, ManifestRevision,
    ManifestVariant, ProviderError, PutOutcome, RemoteMapping, Verification, MANIFEST_FORMAT,
};
use file_registry::library::sha256_file;
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};
use ts_rs::TS;

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}
fn now() -> String {
    file_registry::time::now_rfc3339()
}
fn in_secs(secs: u64) -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
        + secs as i64 * 1000;
    file_registry::time::rfc3339_from_ms(ms)
}

// ------------------------------------------------------------------------------------------------
// The destination

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    pub id: String,
    pub provider_id: String,
    /// "drive-desktop" | "drive-api"
    pub kind: String,
    /// A folder path, or a Drive folder id.
    pub location: String,
    /// What to show: the folder path, or "Google Drive › Shull File Butler › Teaching".
    pub label: String,
    pub claimed_at: String,
}

pub fn destination(db: &ProfileDb) -> Result<Option<Destination>, String> {
    db.conn
        .query_row(
            "SELECT d.id, d.provider_id, p.kind, d.location, p.config_json, d.claimed_at FROM backup_destinations d JOIN backup_providers p ON p.id=d.provider_id WHERE p.enabled=1 ORDER BY d.claimed_at DESC LIMIT 1",
            [],
            |r| {
                let cfg: String = r.get(4)?;
                let label = serde_json::from_str::<serde_json::Value>(&cfg).ok().and_then(|v| v.get("label").and_then(|l| l.as_str()).map(String::from));
                let location: String = r.get(3)?;
                Ok(Destination { id: r.get(0)?, provider_id: r.get(1)?, kind: r.get(2)?, label: label.unwrap_or_else(|| location.clone()), location, claimed_at: r.get(5)? })
            },
        )
        .optional()
        .map_err(e2s)
}

/// Make `location` this profile's one backup destination (replacing any other). Records only:
/// claiming the folder or creating the Drive folder happens in the provider first.
pub fn set_destination(
    db: &ProfileDb,
    kind: &str,
    location: &str,
    label: &str,
    claim_token: &str,
) -> Result<Destination, String> {
    drive_provider::check_destination_name(location).map_err(e2s)?;
    drive_provider::check_destination_name(label).map_err(e2s)?;
    let tx = db.conn.unchecked_transaction().map_err(e2s)?;
    clear_destination_inner(db)?;
    let pid = ulid::Ulid::new().to_string();
    let did = ulid::Ulid::new().to_string();
    db.conn
        .execute(
            "INSERT INTO backup_providers (id, kind, config_json, enabled) VALUES (?1,?2,?3,1)",
            params![pid, kind, serde_json::json!({ "label": label }).to_string()],
        )
        .map_err(e2s)?;
    db.conn
        .execute("INSERT INTO backup_destinations (id, provider_id, location, claim_token, allow_listed, claimed_at) VALUES (?1,?2,?3,?4,1,?5)", params![did, pid, location, claim_token, now()])
        .map_err(e2s)?;
    tx.commit().map_err(e2s)?;
    let _ = db.log_activity(
        "backup.destination",
        &format!("Backup destination set: {label}"),
        None,
    );
    destination(db)?.ok_or_else(|| "destination vanished".into())
}

fn clear_destination_inner(db: &ProfileDb) -> Result<(), String> {
    for sql in [
        "DELETE FROM backup_jobs",
        "DELETE FROM remote_mappings",
        "DELETE FROM backup_manifests",
        "DELETE FROM backup_destinations",
        "DELETE FROM backup_providers",
    ] {
        db.conn.execute(sql, []).map_err(e2s)?;
    }
    Ok(())
}

/// Stop backing up. Files already in the backup stay where they are (nothing remote is deleted).
pub fn clear_destination(db: &ProfileDb) -> Result<(), String> {
    let tx = db.conn.unchecked_transaction().map_err(e2s)?;
    clear_destination_inner(db)?;
    tx.commit().map_err(e2s)?;
    let _ = db.log_activity(
        "backup.destination",
        "Backup turned off (nothing in the backup was deleted)",
        None,
    );
    Ok(())
}

// ------------------------------------------------------------------------------------------------
// The queue

/// Queue every current revision that this destination doesn't have yet. Idempotent.
pub fn plan(db: &ProfileDb, dest: &Destination) -> Result<u32, String> {
    let n = db
        .conn
        .execute(
            "INSERT OR IGNORE INTO backup_jobs (id, resource_file_id, revision_id, destination_id, state, attempts, created_at)
             SELECT lower(hex(randomblob(13))), f.id, f.current_revision_id, ?1, 'queued', 0, ?2
             FROM resource_files f JOIN variants v ON v.id=f.variant_id JOIN resources res ON res.id=v.resource_id
             WHERE f.current_revision_id IS NOT NULL AND res.archived=0",
            params![dest.id, now()],
        )
        .map_err(e2s)?;
    // Older revisions still waiting are superseded by the newer current one.
    db.conn
        .execute(
            "UPDATE backup_jobs SET state='superseded', finished_at=?1 WHERE state IN ('queued','retry','paused')
             AND revision_id NOT IN (SELECT current_revision_id FROM resource_files WHERE current_revision_id IS NOT NULL)",
            [now()],
        )
        .map_err(e2s)?;
    Ok(n as u32)
}

#[derive(Debug, Default, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunStats {
    pub verified: u32,
    pub written: u32,
    pub retried: u32,
    pub failed: u32,
    pub manifests: u32,
    /// Stopped early: "offline", "auth" or "rate-limited".
    pub stopped: Option<String>,
}

struct JobRow {
    id: String,
    file_id: String,
    revision_id: String,
    attempts: i64,
    session: Option<String>,
}

const MAX_ATTEMPTS: i64 = 8;

/// Process up to `budget` due jobs. Stops early when offline, rate-limited or signed out; jobs stay
/// queued and nothing is reported as backed up that wasn't.
pub fn run(
    r: &Revs,
    provider: &dyn BackupProvider,
    dest: &Destination,
    profile_id: &str,
    budget: u32,
) -> Result<RunStats, String> {
    plan(r.db, dest)?;
    let mut st = RunStats::default();
    let jobs: Vec<JobRow> = {
        let mut q = r
            .db
            .conn
            .prepare(
                "SELECT id, resource_file_id, revision_id, attempts, resumable_session_uri FROM backup_jobs
                 WHERE destination_id=?1 AND state IN ('queued','retry','paused') AND (next_attempt_at IS NULL OR next_attempt_at <= ?2)
                 ORDER BY created_at, id LIMIT ?3",
            )
            .map_err(e2s)?;
        let v = q
            .query_map(params![dest.id, now(), budget], |x| {
                Ok(JobRow {
                    id: x.get(0)?,
                    file_id: x.get(1)?,
                    revision_id: x.get(2)?,
                    attempts: x.get(3)?,
                    session: x.get(4)?,
                })
            })
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        v
    };
    let mut touched = HashSet::new();
    for j in jobs {
        // Turned off meanwhile, or changed to another place: nothing more goes to this one.
        if destination(r.db)?.map(|d| d.id).as_ref() != Some(&dest.id) {
            return Ok(st);
        }
        match run_one(r, provider, dest, profile_id, &j) {
            Ok(Some((verified, resource_id))) => {
                if verified {
                    st.verified += 1
                } else {
                    st.written += 1
                }
                touched.insert(resource_id);
            }
            Ok(None) => {}
            Err(ProviderError::Offline(m)) => {
                defer(r.db, &j.id, 60, &format!("offline: {m}"))?;
                st.stopped = Some("offline".into());
                break;
            }
            Err(ProviderError::RateLimited(s)) => {
                defer(r.db, &j.id, s.max(5), "Google Drive asked to slow down")?;
                st.stopped = Some("rate-limited".into());
                break;
            }
            Err(ProviderError::AuthRequired) => {
                r.db.conn.execute("UPDATE backup_jobs SET state='paused', last_error='Sign in to Google Drive again' WHERE destination_id=?1 AND state IN ('queued','retry')", [&dest.id]).map_err(e2s)?;
                st.stopped = Some("auth".into());
                let _ = r.db.log_activity(
                    "backup.paused",
                    "Backup paused: sign in to Google Drive again",
                    None,
                );
                break;
            }
            Err(e) => {
                let attempts = j.attempts + 1;
                if attempts >= MAX_ATTEMPTS {
                    r.db.conn.execute("UPDATE backup_jobs SET state='failed', attempts=?1, last_error=?2, finished_at=?3 WHERE id=?4", params![attempts, e.to_string(), now(), j.id]).map_err(e2s)?;
                    st.failed += 1;
                } else {
                    let wait = (30u64 << attempts.min(10)).min(6 * 3600);
                    r.db.conn
                        .execute("UPDATE backup_jobs SET state='retry', attempts=?1, last_error=?2, next_attempt_at=?3 WHERE id=?4", params![attempts, e.to_string(), in_secs(wait), j.id])
                        .map_err(e2s)?;
                    st.retried += 1;
                }
            }
        }
    }
    for rid in touched {
        match write_manifest(r.db, provider, dest, profile_id, &rid) {
            Ok(true) => st.manifests += 1,
            Ok(false) => {}
            Err(e) => {
                let _ = r.db.log_activity(
                    "backup.warning",
                    &format!("Couldn't update a backup manifest: {e}"),
                    None,
                );
            }
        }
    }
    if st.verified + st.written > 0 {
        let _ = r.db.log_activity(
            "backup.run",
            &format!(
                "Backed up {} file{}{}",
                st.verified + st.written,
                if st.verified + st.written == 1 {
                    ""
                } else {
                    "s"
                },
                if st.written > 0 && st.verified == 0 {
                    " to the Drive folder (cloud upload is Drive's job)"
                } else {
                    ""
                }
            ),
            None,
        );
    }
    Ok(st)
}

fn defer(db: &ProfileDb, job: &str, secs: u64, why: &str) -> Result<(), String> {
    db.conn
        .execute(
            "UPDATE backup_jobs SET state='retry', next_attempt_at=?1, last_error=?2 WHERE id=?3",
            params![in_secs(secs), why, job],
        )
        .map(|_| ())
        .map_err(e2s)
}

fn run_one(
    r: &Revs,
    provider: &dyn BackupProvider,
    dest: &Destination,
    profile_id: &str,
    j: &JobRow,
) -> Result<Option<(bool, String)>, ProviderError> {
    let other = |e: rusqlite::Error| ProviderError::Other(e.to_string());
    let f = resources::file_by_id(r.db, &j.file_id)
        .map_err(other)?
        .ok_or_else(|| ProviderError::Other("file no longer tracked".into()))?;
    let head = f
        .head
        .clone()
        .ok_or_else(|| ProviderError::Other("no current revision".into()))?;
    let supersede = |why: &str| -> Result<Option<(bool, String)>, ProviderError> {
        r.db.conn.execute("UPDATE backup_jobs SET state='superseded', last_error=?1, finished_at=?2 WHERE id=?3", params![why, now(), j.id]).map_err(other)?;
        Ok(None)
    };
    if head.id != j.revision_id {
        return supersede("a newer version replaced it");
    }
    let abs = r
        .lib
        .resolve(&f.current_path)
        .map_err(|e| ProviderError::Other(e.to_string()))?;
    if sha256_file(&abs).ok().as_deref() != Some(head.sha.as_str()) {
        // Edited since: the library sweep records the edit as a new revision, which gets its own job.
        return supersede("the file changed; its new version will be backed up");
    }
    let md5: String = match r
        .db
        .conn
        .query_row("SELECT md5 FROM revisions WHERE id=?1", [&head.id], |x| {
            x.get::<_, Option<String>>(0)
        })
        .map_err(other)?
    {
        Some(m) => m,
        None => {
            let m = md5_of(&abs)?;
            r.db.conn
                .execute(
                    "UPDATE revisions SET md5=?1 WHERE id=?2",
                    params![m, head.id],
                )
                .map_err(other)?;
            m
        }
    };
    let existing: Option<RemoteMapping> = r
        .db
        .conn
        .query_row(
            "SELECT remote_id FROM remote_mappings WHERE resource_file_id=?1 AND destination_id=?2",
            params![f.id, dest.id],
            |x| x.get::<_, String>(0),
        )
        .optional()
        .map_err(other)?
        .map(|remote_id| RemoteMapping {
            resource_file_id: f.id.clone(),
            remote_id,
        });
    let job = BackupJob {
        id: j.id.clone(),
        resource_id: f.resource_id.clone(),
        resource_file_id: f.id.clone(),
        revision_id: head.id.clone(),
        variant_id: f.variant_id.clone(),
        profile_id: profile_id.into(),
        library_path: f.current_path.clone(),
        sha256: head.sha.clone(),
        md5,
        size: head.size as u64,
        resumable_session: j.session.clone(),
    };
    let save = |s: &str| {
        let _ = r.db.conn.execute(
            "UPDATE backup_jobs SET resumable_session_uri=?1 WHERE id=?2",
            params![s, j.id],
        );
    };
    let out = provider.put(&job, &abs, existing.as_ref(), &save)?;
    let (remote_id, state) = match out {
        PutOutcome::Confirmed { remote_id } => (remote_id, "verified"),
        PutOutcome::WrittenLocalOnly { remote_id } => (remote_id, "written"),
    };
    r.db.conn
        .execute(
            "INSERT INTO remote_mappings (resource_file_id, destination_id, remote_id, remote_revision, last_verified_at, verify_state) VALUES (?1,?2,?3,?4,?5,?6)
             ON CONFLICT(resource_file_id) DO UPDATE SET destination_id=excluded.destination_id, remote_id=excluded.remote_id, remote_revision=excluded.remote_revision,
               last_verified_at=excluded.last_verified_at, verify_state=excluded.verify_state",
            params![f.id, dest.id, remote_id, head.id, now(), state],
        )
        .map_err(other)?;
    r.db.conn
        .execute("UPDATE backup_jobs SET state=?1, finished_at=?2, last_error=NULL, resumable_session_uri=NULL WHERE id=?3", params![state, now(), j.id])
        .map_err(other)?;
    Ok(Some((state == "verified", f.resource_id)))
}

/// Re-check every mapped file against the destination (Drive's checksum, or the sync folder copy).
pub fn verify_all(
    r: &Revs,
    provider: &dyn BackupProvider,
    dest: &Destination,
) -> Result<BTreeMap<String, u32>, String> {
    let rows: Vec<(String, String, String, Option<String>)> = {
        let mut q = r
            .db
            .conn
            .prepare("SELECT m.resource_file_id, m.remote_id, rv.sha256, rv.md5 FROM remote_mappings m JOIN resource_files f ON f.id=m.resource_file_id JOIN revisions rv ON rv.id=f.current_revision_id
                      JOIN variants v ON v.id=f.variant_id JOIN resources r ON r.id=v.resource_id
                      WHERE r.archived=0 AND m.destination_id=?1 AND m.remote_revision=f.current_revision_id")
            .map_err(e2s)?;
        let v = q
            .query_map([&dest.id], |x| {
                Ok((x.get(0)?, x.get(1)?, x.get(2)?, x.get(3)?))
            })
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        v
    };
    let mut out = BTreeMap::new();
    for (fid, remote, sha, md5) in rows {
        let v = provider
            .verify(
                &RemoteMapping {
                    resource_file_id: fid.clone(),
                    remote_id: remote,
                },
                &sha,
                md5.as_deref().unwrap_or(""),
            )
            .map_err(e2s)?;
        let state = match v {
            Verification::Confirmed => "verified",
            Verification::LocalOnly => "written",
            Verification::Mismatch => "mismatch",
            Verification::Missing => "remote-missing",
        };
        r.db.conn.execute("UPDATE remote_mappings SET verify_state=?1, last_verified_at=?2 WHERE resource_file_id=?3", params![state, now(), fid]).map_err(e2s)?;
        if matches!(v, Verification::Mismatch | Verification::Missing) {
            // Queue it again; a missing remote copy is re-uploaded only through a new job, never silently.
            r.db.conn.execute("UPDATE backup_jobs SET state='queued', attempts=0, next_attempt_at=NULL WHERE resource_file_id=?1 AND revision_id=(SELECT current_revision_id FROM resource_files WHERE id=?1)", [&fid]).map_err(e2s)?;
        }
        *out.entry(state.to_string()).or_insert(0) += 1;
    }
    Ok(out)
}

// ------------------------------------------------------------------------------------------------
// Status for the UI

#[derive(Debug, Default, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    pub destination: Option<Destination>,
    pub tracked: u32,
    pub verified: u32,
    pub written: u32,
    pub queued: u32,
    pub retrying: u32,
    pub paused: u32,
    pub failed: u32,
    pub last_backup_at: Option<String>,
    pub last_error: Option<String>,
}

pub fn status(db: &ProfileDb) -> Result<BackupStatus, String> {
    let dest = destination(db)?;
    let count = |sql: &str| {
        db.conn
            .query_row(sql, [], |r| r.get::<_, u32>(0))
            .map_err(|e| e.to_string())
    };
    let tracked = count("SELECT COUNT(*) FROM resource_files f JOIN variants v ON v.id=f.variant_id JOIN resources r ON r.id=v.resource_id WHERE r.archived=0")?;
    let Some(d) = dest else {
        return Ok(BackupStatus {
            tracked,
            ..Default::default()
        });
    };
    // A file is backed up when the destination holds its *current* revision.
    let by_state = |state: &str| {
        db.conn
            .query_row(
                "SELECT COUNT(DISTINCT f.id) FROM remote_mappings m
                 JOIN resource_files f ON f.id=m.resource_file_id
                 JOIN variants v ON v.id=f.variant_id JOIN resources r ON r.id=v.resource_id
                 WHERE r.archived=0 AND m.destination_id=?1
                   AND m.remote_revision=f.current_revision_id AND m.verify_state=?2",
                params![d.id, state],
                |r| r.get::<_, u32>(0),
            )
            .map_err(|e| e.to_string())
    };
    let jobs = |state: &str| {
        db.conn
            .query_row(
                "SELECT COUNT(*) FROM backup_jobs WHERE destination_id=?1 AND state=?2",
                params![d.id, state],
                |r| r.get::<_, u32>(0),
            )
            .map_err(|e| e.to_string())
    };
    Ok(BackupStatus {
        tracked,
        verified: by_state("verified")?,
        written: by_state("written")?,
        queued: jobs("queued")?,
        retrying: jobs("retry")?,
        paused: jobs("paused")?,
        failed: jobs("failed")?,
        last_backup_at: db.conn.query_row("SELECT MAX(finished_at) FROM backup_jobs WHERE destination_id=?1 AND state IN ('verified','written')", [&d.id], |r| r.get(0)).ok().flatten(),
        last_error: db
            .conn
            .query_row("SELECT last_error FROM backup_jobs WHERE destination_id=?1 AND state IN ('retry','paused','failed') AND last_error IS NOT NULL ORDER BY created_at DESC LIMIT 1", [&d.id], |r| r.get(0))
            .optional()
            .ok()
            .flatten(),
        destination: Some(d),
    })
}

/// Backup state per file in one folder: "verified" | "written" | "queued" | "failed" (absent = not backed up).
pub fn file_states(db: &ProfileDb, folder: &str) -> Result<BTreeMap<String, String>, String> {
    let like = if folder.is_empty() {
        "%".to_string()
    } else {
        format!("{folder}/%")
    };
    let mut q = db
        .conn
        .prepare(
            "SELECT f.current_path,
               CASE WHEN m.remote_revision=f.current_revision_id AND m.verify_state IN ('verified','written') THEN m.verify_state
                    WHEN EXISTS(SELECT 1 FROM backup_jobs j WHERE j.revision_id=f.current_revision_id AND j.state='failed') THEN 'failed'
                    WHEN EXISTS(SELECT 1 FROM backup_jobs j WHERE j.revision_id=f.current_revision_id AND j.state IN ('queued','retry','paused')) THEN 'queued'
                    ELSE NULL END
             FROM resource_files f LEFT JOIN remote_mappings m ON m.resource_file_id=f.id WHERE f.current_path LIKE ?1",
        )
        .map_err(e2s)?;
    let v = q
        .query_map([like], |x| {
            Ok((x.get::<_, String>(0)?, x.get::<_, Option<String>>(1)?))
        })
        .map_err(e2s)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(e2s)?;
    let parent = |p: &str| {
        p.rsplit_once('/')
            .map(|(a, _)| a.to_string())
            .unwrap_or_default()
    };
    Ok(v.into_iter()
        .filter(|(p, _)| parent(p) == folder)
        .filter_map(|(p, s)| s.map(|s| (p, s)))
        .collect())
}

// ------------------------------------------------------------------------------------------------
// Manifests

pub fn manifest(db: &ProfileDb, profile_id: &str, resource_id: &str) -> Result<Manifest, String> {
    let resource = db
        .conn
        .query_row(
            "SELECT id, title, ident_key, doc_type, scope, created_at FROM resources WHERE id=?1",
            [resource_id],
            |r| {
                Ok(ManifestResource {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    ident_key: r.get(2)?,
                    doc_type: r.get(3)?,
                    scope: r.get(4)?,
                    created_at: r.get(5)?,
                })
            },
        )
        .map_err(e2s)?;
    let variants = {
        let mut q = db.conn.prepare("SELECT id, is_key, version_letter, differentiation FROM variants WHERE resource_id=?1 ORDER BY id").map_err(e2s)?;
        let v = q
            .query_map([resource_id], |r| {
                Ok(ManifestVariant {
                    id: r.get(0)?,
                    is_key: r.get::<_, i64>(1)? != 0,
                    version_letter: r.get(2)?,
                    differentiation: r.get(3)?,
                })
            })
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        v
    };
    let mut files = Vec::new();
    {
        let mut q = db
            .conn
            .prepare(
                "SELECT f.id, f.variant_id, f.format_role, f.extension, f.current_path, f.current_revision_id, m.remote_id, f.location_seq
                 FROM resource_files f JOIN variants v ON v.id=f.variant_id LEFT JOIN remote_mappings m ON m.resource_file_id=f.id WHERE v.resource_id=?1 ORDER BY f.id",
            )
            .map_err(e2s)?;
        let rows = q
            .query_map([resource_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get::<_, u32>(7)?,
                ))
            })
            .map_err(e2s)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e2s)?;
        for (id, variant_id, format_role, extension, path, head, remote_id, location_seq) in rows {
            let mut rq = db
                .conn
                .prepare("SELECT id, parent_revision_id, sha256, size, observed_at, doc_modified_at, provenance, device_id, file_name FROM revisions WHERE resource_file_id=?1 ORDER BY observed_at, id")
                .map_err(e2s)?;
            let revisions = rq
                .query_map([&id], |r| {
                    Ok(ManifestRevision {
                        id: r.get(0)?,
                        parent: r.get(1)?,
                        sha256: r.get(2)?,
                        size: r.get(3)?,
                        observed_at: r.get(4)?,
                        doc_modified_at: r.get(5)?,
                        provenance: r.get(6)?,
                        device_id: r.get(7)?,
                        file_name: r.get(8)?,
                    })
                })
                .map_err(e2s)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(e2s)?;
            files.push(ManifestFile {
                id,
                variant_id,
                format_role,
                extension,
                path,
                head_revision_id: head,
                remote_id,
                revisions,
                location_seq,
            });
        }
    }
    Ok(Manifest {
        format: MANIFEST_FORMAT,
        profile_id: profile_id.into(),
        resource,
        variants,
        files,
        written_at: now(),
        device_id: resources::device_id(db),
    })
}

fn manifest_fingerprint(m: &Manifest) -> String {
    use sha2::{Digest, Sha256};
    let mut c = m.clone();
    c.written_at = String::new();
    hex::encode(Sha256::digest(serde_json::to_vec(&c).unwrap()))
}

/// Write a resource's manifest if it changed since the last write. Returns whether it was written.
pub fn write_manifest(
    db: &ProfileDb,
    provider: &dyn BackupProvider,
    dest: &Destination,
    profile_id: &str,
    resource_id: &str,
) -> Result<bool, String> {
    let m = manifest(db, profile_id, resource_id)?;
    let fp = manifest_fingerprint(&m);
    let prev: Option<(String, String)> = db
        .conn
        .query_row("SELECT remote_id, sha256 FROM backup_manifests WHERE resource_id=?1 AND destination_id=?2", params![resource_id, dest.id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(e2s)?;
    if prev.as_ref().map(|(_, s)| s == &fp).unwrap_or(false) {
        return Ok(false);
    }
    let json = serde_json::to_vec_pretty(&m).unwrap();
    let rid = provider
        .put_manifest(resource_id, &json, prev.as_ref().map(|(r, _)| r.as_str()))
        .map_err(e2s)?;
    db.conn
        .execute(
            "INSERT INTO backup_manifests (resource_id, destination_id, remote_id, sha256, written_at) VALUES (?1,?2,?3,?4,?5)
             ON CONFLICT(resource_id, destination_id) DO UPDATE SET remote_id=excluded.remote_id, sha256=excluded.sha256, written_at=excluded.written_at",
            params![resource_id, dest.id, rid, fp, now()],
        )
        .map_err(e2s)?;
    Ok(true)
}

pub fn read_manifests(
    provider: &dyn BackupProvider,
    profile_id: &str,
) -> Result<Vec<Manifest>, String> {
    let mut out = Vec::new();
    for raw in provider.list_manifests().map_err(e2s)? {
        if let Ok(m) = serde_json::from_slice::<Manifest>(&raw) {
            if m.format == MANIFEST_FORMAT && m.profile_id == profile_id {
                out.push(m);
            }
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------------------------------------
// Second computer: newer revisions in the backup, and refresh

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct NewerInBackup {
    pub path: String,
    pub file_id: String,
    pub revision_id: String,
    pub device_id: String,
    pub this_device: bool,
    pub observed_at: String,
    /// The local file has edits the backup doesn't know about: refreshing would need a decision.
    pub diverged: bool,
}

/// Files whose backup head is a revision this computer doesn't have (made on another computer).
pub fn newer_in_backup(
    db: &ProfileDb,
    manifests: &[Manifest],
) -> Result<Vec<NewerInBackup>, String> {
    let me = resources::device_id(db);
    let mut out = Vec::new();
    for m in manifests {
        for f in &m.files {
            let Some(head) = &f.head_revision_id else {
                continue;
            };
            let local: Option<(String, Option<String>)> = db
                .conn
                .query_row(
                    "SELECT current_path, current_revision_id FROM resource_files WHERE id=?1",
                    [&f.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(e2s)?;
            let Some((path, local_head)) = local else {
                continue;
            };
            let known: bool = db
                .conn
                .query_row("SELECT COUNT(*) FROM revisions WHERE id=?1", [head], |r| {
                    r.get::<_, i64>(0)
                })
                .map_err(e2s)?
                > 0;
            if known {
                continue;
            }
            let Some(rev) = f.revisions.iter().find(|r| &r.id == head) else {
                continue;
            };
            // Fast-forward only if the backup's chain contains our head.
            let diverged = match &local_head {
                Some(lh) => !f.revisions.iter().any(|r| &r.id == lh),
                None => false,
            };
            out.push(NewerInBackup {
                path,
                file_id: f.id.clone(),
                revision_id: head.clone(),
                device_id: rev.device_id.clone(),
                this_device: rev.device_id == me,
                observed_at: rev.observed_at.clone(),
                diverged,
            });
        }
    }
    Ok(out)
}

/// Fetch the backup's newer revision and make it current here (an explicit pull, never automatic).
/// Intermediate revisions from the other computer are recorded so both chains match.
pub fn refresh(
    r: &Revs,
    provider: &dyn BackupProvider,
    manifests: &[Manifest],
    file_id: &str,
) -> Result<String, String> {
    let f = manifests
        .iter()
        .flat_map(|m| m.files.iter())
        .find(|f| f.id == file_id)
        .ok_or("That file isn't in the backup")?;
    let head = f.head_revision_id.clone().ok_or("no head")?;
    let rev = f
        .revisions
        .iter()
        .find(|x| x.id == head)
        .ok_or("head missing from manifest")?;
    let remote = f
        .remote_id
        .clone()
        .ok_or("The backup has no copy of this file yet")?;
    let local_head: Option<String> =
        r.db.conn
            .query_row(
                "SELECT current_revision_id FROM resource_files WHERE id=?1",
                [file_id],
                |x| x.get(0),
            )
            .optional()
            .map_err(e2s)?
            .flatten();
    if let Some(lh) = &local_head {
        if !f.revisions.iter().any(|x| &x.id == lh) {
            return Err("This file was changed here too. Open its history to decide which version to keep; nothing was replaced.".into());
        }
    }
    let tmp_dir = r
        .lib
        .own_dir()
        .join("incoming");
    std::fs::create_dir_all(&tmp_dir).map_err(e2s)?;
    let tmp = tmp_dir.join(format!("{head}.{}", f.extension));
    provider.fetch(&remote, &tmp).map_err(e2s)?;
    let got = sha256_file(&tmp).map_err(e2s)?;
    if got != rev.sha256 {
        let _ = std::fs::remove_file(&tmp);
        return Err(
            "The backup copy didn't match its record (it may still be uploading). Try again later."
                .into(),
        );
    }
    // Revisions between our head and theirs (made on the other computer) are recorded as history.
    let start = local_head
        .as_ref()
        .and_then(|lh| f.revisions.iter().position(|x| &x.id == lh))
        .map(|i| i + 1)
        .unwrap_or(0);
    for mid in &f.revisions[start..] {
        if mid.id == head {
            break;
        }
        let _ = r.db.conn.execute(
            "INSERT OR IGNORE INTO revisions (id, resource_file_id, parent_revision_id, sha256, size, store_path, device_id, observed_at, doc_modified_at, provenance, pinned, state, file_name)
             VALUES (?1,?2,(SELECT id FROM revisions WHERE id=?3),?4,?5,NULL,?6,?7,?8,?9,0,'archived',?10)",
            params![mid.id, file_id, mid.parent, mid.sha256, mid.size, mid.device_id, mid.observed_at, mid.doc_modified_at, mid.provenance, mid.file_name],
        );
    }
    let id = resources::apply_as(
        r,
        file_id,
        &tmp,
        &got,
        Provenance::Refresh,
        false,
        Some(&head),
    )?;
    let _ = std::fs::remove_file(&tmp);
    let path: String =
        r.db.conn
            .query_row(
                "SELECT current_path FROM resource_files WHERE id=?1",
                [file_id],
                |x| x.get(0),
            )
            .map_err(e2s)?;
    let _ = r.db.log_activity(
        "backup.refreshed",
        &format!("Refreshed {path} with the newer version from the backup"),
        Some(file_id),
    );
    Ok(id)
}

/// Put a library file back from the backup (it was deleted or damaged here). Never overwrites a
/// different file: the local copy, if any, is kept in history first by `apply`.
pub fn restore_file(
    r: &Revs,
    provider: &dyn BackupProvider,
    dest: &Destination,
    file_id: &str,
) -> Result<(), String> {
    let (remote, path, sha): (String, String, String) = r
        .db
        .conn
        .query_row(
            "SELECT m.remote_id, f.current_path, rv.sha256 FROM remote_mappings m JOIN resource_files f ON f.id=m.resource_file_id JOIN revisions rv ON rv.id=m.remote_revision WHERE m.resource_file_id=?1 AND m.destination_id=?2",
            params![file_id, dest.id],
            |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?)),
        )
        .optional()
        .map_err(e2s)?
        .ok_or("This file isn't in the backup yet")?;
    let abs = r.lib.resolve(&path).map_err(e2s)?;
    if abs.exists() && sha256_file(&abs).ok().as_deref() == Some(sha.as_str()) {
        return Ok(());
    }
    let tmp_dir = r
        .lib
        .own_dir()
        .join("incoming");
    std::fs::create_dir_all(&tmp_dir).map_err(e2s)?;
    let tmp = tmp_dir.join(format!("{file_id}.restore"));
    provider.fetch(&remote, &tmp).map_err(e2s)?;
    if sha256_file(&tmp).map_err(e2s)? != sha {
        let _ = std::fs::remove_file(&tmp);
        return Err("The backup copy didn't match its record; nothing was changed".into());
    }
    if abs.exists() {
        resources::apply(r, file_id, &tmp, &sha, Provenance::Restore, false)?;
    } else {
        if let Some(d) = abs.parent() {
            std::fs::create_dir_all(d).map_err(e2s)?;
        }
        std::fs::rename(&tmp, &abs)
            .or_else(|_| std::fs::copy(&tmp, &abs).map(|_| ()))
            .map_err(e2s)?;
        r.db.conn.execute("UPDATE resources SET archived=0 WHERE id=(SELECT v.resource_id FROM resource_files f JOIN variants v ON v.id=f.variant_id WHERE f.id=?1)", [file_id]).map_err(e2s)?;
        let _ = crate::index::add(r.db, r.lib, &path);
    }
    let _ = std::fs::remove_file(&tmp);
    let _ = r.db.log_activity(
        "backup.restored",
        &format!("Restored {path} from the backup"),
        Some(file_id),
    );
    Ok(())
}

// ------------------------------------------------------------------------------------------------
// Database lost: rebuild the registry from the backup's manifests (acceptance test 15)

#[derive(Debug, Default, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RebuildStats {
    pub resources: u32,
    pub files: u32,
    pub revisions: u32,
    /// Files listed in the backup but not present in the library (restore them from the backup).
    pub missing_locally: u32,
}

/// Recreate resources, variants, files and revision chains with their original ids. Run against an
/// empty registry (a new database); existing rows are left alone. A sweep afterwards reconciles the
/// library with what was rebuilt.
pub fn rebuild(
    db: &ProfileDb,
    lib: &Library,
    dest: Option<&Destination>,
    manifests: &[Manifest],
) -> Result<RebuildStats, String> {
    let mut st = RebuildStats::default();
    let tx = db.conn.unchecked_transaction().map_err(e2s)?;
    for m in manifests {
        let r = &m.resource;
        st.resources += db
            .conn
            .execute(
                "INSERT OR IGNORE INTO resources (id, title, doc_type, scope, created_at, ident_key) VALUES (?1,?2,?3,?4,?5,?6)",
                params![r.id, r.title, r.doc_type, r.scope, r.created_at, r.ident_key],
            )
            .map_err(e2s)? as u32;
        for v in &m.variants {
            db.conn
                .execute(
                    "INSERT OR IGNORE INTO variants (id, resource_id, is_key, version_letter, differentiation) VALUES (?1,?2,?3,?4,?5)",
                    params![v.id, r.id, v.is_key as i64, v.version_letter, v.differentiation],
                )
                .map_err(e2s)?;
        }
        for f in &m.files {
            let added = db
                .conn
                .execute(
                    "INSERT OR IGNORE INTO resource_files (id, variant_id, format_role, extension, current_path, current_revision_id) VALUES (?1,?2,?3,?4,?5,?6)",
                    params![f.id, f.variant_id, f.format_role, f.extension, f.path, f.head_revision_id],
                )
                .map_err(e2s)?;
            if added == 0 {
                continue;
            }
            st.files += 1;
            for rv in &f.revisions {
                let state = if Some(&rv.id) == f.head_revision_id.as_ref() {
                    "current"
                } else {
                    "archived"
                };
                // The local version store may have survived the database: reuse intact copies.
                let srel = format!(
                    "{}/versions/{}/{}.{}",
                    file_registry::library::BUTLER_DIR,
                    r.id,
                    rv.id,
                    f.extension
                );
                let store = (sha256_file(&lib.place(&srel)).ok().as_deref()
                    == Some(rv.sha256.as_str()))
                .then_some(srel);
                st.revisions += db
                    .conn
                    .execute(
                        "INSERT OR IGNORE INTO revisions (id, resource_file_id, parent_revision_id, sha256, size, store_path, device_id, observed_at, doc_modified_at, provenance, pinned, state, file_name, store_kind)
                         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,?11,?12,?13)",
                        params![rv.id, f.id, rv.parent, rv.sha256, rv.size, store, rv.device_id, rv.observed_at, rv.doc_modified_at, rv.provenance, state, rv.file_name, store.as_ref().map(|_| "copy")],
                    )
                    .map_err(e2s)? as u32;
                db.conn
                    .execute("INSERT OR IGNORE INTO file_hashes (sha256, size, first_revision_id, seen_count) VALUES (?1,?2,?3,1)", params![rv.sha256, rv.size, rv.id])
                    .map_err(e2s)?;
            }
            if let (Some(d), Some(remote)) = (dest, &f.remote_id) {
                db.conn
                    .execute(
                        "INSERT OR IGNORE INTO remote_mappings (resource_file_id, destination_id, remote_id, remote_revision, verify_state) VALUES (?1,?2,?3,?4,'unverified')",
                        params![f.id, d.id, remote, f.head_revision_id],
                    )
                    .map_err(e2s)?;
            }
            if !lib.root().join(&f.path).exists() {
                st.missing_locally += 1;
            }
        }
    }
    tx.commit().map_err(e2s)?;
    let _ = db.log_activity(
        "backup.rebuilt",
        &format!(
            "Rebuilt the library record from the backup: {} documents, {} files, {} versions",
            st.resources, st.files, st.revisions
        ),
        None,
    );
    Ok(st)
}

/// Convenience used by the app and tests: everything a destination holds for this profile.
pub fn manifests_from(
    provider: &dyn BackupProvider,
    profile_id: &str,
) -> Result<Vec<Manifest>, String> {
    read_manifests(provider, profile_id)
}

#[cfg(test)]
mod tests;
