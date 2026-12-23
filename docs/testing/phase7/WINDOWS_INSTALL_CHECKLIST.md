# First install on a Windows PC: checklist

Use this the first time File Butler goes onto a real computer (the work PC). It also serves as the manual record for acceptance test 17. Each step says what you should see. If something doesn't match, stop at that step and follow "If something goes wrong" at the end.

Time needed: about 15 minutes, plus however long Find & Import takes on your files.

## Before you start

| Check | Why |
|---|---|
| You can sign in to Windows normally (no administrator needed) | File Butler installs for your account only. |
| Google Drive for Desktop is installed and signed in (a **G:** drive, or "Google Drive" in File Explorer) | Backup uses it. It's optional at first: you can set up backup later. |
| Word files you care about are closed | Nothing will be moved during setup, but it keeps the first scan quiet. |

## 1. Install

| Step | You should see |
|---|---|
| Download `Shull File Butler_0.6.0_x64-setup.exe` from the release page. | A file of roughly 6–10 MB in Downloads. |
| Optional: check the download. In PowerShell, run `Get-FileHash "$env:USERPROFILE\Downloads\Shull File Butler_0.6.0_x64-setup.exe"`. | The same SHA-256 as the `.sha256` file on the release page. |
| Double-click the installer. | **Unsigned build:** Windows SmartScreen says "Windows protected your PC". Click **More info → Run anyway**. That is expected until code signing is bought (ADR-0019). |
| | No administrator prompt. If one appears, click **No** and write down what it said: File Butler should never need it. |
| Finish the installer. | File Butler opens. There's a Start menu entry, "Shull File Butler". |

If school policy blocks the installer outright, File Butler won't try to get around it. Write down the message and stop there.

## 2. Setup assistant (first run)

| Step | You should see |
|---|---|
| **Library.** Accept the suggested folder (`Documents\Shull File Butler\Teaching`) or choose your own, then **Create my library**. | The next step opens. |
| **Downloads.** Leave "Watch Downloads" on, then **Next**. | The next step opens. |
| **Backup.** If Google Drive for Desktop was found, its folder is listed. Choose it, then **Back up here**. | It never offers `SHULL Science`. Backups go to `My Drive\Shull File Butler\Teaching`. |
| **Your files.** Leave "Open Find & Import when setup is done" on. | — |
| **Finish.** Leave "Start File Butler when I sign in" and notifications on, then **Finish**. | If school policy refuses start-up registration, you'll see a message and everything else still finishes. |

## 3. Bring in your existing files

| Step | You should see |
|---|---|
| In Find & Import, tick Downloads, plus any other folders where teaching files live (Desktop, a flash drive). | — |
| Scan. | A count of files found. Cloud-only Google Drive files are **skipped and counted**, not downloaded. |
| Review the plan. | Repeated downloads (`Lab (1).docx`, `Lab (2).docx`) collapse to the newest. Every file shows where it will go and its new name. |
| Import. | Files are **copied** into the library. The originals stay where they were. |

## 4. Everyday checks (five minutes)

| Try this | You should see |
|---|---|
| Download any teaching file whose name has a code, e.g. `2.3 Practice Set.docx`. | Within a few seconds it moves into the right unit folder with its WorkWork name, and the **Activity** tab lists it. (Filed-file notifications are off by default; you can turn them on in Settings.) |
| Download a file with a meaningless name, e.g. `document (3).docx`, that has a WorkWork heading inside. | It's identified from its heading. Because the evidence is weaker, it waits in the **Inbox** with a suggestion, and Windows shows "A file needs a decision" if File Butler's window isn't in front. |
| Scan a handout on the copier to email or a folder, and save the PDF into Downloads. | It waits in the **Inbox** with a suggestion from its printed heading ("Read from a scan: check the suggestion before filing"). |
| In the Inbox, accept a suggestion. Then file a file it couldn't identify by **choosing a folder yourself**, and do the same for a second, similar file (same type, similar name). | Each is filed. After the second, File Butler offers to make a rule for files like these. |
| Press **Ctrl+K** and type a word that appears *inside* a document. | The document is found, with the word highlighted. |
| Open a filed Word document, change it, save and close it. Open its **History**. | The earlier version is listed and can be restored. |
| Look at the **Backup** tab. | Files move from queued to verified. In File Explorer, `My Drive\Shull File Butler\Teaching` fills up. |
| Settings › Updates › **Check for updates**. | "File Butler is up to date". (Fenix updates it by itself when it opens; this is the way by hand.) If it says it couldn't reach the server, school filtering may block github.com: note it in the table. |
| Close the window with the X. | File Butler keeps running in the system tray (by the clock). |
| Restart the PC and sign in. | File Butler starts in the tray on its own (if start-up registration was allowed). |

## 5. Record the result

Settings › Help › **Save diagnostics report**. It saves a text file to the Desktop. It holds file names, counts and errors only: no document contents and no passwords. Keep it as the record of this install, or send it along if anything was off.

| Item | Result |
|---|---|
| Date and PC | |
| Windows version (Settings › System › About) | |
| SmartScreen warning shown? | |
| Any administrator prompt? (should be no) | |
| Setup assistant finished? | |
| Start with Windows allowed by policy? | |
| Files imported / skipped as cloud-only | |
| Download filed automatically? | |
| Backup verified in Drive? | |
| Update check reached the server? | |
| Copier scan suggested correctly? | |
| Anything unexpected | |

## If something goes wrong

1. Don't delete anything. File Butler never permanently deletes. Replaced versions are in History, and removed files are in the Recycle Bin.
2. Settings › Help › **Save diagnostics report**, and keep the file.
3. If File Butler won't open at all, the start-up log is at `%TEMP%\shull-file-butler-startup.log`. Paste that address into the File Explorer address bar.
4. To uninstall: Windows Settings › Apps › Installed apps › Shull File Butler › Uninstall. Your library folder and your files are left exactly where they are.
