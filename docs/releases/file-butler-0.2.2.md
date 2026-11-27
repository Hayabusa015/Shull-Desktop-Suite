# Shull File Butler 0.2.2: Find & Import

## New
- **Find & import files…** (sidebar, the folder ⋯ menu, Ctrl+K, and the empty library) opens a three-step wizard:
  1. **Choose** where to look: Downloads, a flash drive, Google Drive (via Google Drive for Desktop) or any folder.
  2. **Review** what it found, sorted into five groups: *Ready to file* (with the WorkWork name and folder), *Needs you* (goes to the Inbox), *Exact copies*, *Older versions*, *Already in library*. Untick anything you don't want.
  3. **Import:** verified copies, never overwriting.
- **Repeated Claude downloads** (`name.pdf`, `name (1).pdf`, `name (2).pdf`…) collapse to one file. When the copies differ, the newest is kept.
- **Downloads cleanup** (on by default, can be unticked): leftover copies go to the Recycle Bin, and only after their content is safely in your library.
- **Keep my folders as they are** mode for importing an old flash drive with its structure intact.

## Safety
Flash drives and Google Drive are only read. Files with the same name in different folders are never treated as versions of each other.
