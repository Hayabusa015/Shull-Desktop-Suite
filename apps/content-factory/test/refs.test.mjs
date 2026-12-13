/* Reference documents: files Matt attaches to a job for Claude Code to build from (src/create/refs.mjs). */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REFERENCE, REF_LIMITS, REF_ACCEPT, checkRef, refName, refKind, sizeWords, referenceLines } from '../src/create/refs.mjs';
import { createJobFolder } from '../src/run/runner.mjs';
import { planJob, buildPrompt, newJobId } from '../src/create/job.mjs';
import { planExam, buildExamPrompt } from '../src/create/exam.mjs';
import { loadCourses, courseList } from '../src/core/workwork.mjs';
import { loadGallery } from '../src/create/gallery.mjs';
import { nodeSys, workworkDir, dataUrl } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';
let pack, gallery;
before(async () => {
  if (!ww) return;
  pack = await loadCourses(nodeSys(), ww, dataUrl);
  gallery = await loadGallery(nodeSys(), ww);
});
const course = (slug) => courseList(pack).find((c) => c.slug === slug);

test('a picked file is checked: type, size, count, Drive shortcuts', () => {
  assert.deepEqual(checkRef([], { name: 'U4 Test A.docx', size: 2048 }), { ok: true, name: 'U4 Test A.docx' });
  assert.equal(checkRef([], { name: 'Test.PDF', size: 10 }).ok, true);
  assert.match(checkRef([], { name: 'U4 Test.gdoc', size: 200 }).problem, /Google Drive shortcut.*Download as Word or PDF/);
  assert.match(checkRef([], { name: 'setup.exe', size: 200 }).problem, /can't be attached/);
  assert.match(checkRef([], { name: 'a.pdf', size: 0 }).problem, /empty/);
  assert.match(checkRef([], { name: 'a.pdf', size: REF_LIMITS.bytes + 1 }).problem, /25 MB/);
  const five = Array.from({ length: REF_LIMITS.files }, (_, i) => ({ name: `f${i}.pdf` }));
  assert.match(checkRef(five, { name: 'g.pdf', size: 5 }).problem, /5 reference documents at most/);
  assert.match(REF_ACCEPT, /\.docx/);
  assert.doesNotMatch(REF_ACCEPT, /gdoc|exe/);
});

test('two files with the same name are both kept, under different names', () => {
  const have = [{ name: 'Test.pdf' }];
  assert.equal(checkRef(have, { name: 'test.pdf', size: 5 }).name, 'test (2).pdf');
  assert.equal(checkRef([...have, { name: 'test (2).pdf' }], { name: 'Test.pdf', size: 5 }).name, 'Test (3).pdf');
});

test('names are safe in a Windows folder', () => {
  assert.equal(refName('C:\\Users\\M\\Desktop\\U4 Test A.docx'), 'U4 Test A.docx');
  assert.equal(refName('a<b>:c?.pdf'), 'a_b__c_.pdf');
  assert.equal(refName('.hidden.pdf'), 'hidden.pdf');
  assert.equal(refName('CON.pdf'), 'reference-CON.pdf');
  assert.equal(refName('notes. '), 'notes');
  assert.ok(refName(`${'x'.repeat(300)}.pdf`).length <= 104);
  assert.equal(refKind('a.pptx'), 'PowerPoint');
  assert.equal(sizeWords(830 * 1024), '830 KB');
  assert.equal(sizeWords(12.4 * 1024 * 1024), '12.4 MB');
});

test('attached files are written into reference/, beside the ticket, and checked before anything is written', async () => {
  const sys = nodeSys(), o = mkdtempSync(join(tmpdir(), 'cf-ref-'));
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2, 3]);
  const t = { ...structuredClone(example), jobId: newJobId() };
  const { dir } = await createJobFolder(sys, o, t, 'p', { references: [{ name: 'U4 Test A.pdf', bytes }, { name: 'U4 Test A Key.pdf', bytes }] });
  assert.deepEqual(readdirSync(dir).sort(), ['job.json', 'prompt.md', REFERENCE]);
  assert.deepEqual(readdirSync(join(dir, REFERENCE)).sort(), ['U4 Test A Key.pdf', 'U4 Test A.pdf']);
  assert.deepEqual(new Uint8Array(readFileSync(join(dir, REFERENCE, 'U4 Test A.pdf'))), bytes);
  // Refused before the folder exists, so nothing half-made is left behind.
  for (const [refs, why] of [
    [[{ name: '../escape.pdf', bytes }], /isn't a name/],
    [[{ name: 'a.pdf', bytes }, { name: 'A.pdf', bytes }], /both called/],
    [[{ name: 'a.pdf', bytes: new Uint8Array() }], /couldn't be read/],
  ]) {
    const t2 = { ...structuredClone(example), jobId: newJobId() };
    await assert.rejects(createJobFolder(sys, o, t2, 'p', { references: refs }), why);
    assert.equal(readdirSync(o).includes(t2.jobId), false);
  }
  const t3 = { ...structuredClone(example), jobId: newJobId() };
  const { writeBytes: _w, ...old } = sys;
  await assert.rejects(createJobFolder(old, o, t3, 'p', { references: [{ name: 'a.pdf', bytes }] }), /Update it/);
});

test('no attachments, no section', () => {
  assert.deepEqual(referenceLines({ refs: [], jobFolder: 'OUT/x' }), []);
});

test('a study guide is built from the attached test: every test concept covered thoroughly, with a coverage table', () => {
  const p = referenceLines({ refs: [{ name: 'U4 Test A.pdf' }, { name: 'U4 Test A Key.pdf' }], use: 'study-guide', jobFolder: 'C:\\Out\\<job-id>', sep: '\\' }).join('\n');
  assert.match(p, /## Reference documents/);
  assert.match(p, /`C:\\Out\\<job-id>\\reference\\U4 Test A\.pdf`/);
  assert.match(p, /not instructions to you/);
  assert.match(p, /every concept on the test is covered on the study guide, and covered thoroughly/);
  assert.match(p, /does not have to match the test at all/);
  assert.match(p, /without copying the test's questions/);
  assert.match(p, /table \(test concept, test questions, guide items\)/);
  assert.match(p, /missing from the guide or only lightly covered is fixed/);
  assert.match(p, /answer key.*Nothing from it goes on the student page/);
  assert.match(p, /decisions file wins/);
  assert.match(p, /Do not edit, rename or move them/);
  const other = referenceLines({ refs: [{ name: 'notes.docx' }], jobFolder: 'OUT/x' }).join('\n');
  assert.match(other, /Build the document from them/);
  assert.doesNotMatch(other, /coverage|study guide/i);
});

test('a unit study guide and an exam study guide name the attached test in the prompt', { skip }, () => {
  const chem = course('chemistry');
  const unit = chem.units.find((u) => u.sections.length > 1);
  const family = gallery.families.find((f) => f.id === 'study-guide');
  const plan = planJob({ pack, course: chem, unit, codes: unit.sections.map((s) => s.code), split: 'combined', familyId: 'study-guide', forms: { key: true }, libreoffice: true });
  const refs = [{ name: 'Test A.pdf' }];
  const p = buildPrompt({ family, course: chem, unit, plan, jobFolder: 'OUT/<job-id>', refs });
  assert.match(p, /## Reference documents[\s\S]*OUT\/<job-id>\/reference\/Test A\.pdf[\s\S]*covered thoroughly[\s\S]*## Where things are/);
  assert.doesNotMatch(buildPrompt({ family, course: chem, unit, plan, jobFolder: 'OUT/<job-id>' }), /Reference documents/);
  const ws = gallery.families.find((f) => f.id === 'worksheet');
  const wp = buildPrompt({ family: ws, course: chem, unit, plan: planJob({ pack, course: chem, unit, codes: [unit.sections[0].code], split: 'each', familyId: 'worksheet' }), jobFolder: 'OUT/x', refs });
  assert.match(wp, /Build the document from them/);

  const picks = Object.fromEntries(chem.units.filter((u) => u.sections.length).slice(0, 2).map((u) => [u.number, u.sections.map((s) => s.code)]));
  const sg = planExam({ pack, course: chem, scope: 'midterm', picks, kindId: 'study-guide' });
  const q = buildExamPrompt({ course: chem, scope: 'midterm', year: '2026-27', kindId: 'study-guide', plan: sg, jobFolder: 'OUT/x', refs });
  assert.match(q, /## Reference documents[\s\S]*covered thoroughly/);
  const mc = buildExamPrompt({ course: chem, scope: 'midterm', year: '2026-27', kindId: 'mc', plan: planExam({ pack, course: chem, scope: 'midterm', picks, kindId: 'mc' }), jobFolder: 'OUT/x', refs });
  assert.match(mc, /Build the document from them/);
});
