//! Content Factory job intake (ADR-0022, playbook A3).
//!
//! Content Factory writes a job folder into its outbox: `job.json` (the ticket, written once before
//! Claude Code starts), the documents Claude Code saves, and `finished.json` when the run ends. This
//! module reads such a folder and decides what it holds:
//! - **rejected**: the ticket itself is bad (schema, an unknown section or type, a name that doesn't
//!   say what its line says, a changed ticket);
//! - **waiting**: no `finished.json` yet. Nothing is matched before it exists, so a half-written
//!   document is never taken;
//! - **mismatch**: generation stopped unsuccessfully, a required output is missing, or a file matches no line (sent to the Inbox with
//!   the reason, never filed on a guess);
//! - **ready**: generation completed and every required output is there. Filing waits for the File button: `filing`
//!   (playbook A4) takes the job from there.
//!
//! It writes `receipt.json` back into the folder, atomically, and only when what it says changed.
//! It never moves, renames or deletes anything in the job folder. Paths, names, codes and
//! fingerprints only: no document contents, no notes (ADR-0007).
//!
//! The ticket and finished-marker rules live in `packages/generation-schema/schema/` and are checked
//! here with those same files, not a copy of them.

use crate::pipeline::{Ctx, Proposal};
use crate::{filters, index};
use classify::{parse_name, NameScope, RulePack};
use file_registry::library::sha256_file;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use ts_rs::TS;

pub const TICKET: &str = "job.json";
pub const FINISHED: &str = "finished.json";
pub const RECEIPT: &str = "receipt.json";
pub const PROMPT: &str = "prompt.md";
/// Content Factory's File button (ADR-0022 addendum): see `request`.
pub const FILE_REQUEST: &str = "file-request.json";
/// The folder Content Factory writes into (ADR-0022 §4), under Documents.
pub const OUTBOX_NAME: &str = "Content Factory Outbox";
/// The kind the engine gives the outbox when it watches it alongside the watched folders.
pub const OUTBOX_KIND: &str = "content-factory";

const TICKET_SCHEMA: &str =
    include_str!("../../../packages/generation-schema/schema/ticket.schema.json");
const FINISHED_SCHEMA: &str =
    include_str!("../../../packages/generation-schema/schema/finished.schema.json");
const FILE_REQUEST_SCHEMA: &str =
    include_str!("../../../packages/generation-schema/schema/file-request.schema.json");
#[cfg(test)]
pub(crate) const RECEIPT_SCHEMA: &str =
    include_str!("../../../packages/generation-schema/schema/receipt.schema.json");

static APP_VERSION: OnceLock<String> = OnceLock::new();

/// The File Butler version written into receipts. Set once by the app at start.
pub fn set_app_version(v: &str) {
    let _ = APP_VERSION.set(v.to_string());
}

fn app_version() -> String {
    APP_VERSION.get().cloned().unwrap_or_else(|| "0.0.0".into())
}

fn compile(schema: &str) -> jsonschema::Validator {
    let s: serde_json::Value = serde_json::from_str(schema).expect("schema is JSON");
    jsonschema::options()
        .should_validate_formats(true)
        .build(&s)
        .expect("schema compiles")
}

fn ticket_validator() -> &'static jsonschema::Validator {
    static V: OnceLock<jsonschema::Validator> = OnceLock::new();
    V.get_or_init(|| compile(TICKET_SCHEMA))
}

fn finished_validator() -> &'static jsonschema::Validator {
    static V: OnceLock<jsonschema::Validator> = OnceLock::new();
    V.get_or_init(|| compile(FINISHED_SCHEMA))
}

fn file_request_validator() -> &'static jsonschema::Validator {
    static V: OnceLock<jsonschema::Validator> = OnceLock::new();
    V.get_or_init(|| compile(FILE_REQUEST_SCHEMA))
}

#[cfg(test)]
pub(crate) fn receipt_validator() -> &'static jsonschema::Validator {
    static V: OnceLock<jsonschema::Validator> = OnceLock::new();
    V.get_or_init(|| compile(RECEIPT_SCHEMA))
}

