//! Text recognition for scans (ADR-0021). Windows 10/11 ship a PDF page renderer and an OCR engine
//! that run on the computer itself; File Butler uses them to read scanned handouts and photos of
//! documents, so they can be filed by their printed heading and found by search.
//!
//! Every call has a time limit and runs on its own thread: a strange file can make the system
//! components slow, and the library worker must never wait on one indefinitely. When recognition
//! isn't available (another OS, no OCR language installed, blocked by policy, or switched off in
//! Settings) every call returns `Err` and File Butler behaves exactly as it did without it.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

static ENABLED: AtomicBool = AtomicBool::new(true);

/// Settings › "Read scanned documents and photos". On by default.
pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::SeqCst);
}
pub fn enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

/// File types read as pictures of documents.
pub fn is_image(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "tif" | "tiff" | "bmp"
    )
}

/// The text of the first `max_pages` pages of a PDF, one string per page, each line on its own
/// line. Pages with no recognisable text are empty strings.
pub fn pdf_pages(path: &Path, max_pages: u32, limit: Duration) -> Result<Vec<String>, String> {
    if !enabled() {
        return Err("reading scans is switched off".into());
    }
    #[cfg(feature = "testing")]
    if let Some(f) = fake::get() {
        return f(path, max_pages);
    }
    let p = dunce::simplified(path).to_path_buf();
    with_limit(limit, move || imp::pdf_pages(&p, max_pages))
        .map(|v| v.iter().map(|t| tidy_codes(t)).collect())
}

/// The text in a picture of a document (a phone photo, a scanner app's JPEG). Respects the photo's
/// orientation, so a sideways phone picture reads correctly.
pub fn image_text(path: &Path, limit: Duration) -> Result<String, String> {
    if !enabled() {
        return Err("reading scans is switched off".into());
    }
    #[cfg(feature = "testing")]
    if let Some(f) = fake::get() {
        return f(path, 1).map(|v| v.join("\n"));
    }
    let p = dunce::simplified(path).to_path_buf();
    with_limit(limit, move || imp::image_text(&p)).map(|t| tidy_codes(&t))
}

/// Whether text recognition can run here (an OCR language is installed and it isn't switched off).
pub fn available() -> bool {
    #[cfg(feature = "testing")]
    if fake::get().is_some() {
        return enabled();
    }
    enabled() && with_limit(Duration::from_secs(10), || imp::engine_ready().map(|_| ())).is_ok()
}

/// Text recognition confuses look-alike characters ("Ul / Sl.3" for "U1 / S1.3"). Inside things
/// shaped like WorkWork codes only, read l, I, | as 1 and O, o as 0. Ordinary words are untouched.
pub fn tidy_codes(text: &str) -> String {
    use std::sync::OnceLock;
    static CHIP: OnceLock<regex::Regex> = OnceLock::new();
    static CODE: OnceLock<regex::Regex> = OnceLock::new();
    let d = r"[0-9lI|Oo]";
    let chip = CHIP.get_or_init(|| {
        regex::Regex::new(&format!(
            r"\b([Uu])({d}{{1,2}})(\s*/\s*)([Ss])({d}{{1,2}})\.({d}{{1,2}})\b"
        ))
        .unwrap()
    });
    // A section code opening a line ("l.3 Lab - ...", "4.O Notes"): needs at least one real digit.
    let code = CODE.get_or_init(|| {
        regex::Regex::new(&format!(r"(?m)^(\s*)({d}{{1,2}})\.({d}{{1,2}})(\s)")).unwrap()
    });
    let fix = |s: &str| {
        s.chars()
            .map(|c| match c {
                'l' | 'I' | '|' => '1',
                'O' | 'o' => '0',
                c => c,
            })
            .collect::<String>()
    };
    let t = chip.replace_all(text, |c: &regex::Captures| {
        format!(
            "{}{}{}{}{}.{}",
            c[1].to_uppercase(),
            fix(&c[2]),
            &c[3],
            c[4].to_uppercase(),
            fix(&c[5]),
            fix(&c[6])
        )
    });
    code.replace_all(&t, |c: &regex::Captures| {
        let (a, b) = (&c[2], &c[3]);
        if (a.to_string() + b).chars().any(|ch| ch.is_ascii_digit()) {
            format!("{}{}.{}{}", &c[1], fix(a), fix(b), &c[4])
        } else {
            c[0].to_string()
        }
    })
    .into_owned()
}

