# ADR-0020: In-app updates

**Status:** Accepted, 2026-11-28 (Matt chose option A). File Butler 0.6.0.

## Decision
File Butler checks for and installs its own updates. It uses the Tauri updater (`tauri-plugin-updater` 2.14.1), signed updates, and a public, installers-only repository.

## How it works
- **Where updates come from:** `https://github.com/Hayabusa015/shull-file-butler-releases/releases/latest/download/latest.json`. This repository is public and holds only installers, their signatures and `latest.json`. The source repository stays private: an app can't read a private repository without a credential built in, and none is.
- **What is sent:** an ordinary HTTPS request for that file. It contains no file names, library contents or account details. GitHub sees the request the way any web server would.
- **When:** 90 seconds after start, then about once a day, while *Settings › Updates › Check for updates once a day* is on (the default). There's also a **Check for updates** button.
- **Nothing installs on its own.** A found update is announced once: a Windows notification, a status-bar chip and the Settings card with its release notes. It downloads only on **Update now**. The NSIS installer then runs in passive mode (a progress window, no questions, per-user, no administrator rights) and File Butler restarts. If a file operation is interrupted, its journal finishes it on the next start, as after any shutdown.
- **Trust:**
  - The installer must carry a minisign signature from the File Butler update key. The public half is in `tauri.conf.json`; the private half exists only as a repository secret and in Matt's own copy.
  - `requireSignedVersion` is on, so the signature must be bound to the exact version `latest.json` announces. A tampered manifest can't pair a new version number with an old installer.
  - HTTPS only. Downgrades are refused.
  - Tests in `src-tauri/src/updates.rs` run the real updater against a local server with a test-only key: valid, tampered, mismatched version, older version, nothing published.
- **Releasing:** pushing a tag `file-butler-vX.Y.Z` makes `windows.yml` do three things:
  - build and test, then sign the installer for that version (it fails if the signature doesn't carry the version)
  - make the private draft release, as before
  - publish the installer, `.sig`, `.sha256` and `latest.json` to the releases repository, then read `latest.json` back to confirm what installed copies will see

  The tag must match the app version.
- **Secrets** on Shull-Desktop-Suite:
  - `TAURI_SIGNING_PRIVATE_KEY`, the update key. It has no password (Matt's choice, 2026-11-28): the copy outside GitHub sits behind his Windows sign-in, and the secret is what protects updates.
  - `RELEASES_TOKEN`, a fine-grained token with *Contents: read and write* on the releases repository only

  Without them, builds and tags still work; the update simply isn't signed or published. A workflow warning says so.

## Consequences
- **Network allow-list (ADR-0007, acceptance test 18):**
  - The core crates still can't reach any network client (`no_network.rs`).
  - `drive-api` still talks only to Google.
  - The app shell may now make exactly one other request, to the URL above (`updates_come_only_from_the_signed_releases_repository`).
  - Turning the setting off stops the daily check.
- **If the update key is lost,** installed copies can't be updated automatically. A new key means one manual reinstall. Keep a copy of the key file somewhere safe.
- The release token expires (one year recommended). When it does, tag builds warn and don't publish, and installed copies keep working.

## Amendment, 2026-12-11: turning it on
Updates were built in 0.6.0 but never switched on: the key, the token and the releases repository were never set up, so every version was installed by hand. Matt asked for automatic updates on 2026-12-11. Changes:

- **A new key, made on Matt's PC.** The November key's private half passed through a chat, so it is replaced, not reused. Matt makes the key pair himself with `tauri signer generate` (`docs/setup/UPDATES_SETUP.md`) and adds the private half as the `TAURI_SIGNING_PRIVATE_KEY` secret. Nobody pastes a key or token into a chat. Installed copies trust the old public key, so the first version with the new one is installed by hand once.
- **The key is checked before signing.** `scripts/updater-key.mjs` derives the public half of the secret and compares it with `tauri.conf.json` (`matches-app`). On a mismatch the build doesn't sign or publish, and shows the public half as a notice on the run, so a session can commit it without anyone copying it. The private key is never printed.
- **Every signature is verified with the app's own key** (`verify`): after signing, and again after publishing, on the installer and `latest.json` downloaded from the releases repository, exactly as installed copies get them. Tests: `scripts/updater-key.test.mjs`, with keys made by the real Tauri CLI and the Rust updater fixture.
- **Merging a version bump releases it.** A push to main whose app version is newer than the published `latest.json`, with release notes, releases without a tag. A tag or a manual run with `release` ticked still works; a manual run publishes only from main.
- **Re-runs replace instead of stopping.** A re-run replaces the installer in a draft release that is still a draft, and the files of an existing release in the releases repository.
- **Content Factory** is an artifact, so publishing a new artifact version is its update. `apps/content-factory/scripts/release.mjs` makes every publish the same: main only, the map complete, a stamped build shown in the status bar (`docs/setup/CONTENT_FACTORY_UPDATES.md`).

## Amendment, 2026-12-23: Fenix updates as one, by itself
Matt: "I just want to entire application to update automatically as one. Also check work work on startup." This replaces "Nothing installs on its own" above. From File Butler 0.9.1:

- **The window brings File Butler along.** The Claude app already keeps the window up to date. Every published window now names the released File Butler that belongs to it (`BUILD.engine`: version, address, SHA-256, size). At every start `apps/content-factory/src/files/update.mjs` compares, and when the one on the computer is older it fetches the installer, runs it silently and waits until the new File Butler answers.
- **Trust.** `release.mjs` stamps an installer only when it is the published one of the version in `tauri.conf.json` and its signature matches the app's key. On the computer the installer runs only if its SHA-256 is the stamped one, so what runs is what was signed. HTTPS only; nothing older is ever installed; nothing is installed on a computer without File Butler unless asked.
- **When it goes wrong.** Offline, or the wrong bytes: nothing is run, the old one goes on, and the next start tries again. An installer that gives up: the old one is started again, the opening check says so, and it isn't tried again by itself for 20 hours. Closing the window in the middle doesn't stop the installer, because Windows started it, not the page. A file operation that was interrupted is finished from its journal, as after any shutdown.
- **It works from 0.8.9 too,** because the new window does the work, so no PC needs a last update by hand.
- **File Butler no longer looks for updates or announces them.** The daily check, its setting, the notification and the status-bar chip are gone. *Check for updates* and *Update now* stay in Settings as the way by hand.
- **WorkWork** is pulled at every start, behind the copy that's there. A waiting job starts only once that is done.
- **Proof.** `scripts/update-smoke.mjs` does it for real on Windows, from each older version: `windows.yml` with every new build, `update.yml` with the released installers.
- **Order.** Release File Butler first, then publish the window. `release.mjs` refuses the other way round.
