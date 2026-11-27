# Shull File Butler 0.2.1: interface redesign

## New
- **New interface** following the reference design: a warm-glass custom title bar with Files, Inbox, Revisions, Backup, Activity, Rules and Settings; a sidebar with your profile, the library tree with course icons, quick links and the Sync & Backup card; a unit header showing how many of the unit's sections (from `DECISIONS.md`) have files; Resources, Unit Overview and Revisions tabs; a details panel with a real preview; a status bar.
- **Drag and drop**
  - Drag files and folders onto any folder (list, grid, sidebar tree or breadcrumb) to move them. **Undo** is in the toast.
  - Drag files or folders **in from Explorer** to copy them into the folder under the pointer, or the open folder.
  - Drag an **Inbox card** onto a sidebar folder to file it there.
- **Previews:** PDF first pages, images, and the thumbnail PowerPoint and Word embed.
- **Ctrl+K search** across units, folders and files.
- **Feel:** selection and press feedback happen on pointer-down; smooth inertial scrolling; folders open instantly from cache and prefetch on hover.
- Recycle Bin shortcut in the sidebar (Windows).

## Behaviour to know
- Version numbers, backup checkmarks and Compare/Restore show honest "not yet" states until Phases 3 and 4. Nothing is shown as versioned or backed up before it is.
- Moves and imports never overwrite: a name already taken becomes "name (2)".
- Closing the window keeps File Butler running in the tray.
