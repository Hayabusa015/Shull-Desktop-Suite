/* The lesson planner's data model (plan §10, playbook D1, ADR-0024).
 *
 * Pure functions over plain JSON: no storage, no page. Storage is plannerstore.mjs.
 *
 * - A school year holds its calendar (first and last day, teaching weekdays, days off, shortened
 *   days), its classes and its lesson templates.
 * - A lesson belongs to one class on one date (or none: unscheduled). Its unit and section are a
 *   reference to DECISIONS.md ({course, unit, code}), never a copy of the curriculum; a reference
 *   that no longer matches is reported, never repaired by guessing.
 * - Dates move along a class's own teaching days: Bump, a cancelled day and Roll over all count
 *   class days, so days off are skipped by construction. A lesson marked taught never moves.
 * - Nothing here deletes a lesson. Moves that run past the last day leave it unscheduled.
 * - Lesson plans hold no student names or records (plan §10, Privacy).
 *
 * Dates are 'YYYY-MM-DD' strings handled in UTC, so a time zone can never shift a day. */

import { sectionTitle } from '../build.mjs';
import { APP } from '../core/name.mjs';

export const PLANNER_VERSION = 1;

/* ---------- dates ---------- */

const DAY = 86400000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 'YYYY-MM-DD' -> UTC milliseconds; throws on anything else, including 2026-02-30. */
export function toMs(date) {
  const m = DATE.exec(String(date));
  if (!m) throw new Error(`Not a date: ${date}`);
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if (fromMs(ms) !== date) throw new Error(`Not a date: ${date}`);
  return ms;
}
export const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
export const isDate = (d) => { try { toMs(d); return true; } catch { return false; } };
export const addDays = (date, n) => fromMs(toMs(date) + n * DAY);
/** 1 = Monday … 7 = Sunday. */
export const weekday = (date) => ((new Date(toMs(date)).getUTCDay() + 6) % 7) + 1;
/** The Monday of the date's week. */
export const mondayOf = (date) => addDays(date, 1 - weekday(date));
/** Every date from a to b, both included. */
export function daysBetween(a, b) {
  const out = [];
  for (let t = toMs(a), end = toMs(b); t <= end; t += DAY) out.push(fromMs(t));
  return out;
}

/* ---------- ids and time ---------- */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID: sorts by creation time, safe as a storage path segment. */
export function newId(now = Date.now(), random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let t = now, time = '';
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  return time + Array.from(random(16), (b) => CROCKFORD[b % 32]).join('');
}
/** ISO time with milliseconds: two saves within one second still differ, so a conflict is always seen. */
const stamp = (now) => (now instanceof Date ? now : new Date(now ?? Date.now())).toISOString();
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/* ---------- templates ---------- */

/**
 * Field kinds. text and agenda keep their value in lesson.fields[id]; the three structured kinds keep
 * theirs on the lesson itself, so coverage, pacing and the unit map can read them:
 * section -> lesson.section, standards -> lesson.standards, materials -> fields.materials (text) and
 * lesson.resources (library resource ids).
 */
export const FIELD_KINDS = ['text', 'agenda', 'section', 'standards', 'materials', 'ican', 'parts'];
const STRUCTURED = new Set(['section', 'standards', 'materials', 'ican', 'parts']);

/** The parts a lesson is made of (Matt's template, 2026-12-07): fields.lesson is [{kind, text}]. */
export const PART_KINDS = ['Notes', 'Activity', 'Lab', 'Practice', 'Review', 'Study guide', 'Work time', 'Other'];

/**
 * Matt's lesson template (2026-12-07): unit and lesson topic, the I can statement, the lesson as its
 * parts, the day's assessment, materials, and the form's "prep & reminders". The unit and section come
 * from WorkWork's tree; `topic` is the lesson as Matt names it. An I can statement Claude drafted is
 * listed in lesson.drafts until Matt accepts it.
 */
export function shullTemplate(id = 'shull') {
  return {
    id, name: 'SHULL lesson', outlineVersion: 1,
    fields: [
      { id: 'section', label: 'Unit and section', kind: 'section', locked: true },
      { id: 'topic', label: 'Lesson topic', kind: 'text' },
      { id: 'ican', label: 'I can statement', kind: 'ican' },
      { id: 'lesson', label: 'The lesson', kind: 'parts' },
      { id: 'assessment', label: 'Assessment', kind: 'text' },
      { id: 'materials', label: 'Materials', kind: 'materials' },
      { id: 'videos', label: 'Videos & viewing notes', kind: 'text' },
      { id: 'videoLinks', label: 'Video links', kind: 'text' },
      { id: 'prep', label: 'Prep & reminders', kind: 'text' },
    ],
  };
}

