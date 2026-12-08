# ADR-0027: Phone mode — plan a job away from the PC, build it on the PC

Status: accepted (2026-12-08). Matt asked to work from his phone and have the work filed once his PC is open.

## Decision
- When Content Factory opens without the desktop API (a phone, or a plain browser) and the artifact database
  and a signed-in user are available, it opens in **phone mode**: Create, Planner and Queue only.
- Jobs travel through the artifact's own database, in the signed-in person's private space (`data/users/<uid>/`,
  which not even the artifact's owner role reads), alongside the planner (ADR-0024):
  - `factory` — the picking catalog: courses, units, sections and ticketable templates, written by the PC from
    its live WorkWork pack and gallery, only when they change. A copy for choosing, never authority.
  - `factory/requests/<id>` — one job asked for on the phone: choices only (course, unit, section codes,
    template, split, forms, options, notes). **The phone never writes a ticket or a prompt.**
  - `factory/status/pc` — the PC's queue as plain data, written on change and as a five-minute heartbeat.
- The PC picks up waiting requests when Content Factory is open there (at start, every 30 seconds, on focus).
  It brings WorkWork up to date as Generate does, then rebuilds each job with `planJob`, `buildPrompt` and
  `buildTicket` against the live pack. A section code the unit no longer has **holds** the request with the
  reason; nothing is built against a guess (WorkWork CLAUDE.md §3). File Butler files the result as usual.
- A request moves `waiting → claimed → queued | held`, or `waiting → cancelled`. Every move re-reads the stored copy
  and only proceeds from the expected state, so a phone cancel and a PC pickup cannot both win. Nothing deletes.
- File Butler is unchanged. The PC must have Content Factory open for jobs to build; the phone says when it last was.

## Consequences
- One fact, one home: names, codes and rules are still read from WorkWork at build time on the PC.
- Reviewing files on the phone is not part of this step: the files live on the PC.
- Code: `apps/content-factory/src/remote.mjs` (store and rules, unit-tested), phone views and PC pickup in `main.mjs`.
