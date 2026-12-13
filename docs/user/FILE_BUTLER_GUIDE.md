# Shull File Butler: user guide

File Butler keeps your teaching and personal files organized on your own computer. Your local files are the real copies. The backup goes to File Butler's own Google Drive folder, never into `SHULL Science/`.

## One sidebar for your files

![Teaching and Personal in one sidebar with preview data](unified-library.png)

Choose a folder directly, such as Chemistry or Coaching. **Ctrl+K** searches names across libraries and document text in the current library. Right-click to add a favorite. **Recent** and **Favorites** are shortcuts on this PC. Removing one leaves the original file alone. Use **Settings → Manage libraries** to add a location. Personal is optional.

## Browse a unit

Open a course and a unit. Choose **Unit Overview** to see section cards in the course color. Each card shows how many files carry that section code. Select one to filter **Resources**. Clear the filter to return to all files. Open **Revisions** in the top bar for version history.

![Unit Overview with preview data](unit-overview.png)

## Home and school

**Set up sync** (Settings → Storage & sync, or **Connect another PC** in the sidebar) does all of this in one guided pass. It first checks both apps and every library: which library is open, whether a library is the SHULL Science folder itself, whether File Butler and Content Factory name the same outbox, SHULL Science, Google Drive for Desktop, Home and school, backup, Downloads and the version. Then it walks through each step, shows exactly what will change, and changes nothing until you press the button. It never moves, renames or deletes a file; the only thing it makes is one new empty folder in My Drive on your first PC. Choose **My second PC** on the other computer: it finds the folder your first PC made (such as `Butler Link Teaching`) and connects to it. On the second PC, don't copy files in from SHULL Science: Home and school brings your library over. Open it again any time to check that everything still agrees.

To do it by hand:

1. Install Google Drive for Desktop on both PCs. Start on the PC with your current files. Choose the library in the sidebar, then **Settings → Storage & sync → Set up first PC**.
2. Choose a new empty private folder in My Drive, such as `Butler Link Teaching`. Keep it outside SHULL Science, your local library, watched folders and backups. Anyone with access can read and add files. Confirm **Start syncing**.
3. Wait for Drive for Desktop to finish uploading. On the second computer, choose the matching library, ideally an empty one. Select **Connect to existing library** and choose the same Drive folder. Use a separate folder if you also link Personal.
4. Leave File Butler running on both PCs. Use **Sync now** to check sooner. A folder check only sees what Drive has delivered to this computer. Wait for uploads on one PC and downloads on the other before switching computers.

Open and edit documents in File Butler. The linked folder holds catalogs and document data, including earlier copies that can use additional space. Do not edit those files. New tracked documents and updated versions travel both ways. Deletions stay local. A document moved or renamed on one PC is listed on the other under **Settings → Storage & sync** (and a banner says so): **Move here too** puts it in the same place there, checked and never overwriting anything, with **Undo**; **Keep them here** keeps this PC's place and offers it to the other PC instead. If both PCs moved the same document, it's marked **Moved on both** and you pick. When WorkWork renumbers units or sections and you apply the renames on one PC, the other PC doesn't offer the same renumbering again: the renames arrive through sync to move there too. Independently imported files with the same name can conflict. If both PCs edited a document, compare the originals on each PC and save both somewhere safe before reconciling them manually. **Disconnect this PC** stops syncing and leaves the files in place.

## Documents from Content Factory

Teaching only. With the matching Content Factory update, use **Approve & Save** after reviewing a ready job. Wait for the filing receipt. When the library is linked, starting a revision requests a fresh folder check. Resolve connection or file warnings before retrying. Content Factory writes finished documents to its outbox; File Butler reads them, checks them, and lists them under **Ready**.

