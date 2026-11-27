# Shull File Butler 0.2.0: Phase 2, automatic intake

## New
- **Watched folders.** Watch Downloads and AI output folders. A folder belongs to one profile only, and libraries and system folders can't be watched. File Butler waits until a download is finished (the file is unchanged for a full interval and no program is still writing it). It ignores temporary downloads, Office lock files and system clutter.
- **Automatic filing for teaching files** when the evidence is clear. File Butler reads the WorkWork name and works out the course from the short title, a code unique to one course, a legacy prefix, Office properties or the folder's course hint. It renames the file to its WorkWork name and files it where WorkWork's Drive rules say: layout test, new and legacy layouts, unit folders created on demand.
- **Inbox** for everything else. Each item shows the reason and the evidence, with **File as suggested**, **Choose…** (pick course, unit, section, type, version and answer key, with a live preview of the name and folder) or **Leave it**. Files stay where they arrived until you decide.
- **Exact duplicates** go to a hidden, recoverable quarantine instead of creating a second copy.
- **Safe moves.** Every move is journaled before it happens, verified by SHA-256, never overwrites, and only releases the original (to the Recycle Bin) after the copy is confirmed. Interrupted moves are finished or undone at the next start.
- **Personal profile rules.** "Always file .gcode files from Downloads here", created from an Inbox decision.
- Dashboard and rail show what's waiting. Settings has watched folders, confidence thresholds and your rules.

## Behaviour to know
- A bare code shared by several courses (`2.3 Lab.pdf`) asks the first time. Give an AI-output folder a course hint to avoid that.
- Codes WorkWork's curriculum reader doesn't place (Chemistry U1, U3, U6, U7 today) always go to the Inbox.
- New `Unit ##` and `Section ##.#` folders use the titles from `DECISIONS.md` (ADR-0012 §5, open for review).
- No AI and no network are used for any of this.

## Upgrading from 0.1.0
The profile database migrates automatically to schema v2. Nothing else changes.
