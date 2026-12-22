/* Today's rules (today/today.mjs): the next two teaching days, what each lesson still needs, and what is
 * waiting on Matt. The screen itself is covered in shell.test.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newYear, newClass, addClass, newLesson, addDaysOff } from '../src/planner/planner.mjs';
import { nextDays, toMake, comingUp, waitingOn, lessonNeeds, fileToOpen, notMade } from '../src/today/today.mjs';

const NOW = '2026-08-01T12:00:00.000Z';
const S64 = { course: 'chemistry', unit: 6, code: '6.4' }, S63 = { course: 'chemistry', unit: 6, code: '6.3' };
const year = () => {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Chemistry – Period 2', course: 'chemistry', id: 'C2' }));
  y = addClass(y, newClass(y, { name: 'Chemistry – Period 5', course: 'chemistry', id: 'C5' }));
  return addDaysOff(y, { from: '2026-09-07', label: 'Labor Day' });
};
const lesson = (id, classId, date, section, kinds, more = {}) => ({ ...newLesson({ classId, date, section, id, now: NOW, fields: { lesson: kinds.map((kind) => ({ kind, text: '' })) } }), ...more });
const doc = (resourceId, type, sections, files = []) => ({ resourceId, title: resourceId, course: 'chemistry', unit: 6, type, sections, files });
const job = (jobId, type, statusKey, sections = ['6.4']) => ({ statusKey, ticket: { jobId, course: 'chemistry', unit: 6, type, resources: [{ sections }] } });
const none = { jobs: [], library: [], reviews: {} };

test('a lesson needs the document its parts call for, and nothing is guessed', () => {
  const l = lesson('L1', 'C2', '2026-09-04', S64, ['Notes', 'Practice', 'Activity', 'Review']);
  assert.deepEqual(lessonNeeds(l, none).map((n) => [n.part, n.family, n.key, n.have]), [['Notes', 'notes', 'not-started', false], ['Practice', 'worksheet', 'not-started', false]]);
  assert.deepEqual(lessonNeeds({ ...l, section: null }, none), [], 'no section, nothing to look for');
  // Slides do for a Notes part, and a filed document counts even while its next version is being made.
  assert.equal(lessonNeeds(l, { ...none, library: [doc('R1', 'Slides', ['6.4'])] })[0].have, true);
  const again = lessonNeeds(l, { ...none, library: [doc('R2', 'Practice_Set', ['6.4'])], jobs: [job('J1', 'Practice_Set', 'generating')] })[1];
  assert.equal(again.have, true);
  const way = lessonNeeds(l, { ...none, jobs: [job('J1', 'Practice_Set', 'generating')] })[1];
  assert.deepEqual([way.have, way.key, way.jobId], [false, 'generating', 'J1']);
});

test('two teaching days are shown: today when there is school, then the next one, over weekends and days off', () => {
  const ls = [lesson('L1', 'C2', '2026-09-04', S64, ['Notes']), lesson('L2', 'C2', '2026-09-08', S63, ['Practice'])];
  const d = nextDays({ year: year(), lessons: ls, today: '2026-09-04', data: none });
  assert.deepEqual(d.map((x) => [x.date, x.isToday, x.isTomorrow]), [['2026-09-04', true, false], ['2026-09-08', false, false]], 'Friday, then Tuesday after Labor Day');
  assert.deepEqual(d[0].rows.map((r) => [r.cls.id, r.lessons.length]), [['C2', 1], ['C5', 0]]);
  assert.deepEqual(nextDays({ year: year(), lessons: ls, today: '2026-09-05', data: none }).map((x) => x.date), ['2026-09-08', '2026-09-09'], 'from a Saturday');
  assert.deepEqual(nextDays({ year: year(), lessons: [], today: '2027-06-03', data: none }).map((x) => x.date), ['2027-06-03'], 'the last day of school');
  assert.deepEqual(nextDays({ year: year(), lessons: [], today: '2027-07-01', data: none }), []);
});

test('a document two classes need is made once, and one that exists or is on the way is not made again', () => {
  const ls = [lesson('L1', 'C2', '2026-09-04', S64, ['Notes', 'Practice']), lesson('L2', 'C5', '2026-09-04', S64, ['Notes', 'Practice'])];
  const at = (data) => toMake(nextDays({ year: year(), lessons: ls, today: '2026-09-04', data })).map((x) => `${x.code} ${x.family}`);
  assert.deepEqual(at(none), ['6.4 notes', '6.4 worksheet']);
  assert.deepEqual(at({ ...none, library: [doc('R1', 'Guided_Notes', ['6.4'])] }), ['6.4 worksheet']);
  assert.deepEqual(at({ ...none, jobs: [job('J1', 'Guided_Notes', 'queued'), job('J2', 'Practice_Set', 'needs-review')] }), []);
});

test('coming up: two weeks past those days, each document once with the first day it is needed', () => {
  const ls = [
    lesson('L1', 'C2', '2026-09-04', S64, ['Notes']), lesson('L2', 'C5', '2026-09-11', S63, ['Lab']), lesson('L3', 'C2', '2026-09-10', S63, ['Lab']),
    lesson('L4', 'C2', '2026-09-11', S64, ['Practice'], { status: 'skipped' }), lesson('L5', 'C2', '2026-09-30', S64, ['Practice']), lesson('L6', 'gone', '2026-09-10', S64, ['Practice']),
  ];
  assert.deepEqual(comingUp({ year: year(), lessons: ls, today: '2026-09-04', after: '2026-09-08', data: none }).map((x) => [x.code, x.family, x.date]), [['6.3', 'lab', '2026-09-10']]);
});

test('waiting: a question first, then a stopped job, then a review; anything else is left out', () => {
  const jobs = [
    { id: 'A', name: 'A', key: 'needs-review', decided: false }, { id: 'B', name: 'B', key: 'failed', decided: false }, { id: 'C', name: 'C', key: 'generating', decided: false },
    { id: 'D', name: 'D', key: 'filed', decided: true }, { id: 'E', name: 'E', key: 'needs-review', decided: true },
  ];
  assert.deepEqual(waitingOn(jobs, { id: 'C', q: 'Do you want to proceed?' }).map((w) => [w.kind, w.id, w.say]), [
    ['asking', 'C', 'Do you want to proceed?'], ['stuck', 'B', 'It stopped with an error'], ['review', 'A', 'Ready to review'], ['review', 'E', 'Reviewed, not filed yet']]);
  assert.deepEqual(waitingOn(jobs.slice(3, 4), { id: 'gone', q: 'x' }), []);
});

test('the file to open is the PDF, and the key only when asked for', () => {
  const r = doc('R1', 'Practice_Set', ['6.4'], [{ role: 'student', format: 'docx', path: 's.docx' }, { role: 'student', format: 'pdf', path: 's.pdf' }, { role: 'key', format: 'docx', path: 'k.docx' }]);
  assert.equal(fileToOpen(r).path, 's.pdf');
  assert.equal(fileToOpen(r, 'key').path, 'k.docx');
  assert.equal(fileToOpen({ files: [] }, 'key'), null);
  assert.equal(fileToOpen(null), null);
});

test('documents that could not be queued are named with the reason, and the rest are said to be fine', () => {
  const a = { label: 'Practice set', code: '6.4', why: 'The topic is too long.' }, b = { label: 'Lab', code: '5.2', why: 'The topic is too long.' };
  assert.equal(notMade([a], 0), "Practice set 6.4 couldn't be made: The topic is too long.");
  assert.equal(notMade([a, b], 1), "Practice set 6.4, Lab 5.2 couldn't be made: The topic is too long. The other document is in the queue.");
  assert.equal(notMade([a, { ...b, why: '5.2 is gone.' }], 3), "Practice set 6.4 couldn't be made: The topic is too long. Lab 5.2 couldn't be made: 5.2 is gone. The other 3 documents are in the queue.");
});
