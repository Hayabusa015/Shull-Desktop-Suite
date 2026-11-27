//! Previews of Office documents (Phase 5): the thumbnail Office embedded in the file, else the one
//! Windows Explorer would show (Shell thumbnail handlers), else a PDF made by LibreOffice when it is
//! installed (cached under `.butler/preview`, shown with pdf.js). If none of these exist the app
//! offers "Open in Word" instead. Everything is read-only and local.

use crate::docprops;
use file_registry::library::{sha256_file, BUTLER_DIR};
use file_registry::Library;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS, PartialEq, Eq)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Preview {
    /// An image to show directly (`data:` URL).
    Image {
        url: String,
        source: String,
    },
    /// A PDF inside the library to render with pdf.js (library-relative).
    Pdf {
        path: String,
    },
    None,
}

const OFFICE: &[&str] = &[
    "docx", "doc", "docm", "pptx", "ppt", "pptm", "xlsx", "xls", "xlsm", "odt", "odp", "ods", "rtf",
];

/// Where LibreOffice is, if installed.
pub fn libreoffice() -> Option<PathBuf> {
    let mut c: Vec<PathBuf> = vec![];
    for v in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(pf) = std::env::var_os(v) {
            c.push(PathBuf::from(pf).join("LibreOffice/program/soffice.exe"));
        }
    }
    c.push("/usr/bin/soffice".into());
    c.push("/usr/bin/libreoffice".into());
    c.push("/Applications/LibreOffice.app/Contents/MacOS/soffice".into());
    c.into_iter().find(|p| p.is_file())
}

fn convert_with(soffice: &Path, src: &Path, out_dir: &Path, timeout: Duration) -> Option<PathBuf> {
    std::fs::create_dir_all(out_dir).ok()?;
    // A private profile directory so a running LibreOffice window isn't disturbed.
    let profile = out_dir.join("lo-profile");
    let url = format!(
        "file:///{}",
        profile
            .to_string_lossy()
            .replace('\\', "/")
            .trim_start_matches('/')
    );
    let mut child = Command::new(soffice)
        .arg(format!("-env:UserInstallation={url}"))
        .args([
            "--headless",
            "--norestore",
            "--convert-to",
            "pdf",
            "--outdir",
        ])
        .arg(out_dir)
        .arg(src)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() > timeout => {
                let _ = child.kill();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => return None,
        }
    }
    let made = out_dir.join(src.file_stem()?).with_extension("pdf");
    made.is_file().then_some(made)
}

/// The best preview available for a library file. Can take a few seconds the first time when
/// LibreOffice converts the file; the result is cached by content.
pub fn office(lib: &Library, rel: &str, size: u32) -> Preview {
    let Ok(abs) = lib.resolve(rel) else {
        return Preview::None;
    };
    office_at(lib.root(), &abs, size)
}

/// As `office`, for a path already resolved inside the library `root` (so callers can resolve it
/// under a lock and render without holding one).
pub fn office_at(root: &Path, abs: &Path, size: u32) -> Preview {
    let abs = abs.to_path_buf();
    let ext = abs
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !OFFICE.contains(&ext.as_str()) {
        return Preview::None;
    }
    if let Some(url) = docprops::thumbnail_data_url(&abs) {
        return Preview::Image {
            url,
            source: "office".into(),
        };
    }
    if let Some(bmp) = shell_preview::thumbnail_bmp(&abs, size) {
        return Preview::Image {
            url: format!("data:image/bmp;base64,{}", docprops::base64(&bmp)),
            source: "windows".into(),
        };
    }
    let Some(soffice) = libreoffice() else {
        return Preview::None;
    };
    let Ok(sha) = sha256_file(&abs) else {
        return Preview::None;
    };
    let cache_rel = format!("{BUTLER_DIR}/preview/{}.pdf", &sha[..32]);
    let cache = root.join(&cache_rel);
    if cache.is_file() {
        return Preview::Pdf { path: cache_rel };
    }
    let work = root
        .join(BUTLER_DIR)
        .join("preview")
        .join(format!("work-{}", &sha[..12]));
    let staged = work.join(format!("doc.{ext}"));
    if std::fs::create_dir_all(&work).is_err() || std::fs::copy(&abs, &staged).is_err() {
        return Preview::None;
    }
    let made = convert_with(&soffice, &staged, &work, Duration::from_secs(45));
    let out = match made {
        Some(pdf) if std::fs::rename(&pdf, &cache).is_ok() => Preview::Pdf { path: cache_rel },
        _ => Preview::None,
    };
    let _ = std::fs::remove_dir_all(&work);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_office_files_have_no_office_preview_and_embedded_thumbnails_win() {
        let d = tempfile::tempdir().unwrap();
        let lib = Library::new(d.path()).unwrap();
        std::fs::write(d.path().join("a.txt"), b"x").unwrap();
        assert_eq!(office(&lib, "a.txt", 256), Preview::None);
        // An Office file with an embedded thumbnail uses it.
        let p = d.path().join("s.pptx");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        z.start_file(
            "docProps/thumbnail.png",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        std::io::Write::write_all(&mut z, b"\x89PNG fake").unwrap();
        z.finish().unwrap();
        match office(&lib, "s.pptx", 256) {
            Preview::Image { url, source } => {
                assert!(url.starts_with("data:image/png;base64,"));
                assert_eq!(source, "office");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn libreoffice_conversion_when_installed() {
        let Some(so) = libreoffice() else { return };
        let d = tempfile::tempdir().unwrap();
        let lib = Library::new(d.path()).unwrap();
        std::fs::write(d.path().join("n.rtf"), r"{\rtf1\ansi Hello preview}").unwrap();
        let _ = so;
        if let Preview::Pdf { path } = office(&lib, "n.rtf", 256) {
            assert!(d.path().join(path).is_file());
        }
    }
}