/**
 * Give an older year Matt's template and move the classes on the starting template onto it. Lessons
 * keep whatever they hold (fields are keyed by id), so nothing is lost. `changed` says whether to save.
 */
export function useShullTemplate(year) {
  const existing = year.templates.find((t) => t.id === 'shull');
  if (existing) {
    if (existing.outlineVersion >= 1) return { year, changed: false };
    const missing = shullTemplate().fields.filter((f) => ['videos', 'videoLinks'].includes(f.id) && !existing.fields.some((x) => x.id === f.id));
    return { year: { ...year, templates: year.templates.map((t) => t === existing ? { ...t, outlineVersion: 1, fields: [...t.fields, ...missing] } : t) }, changed: true };
  }
  const y = clone(year);
  y.templates = [shullTemplate(), ...y.templates];
  y.classes = y.classes.map((c) => (c.templateId === 'standard' || !c.templateId ? { ...c, templateId: 'shull' } : c));
  return { year: y, changed: true };
}

/** Lesson parts from text, one per line: "Notes: Naming acids". A line without a known kind is Other. */
export function partsFromText(text) {
  return String(text ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^([A-Za-z][A-Za-z -]{1,20}?)\s*:\s*(.*)$/);
    const kind = m && PART_KINDS.find((k) => k.toLowerCase() === m[1].trim().toLowerCase());
    return kind ? { kind, text: m[2].trim() } : { kind: 'Other', text: line };
  }).filter((p) => p.text);
}
export const partsToText = (parts) => (Array.isArray(parts) ? parts : []).map((p) => (p.kind && p.kind !== 'Other' ? `${p.kind}: ${p.text}` : p.text)).join('\n');

/**
 * What a lesson says about the document it needs, as a note for the job: its topic, and its I can statement once
 * Matt has checked it (a drafted one is left out). '' when the lesson says neither. The date stays out, so it can't
 * end up printed on a page.
 */
export function lessonNote(lesson) {
  const f = lesson?.fields ?? {};
  const clean = (x) => String(x ?? '').replace(/\s+/g, ' ').trim();
  const topic = clean(f.topic), ican = lesson?.drafts?.includes('ican') ? '' : clean(f.ican);
  return [topic && `This lesson is about: ${topic}${/[.!?]$/.test(topic) ? '' : '.'}`, ican && `Aim it at: ${ican}${/[.!?]$/.test(ican) ? '' : '.'}`].filter(Boolean).join(' ');
}

/** The starting template (plan §10, "Lesson card fields"). */
export function defaultTemplate(id = 'standard') {
  return {
    id, name: 'Standard lesson',
    fields: [
      { id: 'objective', label: 'Objective', kind: 'text' },
      { id: 'standards', label: 'Standards', kind: 'standards' },
      { id: 'section', label: 'Unit and section', kind: 'section', locked: true },
      { id: 'warmup', label: 'Warm-up', kind: 'text' },
      { id: 'agenda', label: 'Agenda and activities', kind: 'agenda' },
      { id: 'materials', label: 'Materials and resources', kind: 'materials' },
      { id: 'assessment', label: 'Assessment', kind: 'text' },
      { id: 'homework', label: 'Homework', kind: 'text' },
      { id: 'differentiation', label: 'Differentiation', kind: 'text' },
      { id: 'notes', label: 'Notes', kind: 'text' },
    ],
  };
}

const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'field';

/** Add a field. Its id comes from the label and never changes, so renaming keeps the lessons' text. */
export function addField(template, label, kind = 'text') {
  if (!FIELD_KINDS.includes(kind)) throw new Error(`Not a field kind: ${kind}`);
  if (STRUCTURED.has(kind) && template.fields.some((f) => f.kind === kind)) throw new Error(`This template already has a ${kind} field.`);
  const name = String(label ?? '').trim();
  if (!name) throw new Error('A field needs a name.');
  let id = slug(name), n = 2;
  while (template.fields.some((f) => f.id === id)) id = `${slug(name)}-${n++}`;
  return { ...clone(template), fields: [...clone(template.fields), { id, label: name, kind }] };
}

