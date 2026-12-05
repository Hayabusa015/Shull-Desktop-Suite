/* The planner store against a stand-in for the artifact database that enforces its rules: path parity
 * (even = document, odd = collection), the segment alphabet, whole-document set, 256 KiB bodies, and
 * where/orderBy on top-level fields. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plannerStore, paths } from '../src/plannerstore.mjs';
import { newYear, newClass, addClass, newLesson, editLesson, classDays, bump } from '../src/planner.mjs';

function fakeDb() {
  const docs = new Map();
  const writes = [];
  const seg = (path) => {
    const s = path.split('/');
    if (s.some((x) => !/^[A-Za-z0-9_\-.~:@+]+$/.test(x) || x === '.' || x === '..')) throw new TypeError(`bad path ${path}`);
    return s;
  };
  const snap = (path) => ({ id: path.split('/').pop(), exists: docs.has(path), data: () => (docs.has(path) ? structuredClone(docs.get(path)) : undefined), metadata: { fromCache: false, hasPendingWrites: false } });
  const doc = (path) => {
    if (seg(path).length % 2) throw new TypeError(`${path} is a collection path`);
    return {
      id: path.split('/').pop(), path,
      get: async () => snap(path),
      set: async (d) => {
        if (!d || typeof d !== 'object' || Array.isArray(d)) throw { code: 'invalid_argument', message: 'body' };
        if (new TextEncoder().encode(JSON.stringify(d)).length > 256 * 1024) throw { code: 'invalid_argument', message: 'too big' };
        writes.push(path); docs.set(path, structuredClone(d));
      },
      delete: async () => { throw new Error('the planner store never deletes'); },
      collection: (c) => collection(`${path}/${c}`),
    };
  };
  const query = (path, filters = []) => ({
    where: (f, op, v) => query(path, [...filters, [f, op, v]]),
    get: async () => {
      const depth = seg(path).length + 1;
      const hits = [...docs.keys()].filter((k) => k.startsWith(`${path}/`) && k.split('/').length === depth)
        .filter((k) => filters.every(([f, op, v]) => { const x = docs.get(k)[f]; return op === '>=' ? x != null && x >= v : op === '<=' ? x != null && x <= v : op === '==' ? x === v : false; }))
        .sort();
      const d = hits.map(snap);
      return { docs: d, size: d.length, empty: !d.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } };
    },
  });
  const collection = (path) => {
    if (!(seg(path).length % 2)) throw new TypeError(`${path} is a document path`);
    return { ...query(path), path, doc: (id) => doc(`${path}/${id}`) };
  };
  return { db: { doc, collection }, docs, writes };
}

const NOW = '2026-08-01T12:00:00.000Z';
function setup() {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Chemistry – Period 2', course: 'chemistry', id: '01JCHEM0000000000000000000' }));
  const f = fakeDb();
  return { ...f, y, store: plannerStore(f.db, 'user_abc123') };
}

test('every path keeps the store\'s parity and stays in Matt\'s private space', () => {
  const p = paths('user_abc123');
  assert.equal(p.root, 'data/users/user_abc123/planner');
  assert.equal(p.root.split('/').length % 2, 0, 'planner is a document');
  assert.equal(p.year('2026-2027').split('/').length % 2, 0);
  assert.equal(p.lessons('2026-2027').split('/').length % 2, 1, 'lessons is a collection');
  assert.equal(p.lesson('2026-2027', '01ABC').split('/').length, 8);
  assert.ok(Object.values(p).every((v) => (typeof v === 'string' ? v : v('x', 'y')).startsWith('data/users/user_abc123/')));
  assert.throws(() => paths(null), /signed in/);
});

test('a year and its lessons save and read back; only dated lessons answer a date range', async () => {
  const { store, y } = setup();
  assert.deepEqual(await store.saveYear(y), { saved: true });
  assert.deepEqual(await store.years(), [y]);
  const cls = y.classes[0];
  const days = classDays(y, cls);
  const ls = days.slice(0, 6).map((date, i) => newLesson({ classId: cls.id, date, id: `01JLESSON00000000000000000${i}`, now: NOW }));
  ls.push(newLesson({ classId: cls.id, date: null, id: '01JLESSON000000000000000009', now: NOW }));
  const r = await store.saveLessons(y.id, ls);
  assert.equal(r.saved.length, 7);
  assert.equal((await store.lessons(y.id)).length, 7);
  const week = await store.lessons(y.id, { from: days[0], to: days[4] });
  assert.deepEqual(week.map((l) => l.date), days.slice(0, 5));
  await store.setCurrent(y.id);
  assert.equal((await store.settings()).current, y.id);
});

test('a save never overwrites work changed on another computer: it is refused and reported', async () => {
  const { store, y, docs } = setup();
  await store.saveYear(y);
  const cls = y.classes[0];
  const loaded = newLesson({ classId: cls.id, date: classDays(y, cls)[0], id: '01JLESSON000000000000000001', now: NOW });
  await store.saveLessons(y.id, [loaded]);
  // Home PC edits and saves.
  const home = editLesson(loaded, { fields: { objective: 'From home' } }, '2026-08-02T10:00:00.000Z');
  assert.deepEqual((await store.saveLessons(y.id, [home], { [loaded.id]: loaded })).saved, [loaded.id]);
  // School PC still has the old copy and saves its own edit: refused.
  const school = editLesson(loaded, { fields: { objective: 'From school' } }, '2026-08-02T10:05:00.000Z');
  const r = await store.saveLessons(y.id, [school], { [loaded.id]: loaded });
  assert.deepEqual(r.saved, []);
  assert.equal(r.conflicts[0].stored.fields.objective, 'From home');
  assert.equal(docs.get(store.paths.lesson(y.id, loaded.id)).fields.objective, 'From home', 'the newer work is kept');
  // A year saved twice as "new" is a conflict too.
  assert.equal((await store.saveYear(y)).saved, false);
  // The same for a moved lesson: Bump from a stale copy is refused.
  const moved = bump([loaded], y, cls, { by: 1, lessonId: loaded.id, now: '2026-08-03T00:00:00.000Z' }).lessons[0];
  assert.equal((await store.saveLessons(y.id, [moved], { [loaded.id]: loaded })).conflicts.length, 1);
});

test('a card too large to save says so, before anything is written', async () => {
  const { store, y, writes } = setup();
  const huge = newLesson({ classId: y.classes[0].id, fields: { notes: 'x'.repeat(300 * 1024) }, id: '01JLESSON000000000000000002', now: NOW });
  await assert.rejects(store.saveLessons(y.id, [huge]), /too large to save as one card/);
  assert.deepEqual(writes, []);
});

test('database errors come back in plain words, keeping their code', async () => {
  const db = { doc: () => ({ get: async () => { throw { code: 'quota_exceeded', message: 'x' }; } }), collection: () => ({ get: async () => { throw { code: 'revoked' }; } }) };
  const s = plannerStore(db, 'u1');
  await assert.rejects(s.year('2026-2027'), (e) => e.code === 'quota_exceeded' && /storage is full/.test(e.message));
  await assert.rejects(s.years(), (e) => e.code === 'revoked' && /lost access/.test(e.message));
});
