# Shull File Butler 0.4.0: Google Drive backup (Phase 4)

## New
- **Backup to Google Drive**, in File Butler's own `Shull File Butler/<profile>` folder. It never goes into `SHULL Science`.
  - **Google Drive for Desktop:** choose your Drive folder, and Drive uploads what File Butler copies there.
  - **Google Drive (sign in):** File Butler uploads to Google itself and checks every file against Google's checksum. It asks only for access to files it creates.
- **Honest states everywhere:**
  - the status bar, the sidebar's Sync & Backup card, the Backup check in the top bar
  - a **Backup** column in the file list, and a pill in the details panel
  - *In Drive folder* (Drive for Desktop) and *Backed up* (verified) are never mixed up.
- **Backup screen:**
  - counts of what's verified, waiting and needing attention
  - **Back up now** and **Check backups**
  - **Check for newer versions** from another computer, with **Refresh**
  - **Rebuild from backup** after losing File Butler's records
  - **Stop backing up**
- **Works offline:** backups wait for the connection and continue. Interrupted uploads resume where they stopped, and an upload is never sent twice.
- **Settings → Backup: Google sign-in:** enter a Google Cloud sign-in client, if this copy doesn't have one built in.

## Safety
- Local files stay the real copies. Nothing is downloaded over them unless you choose Refresh, Restore or Rebuild, and the version that was here is kept first.
- The sign-in token is kept in Windows Credential Manager, never in files or logs.
- Stopping backup deletes nothing in Google Drive.

## Upgrade
The database upgrades itself to schema v4. Backup is off until you choose a destination.
