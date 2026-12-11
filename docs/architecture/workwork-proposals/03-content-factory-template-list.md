# Draft 03: WorkWork lists which templates Content Factory can make

**Draft from the Shull Desktop Suite, 2026-12-11. Not submitted. No Change ID yet.** Matt chose this on 2026-12-11 ("Lets do … 2 and 3", option 3: WorkWork owns the template list). The Desktop Suite side is built on branch `claude/project-thread-1cc16b` (`apps/content-factory/src/content/templates.mjs`) and works with or without this file.

```
Change ID:        (allocated by the Secretary on submission)
Date:             2026-12-11
Source:           User
Current Rule:     none. Content Factory keeps its own built-in table of template -> type, skill, formats
                  (apps/content-factory/src/content/catalog.mjs, marked PROVISIONAL)
Proposed Rule:    WorkWork keeps templates/content-factory.json (format below); Content Factory reads it live
Supersedes:       nothing
Reason:           Which template makes which document type, with which skill and in which formats, is a
                  curriculum and build fact. It belongs with the templates, NAMING.md and the skills, so a
                  new template (Unit Roadmap, Unit Reading) reaches Content Factory without a suite release.
Affected Agents:  secretary (keeps the file current when a template, type or skill changes)
Affected Skills:  none (the file names skills; it doesn't change them)
Affected Courses: all three
Risk:             low (Content Factory falls back to its built-in table if the file is missing or unusable)
Recommendation:   approve
Decision:
Status:           (PENDING once submitted)
Implemented By:
Verified:
```

## The file

**Path:** `templates/content-factory.json` in the WorkWork repository (beside the template folders and `shull_name.cjs`).

**Format** (`shull.templates/1`, JSON, UTF-8):

```json
{
  "schema": "shull.templates/1",
  "templates": {
    "<family>": {
      "type": "<a Type from standards/NAMING.md §2>",
      "skill": "<a folder in .claude/skills/>",
      "formats": ["docx", "pdf"],
      "split": "each",
      "noKey": false
    }
  }
}
```

| Field | Required | Meaning | Content Factory checks |
|---|---|---|---|
| key (`<family>`) | yes | The template family id, the same id as in `app/public/previews/catalog.json` (`families[].id`) so the gallery shows its preview | lower case, digits and `-` only |
| `type` | yes | The document Type the template makes | must be a Type in `standards/NAMING.md` (the same list `documentName()` accepts) |
| `skill` | yes | The skill that builds it; the prompt points Claude Code at `.claude/skills/<skill>/SKILL.md` | lower case, digits and `-` only |
| `formats` | yes | The files each document leaves | one or more of `docx`, `pdf`, `pptx`, `xlsx` |
| `split` | no | How several sections are made by default: `each` (one document per section) or `combined` (one document covering them all). Default `each` | `each` or `combined` |
| `noKey` | no | `true` when the document never has an answer key (slides, roadmaps). Default `false` | true or false |

An entry that fails a check is left out and Content Factory says why in its Rules tab; the rest are used. If no entry can be used, or the file can't be read, Content Factory uses its built-in table and says so.

**First content.** The six templates Content Factory makes today, so nothing changes on the day the file lands:

```json
{
  "schema": "shull.templates/1",
  "templates": {
    "worksheet":   { "type": "Practice_Set", "skill": "build-document", "formats": ["docx", "pdf"] },
    "notes":       { "type": "Guided_Notes", "skill": "build-document", "formats": ["docx", "pdf"], "split": "combined" },
    "lab":         { "type": "Lab", "skill": "build-lab", "formats": ["pdf"] },
    "practice":    { "type": "Activity", "skill": "build-document", "formats": ["docx", "pdf"] },
    "slide":       { "type": "Slides", "skill": "build-presentation", "formats": ["pptx"], "noKey": true },
    "study-guide": { "type": "Study_Guide", "skill": "build-document", "formats": ["docx", "pdf"] }
  }
}
```

The Secretary should confirm each line against NAMING.md, the template READMEs and the skills before committing, since the suite's table was marked PROVISIONAL.

## Two new templates Matt asked for (2026-12-11)

Matt sent two finished examples from Chemistry Unit 6 to turn into templates: `C Unit 6 Roadmap - Nomenclature.pdf` and `C Unit 6 Reading - Nomenclature 1.pdf`. Both are whole-unit documents. Each needs, in WorkWork:
1. a template folder (`templates/unit-roadmap/`, `templates/unit-reading/`) with a README describing the layout below,
2. a Type in `standards/NAMING.md` if one doesn't exist yet, and the unit-level name form in `shull_name.cjs` (the footers read "U6 Unit Roadmap" and "Unit Reading"),
3. a rendered preview in `app/public/previews/catalog.json` (`scripts/build_template_previews.py`),
4. an entry in `templates/content-factory.json`, for example:

