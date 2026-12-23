//! Full-text search (Phase 5, ADR-0018): file names everywhere, plus the words inside Word,
//! PowerPoint, Excel, PDF and text files, from an SQLite FTS5 index kept up to date in the
//! background. Local only: nothing is sent anywhere.
//!
//! Privacy: the teaching profile stores the indexed text so results can show the matching words. The
//! personal profile uses a *contentless* index: words can be found, but no document text is kept in
//! the database, so results show names only.

use crate::index;
use file_registry::{Library, ProfileDb};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::time::{Duration, Instant};
use ts_rs::TS;

/// Text indexed per file, at most (a long reading still indexes its first ~400 pages of words).
const MAX_CHARS: usize = 2_000_000;
/// Files larger than this are indexed by name only.
const MAX_FILE: u64 = 60 * 1024 * 1024;
/// What was read goes into the index in one commit once it's this many files, this much text or this old.
/// One for each file would keep the database taken (`index::AT_ONCE`).
const FILES_AT_ONCE: usize = 50;
const TEXT_AT_ONCE: usize = 1_000_000;
const WRITTEN_WITHIN: Duration = Duration::from_secs(2);

fn table(private: bool) -> &'static str {
    if private {
        "fts_private"
    } else {
        "fts_docs"
    }
}

// ------------------------------------------------------------------------------------------------
// Text extraction

/// The words in a file, or why there are none. Never panics: a damaged file yields `Err`. Scans
/// and photos are read with Windows text recognition when it's available.
pub fn extract(path: &Path) -> Result<String, String> {
    read(path, OCR_PAGES).map(|(t, _)| squeeze(t))
}

fn squeeze(t: String) -> String {
    let mut t = normalise(&t);
    if t.len() > MAX_CHARS {
        let mut cut = MAX_CHARS;
        while !t.is_char_boundary(cut) {
            cut -= 1;
        }
        t.truncate(cut);
    }
    t
}

/// Where a file's text came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// The file's own text layer.
    Text,
    /// Read from a scan or photo by text recognition.
    Scan,
}

/// Pages of a scan read for search (the first is read straight away for filing).
const OCR_PAGES: u32 = 30;
const NO_TEXT_LAYER: &str = "a scanned PDF with no text layer";

/// A file's text (paragraph breaks kept), reading scans and photos when recognition is available.
/// `pages` limits how much of a scan is read.
pub fn read(path: &Path, pages: u32) -> Result<(String, Source), String> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let size = std::fs::metadata(path)
        .map(|m| m.len())
        .map_err(|e| e.to_string())?;
    if ocr::is_image(&ext) {
        if size > MAX_FILE {
            return Err("too large to read".into());
        }
        let limit = Duration::from_secs(if pages <= 1 { 30 } else { 60 });
        return match ocr::image_text(path, limit) {
            Ok(t) if !t.trim().is_empty() => Ok((t, Source::Scan)),
            Ok(_) => Err("a picture with no readable text".into()),
            Err(_) if !ocr::enabled() => Err("no text to read".into()),
            Err(why) => Err(format!("a picture Nest couldn't read ({why})")),
        };
    }
    match extract_lines(path) {
        Err(why) if why == NO_TEXT_LAYER && ocr::enabled() => {
            let limit = Duration::from_secs(if pages <= 1 { 30 } else { 120 });
            match ocr::pdf_pages(path, pages, limit) {
                Ok(p) if p.iter().any(|t| !t.trim().is_empty()) => {
                    Ok((p.join("\n\n"), Source::Scan))
                }
                Ok(_) => Err("a scan with no readable text".into()),
                // Recognition not installed or blocked: say what it was, as before.
                Err(_) if !ocr::available() => Err(why),
                Err(e) => Err(format!("a scan Nest couldn't read ({e})")),
            }
        }
        other => other.map(|t| (t, Source::Text)),
    }
}

