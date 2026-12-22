//! Save requests from Content Factory (ADR-0022 addendum, playbook A5; `file-request.json`).
//!
//! Content Factory's Save button leaves `file-request.json` in the job folder. File Butler runs its
//! own Save command for that job, exactly as its Save button does, once per `requestId`, and only
//! when the request is for the job's ticket as it is now and the job is ready to save (or failed,
//! partly saved or interrupted: Try again). Anything else saves nothing and says why in the receipt.
//!
//! The request is read where the job folder is read: when it changes, and when File Butler starts
//! (the outbox is read in full then), so a request left while File Butler was closed is acted on at
//! the next start. File Butler leaves the request in place. Content Factory archives it before regeneration.

use super::*;

/// What File Butler did with a File request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    /// It filed the job; the state is filed, partly-filed or failed (the receipt has the details).
    Filed { request_id: String, state: String },
    /// It filed nothing, for this reason (also in the receipt, as a `file-request` problem).
    Refused {
        request_id: Option<String>,
        reason: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    job_id: String,
    ticket_sha256: String,
    request_id: String,
    requested_at: String,
    #[serde(default)]
    replace: Vec<filing::Replace>,
}

/// The ticket survives regeneration. Only a press at or after the current finish can approve it.
/// Compare instants, allowing equality because Content Factory writes whole seconds.
pub(super) fn check_time(ctx: &Ctx, job_id: &str, requested_at: &str) -> Result<(), String> {
    let finished_at: Option<String> = ctx
        .db
        .conn
        .query_row(
            "SELECT finished_at FROM generation_jobs WHERE job_id=?1",
            [job_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let parse = |s: &str| chrono::DateTime::parse_from_rfc3339(s).ok();
    match (parse(requested_at), finished_at.as_deref().and_then(parse)) {
        (Some(press), Some(finish)) if press >= finish => Ok(()),
        (Some(_), Some(_)) => {
            Err("Save was pressed before the latest run finished. Press Save again.".into())
        }
        _ => Err("When Save was pressed couldn't be checked against the run. Press Save again.".into()),
    }
}

/// The older documents Matt said to replace, in the request this job last acted on: a save that was
/// interrupted, or had to wait for Google Drive, goes on with the same go-ahead.
pub(super) fn approved(ctx: &Ctx, job_id: &str) -> Vec<filing::Replace> {
    let row: rusqlite::Result<(String, Option<String>, Option<String>)> = ctx.db.conn.query_row(
        "SELECT folder, ticket_sha256, file_request_id FROM generation_jobs WHERE job_id=?1",
        [job_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    );
    let Ok((folder, ticket, answered)) = row else {
        return vec![];
    };
    fs::read(Path::new(&folder).join(FILE_REQUEST))
        .ok()
        .and_then(|b| {
            let text = String::from_utf8_lossy(&b).into_owned();
            serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')).ok()
        })
        .filter(|v| file_request_validator().is_valid(v))
        .and_then(|v| serde_json::from_value::<Request>(v).ok())
        .filter(|r| {
            r.job_id == job_id
                && Some(&r.request_id) == answered.as_ref()
                && Some(&r.ticket_sha256) == ticket.as_ref()
        })
        .map(|r| r.replace)
        .unwrap_or_default()
}

/// Act on the job folder's File request, if it has one File Butler hasn't answered yet.
/// `shull_science` is asked for only when the job is filed.
pub fn act(
    ctx: &Ctx,
    dir: &Path,
    shull_science: impl FnOnce() -> Option<PathBuf>,
) -> Result<Option<Answer>, String> {
    let Some(job_id) = dir.file_name().map(|n| n.to_string_lossy().to_string()) else {
        return Ok(None);
    };
    let Ok(bytes) = fs::read(dir.join(FILE_REQUEST)) else {
        return Ok(None);
    };
    // Only a job File Butler has read (intake runs first).
    let Some((state, ticket_sha, answered, outcome)) = ctx
        .db
        .conn
        .query_row(
            "SELECT state, ticket_sha256, file_request_id, outcome FROM generation_jobs WHERE job_id=?1",
            [&job_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };

    let text = String::from_utf8_lossy(&bytes);
    let value: Option<serde_json::Value> =
        serde_json::from_str(text.trim_start_matches('\u{feff}')).ok();
    let valid = value
        .as_ref()
        .is_some_and(|v| file_request_validator().is_valid(v));
    // A malformed timestamp must still answer an otherwise valid request, or
    // Content Factory will keep waiting and File Butler will retry the refusal.
    if let Some(v) = value.as_ref().filter(|_| !valid) {
        if file_request_validator()
            .iter_errors(v)
            .all(|e| e.instance_path().to_string() == "/requestedAt")
        {
            if let Some(id) = v["requestId"].as_str() {
                if answered.as_deref() == Some(id) {
                    return Ok(None);
                }
                return refuse(
                    ctx,
                    dir,
                    &job_id,
                    Some(id),
                    "The time in the Save request is invalid, so nothing was saved. Press Save again.",
                );
            }
        }
    }
    let Some(req) = value
        .filter(|_| valid)
        .and_then(|v| serde_json::from_value::<Request>(v).ok())
    else {
        return refuse(
            ctx,
            dir,
            &job_id,
            None,
            "The Save request couldn't be read, so nothing was saved. Press Save again.",
        );
    };
    if answered.as_deref() == Some(req.request_id.as_str()) {
        say_so(ctx, dir, &job_id)?; // the answer didn't get into the receipt if File Butler was closed right then
        return Ok(None); // already answered: once per request
    }
    let id = Some(req.request_id.as_str());
    if req.job_id != job_id {
        return refuse(
            ctx,
            dir,
            &job_id,
            id,
            "The Save request is for another job, so nothing was saved.",
        );
    }
    let now_sha = fs::read(dir.join(TICKET))
        .ok()
        .map(|b| hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&b)));
    if now_sha.as_deref() != Some(req.ticket_sha256.as_str())
        || ticket_sha.as_deref() != Some(req.ticket_sha256.as_str())
    {
        return refuse(
            ctx,
            dir,
            &job_id,
            id,
            "The Save request was made for a different copy of the job's ticket, so nothing was saved.",
        );
    }
    if matches!(state.as_str(), "ready" | "mismatch") {
        if let Err(reason) = check_time(ctx, &job_id, &req.requested_at) {
            return refuse(ctx, dir, &job_id, id, &reason);
        }
    }
    if let ("mismatch", Some(stopped @ ("failed" | "cancelled"))) =
        (state.as_str(), outcome.as_deref())
    {
        return refuse(ctx, dir, &job_id, id, &generation_stopped_reason(stopped));
    }
    match state.as_str() {
        "ready" | "failed" | "partly-filed" => {}
        // Being saved right now (Save pressed in File Butler): the request waits. One that was
        // interrupted goes on.
        "filing" if filing::running(ctx, &job_id) => return Ok(None),
        "filing" => {}
        "filed" => return refuse(ctx, dir, &job_id, id, "This job is already saved."),
        other => {
            let why = match other {
                "mismatch" => "its files don't match the ticket",
                "rejected" => "File Butler refused its ticket",
                "waiting" => "Claude Code hasn't finished it",
                o => o,
            };
            return refuse(
                ctx,
                dir,
                &job_id,
                id,
                &format!("This job isn't ready to save: {why}. Nothing was saved."),
            );
        }
    }

    let _ = ctx.db.log_activity(
        "job.file-request",
        &format!("Fenix asked to save job {}", short(&job_id)),
        Some(&job_id),
    );
    let replace = req.replace.clone();
    match filing::file_with_request(
        ctx,
        shull_science().as_deref(),
        &job_id,
        replace,
        Some((&req.request_id, &req.requested_at)),
        &|_| {},
    ) {
        Ok(f) => Ok(Some(Answer::Filed {
            request_id: req.request_id,
            state: f.state,
        })),
        Err(e) => {
            let stopped: bool = ctx
                .db
                .conn
                .query_row(
                    "SELECT state='filing' FROM generation_jobs WHERE job_id=?1",
                    [&job_id],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            let why = if stopped {
                format!("Saving stopped part way ({e}). File Butler goes on with it by itself.")
            } else {
                format!("Nothing was saved: {e}")
            };
            refuse(ctx, dir, &job_id, id, &why)
        }
    }
}

/// Keep the request's answer: its ID, and when refused, why and in which state.
fn record(
    ctx: &Ctx,
    job_id: &str,
    request_id: Option<&str>,
    problem: Option<&str>,
    state: Option<&str>,
) -> Result<(), String> {
    ctx.db
        .conn
        .execute(
            "UPDATE generation_jobs SET file_request_id=COALESCE(?1, file_request_id), file_request_problem=?2,
                file_request_state=?3 WHERE job_id=?4",
            params![request_id, problem, state, job_id],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Write the receipt on disk again as it is, with the request's answer as recorded. One that says it already is left alone.
fn say_so(ctx: &Ctx, dir: &Path, job_id: &str) -> Result<(), String> {
    match fs::read(dir.join(RECEIPT))
        .ok()
        .and_then(|b| serde_json::from_slice::<Receipt>(&b).ok())
        .filter(|r| r.job_id == job_id)
    {
        Some(r) => write_receipt(ctx, dir, job_id, r).map(|_| ()),
        None => Ok(()),
    }
}

/// File nothing, and say why in the receipt.
fn refuse(
    ctx: &Ctx,
    dir: &Path,
    job_id: &str,
    request_id: Option<&str>,
    reason: &str,
) -> Result<Option<Answer>, String> {
    let state: String = ctx
        .db
        .conn
        .query_row(
            "SELECT state FROM generation_jobs WHERE job_id=?1",
            [job_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    record(ctx, job_id, request_id, Some(reason), Some(&state))?;
    // The receipt is rewritten with the reason. Intake rewrites it for the states intake owns; after
    // File was pressed, the receipt on disk is written again as it is, with the reason added.
    if matches!(
        state.as_str(),
        "waiting" | "rejected" | "mismatch" | "ready"
    ) {
        intake(ctx, dir)?;
    } else {
        say_so(ctx, dir, job_id)?;
    }
    let _ = ctx.db.log_activity(
        "job.file-request",
        &format!(
            "Fenix asked to save job {}; it wasn't: {reason}",
            short(job_id)
        ),
        Some(job_id),
    );
    Ok(Some(Answer::Refused {
        request_id: request_id.map(Into::into),
        reason: reason.into(),
    }))
}

#[cfg(test)]
#[path = "request_tests.rs"]
mod tests;
