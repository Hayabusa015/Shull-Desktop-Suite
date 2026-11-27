# Shull File Butler 0.3.0: versions and duplicates (Phase 3)

## New
- **Version history for every document.**
  - A newer copy of a filed document (a fresh download, or a copy edited at home) becomes the current file, and the previous one is kept.
  - Saving over a file in Word is noticed too.
  - File Butler keeps the current file plus **5 earlier versions**. Older ones go to the Recycle Bin.
- **Restore and pin.**
  - The details panel's **Revisions** tab lists every kept version with **Restore**. Restoring keeps the current file first, and the toast offers **Undo**.
  - **Pin** keeps a version beyond the five.
- **The Rev column** shows how many versions each file has.
- **Related files.** An answer key, a version B, a modified copy and a PDF export are linked to their document. They are never mixed up as versions of each other.
- **Revisions view** (top bar): the newest versions across the library.
- **Duplicates view** (sidebar):
  - repeat downloads that were set aside (**Put back** or **Recycle Bin**)
  - identical files in two folders (choose which to keep)
- **Inbox: Save as new version** when a file might be a new version but File Butler can't confirm it.
- **Hidden document ID** in Word, PowerPoint and Excel files File Butler files, so a document is recognised after being renamed or edited elsewhere. PDFs are never changed. **Settings → Versions** turns it off.

## Safety
- The version being replaced is copied into the version store, and checked, before the current file is replaced.
- A file open in Word is never replaced: the new version waits and nothing changes.
- Two possible matches, a different author inside, or dates too close to call are never decided by guess. The file waits in the Inbox.
- Existing libraries are adopted on first start without changing any file.

## Upgrade
The database upgrades itself to schema v3. Files already in your library start their history on the first start.