/// Signs that a scan is a student's work: a folder named for it, or a filled-in name line (a blank
/// "Name: ____" on a handout doesn't count). Such scans are read for filing only; their text is not
/// kept in the search index (student privacy, ADR-0021).
pub fn looks_like_student_work(rel_path: &str, text: &str) -> bool {
    let p = rel_path.to_lowercase().replace(['_', '-'], " ");
    const FOLDERS: [&str; 9] = [
        "student work",
        "students",
        "student papers",
        "graded",
        "submissions",
        "submitted",
        "turned in",
        "returned work",
        "student samples",
    ];
    let in_folder = p
        .split('/')
        .rev()
        .skip(1)
        .any(|seg| FOLDERS.iter().any(|f| seg.contains(f)));
    if in_folder {
        return true;
    }
    // A name written on the same line as "Name:" ("Name: Jordan Riley"), not the next field of a
    // blank form ("Name ____ Period ___", "Name / Date / Class").
    const FIELDS: [&str; 10] = [
        "period", "date", "class", "hour", "block", "teacher", "score", "section", "grade",
        "course",
    ];
    crate_re(r"(?im)^[ \t]*(?:student[ \t]+)?name[ \t]*[:\-]?[ \t]+([A-Za-z][A-Za-z'’\-]+)")
        .captures_iter(text)
        .any(|c| !FIELDS.contains(&c[1].to_lowercase().as_str()))
}

