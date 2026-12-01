# Shull File Butler 0.6.2

Includes everything in 0.6.1 (Sort in groups, the Recycle Bin bar, and the drag-and-drop duplicate and layout fixes).

## New
- **Bring in an organized folder as it is.** In Find & Import, "Keep my folders as they are" has a new switch: **Merge its folders into my library**. Bringing in Google Drive's SHULL Science this way puts its Chemistry › Unit 6 into your library's Chemistry › Unit 6, instead of a separate "SHULL Science" folder. Files already in the library with identical contents are skipped.

  First make the folder available offline in Google Drive for Desktop (right-click → Offline access → Available offline). Online-only files aren't downloaded, so they're skipped.

## Fixed
- **A damaged search index is rebuilt automatically**, from your files, when File Butler starts. Settings › Database explains it in plain words and has a **Rebuild search index** button. Your files, their history and backups were never affected.
- **Option labels like "Include subfolders" overlapped** the control next to them, in Settings and in the Inbox. They now sit on one line.
