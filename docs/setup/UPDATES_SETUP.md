# Turning on automatic updates (one time, about 15 minutes)

This is a one-time setup, done by you on your PC and on github.com. Nothing here is ever pasted into a chat with Claude. Afterwards, every File Butler version that's merged reaches File Butler on your PC by itself: you see "Update available", click **Update now**, and that's it. Background: ADR-0020.

Content Factory needs none of this. It's an artifact, so it updates when Claude republishes it (`docs/setup/CONTENT_FACTORY_UPDATES.md`).

## 1. Make the update key on your PC
The key signs every update, and File Butler installs only updates signed with it. You make it yourself, so it never leaves your PC except as a GitHub secret.

1. Open **PowerShell** (Start → type PowerShell → Enter).
2. Paste this line and press Enter:

   ```
   npx --yes @tauri-apps/cli@2.12.3 signer generate --ci -w "$env:USERPROFILE\Documents\Shull Keys\file-butler-updater.key"
   ```

   If it says `npx` isn't recognized, install Node.js LTS from nodejs.org, open a new PowerShell window and try again.
3. It warns that the key has no password. That's expected (ADR-0020: the key sits behind your Windows sign-in, and the GitHub secret is what protects updates).
4. Open the folder **Documents › Shull Keys**. It now holds two files:
   - `file-butler-updater.key`: the **private** key. This one goes into GitHub in step 4, and nowhere else.
   - `file-butler-updater.key.pub`: the public key. You don't need to do anything with it.
5. Copy `file-butler-updater.key` somewhere safe as a backup, such as a USB stick. If the key is lost, installed copies can't update themselves any more, and you'd reinstall by hand once with a new key.

If you still have the older `file-butler-updater.key` that came through a chat in November, delete it. It's replaced by this one.

## 2. The public releases repository
Go to github.com/Hayabusa015/shull-file-butler-releases.

- If it opens, it already exists. Go to step 3.
- If GitHub says the page isn't found, create it: **+** (top right) → **New repository**, owner **Hayabusa015**, name `shull-file-butler-releases` (exactly this), **Public**, tick **Add a README file**, then **Create repository**.

It only ever holds installers and their signatures. Your code stays in the private repository.

## 3. Create a token that can publish there (and nothing else)
1. github.com → your picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Name: `File Butler releases`. Expiration: **1 year** (put a reminder in your calendar).
3. Resource owner: **Hayabusa015**. Repository access: **Only select repositories** → `shull-file-butler-releases`.
4. Permissions → Repository permissions → **Contents: Read and write**. Leave everything else at No access.
5. **Generate token** and copy it. You'll paste it in the next step; GitHub won't show it again.

## 4. Add two secrets to Shull-Desktop-Suite
github.com/Hayabusa015/Shull-Desktop-Suite → **Settings** → **Secrets and variables** → **Actions**. For each row: **New repository secret** (or the pencil, if a secret with that name is already there).

| Name (exactly) | Value |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | The whole contents of `file-butler-updater.key` (right-click it → Open with → Notepad, then Ctrl+A, Ctrl+C). Not the `.pub` file. |
| `RELEASES_TOKEN` | The token from step 3. |

Then close Notepad without saving anything.

## 5. Tell Claude
Say "updates are set up". You don't send Claude any key or token. Claude then:

1. reads the new key's **public** half from the next Windows build (the build shows it as a notice when it doesn't match the app yet; the private key is never printed)
2. puts it into File Butler and bumps the version
3. merges once you say yes. Merging a version bump releases it: the Windows build signs it, checks the signature against the key inside the app, publishes it, then downloads it again and checks what your PC will get.

**One last manual install.** The copies on your PCs were built before this key existed, so they can't check its signature. Install that first new version by hand, once, on each PC. Every version after it arrives through **Update now**.

From then on:
- File Butler checks once a day (Settings › Updates; you can turn it off).
- When there's a new version, you get a notification and an **Update available** chip in the status bar.
- **Update now** downloads it and checks the signature. It installs in a small progress window, with no administrator prompt, and File Butler opens again.

## If something's wrong
- **"Couldn't reach the update server"**: no internet, or school filtering blocks github.com. Updating by hand still works: download the installer from the releases repository and run it.
- **"No update has been published yet"**: normal until the first release is published.
- **The token expired**: release builds show a warning and don't publish. Make a new token (step 3) and replace `RELEASES_TOKEN`.
- **The key was replaced** (a new `TAURI_SIGNING_PRIVATE_KEY`): builds stop signing until the app carries the new public key, and that version is one more manual install.
