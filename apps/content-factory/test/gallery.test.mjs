import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadGallery, choosePreview, variantOf, previewImage, hasKeys } from '../src/create/gallery.mjs';
import { nodeSys, workworkDir } from './helpers.mjs';

const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';

test('the gallery is WorkWork\'s own catalog; folders without a preview are listed as such', { skip }, async () => {
  const g = await loadGallery(nodeSys(), ww);
  assert.ok(g.generated);
  assert.ok(g.families.length >= 5);
  assert.ok(g.families.every((f) => f.items.every((i) => i.images.length)));
  const covered = new Set(g.families.map((f) => f.folder));
  assert.ok(g.unpreviewed.every((u) => !covered.has(u.folder)), 'no folder is both previewed and unpreviewed');
  assert.ok(!g.unpreviewed.some((u) => u.folder.startsWith('_') || u.folder.includes('.')));
});

test('a missing or broken catalog says so instead of showing an empty gallery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-gal-'));
  assert.match((await loadGallery(nodeSys(), dir)).problem, /no rendered template previews/);
  mkdirSync(join(dir, 'app/public/previews'), { recursive: true });
  writeFileSync(join(dir, 'app/public/previews/catalog.json'), '{nope');
  assert.match((await loadGallery(nodeSys(), dir)).problem, /couldn't be read/);
});

const fam = (items) => ({ id: 'f', items, variants: [...new Set(items.map(variantOf))] });
const it = (id, course) => ({ id, course, images: [`${id}-1.png`] });

test('the preview follows the course, then all-courses, and says when it is another course\'s', () => {
  const f = fam([it('a-chem', 'chemistry'), it('a-all', 'all')]);
  assert.equal(choosePreview(f, 'chemistry').item.id, 'a-chem');
  assert.equal(choosePreview(f, 'physics').item.id, 'a-all');
  const g = fam([it('b-chem', 'chemistry')]);
  const p = choosePreview(g, 'geology');
  assert.equal(p.item.id, 'b-chem');
  assert.ok(p.otherCourse);
});

test('student and key variants: key where there is one, student with a note where there is not', () => {
  const f = fam([it('lab-master', 'all'), it('lab-key', 'all')]);
  assert.equal(choosePreview(f, 'chemistry', 'key').item.id, 'lab-key');
  assert.equal(choosePreview(f, 'chemistry', 'student').item.id, 'lab-master');
  const g = fam([it('x-chem', 'chemistry')]);
  const p = choosePreview(g, 'chemistry', 'key');
  assert.equal(p.item.id, 'x-chem');
  assert.ok(p.noKey);
  assert.ok(hasKeys([f]) && !hasKeys([g]));
  assert.equal(variantOf({ id: 'notes-chem_u01_s01.1-s01.5_notes_key' }), 'key');
  assert.equal(variantOf({ id: 'notes-chem_u01_notes_student' }), 'student');
});

test('preview images are read from the clone, and only plain png names', { skip }, async () => {
  const sys = nodeSys();
  const g = await loadGallery(sys, ww);
  const name = g.families[0].items[0].images[0];
  assert.match(await previewImage(sys, ww, name), /^data:image\/png;base64,iVBOR/);
  await assert.rejects(previewImage(sys, ww, '../../../etc/passwd'), /Not a preview image/);
});