export function renameField(template, fieldId, label) {
  const name = String(label ?? '').trim();
  if (!name) throw new Error('A field needs a name.');
  if (!template.fields.some((f) => f.id === fieldId)) throw new Error(`No field ${fieldId}.`);
  return { ...clone(template), fields: template.fields.map((f) => (f.id === fieldId ? { ...clone(f), label: name } : clone(f))) };
}

/** Move a field to position `to` (0-based). */
export function moveField(template, fieldId, to) {
  const fields = clone(template.fields);
  const i = fields.findIndex((f) => f.id === fieldId);
  if (i < 0) throw new Error(`No field ${fieldId}.`);
  const [f] = fields.splice(i, 1);
  fields.splice(Math.max(0, Math.min(fields.length, to)), 0, f);
  return { ...clone(template), fields };
}

/**
 * Take a field off the template. What lessons already hold in it is kept (and shown again if the
 * field comes back): removing a field never deletes Matt's writing. The unit-and-section field can't
 * be removed, because pacing, coverage and the unit map read it.
 */
export function removeField(template, fieldId) {
  const f = template.fields.find((x) => x.id === fieldId);
  if (!f) throw new Error(`No field ${fieldId}.`);
  if (f.locked) throw new Error(`${f.label} can't be removed: pacing and the unit map use it. It can be renamed or moved.`);
  return { ...clone(template), fields: template.fields.filter((x) => x.id !== fieldId).map(clone) };
}

/* ---------- the school year and its calendar ---------- */

/**
 * A new school year. `start` and `end` are its first and last teaching days.
 * @returns the year document (see ADR-0024 for every field)
 */
export function newYear({ start, end, label, weekdays = [1, 2, 3, 4, 5], now } = {}) {
  if (!isDate(start) || !isDate(end)) throw new Error('A school year needs a first and a last day.');
  if (start >= end) throw new Error('The last day has to be after the first day.');
  if (toMs(end) - toMs(start) > 400 * DAY) throw new Error('A school year can be at most 400 days long.');
  const y1 = start.slice(0, 4), y2 = end.slice(0, 4);
  const at = stamp(now);
  return {
    v: PLANNER_VERSION, kind: 'planner-year', id: y1 === y2 ? y1 : `${y1}-${y2}`,
    label: label ?? (y1 === y2 ? y1 : `${y1}–${y2}`),
    start, end, weekdays: [...new Set(weekdays)].sort(),
    daysOff: [], shortDays: [], classes: [], templates: [shullTemplate(), defaultTemplate()],
    createdAt: at, updatedAt: at,
  };
}

/** Add days off: one day, or a range (a break). Keeps them in date order. */
export function addDaysOff(year, { from, to = from, label = 'Day off' }) {
  if (!isDate(from) || !isDate(to) || to < from) throw new Error('A day off needs a date (and an end date after it for a break).');
  const daysOff = [...clone(year.daysOff), { from, to, label: String(label) }].sort((a, b) => a.from.localeCompare(b.from));
  return { ...clone(year), daysOff };
}

export function removeDaysOff(year, from) {
  return { ...clone(year), daysOff: year.daysOff.filter((d) => d.from !== from).map(clone) };
}

/** Change a day off or break: its dates and its name. `key` is its current first day. */
export function updateDaysOff(year, key, { from, to = from, label }) {
  if (!year.daysOff.some((d) => d.from === key)) throw new Error('That day off isn\'t on the calendar.');
  if (!isDate(from) || !isDate(to) || to < from) throw new Error('A day off needs a date (and an end date after it for a break).');
  const daysOff = year.daysOff.map((d) => (d.from === key ? { from, to, label: String(label ?? '').trim() || d.label } : clone(d))).sort((a, b) => a.from.localeCompare(b.from));
  return { ...clone(year), daysOff };
}

