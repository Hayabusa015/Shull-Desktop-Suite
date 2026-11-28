# Shull File Butler 0.6.0: smarter filing, setup assistant, hardening (Phase 6)

## New
- **Files with meaningless names get identified.** If a download's name doesn't say what it is (`document (3).docx`), File Butler reads its opening lines: the WorkWork heading, the `U1 / S1.3` code chip, the course named in the text. It then suggests where it belongs. **Rename to WorkWork names** uses the same evidence.
- **Rules from your own choices.** After you file two similar files into the same folder by hand, the Inbox offers to make it a rule. Nothing changes unless you click **Make it a rule**.
- **Setup assistant.** The first start walks through your library, Downloads, Google Drive backup, bringing in existing files, and start-with-Windows, in about two minutes.
- **Scanned PDFs and photos are read.** A copier scan named `Scan_20261201_0832.pdf` is read with Windows' own text recognition, on your computer. File Butler suggests where it goes from the printed heading or code, and you confirm in the Inbox. Scanned handouts become searchable (every page), and phone photos of documents too. Scanned student work is read for filing only; its text isn't kept for search. Settings › Preferences can turn it off.
- **Updates itself.** File Butler checks once a day for a new version and tells you when there is one. **Update now** (Settings › Updates, or the status-bar chip) installs it in a minute, without administrator rights, and reopens. Updates are signed, and anything that isn't signed by File Butler is refused. The daily check can be turned off.
- **Diagnostics report:** Settings › Help › **Save diagnostics report**. It's a text file on your Desktop to send if something's wrong. It has file names and errors, never document contents or passwords.

## Better
- Tracking a large existing library is about **9× faster** (10,000 files in about 6 seconds).
- Find & Import skips Google Drive files that are **online-only** instead of downloading them all, and says how many it skipped.
- Clear messages when the disk is full, a file is open in Word, or access is denied, each saying that nothing was changed.
- Retrying a download that failed no longer leaves duplicate Inbox entries.

## Security
- Fixed: a network error during a large Google upload could show the upload's private address.
- Fixed: a malformed Office file or PDF could use excessive memory or close the app. Reading documents is now capped and time-limited.
- Updated SQLite, the PDF reader and the zip reader to versions with known vulnerabilities fixed. Dependency audit: 0 known vulnerabilities.
- Full review: `docs/security/PHASE6_SECURITY_REVIEW.md`.

## Upgrade
Install over 0.5.0. Your library, settings and history are kept. The setup assistant shows once on existing installs too; every step you've already done says so and can be skipped.

## Known
- The installer is still unsigned, so Windows SmartScreen asks once: **More info → Run anyway**.
- Updates start arriving once the release page is set up (`docs/setup/UPDATES_SETUP.md`). Until then, install new versions over the old one.