1. Open **Ready**. Each card is one finished job: the document, course and unit, and its student copies and keys. The number on the tab is how many are waiting.
2. Press **File**. The document goes into your library and is copied into SHULL Science through Google Drive for Desktop. The two bars count verified copies in each folder. Check Drive for Desktop for cloud upload status.
3. If something fails (usually Drive for Desktop isn't running), the card moves to **Needs attention** with the reason. Check which copies succeeded. Press **Try again** when it's fixed.
4. Select the document later and the details panel shows the **Filed** badge: On PC, SHULL Science, when, and that Drive for Desktop uploads it.

<details>
<summary>See a sample job in both apps</summary>

Content Factory counts the files it sees. A complete count can still be waiting for checks and review.

![Content Factory showing two files written](generate-progress.png)

File Butler counts verified copies. This example uses the preview library with the steps slowed down.

![A four-file practice set filing on the PC and in SHULL Science](filing-progress.gif)

</details>

### Check storage and sync

Open **Settings → Storage & sync** in the Teaching profile.

![Storage and sync settings with preview data](storage-and-sync.png)

- Compare the outbox path with the one in Content Factory’s setup. **Check again** reads the library index and checks the SHULL Science folder. The date shows when the index changed. It can stay the same for days if your library hasn’t changed.
- Confirm the library path before filing. Use **Review jobs** for failed or incomplete jobs. **Compare files** opens the PC and Drive comparison.
- A checked SHULL Science copy means the file reached the folder. Check Google Drive for Desktop to see whether the upload finished.
- **Library backup** is separate. Open **Backup → Check backups** to check existing copies. Use **Home and school** to link computers.

File Butler's filing process preserves the names and locations of existing SHULL Science files. It only replaces copies it filed itself.

## New in 0.6

**Setup assistant.** The first time File Butler starts, it walks you through:
- your library folder
- watching Downloads
- Google Drive backup
- bringing in files you already have
- starting with Windows

Each step can be skipped and changed later.

**Files with meaningless names.** When a download's name doesn't say what it is, File Butler reads the first lines of the document: a WorkWork heading such as "1.3 Lab - Motion Graphs", the `U1 / S1.3` code chip, or the course name. It then suggests a home for it in the Inbox. It won't file on that evidence alone; you confirm.

**Rules from your choices.** File two similar files into the same folder yourself, and the Inbox offers to make that a rule. Nothing changes unless you click **Make it a rule**.

**Online-only Drive files** are skipped by Find & Import (and counted), so it never downloads your whole Drive.

**Scans and photos.** Scanned PDFs from the copier, and photos of documents, are read with Windows' own text recognition, on this computer only. File Butler reads the printed heading or `U1 / S1.3` code and suggests where the scan goes. A scan always waits in the Inbox for you to confirm, because a scan can be misread. Scanned handouts become searchable with Ctrl+K, every page. Scanned student work (in a folder like *Student Work* or *Graded*, or with a name filled in) is read only to file it; its text isn't kept, so searching a student's name won't find inside it. Settings › General › *Read scanned PDFs and photos* turns this off.

**Updates.** Once a day File Butler checks for a new version. When there is one, you get a notification and an **Update available** chip in the status bar. Click it (or open Settings › Updates & help), read what's new, and choose **Update now**. File Butler closes, installs the update in a small window (no administrator prompt) and opens again, with your files and settings untouched. Only updates signed by File Butler install. You can turn the daily check off and use **Check for updates** instead.

**If something isn't working:** Settings › Updates & help › **Save diagnostics report** saves a text file on your Desktop. It lists file names, counts and errors only: never what's inside your documents, and never passwords. **Show in folder** opens it.

## What 0.1 does

- **Libraries.** Teaching uses WorkWork rules. Personal uses your own categories. Each keeps its own database, folder and settings. Content Factory only receives the Teaching index.
- **Library.** Browse your library folder with a folder tree and breadcrumbs, in a list or as thumbnails. Sort, filter by name or kind, select several items (Ctrl-click, Shift-click, Ctrl+A), rename, make folders, and send items to the Recycle Bin. Double-click opens a file in its usual program (Word, PowerPoint, Acrobat). **Show in Explorer** opens the folder with the file selected.
- **Dashboard.** How many files you have, what changed in the last two weeks, and per-course counts.
- **Activity.** A log of what File Butler did. It never records what's inside your documents.
- **Tray.** Closing the window keeps File Butler in the system tray. Use the tray menu to reopen it, switch profile or quit.

## Everyday tools (0.5)

**Rules** (top bar). Make your own filing rules without code:
- *When a file…* has an extension (`pdf, docx`), a name like `scan*.pdf`, contains `receipt`, doesn't contain `draft`, arrives in a watched folder.
- *…then* suggest it in the Inbox, or file it straight away, into a folder you pick.
- **Test it** on real file names (what's in the Inbox and what arrived recently) or names you type: each shows whether it would match and why not, and warns if an earlier rule would catch it first.
- New rules are saved off until you turn them on. The first rule that matches wins; use the arrows to change the order. Editing saves a new version.

**Search inside documents.** Ctrl+K finds words inside Word, PowerPoint, Excel, PDF and text files, not just names, with the matching words highlighted (teaching profile). The personal profile finds words without keeping copies of your text. Scanned PDFs (pictures of pages) have no words to find.

**Rename several files at once.** Select files, right-click → **Give WorkWork names…** or **Rename N files…** (find and replace). Every new name is shown first; names already taken, or that Windows can't store, are skipped; **Undo** puts them back.

**Previews of Word and PowerPoint files** now use the same thumbnails Windows Explorer shows. If there's none, the details panel offers **Open in Word**.

**Settings → General:** start File Butler when you sign in to Windows (it waits in the tray), and choose which Windows notifications you get.

## Backup to Google Drive (0.4)

Open **Backup** in the top bar and pick one:

- **Google Drive for Desktop.** If Google Drive is installed (a **G:** drive or a **My Drive** folder), choose it and click **Back up to this folder**. File Butler copies your files to `My Drive\Shull File Butler\<profile>` and Drive uploads them. File Butler can see that a file reached the Drive folder, but not that Drive finished uploading it, so it says **In Drive folder**, never "verified".
- **Google Drive (sign in).** Click **Sign in with Google** and approve in the browser. File Butler uploads to Google itself and checks every file against Google's checksum, so **Backed up** means verified. It asks only for access to the files it creates; it can't see the rest of your Drive. This option needs a Google sign-in client (**Settings → Storage & sync → Advanced Google sign-in settings**).

What you'll see:
- **Status bar, sidebar and title bar:** *Google Drive: backed up*, *in Drive folder*, *12 waiting*, *sign in needed*, or *not set up*.
- **Backup column** in the file list, and a pill in the details panel, for each file.
- **Back up now** and **Check backups** (re-checks every backed-up copy and re-sends any that are missing or wrong).
- With no internet, backups wait and continue later. Nothing is reported as backed up until it is.

**Another computer.** Use **Home and school** for automatic transfers. Keep a separate backup destination for each PC.

**Lost records or a new computer.** Set up backup to the same place, then **Rebuild from backup**. Documents, their kept versions and their links (answer keys, versions, PDF exports) come back, and missing files are restored.

**Stop backing up** deletes nothing in Drive.

## Versions and duplicates (0.3)

- **Every document keeps its last versions.** When a newer copy of a filed document arrives (for example a fresh Claude download of `1.3 Lab - Motion Graphs.pdf`), it becomes the current file and the previous one is kept. Saving over a file in Word is noticed too. File Butler keeps the current file plus the **5 earlier versions**. Older ones go to the Recycle Bin, never deleted.
- **See and restore them.** Select a file: the details panel shows *N versions kept*, and the **Revisions** tab lists them with **Restore**. Restoring keeps the current file in the history first, so you can always go back (the toast offers **Undo**). **Pin** a version to keep it beyond the five.
- The **Rev** column in the list shows how many versions each file has (`v3`).
- **Answer keys, version B and modified copies are never mixed up** with the main document. They are separate *variants*, linked under **Related**. A Word file and its PDF export are two formats of the same document.
- **When it isn't sure, it asks.** A file that looks like a new version but can't be confirmed (same name inside a personal folder, a different author inside, or two possible matches) waits in the **Inbox** with **Save as new version**.
- **Revisions** (top bar) lists the newest versions across the library.
- **Duplicates** (sidebar) lists repeat downloads that were set aside (**Put back** or **Recycle Bin**), and identical files sitting in two folders (choose which one to keep).
- **PC and Drive check** (sidebar, teaching profile) compares the course folders on this PC with **SHULL Science** in Google Drive (through Google Drive for Desktop) and lists, by course and unit, what's only on this PC, only in SHULL Science, a different size on each side, or in a different folder. Google Docs, Sheets and Slides are listed apart, since they live only in Drive. The check only looks: it lists folders and never opens or downloads a file. **Copy to SHULL Science** or **Copy to this PC** puts one document in the matching folder on the other side (or **Copy all** for a unit, after you confirm). A copy never replaces a file that's already there, it's checked byte for byte afterwards, and nothing is deleted or moved on either side.
- **Hidden document ID.** Word, PowerPoint and Excel files File Butler files get a small ID in their custom properties, so they're recognised after being renamed, emailed or edited at home. PDFs are never changed. Switch it off in **Settings → General → Versions**.

## Bringing in your existing files (0.2.2)

Click **Find & import files…** at the top of the sidebar.

1. Tick the places to look: **Downloads**, your **flash drive** (plug it in first), **Google Drive** (needs Google Drive for Desktop), or **Choose another folder…**.
2. Review what it found:
   - **Ready to file:** recognised; you see the new name and folder.
   - **Needs you:** copied into the library and put in the **Inbox** to identify.
   - **Exact copies / Older versions:** the repeated downloads. Only one copy (the newest) comes in.
   - **Already in library:** skipped.
3. Click **Import**. Leave *move the leftover Downloads copies to the Recycle Bin* ticked to tidy Downloads. You can restore anything from the Recycle Bin.

For an old flash drive you'd rather bring in exactly as it is, choose **Keep my folders as they are** and name the library folder to copy into.

## Automatic intake (0.2)

1. **Settings → Watched folders → Watch Downloads** (or add an AI output folder). For a folder where files are usually for one course, set *Files here are usually for*.
2. Download as normal. When a file has finished downloading, File Butler:
   - files it straight into the library with its WorkWork name if it's sure, or
   - puts it in the **Inbox** with the reason, leaving the file where it is.
3. In the Inbox: **File as suggested**, **Choose…** (pick the course, unit, section and type, and see the exact name and folder before filing), or **Leave it**.

It never guesses between courses, never files a code that isn't in the course decisions, never overwrites a file it can't identify as an earlier version (and keeps that version first), and exact repeat downloads go to a hidden quarantine (recoverable) instead of becoming a second copy.

In a **Personal** profile, nothing is classified for you. Choose a folder in the Inbox and tick *Always file .xyz files from this folder here* to make a rule.

## Not yet (and it says so in the app)

Side-by-side compare of two versions (with previews, Phase 5), the rules editor, previews of Word/PowerPoint and search (Phase 5).

## Safety

- File Butler never deletes anything permanently. Removing goes to the Windows Recycle Bin, where you can restore it.
- A rename that would overwrite another file is refused, including names that differ only by capital letters.
- Names Windows can't store (`: / \ * ? " < > |`, reserved names such as `CON`) are refused.
- File Butler only looks inside your profile's library folder.

## Drag and drop (0.2.1)

- **Move:** drag files or folders onto a folder in the list, the grid, the sidebar tree or the breadcrumb. The toast offers **Undo**. Hold the item over a closed sidebar folder to open it. Press **Esc** to cancel a drag.
- **Copy in from Explorer:** drag files or folders from Explorer onto a folder (or anywhere in the open folder). The originals stay where they were.
- **File from the Inbox:** drag an Inbox card onto a sidebar folder.
- Nothing is ever overwritten. A name that's taken becomes "name (2)".

## Keyboard

| Key | Action |
|---|---|
| Ctrl+K | Search units, folders and files |
| Ctrl+B | Collapse or expand the sidebar |
| ↑ ↓ (← → in thumbnails) | Move selection |
| Enter | Open |
| Backspace | Up one folder |
| F2 | Rename |
| Delete | Move to Recycle Bin (asks first) |
| Ctrl+A / Esc | Select all / clear selection |

## Where things are stored

- Settings and profile databases: `%APPDATA%\org.shull.filebutler\` (`app.db`, `profiles\profile-*.db`).
- Your library: the folder you chose for each profile. The default is `Documents\Shull File Butler\Teaching` (or `\Personal`).
- Don't copy the databases between computers. Moving work between home and school is handled by backup and restore in a later version (ADR-0005).