/* The n-th (1..4) or last (-1) given weekday (1 = Monday) of a month: Labor Day is the 1st Monday of September. */
function nthWeekday(y, month, wd, n) {
  const first = `${y}-${String(month).padStart(2, '0')}-01`;
  if (n > 0) return addDays(first, (wd - weekday(first) + 7) % 7 + (n - 1) * 7);
  const last = addDays(`${month === 12 ? y + 1 : y}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01`, -1);
  return addDays(last, -((weekday(last) - wd + 7) % 7));
}
/** Easter Sunday (the anonymous Gregorian algorithm), as a date. */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Days off a school year commonly has, worked out for this year's dates, for Matt to tick. They are
 * a starting point: districts differ, so every one can be edited after it is added. Only those inside the
 * year are offered, and `added` marks ones already fully on the calendar.
 */
export function commonDaysOff(year) {
  const y0 = Number(year.start.slice(0, 4)), y1 = Number(year.end.slice(0, 4));
  const out = [];
  const one = (id, label, date, note) => out.push({ id, label, from: date, to: date, note });
  const span = (id, label, from, to, note) => out.push({ id, label, from, to, note });
  for (let y = y0; y <= y1; y++) {
    const gf = addDays(easter(y), -2);
    one(`labor-${y}`, 'Labor Day', nthWeekday(y, 9, 1, 1));
    one(`election-${y}`, 'Election Day', addDays(nthWeekday(y, 11, 1, 1), 1), 'Many Ohio schools close for it or use it as a staff day.');
    one(`veterans-${y}`, 'Veterans Day', `${y}-11-11`, 'Only when it falls on a school day; check your calendar.');
    const tg = nthWeekday(y, 11, 4, 4);
    span(`thanksgiving-${y}`, 'Thanksgiving break', addDays(tg, -1), addDays(tg, 1), 'Wednesday to Friday.');
    span(`winter-${y}`, 'Winter break', `${y}-12-22`, `${y + 1}-01-01`, 'Dates vary a lot by district: edit after adding.');
    one(`mlk-${y}`, 'Martin Luther King Jr. Day', nthWeekday(y, 1, 1, 3));
    one(`presidents-${y}`, "Presidents' Day", nthWeekday(y, 2, 1, 3));
    span(`spring-${y}`, 'Spring break', addDays(gf, -4), gf, 'The week of Good Friday. Edit if yours is a different week.');
    one(`memorial-${y}`, 'Memorial Day', nthWeekday(y, 5, 1, -1));
  }
  const have = (from, to) => daysBetween(from, to).every((d) => dayOff(year, d) || [6, 7].includes(weekday(d)));
  return out.filter((c) => c.to >= year.start && c.from <= year.end && (c.from !== c.to || weekday(c.from) < 6)).sort((a, b) => a.from.localeCompare(b.from))
    .map((c) => ({ ...c, added: have(c.from, c.to) }));
}

/** A shortened day still has class; it is shown on the card (early release, assembly schedule). */
export function setShortDay(year, { date, label = 'Shortened day', minutes = null }) {
  if (!isDate(date)) throw new Error(`Not a date: ${date}`);
  const shortDays = [...year.shortDays.filter((d) => d.date !== date).map(clone), { date, label: String(label), ...(Number.isFinite(minutes) ? { minutes } : {}) }].sort((a, b) => a.date.localeCompare(b.date));
  return { ...clone(year), shortDays };
}

export const dayOff = (year, date) => year.daysOff.find((d) => date >= d.from && date <= d.to) ?? null;

export function isSchoolDay(year, date) {
  return date >= year.start && date <= year.end && year.weekdays.includes(weekday(date)) && !dayOff(year, date);
}

/** Every teaching day of the year, in order. */
export const schoolDays = (year) => daysBetween(year.start, year.end).filter((d) => isSchoolDay(year, d));

/* ---------- classes ---------- */

/** A class: a course taught to a group (a period). `meets` is the weekdays it meets (default: every teaching day). */
export function newClass(year, { name, course, meets, templateId = year.templates[0]?.id, id = newId() }) {
  const n = String(name ?? '').trim();
  if (!n) throw new Error('A class needs a name, such as "Chemistry – Period 2".');
  if (!course) throw new Error('A class needs a course.');
  if (!year.templates.some((t) => t.id === templateId)) throw new Error(`No template ${templateId} in this year.`);
  const m = meets ? [...new Set(meets)].filter((d) => year.weekdays.includes(d)).sort() : [...year.weekdays];
  if (!m.length) throw new Error('A class has to meet on at least one teaching day.');
  return { id, name: n, course, meets: m, templateId };
}

