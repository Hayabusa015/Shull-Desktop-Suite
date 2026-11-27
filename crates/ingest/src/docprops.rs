//! Office core properties from .docx/.pptx/.xlsx (`docProps/core.xml`), and File Butler's own
//! identity stamp in `docProps/custom.xml` (ADR-0004: `ButlerResourceId`, `ButlerVariant`,
//! `ButlerRevision`). Only short metadata fields are read; document bodies never are.

use std::fs::File;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CoreProps {
    pub title: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    pub creator: Option<String>,
    /// `dcterms:modified`, as written (ISO-8601).
    pub modified: Option<String>,
}

/// File Butler's identity stamp, when present.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Stamp {
    pub resource_id: Option<String>,
    pub variant: Option<String>,
    pub revision: Option<String>,
}

const OOXML: &[&str] = &["docx", "pptx", "xlsx", "docm", "pptm", "xlsm"];

pub fn read(path: &Path) -> Option<CoreProps> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    if !OOXML.contains(&ext.as_str()) {
        return None;
    }
    let mut zip = zip::ZipArchive::new(File::open(path).ok()?).ok()?;
    let mut entry = zip.by_name("docProps/core.xml").ok()?;
    if entry.size() > 256 * 1024 {
        return None;
    }
    let mut xml = String::new();
    (&mut entry)
        .take(256 * 1024)
        .read_to_string(&mut xml)
        .ok()?;
    Some(CoreProps {
        title: field(&xml, "dc:title"),
        subject: field(&xml, "dc:subject"),
        keywords: field(&xml, "cp:keywords"),
        creator: field(&xml, "dc:creator"),
        modified: field(&xml, "dcterms:modified"),
    })
}

fn is_ooxml(path: &Path) -> bool {
    path.extension()
        .map(|e| OOXML.contains(&e.to_string_lossy().to_lowercase().as_str()))
        .unwrap_or(false)
}

/// Whether File Butler can stamp identity into this kind of file.
pub fn stampable(path: &Path) -> bool {
    is_ooxml(path)
}

fn read_entry(zip: &mut zip::ZipArchive<File>, name: &str) -> Option<String> {
    let mut e = zip.by_name(name).ok()?;
    if e.size() > 512 * 1024 {
        return None;
    }
    let mut s = String::new();
    (&mut e).take(512 * 1024).read_to_string(&mut s).ok()?;
    Some(s)
}

fn custom_value(xml: &str, name: &str) -> Option<String> {
    let at = xml.find(&format!("name=\"{name}\""))?;
    let rest = &xml[at..];
    let end = rest.find("</property>")?;
    let body = &rest[..end];
    let open = body.find("<vt:lpwstr>")? + "<vt:lpwstr>".len();
    let close = body.find("</vt:lpwstr>")?;
    let v = unescape(body[open..close].trim());
    (!v.is_empty()).then_some(v)
}

/// File Butler's identity stamp, if this Office file carries one.
pub fn read_stamp(path: &Path) -> Option<Stamp> {
    if !is_ooxml(path) {
        return None;
    }
    read_stamp_any(path)
}

/// As `read_stamp`, for a package whose name doesn't end in an Office extension (a staged file).
fn read_stamp_any(path: &Path) -> Option<Stamp> {
    let mut zip = zip::ZipArchive::new(File::open(path).ok()?).ok()?;
    let xml = read_entry(&mut zip, "docProps/custom.xml")?;
    let s = Stamp {
        resource_id: custom_value(&xml, "ButlerResourceId"),
        variant: custom_value(&xml, "ButlerVariant"),
        revision: custom_value(&xml, "ButlerRevision"),
    };
    (s.resource_id.is_some()).then_some(s)
}

