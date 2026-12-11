/* The Planner's views and its working copy (playbook D2), against the real course tree from the rule
 * pack and the fake artifact database. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newYear, newClass, addClass, newLesson, addDaysOff, setShortDay, classDays } from '../src/planner/planner.mjs';
import { weekModel, dayModel, monthModel, todayModel, lessonTitle, resourcesFor, needsMaking, nextFreeDay, dayLabel, plannerHtml, editorHtml, readEditor, todayHtml } from '../src/planner/plannerview.mjs';
import { plannerStore } from '../src/planner/plannerstore.mjs';
import { plannerSession } from '../src/planner/plannersession.mjs';
import { fakeDb } from './fakedb.mjs';

const pack = JSON.parse(readFileSync(new URL('../../../packages/rule-pack/rule-pack.json', import.meta.url)));
const courses = ['chemistry', 'physics', 'geology'].map((c) => pack.courses[c]).filter(Boolean);
const chem = pack.courses.chemistry;
const unit = chem.units.find((u) => u.sections.length >= 2);
const NOW = '2026-08-01T12:00:00.000Z';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h = { esc, icon: (n) => `<i data-icon="${n}"></i>` };

function year() {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Chemistry – Period 2', course: 'chemistry', id: 'C2' }));
  y = addClass(y, newClass(y, { name: 'Physics – Period 4', course: 'physics', meets: [1, 3, 5], id: 'P4' }));
  y = addDaysOff(y, { from: '2026-09-07', label: 'Labor Day' });
  y = setShortDay(y, { date: '2026-08-26', label: 'Early release', minutes: 30 });
  return y;
}

test('week view: days across, classes down; days off and days a class doesn\'t meet are shown as such', () => {
  const y = year();
  const ls = [newLesson({ classId: 'C2', date: '2026-08-24', section: { course: 'chemistry', unit: unit.number, code: unit.sections[0].code }, id: 'L1', now: NOW })];
  const w = weekModel(y, ls, '2026-08-26');
  assert.equal(w.monday, '2026-08-24');
  assert.deepEqual(w.days.map((d) => d.label), ['Mon 24 Aug', 'Tue 25 Aug', 'Wed 26 Aug', 'Thu 27 Aug', 'Fri 28 Aug']);
  assert.equal(w.days[2].short, 'Early release (30 min)');
  assert.equal(w.prev, null, 'the first week has no week before it');
  assert.equal(w.next, '2026-08-31');
  assert.deepEqual(w.rows.map((r) => r.cls.id), ['C2', 'P4']);
  assert.deepEqual(w.rows[1].cells.map((c) => c.meets), [true, false, true, false, true]);
  assert.deepEqual(w.rows[0].cells[0].lessons.map((l) => l.id), ['L1']);
  const labor = weekModel(y, [], '2026-09-08');
  assert.equal(labor.days[0].off, 'Labor Day');
  assert.ok(labor.rows.every((r) => !r.cells[0].meets));
});

test('day and month views; Today finds the next teaching day', () => {
  const y = year();
  const d = dayModel(y, [], '2026-09-04');
  assert.equal(d.next, '2026-09-08', 'Labor Day is skipped');
  assert.deepEqual(d.rows.map((r) => r.meets), [true, true]);
  const m = monthModel(y, [newLesson({ classId: 'P4', date: '2026-09-02', id: 'L2', now: NOW })], '2026-09-15');
  assert.equal(m.title, 'September 2026');
  assert.equal(m.weeks[0][0].date, '2026-08-31');
  assert.equal(m.weeks.flat().find((x) => x.date === '2026-09-02').classes[0].cls.id, 'P4');
  assert.equal(m.prev, '2026-08-24', 'August is clamped to the first day');
  const t = todayModel(y, [], '2026-09-05');
  assert.equal(t.date, '2026-09-08');
  assert.match(t.label, /Next teaching day: Tue 8 Sep/);
  assert.equal(todayModel(y, [], '2026-09-08').label, 'Today');
  assert.equal(todayModel(y, [], '2027-07-01').date, null);
  assert.equal(dayLabel('2027-01-04'), 'Mon 4 Jan');
});

test('lesson names come from WorkWork\'s tree; resources only from the library; Make it when none exist', () => {
  const s0 = unit.sections[0], s1 = unit.sections[1];
  const l = newLesson({ classId: 'C2', section: { course: 'chemistry', unit: unit.number, code: s0.code }, now: NOW });
  assert.equal(lessonTitle(l, courses), `${s0.code} ${s0.title}`);
  assert.equal(lessonTitle(newLesson({ classId: 'C2', fields: { objective: 'Balance equations' }, now: NOW }), courses), 'Balance equations');
  assert.equal(lessonTitle(newLesson({ classId: 'C2', now: NOW }), courses), 'Lesson');
  const resources = [{ resourceId: 'r1', title: `${s0.code} Practice Set`, course: 'chemistry', unit: unit.number, sections: [s0.code], type: 'Practice_Set', files: [] }];
  assert.deepEqual(resourcesFor(resources, l.section).map((r) => r.resourceId), ['r1']);
  assert.equal(needsMaking(resources, l.section), false);
  assert.equal(needsMaking(resources, { course: 'chemistry', unit: unit.number, code: s1.code }), true);
  assert.equal(needsMaking(resources, null), false);
});

test('the editor shows the class template in order, reads back, and never offers made-up standards', () => {
  // The starting template (Matt's own SHULL template is tested in planscan.test.mjs).
  const y0 = year();
  const y = { ...y0, classes: y0.classes.map((c) => ({ ...c, templateId: 'standard' })) };
  const s0 = unit.sections[0];
  const l = newLesson({ classId: 'C2', date: '2026-08-24', section: { course: 'chemistry', unit: unit.number, code: s0.code }, fields: { objective: 'Use <b>care</b>' }, id: 'L1', now: NOW });
  const html = editorHtml(h, { year: y, lesson: l, courses, resources: [] });
  const order = ['Objective', 'Standards', 'Unit and section', 'Warm-up', 'Agenda and activities', 'Materials and resources', 'Assessment', 'Homework', 'Differentiation', 'Notes'].map((x) => html.indexOf(`>${x}<`));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), 'fields in template order');
  assert.ok(html.includes('Use &lt;b&gt;care&lt;/b&gt;'), 'text is escaped');
  assert.ok(html.includes('data-act="pl-make"'), 'Make it, since nothing is filed');
  assert.match(html, /never typed in or guessed/);
  const f = new FormData();
  const form = new Map([['f:objective', 'New'], ['unit', String(unit.number)], ['section', s0.code], ['status', 'taught']]);
  for (const [k, v] of form) f.append(k, v);
  assert.deepEqual(readEditor(f, { lesson: l, year: y }), { fields: { objective: 'New' }, section: { course: 'chemistry', unit: unit.number, code: s0.code }, status: 'taught', drafts: [] });
});

test('the whole tab: first run asks for the year; then the week, the unscheduled shelf and the Today card', () => {
  assert.match(plannerHtml(h, { year: null, courses }), /Start your school year/);
  assert.match(plannerHtml(h, { unavailable: 'Sign in' }), /Sign in/);
  const y = year();
  const ls = [newLesson({ classId: 'C2', date: '2026-08-24', id: 'L1', now: NOW }), newLesson({ classId: 'C2', date: null, id: 'L9', now: NOW })];
  const html = plannerHtml(h, { year: y, lessons: ls, date: '2026-08-24', courses, resources: [], view: 'week' });
  assert.match(html, /Week of Mon 24 Aug/);
  assert.match(html, /Unscheduled/);
  assert.equal((html.match(/data-act="pl-open"/g) ?? []).length, 2);
  assert.match(todayHtml(h, { year: y, lessons: ls, today: '2026-08-24', courses }), /Chemistry – Period 2/);
  assert.match(todayHtml(h, { year: null }), /Set up your school year/);
});

test('session: a year, a class, lessons; bump and a snow day save every moved lesson', async () => {
  const f = fakeDb();
  let t = Date.parse(NOW);
  const now = () => new Date(t += 1000).toISOString();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now });
  assert.ok((await s.load()).ok);
  assert.equal(s.state.year, null);
  assert.ok((await s.createYear({ start: '2026-08-24', end: '2027-06-03' })).ok);
  assert.equal((await s.createYear({ start: '2026-08-24', end: '2027-06-03' })).ok, false, 'one year per id');
  assert.ok((await s.addClass({ name: 'Chemistry – Period 2', course: 'chemistry' })).ok);
  const cls = s.state.year.classes[0];
  const days = classDays(s.state.year, cls);
  for (let i = 0; i < 3; i++) assert.ok((await s.addLesson({ classId: cls.id })).ok);
  assert.deepEqual(s.state.lessons.map((l) => l.date), days.slice(0, 3), 'each lands on the next free day');
  const [a, b] = s.state.lessons;
  const r = await s.bump({ lessonId: b.id, by: 1, all: true });
  assert.ok(r.ok, r.message);
  assert.match(r.message, /2 lessons moved forward 1 class day/);
  assert.deepEqual(s.state.lessons.map((l) => l.date), [days[0], days[2], days[3]]);
  const snow = await s.addDaysOff({ from: days[0], label: 'Snow day', cancel: true });
  assert.ok(snow.ok, snow.message);
  assert.deepEqual(s.state.lessons.map((l) => l.date), [days[1], days[3], days[4]]);
  // A fresh session (the other computer) sees exactly the same.
  const other = plannerSession(plannerStore(f.db, 'u1'), { now });
  await other.load();
  assert.deepEqual(other.state.lessons.map((l) => l.date).sort(), s.state.lessons.map((l) => l.date).sort());
  assert.equal(other.state.year.daysOff[0].label, 'Snow day');
  assert.ok(a);
});

test('session: an edit made on the other computer is never overwritten; Matt chooses', async () => {
  const f = fakeDb();
  let t = Date.parse(NOW);
  const now = () => new Date(t += 1000).toISOString();
  const home = plannerSession(plannerStore(f.db, 'u1'), { now });
  await home.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await home.addClass({ name: 'Chem', course: 'chemistry' });
  const { lesson } = await home.addLesson({ classId: home.state.year.classes[0].id });
  const school = plannerSession(plannerStore(f.db, 'u1'), { now });
  await school.load();
  assert.ok((await home.saveLesson(lesson.id, { fields: { objective: 'home' } })).ok);
  const r = await school.saveLesson(lesson.id, { fields: { objective: 'school' } });
  assert.equal(r.ok, false);
  assert.equal(r.conflict.fields.objective, 'home');
  assert.equal(school.state.lessons[0].fields.objective, undefined, 'the session copy is unchanged until Matt chooses');
  const k = await school.keepMine(r.mine, r.conflict);
  assert.ok(k.ok);
  const reread = plannerSession(plannerStore(f.db, 'u1'), { now });
  await reread.load();
  assert.equal(reread.state.lessons[0].fields.objective, 'school');
  // Resources attach by id, once each.
  assert.ok((await school.setResources(lesson.id, ['r1', 'r1', 'r2'])).ok);
  assert.deepEqual(school.state.lessons[0].resources, ['r1', 'r2']);
  assert.equal(nextFreeDay(school.state.year, school.state.lessons, school.state.year.classes[0]), classDays(school.state.year, school.state.year.classes[0])[1]);
});

/* WorkWork renumbering units (SHULL-CHG-0172: Chemistry U7 The Mole and U8 Chemical Reactions swap). */
const beforeSwap = [{ slug: 'chemistry', name: 'Chemistry', units: [
  { number: 6, title: 'Nomenclature', sections: [{ code: '6.1', title: 'Ionic Names' }] },
  { number: 7, title: 'The Mole & Chemical Quantities', sections: [{ code: '7.1', title: 'Mathematical Tools' }, { code: '7.3', title: 'Mole Conversions' }, { code: '7.6', title: 'Old Thing' }] },
  { number: 8, title: 'Chemical Reactions', sections: [{ code: '8.2', title: 'Balancing Equations' }] },
] }];
const afterSwap = [{ slug: 'chemistry', name: 'Chemistry', units: [
  { number: 6, title: 'Nomenclature', sections: [{ code: '6.1', title: 'Ionic Names' }] },
  { number: 7, title: 'Chemical Reactions', sections: [{ code: '7.2', title: 'Balancing Equations' }] },
  { number: 8, title: 'The Mole & Chemical Quantities', sections: [{ code: '8.1', title: 'Mathematical Tools' }, { code: '8.3', title: 'Mole Conversions' }] },
] }];

