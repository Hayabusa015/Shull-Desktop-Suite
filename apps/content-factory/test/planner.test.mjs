/* The planner's data model (playbook D1): calendar, classes, templates, lessons, Bump, a cancelled
 * day, Roll over. Pure functions; no storage. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toMs, weekday, mondayOf, addDays, isDate,
  defaultTemplate, addField, renameField, moveField, removeField,
  newYear, addDaysOff, setShortDay, isSchoolDay, schoolDays, newClass, addClass, classDays,
  newLesson, editLesson, sequence, lessonProblems, bump, relay, cancelDay, rollOver, carryClasses, upgrade,
} from '../src/planner/planner.mjs';

let n = 0;
const id = () => `L${String(++n).padStart(4, '0')}`;
const NOW = '2026-08-01T12:00:00.000Z';

/** A year: Aug 24 2026 – Jun 3 2027, Thanksgiving break, chemistry every day, physics M/W/F. */
function world() {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addDaysOff(y, { from: '2026-11-25', to: '2026-11-27', label: 'Thanksgiving' });
  const chem = newClass(y, { name: 'Chemistry – Period 2', course: 'chemistry', id: 'CHEM' });
  const phys = newClass(y, { name: 'Physics – Period 5', course: 'physics', meets: [1, 3, 5], id: 'PHYS' });
  y = addClass(addClass(y, chem), phys);
  return { y, chem, phys };
}
/** Lessons on a class's first k days. */
const lay = (y, cls, k, extra = () => ({})) => classDays(y, cls).slice(0, k).map((date, i) => newLesson({ classId: cls.id, date, id: id(), now: NOW, ...extra(i) }));

const COURSES = [{ slug: 'chemistry', units: [{ number: 2, sections: [{ code: '2.1' }, { code: '2.2' }, { code: '2.3' }] }, { number: 4, sections: [{ code: '4.1' }] }] }];

test('dates are UTC days: weekdays, Mondays and bad dates', () => {
  assert.equal(weekday('2026-08-24'), 1, 'a Monday');
  assert.equal(weekday('2026-08-30'), 7, 'a Sunday');
  assert.equal(mondayOf('2026-08-30'), '2026-08-24');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-13', 1), '2027-03-14', 'no daylight-saving slip');
  assert.equal(isDate('2026-02-30'), false);
  assert.throws(() => toMs('8/24/2026'), /Not a date/);
});

test('the calendar: weekdays only, days off skipped, shortened days kept', () => {
  const { y, phys } = world();
  assert.equal(isSchoolDay(y, '2026-08-29'), false, 'Saturday');
  assert.equal(isSchoolDay(y, '2026-11-26'), false, 'Thanksgiving');
  assert.equal(isSchoolDay(y, '2026-11-24'), true);
  assert.equal(isSchoolDay(y, '2026-08-21'), false, 'before the first day');
  const days = schoolDays(y);
  assert.equal(days[0], '2026-08-24');
  assert.equal(days.at(-1), '2027-06-03');
  assert.ok(!days.includes('2026-11-25'));
  assert.ok(classDays(y, phys).every((d) => [1, 3, 5].includes(weekday(d))));
  const s = setShortDay(y, { date: '2026-09-04', label: 'Early release', minutes: 30 });
  assert.equal(isSchoolDay(s, '2026-09-04'), true, 'a shortened day still has class');
  assert.deepEqual(s.shortDays, [{ date: '2026-09-04', label: 'Early release', minutes: 30 }]);
  assert.throws(() => newYear({ start: '2026-08-24', end: '2026-08-01' }), /after the first day/);
});

