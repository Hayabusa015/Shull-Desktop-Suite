# Turning on automatic updates (one time, about 10 minutes)

This is a one-time setup on github.com. Afterwards, every release Claude tags reaches the File Butler on your PC by itself. You'll see "Update available", click **Update now**, and that's it. Background: ADR-0020.

You'll need two things Claude sent you in chat: `file-butler-updater.key` and `password.txt`. **First, save both in your password manager** (e.g. a secure note called "File Butler update key"). If they're lost, installed copies can't update themselves any more, and you'd have to reinstall by hand once.

## 1. Create the public releases repository
1. github.com → **+** (top right) → **New repository**.
2. Owner **Hayabusa015**. Name: `shull-file-butler-releases` (exactly this).
3. **Public**. Tick **Add a README file**.
4. **Create repository**.

It will only ever hold installers. Your code stays in the private repository.

## 2. Create a token that can publish to it (and nothing else)
1. github.com → your picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Name: `File Butler releases`. Expiration: **1 year** (put a reminder in your calendar).
3. Resource owner: **Hayabusa015**. Repository access: **Only select repositories** → `shull-file-butler-releases`.
4. Permissions → Repository permissions → **Contents: Read and write**. Leave everything else at No access.
5. **Generate token** and copy it. You'll paste it in the next step; GitHub won't show it again.

## 3. Add three secrets to Shull-Desktop-Suite
github.com/Hayabusa015/Shull-Desktop-Suite → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**, three times:

| Name (exactly) | Value |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | The whole contents of `file-butler-updater.key` (open it in Notepad, select all, copy). |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The contents of `password.txt`. |
| `RELEASES_TOKEN` | The token from step 2. |

## 4. Tell Claude
Say "updates are set up". Claude then tags the release. The Windows build signs it, publishes it to the releases repository, and checks that `latest.json` reads back correctly. From then on:

- File Butler checks once a day (Settings › Updates; you can turn it off).
- When there's a new version, you get a notification and an **Update available** chip in the status bar.
- **Update now** downloads it and checks the signature. It installs in a small progress window, with no administrator prompt, and File Butler opens again.

## If something's wrong
- **"Couldn't reach the update server"**: no internet, or school filtering blocks github.com. Updating by hand still works: download the installer from the releases repository and run it.
- **"No update has been published yet"**: normal until the first release is published.
- **The token expired**: tag builds show a warning and don't publish. Make a new token (step 2) and replace `RELEASES_TOKEN`.