export function addClass(year, cls) {
  if (year.classes.some((c) => c.id === cls.id)) throw new Error(`A class ${cls.id} is already in this year.`);
  return { ...clone(year), classes: [...clone(year.classes), clone(cls)] };
}

/** The days a class is taught, in order: school days on its weekdays. */
export const classDays = (year, cls) => schoolDays(year).filter((d) => cls.meets.includes(weekday(d)));

/* ---------- lessons ---------- */

export const STATUSES = ['planned', 'taught', 'skipped'];

/** A new lesson card for a class, on a date (or unscheduled: null). */
export function newLesson({ classId, date = null, section = null, fields = {}, standards = [], resources = [], drafts = [], order = 0, id = newId(), now } = {}) {
  if (!classId) throw new Error('A lesson belongs to a class.');
  if (date !== null && !isDate(date)) throw new Error(`Not a date: ${date}`);
  const at = stamp(now);
  return {
    v: PLANNER_VERSION, id, classId, date, order, status: 'planned',
    section: section ? { course: section.course, unit: section.unit, code: section.code } : null,
    fields: clone(fields), standards: [...standards], resources: [...resources],
    ...(drafts.length ? { drafts: [...drafts] } : {}),
    createdAt: at, updatedAt: at,
  };
}

/** Change a lesson's content. Dates move only through bump, relay and rollOver. */
export function editLesson(lesson, change, now) {
  const allowed = ['section', 'fields', 'standards', 'resources', 'status', 'order', 'drafts'];
  const bad = Object.keys(change).filter((k) => !allowed.includes(k));
  if (bad.length) throw new Error(`These can't be edited this way: ${bad.join(', ')}.`);
  if (change.status && !STATUSES.includes(change.status)) throw new Error(`Not a status: ${change.status}`);
  return { ...clone(lesson), ...clone(change), updatedAt: stamp(now) };
}

/** Put a lesson on another day by hand (drag and drop). Taught lessons stay where they were taught. */
export function placeLesson(lesson, date, order, now) {
  if (lesson.status === 'taught') throw new Error('A taught lesson stays on the day it was taught.');
  if (!isDate(date)) throw new Error(`Not a date: ${date}`);
  return { ...clone(lesson), date, order, updatedAt: stamp(now) };
}

/**
 * Remove a lesson from the plan, or put it back. Never a real delete: the card stays in storage with
 * `removed: true` so it can be restored (the store deliberately has no delete; ADR-0024).
 */
export function setRemoved(lesson, removed, now) {
  const { removed: _gone, ...rest } = clone(lesson);
  return { ...rest, ...(removed ? { removed: true } : {}), updatedAt: stamp(now) };
}

/** Two cards are the same lesson when class, day, section and every written field match. */
const sameLesson = (l) => JSON.stringify([l.classId, l.date, l.section?.code ?? null, l.fields, l.status]);

/**
 * Exact duplicates (a double click on save): the ids of the extra copies, keeping the oldest card
 * of each group. Cards with anything different are never treated as duplicates.
 */
export function duplicateExtras(lessons) {
  const seen = new Map(), extras = [];
  for (const l of [...lessons].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))) {
    const k = sameLesson(l);
    if (seen.has(k)) extras.push(l.id); else seen.set(k, l.id);
  }
  return extras;
}

/** Is a lesson with the same class, day and written content already planned? */
export const isDuplicateOf = (lesson, lessons) => lessons.some((x) => sameLesson(x) === sameLesson(lesson));

/** A class's lessons in teaching order: by date (unscheduled last), then order, then id. */
export function sequence(lessons, classId) {
  return lessons.filter((l) => l.classId === classId)
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.order - b.order || a.id.localeCompare(b.id));
}

/**
 * What is wrong with a lesson, in plain words: never repaired by guessing (CLAUDE.md §4).
 * `courses` is the course tree read live from WorkWork (courseList(pack)).
 */