test('renumbering: detected by exact title, lessons follow only when Matt says so', async () => {
  const f = fakeDb();
  let t = Date.parse(NOW);
  const now = () => new Date(t += 1000).toISOString();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Chem', course: 'chemistry' });
  const cls = s.state.year.classes[0].id;
  const add = async (section) => { const { lesson } = await s.addLesson({ classId: cls }); await s.saveLesson(lesson.id, { section }); return lesson.id; };
  const mole = await add({ course: 'chemistry', unit: 7, code: '7.3' });
  const rx = await add({ course: 'chemistry', unit: 8, code: '8.2' });
  const nom = await add({ course: 'chemistry', unit: 6, code: '6.1' });
  const old = await add({ course: 'chemistry', unit: 7, code: '7.6' });

  // First look: the year records what it was planned against; nothing to offer.
  assert.ok((await s.checkCurriculum(beforeSwap)).ok);
  assert.equal(s.state.renumber, null);
  assert.ok(s.state.year.curriculum.length === 3);
  // The fallback list with no units never records or offers anything.
  await s.checkCurriculum([{ slug: 'chemistry', name: 'Chemistry', units: [] }]);
  assert.equal(s.state.renumber, null);

  // WorkWork swaps the units.
  assert.ok((await s.checkCurriculum(afterSwap)).ok);
  const R = s.state.renumber;
  assert.deepEqual(R.moves.map((m) => [m.from, m.to]).sort(), [[7, 8], [8, 7]]);
  assert.deepEqual(R.changed.map((l) => l.id).sort(), [mole, rx].sort());
  assert.deepEqual(R.stuck.map((l) => l.id), [old], 'a retired section is listed, not guessed');
  const html = plannerHtml(h, { year: s.state.year, lessons: s.state.lessons, courses: afterSwap, renumber: R, date: '2026-08-24' });
  assert.match(html, /data-renumber/);
  assert.match(html, /The Mole &amp; Chemical Quantities moved from Unit 7 to Unit 8/);
  assert.equal(s.state.lessons.find((l) => l.id === mole).section.unit, 7, 'nothing changed before applying');

  const r = await s.applyRenumber();
  assert.ok(r.ok, r.message);
  const sec = (id) => s.state.lessons.find((l) => l.id === id).section;
  assert.deepEqual(sec(mole), { course: 'chemistry', unit: 8, code: '8.3' });
  assert.deepEqual(sec(rx), { course: 'chemistry', unit: 7, code: '7.2' });
  assert.deepEqual(sec(nom), { course: 'chemistry', unit: 6, code: '6.1' });
  assert.deepEqual(sec(old), { course: 'chemistry', unit: 7, code: '7.6' });
  assert.equal(s.state.renumber, null);

  // The other computer sees the moved lessons, and isn't offered the same change again.
  const other = plannerSession(plannerStore(f.db, 'u1'), { now });
  await other.load();
  assert.deepEqual(other.state.lessons.find((l) => l.id === mole).section, { course: 'chemistry', unit: 8, code: '8.3' });
  await other.checkCurriculum(afterSwap);
  assert.equal(other.state.renumber, null);
});

