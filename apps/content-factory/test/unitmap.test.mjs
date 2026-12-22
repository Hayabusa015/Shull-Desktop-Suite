import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATUSES, fromJob, cellStatus, unitGrid, progress, missing, COLUMNS } from '../src/review/unitmap.mjs';

const job = (id, over = {}, statusKey = 'generated') => ({ ticket: { jobId: id, course: 'physics', unit: 1, type: 'Practice_Set', resources: [{ sections: ['1.2'] }], ...over }, statusKey });
const base = { course: 'physics', unit: 1, code: '1.2', type: 'Practice_Set' };
const res = { resourceId: 'R1', course: 'physics', unit: 1, type: 'Practice_Set', sections: ['1.2'] };

test('nothing is Approved because a file exists: only a decision says so', () => {
  assert.equal(fromJob('needs-review', undefined), 'needs-review');
  assert.equal(fromJob('filed', undefined), 'filed');
  assert.equal(fromJob('filed', 'approved'), 'approved');
  assert.equal(fromJob('filed', 'ready-for-class'), 'ready-for-class');
  assert.equal(fromJob('needs-review', 'needs-revision'), 'needs-revision');
  assert.equal(fromJob('generated', 'approved'), 'generated', 'a decision means nothing before the files are checked');
});

test('approved is not saved: only a saved document counts as saved, or as finished', () => {
  const grid = (statusKey, library = []) => unitGrid({ course: { slug: 'physics' }, unit: { number: 1, sections: [{ code: '1.2', title: 'A' }] }, columns: [{ type: 'Practice_Set' }], jobs: [job('J1', {}, statusKey)], library, reviews: { J1: { state: 'approved' } } }).flatMap((r) => r.cells);
  const waiting = grid('needs-review');
  assert.deepEqual([waiting[0].key, waiting[0].saved, progress(waiting).done], ['approved', false, 0]);
  const saved = grid('filed');
  assert.deepEqual([saved[0].key, saved[0].saved, progress(saved).done], ['approved', true, 1]);
});

test('every job state maps to a status the legend has, and a cancelled job says nothing', () => {
  const keys = ['queued', 'generating', 'not-started', 'interrupted', 'generated', 'file-requested', 'filing', 'needs-review', 'filed', 'mismatch', 'rejected', 'filing-failed', 'partly-filed', 'failed', 'cancelled'];
  const known = new Set(STATUSES.map((s) => s.key));
  for (const k of keys) { const s = fromJob(k, undefined); assert.ok(s === null ? k === 'cancelled' : known.has(s), k); }
  assert.equal(fromJob('interrupted'), 'attention');
  assert.equal(fromJob('mismatch'), 'attention');
});

test('a square: the newest job decides; else the library; else Not started', () => {
  assert.deepEqual(cellStatus({ ...base, jobs: [], library: [] }), { key: 'not-started', saved: false, jobId: null, resourceId: null });
  assert.deepEqual(cellStatus({ ...base, jobs: [], library: [res] }), { key: 'filed', saved: true, jobId: null, resourceId: 'R1' });
  const newest = job('J2', {}, 'needs-review'), older = job('J1', {}, 'filed');
  assert.equal(cellStatus({ ...base, jobs: [newest, older], library: [res], reviews: { J1: { state: 'approved' } } }).key, 'needs-review', 'a new revision in review beats the old approval');
  assert.equal(cellStatus({ ...base, jobs: [job('J3', {}, 'cancelled'), older], library: [res], reviews: { J1: { state: 'approved' } } }).key, 'approved', 'a cancelled job is skipped');
  assert.equal(cellStatus({ ...base, jobs: [job('J4', { type: 'Lab' })], library: [] }).key, 'not-started', 'another type is another square');
  assert.equal(cellStatus({ ...base, jobs: [job('J5', { resources: [{ sections: ['1.3'] }] })], library: [] }).key, 'not-started', 'another section is another square');
  assert.equal(cellStatus({ ...base, jobs: [job('J6', { unit: 2 })], library: [{ ...res, unit: 2 }] }).key, 'not-started');
});

test('a document covering several sections shows under each', () => {
  const combined = { ...res, resourceId: 'R2', sections: ['1.2', '1.3'] };
  assert.equal(cellStatus({ ...base, code: '1.3', jobs: [], library: [combined] }).key, 'filed');
  const j = job('J7', { resources: [{ sections: ['1.2', '1.3'] }] }, 'generating');
  assert.equal(cellStatus({ ...base, code: '1.3', jobs: [j], library: [] }).key, 'generating');
});

test('the grid has a row per section and a square per column, and progress and missing add up', () => {
  const unit = { number: 1, sections: [{ code: '1.2', title: 'Acceleration' }, { code: '1.3', title: 'Graphs' }] };
  const grid = unitGrid({ course: { slug: 'physics' }, unit, jobs: [job('J1', {}, 'filed')], library: [res], reviews: { J1: { state: 'ready-for-class' } } });
  assert.equal(grid.length, 2);
  assert.equal(grid[0].cells.length, COLUMNS.length);
  assert.equal(grid[0].cells.find((c) => c.type === 'Practice_Set').key, 'ready-for-class');
  const p = progress(grid.flatMap((r) => r.cells));
  assert.deepEqual([p.total, p.started, p.done], [2 * COLUMNS.length, 1, 1]);
  assert.equal(Object.values(p.by).reduce((a, b) => a + b, 0), p.total);
  const m = missing(grid);
  assert.equal(m.find((r) => r.code === '1.2').types.length, COLUMNS.length - 1);
  assert.equal(m.find((r) => r.code === '1.3').types.length, COLUMNS.length);
});
