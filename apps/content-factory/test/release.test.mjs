/* scripts/release.mjs: what every Content Factory publish goes through (docs/setup/CONTENT_FACTORY_UPDATES.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readMap, checkMap, refuse, releaseFiles, buildInfoSource, BUILD_INFO_AS, ROOT } from '../scripts/release.mjs';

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