/// A path in the form the Windows storage API accepts: backslashes only, no `\\?\` prefix.
pub fn windows_path(path: &Path) -> String {
    let s = dunce::simplified(path).to_string_lossy().replace('/', "\\");
    s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
}

fn with_limit<T: Send + 'static>(
    limit: Duration,
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("ocr".into())
        .spawn(move || {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f))
                .unwrap_or_else(|_| Err("text recognition failed".into()));
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(limit)
        .unwrap_or_else(|_| Err("reading this scan took too long".into()))
}

#[cfg(feature = "testing")]
pub mod fake {
    //! Stand-in for Windows text recognition in other crates' tests.
    use std::path::Path;
    use std::sync::RwLock;
    pub type Fake = fn(&Path, u32) -> Result<Vec<String>, String>;
    static FAKE: RwLock<Option<Fake>> = RwLock::new(None);
    pub fn set(f: Option<Fake>) {
        *FAKE.write().unwrap() = f;
    }
    pub(crate) fn get() -> Option<Fake> {
        *FAKE.read().unwrap()
    }
}

#[cfg(not(windows))]
mod imp {
    use std::path::Path;
    const NA: &str = "text recognition is only available on Windows";
    pub fn engine_ready() -> Result<(), String> {
        Err(NA.into())
    }
    pub fn pdf_pages(_: &Path, _: u32) -> Result<Vec<String>, String> {
        Err(NA.into())
    }
    pub fn image_text(_: &Path) -> Result<String, String> {
        Err(NA.into())
    }
}

