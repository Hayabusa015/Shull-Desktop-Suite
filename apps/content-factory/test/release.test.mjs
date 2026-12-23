/* scripts/release.mjs: what every Content Factory publish goes through (docs/setup/CONTENT_FACTORY_UPDATES.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, linkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appPublicKey } from '../../../scripts/updater-key.mjs';
import { readMap, checkMap, refuse, releaseFiles, buildInfoSource, engineInfo, BUILD_INFO_AS, ROOT } from '../scripts/release.mjs';

test('the real publish map is complete: every file exists and every import a published module makes is published', () => {
  assert.deepEqual(checkMap(readMap()), []);
});

test('a missing file, an unpublished import and a missing artifact slug are each reported', () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-release-'));
  mkdirSync(join(root, 'src/core'), { recursive: true });
  writeFileSync(join(root, 'main.mjs'), "import { a } from './core/a.mjs';\nconst b = await import('./core/b.mjs');\n");
  writeFileSync(join(root, 'src/core/a.mjs'), 'export const a = 1;\n');
  writeFileSync(join(root, 'src/core/build-info.mjs'), 'export const BUILD = null;\n');
  const map = { files: [
    { as: 'src/main.mjs', path: 'main.mjs' },
    { as: 'src/core/a.mjs', path: 'src/core/a.mjs' },
    { as: BUILD_INFO_AS, path: 'src/core/build-info.mjs' },
    { as: 'gone.css', path: 'gone.css' },
  ] };
  const p = checkMap(map, root);
  assert.ok(p.some((m) => /no "artifact" slug/.test(m)));
  assert.ok(p.some((m) => /gone\.css .* doesn't exist/.test(m)));
  assert.ok(p.some((m) => /imports \.\/core\/b\.mjs, but src\/core\/b\.mjs isn't in publish\.json/.test(m)));
  assert.ok(!p.some((m) => /a\.mjs isn't/.test(m)));
});

test('a title that is not the name on the page is reported: publishing under it would rename the installed app', () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-title-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html>\n<title>Fenix</title>\n');
  const about = (title) => checkMap({ title, files: [{ as: 'index.html', path: 'index.html' }] }, root).filter((m) => /title/.test(m));
  assert.deepEqual(about('Fenix'), []);
  assert.deepEqual(about('Shull Content Factory'), [`publish.json's title is "Shull Content Factory", but the page is called "Fenix"`]);
});

test('only a clean checkout of origin/main is published', () => {
  const main = 'a'.repeat(40);
  assert.equal(refuse({ dirty: [], head: main, originMain: main }), null);
  assert.match(refuse({ dirty: [' M app.css'], head: main, originMain: main }), /has changes/);
  assert.match(refuse({ dirty: [], head: 'b'.repeat(40), originMain: main }), /published from main only/);
  assert.match(refuse({ dirty: [], head: main, originMain: '' }), /couldn't be read/);
});

test('the publish list swaps in the stamped build info and keeps every other file as mapped', async () => {
  const map = readMap();
  const files = releaseFiles(map, '/tmp/stamped/build-info.mjs');
  assert.equal(files.length, map.files.length);
  assert.equal(files.find((f) => f.as === BUILD_INFO_AS).path, '/tmp/stamped/build-info.mjs');
  assert.equal(files.find((f) => f.as === 'index.html').path, join(ROOT, 'apps/content-factory/index.html'));
  const dir = mkdtempSync(join(tmpdir(), 'cf-stamp-'));
  const info = { version: '0.1.0', commit: 'c'.repeat(40), committedAt: '2026-12-11T00:00:00Z', publishedAt: '2026-12-11T01:00:00Z' };
  writeFileSync(join(dir, 'build-info.mjs'), buildInfoSource(info));
  assert.deepEqual((await import(join(dir, 'build-info.mjs'))).BUILD, info);
  assert.equal((await import('../src/core/build-info.mjs')).BUILD, null, 'the repository copy stays unstamped');
});

test('a linked or hard-linked file (as pnpm leaves in node_modules) is published from a plain copy', () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-links-'));
  const stage = mkdtempSync(join(tmpdir(), 'cf-stage-'));
  writeFileSync(join(root, 'real.css'), 'a{}');
  symlinkSync(join(root, 'real.css'), join(root, 'sym.css'));
  writeFileSync(join(root, 'hard.css'), 'b{}');
  linkSync(join(root, 'hard.css'), join(root, 'hard2.css'));
  writeFileSync(join(root, 'plain.css'), 'c{}');
  const map = { files: [{ as: 'vendor/sym.css', path: 'sym.css' }, { as: 'hard.css', path: 'hard.css' }, { as: 'plain.css', path: 'plain.css' }] };
  const files = releaseFiles(map, '/x/build-info.mjs', root, stage);
  assert.equal(files[0].path, join(stage, 'files', 'vendor/sym.css'));
  assert.equal(readFileSync(files[0].path, 'utf8'), 'a{}');
  assert.equal(files[1].path, join(stage, 'files', 'hard.css'));
  assert.equal(files[2].path, join(root, 'plain.css'));
});

test('a window is published only with a released, rightly signed File Butler of its own version', () => {
  const latest = { version: '0.9.1', platforms: { 'windows-x86_64': { url: 'https://x/a.exe', signature: 'bm90IGEgc2lnbmF0dXJl' } } };
  assert.throws(() => engineInfo({ version: '0.9.2', latest, data: Buffer.from('x'), publicKey: appPublicKey() }), /isn't released yet/);
  assert.throws(() => engineInfo({ version: '0.9.1', latest, data: Buffer.from('x'), publicKey: appPublicKey() }), /isn't signed/);
});
