# Shull File Butler 0.7.5

Includes everything in 0.7.4. This release turns on automatic updates.

## New
- **Updates arrive by themselves from now on.** File Butler checks once a day for a newer version (Settings › Updates; you can turn it off). When there is one, you get a notification and an **Update available** chip. **Update now** downloads it, checks its signature and installs it in a small progress window, with no administrator prompt.
- **A new update key.** Updates are signed with a key made on your own PC. File Butler installs only updates signed with it.
- **Renaming after unit renumbering is safer.** A rename that was interrupted (File Butler closed, or one file couldn't be moved) is kept and can be finished or undone later, Undo included. An old rename request can't swap files back after the rename is done.
- **Follows a section that moved on its own.** When a section moves within its unit in WorkWork (for example on Content Factory's curriculum board), the renumber banner now offers to rename its folder and files too, with Undo. A section that moved to another unit is listed as Left as is, with the reason, and nothing is touched.
- **PC and Drive check.** A new page in the sidebar of a teaching library lists, by course and unit, the documents that are on this PC but not in SHULL Science in Drive, or the other way round, plus different versions and documents in another folder. It only reads folder lists and never opens a file. **Copy to SHULL Science** and **Copy to this PC** copy one document, or a unit's after you confirm, into the matching folder. A copy never replaces a file that's already there, and nothing is deleted or moved.

## Install
Install this version by hand, once, on each PC: run the installer over the old one. Your files, settings and history are kept. Versions before 0.7.5 can't check the new key, which is why this one is manual. Every version after it comes through **Update now**.
