/* Talk to plan (plan §10, playbook D3): Matt says the lesson out loud, or types it, and Claude writes it
 * up as lesson cards for him to check before anything is saved.
 *
 *   - Dictation: the artifact's `dictation` capability where the window has it; Windows voice typing
 *     (Win+H) into the same box everywhere else.
 *   - The write-up: Claude (the artifact's `sample`) answers in the JSON shape below, one card per lesson,
 *     so one long dictation can fill several days.
 *   - It never invents curriculum: a unit or section must exist in WorkWork's tree (read live) or it is
 *     dropped; classes must be the year's own; dates must be real and inside the year.
 *   - Anything Claude couldn't tell from what was said is left blank and listed in `unclear`, and the
 *     review screen highlights it. The I can statement Claude drafts is marked as a draft.
 * Nothing is saved from here: Matt sees the transcript beside the cards, edits either, then saves. */
import { PART_KINDS, isDate, mondayOf, addDays, classDays, newLesson, partsToText } from './planner.mjs';
import { COURSES, checkedSection, cleanIcan, guessClass } from './planscan.mjs';

const cap = (v, n = 400) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The fields Claude fills on each card, in the order the review screen shows them. */
export const TALK_FIELDS = [
  ['topic', 'Lesson topic'], ['ican', 'I can statement'], ['parts', 'The lesson'], ['assessment', 'Assessment'],
  ['materials', 'Materials'], ['homework', 'Homework'], ['prep', 'Prep & reminders'],
];
const FIELD_IDS = new Set([...TALK_FIELDS.map(([id]) => id), 'class', 'date', 'section']);

function treeText(courses) {
  return courses.filter((c) => COURSES.includes(c.slug) && c.units.length).map((c) => `${c.name} (${c.slug}):\n${c.units.map((u) => `  Unit ${u.number}: ${u.title}\n${u.sections.map((s) => `    ${s.code} ${s.title}`).join('\n')}`).join('\n')}`).join('\n');
}

/**
 * What Claude is asked, with the transcript.
 * @param weekOf the week the Planner is showing: "Monday" means that week's Monday
 * @param today 'YYYY-MM-DD'
 */
export function talkInstructions({ transcript, year, courses = [], weekOf, today }) {
  const monday = mondayOf(weekOf ?? today);
  const week = [0, 1, 2, 3, 4].map((i) => `${WD[i]} ${addDays(monday, i)}`).join(', ');
  const classes = year.classes.map((c) => `- id "${c.id}": ${c.name} (${c.course}), meets ${c.meets.map((d) => WD[d - 1]).join(', ')}`).join('\n');
  const tree = treeText(courses);
  return `A high school science teacher is describing lessons out loud for their lesson planner. Write what they said up as lesson cards.

Today is ${today} (${WD[(new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7]}). The week on screen is ${week}. A weekday named on its own means that week's day; "next Monday" means the Monday after it. The school year runs ${year.start} to ${year.end}.

The teacher's classes (use only these ids):
${classes || '(none yet)'}

What they said, transcribed (dictation may have small errors):
"""
${String(transcript ?? '').slice(0, 8000)}
"""

Answer with JSON only, in exactly this shape:
{"lessons": [{"class": "a class id from the list, or null",
  "course": "chemistry" | "physics" | "geology" | null,
  "date": "YYYY-MM-DD, or null",
  "said": "the words of the transcript this card comes from, as said",
  "topic": "a short lesson topic in the teacher's words",
  "ican": "a draft student-friendly I can statement for the lesson, starting 'I can', one sentence",
  "parts": [{"kind": ${PART_KINDS.map((k) => `"${k}"`).join(' | ')}, "text": "...", "minutes": a number or null}],
  "assessment": "", "materials": "", "homework": "", "prep": "a reminder to the teacher, such as 'print copies'",
  "unit": a unit number from the list below or null, "section": a section code from the list below or null,
  "unclear": ["the name of each field above you could not tell from what was said"]}]}

Rules:
- One card per class per day. One long description can cover several days and classes.
- Write up only what was said. Never invent activities, materials, assessments or homework: leave a field empty and list it in "unclear" when it wasn't said or you can't tell.
- "class": choose the class the teacher named (by period or course). When the course is clear but several classes teach it and the teacher didn't say which, give null and list "class" in "unclear".
- "date": only when the day is clear from what was said; otherwise null and list "date".
- Only give a unit and section when what was said clearly matches one in the list, for example "finish 2.3". Otherwise null. Never guess.
- Put the parts of the lesson in the order they were said, with minutes only when a length was said.
${tree ? `\nThe units and sections each course teaches (the only ones you may use):\n${tree}` : '\nNo unit list is available: give null for every unit and section.'}`;
}

