# Shull File Butler 0.5.0: everyday tools (Phase 5)

## New
- **Rules editor** (top bar → Rules). Write filing rules without code:
  - match by extensions, name patterns (`scan*.pdf`), words a name contains or doesn't contain, and watched folder
  - suggest the file in the Inbox, or file it straight away
  - **test a rule** on real file names before turning it on; each name shows why it matches or not, and which earlier rule would catch it first
  - reorder, edit (saved as a new version), turn on and off, delete
- **Search inside documents:** Ctrl+K finds words inside Word, PowerPoint, Excel, PDF and text files, with the matching words highlighted. The personal profile finds words without storing your text.
- **Rename several files at once:** WorkWork names for messy downloads, or find and replace. Every name is previewed, nothing is overwritten, and Undo is one click.
- **Previews for Word, PowerPoint and Excel:** the thumbnails Windows Explorer shows, or a LibreOffice preview if it's installed. Otherwise there's an **Open in Word** button.
- **Preferences:** start with Windows (waiting in the tray), and Windows notifications when a file needs a decision or backup has a problem.

## Upgrade
The database upgrades itself to schema v5. The search index builds in the background after the first start.
