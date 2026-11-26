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
