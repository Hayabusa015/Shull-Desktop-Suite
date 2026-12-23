/* What the Queue page lists and says (run/queuelist.mjs): every job under one heading, none left out. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GROUPS, dayLabel, groupOf, listKey, queueGroups, queueShares, rowAction, rowStatus, rowTime, savedAt, topicOf } from '../src/run/queuelist.mjs';
import { jobActions } from '../src/run/runner.mjs';
import { canHide } from '../src/run/hidden.mjs';

const job = (jobId, createdAt, receipt = null) => ({ ticket: { jobId, createdAt, resources: [] }, receipt });
const filed = (id, at) => ({ key: 'filed', job: job(id, '2026-12-01T08:00:00Z', { writtenAt: at, outputs: [{ filed: { at } }] }) });
/** Every status runner.mjs can give a job, read from its source so a new one can't be forgotten here. */
const STATUSES = [...new Set([...readFileSync(new URL('../src/run/runner.mjs', import.meta.url), 'utf8').matchAll(/return \{ key: '([a-z-]+)'/g)].map((m) => m[1]))];

test('every status a job can have goes under exactly one heading, and an unheard-of one under Waiting on you', () => {
  assert.ok(STATUSES.length >= 14, `found ${STATUSES.length} statuses in runner.mjs`);
  for (const key of STATUSES) {
    const under = GROUPS.filter((g) => g.keys.includes(key)).map((g) => g.key);
    assert.deepEqual(under, key === 'generating' ? [] : [groupOf(key)], key);
  }
  assert.equal(groupOf('generating'), 'now', 'the running job has its own card');
  assert.equal(groupOf('something-new'), 'needs');
});

test('no job is left out, however many there are', () => {
  const rows = Array.from({ length: 400 }, (_, i) => (i % 4 ? filed(`J${i}`, `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T12:00:00Z`) : { key: STATUSES[(i / 4) % STATUSES.length], job: job(`J${i}`, '2026-12-01T08:00:00Z') })).filter((r) => r.key !== 'generating');
  const groups = queueGroups(rows);
  assert.equal(groups.reduce((n, g) => n + g.rows.length, 0), rows.length);
  assert.deepEqual(new Set(groups.flatMap((g) => g.rows.map((r) => r.job.ticket.jobId))).size, rows.length);
  assert.deepEqual(groups.map((g) => g.label), ['Waiting on you', 'Checking and saving', 'Up next', 'Saved', 'Cancelled']);
});

test('saved jobs read newest first by when they were saved; the line reads in the order it runs', () => {
  const [saved] = queueGroups([filed('A', '2026-12-20T10:00:00Z'), filed('B', '2026-12-22T10:00:00Z'), filed('C', '2026-12-21T10:00:00Z')]);
  assert.deepEqual(saved.rows.map((r) => [r.job.ticket.jobId, r.at]), [['B', '2026-12-22T10:00:00Z'], ['C', '2026-12-21T10:00:00Z'], ['A', '2026-12-20T10:00:00Z']]);
  const q = (id, key = 'queued') => ({ key, job: job(id, '2026-12-20T10:00:00Z') });
  const [next] = queueGroups([q('A'), q('B'), q('P', 'waiting-pictures'), q('C')], ['C', 'A', 'B']);
  assert.deepEqual(next.rows.map((r) => r.job.ticket.jobId), ['P', 'C', 'A', 'B'], 'one that waits for the ChatGPT limit goes on by itself');
  // The last file saved says when; a receipt without times, and a job without one, still have a time.
  assert.equal(savedAt(job('X', '2026-12-01T08:00:00Z', { writtenAt: '2026-12-02T08:00:00Z', outputs: [{ filed: { at: '2026-12-02T07:00:00Z' } }, { filed: { at: '2026-12-02T07:30:00Z' } }, { filed: null }] })), '2026-12-02T07:30:00Z');
  assert.equal(savedAt(job('X', '2026-12-01T08:00:00Z', { writtenAt: '2026-12-02T08:00:00Z' })), '2026-12-02T08:00:00Z');
  assert.equal(savedAt(job('X', '2026-12-01T08:00:00Z')), '2026-12-01T08:00:00Z');
});

test('a job Review sent back waits on nobody; the last heading names what is under it', () => {
  assert.equal(listKey('needs-review', 'NEW'), 'sent-back');
  assert.equal(listKey('needs-review', null), 'needs-review');
  assert.equal(listKey('generating', 'NEW'), 'generating', 'started again since');
  assert.equal(listKey('filed', 'NEW'), 'filed', 'saved after all');
  const r = (key) => ({ key, job: job(key, '2026-12-20T10:00:00Z') });
  assert.equal(queueGroups([r('sent-back')])[0].label, 'Sent back');
  assert.equal(queueGroups([r('cancelled')])[0].label, 'Cancelled');
  assert.equal(queueGroups([r('cancelled'), r('sent-back')])[0].label, 'Cancelled or sent back');
});

test('the bar has a part for each kind there is, saved first, and they add up', () => {
  const keys = ['filed', 'filed', 'generating', 'needs-review', 'failed', 'queued', 'generated', 'cancelled'];
  assert.deepEqual(queueShares(keys).map((g) => [g.key, g.n]), [['saved', 2], ['checking', 1], ['now', 1], ['needs', 2], ['next', 1], ['aside', 1]]);
  assert.deepEqual(queueShares([]), []);
});

test('days: today, yesterday, the weekday for a week, then the month', () => {
  const now = new Date(2026, 11, 23, 9, 0), on = (y, m, d, h = 12) => new Date(y, m, d, h).toISOString();
  assert.equal(dayLabel(on(2026, 11, 23, 1), now), 'Today');
  assert.equal(dayLabel(on(2026, 11, 22, 23), now), 'Yesterday', 'ten hours ago is still yesterday');
  assert.equal(dayLabel(on(2026, 11, 17), now), 'Thursday');
  assert.equal(dayLabel(on(2026, 11, 16), now), 'Earlier in December', 'a week ago: the same weekday name would mislead');
  assert.equal(dayLabel(on(2026, 10, 30), now), 'November');
  assert.equal(dayLabel(on(2025, 11, 30), now), 'December 2025');
  assert.equal(dayLabel(on(2026, 11, 24), now), 'Today', 'the other PC runs a little ahead');
  assert.equal(dayLabel('not a date', now), 'Earlier');
  const at = on(2026, 11, 21, 14);
  assert.match(rowTime(at, { now, dayShown: true }), /^2:00\sPM$/);
  assert.equal(rowTime(at, { now }), 'Dec 21');
  assert.equal(rowTime(on(2025, 11, 21), { now, dayShown: true }), 'Dec 21, 2025');
  assert.equal(rowTime('x', { now }), '');
});

test('a row says what it is about and where it stands in the line', () => {
  const t = (...names) => ({ resources: names.map((n) => ({ outputs: [{ expectedName: n }] })) });
  assert.equal(topicOf(t('P3.2 Slides - Free-Body Diagrams.pptx')), 'Free-Body Diagrams');
  assert.equal(topicOf(t('P1.2 Practice Set - Acceleration.docx', 'P1.3 Practice Set - Motion Graphs.docx')), 'Acceleration and 1 more');
  assert.equal(topicOf(t('P1.2 Practice Set - Acceleration.docx', 'P1.2 Practice Set Key - Acceleration.docx')), 'Acceleration');
  assert.equal(topicOf(t('Physics_Midterm_Exam.docx')), '');
  assert.equal(topicOf({}), '');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 111, 113].map((n) => rowStatus('queued', 'Queued', n)), ['Next', '2nd in line', '3rd in line', '4th in line', '11th in line', '12th in line', '13th in line', '21st in line', '22nd in line', '111th in line', '113th in line']);
  assert.equal(rowStatus('mismatch', 'x'), "The files don't match");
  assert.equal(rowStatus('interrupted', 'Interrupted'), 'Interrupted');
});

test('a row offers only what can be done with that job, and × only on a finished one', () => {
  for (const key of STATUSES) {
    const a = rowAction(key), can = jobActions(key);
    for (const act of ['resume', 'retry', 'cancel']) if (a?.act === act) assert.equal(can[act], true, `${key}: ${act}`);
    assert.equal(canHide(key), ['filed', 'cancelled'].includes(key), key);
  }
  assert.equal(rowAction('needs-review').act, 'review');
  assert.equal(rowAction('filed').act, 'open-saved');
  assert.equal(rowAction('filing'), null);
  assert.equal(canHide('sent-back'), true);
});
