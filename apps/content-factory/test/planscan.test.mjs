/* Scan a week: Claude's reading of Matt's real 12/7/26 planner (a fixture in the asked-for shape) is
 * checked against WorkWork's tree and turned into that week's lessons; Matt's template; I can drafts;
 * starting next year from this one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { commonDaysOff, newYear, newClass, addClass, newLesson, useShullTemplate, defaultTemplate, partsFromText, partsToText, classDays } from '../src/planner/planner.mjs';
import { scanInstructions, guessClass, parseWeekOf, readScan, moveProposal, proposalLessons, cleanIcan, icanRequest, checkedSection } from '../src/planner/planscan.mjs';
import { editorHtml, readEditor, scanHtml, readScanForm, lessonTitle } from '../src/planner/plannerview.mjs';
import { plannerStore } from '../src/planner/plannerstore.mjs';
import { plannerSession } from '../src/planner/plannersession.mjs';
import { fakeDb } from './fakedb.mjs';

const pack = JSON.parse(readFileSync(new URL('../../../packages/rule-pack/rule-pack.json', import.meta.url)));
const courses = ['chemistry', 'physics', 'geology'].map((c) => pack.courses[c]);
const week = JSON.parse(readFileSync(new URL('./fixtures/scan-week-2026-12-07.json', import.meta.url)));
const NOW = '2026-08-01T12:00:00.000Z';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h = { esc, icon: (n) => `<i data-icon="${n}"></i>` };

function year() {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Chemistry', course: 'chemistry', id: 'C' }));
  y = addClass(y, newClass(y, { name: 'Physics', course: 'physics', id: 'P' }));
  y = addClass(y, newClass(y, { name: 'Geology', course: 'geology', id: 'G' }));
  return y;
}
const form = (entries) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return f; };

test("Matt's template: unit and section, topic, I can, the lesson's parts, assessment, materials, prep", () => {
  const y = year();
  assert.equal(y.classes[0].templateId, 'shull');
  assert.deepEqual(y.templates[0].fields.map((f) => f.label), ['Unit and section', 'Lesson topic', 'I can statement', 'The lesson', 'Assessment', 'Materials', 'Videos & viewing notes', 'Video links', 'Prep & reminders']);
  // A year made before it gets the template; its classes move onto it; lessons keep their text.
  const old = { ...y, templates: [defaultTemplate()], classes: y.classes.map((c) => ({ ...c, templateId: 'standard' })) };
  const t = useShullTemplate(old);
  assert.ok(t.changed);
  assert.deepEqual(t.year.templates.map((x) => x.id), ['shull', 'standard']);
  assert.ok(t.year.classes.every((c) => c.templateId === 'shull'));
  assert.equal(useShullTemplate(t.year).changed, false);
  assert.deepEqual(partsFromText('Notes: Naming acids\nlab: Friction lab\nGo over the study guide\n\n'), [{ kind: 'Notes', text: 'Naming acids' }, { kind: 'Lab', text: 'Friction lab' }, { kind: 'Other', text: 'Go over the study guide' }]);
  assert.equal(partsToText([{ kind: 'Notes', text: 'A' }, { kind: 'Other', text: 'B' }]), 'Notes: A\nB');
});

test('the instructions carry the form, the rules and only WorkWork\'s units', () => {
  const s = scanInstructions({ courses });
  assert.match(s, /WEEK OF/);
  assert.match(s, /crossed out/);
  assert.match(s, /arrow/);
  assert.match(s, /3\.5 Friction/);
  assert.match(s, /Never guess/);
  assert.match(scanInstructions({ courses: [] }), /null for every unit/);
});

test("Matt's 12/7 week: every box lands on its course and day, and units are checked against WorkWork", () => {
  assert.equal(parseWeekOf('12/7/26'), '2026-12-07');
  assert.equal(parseWeekOf('12 / 9 / 2026'), '2026-12-07', 'any day of the week gives its Monday');
  assert.equal(parseWeekOf('next week'), null);
  const p = readScan(JSON.stringify(week), { courses });
  assert.equal(p.weekOf, '2026-12-07');
  assert.equal(p.cells.length, 15);
  const cell = (k) => p.cells.find((c) => c.key === k);
  assert.equal(cell('chemistry:5').assessment, 'Naming test');
  assert.deepEqual(cell('chemistry:5').section, { course: 'chemistry', unit: 6, code: '6.3' });
  assert.deepEqual(p.notes, []);
  // A suggested unit WorkWork doesn't have is dropped, never guessed.
  const p2 = readScan(JSON.stringify(week).replace('"unit":6,"section":"6.3"', '"unit":19,"section":"19.3"'), { courses });
  assert.equal(p2.cells.find((c) => c.key === 'chemistry:5').section, null);
  assert.deepEqual(p2.notes, ["A suggested unit isn't in WorkWork's list, so none was set (Chemistry Fri). Pick one if you want."]);
  assert.deepEqual(cell('physics:1').section, { course: 'physics', unit: 3, code: '3.5' });
  assert.equal(cell('physics:1').date, '2026-12-07');
  assert.equal(cell('geology:5').date, '2026-12-11');
  assert.deepEqual(cell('geology:2').parts.map((x) => x.kind), ['Notes', 'Activity']);
  assert.equal(cell('chemistry:1').ican, 'I can name ionic compounds from their formulas.', 'tidied to one sentence');
  assert.equal(cell('chemistry:1').unsure.length, 1);
  assert.deepEqual(checkedSection(courses, 'physics', 3, '9.9'), { course: 'physics', unit: 3, code: null });
  // Claude's answer with prose around it still reads; something else is refused plainly.
  assert.equal(readScan(`Here it is:\n\`\`\`json\n${JSON.stringify(week)}\n\`\`\``, { courses }).cells.length, 15);
  assert.throws(() => readScan('Sorry, I can\'t read that.', { courses }), /expected form/);
  // Without a readable date, the Planner's week is used and Matt is told.
  const nodate = readScan({ ...week, weekOf: 'smudge' }, { courses, weekOf: '2026-12-16' });
  assert.equal(nodate.weekOf, '2026-12-14');
  assert.match(nodate.notes[0], /isn't a date/);
});

test('saving the reviewed week: one lesson per kept box, I can marked draft, a day off left out', () => {
  let y = year();
  y = { ...y, daysOff: [{ from: '2026-12-11', to: '2026-12-11', label: 'Snow day' }] };
  const p = readScan(week, { courses });
  const keep = new Set(p.cells.map((c) => c.key).filter((k) => k !== 'physics:5'));
  const existing = [newLesson({ classId: 'C', date: '2026-12-07', now: NOW })];
  const { lessons, skipped } = proposalLessons(p, { year: y, lessons: existing, classFor: { chemistry: 'C', physics: 'P', geology: '' }, keep, now: NOW });
  assert.equal(lessons.length, 8, 'chemistry Mon–Thu (Fri is a snow day) and physics Mon–Thu');
  assert.ok(skipped.some((s) => /doesn't meet on 2026-12-11/.test(s.reason)));
  assert.ok(skipped.some((s) => /No class was chosen for geology/.test(s.reason)));
  const mon = lessons.find((l) => l.classId === 'C' && l.date === '2026-12-07');
  assert.equal(mon.order, 1, 'added after what was already planned that day; nothing is replaced');
  assert.deepEqual(mon.drafts, ['ican']);
  assert.equal(mon.fields.topic, 'Compound naming: ionic compounds');
  assert.equal(lessonTitle(mon, courses), 'Compound naming: ionic compounds');
  const moved = moveProposal(p, '2026-12-16');
  assert.equal(moved.cells.find((c) => c.key === 'geology:1').date, '2026-12-14');
});

test('the review screen and its form: edits, a changed unit, a day left out', () => {
  const y = year();
  const p = readScan(week, { courses });
  const html = scanHtml(h, { scan: { stage: 'review', proposal: p, classFor: { chemistry: 'C', physics: 'P', geology: 'G' }, keep: p.cells.map((c) => c.key) }, year: y, courses });
  assert.match(html, /Your scanned week/);
  assert.match(html, /Check: the crossed-out heading/);
  assert.equal((html.match(/name="keep"/g) ?? []).length, 15);
  assert.match(scanHtml(h, { scan: { stage: 'reading' }, year: y, courses }), /Reading your week/);
  assert.match(scanHtml(h, { scan: { stage: 'error', message: 'Nope' }, year: y, courses }), /Try another scan/);
  const f = form([['weekOf', '2026-12-07'], ['class:chemistry', 'C'], ['class:physics', 'P'], ['class:geology', 'G'],
    ...p.cells.filter((c) => c.key !== 'geology:5').map((c) => ['keep', c.key]),
    ['topic:chemistry:2', 'Naming acids (edited)'], ['sec:chemistry:2', '4|4.2'], ['parts:chemistry:2', 'Notes: Acids\nLab: none'], ['ican:chemistry:2', 'I can name acids.']]);
  const r = readScanForm(f, p);
  assert.equal(r.keep.has('geology:5'), false);
  const c2 = r.proposal.cells.find((c) => c.key === 'chemistry:2');
  assert.equal(c2.topic, 'Naming acids (edited)');
  assert.deepEqual(c2.section, { course: 'chemistry', unit: 4, code: '4.2' });
  assert.deepEqual(c2.parts, [{ kind: 'Notes', text: 'Acids' }, { kind: 'Lab', text: 'none' }]);
  assert.equal(r.classFor.geology, 'G');
});

test('I can statements: drafted, tidied, and a draft until Matt ticks that he checked it', () => {
  assert.equal(cleanIcan('"name acids using the -ic and -ous rules. Then practice."'), 'I can name acids using the -ic and -ous rules.');
  assert.equal(cleanIcan('i can balance equations'), 'I can balance equations.');
  assert.equal(cleanIcan(''), '');
  assert.match(icanRequest({ course: 'Physics', unit: '3: Forces and Motion', section: '3.5 Friction', topic: 'Friction lab', parts: [{ kind: 'Lab', text: 'Friction lab' }] }), /3\.5 Friction[\s\S]*Lab: Friction lab/);
  const y = year();
  const l = newLesson({ classId: 'C', date: '2026-12-08', fields: { topic: 'Naming acids', ican: 'I can name acids.', lesson: [{ kind: 'Notes', text: 'Acids' }] }, drafts: ['ican'], now: NOW });
  const html = editorHtml(h, { year: y, lesson: l, courses, resources: [] });
  assert.match(html, /I've checked this I can statement/);
  assert.match(html, /Notes: Acids/);
  assert.match(html, /data-act="pl-ican"/);
  const keepDraft = readEditor(form([['f:ican', 'I can name acids.'], ['f:lesson', 'Notes: Acids\nActivity: Worksheet']]), { lesson: l, year: y });
  assert.deepEqual(keepDraft.drafts, ['ican']);
  assert.deepEqual(keepDraft.fields.lesson, [{ kind: 'Notes', text: 'Acids' }, { kind: 'Activity', text: 'Worksheet' }]);
  assert.deepEqual(readEditor(form([['f:ican', 'I can name acids.'], ['ican-ok', 'on']]), { lesson: l, year: y }).drafts, []);
});

test('a session saves a scanned week, then starts next year from this one without touching it', async () => {
  const f = fakeDb();
  let t = Date.parse(NOW);
  const now = () => new Date(t += 1000).toISOString();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  for (const c of ['chemistry', 'physics', 'geology']) await s.addClass({ name: c[0].toUpperCase() + c.slice(1), course: c });
  const classFor = Object.fromEntries(s.state.year.classes.map((c) => [c.course, c.id]));
  const p = readScan(week, { courses });
  const { lessons } = proposalLessons(p, { year: s.state.year, lessons: s.state.lessons, classFor, keep: new Set(p.cells.map((c) => c.key)), now: now() });
  const r = await s.addLessons(lessons);
  assert.ok(r.ok, r.message);
  assert.equal(r.added, 15);
  const before = JSON.stringify((await plannerStore(f.db, 'u1').lessons('2026-2027')).map((l) => [l.id, l.date]).sort());
  assert.equal((await s.startNextYear({ start: '2026-09-01', end: '2027-05-30' })).ok, false, 'same year id is refused');
  const n = await s.startNextYear({ start: '2027-08-23', end: '2028-06-01' });
  assert.ok(n.ok, n.message);
  assert.equal(n.copied, 15);
  assert.equal(s.state.year.id, '2027-2028');
  assert.deepEqual(s.state.years.map((y) => y.id), ['2026-2027', '2027-2028']);
  assert.ok(s.state.lessons.every((l) => l.fromLesson && l.status === 'planned'));
  // Copies follow unit order: physics 3.4 (combined forces) before 3.5 (friction).
  const phys = s.state.year.classes.find((c) => c.course === 'physics');
  const days = classDays(s.state.year, phys);
  const seq = s.state.lessons.filter((l) => l.classId === phys.id).sort((a, b) => a.date.localeCompare(b.date));
  assert.equal(seq[0].fields.topic, 'Combined forces');
  assert.equal(seq[0].date, days[0]);
  assert.equal(JSON.stringify((await plannerStore(f.db, 'u1').lessons('2026-2027')).map((l) => [l.id, l.date]).sort()), before, 'this year is unchanged');
  const back = await s.openYear('2026-2027');
  assert.ok(back.ok);
  assert.equal(s.state.year.id, '2026-2027');
  assert.equal(s.state.lessons.length, 15);
});

test('a class saved with the wrong course still gets its scanned row, and its course can be fixed', async () => {
  // Matt added "Physics" but left the Course dropdown on Chemistry.
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Chemistry - 2nd Period', course: 'chemistry', id: 'C' }));
  y = addClass(y, newClass(y, { name: 'Physics', course: 'chemistry', id: 'P' }));
  y = addClass(y, newClass(y, { name: 'Geology', course: 'geology', id: 'G' }));
  assert.equal(guessClass(y, 'chemistry'), 'C', 'the one whose name and course agree comes first');
  assert.equal(guessClass(y, 'physics'), 'P', 'matched by its name');
  assert.equal(guessClass(y, 'geology'), 'G');
  assert.equal(guessClass({ classes: [] }, 'physics'), '');
  const p = readScan(week, { courses });
  const html = scanHtml(h, { scan: { stage: 'review', proposal: p, classFor: { chemistry: 'C', physics: 'P', geology: 'G' }, keep: p.cells.map((c) => c.key) }, year: y, courses });
  assert.match(html, /<option value="P" selected>Physics<\/option>/, 'every class is offered under each course');
  const f = fakeDb();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now: () => '2026-08-02T00:00:00.000Z' });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Physics', course: 'chemistry' });
  const id = s.state.year.classes[0].id;
  // Edit it: the right course, a new name, and fewer days. A lesson on a dropped day stays put.
  const lesson = (await s.addLesson({ classId: id, date: '2026-08-26' })).lesson;
  const r = await s.updateClass(id, { name: 'Physics – Period 4', course: 'physics', meets: [1, 3] });
  assert.ok(r.ok, r.message);
  assert.deepEqual(s.state.year.classes[0], { ...s.state.year.classes[0], name: 'Physics – Period 4', course: 'physics', meets: [1, 3] });
  assert.equal(r.stranded, 0, 'Wednesday is still a meeting day');
  const r2 = await s.updateClass(id, { meets: [1, 5] });
  assert.equal(r2.stranded, 1);
  assert.match(r2.message, /1 lesson is on days it no longer meets/);
  assert.equal(s.state.lessons[0].date, lesson.date, 'the lesson was not moved');
  assert.equal((await s.updateClass(id, { meets: [] })).ok, false);
  assert.equal((await s.updateClass(id, { name: '  ' })).ok, false);
  assert.equal((await s.updateClass('nope', { name: 'x' })).ok, false);
  const again = plannerSession(plannerStore(f.db, 'u1'));
  await again.load();
  assert.equal(again.state.year.classes[0].name, 'Physics – Period 4', 'saved for the other computer too');
});

test('a double click cannot double-add; exact copies are found and removed; removed lessons come back', async () => {
  const f = fakeDb();
  let t = 0;
  const s = plannerSession(plannerStore(f.db, 'u1'), { now: () => `2026-08-02T00:00:${String(t++).padStart(2, '0')}.000Z` });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Physics', course: 'physics' });
  const id = s.state.year.classes[0].id;
  const mk = (n) => newLesson({ classId: id, date: '2026-08-26', fields: { topic: n }, now: NOW });
  // The same lessons offered twice (a second click on "Add these lessons"): the second adds nothing.
  assert.equal((await s.addLessons([mk('Friction')])).added, 1);
  const again = await s.addLessons([mk('Friction')]);
  assert.equal(again.added, 0);
  assert.match(again.message, /already in the plan/);
  assert.equal(s.state.lessons.length, 1);
  // Duplicates that already exist: found, the oldest kept, the extras removed (not deleted).
  await s.saveLesson((await s.addLesson({ classId: id, date: '2026-08-26' })).lesson.id, { fields: { topic: 'Friction' } });
  assert.equal(s.duplicates().length, 1);
  const r = await s.removeDuplicates();
  assert.equal(r.removed.length, 1);
  assert.equal(s.state.lessons.length, 1);
  assert.equal(s.state.removed.length, 1);
  assert.equal(s.duplicates().length, 0);
  // A removed lesson is still stored, stays out of a reload, and can be put back.
  const gone = s.state.removed[0].id;
  const reload = plannerSession(plannerStore(f.db, 'u1'));
  await reload.load();
  assert.equal(reload.state.lessons.length, 1);
  assert.equal(reload.state.removed.length, 1);
  assert.ok((await s.restoreLessons([gone])).ok);
  assert.equal(s.state.lessons.length, 2);
  // Different content is never a duplicate.
  await s.saveLesson(gone, { fields: { topic: 'Tension' } });
  assert.equal(s.duplicates().length, 0);
  // Checking a drafted I can statement clears the mark, and only for lessons that have one.
  const d = (await s.addLessons([newLesson({ classId: id, date: '2026-08-31', fields: { ican: 'I can x.' }, drafts: ['ican'], now: NOW })]));
  const did = s.state.lessons.find((l) => l.drafts?.length).id;
  assert.ok((await s.approve([did])).ok);
  assert.equal(s.state.lessons.find((l) => l.id === did).drafts, undefined);
  assert.equal((await s.approve([did])).ok, false);
});

test('dragging a lesson to a day: empty day, replace, bump forward, bump back, other classes untouched', async () => {
  const f = fakeDb();
  let t = 0;
  const s = plannerSession(plannerStore(f.db, 'u1'), { now: () => `2026-08-02T00:00:${String(t++).padStart(2, '0')}.000Z` });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Physics', course: 'physics', meets: [1, 2, 3, 4, 5] });
  await s.addClass({ name: 'Geology', course: 'geology', meets: [1, 2, 3, 4, 5] });
  const [P, G] = s.state.year.classes.map((c) => c.id);
  const days = ['2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27'];
  const add = async (classId, date, topic) => (await s.addLessons([newLesson({ classId, date, fields: { topic }, now: NOW })])) && s.state.lessons.find((l) => l.classId === classId && l.fields.topic === topic);
  const a = await add(P, days[0], 'A'), b = await add(P, days[1], 'B'), c = await add(P, days[2], 'C'), g = await add(G, days[1], 'G');
  const date = (l) => s.state.lessons.find((x) => x.id === l.id).date;
  // An empty day: just moved.
  assert.ok((await s.moveLesson({ lessonId: a.id, date: days[3], mode: 'move' })).ok);
  assert.equal(date(a), days[3]);
  // Onto B with no choice made: refused, nothing changes.
  assert.equal((await s.moveLesson({ lessonId: a.id, date: days[1] })).ok, false);
  assert.equal(date(a), days[3]);
  // Bump forward: B and the later lessons (C, and A's old day is empty) move one class day.
  assert.ok((await s.moveLesson({ lessonId: a.id, date: days[1], mode: 'forward' })).ok);
  assert.equal(date(a), days[1]); assert.equal(date(b), days[2]); assert.equal(date(c), days[3]);
  assert.equal(date(g), days[1], 'another class is not touched');
  // Bump back: B moves one class day earlier; A takes its day.
  assert.ok((await s.moveLesson({ lessonId: c.id, date: days[2], mode: 'back' })).ok);
  assert.equal(date(c), days[2]); assert.equal(date(b), days[1], 'B moved back onto A\'s day (a day may hold two)');
  // Replace: the lesson there is removed, kept, and can be put back.
  const r = await s.moveLesson({ lessonId: c.id, date: days[1], mode: 'replace' });
  assert.equal(r.removed.length, 2);
  assert.deepEqual(s.state.lessons.filter((l) => l.classId === P).map((l) => l.id), [c.id]);
  assert.equal(s.state.removed.length, 2);
  assert.ok((await s.restoreLessons(r.removed)).ok);
  // Only the lesson's own class days; a taught lesson stays.
  assert.equal((await s.moveLesson({ lessonId: c.id, date: '2026-08-29' })).ok, false, 'a Saturday');
  await s.saveLesson(g.id, { status: 'taught' });
  assert.equal((await s.moveLesson({ lessonId: g.id, date: days[3] })).ok, false);
});

test('common days off are worked out for the year, can be added once, and a day off can be edited and removed', async () => {
  const y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  const list = commonDaysOff(y);
  const find = (id) => list.find((c) => c.id === id);
  assert.equal(find('labor-2026').from, '2026-09-07');
  assert.deepEqual([find('thanksgiving-2026').from, find('thanksgiving-2026').to], ['2026-11-25', '2026-11-27']);
  assert.equal(find('mlk-2027').from, '2027-01-18');
  assert.deepEqual([find('spring-2027').from, find('spring-2027').to], ['2027-03-22', '2027-03-26'], 'the week of Good Friday 2027');
  assert.equal(find('memorial-2027').from, '2027-05-31');
  assert.ok(!list.some((c) => c.from < y.start || c.from > y.end), 'only days inside the year');
  const f = fakeDb();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now: () => NOW });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Physics', course: 'physics', meets: [1, 2, 3, 4, 5] });
  const id = s.state.year.classes[0].id;
  await s.addLessons([newLesson({ classId: id, date: '2026-11-26', fields: { topic: 'Friction' }, now: NOW }), newLesson({ classId: id, date: '2026-11-30', fields: { topic: 'Tension' }, now: NOW })]);
  assert.equal((await s.addCommonDaysOff([])).ok, false);
  const r = await s.addCommonDaysOff(['labor-2026', 'thanksgiving-2026'], { movePlan: true });
  assert.ok(r.ok, r.message);
  assert.equal(s.state.year.daysOff.length, 2);
  assert.ok(commonDaysOff(s.state.year).find((c) => c.id === 'labor-2026').added);
  assert.equal((await s.addCommonDaysOff(['labor-2026'])).ok, false, 'already there');
  assert.equal(s.state.lessons.find((l) => l.fields.topic === 'Friction').date, '2026-12-02', 'three class days (Labor Day, and Wed and Thu of Thanksgiving) were lost before it, so it lands three class days later');
  // Edit and remove.
  assert.ok((await s.updateDaysOff('2026-09-07', { from: '2026-09-08', to: '2026-09-08', label: 'Fair day' })).ok);
  assert.equal(s.state.year.daysOff[0].label, 'Fair day');
  assert.equal((await s.updateDaysOff('nope', { from: '2026-09-08' })).ok, false);
  assert.ok((await s.removeDaysOff('2026-09-08')).ok);
  assert.equal(s.state.year.daysOff.length, 1);
});

test('importing chosen lessons of a stored year into a class of another year', async () => {
  const f = fakeDb();
  let t = 0;
  const s = plannerSession(plannerStore(f.db, 'u1'), { now: () => `2026-08-02T00:00:${String(t++).padStart(2, '0')}.000Z` });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Chemistry', course: 'chemistry', meets: [1, 2, 3, 4, 5] });
  const old = s.state.year.id, oldClass = s.state.year.classes[0].id;
  const sec = (u, code) => ({ course: 'chemistry', unit: u, code });
  const mk = (date, topic, section) => newLesson({ classId: oldClass, date, fields: { topic, ican: `I can ${topic}.` }, section, now: NOW });
  // Planned out of order on purpose: import follows unit and section order, not the old dates.
  await s.addLessons([mk('2026-08-24', 'Unit 2 first', sec(2, '2.1')), mk('2026-08-25', 'Unit 1 only', sec(1, '1.1')), mk('2026-08-26', 'Unit 1 more', sec(1, '1.2')), mk('2026-08-27', 'Unit 3', sec(3, '3.1'))]);
  const before = structuredClone(s.state.lessons);
  // The next year, with a break to skip.
  assert.ok((await s.createYear({ start: '2027-08-23', end: '2028-06-01' })).ok);
  const next = s.state.year;
  assert.notEqual(next.id, old);
  await s.addClass({ name: 'Chemistry – Period 3', course: 'chemistry', meets: [1, 2, 3, 4, 5] });
  await s.addDaysOff({ from: '2027-08-24', label: 'Teacher day' });
  const target = s.state.year.classes[0].id;
  const src = await s.readYear(old);
  assert.ok(src.ok);
  assert.equal(src.lessons.length, 4);
  assert.equal(s.importStart(target), '2027-08-23', 'an empty class starts on its first day');
  // Only Units 1 and 2: three lessons, Unit 1 first, the day off skipped.
  const pick = src.lessons.filter((l) => l.fields.topic !== 'Unit 3').map((l) => l.id);
  const r = await s.importLessons({ sourceLessons: src.lessons, sourceClassId: oldClass, ids: pick, targetClassId: target, from: null });
  assert.ok(r.ok, r.message);
  assert.equal(r.added, 3);
  const got = s.state.lessons.filter((l) => l.classId === target).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(got.map((l) => l.fields.topic), ['Unit 1 only', 'Unit 1 more', 'Unit 2 first']);
  assert.deepEqual(got.map((l) => l.date), ['2027-08-23', '2027-08-25', '2027-08-26'], 'the teacher day (24th) is skipped');
  assert.ok(got.every((l) => l.status === 'planned' && l.fromLesson && l.fields.ican));
  assert.equal(s.importStart(target), '2027-08-27', 'the next import starts after the last lesson');
  // Importing the same lessons again adds nothing; a later one goes after.
  assert.equal((await s.importLessons({ sourceLessons: src.lessons, sourceClassId: oldClass, ids: pick, targetClassId: target })).added, 0);
  const r2 = await s.importLessons({ sourceLessons: src.lessons, sourceClassId: oldClass, ids: src.lessons.map((l) => l.id), targetClassId: target, from: s.importStart(target) });
  assert.equal(r2.added, 1);
  assert.equal(s.state.lessons.find((l) => l.fields.topic === 'Unit 3' && l.classId === target).date, '2027-08-27');
  // The stored year did not change.
  const again = await s.readYear(old);
  assert.deepEqual(again.lessons.map((l) => [l.id, l.date]).sort(), before.map((l) => [l.id, l.date]).sort());
  assert.equal((await s.importLessons({ sourceLessons: src.lessons, sourceClassId: oldClass, ids: [], targetClassId: target })).ok, false);
});

test('pasting a lesson appends an independent planned copy with its outline and attachments', async () => {
  const store = plannerStore(fakeDb().db, 'teacher');
  const session = plannerSession(store);
  await session.createYear({ start: '2026-08-24', end: '2027-06-03' });
  for (const name of ['Geology A', 'Geology B']) await session.addClass({ name, course: 'geology' });
  const [first, second] = session.state.year.classes;
  const source = await session.addLesson({ classId: first.id, date: '2026-08-24' });
  const fields = { topic: 'Plate tectonics', ican: 'Explain mountain formation', lesson: [{ kind: 'Video', text: 'Everest' }], videos: 'Pause at the uplift diagram', videoLinks: 'https://example.org/lesson' };
  const { lesson } = await session.saveLesson(source.lesson.id, { fields, status: 'taught', resources: ['worksheet'], standards: ['standard-one'] });
  const destination = { classId: second.id, date: '2026-08-25' };
  const existing = await session.addLesson(destination);
  const copy = await session.addLesson({ ...destination, copy: lesson });
  assert.ok(copy.ok);
  assert.notEqual(copy.lesson.id, lesson.id);
  assert.equal(copy.lesson.status, 'planned');
  assert.ok(copy.lesson.order > existing.lesson.order);
  assert.deepEqual(copy.lesson.fields, fields);
  assert.deepEqual(copy.lesson.resources, lesson.resources);
  assert.deepEqual(copy.lesson.standards, lesson.standards);
  await session.saveLesson(copy.lesson.id, { fields: { ...fields, topic: 'Follow-up' } });
  const reopened = plannerSession(store);
  await reopened.load();
  assert.equal(reopened.state.lessons.find((l) => l.id === lesson.id).fields.topic, 'Plate tectonics');
  assert.equal(reopened.state.lessons.find((l) => l.id === copy.lesson.id).fields.topic, 'Follow-up');
});
