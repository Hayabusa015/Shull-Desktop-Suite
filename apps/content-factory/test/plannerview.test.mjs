/* The Planner's views and its working copy (playbook D2), against the real course tree from the rule
 * pack and the fake artifact database. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newYear, newClass, addClass, newLesson, addDaysOff, setShortDay, classDays } from '../src/planner.mjs';
import { weekModel, dayModel, monthModel, todayModel, lessonTitle, resourcesFor, needsMaking, nextFreeDay, dayLabel, plannerHtml, editorHtml, readEditor, todayHtml } from '../src/plannerview.mjs';
import { plannerStore } from '../src/plannerstore.mjs';
import { plannerSession } from '../src/plannersession.mjs';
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