fn crate_re(p: &str) -> regex::Regex {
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

/// Forget index entries that a scan-reading pass could now improve (scans and pictures indexed
/// while recognition was off or not yet built), so the background index reads them again. Only
/// when recognition is available, so it doesn't repeat on a computer without it.
pub fn forget_unread_scans(db: &ProfileDb, private: bool) -> rusqlite::Result<usize> {
    if !ocr::available() {
        return Ok(0);
    }
    let t = table(private);
    let rows: Vec<(i64, String)> = {
        let mut q = db
            .conn
            .prepare("SELECT id, path FROM fts_state WHERE note=?1 OR note='no text to read'")?;
        let v = q
            .query_map([NO_TEXT_LAYER], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        v
    };
    let mut n = 0;
    for (id, path) in rows {
        let ext = path
            .rsplit_once('.')
            .map(|(_, e)| e.to_lowercase())
            .unwrap_or_default();
        if ext == "pdf" || ocr::is_image(&ext) {
            db.conn
                .execute(&format!("DELETE FROM {t} WHERE rowid=?1"), [id])?;
            db.conn.execute("DELETE FROM fts_state WHERE id=?1", [id])?;
            n += 1;
        }
    }
    Ok(n)
}

/// As `extract`, keeping paragraph breaks as newlines (a heading stays on its own line).
fn extract_lines(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let size = std::fs::metadata(path)
        .map(|m| m.len())
        .map_err(|e| e.to_string())?;
    if size > MAX_FILE {
        return Err("too large to read".into());
    }
    let text = match ext.as_str() {
        "docx" | "docm" => ooxml(path, |n| {
            n == "word/document.xml"
                || n.starts_with("word/header")
                || n.starts_with("word/footer")
                || n == "word/footnotes.xml"
        }),
        "pptx" | "pptm" => ooxml(path, |n| {
            (n.starts_with("ppt/slides/slide") || n.starts_with("ppt/notesSlides/"))
                && n.ends_with(".xml")
        }),
        "xlsx" | "xlsm" => ooxml(path, |n| n == "xl/sharedStrings.xml"),
        "pdf" => pdf(path),
        "txt" | "md" | "csv" | "tsv" | "json" | "rtf" | "html" | "htm" => {
            let mut b = Vec::new();
            File::open(path)
                .and_then(|f| f.take(4 * 1024 * 1024).read_to_end(&mut b))
                .map_err(|e| e.to_string())?;
            let s = String::from_utf8_lossy(&b).to_string();
            Ok(if matches!(ext.as_str(), "html" | "htm") {
                strip_tags(&s)
            } else {
                s
            })
        }
        _ => Err("no text to read".into()),
    }?;
    Ok(text)
}

fn normalise(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_tags(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len() / 2);
    let mut in_tag = false;
    let mut tag = String::new();
    for c in xml.chars() {
        match c {
            '<' => {
                in_tag = true;
                tag.clear();
            }
            '>' if in_tag => {
                in_tag = false;
                // Paragraph, row and slide-text boundaries become spaces so words don't run together.
                let t = tag.trim_start_matches('/');
                let para = (t.starts_with("w:p") && !t.starts_with("w:pPr"))
                    || (t.starts_with("a:p") && !t.starts_with("a:pPr"))
                    || t.starts_with("si")
                    || t.starts_with("p ")
                    || t == "p"
                    || t.starts_with("div")
                    || t.starts_with("li")
                    || t.starts_with("br")
                    || t.starts_with("w:br");
                if para {
                    out.push('\n');
                } else if t.starts_with("w:tab") || t.starts_with("td") {
                    out.push(' ');
                }
            }
            _ if in_tag => tag.push(c),
            _ => out.push(c),
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
}

fn ooxml(path: &Path, want: impl Fn(&str) -> bool) -> Result<String, String> {
    let mut zip = zip::ZipArchive::new(File::open(path).map_err(|e| e.to_string())?)
        .map_err(|_| "not a readable Office file".to_string())?;
    let mut names: Vec<String> = zip
        .file_names()
        .filter_map(|n| n.ok().map(|n| n.into_owned()))
        .filter(|n| want(n))
        .collect();
    // Slides in order (slide2 before slide10).
    names.sort_by_key(|n| {
        (
            n.chars()
                .filter(|c| !c.is_ascii_digit())
                .collect::<String>(),
            n.chars()
                .filter(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse::<u64>()
                .unwrap_or(0),
        )
    });
    let mut out = String::new();
    for n in names {
        let mut e = zip.by_name(&n).map_err(|e| e.to_string())?;
        if e.size() > 64 * 1024 * 1024 {
            continue;
        }
        // The declared size can lie (a "zip bomb"): cap what is actually decompressed too.
        let mut raw = Vec::new();
        (&mut e)
            .take(64 * 1024 * 1024)
            .read_to_end(&mut raw)
            .map_err(|e| e.to_string())?;
        let xml = String::from_utf8_lossy(&raw);
        out.push_str(&strip_tags(&xml));
        out.push(' ');
        if out.len() > MAX_CHARS * 2 {
            break;
        }
    }
    Ok(out)
}

thread_local! {
    static QUIET: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Run `f`, containing a panic and keeping it out of the crash log. The panic hook is wrapped once
/// for the whole process (swapping hooks per call races between threads and could drop the app's
/// own hook); the wrapper stays silent only on a thread that is inside `quietly`.
fn quietly<R>(f: impl FnOnce() -> R + std::panic::UnwindSafe) -> std::thread::Result<R> {
    static WRAP: std::sync::Once = std::sync::Once::new();
    WRAP.call_once(|| {
        let prev = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            if !QUIET.with(|q| q.get()) {
                prev(info)
            }
        }));
    });
    QUIET.with(|q| q.set(true));
    let r = std::panic::catch_unwind(f);
    QUIET.with(|q| q.set(false));
    r
}

/// How long one PDF may take to read before it's given up on (a damaged file can make the reader
/// loop). The reading thread is abandoned, not the library worker.
const PDF_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

fn pdf(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("pdf-text".into())
        // Deeply nested objects recurse; a stack overflow would end the whole process.
        .stack_size(32 * 1024 * 1024)
        .spawn(move || {
            let r = quietly(move || pdf_extract::extract_text_from_mem(&bytes));
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
    match rx.recv_timeout(PDF_TIMEOUT) {
        Ok(Ok(Ok(t))) if t.trim().is_empty() => Err(NO_TEXT_LAYER.into()),
        Ok(Ok(Ok(t))) => Ok(t),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
            Err("this PDF took too long to read".into())
        }
        _ => Err("couldn't read this PDF's text".into()),
    }
}

/// The opening of a document's text (heading, code chip, first lines), for classification. Small
/// files only, so filing a download never waits on a long PDF. A scan is read on its first page only.
pub fn head(path: &Path) -> Option<String> {
    head_with_source(path).map(|(t, _)| t)
}

/// As `head`, saying whether the text was read from a scan (which makes it a suggestion only).
pub fn head_with_source(path: &Path) -> Option<(String, Source)> {
    let size = std::fs::metadata(path).ok()?.len();
    if size > 25 * 1024 * 1024 {
        return None;
    }
    let (raw, src) = read(path, 1).ok()?;
    // Collapse spaces inside lines but keep the line breaks, then drop empty lines.
    let t: String = raw
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let mut cut = t.len().min(1500);
    while !t.is_char_boundary(cut) {
        cut -= 1;
    }
    Some((t[..cut].to_string(), src))
}

// ------------------------------------------------------------------------------------------------
// The index

#[derive(Debug, Default, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct IndexStats {
    pub indexed: u32,
    pub removed: u32,
    pub pending: u32,
}

/// How many of the library's files haven't been read for search yet, or changed since they were.
pub fn unread(db: &ProfileDb) -> rusqlite::Result<u32> {
    db.conn.query_row(
        "SELECT COUNT(*) FROM library_files l LEFT JOIN fts_state s ON s.path=l.path WHERE s.id IS NULL OR s.sha256 != l.sha256",
        [],
        |r| r.get(0),
    )
}

/// Bring the index up to date with `library_files` (run `index::refresh` first). Works for at most
/// `budget`, then stops; the next call continues. Returns what is left.
pub fn update(
    db: &ProfileDb,
    lib: &Library,
    private: bool,
    budget: Duration,
) -> rusqlite::Result<IndexStats> {
    let t = table(private);
    let start = Instant::now();
    let mut st = IndexStats::default();
    // Forget files that are gone.
    let gone: Vec<String> = {
        let mut q = db.conn.prepare(
            "SELECT path FROM fts_state WHERE path NOT IN (SELECT path FROM library_files)",
        )?;
        let v = q
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        v
    };
    for some in gone.chunks(index::AT_ONCE) {
        let tx = db.conn.unchecked_transaction()?;
        for path in some {
            forget(db, t, path)?;
        }
        tx.commit()?;
        st.removed += some.len() as u32;
        std::thread::sleep(index::TURN);
    }
    // New or changed files.
    let todo: Vec<(String, String)> = {
        let mut q = db.conn.prepare(
            "SELECT l.path, l.sha256 FROM library_files l LEFT JOIN fts_state s ON s.path=l.path WHERE s.id IS NULL OR s.sha256 != l.sha256 ORDER BY l.mtime_ms DESC",
        )?;
        let v = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        v
    };
    let (mut texts, mut size, mut since) = (vec![], 0, Instant::now());
    for (i, (path, sha)) in todo.iter().enumerate() {
        if start.elapsed() > budget {
            st.pending = (todo.len() - i) as u32;
            break;
        }
        let abs = lib.root().join(path);
        let (body, note) = match read(&abs, OCR_PAGES) {
            Ok((b, Source::Scan)) if looks_like_student_work(path, &b) => (
                String::new(),
                Some("a scan that looks like student work: read for filing only, not kept for search".to_string()),
            ),
            Ok((b, _)) => (squeeze(b), None),
            Err(why) => (String::new(), Some(why)),
        };
        size += body.len();
        texts.push(Text { path, sha, body, note });
        if texts.len() >= FILES_AT_ONCE || size >= TEXT_AT_ONCE || since.elapsed() >= WRITTEN_WITHIN {
            st.indexed += keep(db, t, &std::mem::take(&mut texts))?;
            std::thread::sleep(index::TURN);
            (size, since) = (0, Instant::now());
        }
    }
    st.indexed += keep(db, t, &texts)?;
    Ok(st)
}

/// A file as it was read for search.
struct Text<'a> {
    path: &'a str,
    sha: &'a str,
    body: String,
    note: Option<String>,
}

/// Put what was read into the index, in one commit; gives how many files.
fn keep(db: &ProfileDb, t: &str, texts: &[Text]) -> rusqlite::Result<u32> {
    if texts.is_empty() {
        return Ok(0);
    }
    let tx = db.conn.unchecked_transaction()?;
    for x in texts {
        forget(db, t, x.path)?;
        db.conn.execute(
            "INSERT INTO fts_state (path, sha256, chars, note, indexed_at) VALUES (?1,?2,?3,?4,?5)",
            params![
                x.path,
                x.sha,
                x.body.chars().count() as i64,
                x.note,
                file_registry::time::now_rfc3339()
            ],
        )?;
        let id = db.conn.last_insert_rowid();
        // The name is indexed with separators turned into spaces, so "Motion_Graphs" finds "graphs".
        let name = x.path.rsplit('/').next().unwrap_or(x.path);
        let stem = name.rsplit_once('.').map(|(a, _)| a).unwrap_or(name);
        let name_words = stem.replace(['_', '-', '.', '(', ')'], " ");
        db.conn.execute(
            &format!("INSERT INTO {t} (rowid, name, body) VALUES (?1, ?2, ?3)"),
            params![id, name_words, x.body],
        )?;
    }
    tx.commit()?;
    Ok(texts.len() as u32)
}

/// Take a file out of the index, if it's in it.
fn forget(db: &ProfileDb, t: &str, path: &str) -> rusqlite::Result<()> {
    let id: Option<i64> = db
        .conn
        .query_row("SELECT id FROM fts_state WHERE path=?1", [path], |r| {
            r.get(0)
        })
        .optional()?;
    if let Some(id) = id {
        db.conn
            .execute(&format!("DELETE FROM {t} WHERE rowid=?1"), [id])?;
        db.conn.execute("DELETE FROM fts_state WHERE id=?1", [id])?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ContentHit {
    pub path: String,
    pub name: String,
    /// The matching words in context, with `«` `»` around each match (teaching profile only).
    pub snippet: Option<String>,
    /// The match is in the file's text, not only its name.
    pub in_text: bool,
}

/// An FTS5 query from what the user typed: every word must appear, each as a prefix.
fn fts_query(q: &str) -> Option<String> {
    let words: Vec<String> = q
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .map(|w| w.trim_matches('\'').to_string())
        .filter(|w| !w.is_empty())
        .take(12)
        .map(|w| format!("\"{}\"*", w.replace('"', "")))
        .collect();
    (!words.is_empty()).then(|| words.join(" AND "))
}

/// Files whose name or text contains every word, best first.
pub fn query(
    db: &ProfileDb,
    private: bool,
    q: &str,
    limit: usize,
) -> rusqlite::Result<Vec<ContentHit>> {
    let Some(fq) = fts_query(q) else {
        return Ok(vec![]);
    };
    let t = table(private);
    let sql = if private {
        format!("SELECT s.path, NULL, 0 FROM {t} JOIN fts_state s ON s.id={t}.rowid WHERE {t} MATCH ?1 ORDER BY bm25({t}, 5.0, 1.0) LIMIT ?2")
    } else {
        format!(
            "SELECT s.path, snippet({t}, 1, '«', '»', '…', 14), (SELECT COUNT(*) FROM {t} b WHERE b.rowid={t}.rowid AND b.body MATCH ?1) FROM {t} JOIN fts_state s ON s.id={t}.rowid
             WHERE {t} MATCH ?1 ORDER BY bm25({t}, 5.0, 1.0) LIMIT ?2"
        )
    };
    let mut st = db.conn.prepare(&sql)?;
    let rows = st.query_map(params![fq, limit as i64], |r| {
        let path: String = r.get(0)?;
        let snippet: Option<String> = r.get(1)?;
        let in_text: i64 = r.get(2).unwrap_or(0);
        Ok((path, snippet, in_text > 0))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (path, snippet, in_text) = row?;
        let name = path.rsplit('/').next().unwrap_or(&path).to_string();
        out.push(ContentHit {
            path,
            name,
            snippet: snippet.filter(|s| in_text && s.contains('«')),
            in_text,
        });
    }
    Ok(out)
}

/// Why a file has no searchable text, if it doesn't ("a scanned PDF with no text layer").
pub fn note_for(db: &ProfileDb, path: &str) -> Option<String> {
    db.conn
        .query_row("SELECT note FROM fts_state WHERE path=?1", [path], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()
        .ok()
        .flatten()
        .flatten()
}

/// Throw the search index away and start again: both full-text tables are recreated exactly as
/// the schema defines them (read from the migration, the one place their definition lives) and
/// every file is read again in the background. Library files, history and backups are untouched.
pub fn rebuild_index(db: &ProfileDb) -> rusqlite::Result<()> {
    const SCHEMA: &str = include_str!("../../file-registry/migrations/0005_search.sql");
    let create: Vec<&str> = SCHEMA
        .lines()
        .filter(|l| l.starts_with("CREATE VIRTUAL TABLE fts_"))
        .collect();
    debug_assert_eq!(create.len(), 2);
    let tx = db.conn.unchecked_transaction()?;
    db.conn.execute_batch(
        "DROP TABLE IF EXISTS fts_docs; DROP TABLE IF EXISTS fts_private; DELETE FROM fts_state;",
    )?;
    for c in create {
        db.conn.execute_batch(c)?;
    }
    tx.commit()
}

/// Called when a library worker starts: a damaged index is rebuilt and the repair is logged.
/// Returns true when it rebuilt.
pub fn repair_if_damaged(db: &ProfileDb) -> bool {
    if !db.search_index_damaged() {
        return false;
    }
    match rebuild_index(db) {
        Ok(()) => {
            let _ = db.log_activity(
                "search.rebuilt",
                "The search index was damaged and has been rebuilt; your files weren't affected",
                None,
            );
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::docprops::tests::write_office;
    use file_registry::open_profile_db;
    use std::io::Write;

    fn pptx(path: &Path, slides: &[&str]) {
        let mut z = zip::ZipWriter::new(File::create(path).unwrap());
        let o: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
        for (i, s) in slides.iter().enumerate() {
            z.start_file(format!("ppt/slides/slide{}.xml", i + 1), o)
                .unwrap();
            write!(z, "<p:sld><a:p><a:r><a:t>{s}</a:t></a:r></a:p></p:sld>").unwrap();
        }
        z.finish().unwrap();
    }

    #[test]
    fn many_files_go_into_the_index_in_a_few_commits() {
        let d = tempfile::tempdir().unwrap();
        let mut db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        std::fs::create_dir_all(lib.root().join("Physics/.butler")).unwrap();
        for n in 0..120 {
            std::fs::write(lib.root().join(format!("Physics/1.{n} Notes.txt")), format!("impulse{n}")).unwrap();
        }
        index::refresh(&db, &lib).unwrap();
        let commits = index::tests::commits(&mut db);
        let st = update(&db, &lib, false, Duration::from_secs(600)).unwrap();
        assert_eq!((st.indexed, st.pending, unread(&db).unwrap()), (120, 0, 0));
        // Three, and one more for every two seconds it takes on a slow computer.
        let n = commits.load(std::sync::atomic::Ordering::SeqCst);
        assert!((3..40).contains(&n), "{n} commits");
        // A budget that runs out keeps what was read until then.
        std::fs::write(lib.root().join("Physics/2.1 Notes.txt"), "momentum").unwrap();
        index::refresh(&db, &lib).unwrap();
        let st = update(&db, &lib, false, Duration::ZERO).unwrap();
        assert_eq!((st.indexed, st.pending), (0, 1));
    }

    #[test]
    fn extracts_words_from_office_text_and_html() {
        let d = tempfile::tempdir().unwrap();
        let w = d.path().join("a.docx");
        write_office(
            &w,
            "Avogadro &amp; the mole",
            "Matt",
            "2026-01-01T00:00:00Z",
        );
        assert!(extract(&w).unwrap().contains("Avogadro & the mole"));
        let p = d.path().join("s.pptx");
        pptx(&p, &["Molar mass", "Stoichiometry"]);
        assert_eq!(extract(&p).unwrap(), "Molar mass Stoichiometry");
        std::fs::write(d.path().join("n.txt"), "  ideal\n\ngas   law ").unwrap();
        assert_eq!(extract(&d.path().join("n.txt")).unwrap(), "ideal gas law");
        std::fs::write(d.path().join("x.html"), "<p>Boyle</p><p>Charles</p>").unwrap();
        assert_eq!(extract(&d.path().join("x.html")).unwrap(), "Boyle Charles");
        std::fs::write(d.path().join("bad.pdf"), b"%PDF-1.4 not really").unwrap();
        assert!(
            extract(&d.path().join("bad.pdf")).is_err(),
            "a damaged PDF is an error, not a crash"
        );
        std::fs::write(d.path().join("bad.docx"), b"nope").unwrap();
        assert!(extract(&d.path().join("bad.docx")).is_err());
    }

    fn setup(private: bool) -> (tempfile::TempDir, ProfileDb, Library) {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        std::fs::create_dir_all(lib.root().join("Chemistry/Unit 07")).unwrap();
        pptx(
            &lib.root().join("Chemistry/Unit 07/7.1 Slides.pptx"),
            &["Avogadro's number", "6.022 × 10²³ particles per mole"],
        );
        std::fs::write(
            lib.root().join("Chemistry/Unit 07/7.2 Practice_Set.txt"),
            "Convert grams to moles using molar mass.",
        )
        .unwrap();
        std::fs::write(
            lib.root().join("Chemistry/notes.txt"),
            "Nothing about that here.",
        )
        .unwrap();
        index::refresh(&db, &lib).unwrap();
        let st = update(&db, &lib, private, Duration::from_secs(30)).unwrap();
        assert_eq!((st.indexed, st.pending), (3, 0));
        (d, db, lib)
    }

    #[test]
    fn finds_words_inside_documents_with_snippets() {
        let (_d, db, lib) = setup(false);
        let h = query(&db, false, "avogadro", 10).unwrap();
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].path, "Chemistry/Unit 07/7.1 Slides.pptx");
        assert!(h[0].in_text);
        assert!(
            h[0].snippet.as_deref().unwrap().contains("«Avogadro"),
            "{:?}",
            h[0].snippet
        );
        // Every word must appear; words are prefixes; names count too.
        assert_eq!(
            query(&db, false, "molar mass grams", 10).unwrap()[0].name,
            "7.2 Practice_Set.txt"
        );
        assert_eq!(
            query(&db, false, "practice set", 10).unwrap().len(),
            1,
            "name words split on _"
        );
        assert!(query(&db, false, "avogadro grams", 10).unwrap().is_empty());
        assert!(
            query(&db, false, "\"); DROP TABLE x; --", 10)
                .unwrap()
                .is_empty(),
            "user input can't break the query"
        );
        // Edits are picked up; deleted files drop out.
        std::fs::write(lib.root().join("Chemistry/notes.txt"), "Avogadro again").unwrap();
        index::refresh(&db, &lib).unwrap();
        assert_eq!(
            update(&db, &lib, false, Duration::from_secs(5))
                .unwrap()
                .indexed,
            1
        );
        assert_eq!(query(&db, false, "avogadro", 10).unwrap().len(), 2);
        std::fs::remove_file(lib.root().join("Chemistry/notes.txt")).unwrap();
        index::refresh(&db, &lib).unwrap();
        assert_eq!(
            update(&db, &lib, false, Duration::from_secs(5))
                .unwrap()
                .removed,
            1
        );
        assert_eq!(query(&db, false, "avogadro", 10).unwrap().len(), 1);
    }

    #[test]
    fn the_private_index_finds_words_but_keeps_no_text() {
        let (_d, db, _lib) = setup(true);
        let h = query(&db, true, "mole", 10).unwrap();
        assert_eq!(h.len(), 2);
        assert!(h.iter().all(|x| x.snippet.is_none()));
        // No document text is stored in the database file.
        let stored: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM fts_docs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stored, 0);
        let bytes = std::fs::read(&db.path).unwrap();
        db.conn
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
            .unwrap();
        let bytes2 = std::fs::read(&db.path).unwrap();
        for b in [bytes, bytes2] {
            assert!(
                !b.windows(b"grams to moles".len())
                    .any(|w| w == b"grams to moles"),
                "document text must not be in the database"
            );
        }
    }

    #[test]
    fn budget_stops_and_resumes() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        std::fs::create_dir_all(lib.root()).unwrap();
        for i in 0..5 {
            std::fs::write(lib.root().join(format!("{i}.txt")), format!("word{i}")).unwrap();
        }
        index::refresh(&db, &lib).unwrap();
        let st = update(&db, &lib, false, Duration::ZERO).unwrap();
        assert_eq!((st.indexed, st.pending), (0, 5));
        assert_eq!(unread(&db).unwrap(), 5);
        let st = update(&db, &lib, false, Duration::from_secs(5)).unwrap();
        assert_eq!((st.indexed, st.pending), (5, 0));
        assert_eq!(unread(&db).unwrap(), 0);
    }
}

#[cfg(test)]
mod quiet_tests {
    #[test]
    fn contained_panics_are_quiet_only_on_their_own_thread() {
        // Many threads contain panics at once; none of them leaks out.
        let hs: Vec<_> = (0..8)
            .map(|_| std::thread::spawn(|| super::quietly(|| panic!("damaged")).is_err()))
            .collect();
        assert!(hs.into_iter().all(|h| h.join().unwrap()));
        // The quiet flag is per thread and cleared afterwards, so other panics still reach the hook.
        assert!(!super::QUIET.with(|q| q.get()));
        let _ = super::quietly(|| 1);
        assert!(!super::QUIET.with(|q| q.get()));
        let other = std::thread::spawn(|| super::QUIET.with(|q| q.get()));
        assert!(!other.join().unwrap());
    }
}

#[cfg(test)]
mod pdf_tests {
    /// A minimal, valid one-page PDF with a text layer (correct xref offsets).
    pub(crate) fn tiny_pdf(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
        let objs = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".to_string(),
            format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
        ];
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offs = vec![];
        for (i, o) in objs.iter().enumerate() {
            offs.push(out.len());
            out.extend_from_slice(format!("{} 0 obj\n{o}\nendobj\n", i + 1).as_bytes());
        }
        let xref = out.len();
        out.extend_from_slice(
            format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).as_bytes(),
        );
        for o in offs {
            out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
                objs.len() + 1
            )
            .as_bytes(),
        );
        out
    }

    #[test]
    fn a_pdf_text_layer_is_read() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("lab.pdf");
        std::fs::write(&p, tiny_pdf("1.3 Lab - Motion Graphs")).unwrap();
        let t = super::extract(&p).unwrap();
        assert!(t.contains("Motion Graphs"), "{t:?}");
    }

    #[test]
    fn a_deeply_nested_pdf_does_not_end_the_process() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("nested.pdf");
        let depth = 200_000;
        let mut body = b"%PDF-1.4\n1 0 obj\n".to_vec();
        body.extend(std::iter::repeat_n(b'[', depth));
        body.extend(std::iter::repeat_n(b']', depth));
        body.extend_from_slice(b"\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
        std::fs::write(&p, body).unwrap();
        assert!(super::extract(&p).is_err());
    }
}