```json
"unit-roadmap": { "type": "<Roadmap type from NAMING.md>", "skill": "build-document", "formats": ["docx", "pdf"], "split": "combined", "noKey": true },
"unit-reading": { "type": "<Reading type from NAMING.md>", "skill": "build-document", "formats": ["docx", "pdf"], "split": "combined" }
```

(`unit-reading` has a key: answers to the four questions and the ten definitions. The skill and formats are a suggestion; the example reading was made with python-docx and LibreOffice.)

### Unit Roadmap (one page, letter, portrait)

What it reads from WorkWork: the course's `DECISIONS.md` unit (number, title, phase, big idea, sections with titles and subtitles, I-can statements, standards with main/supporting marks, how learning is measured, prior units it builds on) and the brand tokens.

| Part | Content | Source |
|---|---|---|
| Header tag | `U<n> · UNIT ROADMAP` | unit number |
| Kicker | `<COURSE> · PHASE <p>: <PHASE NAME>` | DECISIONS (phase) |
| Title | Unit title, last word in the course accent | DECISIONS |
| Right block | Mr. Shull · High School <Course>; James A. Garfield Local Schools; `<k> sections · Grades 10–12` | brand + section count |
| Big idea | 2–4 sentences, key terms bold | DECISIONS (big idea) |
| Builds on | 2–4 arrows: earlier units/sections and reference sheets | DECISIONS (prerequisites) |
| Section table | Columns: Section (code box, title, one-line subtitle) · I can… (2–3 checkbox statements, verb bold) · Ohio standards (main in a solid box, supporting dashed) | DECISIONS (sections, I-can, standards) |
| Standards key | Each standard code with its short description and how this unit uses it; "Bold box main standard · Dashed box supporting standard" | standards list in WorkWork |
| How learning is measured | 3–6 checkbox lines (daily practice, quizzes and versions, unit test days and formats, spiral review) | DECISIONS (assessment format) |
| Footer | `SHULL · <COURSE SHORT> · U<n> Unit Roadmap · U<n> / S<n>.1–<n>.<k> · Page 1 of 1` and "Scientific Inquiry, Practice and Applications are built into every section." | naming + brand |

Inputs Content Factory sends: course, unit, all sections (one document), notes. No key, no A/B versions. It must fit on one page.

### Unit Reading (about 6–8 pages, letter, portrait, hole-punch margin marks, unit tab on the edge)

What it reads from WorkWork: the unit and its sections from `DECISIONS.md` (titles, I-can statements, vocabulary), earlier units it builds on, and the reference sheets students keep beside them.

| Part | Content |
|---|---|
| Running header | `U<nn> / S<n>.1–S<n>.<k>` tag · `<COURSE> · UNIT READING` · unit title; right: Mr. Shull block with `Unit <n> · <title>` |
| Opening | Big unit number and title; **Why it matters** (a short real-world hook); **In this unit** box listing each section code and title |
| Before you begin · Key refreshers | 2–4 short refreshers from earlier units, each labeled with its unit and section (a small table where useful) |
| How to use | 3 numbered steps (read one section at a time with the named reference sheets; each bold term is defined where it first appears; tear off the last sheet and turn it in) |
| One part per section | Section heading `<code> TITLE`; sub-headings; body text with each vocabulary term **bold** at first use and its definition repeated in the accent colour right after; at least one numbered **Figure** with a caption; one **Example** (step / result table and a short explanation); one **On your own** box with space to answer; one **Connection** box (a real-world link, sources named in words) |
| Blank page if needed | so the tear-off sheets start on a new leaf |
| Tear-off: questions | Name line; "Due ASAP. No late work will be accepted. We will start the unit with this."; one question per section, numbered by section code, with ruled lines |
| Tear-off: vocabulary | "Unit <n> vocabulary": every bold term with its section code and two ruled lines, "Write each definition in your own words, using the reading." |
| Footer | page number; running header alternates left/right |

Inputs Content Factory sends: course, unit, all sections (one document), notes, and the Key form for the answer key (answers to the section questions and model definitions).

## What changes in the suite when this lands

Nothing has to: Content Factory reads the file when the course tree loads. Two small follow-ups once the roadmap and reading exist in WorkWork:
- Create could pick every section by itself for a whole-unit template (today Matt ticks them all, and `split: combined` makes one document).
- The ticket's resource scope is `unit` when all sections are combined; File Butler files it on the unit. The unit-level name form in `shull_name.cjs` must match what File Butler's naming reader expects.
