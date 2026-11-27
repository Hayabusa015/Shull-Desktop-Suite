# ADR-0017: Phase 4 backup: how ADR-0005 was implemented

**Status:** Accepted, 2026-11-27. File Butler 0.4.0.

## Crates
- `drive-provider`: the `BackupProvider` interface, the manifest format, destination rules, and **Provider A** (a Google Drive for Desktop folder). No network code. It is now in the no-network list of acceptance test 18.
- `drive-api`: **Provider B** (Drive API v3), the only crate allowed to make HTTP requests. Its tests pin the hosts (Google's only) and the `drive.file` scope.
- `ingest::backup`: the queue, verification states, manifests, refresh, restore and rebuild. It drives any provider through the trait.

## One destination per profile
- Choosing a destination replaces the previous one. Its jobs, mappings and manifest records are forgotten; nothing remote is deleted.
- A Drive folder is claimed with `.butler-destination.json`; another profile can't claim it.
- Refused destinations:
  - anything named `SHULL Science`
  - a folder that overlaps the library
  - a folder that overlaps a watched folder (File Butler would file its own backups)
- Watched folders likewise refuse to overlap the backup folder.

## Layout
- **Drive for Desktop:** `<My Drive>/Shull File Butler/<profile>/files/<library path>` plus `.butler/manifest/<resource>.json`.
- **Drive API:** `My Drive/Shull File Butler/<profile>/<library folders>/<file>` plus `.butler-manifest/<resource>.json`.
  - Each file carries `appProperties` `butlerResourceId`, `butlerFileId`, `butlerRevisionId`, `butlerVariant` and `butlerProfile`.
  - A move in the library moves the Drive file (`addParents`/`removeParents`) and keeps its id.
- Only current revisions are mirrored. Earlier versions stay in the local version store. The manifest records every revision's hash and lineage, so history can be rebuilt; it can't be re-downloaded from the backup.

## Queue
- **Planning.** Every current revision of a non-archived resource gets one job per destination: `UNIQUE(revision_id, destination_id)`, so planning is idempotent. A waiting job for an older revision becomes `superseded`.
- **When a job runs**, the file must still be at its path with the revision's hash. Otherwise it's superseded: the library sweep records the edit, and the new revision gets its own job.
- **Outcomes.**
  - Confirmed: `verified`.
  - Written to a sync folder: `written`.
  - Offline or rate-limited: deferred, and the run stops.
  - Sign-in needed: every waiting job is `paused`.
  - Other errors: exponential backoff (30 s doubling, capped at 6 h).
  - After 8 attempts: `failed`.
- The UI counts a file as backed up only when the destination holds its **current** revision.
- **Manifests** are rewritten only when their content changes. The fingerprint excludes the write time.

## Provider B details
- **Sign-in.** PKCE (S256), loopback redirect on `127.0.0.1:<random>`, state check.
  - The refresh token goes in Windows Credential Manager (memory only on non-Windows development builds).
  - A 401 refreshes the access token once; a refused refresh is `AuthRequired`.
- **Sign-in client.** A "Desktop app" client is needed: entered in Settings, or built in with `SHULL_GOOGLE_CLIENT_ID`/`SHULL_GOOGLE_CLIENT_SECRET` at compile time. None is hard-coded in the repository.
- **Before any upload**, the file is looked up by `butlerRevisionId` with a matching md5. A finished upload whose response was lost is therefore never sent twice (AT9).
- **With no mapping** (a rebuilt database), it is looked up by `butlerFileId`, so the existing Drive file is reused rather than duplicated (AT8).
- **Uploads.** Files of 5 MB and more use resumable uploads with 2 MiB chunks. The session is saved through a callback before the first byte. A retry asks the session for its offset; an expired session starts a new one.
- **Verified** means `md5Checksum` equals the local MD5. The MD5 is computed lazily and stored on the revision.

## Refresh and rebuild
- **Refresh** is explicit. It needs the backup's chain to contain the local head (a fast-forward).
  - Intermediate revisions from the other computer are recorded as history.
  - The head keeps its revision id, so both computers' chains match.
  - Bytes are verified against the manifest before replacing; the local version is stored first.
  - A diverged file (edited on both) is refused, with the reason.
- **Rebuild** inserts the manifests' rows with their original ids (AT15).
  - It reuses version-store copies that survived and verify by hash.
  - It recreates remote mappings as `unverified`.
  - The app then restores files missing from the library and sweeps.

## Workers
- **Each profile with a destination** gets a backup worker thread with its own database connection. It is opened only in `state.rs`, and the isolation test allows three call sites.
  - Each cycle: sweep, then run batches of 25 until the queue is empty or the provider says stop.
  - It wakes every 2 minutes or when poked (**Back up now**).
- **Two connections can sweep** (the intake engine and the backup worker). Recording an in-place edit therefore takes `BEGIN IMMEDIATE` and re-checks the head inside the lock, so an edit is recorded exactly once.

## Deferred
- A rename of a whole folder in the library is mirrored file by file as each file's next backup runs.
- Drive's own revision history isn't used: File Butler's version store is the history.
- The tray-menu backup status arrives with notifications (Phase 5).