const CUSTOM_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties";
const VT_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes";
const CUSTOM_REL: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties";
const CUSTOM_CT: &str = "application/vnd.openxmlformats-officedocument.custom-properties+xml";
const FMTID: &str = "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}";

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `custom.xml` with File Butler's three properties set, keeping every other property as it was.
fn merge_custom(existing: Option<&str>, stamp: &[(&str, &str)]) -> String {
    let re_prop = regex::Regex::new(
        r#"(?s)<property\b[^>]*\bname="Butler(?:ResourceId|Variant|Revision)"[^>]*>.*?</property>"#,
    )
    .unwrap();
    let re_pid = regex::Regex::new(r#"\bpid="(\d+)""#).unwrap();
    let mut body = String::new();
    let mut max_pid = 1u32;
    if let Some(x) = existing {
        let cleaned = re_prop.replace_all(x, "");
        if let (Some(a), Some(b)) = (cleaned.find("<Properties"), cleaned.rfind("</Properties>")) {
            let open_end = a + cleaned[a..].find('>').unwrap_or(0) + 1;
            if open_end <= b && !cleaned[a..open_end].ends_with("/>") {
                body = cleaned[open_end..b].to_string();
            }
        }
        for c in re_pid.captures_iter(&body) {
            max_pid = max_pid.max(c[1].parse().unwrap_or(1));
        }
    }
    for (i, (k, v)) in stamp.iter().enumerate() {
        body.push_str(&format!(
            r#"<property fmtid="{FMTID}" pid="{}" name="{k}"><vt:lpwstr>{}</vt:lpwstr></property>"#,
            max_pid + 1 + i as u32,
            esc(v)
        ));
    }
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="{CUSTOM_NS}" xmlns:vt="{VT_NS}">{body}</Properties>"#
    )
}

fn ensure_override(ct: &str) -> String {
    if ct.contains("PartName=\"/docProps/custom.xml\"") {
        return ct.to_string();
    }
    match ct.rfind("</Types>") {
        Some(i) => format!(
            r#"{}<Override PartName="/docProps/custom.xml" ContentType="{CUSTOM_CT}"/>{}"#,
            &ct[..i],
            &ct[i..]
        ),
        None => ct.to_string(),
    }
}

fn ensure_rel(rels: &str) -> String {
    if rels.contains(CUSTOM_REL) {
        return rels.to_string();
    }
    match rels.rfind("</Relationships>") {
        Some(i) => format!(
            r#"{}<Relationship Id="rIdButlerCustom" Type="{CUSTOM_REL}" Target="docProps/custom.xml"/>{}"#,
            &rels[..i],
            &rels[i..]
        ),
        None => rels.to_string(),
    }
}

/// Write a copy of `src` to `dst` carrying File Butler's identity stamp. Every other part of the
/// package is copied byte for byte. The result is re-read before this returns `Ok`.
pub fn write_stamped(src: &Path, dst: &Path, stamp: &Stamp) -> std::io::Result<()> {
    use std::io::{Error, Write};
    let bad = |m: &str| Error::other(m.to_string());
    let mut zin = zip::ZipArchive::new(File::open(src)?).map_err(|e| bad(&e.to_string()))?;
    let custom = read_entry(&mut zin, "docProps/custom.xml");
    let ct = read_entry(&mut zin, "[Content_Types].xml");
    let rels = read_entry(&mut zin, "_rels/.rels");
    let pairs: Vec<(&str, &str)> = [
        ("ButlerResourceId", stamp.resource_id.as_deref()),
        ("ButlerVariant", stamp.variant.as_deref()),
        ("ButlerRevision", stamp.revision.as_deref()),
    ]
    .into_iter()
    .filter_map(|(k, v)| v.map(|v| (k, v)))
    .collect();
    let mut zout = zip::ZipWriter::new(File::create(dst)?);
    let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for i in 0..zin.len() {
        let e = zin.by_index_raw(i).map_err(|e| bad(&e.to_string()))?;
        let name = e.name().map_err(|e| bad(&e.to_string()))?.into_owned();
        if matches!(
            name.as_str(),
            "docProps/custom.xml" | "[Content_Types].xml" | "_rels/.rels"
        ) {
            continue;
        }
        zout.raw_copy_file(e).map_err(|e| bad(&e.to_string()))?;
    }
    if let Some(ct) = ct {
        zout.start_file("[Content_Types].xml", opts)
            .map_err(|e| bad(&e.to_string()))?;
        zout.write_all(ensure_override(&ct).as_bytes())?;
    }
    if let Some(r) = rels {
        zout.start_file("_rels/.rels", opts)
            .map_err(|e| bad(&e.to_string()))?;
        zout.write_all(ensure_rel(&r).as_bytes())?;
    }
    zout.start_file("docProps/custom.xml", opts)
        .map_err(|e| bad(&e.to_string()))?;
    zout.write_all(merge_custom(custom.as_deref(), &pairs).as_bytes())?;
    zout.finish().map_err(|e| bad(&e.to_string()))?.sync_all()?;
    match read_stamp_any(dst) {
        Some(s) if s.resource_id == stamp.resource_id && s.revision == stamp.revision => Ok(()),
        _ => Err(bad("the stamped copy could not be read back")),
    }
}

