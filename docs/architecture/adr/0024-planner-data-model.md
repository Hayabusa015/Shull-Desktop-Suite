# ADR-0024: The lesson planner's data model and where it is kept

**Status:** Accepted · Matt approved the storage choice on 2026-12-05 ("approve 0024"); the artifact declares `db` and `user` as of that day. Proposed the same day (playbook D1). It applies the decisions Matt already made in plan §2, §3 and §10: plans synced with his Claude account, open in a plain browser, units and sections read live from `DECISIONS.md`, no student data. What needs his yes is the storage choice in Part 2, because D2 turns it on in the artifact.
**Code:** `apps/content-factory/src/planner.mjs` (the model, pure functions), `src/plannerstore.mjs` (storage). Tests: `test/planner.test.mjs`, `test/plannerstore.test.mjs`.

## Part 1: The model

### School year
One document per year, for example `2026-2027`:

| Field | Meaning |
|---|---|
| `start`, `end` | First and last teaching day (`YYYY-MM-DD`) |
| `weekdays` | Teaching weekdays, 1 = Monday (default Monday–Friday) |
| `daysOff` | `{from, to, label}`: one day or a break |
| `shortDays` | `{date, label, minutes?}`: class still meets (early release, assemblies) |
| `classes` | `{id, name, course, meets, templateId}`: a course taught to a period; `meets` is its weekdays |
| `templates` | Lesson templates: `{id, name, fields: [{id, label, kind, locked?}]}` |

Each year is kept whole and stays readable after it ends.

### Lesson card
One document per lesson: `{id, classId, date | null, order, status, section, fields, standards, resources, fromLesson?, createdAt, updatedAt}`.
- **`section`** is a reference, `{course, unit, code}`, chosen from the course tree read live from `DECISIONS.md`. It is never a copy of the curriculum. A reference that stops matching (after a curriculum edit) is reported on the card and never repaired by guessing.
- **`standards`** holds codes chosen from what WorkWork lists, never typed in or invented.
- **`resources`** holds File Butler library resource IDs. Titles and paths are read from the library index when shown, never stored twice.
- **`fields`** holds the template's text and agenda fields, keyed by the field's ID.
- **`status`** is `planned`, `taught` or `skipped`.
- **`date: null`** means unscheduled: a lesson that was pushed past the last day, or rolled over into a year without room for it.

### Templates
The starting template follows plan §10: objective, standards, unit and section, warm-up, agenda, materials and resources, assessment, homework, differentiation, notes.
- Matt can add, rename, reorder and remove fields.
- A field's ID is made from its first name and never changes, so renaming keeps every lesson's text.
- Removing a field hides it but **keeps what lessons hold in it**.
- "Unit and section" can be renamed and moved but not removed, because pacing, coverage and the unit map read it.

### Moving lessons: everything counts class days
- **Bump** moves one lesson, or a class's whole sequence from a date on, forward or back by *class days*. Days off and the days the class doesn't meet are skipped because they're never counted.
- **A cancelled day** (snow day) becomes a day off. Each class's lessons from that day on keep their place in the class's sequence of days, so every class that met that day moves forward one class day, and the others don't move. Taking a day off back pulls them back the same way (`relay`).
- **Taught lessons never move.** A move back before the first day is refused.
- A lesson pushed past the last day becomes **unscheduled**. It is never deleted.

### Roll over
Roll over copies a year's lessons into the next one, following the **order of units and sections, not the old dates** (plan §10).
- A lesson with no section (a review day) travels with the lesson before it.
- Lessons that shared a day stay together.
- Skipped lessons aren't copied.
- The copies are laid onto the new year's class days, one old teaching day per new class day. What doesn't fit is copied unscheduled.
- Copies are new, planned lessons. Each remembers the lesson it came from (`fromLesson`), and the old year is never changed.
- Classes and templates are carried over first (`carryClasses`), with new IDs.

### Versions
Every document carries `v` (now 1). A document from a newer Content Factory is refused with "update Content Factory", never guessed at.

## Part 2: Where it is kept — needs Matt's yes

**The artifact's own database (the `db` capability), in Matt's private space.** It's the only place that meets plan §10: the same plans at home, at work and in a plain browser on a school computer or phone, with nothing to install.

```
data/users/<Matt's id>/planner                                  which year opens first
data/users/<Matt's id>/planner/years/<yearId>                   the year
data/users/<Matt's id>/planner/years/<yearId>/lessons/<lessonId> one lesson
```

- **Private.** `data/users/<id>/` is readable only by that signed-in person. The platform keeps it from the artifact's owner role and from anyone the artifact is shared with. A read-only share link for an admin (D4) is a separate, explicit copy, never this data.
- **One document per lesson.** A save replaces exactly one card, and a move is a date change. A year is about 900 lessons. The store allows 25,000 documents per artifact, so about 25 years fit before old years need compacting into one archive document each. That's later work, and the app warns when the store is full.
- **Never overwrites newer work.** Each save reads the stored copy first. If it changed since this window loaded it (another computer), nothing is written and the card is shown as a conflict for Matt to choose. The store has no transactions, so this check-then-write is the guard; it relies on the millisecond `updatedAt` every change sets.
- **One write at a time**, only when something changed, as the store asks.
- **Nothing is deleted** by the store code. Deleting a lesson will be a shown, confirmed action in D2.
- **No student names or records** in any field (plan §10). The planner never asks for them.
- **What changes in the artifact (D2):** its declaration gains `db` and `user` next to `desktop`. Opening the Planner needs Matt signed in to Claude, which he always is in the desktop app. Signed out, the Planner says so and keeps nothing elsewhere.

**Not chosen:**
- A file in `Documents\Shull` on each PC: no sync, and nothing in a browser.
- File Butler's database: it's per PC, and Content Factory never reads it (ADR-0022).
- Google Drive through File Butler: it would make lesson plans depend on File Butler running and on Drive's upload, for data that's already small and private.

## Consequences
- D2 builds the Planner tab on these functions and this store. D3 (talk to plan) fills `fields` and leaves anything it couldn't tell blank. D4 adds calendar editing, the unit timeline, coverage, the pacing check, PDFs and roll over in the app.
- The review decisions and unit-map progress that are kept on each PC today (C6, C8) can move into the same private space. That's the cross-PC sync left open in the C9 review, and would be a follow-up once Matt approves this ADR.
