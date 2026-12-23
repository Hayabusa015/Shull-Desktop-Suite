/* First-run checks, against a fake home folder. Nothing outside it is written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAll, ready, findOutbox, cloneWorkWork, findClaude, updateClaude, findPython, defaults, quote } from '../src/core/setup.mjs';
import { loadSettings, saveSettings, settingsPath } from '../src/core/settings.mjs';
import { nodeSys, workworkDir } from './helpers.mjs';

const home = () => mkdtempSync(join(tmpdir(), 'cf-home-'));

test('a fresh computer: says what is missing and how to fix it', async () => {
  const sys = nodeSys({ home: home(), fake: { 'claude': { code: 127, stdout: '' }, '^py|python': { code: 9009, stdout: 'Python was not found; run without arguments to install from the Microsoft Store' } } });
  const c = await checkAll(sys, {});
  assert.equal(c.claude.ok, false);
  assert.match(c.claude.fix, /claude\.com\/claude-code/);
  assert.equal(c.workwork.ok, false);
  assert.equal(c.workwork.canClone, true);
  assert.equal(c.outbox.ok, false);
  assert.equal(c.python.ok, false, 'the Store stub is not Python');
  assert.equal(c.fileButler.ok, false);
  assert.equal(ready(c), false);
});

test('Claude Code and Python are read from their version lines', async () => {
  const sys = nodeSys({ home: home(), fake: { 'claude --version': { stdout: '2.1.4 (Claude Code)\n' }, 'python3 --version': { stdout: 'Python 3.12.7\n' } } });
  assert.deepEqual((await findClaude(sys)).version, '2.1.4');
  assert.equal((await findPython(sys)).version, '3.12.7');
});

test('Claude Code is brought up to date where its own installer put it, and left alone anywhere else', async () => {
  const h = home(), ran = [], had = { ok: true, path: 'claude', version: '2.1.4' };
  let version = '2.1.4', answer = { stdout: 'Claude Code is up to date (2.1.4)' };
  const sys = { ...nodeSys({ home: h }), exec: async (cmd) => { ran.push(cmd); return { stdout: '', stderr: '', code: 0, ...(/--version/.test(cmd) ? { stdout: `${version} (Claude Code)` } : answer) }; } };
  for (const config of [null, '{"installMethod": "global"}', '{"numStartups": 3}', '{"installMe']) {
    if (config) writeFileSync(join(h, '.claude.json'), config);
    assert.equal(await updateClaude(sys, had), null, String(config));
  }
  assert.deepEqual(ran, []);
  writeFileSync(join(h, '.claude.json'), '\uFEFF{"installMethod": "native", "projects": {}}');
  assert.equal((await updateClaude(sys, had)).how, 'current');
  assert.equal(ran[0], 'claude update');
  version = '2.1.9'; answer = { stdout: 'New version available: 2.1.9\nSuccessfully updated from 2.1.4 to version 2.1.9' };
  const now = await updateClaude(sys, had);
  assert.deepEqual([now.how, now.claude.version], ['updated', '2.1.9']);
  // Not reached, or an answer nobody knows: never called up to date.
  version = '2.1.4';
  for (answer of [{ code: 1, stderr: 'Error: Failed to fetch' }, { stdout: 'Something else' }, { code: 1, stdout: 'Claude Code is up to date (2.1.4)' }]) assert.equal((await updateClaude(sys, had)).how, 'failed');
});

test('making the outbox is the only write; File Butler watching shows as library-index.json', async () => {
  const h = home();
  const sys = nodeSys({ home: h });
  const o = await findOutbox(sys, null, { create: true });
  assert.equal(o.ok, true);
  assert.equal(o.dir, defaults(sys).outbox);
  assert.equal(o.watched, false);
  writeFileSync(join(o.dir, 'library-index.json'), '{}');
  assert.equal((await findOutbox(sys)).watched, false);
  writeFileSync(join(o.dir, 'library-index.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', libraryRoot: h, resources: [] }));
  assert.equal((await findOutbox(sys)).watched, true);
});

test('WorkWork is never cloned into a folder that has files in it', async () => {
  const h = home();
  const sys = nodeSys({ home: h, fake: { 'git clone': { code: 0 } } });
  const dir = join(h, 'Documents', 'Shull', 'WorkWork');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'notes.txt'), 'mine');
  await assert.rejects(cloneWorkWork(sys, dir), /already has files in it/);
  assert.deepEqual(readdirSync(dir), ['notes.txt']);
});

test('a WorkWork clone that is there is found, and setup is ready', { skip: workworkDir() ? false : 'no WorkWork checkout' }, async () => {
  const h = home();
  const sys = nodeSys({ home: h, fake: { 'claude --version': { stdout: '2.1.4 (Claude Code)' } } });
  mkdirSync(defaults(sys).outbox, { recursive: true });
  const c = await checkAll(sys, { workwork: workworkDir() });
  assert.equal(c.workwork.ok, true, c.workwork.problem);
  assert.equal(ready(c), true);
});

test('settings are kept per computer and written whole', async () => {
  const sys = nodeSys({ home: home() });
  assert.deepEqual(await loadSettings(sys), {});
  await saveSettings(sys, { workwork: '/x' });
  assert.deepEqual(await loadSettings(sys), { workwork: '/x' });
  assert.match(settingsPath(sys), /shull-content-factory\/settings\.json$/);
  assert.equal(quote('C:\\Program Files\\x.exe'), '"C:\\Program Files\\x.exe"');
});
