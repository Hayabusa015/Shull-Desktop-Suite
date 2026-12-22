/* Today: the next two teaching days, what each lesson needs in hand, and what is waiting on Matt.
 *
 * It joins facts that already have one home each: the lessons (planner), the documents (File Butler's library
 * index) and the jobs (the outbox and the Review decisions). It keeps nothing of its own. Pure functions; the
 * screen is views/today.mjs. */
import { addDays } from '../planner/planner.mjs';
import { todayModel, resourcesFor } from '../planner/plannerview.mjs';
import { cellStatus } from '../review/unitmap.mjs';

/**
 * The document each part of a lesson needs, and the template that makes it. An Activity, a Review or Work time
 * isn't here: the lesson doesn't say which document that is, and this never guesses.
 */
export const PART_DOCS = {
  Notes: { types: ['Guided_Notes', 'Slides'], family: 'notes', label: 'Guided notes' },
  Lab: { types: ['Lab'], family: 'lab', label: 'Lab' },
  Practice: { types: ['Practice_Set'], family: 'worksheet', label: 'Practice set' },
  'Study guide': { types: ['Study_Guide'], family: 'study-guide', label: 'Study guide' },
};

/** Best first: when notes or slides would both do, the one that is furthest along counts. */
const RANK = ['ready-for-class', 'approved', 'filed', 'needs-review', 'generated', 'generating', 'needs-revision', 'attention', 'not-started'];
const HAVE = new Set(['ready-for-class', 'approved', 'filed']);

/**
 * What one lesson needs. A lesson with no section, or no parts that call for a document, needs nothing here.
 * @param {{jobs: object[], library: object[], reviews: object}} data as the Unit map uses it
 * @returns {{part: string, label: string, family: string, types: string[], key: string, have: boolean, jobId: string|null}[]}
 */
export function lessonNeeds(lesson, data) {
  const s = lesson.section;
  if (!s?.code) return [];
  const parts = Array.isArray(lesson.fields?.lesson) ? lesson.fields.lesson : [];
  return Object.entries(PART_DOCS).filter(([k]) => parts.some((p) => p.kind === k)).map(([part, d]) => {
    const best = d.types.map((type) => cellStatus({ course: s.course, unit: s.unit, code: s.code, type, ...data }))
      .sort((a, b) => RANK.indexOf(a.key) - RANK.indexOf(b.key))[0];
    return { part, label: d.label, family: d.family, types: d.types, key: best.key, have: HAVE.has(best.key) || !!best.resourceId, jobId: best.jobId };
  });
}

/** The documents a lesson has: those attached to it, then everything filed for its section. */
export function lessonDocs(lesson, library) {
  const attached = (lesson.resources ?? []).map((id) => library.find((r) => r.resourceId === id)).filter(Boolean);
  return [...new Map([...attached, ...resourcesFor(library, lesson.section)].map((r) => [r.resourceId, r])).values()];
}

/** The file to open for a document: a PDF before any other kind, the student copy or the key. */
export function fileToOpen(resource, role = 'student') {
  const files = (resource?.files ?? []).filter((f) => (role === 'key' ? f.role === 'key' : f.role !== 'key'));
  return files.find((f) => f.format === 'pdf') ?? files[0] ?? null;
}

/**
 * The next two teaching days, starting with today if there is school.
 * @returns {{date: string, label: string, rows: {cls: object, lessons: {lesson, needs, docs, bare: boolean}[]}[]}[]}
 */
export function nextDays({ year, lessons, today, data, count = 2 }) {
  const days = [];
  let from = today;
  while (days.length < count) {
    const t = todayModel(year, lessons, from);
    if (!t?.date) break;
    days.push({
      date: t.date, isToday: t.date === today, isTomorrow: t.date === addDays(today, 1),
      rows: t.rows.map((r) => ({ cls: r.cls, lessons: r.lessons.map((lesson) => {
        const needs = lessonNeeds(lesson, data), docs = lessonDocs(lesson, data.library);
        return { lesson, needs, docs, bare: !!lesson.section?.code && !needs.length && !docs.length };
      }) })),
    });
    from = addDays(t.date, 1);
  }
  return days;
}

const same = (x) => `${x.course}|${x.unit}|${x.code}|${x.family}`;

/** What can be made for these days: each missing document once, however many classes need it. */
export function toMake(days) {
  const out = new Map();
  for (const d of days) for (const r of d.rows) for (const { lesson, needs } of r.lessons) {
    for (const n of needs) {
      if (n.key !== 'not-started' || n.have) continue;
      const x = { ...lesson.section, family: n.family, label: n.label, lesson };
      if (!out.has(same(x))) out.set(same(x), x);
    }
  }
  return [...out.values()];
}

/** What to say when some documents couldn't be queued: which ones and why, and that the rest are fine. */
export function notMade(failed, done) {
  const why = new Map();
  for (const f of failed) why.set(f.why, [...(why.get(f.why) ?? []), `${f.label} ${f.code}`]);
  const rest = done ? ` ${done === 1 ? 'The other document is' : `The other ${done} documents are`} in the queue.` : '';
  return `${[...why].map(([reason, names]) => `${names.join(', ')} couldn't be made: ${reason}`).join(' ')}${rest}`;
}

/**
 * Lessons after those days and within `days` calendar days of today that still miss a document, each document
 * once with the first day it is needed.
 */
export function comingUp({ year, lessons, today, after, data, days = 14 }) {
  if (!year) return [];
  const end = addDays(today, days), classes = new Set(year.classes.map((c) => c.id)), out = new Map();
  for (const l of [...lessons].sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
    if (!l.date || l.date <= after || l.date > end || !classes.has(l.classId) || l.status === 'skipped') continue;
    for (const n of lessonNeeds(l, data)) {
      if (n.key !== 'not-started' || n.have) continue;
      const x = { ...l.section, family: n.family, label: n.label, lesson: l, date: l.date };
      if (!out.has(same(x))) out.set(same(x), x);
    }
  }
  return [...out.values()];
}

const STUCK = {
  mismatch: "The files don't match what was asked for", rejected: 'File Butler refused it', failed: 'It stopped with an error',
  interrupted: 'It was cut off', 'partly-filed': 'Only some of its files were saved', 'filing-failed': "It couldn't be saved",
};
/**
 * What is waiting on Matt, most urgent first: a question in the terminal, a stopped job, then a job to review.
 * @param {{id: string, name: string, key: string, decided: boolean}[]} jobs shown jobs only
 * @param {number} inbox files File Butler couldn't place by itself
 */
export function waitingOn(jobs, asking = null, inbox = 0) {
  const q = jobs.find((j) => j.id === asking?.id);
  return [
    ...(q ? [{ kind: 'asking', id: q.id, name: q.name, say: asking.q }] : []),
    ...jobs.filter((j) => STUCK[j.key]).map((j) => ({ kind: 'stuck', id: j.id, name: j.name, say: STUCK[j.key] })),
    ...jobs.filter((j) => j.key === 'needs-review').map((j) => ({ kind: 'review', id: j.id, name: j.name, say: j.decided ? 'Reviewed, not saved yet' : 'Ready to review' })),
    ...(inbox ? [{ kind: 'inbox', id: '', name: `${inbox} file${inbox === 1 ? '' : 's'} in the Inbox`, say: `File Butler needs to know where ${inbox === 1 ? 'it goes' : 'they go'}` }] : []),
  ];
}