// ---------------------------------------------------------------------------------------------
// The ticket and the finished marker, as read (their rules are in the schema files).

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub job_id: String,
    pub created_at: String,
    pub workwork: TicketWorkWork,
    pub course: String,
    pub unit: Option<u32>,
    /// A midterm or final exam (SHULL-CHG-0166): no unit; filed in [Course]/Exams/<year> ….
    #[serde(default)]
    pub exam: Option<TicketExam>,
    pub template: String,
    #[serde(rename = "type")]
    pub doc_type: String,
    pub resources: Vec<TicketResource>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketExam {
    /// `midterm` or `final`.
    pub scope: String,
    /// `2026-27`: the year folder's name.
    pub school_year: String,
    pub units: Vec<u32>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TicketWorkWork {
    pub commit: String,
    #[serde(default)]
    pub dirty: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketResource {
    pub line: String,
    pub intent: String,
    pub scope: String,
    pub sections: Vec<String>,
    pub existing: Option<Existing>,
    pub outputs: Vec<TicketOutput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Existing {
    pub resource_id: String,
    pub revision_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketOutput {
    pub line: String,
    pub role: String,
    pub version: Option<String>,
    pub differentiation: Option<String>,
    pub format: String,
    pub expected_name: String,
    #[serde(default = "yes")]
    pub required: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Finished {
    job_id: String,
    ticket_sha256: String,
    finished_at: String,
    outcome: String,
    #[serde(default)]
    attempt: Option<u32>,
}

// ---------------------------------------------------------------------------------------------
// The receipt (packages/generation-schema/schema/receipt.schema.json).

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, rename = "JobProblem")]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub line: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub file: Option<String>,
    pub message: String,
}

fn generation_stopped_reason(outcome: &str) -> String {
    format!("Generation {outcome}. Retry in Content Factory before filing.")
}

fn problem(code: &str, line: Option<&str>, file: Option<&str>, message: String) -> Problem {
    let mut message = message;
    if message.chars().count() > 400 {
        message = message.chars().take(399).collect::<String>() + "…";
    }
    Problem {
        code: code.into(),
        line: line.map(Into::into),
        file: file.map(Into::into),
        message,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReceiptOutput {
    line: String,
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    filed: Option<filing::ReceiptFiled>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error: Option<filing::OutputError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Unexpected {
    file: String,
    sha256: String,
    inbox: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReceiptFileButler {
    version: String,
    rules: String,
    rules_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Receipt {
    schema: String,
    kind: String,
    job_id: String,
    ticket_sha256: String,
    written_at: String,
    sequence: i64,
    file_butler: ReceiptFileButler,
    state: String,
    problems: Vec<Problem>,
    outputs: Vec<ReceiptOutput>,
    unexpected: Vec<Unexpected>,
    /// The last File request acted on (filled in by `write_receipt`, from the database).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    file_request_id: Option<String>,
}

impl Receipt {
    /// What the receipt says, without when it was written: rewritten only when this changes.
    fn substance(&self) -> serde_json::Value {
        let mut v = serde_json::to_value(self).unwrap();
        let o = v.as_object_mut().unwrap();
        o.remove("writtenAt");
        o.remove("sequence");
        v
    }
}

// ---------------------------------------------------------------------------------------------

/// What intake decided about one job folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, rename = "JobIntake")]
#[serde(rename_all = "camelCase")]
pub struct Intake {
    pub job_id: String,
    /// waiting | rejected | mismatch | ready (filing and later states belong to the File command)
    pub state: String,
    pub problems: Vec<Problem>,
    /// Whether receipt.json was (re)written by this pass.
    pub receipt_written: bool,
}

/// The job folder a path in the outbox belongs to: the outbox's direct child that contains it.
pub fn job_dir_of(outbox: &Path, p: &Path) -> Option<PathBuf> {
    let rel = p.strip_prefix(outbox).ok()?;
    let first = rel.components().next()?;
    let dir = outbox.join(first);
    dir.is_dir().then_some(dir)
}

fn is_ulid(s: &str) -> bool {
    s.len() == 26
        && s.chars().all(|c| {
            c.is_ascii_digit() || (c.is_ascii_uppercase() && !matches!(c, 'I' | 'L' | 'O' | 'U'))
        })
}

fn now() -> String {
    file_registry::time::now_rfc3339()
}

/// Read one job folder and record what it holds. `Ok(None)` when it isn't a job (yet): no
/// `job.json`, a folder whose name isn't a job ID, or a job the File command has taken over.
pub fn intake(ctx: &Ctx, dir: &Path) -> Result<Option<Intake>, String> {
    let Some(job_id) = dir.file_name().map(|n| n.to_string_lossy().to_string()) else {
        return Ok(None);
    };
    let ticket_path = dir.join(TICKET);
    if !is_ulid(&job_id) || !ticket_path.is_file() {
        return Ok(None);
    }
    let state_now: Option<String> = ctx
        .db
        .conn
        .query_row(
            "SELECT state FROM generation_jobs WHERE job_id=?1",
            [&job_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if matches!(
        state_now.as_deref(),
        Some("filing" | "filed" | "partly-filed" | "failed")
    ) {
        return Ok(None); // the File command owns it now
    }

    let bytes = fs::read(&ticket_path).map_err(|e| format!("Can't read {TICKET}: {e}"))?;
    let ticket_sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&bytes));
    let mut problems = Vec::new();
    let ticket = read_ticket(&bytes, &job_id, &mut problems);
    if let Some(t) = &ticket {
        check_ticket(ctx, t, &mut problems);
    }

    let mut outputs = Vec::new();
    let mut unexpected = Vec::new();
    let mut files: Vec<FileRow> = Vec::new();
    let mut finished = None;
    let state = match ticket.as_ref().filter(|_| problems.is_empty()) {
        None => "rejected",
        Some(t) => match read_finished(dir, &job_id, &ticket_sha, &mut problems) {
            None if problems.is_empty() => "waiting",
            None => "rejected",
            Some(f) => {
                // Preserve the output inventory for recovery, but never promote an
                // unsuccessful generation, even when all expected names exist.
                // "failed" is reserved for filing retries, so use the v1 mismatch state.
                if f.outcome != "completed" {
                    problems.push(problem(
                        "other",
                        None,
                        None,
                        generation_stopped_reason(&f.outcome),
                    ));
                }
                finished = Some(f);
                match_outputs(
                    ctx,
                    dir,
                    t,
                    &mut problems,
                    &mut outputs,
                    &mut unexpected,
                    &mut files,
                )?;
                if problems.is_empty() {
                    "ready"
                } else {
                    "mismatch"
                }
            }
        },
    };
    if state != "ready" && state != "mismatch" {
        // Before matching (or when the ticket is bad), the lines are listed, none matched yet.
        if let Some(t) = &ticket {
            files = lines(t)
                .map(|(r, o)| FileRow::line(r, o, "missing"))
                .collect();
        }
    }

    record(
        ctx,
        &job_id,
        dir,
        &ticket_sha,
        state,
        ticket.as_ref(),
        finished.as_ref(),
        &problems,
        &files,
    )?;
    let receipt = Receipt {
        schema: "shull.generation/1".into(),
        kind: "receipt".into(),
        job_id: job_id.clone(),
        ticket_sha256: ticket_sha,
        written_at: now(),
        sequence: 0,
        file_butler: filing::file_butler(ctx),
        state: state.into(),
        problems: problems.clone(),
        outputs,
        unexpected,
        file_request_id: None,
    };
    let written = write_receipt(ctx, dir, &job_id, receipt)?;
    if written && state_now.as_deref() != Some(state) {
        let msg = match state {
            "ready" => format!("Content Factory job {} is ready to file", short(&job_id)),
            "waiting" => format!(
                "Content Factory job {} is waiting for its documents",
                short(&job_id)
            ),
            _ => format!(
                "Content Factory job {} needs a look: {}",
                short(&job_id),
                problems.first().map(|p| p.message.as_str()).unwrap_or("")
            ),
        };
        let _ = ctx
            .db
            .log_activity(&format!("job.{state}"), &msg, Some(&job_id));
    }
    Ok(Some(Intake {
        job_id,
        state: state.into(),
        problems,
        receipt_written: written,
    }))
}

fn short(job_id: &str) -> &str {
    &job_id[job_id.len().saturating_sub(6)..]
}

pub(crate) fn schema_errors(
    validator: &jsonschema::Validator,
    v: &serde_json::Value,
) -> Vec<String> {
    validator
        .iter_errors(v)
        .map(|e| {
            let at = e.instance_path().to_string();
            if at.is_empty() {
                e.to_string()
            } else {
                format!("{at}: {e}")
            }
        })
        .collect()
}

fn read_ticket(bytes: &[u8], job_id: &str, problems: &mut Vec<Problem>) -> Option<Ticket> {
    let text = String::from_utf8_lossy(bytes);
    let v: serde_json::Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(v) => v,
        Err(e) => {
            problems.push(problem(
                "schema",
                None,
                Some(TICKET),
                format!("The job ticket isn't readable JSON ({e})."),
            ));
            return None;
        }
    };
    let errs = schema_errors(ticket_validator(), &v);
    if !errs.is_empty() {
        problems.push(problem(
            "schema",
            None,
            Some(TICKET),
            format!(
                "The job ticket doesn't follow shull.generation/1: {}",
                errs.join("; ")
            ),
        ));
        return None;
    }
    let t: Ticket = match serde_json::from_value(v) {
        Ok(t) => t,
        Err(e) => {
            problems.push(problem(
                "schema",
                None,
                Some(TICKET),
                format!("The job ticket can't be read: {e}"),
            ));
            return None;
        }
    };
    if t.job_id != job_id {
        problems.push(problem(
            "schema",
            None,
            Some(TICKET),
            format!(
                "The ticket's job ID {} isn't its folder's name {job_id}.",
                t.job_id
            ),
        ));
        return None;
    }
    Some(t)
}

fn lines(t: &Ticket) -> impl Iterator<Item = (&TicketResource, &TicketOutput)> {
    t.resources
        .iter()
        .flat_map(|r| r.outputs.iter().map(move |o| (r, o)))
}

fn course_name(pack: &RulePack, course: &str) -> String {
    pack.courses
        .get(course)
        .map(|c| c.name.clone())
        .unwrap_or_else(|| course.to_string())
}

/// The checks the schema can't make: against the WorkWork rules in use and the library.
fn check_ticket(ctx: &Ctx, t: &Ticket, problems: &mut Vec<Problem>) {
    let Some(pack) = ctx.pack else {
        problems.push(problem(
            "other",
            None,
            None,
            "Content Factory jobs are filed by a teaching profile; this one isn't.".into(),
        ));
        return;
    };
    let rules_at = if pack.commit.is_empty() {
        String::new()
    } else {
        format!(" (rules @ {})", &pack.commit[..7.min(pack.commit.len())])
    };
    let cname = course_name(pack, &t.course);
    if !pack.types.iter().any(|x| x == &t.doc_type) {
        problems.push(problem(
            "unknown-type",
            None,
            None,
            format!(
                "\"{}\" isn't a document type in WorkWork's NAMING.md{rules_at}.",
                t.doc_type.replace('_', " ")
            ),
        ));
    }
    let mut seen_lines = std::collections::HashSet::new();
    let mut seen_names = std::collections::HashSet::new();
    for r in &t.resources {
        if !seen_lines.insert(r.line.clone()) {
            problems.push(problem(
                "duplicate-output",
                Some(&r.line),
                None,
                format!("Line {} appears twice on the ticket.", r.line),
            ));
        }
        // Sections and units must be in the course's DECISIONS.md: never guessed (ADR-0023 §5).
        match r.scope.as_str() {
            "midterm" | "final" => match &t.exam {
                None => problems.push(problem(
                    "name-mismatch",
                    Some(&r.line),
                    None,
                    format!(
                        "Line {} is for a {} exam but the ticket has no exam.",
                        r.line, r.scope
                    ),
                )),
                Some(x) => {
                    let course_units: Vec<u32> = pack
                        .courses
                        .get(&t.course)
                        .map(|c| c.units.iter().map(|u| u.number).collect())
                        .unwrap_or_default();
                    if x.scope != r.scope {
                        problems.push(problem(
                            "name-mismatch",
                            Some(&r.line),
                            None,
                            format!(
                                "Line {} says {}, the ticket's exam is a {}.",
                                r.line, r.scope, x.scope
                            ),
                        ));
                    }
                    if !matches!(t.doc_type.as_str(), "Test" | "Study_Guide") {
                        problems.push(problem(
                            "name-mismatch",
                            Some(&r.line),
                            None,
                            "An exam is a Test or a Study Guide only (SHULL-CHG-0166).".into(),
                        ));
                    }
                    if file_registry::routing::exam_folder_name(&x.scope, &x.school_year).is_none()
                    {
                        problems.push(problem(
                            "schema",
                            Some(&r.line),
                            None,
                            format!("\"{}\" isn't a school year written YYYY-YY.", x.school_year),
                        ));
                    }
                    for u in &x.units {
                        if !course_units.contains(u) {
                            problems.push(problem(
                                "unknown-section",
                                Some(&r.line),
                                None,
                                format!("Unit {u} isn't in {cname}'s DECISIONS.md{rules_at}."),
                            ));
                        }
                    }
                    for code in &r.sections {
                        match pack.section(&t.course, code) {
                            None => problems.push(problem(
                                "unknown-section",
                                Some(&r.line),
                                None,
                                format!("Section {code} isn't in {cname}'s DECISIONS.md{rules_at}."),
                            )),
                            Some((u, _)) if !x.units.contains(&u.number) => problems.push(problem(
                                "unknown-section",
                                Some(&r.line),
                                None,
                                format!(
                                    "Section {code} is in {cname} Unit {}, which this exam doesn't cover{rules_at}.",
                                    u.number
                                ),
                            )),
                            Some(_) => {}
                        }
                    }
                }
            },
            "course" => {
                if t.doc_type != "Reference" {
                    problems.push(problem(
                        "name-mismatch",
                        Some(&r.line),
                        None,
                        "Only a Reference can be course-level.".into(),
                    ));
                }
            }
            _ => {
                let unit = t.unit.unwrap_or(0);
                if r.sections.is_empty() {
                    let has_unit = pack
                        .courses
                        .get(&t.course)
                        .is_some_and(|c| c.units.iter().any(|u| u.number == unit));
                    if !has_unit {
                        problems.push(problem(
                            "unknown-section",
                            Some(&r.line),
                            None,
                            format!("Unit {unit} isn't in {cname}'s DECISIONS.md{rules_at}."),
                        ));
                    }
                }
                for code in &r.sections {
                    match pack.section(&t.course, code) {
                        None => problems.push(problem(
                            "unknown-section",
                            Some(&r.line),
                            None,
                            format!("Section {code} isn't in {cname}'s DECISIONS.md{rules_at}."),
                        )),
                        Some((u, _)) if u.number != unit => problems.push(problem(
                            "unknown-section",
                            Some(&r.line),
                            None,
                            format!(
                                "Section {code} is in {cname} Unit {}, not Unit {unit}{rules_at}.",
                                u.number
                            ),
                        )),
                        Some(_) => {}
                    }
                }
            }
        }
        if let Some(e) = &r.existing {
            let found: bool = ctx
                .db
                .conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM resources WHERE id=?1)",
                    [&e.resource_id],
                    |x| x.get(0),
                )
                .unwrap_or(false);
            if !found {
                problems.push(problem(
                    "resource-not-found",
                    Some(&r.line),
                    None,
                    format!(
                        "The document this job {} isn't in File Butler's library (resource {}).",
                        match r.intent.as_str() {
                            "companion" => "goes with",
                            _ => "changes",
                        },
                        e.resource_id
                    ),
                ));
            }
        }
        for o in &r.outputs {
            if !seen_lines.insert(o.line.clone()) {
                problems.push(problem(
                    "duplicate-output",
                    Some(&o.line),
                    None,
                    format!("Line {} appears twice on the ticket.", o.line),
                ));
            }
            if !seen_names.insert(o.expected_name.to_lowercase()) {
                problems.push(problem(
                    "duplicate-output",
                    Some(&o.line),
                    Some(&o.expected_name),
                    format!("{} is on the ticket twice.", o.expected_name),
                ));
            }
            if let Some(why) = name_disagrees(pack, t, r, o) {
                problems.push(problem(
                    "name-mismatch",
                    Some(&o.line),
                    Some(&o.expected_name),
                    format!("{}: {why}", o.expected_name),
                ));
            }
        }
    }
}

/// The expected name must say what its ticket line says. It is read back with File Butler's
/// WorkWork-grammar reader rather than rebuilt, so a short title changed in DECISIONS.md since the
/// ticket was written isn't a mismatch; a wrong course, section, type, key or version is.
fn name_disagrees(
    pack: &RulePack,
    t: &Ticket,
    r: &TicketResource,
    o: &TicketOutput,
) -> Option<String> {
    let Some(p) = parse_name(&o.expected_name, pack) else {
        return Some("this isn't a WorkWork file name".into());
    };
    if p.legacy || p.image {
        return Some("this isn't a current WorkWork file name".into());
    }
    if p.course.as_deref().is_some_and(|c| c != t.course) {
        return Some(format!(
            "the course letter isn't {}'s",
            course_name(pack, &t.course)
        ));
    }
    if p.course.is_none() {
        return Some("the name has no course letter (SHULL-CHG-0148)".into());
    }
    match (&p.scope, r.scope.as_str()) {
        (NameScope::Section { code }, "section") if r.sections.first() == Some(code) => {}
        (NameScope::Unit { number }, "unit") if Some(*number) == t.unit => {}
        (NameScope::Course, "course") => {}
        (NameScope::Exam { exam, units }, "midterm" | "final")
            if *exam == r.scope
                && t.exam.as_ref().is_some_and(|x| {
                    let mut want = x.units.clone();
                    want.sort_unstable();
                    want == *units
                }) => {}
        _ => return Some(format!("the name isn't for this {}", r.scope)),
    }
    if matches!(p.scope, NameScope::Exam { .. })
        && p.topic.as_deref().map(|d| d.to_lowercase())
            != o.differentiation.as_deref().map(|d| d.to_lowercase())
    {
        return Some(if o.differentiation.is_some() {
            "the line is the written test but the name doesn't say Written".into()
        } else {
            "the name says Written but the line isn't the written test".into()
        });
    }
    if p.doc_type != t.doc_type {
        return Some(format!(
            "the name says {}, the ticket says {}",
            p.doc_type.replace('_', " "),
            t.doc_type.replace('_', " ")
        ));
    }
    if p.key != (o.role == "key") {
        return Some(if o.role == "key" {
            "the line is an answer key but the name doesn't say Key".into()
        } else {
            "the name says Key but the line is the student copy".into()
        });
    }
    if p.version != o.version {
        return Some("the version letter doesn't match the line".into());
    }
    if p.extension != o.format {
        return Some(format!("the name isn't a .{} file", o.format));
    }
    None
}

fn read_finished(
    dir: &Path,
    job_id: &str,
    ticket_sha: &str,
    problems: &mut Vec<Problem>,
) -> Option<Finished> {
    let path = dir.join(FINISHED);
    let bytes = fs::read(&path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let bad = |problems: &mut Vec<Problem>, why: String| {
        problems.push(problem(
            "schema",
            None,
            Some(FINISHED),
            format!("finished.json {why}"),
        ));
    };
    let v: serde_json::Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(v) => v,
        Err(e) => {
            bad(problems, format!("isn't readable JSON ({e})."));
            return None;
        }
    };
    let errs = schema_errors(finished_validator(), &v);
    if !errs.is_empty() {
        bad(
            problems,
            format!("doesn't follow shull.generation/1: {}", errs.join("; ")),
        );
        return None;
    }
    let f: Finished = serde_json::from_value(v).ok()?;
    if f.job_id != job_id {
        bad(problems, format!("is for another job ({}).", f.job_id));
        return None;
    }
    if f.ticket_sha256 != ticket_sha {
        problems.push(problem(
            "ticket-changed",
            None,
            Some(TICKET),
            "The job ticket was changed after the run started, so its documents can't be trusted to match it. Run the job again.".into(),
        ));
        return None;
    }
    Some(f)
}

/// One row of generation_job_files.
#[derive(Debug, Clone)]
struct FileRow {
    line: Option<String>,
    resource_line: Option<String>,
    intent: Option<String>,
    scope: Option<String>,
    sections_json: Option<String>,
    existing_resource_id: Option<String>,
    existing_revision_id: Option<String>,
    role: Option<String>,
    version: Option<String>,
    differentiation: Option<String>,
    format: Option<String>,
    expected_name: Option<String>,
    required: bool,
    status: String,
    file_name: Option<String>,
    sha256: Option<String>,
    ingest_item_id: Option<String>,
}

impl FileRow {
    fn line(r: &TicketResource, o: &TicketOutput, status: &str) -> Self {
        FileRow {
            line: Some(o.line.clone()),
            resource_line: Some(r.line.clone()),
            intent: Some(r.intent.clone()),
            scope: Some(r.scope.clone()),
            sections_json: Some(serde_json::to_string(&r.sections).unwrap()),
            existing_resource_id: r.existing.as_ref().map(|e| e.resource_id.clone()),
            existing_revision_id: r.existing.as_ref().map(|e| e.revision_id.clone()),
            role: Some(o.role.clone()),
            version: o.version.clone(),
            differentiation: o.differentiation.clone(),
            format: Some(o.format.clone()),
            expected_name: Some(o.expected_name.clone()),
            required: o.required,
            status: status.into(),
            file_name: None,
            sha256: None,
            ingest_item_id: None,
        }
    }
}

fn describe(o: &TicketOutput) -> String {
    let mut what = if o.role == "key" {
        "answer key".to_string()
    } else {
        "student copy".to_string()
    };
    if let Some(v) = &o.version {
        what = format!("version {v} {what}");
    }
    if let Some(d) = &o.differentiation {
        what = format!("{d} {what}");
    }
    format!("{what} ({})", o.format.to_uppercase())
}

#[allow(clippy::too_many_arguments)]
fn match_outputs(
    ctx: &Ctx,
    dir: &Path,
    t: &Ticket,
    problems: &mut Vec<Problem>,
    outputs: &mut Vec<ReceiptOutput>,
    unexpected: &mut Vec<Unexpected>,
    files: &mut Vec<FileRow>,
) -> Result<(), String> {
    let mut present: Vec<String> = Vec::new();
    for e in fs::read_dir(dir).map_err(|e| format!("Can't read the job folder: {e}"))? {
        let e = e.map_err(|e| e.to_string())?;
        if !e.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue; // a sub-folder is Claude Code's business, not an output
        }
        let name = e.file_name().to_string_lossy().to_string();
        let reserved = [TICKET, FINISHED, RECEIPT, PROMPT, FILE_REQUEST]
            .iter()
            .any(|r| r.eq_ignore_ascii_case(&name));
        if !reserved && !filters::is_ignored(&name) && !name.ends_with(".tmp") {
            present.push(name);
        }
    }
    present.sort();
    let mut taken = vec![false; present.len()];
    for (r, o) in lines(t) {
        let mut row = FileRow::line(r, o, "missing");
        // Exact name first; Windows names are case-insensitive, so a case difference still matches.
        let idx = present
            .iter()
            .position(|n| *n == o.expected_name)
            .or_else(|| {
                present
                    .iter()
                    .position(|n| n.eq_ignore_ascii_case(&o.expected_name))
            })
            .filter(|i| !taken[*i]);
        let mut out = ReceiptOutput {
            line: o.line.clone(),
            status: "missing".into(),
            file: None,
            sha256: None,
            filed: None,
            error: None,
        };
        match idx {
            Some(i) => {
                taken[i] = true;
                let p = dir.join(&present[i]);
                let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                match sha256_file(&p) {
                    Ok(sha) if size > 0 => {
                        out.status = "matched".into();
                        out.file = Some(present[i].clone());
                        out.sha256 = Some(sha.clone());
                        row.status = "matched".into();
                        row.file_name = Some(present[i].clone());
                        row.sha256 = Some(sha);
                    }
                    Ok(_) => problems.push(problem(
                        "unreadable-file",
                        Some(&o.line),
                        Some(&present[i]),
                        format!("{} is empty.", present[i]),
                    )),
                    Err(e) => problems.push(problem(
                        "unreadable-file",
                        Some(&o.line),
                        Some(&present[i]),
                        format!("{} can't be read: {e}", present[i]),
                    )),
                }
            }
            None if o.required => problems.push(problem(
                "missing-output",
                Some(&o.line),
                Some(&o.expected_name),
                format!("The {} {} wasn't made.", describe(o), o.expected_name),
            )),
            None => {}
        }
        outputs.push(out);
        files.push(row);
    }
    for (i, name) in present.iter().enumerate() {
        if taken[i] {
            continue;
        }
        let p = dir.join(name);
        let Ok(sha) = sha256_file(&p) else { continue };
        let item = to_inbox(ctx, &t.job_id, &p, name, &sha)?;
        unexpected.push(Unexpected {
            file: name.clone(),
            sha256: sha.clone(),
            inbox: true,
        });
        problems.push(problem(
            "unexpected-file",
            None,
            Some(name),
            format!("{name} isn't on the job's ticket. It's in the Inbox, not filed."),
        ));
        files.push(FileRow {
            line: None,
            resource_line: None,
            intent: None,
            scope: None,
            sections_json: None,
            existing_resource_id: None,
            existing_revision_id: None,
            role: None,
            version: None,
            differentiation: None,
            format: None,
            expected_name: None,
            required: false,
            status: "unexpected".into(),
            file_name: Some(name.clone()),
            sha256: Some(sha),
            ingest_item_id: Some(item),
        });
    }
    Ok(())
}

/// Put a file that matches no ticket line in the Inbox, once. It stays in the job folder: the Inbox
/// item points at it there, and only Matt's decision in the Inbox moves it.
fn to_inbox(ctx: &Ctx, job_id: &str, p: &Path, name: &str, sha: &str) -> Result<String, String> {
    let src = p.to_string_lossy().to_string();
    let seen: Option<String> = ctx
        .db
        .conn
        .query_row(
            "SELECT id FROM ingest_items WHERE src_path=?1 AND sha256=?2",
            params![src, sha],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = seen {
        return Ok(id); // already in the Inbox, or Matt already decided
    }
    let id = ulid::Ulid::new().to_string();
    let proposal = Proposal {
        classification: None,
        route: None,
        rule: None,
        reason: format!(
            "Made by Content Factory job {}, but it isn't on the job's ticket. Check it, then file it yourself or leave it.",
            short(job_id)
        ),
        revision_of: None,
        origin: Some(format!("Content Factory job {}", short(job_id))),
    };
    let size = fs::metadata(p).map(|m| m.len() as i64).unwrap_or(0);
    let t = now();
    ctx.db
        .conn
        .execute(
            "INSERT INTO ingest_items (id, watched_folder_id, src_path, stage, sha256, status, updated_at, original_name, size, mtime_ms, created_at, proposal_json)
             VALUES (?1, NULL, ?2, 'classified', ?3, 'review', ?4, ?5, ?6, ?7, ?4, ?8)",
            params![id, src, sha, t, name, size, index::mtime_ms(p), serde_json::to_string(&proposal).unwrap()],
        )
        .map_err(|e| e.to_string())?;
    let _ = ctx.db.log_activity(
        "ingest.review",
        &format!("Waiting in the Inbox: {name}. {}", proposal.reason),
        Some(&id),
    );
    Ok(id)
}

#[allow(clippy::too_many_arguments)]
fn record(
    ctx: &Ctx,
    job_id: &str,
    dir: &Path,
    ticket_sha: &str,
    state: &str,
    t: Option<&Ticket>,
    f: Option<&Finished>,
    problems: &[Problem],
    files: &[FileRow],
) -> Result<(), String> {
    let tx = ctx
        .db
        .conn
        .unchecked_transaction()
        .map_err(|e| e.to_string())?;
    let at = now();
    tx.execute(
        "INSERT INTO generation_jobs (job_id, folder, ticket_sha256, state, course, unit, doc_type, template, workwork_commit, rules_commit,
            created_at, finished_at, outcome, attempt, problems_json, first_seen, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?16)
         ON CONFLICT(job_id) DO UPDATE SET folder=excluded.folder, ticket_sha256=excluded.ticket_sha256, state=excluded.state,
            course=excluded.course, unit=excluded.unit, doc_type=excluded.doc_type, template=excluded.template,
            workwork_commit=excluded.workwork_commit, rules_commit=excluded.rules_commit, created_at=excluded.created_at,
            finished_at=excluded.finished_at, outcome=excluded.outcome, attempt=excluded.attempt,
            problems_json=excluded.problems_json, updated_at=excluded.updated_at",
        params![
            job_id,
            dir.to_string_lossy(),
            ticket_sha,
            state,
            t.map(|t| t.course.clone()),
            t.and_then(|t| t.unit),
            t.map(|t| t.doc_type.clone()),
            t.map(|t| t.template.clone()),
            t.map(|t| t.workwork.commit.clone()),
            ctx.pack.map(|p| p.commit.clone()),
            t.map(|t| t.created_at.clone()),
            f.map(|f| f.finished_at.clone()),
            f.map(|f| f.outcome.clone()),
            f.and_then(|f| f.attempt).or(f.map(|_| 1)),
            serde_json::to_string(problems).unwrap(),
            at,
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM generation_job_files WHERE job_id=?1", [job_id])
        .map_err(|e| e.to_string())?;
    for r in files {
        tx.execute(
            "INSERT INTO generation_job_files (job_id, line, resource_line, intent, scope, sections_json, existing_resource_id,
                existing_revision_id, role, version, differentiation, format, expected_name, required, status, file_name, sha256, ingest_item_id)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)",
            params![
                job_id, r.line, r.resource_line, r.intent, r.scope, r.sections_json, r.existing_resource_id,
                r.existing_revision_id, r.role, r.version, r.differentiation, r.format, r.expected_name,
                r.required, r.status, r.file_name, r.sha256, r.ingest_item_id
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Write receipt.json atomically (a temporary file, then a rename), and only when what it says
/// changed: so reading a folder twice doesn't rewrite it, and its own write doesn't loop.
fn write_receipt(ctx: &Ctx, dir: &Path, job_id: &str, mut r: Receipt) -> Result<bool, String> {
    // The File request this job last answered, at every state; and, while the job is still in the
    // state it was in then, why a refused request filed nothing.
    let (req_id, req_problem, req_state): (Option<String>, Option<String>, Option<String>) = ctx
        .db
        .conn
        .query_row(
            "SELECT file_request_id, file_request_problem, file_request_state FROM generation_jobs WHERE job_id=?1",
            [job_id],
            |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or((None, None, None));
    r.file_request_id = req_id;
    r.problems.retain(|p| p.code != "file-request");
    if let Some(msg) = req_problem.filter(|_| req_state.as_deref() == Some(r.state.as_str())) {
        r.problems
            .push(problem("file-request", None, Some(FILE_REQUEST), msg));
    }
    let path = dir.join(RECEIPT);
    let on_disk: Option<Receipt> = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());
    if on_disk
        .as_ref()
        .is_some_and(|d| d.substance() == r.substance())
    {
        return Ok(false);
    }
    let stored: i64 = ctx
        .db
        .conn
        .query_row(
            "SELECT receipt_sequence FROM generation_jobs WHERE job_id=?1",
            [job_id],
            |x| x.get(0),
        )
        .unwrap_or(0);
    r.sequence = stored.max(on_disk.map(|d| d.sequence).unwrap_or(0)) + 1;
    let tmp = dir.join(format!(".{RECEIPT}.{}.tmp", ulid::Ulid::new()));
    let body = serde_json::to_vec_pretty(&r).unwrap();
    let res = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::File::create(&tmp)?;
        f.write_all(&body)?;
        f.sync_all()?;
        drop(f);
        crate::txn::put(&tmp, &path)
    })();
    if let Err(e) = res {
        let _ = fs::remove_file(&tmp); // our own temporary file, never anything else
        return Err(format!("Can't write the receipt: {}", crate::txn::explain_io(&e)));
    }
    ctx.db
        .conn
        .execute(
            "UPDATE generation_jobs SET receipt_sequence=?1 WHERE job_id=?2",
            params![r.sequence, job_id],
        )
        .map_err(|e| e.to_string())?;
    Ok(true)
}

// ---------------------------------------------------------------------------------------------
// The outbox setting (one per profile).

/// The outbox this profile watches, if any.
pub fn outbox(db: &file_registry::ProfileDb) -> Option<(String, bool)> {
    db.conn
        .query_row(
            "SELECT path, enabled FROM generation_outbox WHERE id='outbox'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok()
}

/// Set (or, with `None`, forget) this profile's outbox.
pub fn set_outbox(db: &file_registry::ProfileDb, path: Option<&str>) -> rusqlite::Result<()> {
    match path {
        Some(p) => db.conn.execute(
            "INSERT INTO generation_outbox (id, path, enabled, created_at) VALUES ('outbox', ?1, 1, ?2)
             ON CONFLICT(id) DO UPDATE SET path=excluded.path, enabled=1",
            params![p, now()],
        ),
        None => db
            .conn
            .execute("DELETE FROM generation_outbox WHERE id='outbox'", []),
    }
    .map(|_| ())
}

/// `Documents\Shull\Content Factory Outbox`, where Content Factory writes (ADR-0022 §4).
pub fn default_outbox() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(
        PathBuf::from(home)
            .join("Documents")
            .join("Shull")
            .join(OUTBOX_NAME),
    )
}

/// The jobs File Butler knows, newest first (for the Ready-to-file view, playbook B1).
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, rename = "GenerationJob")]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub job_id: String,
    pub folder: String,
    pub state: String,
    pub course: Option<String>,
    pub unit: Option<u32>,
    pub doc_type: Option<String>,
    pub created_at: Option<String>,
    pub finished_at: Option<String>,
    pub problems: Vec<Problem>,
    pub outputs: u32,
    pub matched: u32,
    /// One entry per output line on the ticket, in ticket order.
    pub lines: Vec<JobLine>,
}

/// One output line of a job, with what became of it.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, rename = "JobLine")]
#[serde(rename_all = "camelCase")]
pub struct JobLine {
    pub line: String,
    /// The resource line it belongs to (r1): its outputs are one document's student copy, key, formats.
    pub resource_line: String,
    /// new | revision | companion | variant
    pub intent: String,
    pub sections: Vec<String>,
    /// student | key
    pub role: String,
    pub version: Option<String>,
    pub differentiation: Option<String>,
    pub format: String,
    pub expected_name: String,
    pub required: bool,
    /// missing | matched | filing | filed | failed
    pub status: String,
    pub pc_verified: bool,
    pub shull_science_verified: bool,
    pub filed_at: Option<String>,
    pub error: Option<filing::OutputError>,
}

pub fn list(db: &file_registry::ProfileDb) -> rusqlite::Result<Vec<Job>> {
    let mut st = db.conn.prepare(
        "SELECT j.job_id, j.folder, j.state, j.course, j.unit, j.doc_type, j.created_at, j.problems_json,
                (SELECT COUNT(*) FROM generation_job_files f WHERE f.job_id=j.job_id AND f.line IS NOT NULL),
                (SELECT COUNT(*) FROM generation_job_files f WHERE f.job_id=j.job_id AND f.status IN ('matched','filing','filed','failed')),
                j.finished_at
         FROM generation_jobs j ORDER BY COALESCE(j.created_at, j.first_seen) DESC",
    )?;
    let mut jobs = st
        .query_map([], |r| {
            let pj: String = r.get(7)?;
            Ok(Job {
                job_id: r.get(0)?,
                folder: r.get(1)?,
                state: r.get(2)?,
                course: r.get(3)?,
                unit: r.get(4)?,
                doc_type: r.get(5)?,
                created_at: r.get(6)?,
                finished_at: r.get(10)?,
                problems: serde_json::from_str(&pj).unwrap_or_default(),
                outputs: r.get(8)?,
                matched: r.get(9)?,
                lines: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut ls = db.conn.prepare(
        "SELECT line, resource_line, intent, sections_json, role, version, differentiation, format, expected_name, required, status,
                pc_verified, drive_verified, filed_at, error_json
         FROM generation_job_files WHERE job_id=?1 AND line IS NOT NULL ORDER BY id",
    )?;
    for j in &mut jobs {
        j.lines = ls
            .query_map([&j.job_id], |r| {
                let sections: Option<String> = r.get(3)?;
                let ej: Option<String> = r.get(14)?;
                Ok(JobLine {
                    line: r.get(0)?,
                    resource_line: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    intent: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    sections: sections
                        .and_then(|s| serde_json::from_str(&s).ok())
                        .unwrap_or_default(),
                    role: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    version: r.get(5)?,
                    differentiation: r.get(6)?,
                    format: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                    expected_name: r.get::<_, Option<String>>(8)?.unwrap_or_default(),
                    required: r.get(9)?,
                    status: r.get(10)?,
                    pc_verified: r.get(11)?,
                    shull_science_verified: r.get(12)?,
                    filed_at: r.get(13)?,
                    error: ej.and_then(|j| serde_json::from_str(&j).ok()),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
    }
    Ok(jobs)
}

pub mod filing;
pub mod request;

#[cfg(test)]
mod tests;