export function lessonProblems(lesson, { year, courses = null }) {
  const out = [];
  const cls = year.classes.find((c) => c.id === lesson.classId);
  if (!cls) out.push({ code: 'class', message: "This lesson's class isn't in the year any more." });
  if (lesson.date !== null) {
    if (lesson.date < year.start || lesson.date > year.end) out.push({ code: 'outside-year', message: `${lesson.date} is outside the school year.` });
    else if (dayOff(year, lesson.date)) out.push({ code: 'day-off', message: `${lesson.date} is a day off (${dayOff(year, lesson.date).label}).` });
    else if (cls && !classDays(year, cls).includes(lesson.date)) out.push({ code: 'not-class-day', message: `${cls.name} doesn't meet on ${lesson.date}.` });
  }
  const s = lesson.section;
  if (s && courses) {
    const course = courses.find((c) => c.slug === s.course);
    const unit = course?.units.find((u) => u.number === s.unit);
    if (!unit) out.push({ code: 'section', message: `Unit ${s.unit} isn't in ${s.course}'s decisions any more.` });
    else if (s.code && !unit.sections.some((x) => x.code === s.code)) out.push({ code: 'section', message: `Section ${s.code} isn't in unit ${s.unit}'s decisions any more.` });
  }
  if (s && cls && s.course !== cls.course) out.push({ code: 'course', message: `The section is from ${s.course}, but ${cls.name} is ${cls.course}.` });
  return out;
}

/* ---------- following WorkWork when it renumbers units (SHULL-CHG-0172) ---------- */

/**
 * The unit and section titles a year's lessons were planned against: kept on the year only to notice
 * when WorkWork later moves a unit to a new number. It is a record of what was seen, not the
 * curriculum: lessons still point at DECISIONS.md by code, and the live tree is always what shows.
 */
export function curriculumSnapshot(courses) {
  return (courses ?? []).flatMap((c) => (c.units ?? []).map((u) => ({
    course: c.slug, number: u.number, title: u.title,
    sections: (u.sections ?? []).map((x) => ({ code: x.code, title: x.title })),
  })));
}

/**
 * Units that moved number since `snapshot`: a unit counts as moved only when its number now has a
 * different title and exactly one other number has its old title, exactly. Its sections follow by
 * exact title; a section with no match has no new home (reported, never guessed).
 * @returns {{course: string, from: number, to: number, title: string, sections: Record<string, string>}[]}
 */
export function unitMoves(snapshot, courses) {
  const out = [];
  for (const old of snapshot ?? []) {
    const course = (courses ?? []).find((c) => c.slug === old.course);
    if (!course?.units?.length) continue;
    if (course.units.find((u) => u.number === old.number)?.title === old.title) continue;
    const hits = course.units.filter((u) => u.title === old.title && u.number !== old.number);
    if (hits.length !== 1) continue;
    const sections = {};
    for (const os of old.sections) {
      const m = hits[0].sections.filter((x) => x.title === sectionTitle(os.title));
      if (m.length === 1) sections[os.code] = m[0].code;
    }
    out.push({ course: old.course, from: old.number, to: hits[0].number, title: old.title, sections });
  }
  return out;
}

/**
 * Sections that moved to another code on their own (the curriculum editor's board, plan §11), outside
 * any unit that moved as a whole: the old code now has a different title or is gone, and exactly one
 * other code in the same course has the old title, exactly. Anything less certain is left alone.
 * @returns {{course: string, from: string, to: string, unit: number, title: string}[]}
 */
export function sectionMoves(snapshot, courses, units = unitMoves(snapshot, courses)) {
  const out = [];
  for (const old of snapshot ?? []) {
    if (units.some((m) => m.course === old.course && m.from === old.number)) continue;
    const course = (courses ?? []).find((c) => c.slug === old.course);
    if (!course?.units?.length) continue;
    const live = course.units.flatMap((u) => u.sections.map((x) => ({ ...x, unit: u.number })));
    for (const os of old.sections) {
      const title = sectionTitle(os.title); // a year saved before titles were cleaned holds the longer text
      if (live.find((x) => x.code === os.code)?.title === title) continue;
      const hits = live.filter((x) => x.title === title && x.code !== os.code);
      if (hits.length === 1) out.push({ course: old.course, from: os.code, to: hits[0].code, unit: hits[0].unit, title });
    }
  }
  return out;
}

/**
 * The lessons whose unit moved, pointed at the unit's new number and their section's new code, and the
 * lessons whose section moved on its own (`sections`, from sectionMoves), pointed at its new code.
 * A lesson whose section has no new home keeps its old reference and is listed in `stuck`.
 * Taught lessons follow too: the reference says what was taught, and that content moved.
 * @returns {{changed: object[], stuck: object[]}}
 */
