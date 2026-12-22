/* Connect File Butler (playbook C10): each step from the files File Butler writes. Fake home; nothing outside it is written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkConnection, statusLine, compareVersions, parseVersion, MIN_FILE_BUTLER } from '../src/core/connect.mjs';
import { nodeSys } from './helpers.mjs';

const world = ({ index, fileButler = true, outbox = true } = {}) => {
  const home = mkdtempSync(join(tmpdir(), 'cf-conn-'));
  const dir = join(home, 'Outbox');
  if (outbox) mkdirSync(dir);
  if (index !== undefined && outbox) writeFileSync(join(dir, 'library-index.json'), typeof index === 'string' ? index : JSON.stringify(index));
  const checks = {
    fileButler: fileButler ? { ok: true, detail: 'File Butler' } : { ok: false, problem: "File Butler hasn't run on this computer yet.", fix: 'Install File Butler.' },
    outbox: outbox ? { ok: true, dir } : { ok: false, dir, problem: "The Content Factory outbox isn't made yet." },
  };
  return { sys: nodeSys({ home }), checks, dir };
};
const idx = (version = '0.7.1', extra = {}) => ({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T10:00:00Z', fileButler: { version, rules: 'x', ...extra }, libraryRoot: '/x', resources: [] });
const by = (c) => Object.fromEntries(c.steps.map((s) => [s.id, s.state]));

test('versions compare as numbers, not text', () => {
  assert.equal(compareVersions('0.7.0', '0.7.1'), -1);
  assert.equal(compareVersions('0.7.1', '0.7.1'), 0);
  assert.equal(compareVersions('0.10.0', '0.7.1'), 1);
  assert.equal(compareVersions('nonsense', '0.7.1'), null);
  assert.deepEqual(parseVersion('1.2.3-beta'), [1, 2, 3]);
});

test('everything in place: connected, and the status bar says so', async () => {
  const { sys, checks } = world({ index: idx('0.7.1') });
  const c = await checkConnection(sys, checks);
  assert.equal(c.connected, true);
  assert.deepEqual(by(c), { installed: 'ok', version: 'ok', outbox: 'ok', profile: 'ok' });
  assert.deepEqual(statusLine(c), { tone: 'ok', text: 'File Butler: connected' });
});

test('File Butler not installed: says so and how to fix it; the rest wait', async () => {
  const { sys, checks } = world({ fileButler: false });
  const c = await checkConnection(sys, checks);
  assert.equal(c.connected, false);
  assert.equal(by(c).installed, 'bad');
  assert.match(c.steps[0].fix, /Install File Butler/);
  assert.equal(statusLine(c).text, 'File Butler: not installed');
});

test('installed but no index yet: waiting, with what to do about it', async () => {
  const { sys, checks } = world({});
  const c = await checkConnection(sys, checks);
  assert.deepEqual(by(c), { installed: 'ok', version: 'wait', outbox: 'wait', profile: 'wait' });
  assert.match(c.steps.find((s) => s.id === 'outbox').fix, /Teaching library/);
  assert.match(c.headline, /^Waiting/);
  assert.deepEqual(statusLine(c), { tone: '', text: "File Butler hasn't looked at this folder yet" });
});

test('an older File Butler is refused with what to do (the File button needs ' + MIN_FILE_BUTLER + ')', async () => {
  const { sys, checks } = world({ index: idx('0.7.0') });
  const c = await checkConnection(sys, checks);
  assert.equal(by(c).version, 'bad');
  assert.match(c.steps.find((s) => s.id === 'version').detail, /0\.7\.0.*needs 0\.7\.1/);
  assert.equal(c.connected, false);
  assert.equal(statusLine(c).text, 'File Butler: needs updating');
  assert.match(c.headline, /^Needs attention/);
});

test('no outbox: the outbox step fails and points at the list above', async () => {
  const { sys, checks } = world({ outbox: false });
  const c = await checkConnection(sys, checks);
  assert.equal(by(c).outbox, 'bad');
  assert.match(c.steps.find((s) => s.id === 'outbox').fix, /Make the outbox/);
});

test('an unreadable index is reported, not trusted', async () => {
  const { sys, checks } = world({ index: '{ not json' });
  const c = await checkConnection(sys, checks);
  assert.equal(by(c).outbox, 'bad');
  assert.equal(c.connected, false);
});

test('an index with no version, and built-in rules, are said plainly', async () => {
  const a = world({ index: { ...idx(), fileButler: { rules: 'x' } } });
  assert.equal(by(await checkConnection(a.sys, a.checks)).version, 'wait');
  const b = world({ index: idx('0.7.1', { rulesSource: 'built-in' }) });
  const c = await checkConnection(b.sys, b.checks);
  assert.equal(c.connected, true);
  assert.match(c.steps.find((s) => s.id === 'profile').detail, /built-in rules/);
});

test('checking writes nothing', async () => {
  const { sys, checks, dir } = world({ index: idx() });
  const before = readdirSync(dir).join();
  await checkConnection(sys, checks);
  assert.equal(readdirSync(dir).join(), before);
});

test('a version alone cannot make an incomplete or incompatible library look connected', async () => {
  for (const change of [{ resources: null }, { resources: [null] }, { schema: 'unknown' }, { libraryRoot: '' }]) {
    const { sys, checks } = world({ index: { ...idx(), ...change } });
    const result = await checkConnection(sys, checks);
    assert.equal(result.connected, false);
    assert.equal(by(result).outbox, 'bad');
  }
});