/**
 * Claude's answer, checked, as cards for the review screen.
 * @returns {{cells: object[], notes: string[]}}
 */
export function readTalk(raw, { year, courses = [] } = {}) {
  let answer = raw;
  if (typeof raw === 'string') {
    const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
    try { answer = JSON.parse(raw.slice(a, b + 1)); } catch { throw new Error("Claude's write-up didn't come back in the expected form. Try again."); }
  }
  if (!answer || !Array.isArray(answer.lessons)) throw new Error("What was said couldn't be written up as lessons. Try saying it again with the class and the day.");
  const notes = [], dropped = [];
  const cells = [];
  answer.lessons.slice(0, 40).forEach((d, i) => {
    const named = year.classes.find((c) => c.id === d?.class);
    const course = named?.course ?? (COURSES.includes(String(d?.course ?? '').toLowerCase()) ? String(d.course).toLowerCase() : null);
    // A course said without a class: the year's class for it when there is exactly one (or one whose
    // name says the course, when none was saved with it). Several: Matt picks.
    const sameCourse = course ? year.classes.filter((c) => c.course === course) : [];
    const classId = named?.id ?? (sameCourse.length === 1 ? sameCourse[0].id : sameCourse.length === 0 && course ? guessClass(year, course) : '');
    const unclear = new Set((Array.isArray(d?.unclear) ? d.unclear : []).map((x) => String(x).toLowerCase()).filter((x) => FIELD_IDS.has(x)));
    if (!classId) unclear.add('class');
    const date = isDate(String(d?.date ?? '')) && d.date >= year.start && d.date <= year.end ? d.date : null;
    if (!date) unclear.add('date');
    const parts = (Array.isArray(d?.parts) ? d.parts : []).map((p) => {
      const kind = PART_KINDS.find((k) => k.toLowerCase() === String(p?.kind ?? '').toLowerCase()) ?? 'Other';
      const mins = Number(p?.minutes);
      const text = cap(p?.text, 300);
      return { kind, text: Number.isFinite(mins) && mins > 0 && mins <= 240 && text ? `${text} (${Math.round(mins)} min)` : text };
    }).filter((p) => p.text);
    const section = course ? checkedSection(courses, course, d?.unit, d?.section) : null;
    if ((d?.unit != null || d?.section != null) && !section) dropped.push(cap(d?.topic, 40) || `card ${i + 1}`);
    if (!section) unclear.add('section');
    const cell = {
      key: `t${i}`, classId, course, date, said: cap(d?.said, 800),
      topic: cap(d?.topic, 120), ican: cleanIcan(d?.ican), parts,
      assessment: cap(d?.assessment, 200), materials: cap(d?.materials, 300), homework: cap(d?.homework, 200), prep: cap(d?.prep, 300),
      section,
    };
    // A field Claude left empty is unclear too: it is highlighted so Matt sees what is missing.
    for (const [id] of TALK_FIELDS) if (id !== 'ican' && (id === 'parts' ? !parts.length : !cell[id])) unclear.add(id);
    cell.unclear = [...unclear];
    if (cell.topic || parts.length || cell.said) cells.push(cell);
  });
  if (dropped.length) notes.push(courses.some((c) => c.units.length) ? `A unit Claude suggested isn't in WorkWork's list, so none was set (${dropped.join(', ')}). Pick one if you want.` : "Units and sections need WorkWork, which this window can't see, so none were set.");
  if (!cells.length) notes.push('No lesson was found in what was said.');
  return { cells, notes };
}

/**
 * The fields a card writes on a lesson of a given template. Matt's template keeps the lesson's parts,
 * assessment, materials and prep in their own fields; homework goes in its own field when the template
 * has one, else into prep. The starting template has an agenda and an objective instead of parts and an
 * I can statement, so those take them. Nothing said is dropped.
 */
