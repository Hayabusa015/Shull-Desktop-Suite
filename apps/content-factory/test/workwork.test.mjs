/* The course tree comes from WorkWork's own parsers, run from the clone the way the app runs them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { loadCourses, checkWorkWork, pointNodeModule, courseList } from '../src/core/workwork.mjs';
import { sectionTitle } from '../src/core/titles.mjs';
import { buildPack } from '../../../packages/rule-pack/build.mjs';
import { nodeSys, workworkDir, dataUrl } from './helpers.mjs';

const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';

test('the app reads the same course tree as Node running WorkWork directly', { skip }, async () => {
  const sys = nodeSys({ home: '/nonexistent' });
  assert.deepEqual(await checkWorkWork(sys, ww), { ok: true, problem: null });
  const pack = await loadCourses(sys, ww, dataUrl);
  // The reference: WorkWork's modules imported by Node itself, through the same builder.
  const cur = await import(pathToFileURL(join(ww, 'app/curriculum.mjs')).href);
  const naming = createRequire(join(ww, 'templates/'))('./shull_name.cjs');
  const want = buildPack({ cur, naming, read: (p) => readFileSync(join(ww, p), 'utf8'), commit: pack.commit, committedAt: pack.committedAt });
  // The same tree, except that a title stops where the section list does (core/titles.mjs).
  for (const c of Object.values(want.courses)) for (const u of c.units) for (const s of u.sections) {
    const title = sectionTitle(s.title);
    assert.ok(s.title === title || /^\s+([*#>]|---)/.test(s.title.slice(title.length)), s.code);
    s.title = title;
  }
  assert.deepEqual(pack.courses, want.courses);
  for (const c of courseList(pack)) for (const u of c.units) for (const s of u.sections) assert.ok(s.title && s.title.length <= 70 && !/[*#>]|---/.test(s.title), `${c.slug} ${s.code}: ${s.title.slice(0, 80)}`);
  assert.deepEqual(pack.types, want.types);
  assert.match(pack.commit, /^[0-9a-f]{40}$/);
  const list = courseList(pack);
  assert.deepEqual(list.map((c) => c.name), ['Chemistry', 'Physics', 'Geology']);
  for (const c of list) {
    assert.ok(c.units.length >= 8, `${c.name} has units`);
    for (const u of c.units) assert.ok(u.sections.every((s) => /^\d+\.\d+$/.test(s.code)));
  }
});

test('the one node:module import is pointed at the stand-in; any other import is refused', () => {
  const src = "import {createRequire} from 'node:module';\nexport const x = 1;";
  assert.match(pointNodeModule(src, 'blob:abc'), /from "blob:abc"/);
  assert.throws(() => pointNodeModule(src + "\nimport fs from 'node:fs';", 'blob:abc'), /expects only node:module/);
  assert.throws(() => pointNodeModule('export const x = 1;', 'blob:abc'), /imports nothing/);
});

test('a folder that is not WorkWork says what is missing', async () => {
  const sys = nodeSys({ home: '/' });
  const r = await checkWorkWork(sys, '/tmp');
  assert.equal(r.ok, false);
  assert.match(r.problem, /doesn't look like WorkWork: it has no app\/curriculum\.mjs/);
  assert.match((await checkWorkWork(sys, '/no/such/folder')).problem, /isn't there/);
});

// Every unit heading in a decisions file reaches the tree. A heading the parser doesn't recognise
// drops the unit silently and its sections run into the unit above. Found 2026-12-04: Chemistry
// U1, U3, U6 and U7 use "(5 section codes, 4 taught)", which app/curriculum.mjs doesn't read. The
// fix belongs in WorkWork; this stays `todo` until it lands, then becomes a plain test.
test('every unit heading in DECISIONS.md is in the tree', { todo: 'WorkWork curriculum.mjs: "section codes, N taught" headings' }, async () => {
  const dir = workworkDir();
  const pack = await loadCourses(nodeSys(), dir, dataUrl);
  for (const c of courseList(pack)) {
    const text = readFileSync(join(dir, `courses/${c.slug}/DECISIONS.md`), 'utf8');
    const map = text.slice(text.search(/^## Curriculum map/m)).split(/^## (?!#)/m)[1] ?? '';
    const headed = [...map.matchAll(/^(?:\*\*|###\s+)U(\d{1,2})\b/gm)].map((m) => Number(m[1]));
    assert.deepEqual(c.units.map((u) => u.number), [...new Set(headed)].sort((a, b) => a - b), c.slug);
  }
});