#[cfg(windows)]
mod imp {
    use std::path::Path;
    use windows::core::HSTRING;
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat,
        BitmapTransform, ColorManagementMode, ExifOrientationMode, SoftwareBitmap,
    };
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{IRandomAccessStream, InMemoryRandomAccessStream};
    use windows::Storage::{FileAccessMode, StorageFile};

    fn e(x: windows::core::Error) -> String {
        format!("text recognition failed ({})", x.message())
    }

    /// The longest side, in pixels, given to the recognizer: sharp enough for small print, within
    /// the engine's limit.
    fn longest_side() -> u32 {
        OcrEngine::MaxImageDimension()
            .map(|m| m.min(2400))
            .unwrap_or(2400)
    }

    fn engine() -> Result<OcrEngine, String> {
        OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| {
            "Windows text recognition isn't installed for your language (Settings › Time & language › Language)".to_string()
        })
    }

    pub fn engine_ready() -> Result<(), String> {
        engine().map(|_| ())
    }

    fn recognize(engine: &OcrEngine, bmp: &SoftwareBitmap) -> Result<String, String> {
        let r = engine.RecognizeAsync(bmp).map_err(e)?.get().map_err(e)?;
        let mut out = Vec::new();
        for line in r.Lines().map_err(e)? {
            out.push(line.Text().map_err(e)?.to_string());
        }
        Ok(out.join("\n"))
    }

    /// Decode a picture stream to a BGRA bitmap no larger than the recognizer accepts, turned the
    /// right way up (EXIF orientation).
    fn bitmap(stream: &IRandomAccessStream) -> Result<SoftwareBitmap, String> {
        let dec = BitmapDecoder::CreateAsync(stream)
            .map_err(e)?
            .get()
            .map_err(e)?;
        let (w, h) = (
            dec.OrientedPixelWidth().map_err(e)?,
            dec.OrientedPixelHeight().map_err(e)?,
        );
        let t = BitmapTransform::new().map_err(e)?;
        let max = longest_side();
        if w.max(h) > max {
            // Scaled dimensions are in the decoder's (unrotated) frame.
            let s = max as f64 / w.max(h) as f64;
            let (pw, ph) = (dec.PixelWidth().map_err(e)?, dec.PixelHeight().map_err(e)?);
            t.SetScaledWidth(((pw as f64) * s).floor().max(1.0) as u32)
                .map_err(e)?;
            t.SetScaledHeight(((ph as f64) * s).floor().max(1.0) as u32)
                .map_err(e)?;
            t.SetInterpolationMode(BitmapInterpolationMode::Fant)
                .map_err(e)?;
        }
        dec.GetSoftwareBitmapTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Premultiplied,
            &t,
            ExifOrientationMode::RespectExifOrientation,
            ColorManagementMode::DoNotColorManage,
        )
        .map_err(e)?
        .get()
        .map_err(e)
    }

    fn file(path: &Path) -> Result<StorageFile, String> {
        // The storage API refuses a path that mixes `/` and `\` (with a misleading "path too
        // long" error), and library paths are joined from '/'-separated relative paths.
        let p = super::windows_path(path);
        StorageFile::GetFileFromPathAsync(&HSTRING::from(p.as_str()))
            .map_err(e)?
            .get()
            .map_err(e)
    }

    pub fn pdf_pages(path: &Path, max_pages: u32) -> Result<Vec<String>, String> {
        let engine = engine()?;
        let doc = PdfDocument::LoadFromFileAsync(&file(path)?)
            .map_err(e)?
            .get()
            .map_err(e)?;
        if doc.IsPasswordProtected().unwrap_or(false) {
            return Err("this PDF is password-protected".into());
        }
        let n = doc.PageCount().map_err(e)?.min(max_pages);
        let max = longest_side() as f32;
        let mut pages = Vec::with_capacity(n as usize);
        for i in 0..n {
            let page = doc.GetPage(i).map_err(e)?;
            let size = page.Size().map_err(e)?; // device-independent pixels (1/96 inch)
            let s = (max / size.Width.max(size.Height)).min(4.0);
            let opts = PdfPageRenderOptions::new().map_err(e)?;
            opts.SetDestinationWidth((size.Width * s).round().max(1.0) as u32)
                .map_err(e)?;
            opts.SetDestinationHeight((size.Height * s).round().max(1.0) as u32)
                .map_err(e)?;
            let mem = InMemoryRandomAccessStream::new().map_err(e)?;
            page.RenderWithOptionsToStreamAsync(&mem, &opts)
                .map_err(e)?
                .get()
                .map_err(e)?;
            mem.Seek(0).map_err(e)?;
            let stream: IRandomAccessStream = windows::core::Interface::cast(&mem).map_err(e)?;
            pages.push(recognize(&engine, &bitmap(&stream)?)?);
        }
        Ok(pages)
    }

    pub fn image_text(path: &Path) -> Result<String, String> {
        let engine = engine()?;
        let stream = file(path)?
            .OpenAsync(FileAccessMode::Read)
            .map_err(e)?
            .get()
            .map_err(e)?;
        recognize(&engine, &bitmap(&stream)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixture(n: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(n)
    }

    /// On the Windows build machine (REQUIRE_OCR=1, OCR language installed by the workflow) the
    /// real engine must read the scans; elsewhere recognition reports itself unavailable.
    fn must_work() -> bool {
        cfg!(windows) && std::env::var("REQUIRE_OCR").as_deref() == Ok("1")
    }

    fn squash(s: &str) -> String {
        s.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn a_copier_scan_is_read_page_by_page() {
        match pdf_pages(&fixture("scan-lab.pdf"), 30, Duration::from_secs(60)) {
            Ok(pages) => {
                assert_eq!(pages.len(), 2, "{pages:?}");
                let p1 = squash(&pages[0]);
                assert!(p1.contains("1.3 Lab - Motion Graphs"), "{p1}");
                assert!(p1.replace(' ', "").contains("U1/S1.3"), "{p1}");
                // The heading stays on its own line (filing reads headings line by line).
                assert!(
                    pages[0]
                        .lines()
                        .any(|l| squash(l) == "1.3 Lab - Motion Graphs"),
                    "{}",
                    pages[0]
                );
                assert!(
                    squash(&pages[1]).contains("velocity-time graph"),
                    "{}",
                    pages[1]
                );
            }
            Err(why) => assert!(!must_work(), "OCR should work here: {why}"),
        }
    }

    #[test]
    fn page_limit_is_respected() {
        if let Ok(p) = pdf_pages(&fixture("scan-lab.pdf"), 1, Duration::from_secs(60)) {
            assert_eq!(p.len(), 1);
        } else {
            assert!(!must_work());
        }
    }

    #[test]
    fn a_sideways_phone_photo_is_read_the_right_way_up() {
        match image_text(&fixture("photo-notes.jpg"), Duration::from_secs(60)) {
            Ok(t) => assert!(squash(&t).contains("4.2 Notes - Plate Boundaries"), "{t}"),
            Err(why) => assert!(!must_work(), "OCR should work here: {why}"),
        }
    }

    #[test]
    fn switched_off_means_nothing_is_read() {
        set_enabled(false);
        let r = pdf_pages(&fixture("scan-lab.pdf"), 1, Duration::from_secs(5));
        set_enabled(true);
        assert_eq!(r.unwrap_err(), "reading scans is switched off");
    }

    #[test]
    fn a_damaged_file_is_an_error_not_a_crash() {
        let d = std::env::temp_dir().join(format!("ocr-bad-{}.pdf", std::process::id()));
        std::fs::write(&d, b"%PDF-1.4 not really").unwrap();
        assert!(pdf_pages(&d, 1, Duration::from_secs(30)).is_err());
        let _ = std::fs::remove_file(d);
    }

    #[test]
    fn paths_use_backslashes_for_windows() {
        let p = Path::new(r"D:\a\repo\crates\ocr").join("tests/fixtures/scan-lab.pdf");
        assert_eq!(
            windows_path(&p),
            r"D:\a\repo\crates\ocr\tests\fixtures\scan-lab.pdf"
        );
        assert_eq!(
            windows_path(Path::new(r"\\?\C:\Lib\Physics/Unit 01/x.pdf")),
            r"C:\Lib\Physics\Unit 01\x.pdf"
        );
    }

    #[test]
    fn look_alike_characters_in_codes_are_read_as_digits() {
        assert_eq!(
            tidy_codes("Physics • Unit 1\n1.3 Lab - Motion Graphs\nUl / Sl.3\nName: Period:"),
            "Physics • Unit 1\n1.3 Lab - Motion Graphs\nU1 / S1.3\nName: Period:"
        );
        assert_eq!(tidy_codes("uIO/sIO.2"), "U10/S10.2");
        assert_eq!(
            tidy_codes("l.3 Lab - Motion Graphs"),
            "1.3 Lab - Motion Graphs"
        );
        assert_eq!(tidy_codes("4.O Notes - Rocks"), "4.0 Notes - Rocks");
        // Words are left alone, and a code needs at least one real digit.
        assert_eq!(
            tidy_codes("Il.lo Hello, I lost it"),
            "Il.lo Hello, I lost it"
        );
        assert_eq!(tidy_codes("Sold 10 lb. Oil"), "Sold 10 lb. Oil");
    }

    #[test]
    fn photos_and_scans_by_type() {
        assert!(is_image("JPG") && is_image("png") && is_image("tiff"));
        assert!(!is_image("pdf") && !is_image("docx"));
    }
}
