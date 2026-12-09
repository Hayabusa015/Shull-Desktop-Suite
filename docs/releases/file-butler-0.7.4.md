# Shull File Butler 0.7.4

Includes everything in 0.7.2. There was no separate 0.7.3 release, so its changes are listed here too.

## New
- **Follows unit renumbering in WorkWork.** When WorkWork moves a unit to a new number, File Butler notices the next time it loads the rules and shows a banner. Open it to see every folder and file it would rename, for example Chemistry "Unit 07 - The Mole" to "Unit 08 - The Mole & Chemical Quantities" and "C7.1 Practice Set" to "C8.1 Practice Set". Choose **Rename**, **Leave as is** or **Not now**.
  - Nothing is renamed until you choose Rename.
  - Rows File Butler isn't sure about are shown as "Left as is", and rows whose new name is already taken are shown as "Name taken". Neither kind is renamed.
  - After renaming, **Undo** puts the names back.
- **Chemistry Units 7 and 8 swapped.** The built-in rules now match WorkWork: Unit 7 is Chemical Reactions and Unit 8 is The Mole & Chemical Quantities.
- **Midterm and final exams are filed** (from 0.7.3). Exam jobs from Content Factory go to `[Course]/Exams/<school year> Midterm` or `Final`, on the PC and in SHULL Science. The student copy, the key and the PDF go in the same folder. The Exams and year folders are created the first time and reused after that.
  - Before filing, File Butler checks that the exam's units exist in the course's decisions, that every section belongs to one of them, and that the name matches the exam.
  - A loose exam file with no school year in its name goes to the Inbox.

## Safety
Renaming only happens when you choose Rename in the banner, and Undo reverses it. Files are renamed in place: nothing is moved to another folder or deleted.

## Install
Install is manual: run the new installer over the old one. There is no automatic update yet.
