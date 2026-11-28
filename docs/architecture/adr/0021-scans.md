# ADR-0021: Reading scanned PDFs and photos

**Status:** Accepted, 2026-11-28. Matt: scans are mostly copier scans of his handouts, and student work is read for filing only. File Butler 0.6.0.

## Decision
File Butler reads the printed text in scanned PDFs (no text layer) and in photos of documents (`.png`, `.jpg`, `.jpeg`, `.tif`, `.tiff`, `.bmp`). It uses Windows' own components:
- `Windows.Data.Pdf` renders each page.
- `Windows.Media.Ocr` recognizes the text.

Both run on the computer. There's no network, no AI service and nothing to install beyond Windows' OCR language, which is present on English Windows 10/11.

## Behaviour
- **Filing:** when a file's name doesn't say what it is, page 1 of the scan is read in under about a second, with a 30 s limit. The text goes to the classifier as the document's heading, the same as Word files (ADR-0019).
  - **Read from a scan always means suggest, never auto-file.** OCR can misread a digit ("1.3" as "1.8"), so `FileFacts.content_from_scan` forces the Inbox, with the reason "Read from a scan: check the suggestion before filing."
- **Search:** the background index reads up to 30 pages per scan (120 s limit), once per file version.
- **Student work:** read for filing only, and its text is never stored in the search index. A scan counts as student work when:
  - a folder in its path is named like student work (*Student Work*, *Graded*, *Submissions*, *Turned in*, …), or
  - its text has a filled-in name on the same line as "Name:". A blank "Name: ____", or "Name / Date / Period" headers, don't count.

  These scans get the note "a scan that looks like student work: read for filing only, not kept for search". They're still findable by file name. Handwriting is mostly not recognized anyway; the rule exists for printed or typed names.
- **Look-alike characters:** OCR reads "U1 / S1.3" as "Ul / Sl.3" (seen on the Windows runner). Inside code-shaped text only (a `U# / S#.#` chip, or a `#.#` code opening a line, with at least one real digit), l, I and | are read as 1 and O as 0 (`ocr::tidy_codes`). Ordinary words are untouched.
- **Photos** are turned the right way up using their orientation tag before reading.
- **Your files are never changed.** No text layer is added to your PDFs.
- **Switch:** *Settings › Preferences › Read scanned PDFs and photos* (on by default), stored as `read_scans`. It applies before any background work starts. When it's off, or recognition isn't available (no OCR language, blocked by policy, not Windows), everything behaves as before 0.6.0.
- **Catching up:** scans and photos indexed while recognition was off, or before 0.6.0, are read once recognition is available (`forget_unread_scans` when the library worker starts, and when the switch is turned on).

## Implementation
- `crates/ocr` is the only code that touches the OCR APIs (windows 0.58: Data_Pdf, Graphics_Imaging, Media_Ocr, Storage). Each call runs on its own thread with a time limit, and panics are contained.
- `ingest::search::read` and `head_with_source` report whether text came from a `Scan`. The pipeline, Find & Import and Rename pass that on to the classifier.

## Tests
- `crates/ocr`: the real engine reads image-only fixtures generated to look like copier output (slight tilt, grain, blur):
  - a two-page lab handout, read page by page, heading on its own line
  - a sideways phone photo, read via its EXIF orientation
  - a damaged file returns an error
  - the off switch is respected

  On the Windows build machine the workflow installs the English OCR component and sets `REQUIRE_OCR=1`, so these must pass.
- `crates/ingest/tests/scans.rs`, with a recognition stand-in:
  - a copier scan is suggested with the right name and folder and doesn't move by itself
  - every page of a handout is searchable
  - graded and named student scans aren't kept, a student's name finds nothing, and the file is still found by name
  - switched off, scans behave as before; switched back on, they're re-read
  - the student-work rules: blank fields aren't names
- `crates/ingest/tests/scans_windows.rs`: the real engine end to end through the pipeline.
- `crates/classify`: a scan-derived identification is only ever suggested.
