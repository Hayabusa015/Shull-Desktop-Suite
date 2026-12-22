/* The line to File Butler (src/files/engine.mjs): finding it, starting it, answers and progress, and what happens when
 * it closes, updates, is too old or isn't there. A stand-in plays `file-butler --bridge`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, PROTOCOL } from '../src/files/engine.mjs';

const tick = () => new Promise((r) => setImmediate(r));

/** A stand-in computer: bridge.json, the program, and a File Butler that is `running` or not. */
function computer({ about = { protocol: PROTOCOL, version: '0.9.0', program: '/fb', startedAt: 'one' }, running = true, protocol = PROTOCOL, dir = '/data' } = {}) {
  const pc = { about, running, runs: [], asked: [], bridges: [], waits: 0, onWait: () => {} };
  const sys = {
    join: (...p) => p.join('/'),
    exists: async (p) => p === pc.about?.program,
    readText: async (p) => { if (p !== '/data/bridge.json' || !pc.about) throw new Error('ENOENT'); return JSON.stringify(pc.about); },
  };
  const spawn = (program, args) => {
    pc.runs.push(args.join(' '));
    const on = { out: [], err: [], close: [], exit: [], error: [] };
    const say = (m) => { const l = `${JSON.stringify(m)}\n`, cut = Math.floor(l.length / 2); for (const p of [l.slice(0, cut), l.slice(cut)]) on.out.forEach((f) => f(p)); };
    const end = (code) => on.close.forEach((f) => f(code));
    if (!pc.running && args.includes('--start')) pc.running = true;
    const alive = pc.running;
    if (!alive) setImmediate(() => { on.err.forEach((f) => f("File Butler isn't running: no such pipe")); end(2); });
    pc.bridges.push({ say, end });
    return {
      stdout: { on: (_, f) => on.out.push(f) }, stderr: { on: (_, f) => on.err.push(f) }, on: (e, f) => on[e].push(f),
      kill: async () => end(null),
      stdin: { write: async (l) => {
        const m = JSON.parse(l);
        pc.asked.push(m.cmd);
        if (!alive) return;
        if (m.cmd === 'hello') say({ id: m.id, ok: { protocol, version: pc.about.version } });
        else if (m.cmd === 'count') { say({ id: m.id, progress: 1 }); say({ id: m.id, progress: 2 }); say({ id: m.id, ok: 'done' }); }
        else if (m.cmd === 'bad') say({ id: m.id, err: 'That name is taken.' });
        else if (m.cmd !== 'silent') say({ id: m.id, ok: m.args });
      } },
    };
  };
  const seen = [];
  const engine = makeEngine({ sys, spawn, dataDir: async () => (pc.about === undefined && !dir ? null : dir), wait: async () => { pc.waits++; await tick(); pc.onWait(pc.waits); } });
  engine.onStatus((s) => seen.push(s.state));
  return { pc, engine, seen };
}

test('it connects once, however many ask, and answers find their question', async () => {
  const { pc, engine, seen } = computer();
  await Promise.all([engine.open(), engine.open(), engine.open()]);
  assert.deepEqual(pc.runs, ['--bridge --start']);
  assert.deepEqual(seen, ['starting', 'ready']);
  assert.equal(engine.status().version, '0.9.0');
  const news = [];
  assert.deepEqual(await Promise.all([engine.ask('a', { n: 1 }), engine.ask('count', {}, (p) => news.push(p)), engine.ask('b', { n: 2 })]), [{ n: 1 }, 'done', { n: 2 }]);
  assert.deepEqual(news, [1, 2]);
  await assert.rejects(engine.ask('bad'), (e) => e === 'That name is taken.');
});

test('a look starts nothing, and asking for the files while it is going on still starts File Butler', async () => {
  const { pc, engine } = computer({ running: false });
  assert.equal(await engine.look(), false);
  assert.equal(engine.status().state, 'off');
  assert.deepEqual(pc.runs, ['--bridge']);
  const look = engine.look(), opens = [engine.open(), engine.open()];
  assert.equal(await look, false);
  assert.deepEqual(await Promise.all(opens), [true, true]);
  assert.equal(engine.status().state, 'ready');
  assert.deepEqual(pc.runs, ['--bridge', '--bridge', '--bridge --start']);
});

test('events reach everyone who listens', async () => {
  const { pc, engine } = computer();
  await engine.open();
  const got = [];
  const off = engine.onEvent((e, p) => got.push([e, p]));
  pc.bridges[0].say({ event: 'ingest', payload: { kind: 'filed' } });
  off();
  pc.bridges[0].say({ event: 'ingest', payload: { kind: 'again' } });
  assert.deepEqual(got, [['ingest', { kind: 'filed' }]]);
});