export function renumberLessons(lessons, moves, now, sections = []) {
  const changed = [], stuck = [];
  for (const l of lessons) {
    const s = l.section;
    const one = s?.code && sections.find((x) => x.course === s.course && x.from === s.code);
    if (one) { changed.push({ ...clone(l), section: { course: s.course, unit: one.unit, code: one.to }, updatedAt: stamp(now) }); continue; }
    const m = s && moves.find((x) => x.course === s.course && x.from === s.unit);
    if (!m) continue;
    if (s.code && !m.sections[s.code]) { stuck.push(l); continue; }
    changed.push({ ...clone(l), section: { course: s.course, unit: m.to, code: s.code ? m.sections[s.code] : null }, updatedAt: stamp(now) });
  }
  return { changed, stuck };
}

/* ---------- moving lessons along the calendar ---------- */

/** The index of a date among a class's days: the day itself, or the next class day after it. */
function position(days, date) {
  let lo = 0, hi = days.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (days[mid] < date) lo = mid + 1; else hi = mid; }
  return lo;
}

/**
 * Bump: move one lesson, or a class's whole sequence from a date on, forward (by > 0) or back by
 * class days. Days off are skipped because only class days are counted. Taught lessons stay put.
 * A lesson pushed past the last day becomes unscheduled (date null) and is listed in `overflow`;
 * a move back before the first day is refused.
 * @returns {{lessons: object[], moved: string[], overflow: string[]}} every lesson, changed or not
 */
export function bump(lessons, year, cls, { by, from = null, lessonId = null, now } = {}) {
  if (!Number.isInteger(by) || by === 0) throw new Error('Bump moves by a whole number of class days.');
  if (!lessonId && !from) throw new Error('Bump needs a lesson, or a date to move everything from.');
  const days = classDays(year, cls);
  const picked = (l) => l.classId === cls.id && l.date !== null && l.status !== 'taught'
    && (lessonId ? l.id === lessonId : l.date >= from);
  const moving = lessons.filter(picked);
  if (lessonId && !moving.length) throw new Error('That lesson is taught, unscheduled or not in this class, so it stays where it is.');
  for (const l of moving) if (position(days, l.date) + by < 0) throw new Error(`Moving back ${-by} day${by === -1 ? '' : 's'} would put a lesson before the first day of the year.`);
  const moved = [], overflow = [], at = stamp(now);
  const out = lessons.map((l) => {
    if (!picked(l)) return l;
    const p = position(days, l.date) + by;
    const date = p < days.length ? days[p] : null;
    moved.push(l.id);
    if (date === null) overflow.push(l.id);
    return { ...clone(l), date, updatedAt: at };
  });
  return { lessons: out, moved, overflow };
}

/**
 * After the calendar changes (a snow day added, a day off taken back), each class's lessons from
 * `from` on keep their place in the class's sequence of days: the lesson that was on its 40th class
 * day is on its 40th class day again. A cancelled day therefore moves every later lesson forward one
 * class day. Classes that don't meet on the changed day don't move. Taught lessons, and lessons
 * before `from`, stay put. Past the last day, a lesson becomes unscheduled and is listed in `overflow`.
 */
export function relay(lessons, before, after, { from, now } = {}) {
  if (!isDate(from)) throw new Error('relay needs the first date that changed.');
  const moved = [], overflow = [], at = stamp(now);
  const days = new Map(after.classes.map((c) => {
    const old = before.classes.find((x) => x.id === c.id) ?? c;
    return [c.id, { old: classDays(before, old), now: classDays(after, c) }];
  }));
  const out = lessons.map((l) => {
    const d = days.get(l.classId);
    if (!d || l.date === null || l.date < from || l.status === 'taught') return l;
    const i = d.old.indexOf(l.date);
    if (i < 0) return l; // not on a class day before: left where Matt put it, and reported by lessonProblems
    const date = i < d.now.length ? d.now[i] : null;
    if (date === l.date) return l;
    moved.push(l.id);
    if (date === null) overflow.push(l.id);
    return { ...clone(l), date, updatedAt: at };
  });
  return { lessons: out, moved, overflow };
}

