/* Scan a week (Matt, 2026-12-07): he fills in his Weekly Class Planner by hand, scans or photographs
 * it, and the Planner turns it into that week's lessons.
 *
 * Claude reads the page (the artifact's `sample` capability, with the scan as images) and answers in
 * the JSON shape below. Everything Claude says is checked here before Matt sees it:
 *   - units and sections must exist in WorkWork's tree (read live), or the suggestion is dropped;
 *   - only the three courses and Monday to Friday are kept;
 *   - text is trimmed and capped; part kinds come from PART_KINDS.
 * Nothing is saved from here: the review screen shows the result, and Matt saves it.
 * The I can statements Claude drafts are marked as drafts until Matt accepts them. */
import { PART_KINDS, isDate, mondayOf, addDays, classDays, newLesson, partsFromText } from './planner.mjs';

export const COURSES = ['chemistry', 'physics', 'geology'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const cap = (v, n = 400) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The course tree, short enough to send with the scan: unit and section titles only. */
function treeText(courses) {
  return courses.filter((c) => COURSES.includes(c.slug) && c.units.length).map((c) => `${c.name} (${c.slug}):\n${c.units.map((u) => `  Unit ${u.number}: ${u.title}\n${u.sections.map((s) => `    ${s.code} ${s.title}`).join('\n')}`).join('\n')}`).join('\n');
}

/**
 * Which class a scanned course row should go to: a class of that course, else one whose name says the
 * course ("Physics – Period 4" saved with the wrong course still matches), else none.
 */
export function guessClass(year, course) {
  const named = (c) => c.name.toLowerCase().includes(course);
  return (year.classes.find((c) => c.course === course && named(c)) ?? year.classes.find((c) => c.course === course) ?? year.classes.find(named))?.id ?? '';
}

/** What Claude is asked, with the scan attached as images. */
export function scanInstructions({ courses = [] } = {}) {
  const tree = treeText(courses);
  return `You are reading a teacher's handwritten "Weekly Class Planner" for high school science, scanned or photographed. The page may be rotated or sideways.

The form: a "WEEK OF" date at the top; columns Monday to Friday; one row each for Chemistry, Physics and Geology. Each box has a printed "PREP & REMINDERS" label, then the teacher's handwriting about that day's lesson.

Read every box and answer with JSON only, in exactly this shape:
{"weekOf": "M/D/YY as written, or null",
 "rows": [{"course": "chemistry" | "physics" | "geology",
   "days": [{"day": "Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday",
     "written": "the box's handwriting, transcribed as written",
     "topic": "a short lesson topic, in the teacher's words",
     "parts": [{"kind": ${PART_KINDS.map((k) => `"${k}"`).join(' | ')}, "text": "..."}],
     "assessment": "a quiz, test or exam named in the box, or empty",
     "prep": "a reminder to the teacher rather than lesson content (for example 'print copies'), or empty",
     "ican": "a draft student-friendly I can statement for this lesson, starting 'I can', one sentence",
     "unit": a unit number from the list below or null, "section": a section code from the list below or null,
     "unsure": ["each word or phrase you could not read with confidence, as best you can read it"]}]}]}

Rules:
- Transcribe; never invent lesson content. Leave a box out entirely if it is empty.
- Words that are crossed out are not part of the plan: skip them.
- An arrow drawn from one box across or down other boxes means the same plan applies to those boxes too; repeat it in each.
- "=>" or "=7" in the handwriting is the teacher's arrow meaning "leads into" or "then".
- Only give a unit and section when the box clearly matches one in the list. Otherwise null. Never guess.
- "unsure" must list anything you are not confident you read correctly. An empty list means you read it all clearly.
${tree ? `\nThe units and sections each course teaches (the only ones you may use):\n${tree}` : '\nNo unit list is available: give null for every unit and section.'}`;
}

/** "12/7/26" (as written on the form) to the Monday of that week, or null. */
export function parseWeekOf(v) {
  const m = String(v ?? '').match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2,4})/);
  if (!m) return isDate(String(v ?? '')) ? mondayOf(String(v)) : null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = `${y}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  return isDate(d) ? mondayOf(d) : null;
}

/** A section reference that exists in WorkWork's tree, or null (never repaired by guessing). */
export function checkedSection(courses, course, unit, code) {
  const c = courses.find((x) => x.slug === course);
  const u = c?.units.find((x) => x.number === Number(unit));
  if (!u || unit == null || unit === '') return null;
  if (code == null || code === '') return { course, unit: u.number, code: null };
  const s = u.sections.find((x) => x.code === String(code));
  return s ? { course, unit: u.number, code: s.code } : { course, unit: u.number, code: null };
}

/** A draft I can statement, tidied: one sentence that starts "I can", or empty. */
export function cleanIcan(v) {
  let t = cap(v, 220).replace(/^["'“”]+|["'“”]+$/g, '');
  if (!t) return '';
  if (!/^i can\b/i.test(t)) t = `I can ${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  t = `I can${t.slice(5)}`;
  const first = t.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? t;
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

/**
 * Claude's answer, checked, as the week's proposal for the review screen.
 * @returns {{weekOf: string|null, cells: object[], notes: string[]}} cells keyed `${course}:${day}`
 */
export function readScan(raw, { courses = [], weekOf = null } = {}) {
  const notes = [];
  let answer = raw;
  if (typeof raw === 'string') {
    const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
    try { answer = JSON.parse(raw.slice(a, b + 1)); } catch { throw new Error("Claude's reading of the scan didn't come back in the expected form. Try again."); }
  }
  if (!answer || !Array.isArray(answer.rows)) throw new Error("The scan couldn't be read as a week of plans.");
  const written = parseWeekOf(answer.weekOf);
  const monday = written ?? (weekOf ? mondayOf(weekOf) : null);
  if (!written) notes.push(answer.weekOf ? `The week's date reads "${cap(answer.weekOf, 30)}", which isn't a date. Check it.` : "The week's date couldn't be read. Check it.");
  const cells = [], dropped = [];
  for (const row of answer.rows) {
    const course = String(row?.course ?? '').toLowerCase();
    if (!COURSES.includes(course)) continue;
    for (const d of row.days ?? []) {
      const day = DAY_NAMES.findIndex((n) => n.toLowerCase() === String(d?.day ?? '').toLowerCase()) + 1;
      if (!day) continue;
      const parts = (Array.isArray(d.parts) ? d.parts : []).map((p) => ({ kind: PART_KINDS.find((k) => k.toLowerCase() === String(p?.kind ?? '').toLowerCase()) ?? 'Other', text: cap(p?.text, 300) })).filter((p) => p.text);
      const topic = cap(d.topic, 120);
      const writtenText = cap(d.written, 600);
      if (!topic && !parts.length && !writtenText) continue;
      const section = checkedSection(courses, course, d.unit, d.section);
      if ((d.unit != null || d.section != null) && !section) dropped.push(`${course[0].toUpperCase()}${course.slice(1)} ${DAY_NAMES[day - 1].slice(0, 3)}`);
      const key = `${course}:${day}`;
      const i = cells.findIndex((c) => c.key === key);
      const cell = {
        key, course, day, date: monday ? addDays(monday, day - 1) : null,
        written: writtenText, topic: topic || parts[0]?.text?.slice(0, 120) || writtenText.slice(0, 120),
        parts: parts.length ? parts : (writtenText ? partsFromText(writtenText) : []),
        assessment: cap(d.assessment, 160), prep: cap(d.prep, 300), ican: cleanIcan(d.ican), section,
        unsure: (Array.isArray(d.unsure) ? d.unsure : []).map((u) => cap(u, 80)).filter(Boolean).slice(0, 8),
      };
      if (i >= 0) cells[i] = cell; else cells.push(cell);
    }
  }
  cells.sort((a, b) => COURSES.indexOf(a.course) - COURSES.indexOf(b.course) || a.day - b.day);
  if (dropped.length) notes.push(courses.some((c) => c.units.length) ? `A suggested unit isn't in WorkWork's list, so none was set (${dropped.join(', ')}). Pick one if you want.` : 'Units and sections need WorkWork, which this window can\'t see, so none were set. Pick them in the desktop app.');
  if (!cells.length) notes.push('Nothing was found written in the boxes.');
  return { weekOf: monday, cells, notes };
}

/** Move a proposal to another week (Matt corrects the date): every cell's date follows. */
export function moveProposal(p, weekOf) {
  const monday = isDate(weekOf) ? mondayOf(weekOf) : null;
  return { ...p, weekOf: monday, cells: p.cells.map((c) => ({ ...c, date: monday ? addDays(monday, c.day - 1) : null })) };
}

/**
 * The lessons to save from a reviewed proposal.
 * @param classFor {course: classId | ''}; a course without a class is left out
 * @param keep Set of cell keys Matt kept
 * @returns {{lessons: object[], skipped: {key: string, reason: string}[]}}
 */
export function proposalLessons(p, { year, lessons = [], classFor, keep, now }) {
  const out = [], skipped = [];
  for (const c of p.cells) {
    if (!keep.has(c.key)) continue;
    const cls = year.classes.find((x) => x.id === classFor[c.course]);
    if (!cls) { skipped.push({ key: c.key, reason: `No class was chosen for ${c.course}.` }); continue; }
    if (!c.date) { skipped.push({ key: c.key, reason: 'The week has no date.' }); continue; }
    if (!classDays(year, cls).includes(c.date)) { skipped.push({ key: c.key, reason: `${cls.name} doesn't meet on ${c.date} (a day off, or outside the year).` }); continue; }
    const order = lessons.filter((l) => l.classId === cls.id && l.date === c.date).length + out.filter((l) => l.classId === cls.id && l.date === c.date).length;
    const fields = { topic: c.topic, ican: c.ican, lesson: c.parts, assessment: c.assessment, prep: c.prep };
    out.push(newLesson({ classId: cls.id, date: c.date, order, section: c.section, fields, drafts: c.ican ? ['ican'] : [], now }));
  }
  return { lessons: out, skipped };
}

/** What Claude is asked to draft one lesson's I can statement. */
export function icanRequest({ course, unit = null, section = null, topic = '', parts = [] }) {
  return `Write one I can statement for a high school ${course} lesson. Student-friendly, one sentence, starting "I can", naming what students will be able to do by the end of the lesson. Answer with the sentence only.
${unit ? `Unit: ${unit}\n` : ''}${section ? `Section: ${section}\n` : ''}Lesson topic: ${topic || '(none)'}
${parts.length ? `The lesson:\n${parts.map((p) => `- ${p.kind}: ${p.text}`).join('\n')}` : ''}`;
}