test('renumbering: Leave them keeps the lessons and stops the offer', async () => {
  const f = fakeDb();
  let t = Date.parse(NOW);
  const now = () => new Date(t += 1000).toISOString();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Chem', course: 'chemistry' });
  const { lesson } = await s.addLesson({ classId: s.state.year.classes[0].id });
  await s.saveLesson(lesson.id, { section: { course: 'chemistry', unit: 7, code: '7.1' } });
  await s.checkCurriculum(beforeSwap);
  await s.checkCurriculum(afterSwap);
  assert.ok(s.state.renumber);
  assert.ok((await s.dismissRenumber()).ok);
  assert.equal(s.state.lessons[0].section.unit, 7);
  await s.checkCurriculum(afterSwap);
  assert.equal(s.state.renumber, null);
});

/* A section moved on its own (the Curriculum board, plan §11): Physics 3.5 Friction into Unit 4. */
test('renumbering: a section moved to another unit is followed by its exact title, once Matt says so', async () => {
  const before = [{ slug: 'physics', name: 'Physics', units: [
    { number: 3, title: 'Forces and Motion', sections: [{ code: '3.4', title: 'Net Force' }, { code: '3.5', title: 'Friction' }] },
    { number: 4, title: 'Work, Energy & Power', sections: [{ code: '4.1', title: 'Work & Power' }, { code: '4.2', title: 'Kinetic Energy' }] },
  ] }];
  const after = [{ slug: 'physics', name: 'Physics', units: [
    { number: 3, title: 'Forces and Motion', sections: [{ code: '3.4', title: 'Net Force' }] },
    { number: 4, title: 'Work, Energy & Power', sections: [{ code: '4.1', title: 'Work & Power' }, { code: '4.2', title: 'Friction' }, { code: '4.3', title: 'Kinetic Energy' }] },
  ] }];
  const f = fakeDb();
  let t = Date.parse(NOW);
  const now = () => new Date(t += 1000).toISOString();
  const s = plannerSession(plannerStore(f.db, 'u1'), { now });
  await s.createYear({ start: '2026-08-24', end: '2027-06-03' });
  await s.addClass({ name: 'Phys', course: 'physics' });
  const cls = s.state.year.classes[0].id;
  const add = async (section) => { const { lesson } = await s.addLesson({ classId: cls }); await s.saveLesson(lesson.id, { section }); return lesson.id; };
  const fr = await add({ course: 'physics', unit: 3, code: '3.5' });
  const ke = await add({ course: 'physics', unit: 4, code: '4.2' });
  const nf = await add({ course: 'physics', unit: 3, code: '3.4' });
  await s.checkCurriculum(before);
  await s.checkCurriculum(after);
  const R = s.state.renumber;
  assert.deepEqual(R.moves, []);
  assert.deepEqual(R.sections.map((m) => `${m.from}>${m.to}`).sort(), ['3.5>4.2', '4.2>4.3']);
  assert.deepEqual(R.changed.map((l) => l.id).sort(), [fr, ke].sort());
  const html = plannerHtml(h, { year: s.state.year, lessons: s.state.lessons, courses: after, renumber: R, date: '2026-08-24' });
  assert.match(html, /WorkWork renumbered sections/);
  assert.match(html, /Friction moved from 3\.5 to 4\.2/);
  assert.ok((await s.applyRenumber()).ok);
  const sec = (id) => s.state.lessons.find((l) => l.id === id).section;
  assert.deepEqual(sec(fr), { course: 'physics', unit: 4, code: '4.2' });
  assert.deepEqual(sec(ke), { course: 'physics', unit: 4, code: '4.3' });
  assert.deepEqual(sec(nf), { course: 'physics', unit: 3, code: '3.4' });
  await s.checkCurriculum(after);
  assert.equal(s.state.renumber, null);
});
