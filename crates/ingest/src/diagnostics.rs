//! Diagnostics report (Phase 6): a plain-text summary someone can send when something goes wrong.
//!
//! What it holds: counts, states, recent activity summaries, recent errors, and the integrity
//! check. What it never holds: document contents, tokens, or anything from the credential store.
//! Activity summaries are already content-free (ADR-0007); errors can name a file, which is the
//! point. The home folder is shortened to `~` and anything token-shaped is masked, as a backstop.

use crate::backup;
use file_registry::ProfileDb;
use std::fmt::Write as _;

/// Mask secrets and shorten the home folder. A backstop: nothing that reaches this should hold a
/// secret in the first place.
pub fn redact(s: &str, home: Option<&str>) -> String {
    let mut out = s.to_string();
    if let Some(h) = home.filter(|h| h.len() > 3) {
        out = out.replace(h, "~");
        // Windows paths may arrive with either slash.
        out = out.replace(&h.replace('\\', "/"), "~");
    }
    let secret = classify_re(
        r#"(?i)(bearer\s+|access_token["=:\s]+|refresh_token["=:\s]+|client_secret["=:\s]+|code=|token=|upload_id=)[A-Za-z0-9._\-~+/]{6,}"#,
    );
    out = secret.replace_all(&out, "${1}[hidden]").into_owned();
    // Google access tokens and refresh tokens by their shape.
    let google = classify_re(r"\b(ya29\.|1//)[A-Za-z0-9._\-]{10,}");
    google.replace_all(&out, "[hidden]").into_owned()
}

fn classify_re(p: &str) -> regex::Regex {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static C: OnceLock<Mutex<HashMap<String, regex::Regex>>> = OnceLock::new();
    let mut m = C
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    m.entry(p.to_string())
        .or_insert_with(|| regex::Regex::new(p).expect("valid pattern"))
        .clone()
}

fn count(db: &ProfileDb, sql: &str) -> i64 {
    db.conn.query_row(sql, [], |r| r.get(0)).unwrap_or(-1)
}

fn rows(db: &ProfileDb, sql: &str) -> Vec<String> {
    let Ok(mut st) = db.conn.prepare(sql) else {
        return vec![];
    };
    let Ok(it) = st.query_map([], |r| {
        let n = r.as_ref().column_count();
        let mut parts = Vec::with_capacity(n);
        for i in 0..n {
            let v: Option<String> = r
                .get::<_, Option<String>>(i)
                .or_else(|_| r.get::<_, Option<i64>>(i).map(|x| x.map(|x| x.to_string())))?;
            parts.push(v.unwrap_or_default());
        }
        Ok(parts.join("  "))
    }) else {
        return vec![];
    };
    it.flatten().collect()
}

