//! File requests from Content Factory (ADR-0022 addendum, playbook A5).
//!
//! Content Factory's File button leaves `file-request.json` in the job folder. File Butler runs its
//! own File command for that job, exactly as its File button does, once per `requestId`, and only
//! when the request is for the job's ticket as it is now and the job is Ready to file (or failed, or
//! partly filed: Try again). Anything else files nothing and says why in the receipt.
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
            Err("This File request predates the latest run. Press File again.".into())
        }
        _ => Err("The File request or finish time couldn't be verified. Press File again.".into()),
    }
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
                    "The File request time is invalid. Nothing was filed. Press File again.",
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
            "The File request couldn't be read, so nothing was filed. Press File again.",
        );
    };
    if answered.as_deref() == Some(req.request_id.as_str()) {
        return Ok(None); // already answered: once per request
    }
    let id = Some(req.request_id.as_str());
    if req.job_id != job_id {
        return refuse(
            ctx,
            dir,
            &job_id,
            id,
            "The File request is for another job, so nothing was filed.",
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
            "The File request was made for a different copy of the job's ticket, so nothing was filed.",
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
        // Being filed right now (File pressed in File Butler): the request waits.
        "filing" => return Ok(None),
        "filed" => return refuse(ctx, dir, &job_id, id, "This job is already filed."),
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
                &format!("This job isn't ready to file: {why}. Nothing was filed."),
            );
        }
    }

    // Recorded before filing, so every receipt from here on answers this request.
    record(ctx, &job_id, id, None, None)?;
    let _ = ctx.db.log_activity(
        "job.file-request",
        &format!("Content Factory asked to file job {}", short(&job_id)),
        Some(&job_id),
    );
    let replace = req.replace.clone();
    match filing::file_with_request(
        ctx,
        shull_science().as_deref(),
        &job_id,
        replace,
        Some(&req.requested_at),
        &|_| {},
    ) {
        Ok(f) => Ok(Some(Answer::Filed {
            request_id: req.request_id,
            state: f.state,
        })),
        Err(e) => refuse(ctx, dir, &job_id, id, &format!("Nothing was filed: {e}")),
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
    } else if let Some(r) = fs::read(dir.join(RECEIPT))
        .ok()
        .and_then(|b| serde_json::from_slice::<Receipt>(&b).ok())
        .filter(|r| r.job_id == job_id)
    {
        write_receipt(ctx, dir, job_id, r)?;
    }
    let _ = ctx.db.log_activity(
        "job.file-request",
        &format!(
            "Content Factory asked to file job {}; nothing was filed: {reason}",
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
