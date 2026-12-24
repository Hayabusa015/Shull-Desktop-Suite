# How Fenix updates

Fenix (Content Factory in the repository) updates as one, by itself, when it opens. There is nothing to press.

- **The window** is an artifact installed as a desktop app (ADR-0022), so it has no installer and no updater of its own. Publishing a new version of the artifact is the update: the installed app on each PC moves to it by itself, the next time it's quiet. Nothing to download or click. After a new version the Claude app may ask once more to allow access to the computer; that question is the Claude app's own.
- **File Butler**, the part near the clock, is brought along by the window (`src/files/update.mjs`). Every published window names the released File Butler that belongs to it, with the SHA-256 of its installer. When the window opens and finds an older one, it fetches that installer, checks it byte for byte, runs it without a window and waits until the new File Butler answers. When that can't be done, the one that's there goes on working and the opening check says so.
- **WorkWork** is brought up to date from GitHub at every start too. A waiting job starts only after that. When files changed on that PC are in the way, Fenix names them and waits: **Update Ember** first copies them to `Ember - kept files`, beside the WorkWork folder.

The one thing that has to happen is the publish, and it always goes the same way.

## Publishing (for Claude sessions)
1. Check out **main**, up to date and clean. Content Factory is published from main only. A publish from a branch would replace the files other merged work changed, and the installed app would lose that work.
2. Run `node apps/content-factory/scripts/release.mjs`. It refuses, with the reason, when:
   - the working tree has changes, or HEAD isn't origin/main
   - a file in `publish.json` is missing
   - a published module imports a file that isn't published
   - the title isn't the name on the page
   - the File Butler version in `tauri.conf.json` isn't the released one yet, or its installer isn't signed with the app's key
   Otherwise it stamps the build (version, commit, date, the File Butler that belongs to it) into a copy of `src/core/build-info.mjs` in `target/fenix-release`, copies there any file the publish tool won't take as it is (a link, or a file with more than one hard link, such as `vendor/xterm.css` from `node_modules`), and prints the publish list.
3. Publish exactly that list with the artifact publish tool: the printed `slug` (the one artifact in `publish.json`, never a new one), `title` (the installed app is named after it), `label`, and every `files` entry as `as` plus `path`. When a file was taken out of `publish.json` since the last publish, name its served path under `remove`, so it leaves the app too.
4. The bottom of the installed app's menu then shows **Version** and the commit, which is how Matt can see which version is installed.

When a merged PR changes anything Content Factory serves, publish it after the merge, as part of finishing that work. A daily routine can do the same: run the script on a fresh clone of main and publish when the commit differs from the one in the published `build-info.mjs`.

## What doesn't change
- Data stays where it is: settings, the queue, the Planner and phone jobs live in the app's own storage and the Claude account, not in the published files.
- **File Butler first, then the window.** Merging a File Butler version bump to main releases it (`UPDATES_SETUP.md`). Publish the window after that run has finished: only then can it name the new one.