export function fieldsFor(tpl, cell) {
  const has = (id) => tpl?.fields.some((f) => f.id === id);
  const kindOf = (kind) => tpl?.fields.find((f) => f.kind === kind)?.id;
  const out = {};
  if (cell.topic) out.topic = cell.topic;
  const ican = kindOf('ican') ?? (has('objective') ? 'objective' : 'ican');
  if (cell.ican) out[ican] = cell.ican;
  const parts = kindOf('parts');
  if (cell.parts?.length) { if (parts) out[parts] = cell.parts; else out[has('agenda') ? 'agenda' : 'lesson'] = partsToText(cell.parts); }
  if (cell.assessment) out.assessment = cell.assessment;
  if (cell.materials) out[kindOf('materials') ?? 'materials'] = cell.materials;
  const prep = [cell.prep, cell.homework && !has('homework') ? `Homework: ${cell.homework}` : ''].filter(Boolean).join('\n');
  if (cell.homework && has('homework')) out.homework = cell.homework;
  if (prep) out[has('prep') ? 'prep' : has('notes') ? 'notes' : 'prep'] = prep;
  return out;
}

/**
 * The lessons to save from reviewed cards. A card with no class, no date, or a date its class doesn't
 * meet is left out, with the reason.
 * @param keep Set of card keys Matt kept
 */
export function talkLessons(cells, { year, lessons = [], keep, now }) {
  const out = [], skipped = [];
  for (const c of cells) {
    if (!keep.has(c.key)) continue;
    const cls = year.classes.find((x) => x.id === c.classId);
    const name = c.topic || 'a card';
    if (!cls) { skipped.push({ key: c.key, reason: `No class was chosen for ${name}.` }); continue; }
    if (!c.date) { skipped.push({ key: c.key, reason: `No day was chosen for ${name}.` }); continue; }
    if (!classDays(year, cls).includes(c.date)) { skipped.push({ key: c.key, reason: `${cls.name} doesn't meet on ${c.date} (a day off, or outside the year).` }); continue; }
    const tpl = year.templates.find((t) => t.id === cls.templateId) ?? year.templates[0];
    const order = lessons.filter((l) => l.classId === cls.id && l.date === c.date).length + out.filter((l) => l.classId === cls.id && l.date === c.date).length;
    const section = c.section && c.section.course === cls.course ? c.section : null;
    const fields = fieldsFor(tpl, c);
    const icanField = tpl?.fields.find((f) => f.kind === 'ican')?.id;
    out.push(newLesson({ classId: cls.id, date: c.date, order, section, fields, drafts: c.ican && icanField ? [icanField] : [], now }));
  }
  return { lessons: out, skipped };
}

/** Read the review form back into the cards. */
export function readTalkForm(form, cells, { courses = [], year } = {}) {
  const keep = new Set(form.getAll('keep').map(String));
  const get = (n, c, d) => (form.has(`${n}:${c.key}`) ? String(form.get(`${n}:${c.key}`)) : d);
  const next = cells.map((c) => {
    const classId = get('class', c, c.classId);
    const course = year?.classes.find((x) => x.id === classId)?.course ?? c.course;
    const sec = get('sec', c, c.section ? `${c.section.unit}|${c.section.code ?? ''}` : '');
    const [u, code] = sec.split('|');
    const parts = form.has(`parts:${c.key}`) ? String(form.get(`parts:${c.key}`)).split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((line) => {
      const m = line.match(/^([A-Za-z][A-Za-z -]{1,20}?)\s*:\s*(.*)$/);
      const kind = m && PART_KINDS.find((k) => k.toLowerCase() === m[1].trim().toLowerCase());
      return kind ? { kind, text: m[2].trim() } : { kind: 'Other', text: line };
    }) : c.parts;
    return {
      ...c, classId, course, date: get('date', c, c.date ?? '') || null,
      topic: get('topic', c, c.topic).trim(), ican: get('ican', c, c.ican).trim(), parts,
      assessment: get('assess', c, c.assessment).trim(), materials: get('mat', c, c.materials).trim(),
      homework: get('hw', c, c.homework).trim(), prep: get('prep', c, c.prep).trim(),
      section: u && course ? checkedSection(courses, course, u, code || null) ?? { course, unit: Number(u), code: code || null } : null,
    };
  });
  return { cells: next, keep, transcript: String(form.get('transcript') ?? '') };
}
