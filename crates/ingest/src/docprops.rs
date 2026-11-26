//! Office core properties (title, subject, keywords) from .docx/.pptx/.xlsx, read from
//! `docProps/core.xml`. Only these three short fields are read; document bodies are not.

use std::fs::File;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CoreProps {
    pub title: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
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
    entry.read_to_string(&mut xml).ok()?;
    Some(CoreProps { title: field(&xml, "dc:title"), subject: field(&xml, "dc:subject"), keywords: field(&xml, "cp:keywords") })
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
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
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
    for (name, mime) in [("docProps/thumbnail.jpeg", "image/jpeg"), ("docProps/thumbnail.jpg", "image/jpeg"), ("docProps/thumbnail.png", "image/png")] {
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

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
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
        z.start_file("docProps/thumbnail.jpeg", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(b"\xFF\xD8jpeg").unwrap();
        z.finish().unwrap();
        assert_eq!(super::thumbnail_data_url(&p).unwrap(), "data:image/jpeg;base64,/9hqcGVn");
        assert!(super::thumbnail_data_url(&d.path().join("missing.pptx")).is_none());
    }
}