fn field(xml: &str, tag: &str) -> Option<String> {
    let start = xml.find(&format!("<{tag}"))?;
    let open_end = start + xml[start..].find('>')? + 1;
    if xml[start..open_end].ends_with("/>") {
        return None;
    }
    let close = open_end + xml[open_end..].find(&format!("</{tag}>"))?;
    let v = unescape(xml[open_end..close].trim());
    (!v.is_empty()).then_some(v)
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// Writes a minimal .docx-shaped zip with the given core.xml (tests elsewhere use it too).
    pub fn write_docx(path: &Path, title: &str, subject: &str) {
        let f = File::create(path).unwrap();
        let mut z = zip::ZipWriter::new(f);
        let o: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
        z.start_file("docProps/core.xml", o).unwrap();
        write!(z, r#"<?xml version="1.0"?><cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:title>{title}</dc:title><dc:subject>{subject}</dc:subject><cp:keywords/></cp:coreProperties>"#).unwrap();
        z.start_file("word/document.xml", o).unwrap();
        write!(z, "<w:document/>").unwrap();
        z.finish().unwrap();
    }

    /// A fuller package, shaped like Word writes it.
    pub fn write_office(path: &Path, title: &str, creator: &str, modified: &str) {
        let f = File::create(path).unwrap();
        let mut z = zip::ZipWriter::new(f);
        let o: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
        z.start_file("[Content_Types].xml", o).unwrap();
        write!(z, r#"<?xml version="1.0"?><Types xmlns="t"><Override PartName="/docProps/core.xml" ContentType="c"/></Types>"#).unwrap();
        z.start_file("_rels/.rels", o).unwrap();
        write!(z, r#"<?xml version="1.0"?><Relationships xmlns="r"><Relationship Id="rId1" Type="core" Target="docProps/core.xml"/></Relationships>"#).unwrap();
        z.start_file("docProps/core.xml", o).unwrap();
        write!(z, r#"<?xml version="1.0"?><cp:coreProperties xmlns:cp="x" xmlns:dc="y" xmlns:dcterms="z"><dc:title>{title}</dc:title><dc:creator>{creator}</dc:creator><dcterms:modified>{modified}</dcterms:modified></cp:coreProperties>"#).unwrap();
        z.start_file("word/document.xml", o).unwrap();
        write!(z, "<w:document>{title}</w:document>").unwrap();
        z.finish().unwrap();
    }

    #[test]
    fn stamps_identity_and_keeps_everything_else() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("a.docx");
        write_office(&a, "Density Lab", "Matt", "2026-11-01T10:00:00Z");
        assert_eq!(read_stamp(&a), None);
        let b = d.path().join("b.docx");
        let st = Stamp {
            resource_id: Some("R1".into()),
            variant: Some("V1".into()),
            revision: Some("REV1".into()),
        };
        write_stamped(&a, &b, &st).unwrap();
        assert_eq!(read_stamp(&b), Some(st));
        let p = read(&b).unwrap();
        assert_eq!(
            (
                p.title.as_deref(),
                p.creator.as_deref(),
                p.modified.as_deref()
            ),
            (
                Some("Density Lab"),
                Some("Matt"),
                Some("2026-11-01T10:00:00Z")
            )
        );
        let mut z = zip::ZipArchive::new(File::open(&b).unwrap()).unwrap();
        let ct = read_entry(&mut z, "[Content_Types].xml").unwrap();
        assert!(ct.contains("/docProps/custom.xml") && ct.contains("/docProps/core.xml"));
        assert!(read_entry(&mut z, "_rels/.rels")
            .unwrap()
            .contains("custom-properties"));
        assert_eq!(
            read_entry(&mut z, "word/document.xml").unwrap(),
            "<w:document>Density Lab</w:document>"
        );
        // Re-stamping replaces File Butler's values and keeps one copy of each.
        let c = d.path().join("c.docx");
        write_stamped(
            &b,
            &c,
            &Stamp {
                resource_id: Some("R1".into()),
                variant: Some("V1".into()),
                revision: Some("REV2".into()),
            },
        )
        .unwrap();
        let mut z = zip::ZipArchive::new(File::open(&c).unwrap()).unwrap();
        let x = read_entry(&mut z, "docProps/custom.xml").unwrap();
        assert_eq!(x.matches("ButlerRevision").count(), 1);
        assert_eq!(read_stamp(&c).unwrap().revision.as_deref(), Some("REV2"));
        assert!(
            ensure_rel(&read_entry(&mut z, "_rels/.rels").unwrap())
                .matches("custom-properties")
                .count()
                == 1
        );
    }

    #[test]
    fn keeps_other_custom_properties() {
        let x = merge_custom(
            Some(
                r#"<Properties xmlns="a"><property fmtid="f" pid="2" name="Grade"><vt:lpwstr>10</vt:lpwstr></property><property fmtid="f" pid="3" name="ButlerRevision"><vt:lpwstr>old</vt:lpwstr></property></Properties>"#,
            ),
            &[("ButlerRevision", "new")],
        );
        assert!(x.contains(r#"name="Grade""#));
        assert_eq!(custom_value(&x, "ButlerRevision").as_deref(), Some("new"));
        assert!(x.contains(r#"pid="3" name="ButlerRevision""#));
    }

    #[test]
    fn reads_core_properties_and_ignores_others() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.docx");
        write_docx(&p, "Motion &amp; Graphs", "Physics");
        let c = read(&p).unwrap();
        assert_eq!(c.title.as_deref(), Some("Motion & Graphs"));
        assert_eq!(c.subject.as_deref(), Some("Physics"));
        assert_eq!(c.keywords, None);
        std::fs::write(d.path().join("b.pdf"), b"%PDF").unwrap();
        assert_eq!(read(&d.path().join("b.pdf")), None);
        std::fs::write(d.path().join("c.docx"), b"not a zip").unwrap();
        assert_eq!(read(&d.path().join("c.docx")), None);
    }
}

/// The preview image Office embeds in some files (`docProps/thumbnail.jpeg|png`), as a data URL.
/// PowerPoint usually writes one; Word only when "save thumbnail" is on. EMF/WMF are not shown.
pub fn thumbnail_data_url(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    if !OOXML.contains(&ext.as_str()) {
        return None;
    }
    let mut zip = zip::ZipArchive::new(File::open(path).ok()?).ok()?;
    for (name, mime) in [
        ("docProps/thumbnail.jpeg", "image/jpeg"),
        ("docProps/thumbnail.jpg", "image/jpeg"),
        ("docProps/thumbnail.png", "image/png"),
    ] {
        if let Ok(mut e) = zip.by_name(name) {
            if e.size() > 4 * 1024 * 1024 {
                return None;
            }
            let mut buf = Vec::with_capacity(e.size() as usize);
            e.read_to_end(&mut buf).ok()?;
            return Some(format!("data:{mime};base64,{}", base64(&buf)));
        }
    }
    None
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 {
            T[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if c.len() > 2 {
            T[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod thumb_tests {
    #[test]
    fn base64_matches_rfc4648() {
        assert_eq!(super::base64(b""), "");
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn embedded_thumbnail_is_returned() {
        use std::io::Write;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("deck.pptx");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        z.start_file(
            "docProps/thumbnail.jpeg",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        z.write_all(b"\xFF\xD8jpeg").unwrap();
        z.finish().unwrap();
        assert_eq!(
            super::thumbnail_data_url(&p).unwrap(),
            "data:image/jpeg;base64,/9hqcGVn"
        );
        assert!(super::thumbnail_data_url(&d.path().join("missing.pptx")).is_none());
    }
}