#[cfg(test)]
mod rebuild_tests {
    use super::*;
    use file_registry::{open_profile_db, Library};

    #[test]
    fn a_damaged_index_is_detected_and_rebuilt_without_touching_files() {
        let d = tempfile::tempdir().unwrap();
        let db = open_profile_db(&d.path().join("p.db")).unwrap();
        let lib = Library::new(d.path().join("Lib")).unwrap();
        std::fs::write(lib.root().join("notes.txt"), b"avogadro molar mass").unwrap();
        crate::index::refresh(&db, &lib).unwrap();
        update(&db, &lib, false, Duration::from_secs(10)).unwrap();
        assert!(!db.search_index_damaged());
        assert_eq!(query(&db, false, "avogadro", 5).unwrap().len(), 1);
        // Damage the index's own storage the way a crash or disk fault would.
        db.conn
            .execute(
                "UPDATE fts_docs_data SET block = x'00ff00ff00ff' WHERE id > 10",
                [],
            )
            .unwrap();
        assert!(db.search_index_damaged(), "FTS5's integrity check notices");
        assert!(repair_if_damaged(&db));
        assert!(!db.search_index_damaged());
        // Rebuilt from the library: the file is found again, and the file itself is untouched.
        update(&db, &lib, false, Duration::from_secs(10)).unwrap();
        assert_eq!(query(&db, false, "avogadro", 5).unwrap().len(), 1);
        assert_eq!(
            std::fs::read(lib.root().join("notes.txt")).unwrap(),
            b"avogadro molar mass"
        );
        assert!(db.integrity_check().unwrap().ok);
    }
}