test('templates: add, rename, reorder; removing a field keeps the lessons\' writing; section can\'t go', () => {
  let t = defaultTemplate();
  assert.deepEqual(t.fields.map((f) => f.id), ['objective', 'standards', 'section', 'warmup', 'agenda', 'materials', 'assessment', 'homework', 'differentiation', 'notes']);
  t = addField(t, 'Lab safety', 'text');
  t = addField(t, 'Lab safety', 'text');
  assert.deepEqual(t.fields.slice(-2).map((f) => f.id), ['lab-safety', 'lab-safety-2']);
  t = renameField(t, 'lab-safety', 'Safety notes');
  assert.equal(t.fields.find((f) => f.id === 'lab-safety').label, 'Safety notes', 'the id stays, so lessons keep their text');
  t = moveField(t, 'lab-safety', 0);
  assert.equal(t.fields[0].id, 'lab-safety');
  assert.throws(() => removeField(t, 'section'), /can't be removed/);
  assert.throws(() => addField(t, 'More standards', 'standards'), /already has a standards field/);
  const lesson = newLesson({ classId: 'CHEM', fields: { notes: 'Bring goggles' }, id: id() });
  t = removeField(t, 'notes');
  assert.equal(lesson.fields.notes, 'Bring goggles', 'removing the field deletes nothing');
});

test('a lesson references DECISIONS.md and is checked against it, never repaired', () => {
  const { y, chem } = world();
  const good = newLesson({ classId: 'CHEM', date: '2026-08-24', section: { course: 'chemistry', unit: 2, code: '2.3' }, id: id() });
  assert.deepEqual(lessonProblems(good, { year: y, courses: COURSES }), []);
  const gone = { ...good, section: { course: 'chemistry', unit: 2, code: '2.9' } };
  assert.deepEqual(lessonProblems(gone, { year: y, courses: COURSES }).map((p) => p.code), ['section']);
  assert.equal(gone.section.code, '2.9', 'left as it was');
  const wrongCourse = { ...good, section: { course: 'physics', unit: 2, code: '2.3' } };
  assert.ok(lessonProblems(wrongCourse, { year: y, courses: COURSES }).some((p) => p.code === 'course'));
  const offDay = { ...good, date: '2026-11-26' };
  assert.deepEqual(lessonProblems(offDay, { year: y }).map((p) => p.code), ['day-off']);
  const notMeeting = { ...good, classId: 'PHYS', section: null, date: '2026-08-25' };
  assert.deepEqual(lessonProblems(notMeeting, { year: y }).map((p) => p.code), ['not-class-day']);
  assert.throws(() => editLesson(good, { date: '2026-09-01' }), /can't be edited this way: date/);
  const e = editLesson(good, { status: 'taught' }, '2026-08-25T00:00:00.000Z');
  assert.equal(e.status, 'taught');
  assert.notEqual(e.updatedAt, good.updatedAt);
  void chem;
});

test('Bump the rest of a class forward: days off and other classes untouched; taught lessons stay', () => {
  const { y, chem, phys } = world();
  const c = lay(y, chem, 10), p = lay(y, phys, 5);
  c[0] = editLesson(c[0], { status: 'taught' }, NOW);
  const days = classDays(y, chem);
  const r = bump([...c, ...p], y, chem, { by: 1, from: days[0], now: NOW });
  const after = sequence(r.lessons, 'CHEM');
  assert.equal(after.find((l) => l.id === c[0].id).date, days[0], 'taught: stays');
  for (let i = 1; i < 10; i++) assert.equal(r.lessons.find((l) => l.id === c[i].id).date, days[i + 1]);
  assert.deepEqual(sequence(r.lessons, 'PHYS').map((l) => l.date), p.map((l) => l.date), 'physics untouched');
  assert.equal(r.moved.length, 9);
  // Over a break: the lesson on the day before Thanksgiving lands on the Monday after.
  const before = days.indexOf('2026-11-24');
  const l = newLesson({ classId: 'CHEM', date: '2026-11-24', id: id() });
  assert.equal(bump([l], y, chem, { by: 1, lessonId: l.id }).lessons[0].date, days[before + 1]);
  assert.equal(days[before + 1], '2026-11-30');
});

test('Bump one lesson back; refused before the first day; past the last day it becomes unscheduled, never lost', () => {
  const { y, chem } = world();
  const days = classDays(y, chem);
  const [a, b] = lay(y, chem, 2);
  assert.equal(bump([a, b], y, chem, { by: -1, lessonId: b.id }).lessons[1].date, days[0], 'stacks with the lesson already there');
  assert.throws(() => bump([a], y, chem, { by: -1, lessonId: a.id }), /before the first day/);
  const last = newLesson({ classId: 'CHEM', date: days.at(-1), id: id() });
  const r = bump([last], y, chem, { by: 1, lessonId: last.id });
  assert.equal(r.lessons[0].date, null);
  assert.deepEqual(r.overflow, [last.id]);
  assert.equal(r.lessons.length, 1, 'nothing deleted');
  assert.throws(() => bump([a], y, chem, { by: 1.5, lessonId: a.id }), /whole number/);
});

test('a snow day moves every class that met that day forward one class day, from that day on', () => {
  const { y, chem, phys } = world();
  const c = lay(y, chem, 20), p = lay(y, phys, 10);
  const snow = '2026-09-09'; // a Wednesday: both classes meet
  const cdays = classDays(y, chem), pdays = classDays(y, phys);
  const r = cancelDay(y, [...c, ...p], snow, { label: 'Snow day', now: NOW });
  assert.equal(isSchoolDay(r.year, snow), false);
  assert.deepEqual(r.year.daysOff.find((d) => d.from === snow), { from: snow, to: snow, label: 'Snow day' });
  for (const l of c) {
    const now = r.lessons.find((x) => x.id === l.id).date;
    if (l.date < snow) assert.equal(now, l.date, 'before the snow day: unchanged');
    else assert.equal(now, cdays[cdays.indexOf(l.date) + 1], 'from the snow day on: one class day later');
  }
  for (const l of p) {
    const now = r.lessons.find((x) => x.id === l.id).date;
    assert.equal(now, l.date < snow ? l.date : pdays[pdays.indexOf(l.date) + 1]);
  }
  // A Tuesday off: physics (M/W/F) doesn't move at all.
  const t = cancelDay(y, [...c, ...p], '2026-09-08', { now: NOW });
  assert.deepEqual(t.lessons.filter((l) => l.classId === 'PHYS').map((l) => l.date), p.map((l) => l.date));
  assert.throws(() => cancelDay(y, [], '2026-09-12'), /isn't a teaching day/);
});

test('taking a day off back pulls the lessons after it back one class day (relay)', () => {
  const { y, chem } = world();
  const snowed = addDaysOff(y, { from: '2026-09-09', label: 'Snow day' });
  const days = classDays(snowed, chem);
  const ls = days.slice(0, 15).map((date) => newLesson({ classId: 'CHEM', date, id: id() }));
  const back = { ...snowed, daysOff: snowed.daysOff.filter((d) => d.from !== '2026-09-09') };
  const r = relay(ls, snowed, back, { from: '2026-09-09' });
  const old = classDays(back, chem);
  ls.forEach((l, i) => assert.equal(r.lessons[i].date, l.date < '2026-09-09' ? l.date : old[i]));
});

test('Roll over follows units and sections, not old dates; lays onto the new calendar; old year untouched', () => {
  const { y, chem } = world();
  const days = classDays(y, chem);
  const sec = (unit, code) => ({ course: 'chemistry', unit, code });
  // Taught out of order last year: 2.2 before 2.1, a unit-4 lesson, a review day with no section after 2.1,
  // two lessons on one day, and a skipped lesson.
  const old = [
    newLesson({ classId: 'CHEM', date: days[0], section: sec(2, '2.2'), id: 'A' }),
    newLesson({ classId: 'CHEM', date: days[1], section: sec(4, '4.1'), id: 'B' }),
    newLesson({ classId: 'CHEM', date: days[2], section: sec(2, '2.1'), id: 'C' }),
    newLesson({ classId: 'CHEM', date: days[3], section: null, fields: { objective: 'Review' }, id: 'D' }),
    newLesson({ classId: 'CHEM', date: days[4], section: sec(2, '2.3'), id: 'E', order: 0 }),
    newLesson({ classId: 'CHEM', date: days[4], section: sec(2, '2.3'), id: 'F', order: 1 }),
    { ...newLesson({ classId: 'CHEM', date: days[5], section: sec(2, '2.3'), id: 'G' }), status: 'skipped' },
  ];
  old[0] = editLesson(old[0], { status: 'taught' }, NOW);
  const frozen = JSON.stringify(old);
  let next = newYear({ start: '2027-08-23', end: '2028-06-01', now: NOW });
  let k = 0;
  const carried = carryClasses(y, next, { makeId: () => `N${++k}` });
  next = carried.year;
  assert.equal(next.classes.length, 2);
  assert.deepEqual(next.templates, y.templates);
  const newChem = next.classes.find((c) => c.name === chem.name);
  let m = 0;
  const r = rollOver({ lessons: old, newYear: next, classMap: { CHEM: carried.classMap.CHEM }, now: NOW, makeId: () => `R${++m}` });
  const seq = sequence(r.lessons, newChem.id);
  assert.deepEqual(seq.map((l) => l.fromLesson), ['C', 'D', 'A', 'E', 'F', 'B'], '2.1 (with its review day), 2.2, 2.3 ×2 on one day, then unit 4; skipped left out');
  const nd = classDays(next, newChem);
  assert.deepEqual(seq.map((l) => l.date), [nd[0], nd[1], nd[2], nd[3], nd[3], nd[4]]);
  assert.ok(seq.every((l) => l.status === 'planned' && l.classId === newChem.id && /^R\d+$/.test(l.id)));
  assert.equal(seq[1].fields.objective, 'Review');
  assert.equal(JSON.stringify(old), frozen, 'the old year is never changed');
  assert.deepEqual(r.overflow, []);
});

test('Roll over into a shorter year: what doesn\'t fit is copied unscheduled, not dropped', () => {
  const { y, chem } = world();
  const old = lay(y, chem, 12);
  let next = newYear({ start: '2027-08-23', end: '2027-08-31', now: NOW });
  next = addClass(next, newClass(next, { name: 'Chem', course: 'chemistry', id: 'C2' }));
  const r = rollOver({ lessons: old, newYear: next, classMap: { CHEM: 'C2' }, now: NOW });
  assert.equal(r.lessons.length, 12);
  assert.equal(r.overflow.length, 12 - classDays(next, next.classes[0]).length);
  assert.ok(r.lessons.filter((l) => l.date === null).every((l) => r.overflow.includes(l.id)));
});

test('stored data from a newer Content Factory is refused, not guessed at', () => {
  assert.throws(() => upgrade({ v: 99 }), /newer Content Factory/);
  const y = world().y;
  assert.equal(upgrade(y), y);
});

test('a lesson\'s note for its document: topic and a checked I can statement, never a draft or a date', async () => {
  const { lessonNote } = await import('../src/planner/planner.mjs');
  const l = { date: '2027-01-08', fields: { topic: 'Naming  acids', ican: 'I can name an acid from its anion.' }, drafts: [] };
  assert.equal(lessonNote(l), 'This lesson is about: Naming acids. Aim it at: I can name an acid from its anion.');
  assert.equal(lessonNote({ ...l, drafts: ['ican'] }), 'This lesson is about: Naming acids.');
  assert.equal(lessonNote({ fields: {} }), '');
  assert.equal(lessonNote(null), '');
});

test('a year saved with the old, longer section titles still follows a unit that moves', async () => {
  const { unitMoves, sectionMoves } = await import('../src/planner/planner.mjs');
  const old = [{ course: 'chemistry', number: 15, title: 'Nuclear Chemistry', sections: [{ code: '15.6', title: 'Applications, Risks & Benefits ### Note on an older numbering system Earlier project notes' }] }];
  const at = (n) => [{ slug: 'chemistry', units: [{ number: n, title: 'Nuclear Chemistry', sections: [{ code: `${n}.6`, title: 'Applications, Risks & Benefits' }] }] }];
  assert.deepEqual(unitMoves(old, at(15)), []);
  assert.deepEqual(sectionMoves(old, at(15)), [], 'the same section with a clean title has not moved');
  assert.deepEqual(unitMoves(old, at(14))[0].sections, { '15.6': '14.6' });
});