/// One profile's section of the report.
pub fn profile_section(db: &ProfileDb, name: &str, kind: &str, home: Option<&str>) -> String {
    let mut o = String::new();
    let _ = writeln!(o, "== Profile: {name} ({kind}) ==");
    let schema = db.schema_version().unwrap_or(-1);
    let _ = writeln!(o, "schema version      {schema}");
    for (label, sql) in [
        ("library files", "SELECT COUNT(*) FROM library_files"),
        ("tracked files", "SELECT COUNT(*) FROM resource_files"),
        ("revisions", "SELECT COUNT(*) FROM revisions"),
        (
            "watched folders",
            "SELECT COUNT(*) FROM watched_folders WHERE enabled=1",
        ),
        ("rules", "SELECT COUNT(*) FROM classification_rules"),
        (
            "inbox waiting",
            "SELECT COUNT(*) FROM ingest_items WHERE status IN ('review','pending')",
        ),
        (
            "downloads failed",
            "SELECT COUNT(*) FROM ingest_items WHERE status='failed'",
        ),
    ] {
        let _ = writeln!(o, "{label:<20}{}", count(db, sql));
    }
    for w in rows(db, "SELECT kind, path, CASE enabled WHEN 1 THEN 'on' ELSE 'off' END FROM watched_folders ORDER BY kind") {
        let _ = writeln!(o, "  watching          {}", redact(&w, home));
    }

    let _ = writeln!(o, "\n-- Backup --");
    match backup::status(db) {
        Ok(b) => {
            match &b.destination {
                Some(d) => {
                    let _ = writeln!(
                        o,
                        "destination         {} ({})",
                        redact(&d.label, home),
                        d.kind
                    );
                }
                None => {
                    let _ = writeln!(o, "destination         not set up");
                }
            }
            let _ = writeln!(o, "tracked {} · verified {} · written {} · queued {} · retrying {} · paused {} · failed {}", b.tracked, b.verified, b.written, b.queued, b.retrying, b.paused, b.failed);
            let _ = writeln!(
                o,
                "last backup         {}",
                b.last_backup_at.as_deref().unwrap_or("never")
            );
            if let Some(e) = &b.last_error {
                let _ = writeln!(o, "last error          {}", redact(e, home));
            }
        }
        Err(e) => {
            let _ = writeln!(o, "status unavailable: {}", redact(&e, home));
        }
    }

    let _ = writeln!(o, "\n-- Recent errors (newest first) --");
    let mut errs = rows(db, "SELECT updated_at, 'download', src_path, error FROM ingest_items WHERE error IS NOT NULL AND error<>'' ORDER BY updated_at DESC LIMIT 20");
    errs.extend(rows(db, "SELECT COALESCE(next_attempt_at,''), 'backup', state, last_error FROM backup_jobs WHERE last_error IS NOT NULL AND last_error<>'' ORDER BY next_attempt_at DESC LIMIT 20"));
    if errs.is_empty() {
        let _ = writeln!(o, "none");
    }
    for e in errs {
        let _ = writeln!(o, "{}", redact(&e, home));
    }

    let _ = writeln!(o, "\n-- Recent activity (newest first) --");
    for a in rows(
        db,
        "SELECT at, kind, summary FROM activity_events ORDER BY at DESC LIMIT 60",
    ) {
        let _ = writeln!(o, "{}", redact(&a, home));
    }

    let _ = writeln!(o, "\n-- Database check --");
    match db.integrity_check() {
        Ok(r) => {
            let _ = writeln!(o, "{}", if r.ok { "ok" } else { "PROBLEMS FOUND" });
            for l in r.integrity.iter().chain(r.foreign_keys.iter()) {
                let _ = writeln!(o, "  {l}");
            }
            if r.pending_journal > 0 {
                let _ = writeln!(
                    o,
                    "  {} interrupted operation(s) waiting to be finished",
                    r.pending_journal
                );
            }
        }
        Err(e) => {
            let _ = writeln!(o, "could not run: {e}");
        }
    }
    o
}

#[cfg(test)]
mod tests {
    use super::*;
    use file_registry::open_profile_db;

    #[test]
    fn secrets_are_masked_and_home_is_shortened() {
        let s = r"upload failed: Bearer ya29.a0AfH6SMBxxxxxxxxxxxxxx at C:\Users\mshull\Teaching\x.docx refresh_token=1//0gabcdefghijklmnop";
        let r = redact(s, Some(r"C:\Users\mshull"));
        assert!(!r.contains("ya29"), "{r}");
        assert!(!r.contains("1//0gab"), "{r}");
        assert!(!r.contains("mshull"), "{r}");
        assert!(r.contains(r"~\Teaching\x.docx"), "file names stay: {r}");
    }

    #[test]
    fn the_report_holds_counts_and_errors_but_no_contents() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        db.log_activity("ingest.filed", "Filed 1.3 Lab - Motion Graphs.docx", None)
            .unwrap();
        db.conn
            .execute(
                "INSERT INTO ingest_items (id, src_path, stage, status, error, updated_at) VALUES ('a','/home/u/Downloads/x.pdf','route','failed','The disk is full.','2026-11-27T10:00:00Z')",
                [],
            )
            .unwrap();
        let r = profile_section(&db, "Teaching", "teaching", Some("/home/u"));
        assert!(r.contains("Filed 1.3 Lab - Motion Graphs.docx"));
        assert!(r.contains("~/Downloads/x.pdf"));
        assert!(r.contains("The disk is full."));
        assert!(r.contains("downloads failed    1"));
        assert!(r.contains("-- Database check --\nok"));
        assert!(r.contains("destination         not set up"));
    }
}
