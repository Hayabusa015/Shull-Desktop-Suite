# Content Factory source

The app is one page (`index.html` loads `src/main.mjs`). Everything it serves is listed in `../publish.json`; a new file must be added there too.

| Folder | What is in it |
|---|---|
| `content/` | Content Factory's own content, in one place: `catalog.mjs` (templates, options, extra forms, exam kinds, revision objectives, unit map statuses, agent names, the Claude models a job can run with), `templates.mjs` (the template table in use: WorkWork's `templates/content-factory.json` when the clone has one, else the built-in table), `ticket.mjs` and `prompt.mjs` (the parts every ticket and prompt share) |
| `create/` | Making a job: the template gallery, the section picker, unit jobs, whole units (`wholeunit.mjs`: every document a unit needs, in WorkWork's build order), exams, revisions, and Matt's own worksheet templates (`pageplan.mjs`: what one is, the pages it runs to, the page plan in a job; `paper.mjs`: the drawn sheet; `templatestore.mjs`: where they are kept) |
| `run/` | Running it (`limits.mjs`: how much of the 5-hour and weekly limits Claude Code and Codex say is used): the job folder and queue (with checkpoints and whole-unit runs), what the Queue page lists and in which order (`queuelist.mjs`), the control loop, the crew panel, progress, and `pictures.mjs` (a document's pictures made by Codex, when WorkWork allows it and Matt picks it: SHULL-CHG-0188 for decks, in the Studio look; SHULL-CHG-0190 for other documents, in the picture style he picks from WorkWork's `templates/picture-styles.json`) |
| `review/` | After a run: review and filing, PDF pages, the unit map |
| `planner/` | The Planner: model, storage, views, session, scanning a week, talk to plan, the PDF, calendar files and Google Calendar |
| `phone/` | Phone mode: requests sent from the phone, picked up by the PC |
| `core/` | Plumbing every part uses: the app's shown name (`name.mjs`), the desktop host, settings, setup checks, the File Butler connection, reading WorkWork, UI parts, icons |
| `files/` | File Butler from this window: finding it and talking to it over `file-butler.exe --bridge` (ADR-0028, ONE_APP_PLAN stage 1) |
| `views/` | The page's screens, split out of `main.mjs` (`queuepage.mjs`: the Queue page, `queue.mjs`: what every screen shares about jobs; `files.mjs`: File Butler's own screens; `opencheck.mjs`: the check when the window opens, ADR-0029; `maker.mjs`: his own templates and the template maker, in Make; `search.mjs`: one search over everything; `limits.mjs`: the plans' limits at the foot of the menu). Each exports `install(app)`; `main.mjs` calls them in the order the code always ran, and `app` carries the shared state, helpers and every part's functions |

`build.mjs` (WorkWork's rule-pack builder) and `check.mjs` (the ticket schema check) are served from `packages/`; `build.mjs` here only points there for tests.

What Content Factory never keeps a copy of: courses, units, sections, names, template previews and how each document is built. Those are WorkWork's, read live from the clone.
