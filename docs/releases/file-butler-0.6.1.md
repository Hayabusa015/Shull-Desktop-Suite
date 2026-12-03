# Shull File Butler 0.6.1: sort the Inbox in groups

## New
- **Sort in groups** (Inbox). After a big Find & Import, the waiting files are grouped by **where they came from**, **similar names**, or **file type**. Each group shows:
  - its file count and some example names
  - a destination, set to where most of its files would go when File Butler knows

  Then one click does the whole group: **File N here**, **Use each file's suggestion** or **Leave these**.
  - Untick any files first under **choose files**.
  - A progress bar runs while it files, then a checkmark.
  - Each file still gets the same checks as filing it on its own, and anything that can't be filed stays waiting with the reason.
  - Inboxes with more than 20 files open in groups; **Each file** switches back.
- **Move to Recycle Bin from the toolbar.** Check several files or folders and a bar appears at the bottom of the list: **N selected · Move to Recycle Bin · ✕**. It asks once, and everything can be restored from the Recycle Bin.

## Fixed
- **Dragging files or folders in from Explorer made many copies.** One drop could be copied 10 or more times (`Section 06.4 … (2)`, `(3)` … `(19)`), because the app sometimes kept old drop listeners alive as you moved between folders, and every one of them copied the drop. Each listener is now removed reliably, and a repeat of the identical drop is ignored.
- **Dragging in a folder that's already in the library now merges into it.** Files already there with identical contents are skipped ("already there"). A file with the same name but different contents is kept beside the original as "name (2)", never overwriting it.
- Right-clicking a file broke the window layout: the menu opened at the bottom, stretched across the screen, and squeezed the file list into the top half. The menu now opens where you click.

## Cleaning up copies made before this fix
1. Open the folder, sort by **Name**, and check the extra folders (`… (2)` to `… (N)`).
2. Use the new **Move to Recycle Bin** bar. They can be restored from the Recycle Bin if needed.

The **Duplicates** view also lists files with identical contents.
