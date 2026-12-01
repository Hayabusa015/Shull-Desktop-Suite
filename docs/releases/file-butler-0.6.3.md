# Shull File Butler 0.6.3

Includes everything in 0.6.2.

## New
- **Clean up all duplicates in one click.** Duplicates › "Identical files in more than one place" now opens with a summary: how much space comes back, how many extra copies there are, and which folders end up empty (like `Section 06.4 … (2)` through `(19)` from repeated drag-and-drops).
  - **Which copy stays** is decided by fixed rules, with no AI:
    1. a clean name beats `(2)`, `Copy of …` or `… - Copy`
    2. a course folder beats Downloads, Imported or To Sort
    3. the shorter path wins a tie
  - Each group shows why its copy was picked. You can change the keeper for any group before you start.
  - **Clean up all** works through every group with a progress bar, then shows the space freed.
  - Only files with exactly the same contents count. Files that just share a name are never touched.
  - Each copy is checked again just before it goes. A copy that changed since the check stays where it is.
  - Every removed copy and emptied folder goes to the **Recycle Bin**. Nothing is deleted for good.
- Long lists of duplicates show 40 at a time, with "Show more".

## Cleaning up the Google Drive folder
To clean SHULL Science in Google Drive directly, point a profile at it:
1. In Google Drive for Desktop, set SHULL Science to **Mirror files**, or right-click it › Offline access › **Available offline**. Otherwise every file has to download before it can be checked.
2. In File Butler: Settings › Add a profile › **Teaching**, with `G:\My Drive\SHULL Science` (or wherever Drive keeps it) as the library folder.
3. Switch to that profile, then open **Duplicates › Clean up all**.

Removed copies go to the Windows Recycle Bin and to **Google Drive's trash**. Drive frees the space when its trash is emptied, or by itself after 30 days.
