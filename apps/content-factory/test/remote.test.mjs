/* Phone mode's store and rules, against the stand-in database. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paths, catalogFrom, makeRequest, resolveRequest, requestLine, remoteStore } from '../src/phone/remote.mjs';
import { fakeDb } from './fakedb.mjs';

const unit = (number, title, codes) => ({ number, title, sections: codes.map((code) => ({ code, title: `Topic ${code}` })) });
const pack = {
  commit: 'abc1234def', types: ['Practice_Set', 'Guided_Notes', 'Lab'],
  courses: {
    physics: { slug: 'physics', name: 'Physics', units: [unit(0, 'Math Review', []), unit(1, 'Motion in One Dimension', ['1.1', '1.2', '1.3'])] },
    chemistry: { slug: 'chemistry', name: 'Chemistry', units: [unit(11, 'Solutions', ['11.1', '11.2'])] },
  },
  naming: { documentName: () => 'x' },
};
const gallery = { families: [{ id: 'worksheet', name: 'Practice Set', folder: 'worksheet' }, { id: 'slide', name: 'Slides' }, { id: 'mystery', name: 'Mystery' }] };
const choices = { course: 'physics', unit: 1, codes: ['1.2', '1.1'], familyId: 'worksheet', split: null, forms: { key: true, bogus: true }, options: { difficulty: 'Harder', level: '', nope: 'x' }, notes: { overall: 'One page', sections: { '1.1': 'graphs', '9.9': 'stray' } } };

test('paths stay private and keep the store\'s parity', () => {
  const p = paths('user_a');
  assert.equal(p.root.split('/').length % 2, 0);
  assert.equal(p.requests.split('/').length % 2, 1);
  assert.equal(p.request('r1').split('/').length % 2, 0);
  assert.equal(p.status.split('/').length % 2, 0);
  assert.ok([p.root, p.requests, p.status].every((x) => x.startsWith('data/users/user_a/')));
  assert.throws(() => paths(''), /signed in/);
});

test('the catalog is plain picking data: empty units and unticketable templates left out', () => {
  const c = catalogFrom(pack, gallery, { device: 'PC', now: new Date('2026-12-08T10:00:00Z') });
  assert.deepEqual(c.courses.map((x) => x.slug), ['chemistry', 'physics']);
  assert.deepEqual(c.courses[1].units.map((u) => u.number), [1]);
  assert.deepEqual(c.templates, [{ id: 'worksheet', name: 'Practice Set' }]);
  assert.equal(c.commit, 'abc1234def');
  assert.doesNotThrow(() => JSON.stringify(c));
  assert.equal(c.naming, undefined);
});

test('a request keeps only known choices', () => {
  const r = makeRequest(choices, { id: 'R1', now: new Date('2026-12-08T10:00:00Z') });
  assert.equal(r.state, 'waiting');
  assert.deepEqual(r.forms, { key: true });
  assert.deepEqual(r.options, { difficulty: 'Harder' });
  assert.deepEqual(r.notes, { overall: 'One page', sections: { '1.1': 'graphs' } });
  assert.throws(() => makeRequest({ ...choices, codes: [] }, { id: 'x' }), /section/);
  assert.throws(() => makeRequest({ ...choices, familyId: 'mystery' }, { id: 'x' }), /template/);
});

test('the PC resolves codes from its own pack and holds a request whose code is gone', () => {
  const r = makeRequest(choices, { id: 'R1' });
  const ok = resolveRequest(r, pack);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.codes, ['1.1', '1.2'], 'in the unit\'s order');
  const moved = { ...pack, courses: { ...pack.courses, physics: { ...pack.courses.physics, units: [unit(1, 'Motion', ['1.1', '1.3'])] } } };
  const bad = resolveRequest(r, moved);
  assert.equal(bad.ok, false);
  assert.match(bad.problem, /Section 1\.2 isn't in Physics Unit 1/);
  assert.match(resolveRequest({ ...r, unit: 7 }, pack).problem, /no Unit 7/);
});

test('requests move on only from the state they are expected in', async () => {
  const { db } = fakeDb();
  const s = remoteStore(db, 'user_a');
  await s.addRequest(makeRequest(choices, { id: 'R1' }));
  assert.equal((await s.requests()).length, 1);
  const claimed = await s.moveRequest('R1', 'waiting', { state: 'claimed', claimedBy: 'PC' });
  assert.equal(claimed.state, 'claimed');
  assert.equal(await s.moveRequest('R1', 'waiting', { state: 'cancelled' }), null, 'a late cancel loses');
  assert.equal((await s.moveRequest('R1', 'claimed', { state: 'queued', jobId: 'J1' })).jobId, 'J1');
  assert.equal(await s.moveRequest('nope', 'waiting', {}), null);
});

test('catalog and status write only on change', async () => {
  const f = fakeDb();
  const s = remoteStore(f.db, 'user_a');
  assert.equal(await s.saveCatalog(catalogFrom(pack, gallery, { now: new Date(1) })), true);
  assert.equal(await s.saveCatalog(catalogFrom(pack, gallery, { now: new Date(2) })), false, 'only the time changed');
  const model = { device: 'PC', running: null, waiting: 0, jobs: [] };
  assert.equal(await s.saveStatus(model, 0), true);
  assert.equal(await s.saveStatus(model, 60_000), false);
  assert.equal(await s.saveStatus(model, 6 * 60_000), true, 'a heartbeat after five minutes');
  assert.equal(await s.saveStatus({ ...model, waiting: 1 }, 6 * 60_000 + 1), true);
  assert.equal((await s.status()).waiting, 1);
});

test('the phone describes each request in plain words', () => {
  const status = { jobs: [{ jobId: 'J1', tone: 'run', label: 'Generating' }] };
  assert.equal(requestLine({ state: 'waiting' }).label, 'Waiting for your PC');
  assert.equal(requestLine({ state: 'queued', jobId: 'J1' }, status).label, 'Generating');
  assert.equal(requestLine({ state: 'queued', jobId: 'J2' }, status).label, 'In the queue on your PC');
  assert.deepEqual(requestLine({ state: 'held', reason: 'gone' }), { tone: 'bad', label: 'Held on your PC', reason: 'gone' });
});