/** A snow day: the day becomes a day off, and every class that met that day moves forward one class day. */
export function cancelDay(year, lessons, date, { label = 'Cancelled', now } = {}) {
  if (!isSchoolDay(year, date)) throw new Error(`${date} isn't a teaching day, so there is nothing to cancel.`);
  const after = addDaysOff(year, { from: date, label });
  after.updatedAt = stamp(now);
  return { year: after, ...relay(lessons, year, after, { from: date, now }) };
}

/* ---------- roll over ---------- */

const codeKey = (code) => String(code ?? '').split('.').map((n) => Number(n) || 0);
function sectionOrder(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (a.unit !== b.unit) return (a.unit ?? 0) - (b.unit ?? 0);
  const x = codeKey(a.code), y = codeKey(b.code);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * Roll over: copy a year's lessons into the next, following the order of units and sections rather
 * than the old dates, then lay them onto the new year's class days, one old teaching day per new
 * class day. A lesson with no section (or only its unit) travels with the lesson before it. Skipped lessons aren't
 * copied. Copies are new lessons (new ids, planned), each remembering the one it came from; the old
 * year is never changed. Lessons that don't fit before the last day are copied unscheduled and listed
 * in `overflow`.
 * @param classMap {oldClassId: newClassId}; classes not in it aren't rolled over
 * @param only Set of old lesson ids to copy (importing a chosen few); everything when null
 * @param from the first date to lay lessons onto (importing after what's already planned)
 */
export function rollOver({ lessons, newYear: next, classMap, now, makeId = () => newId(), only = null, from = null }) {
  const at = stamp(now), out = [], overflow = [];
  for (const [oldId, newClassId] of Object.entries(classMap)) {
    const cls = next.classes.find((c) => c.id === newClassId);
    if (!cls) throw new Error(`The new year has no class ${newClassId}.`);
    const seq = sequence(lessons, oldId).filter((l) => l.status !== 'skipped' && !l.removed && (!only || only.has(l.id)));
    // Each old teaching day is one group; a group takes the section of its first lesson that has one,
    // or else the one before it.
    const groups = [];
    for (const l of seq) {
      const g = groups.at(-1);
      if (g && l.date !== null && g.date === l.date) g.lessons.push(l);
      else groups.push({ date: l.date, lessons: [l] });
    }
    let carry = null;
    // A lesson tagged with only a unit (no section) travels with the lesson before it when that one is
    // in the same unit, so a "work time" day stays after the lessons it follows.
    groups.forEach((g, i) => {
      const own = g.lessons.find((l) => l.section?.code)?.section ?? g.lessons.find((l) => l.section)?.section ?? null;
      const sameUnit = own && !own.code && carry && carry.course === own.course && carry.unit === own.unit;
      g.key = own && !sameUnit ? own : carry ?? own; carry = g.key; g.i = i;
    });
    groups.sort((a, b) => sectionOrder(a.key, b.key) || a.i - b.i);
    const days = classDays(next, cls).filter((d) => !from || d >= from);
    groups.forEach((g, i) => {
      const date = i < days.length ? days[i] : null;
      g.lessons.forEach((l, k) => {
        const copy = { ...clone(l), id: makeId(), classId: newClassId, date, order: k, status: 'planned', fromLesson: l.id, createdAt: at, updatedAt: at };
        out.push(copy);
        if (date === null) overflow.push(copy.id);
      });
    });
  }
  return { lessons: out, overflow };
}

/** A new year's classes and templates from the old year's (new ids), and the map rollOver needs. */
export function carryClasses(oldYear, next, { makeId = () => newId() } = {}) {
  const y = clone(next);
  const map = {};
  y.templates = clone(oldYear.templates);
  for (const c of oldYear.classes) {
    const id = makeId();
    map[c.id] = id;
    y.classes.push({ ...clone(c), id, meets: c.meets.filter((d) => y.weekdays.includes(d)) });
  }
  return { year: y, classMap: map };
}

/* ---------- versions ---------- */

/** Bring a stored document up to this version. Unknown future versions are refused, not guessed at. */
export function upgrade(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('Not a planner document.');
  if (doc.v === PLANNER_VERSION) return doc;
  if (typeof doc.v === 'number' && doc.v > PLANNER_VERSION) throw new Error(`This planner data was saved by a newer ${APP} (version ${doc.v}). Update ${APP} to open it.`);
  throw new Error(`Not a planner document this version can read (version ${doc.v}).`);
}
