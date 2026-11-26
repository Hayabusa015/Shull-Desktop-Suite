# ADR-0005: Backup providers, destination ownership and Drive API rules

**Status:** Accepted · 2026-11-26 · Q1 answered: Butler's backup destination is its own Drive folder. It **never** writes into `SHULL Science/`, which stays under WorkWork Librarian governance.

## Interface (`crates/drive-provider`)
```rust
trait BackupProvider {
    fn id(&self) -> ProviderId;
    fn claim_destination(&self, dest: &Destination) -> Result<Claim>;      // exclusive
    fn put(&self, job: &BackupJob, src: &Path) -> Result<PutOutcome>;     // idempotent by (resource_file_id, revision_id)
    fn verify(&self, mapping: &RemoteMapping) -> Result<Verification>;    // Confirmed | LocalOnly | Mismatch | Missing
    fn list_manifest(&self) -> Result<Vec<ManifestEntry>>;                 // for restore / DB-loss recovery
    fn fetch(&self, entry: &ManifestEntry, to: &Path) -> Result<()>;      // restore
}
```

## Single ownership
A destination is claimed by writing `.butler-destination.json` (`{ profileId, providerId, deviceId, claimedAt }`) into it and recording the claim in the DB. A second provider, or a second profile, can't claim a claimed destination. Teaching profiles can only use destinations on an **allow-list** set in that profile. Butler never makes a provider both source and target, so there's no sync loop.

## Provider A: Google Drive for Desktop
- Detects the mirrored or streamed root (registry `HKCU\Software\Google\DriveFS`, the `G:\My Drive` default) or takes a configured path.
- Mirrors organized current files plus `.butler/manifest/` into the destination.
- The destination is on the watcher's **exclusion list**, and Butler ignores events caused by its own writes (the journal records expected paths), so its own writes never trigger new events.
- States: `queued → written-to-sync-folder`. It reports **"Synced to cloud: unverified"** unless Provider B credentials exist and a metadata check confirms the file remotely. It never claims an upload finished when it can't verify one.

## Provider B: Drive API v3
- **Scope: `drive.file` only.** Butler sees only files it created. That's the minimum, and it matches WorkWork's SHULL-CHG-0026 precedent.
- OAuth 2.0 installed-app flow with PKCE and a loopback redirect. The refresh token goes in Windows Credential Manager (`keyring` crate). It's never written to disk, logs or the DB.
- `remote_mapping (resource_file_id → drive_file_id)`. A new revision calls `files.update` with media on the **same ID** (acceptance test 8). Moves use `addParents/removeParents`, which keeps the ID (the WorkWork `config/drive.json` lesson). It never deletes and recreates.
- Uploads over 5 MB use the resumable protocol. The **session URI is persisted in the job row** before the first byte, so after a crash the job asks the session for its offset and continues. A job whose upload finished but whose response was lost is reconciled by `appProperties.butlerRevisionId` lookup before any retry (acceptance test 9, no duplicate uploads).
- Verification compares Drive's `md5Checksum` with a locally computed MD5 (computed alongside SHA-256).
- Retries: exponential backoff with jitter on 429/5xx/network errors. 401 refreshes the token once, then raises an auth-problem notification and pauses the queue. 404 on a mapped ID marks the file `remote-missing` and asks before re-uploading.
- Every file carries `appProperties { butlerResourceId, butlerRevisionId, butlerVariant, butlerProfile }` for recovery.

## Restore, recovery and moving between machines
- The **backup manifest** (`.butler/manifest/<resource-id>.json`: identity, variants, relationships, revision chain hashes, classification) travels with every backup. Losing the local DB is recovered by rebuilding from the manifest plus `appProperties` (acceptance test 15). A live SQLite file is never copied between computers.
- **Before editing on a second computer**: on startup and on file open, Butler compares the local head with the manifest head. If the backup is ahead, it shows "A newer revision exists from <device> at <time>. Refresh?" A refresh fetches and registers it as a fast-forward.
- No unrestricted two-way sync. Pulls are always explicit (refresh or restore).