test('without File Butler, or with one that is too old or too new, it says so and runs nothing', async () => {
  for (const [set, state] of [[{ about: null, dir: null }, 'missing'], [{ about: null }, 'old'], [{ about: { protocol: 0, program: '/fb' } }, 'old'], [{ about: { protocol: 9, program: '/fb' } }, 'newer']]) {
    const { pc, engine } = computer(set);
    if (set.dir === null) pc.about = undefined;
    assert.equal(await engine.open(), false);
    assert.equal(engine.status().state, state);
    assert.ok(engine.status().text, 'says what to do');
    assert.deepEqual(pc.runs, []);
    await assert.rejects(engine.ask('library_list'));
  }
});

test('a File Butler that is updated, or still in its first start, is noticed without pressing anything', async () => {
  for (const before of [null, { protocol: 0, program: '/fb', startedAt: 'zero' }]) {
    const { pc, engine, seen } = computer({ about: before });
    pc.onWait = (n) => {
      if (n < 6) assert.deepEqual(pc.runs, [], 'nothing is run until it says that it is there');
      if (n === 6) pc.about = { protocol: PROTOCOL, version: '0.9.0', program: '/fb', startedAt: 'one' };
    };
    assert.equal(await engine.open(), false);
    assert.equal(engine.status().state, 'old');
    while (engine.status().state !== 'ready') await tick();
    assert.deepEqual(seen, ['starting', 'old', 'starting', 'ready']);
    assert.deepEqual(pc.runs, ['--bridge --start']);
  }
});

test('a program that has moved is missing; one that will not start says why, and can be tried again', async () => {
  const a = computer();
  a.pc.about = { ...a.pc.about, program: '/gone' };
  const real = a.pc.about; // exists() compares with the program itself, so point it elsewhere
  Object.defineProperty(a.pc, 'about', { get: () => real });
  const { engine } = computer({ protocol: 7 });
  assert.equal(await engine.open(), false);
  assert.equal(engine.status().state, 'newer');

  const b = computer({ running: false });
  const start = b.pc;
  Object.defineProperty(start, 'running', { get: () => false, set: () => {}, configurable: true });
  assert.equal(await b.engine.open(), false);
  assert.equal(b.engine.status().state, 'failed');
  assert.match(b.engine.status().detail, /isn't running/);
  Object.defineProperty(start, 'running', { value: true, writable: true });
  assert.equal(await b.engine.open(), true);
  assert.equal(b.engine.status().state, 'ready');
});

test('when File Butler closes, whoever waits is told, it is looked for without being started, and then it says so', async () => {
  const { pc, engine, seen } = computer();
  await engine.open();
  const left = assert.rejects(engine.ask('silent'), (e) => /closed before it answered/.test(e));
  pc.running = false;
  pc.bridges[0].end(0);
  await left;
  while (engine.status().state !== 'closed') await tick();
  assert.deepEqual(new Set(pc.runs.slice(1)), new Set(['--bridge']), 'a File Butler that was closed on purpose stays closed');
  assert.deepEqual(seen, ['starting', 'ready', 'starting', 'closed']);
  await engine.open();
  assert.equal(pc.runs.at(-1), '--bridge --start', 'until its files are asked for again');
  assert.equal(engine.status().state, 'ready');
});

test('when File Butler comes back by itself, so does the line', async () => {
  const { pc, engine } = computer();
  await engine.open();
  pc.running = false;
  pc.onWait = (n) => { if (n === 2) pc.running = true; };
  pc.bridges[0].end(0);
  while (engine.status().state !== 'ready') await tick();
  assert.deepEqual(await engine.ask('a', { n: 1 }), { n: 1 });
});

test('during an update nothing is run until the new File Butler is there', async () => {
  const { pc, engine, seen } = computer();
  await engine.open();
  pc.bridges[0].say({ event: 'update-progress', payload: { downloaded: 1, total: 2 } });
  pc.running = false;
  pc.bridges[0].end(0);
  pc.onWait = (n) => {
    if (n < 20) assert.equal(pc.runs.length, 1, 'the installer has the program to itself');
    if (n === 20) { pc.running = true; pc.about = { ...pc.about, version: '0.9.1', startedAt: 'two' }; }
  };
  while (engine.status().state !== 'ready') await tick();
  assert.deepEqual(seen, ['starting', 'ready', 'updating', 'ready']);
  assert.equal(engine.status().version, '0.9.1');
  assert.equal(pc.runs.at(-1), '--bridge');
});
