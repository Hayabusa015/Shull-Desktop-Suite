/* Bringing File Butler up to date (src/files/update.mjs) on a pretend Windows PC. scripts/update-smoke.mjs does it
 * for real, on Windows. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeUpdate, known } from '../src/files/update.mjs';
import { makeEngine } from '../src/files/engine.mjs';

const GOOD = 'a'.repeat(64);
const WANTED = { version: '0.9.1', url: 'https://github.com/x/y/releases/download/v/Setup.exe', sha256: GOOD };
const HOME = 'C:\\Users\\T', FB = `${HOME}\\AppData\\Local\\Shull File Butler\\file-butler.exe`, SETUP = 'C:\\Temp\\Fenix-File-Butler-0.9.1-setup.exe';

/** `has`: the version installed. `fetches`: the hash of what curl and PowerShell bring, null when they can't.
 * `works`: what the installer does. */
function pc({ has = '0.9.0', bridge = has, fetches = [GOOD, GOOD], works = 'yes', installing = 0, certutil = true } = {}) {
  const c = { files: new Map(has ? [[FB, 'program']] : []), has, about: bridge ? { version: bridge, program: FB, startedAt: 'one' } : null, ran: [], started: [], installing, now: 0, removed: [] };
  const fetch = (line, i) => { const p = line.match(/([A-Z]:\\[^"']*\.part)/)[1]; if (fetches[i]) c.files.set(p, fetches[i]); return fetches[i] ? 0 : 22; };
  const begin = (program, args) => {
    c.started.push(`${program.split('\\').pop()} ${args}`);
    if (program === SETUP) { c.installing = 4; c.then = () => { if (works === 'yes') { c.has = '0.9.1'; c.files.set(FB, 'new'); c.about = { version: '0.9.1', program: FB, startedAt: 'two' }; } if (works === 'sleeps') { c.has = '0.9.1'; c.files.set(FB, 'new'); } }; } else if (c.has) c.about = { version: c.has, program: FB, startedAt: 'three' };
  };
  const sys = {
    home: HOME, join: (...p) => p.join('\\'), exists: async (p) => c.files.has(p), tmpdir: async () => 'C:\\Temp',
    rename: async (a, b) => { c.files.set(b, c.files.get(a)); c.files.delete(a); }, remove: async (p) => { c.files.delete(p); c.removed.push(p); },
    exec: async (line) => {
      c.ran.push(line);
      const ok = (stdout, code = 0) => ({ stdout, stderr: '', code });
      if (/^reg query/.test(line)) return c.has ? ok(`\r\nHKEY_CURRENT_USER\\...\r\n    DisplayVersion    REG_SZ    ${c.has}\r\n    InstallLocation    REG_SZ    "${HOME}\\AppData\\Local\\Shull File Butler"\r\n`) : ok('', 1);
      if (/^certutil/.test(line)) return certutil ? ok(`SHA256 hash of file:\r\n${c.files.get(line.match(/"([^"]+)"/)[1])}\r\nCertUtil: done`) : ok('', 1);
      if (/Get-FileHash/.test(line)) return ok(`${c.files.get(line.match(/'([^']+)'/)[1]).toUpperCase()}\r\n`);
      if (/^curl/.test(line)) return ok('', fetch(line, 0));
      if (/Invoke-WebRequest/.test(line)) return ok('', fetch(line, 1));
      if (/^tasklist/.test(line)) return ok(c.installing ? `"Fenix-File-Butler-0.9.1-setup.exe","12","Console","1","9,000 K"` : 'INFO: No tasks are running which match the specified criteria.');
      const s = line.match(/Start-Process -FilePath '([^']+)' -ArgumentList '([^']+)'/);
      if (s) { begin(s[1], s[2]); return ok(''); }
      throw new Error(`unexpected: ${line}`);
    },
  };
  const wait = async (ms) => { c.now += ms; if (c.installing && !--c.installing) c.then?.(); };
  c.update = makeUpdate({ sys, wanted: WANTED, about: async () => c.about, wait, clock: () => c.now });
  c.bring = async (o) => { c.began = false; return c.update.bring({ ...o, begin: () => { c.began = true; } }); };
  return c;
}

test('up to date already: nothing is run', async () => {
  for (const has of ['0.9.1', '0.10.0']) {
    const c = pc({ has });
    assert.equal(await c.bring(), 'current');
    assert.deepEqual([c.ran, c.began], [[], false]);
  }
});

test('an older one is replaced without a window, comes back near the clock, and the installer is cleared away', async () => {
  for (const o of [{}, { has: '0.8.9', bridge: null }, { certutil: false }, { fetches: [null, GOOD] }, { fetches: ['b'.repeat(64), GOOD] }]) {
    const c = pc(o);
    assert.equal(await c.bring(), 'updated', JSON.stringify(o));
    assert.deepEqual(c.started, ['Fenix-File-Butler-0.9.1-setup.exe /S /UPDATE /R /ARGS --engine']);
    assert.ok(c.began);
    assert.deepEqual([...c.files.keys()], [FB], 'nothing left behind');
  }
});

test("what isn't the released installer is never run", async () => {
  for (const fetches of [[null, null], ['b'.repeat(64), 'c'.repeat(64)]]) {
    const c = pc({ fetches });
    assert.equal(await c.bring(), 'offline');
    assert.deepEqual(c.started, []);
    assert.deepEqual([...c.files.keys()], [FB]);
  }
});

test('an installer that is still running from before is waited for, not started twice', async () => {
  const c = pc({ installing: 5 });
  c.then = () => { c.has = '0.9.1'; c.about = { version: '0.9.1', program: FB, startedAt: 'two' }; };
  assert.equal(await c.bring(), 'updated');
  assert.deepEqual(c.started, []);
  assert.ok(!c.ran.some((l) => /curl/.test(l)));
});

test('installed, but it did not start: it is started', async () => {
  const c = pc({ works: 'sleeps' });
  assert.equal(await c.bring(), 'updated');
  assert.equal(c.started.at(-1), 'file-butler.exe --engine');
  const d = pc({ has: '0.9.1', bridge: '0.8.9' });
  assert.equal(await d.bring(), 'updated');
  assert.deepEqual(d.started, ['file-butler.exe --engine'], 'nothing fetched');
});

test('an installer that gives up: the one before is started again, and it says so', async () => {
  for (const [has, args] of [['0.9.0', '--engine'], ['0.8.9', '--minimized']]) {
    const c = pc({ has, works: 'no' });
    assert.equal(await c.bring(), 'failed');
    assert.equal(c.started.at(-1), `file-butler.exe ${args}`);
    assert.ok(c.now < 60_000, 'without waiting for long');
  }
});

test('a PC without File Butler gets it only when asked', async () => {
  const c = pc({ has: null });
  assert.equal(await c.bring(), 'missing');
  assert.deepEqual([c.started, c.began], [[], false]);
  assert.equal(await c.bring({ install: true }), 'updated');
  assert.deepEqual(c.started, ['Fenix-File-Butler-0.9.1-setup.exe /S /NS /R /ARGS --engine']);
});

test('only what a release stamps is used', () => {
  assert.ok(known(WANTED));
  for (const x of [null, undefined, {}, { ...WANTED, sha256: 'x' }, { ...WANTED, url: 'http://x/a.exe' }, { ...WANTED, url: 'https://x/a.exe" & calc' }, { ...WANTED, version: '1' }]) assert.ok(!known(x), JSON.stringify(x));
});

test('while File Butler is brought up to date the window waits, and then connects to the new one', async () => {
  const seen = [], runs = [];
  let finish, about = { protocol: 1, version: '0.9.0', program: '/fb', startedAt: 'one' };
  const engine = makeEngine({
    sys: { join: (...p) => p.join('/'), exists: async () => true, readText: async () => JSON.stringify(about) }, dataDir: async () => '/d', wait: () => new Promise((r) => setImmediate(r)),
    spawn: (program, args) => {
      const out = [], close = []; runs.push(args.join(' '));
      return { stdout: { on: (_, f) => out.push(f) }, stderr: { on() {} }, on: (e, f) => { if (e === 'close') close.push(f); }, kill: async () => close.forEach((f) => f(null)), stdin: { write: async (l) => { const m = JSON.parse(l); if (m.cmd === 'hello') out.forEach((f) => f(`${JSON.stringify({ id: m.id, ok: { protocol: 1, version: about.version } })}\n`)); } } };
    },
  });
  engine.onStatus((s) => seen.push(s.state));
  await engine.open();
  const asked = assert.rejects(engine.ask('home_plan'), (e) => /updating/.test(e));
  const work = engine.prepare(async (begin) => { begin(); await new Promise((r) => { finish = r; }); about = { ...about, version: '0.9.1', startedAt: 'two' }; return 'updated'; });
  await asked;
  assert.equal(await engine.here(), true, 'it is going to be there');
  const opened = engine.open();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(runs.length, 1, 'the old one is left alone');
  finish();
  assert.equal(await work, 'updated');
  assert.equal(await opened, true);
  assert.equal(engine.status().version, '0.9.1');
  assert.deepEqual(seen, ['starting', 'ready', 'updating', 'off', 'starting', 'ready']);
  // Nothing to do: no one sees that it was looked at.
  seen.length = 0;
  await engine.prepare(async () => 'current');
  assert.deepEqual(seen, []);
});
