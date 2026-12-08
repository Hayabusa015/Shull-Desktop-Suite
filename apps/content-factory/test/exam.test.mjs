import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXAM_KINDS, schoolYear, examFolder, examSelection, planExam, buildExamTicket, buildExamPrompt } from '../src/exam.mjs';
import { loadCourses, courseList } from '../src/workwork.mjs';
import { checkTicket } from '../../../packages/generation-schema/check.mjs';
import { nodeSys, workworkDir, dataUrl } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const schemaDir = resolve(here, '../../../packages/generation-schema');
const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';

let pack, validate;
before(async () => {
  if (!ww) return;
  pack = await loadCourses(nodeSys(), ww, dataUrl);
  const req = createRequire(join(schemaDir, 'package.json'));
  const ajv = new (req('ajv/dist/2020.js'))({ allErrors: true, strict: true, strictRequired: false, strictTypes: false });
  req('ajv-formats')(ajv);
  validate = ajv.compile(JSON.parse(readFileSync(join(schemaDir, 'schema/ticket.schema.json'), 'utf8')));
});

const course = (slug) => courseList(pack).find((c) => c.slug === slug);
const allOf = (c, ...units) => Object.fromEntries(units.map((n) => [n, c.units.find((u) => u.number === n).sections.map((s) => s.code)]));

test('the school year turns over in July, as the exam folder names it', () => {
  assert.equal(schoolYear(new Date(2026, 11, 8)), '2026-27');
  assert.equal(schoolYear(new Date(2027, 4, 20)), '2026-27');
  assert.equal(schoolYear(new Date(2027, 6, 1)), '2027-28');
  assert.equal(schoolYear(new Date(2099, 8, 1)), '2099-00');
  assert.equal(examFolder('midterm', '2026-27'), 'Exams/2026-27 Midterm');
  assert.equal(examFolder('final', '2026-27'), 'Exams/2026-27 Final');
});

test('only a study guide and a test have an exam form', () => {
  assert.deepEqual(Object.values(EXAM_KINDS).map((k) => k.type), ['Study_Guide', 'Test']);
  assert.equal(EXAM_KINDS.test.version, 'A');
  assert.equal(EXAM_KINDS['study-guide'].version, undefined);
});

test('the selection is in course order, and units with nothing chosen drop out', { skip }, () => {
  const c = course('chemistry');
  const u2 = c.units.find((u) => u.number === 2).sections.map((s) => s.code);
  const sel = examSelection(c, { 3: [], 2: [u2[1], u2[0]], 1: allOf(c, 1)[1] });
  assert.deepEqual(sel.numbers, [1, 2]);
  assert.deepEqual(sel.codes.slice(-2), [u2[0], u2[1]]);
});

test('a midterm test is version A, named by WorkWork, with an optional key', { skip }, () => {
  const c = course('chemistry');
  const plan = planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2, 3, 4), kindId: 'test', forms: { key: true }, libreoffice: true });
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.resources.length, 1);
  assert.equal(plan.resources[0].scope, 'midterm');
  assert.deepEqual(plan.resources[0].outputs.map((o) => o.expectedName), [
    'C Midterm Test A - Units 1-4.docx', 'C Midterm Test A - Units 1-4.pdf',
    'C Midterm Test A Key - Units 1-4.docx', 'C Midterm Test A Key - Units 1-4.pdf']);
  assert.ok(plan.resources[0].outputs.every((o) => o.version === 'A'));
});

test('a final study guide has no version, and a gap in the units is listed', { skip }, () => {
  const c = course('geology');
  const plan = planExam({ pack, course: c, scope: 'final', picks: allOf(c, 1, 2, 4), kindId: 'study-guide' });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.resources[0].outputs.map((o) => [o.expectedName, o.required]), [
    ['G Final Study Guide - Units 1, 2 and 4.docx', true], ['G Final Study Guide - Units 1, 2 and 4.pdf', false]]);
  assert.ok(plan.resources[0].outputs.every((o) => !o.version));
});

test('one unit is not an exam, and nothing is planned until there are two', { skip }, () => {
  const c = course('physics');
  const plan = planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1), kindId: 'test' });
  assert.equal(plan.resources.length, 0);
  assert.match(plan.problems.join(' '), /two or more units/);
  assert.match(planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2), kindId: 'nonsense' }).problems.join(' '), /study guide or a test/);
});

test('the exam ticket passes the schema and the contract checks, and has no unit', { skip }, () => {
  for (const [slug, kindId, scope] of [['chemistry', 'test', 'midterm'], ['physics', 'study-guide', 'final'], ['geology', 'test', 'final']]) {
    const c = course(slug);
    const plan = planExam({ pack, course: c, scope, picks: allOf(c, 1, 2, 3), kindId, forms: { key: kindId === 'test' }, libreoffice: true });
    const t = buildExamTicket({ plan, pack, course: c, scope, year: '2026-27', kindId, jobId: '01M8VMA1C0KNM84VN03R9EER31', createdAt: '2026-12-08T12:00:00Z', pulled: true, device: 'SHULL-HOME' });
    assert.ok(validate(t), JSON.stringify(validate.errors));
    assert.deepEqual(checkTicket(t), [], slug);
    assert.equal(t.unit, undefined);
    assert.deepEqual(t.exam, { scope, schoolYear: '2026-27', units: [1, 2, 3] });
    assert.equal(t.template, EXAM_KINDS[kindId].folder);
  }
});

test('the prompt starts at the Overseer, points at the exam rules and names the folder', { skip }, () => {
  const c = course('physics');
  const picks = allOf(c, 1, 2);
  picks[2] = picks[2].slice(0, 1);
  const plan = planExam({ pack, course: c, scope: 'midterm', picks, kindId: 'test', forms: { key: true } });
  const p = buildExamPrompt({ course: c, scope: 'midterm', year: '2026-27', kindId: 'test', plan, notes: ' Skip vectors. ', jobFolder: 'OUT/<job-id>' });
  assert.match(p, /^Start with the Overseer/);
  assert.match(p, /Exam: Midterm, 2026-27 school year/);
  assert.match(p, /Unit 1: .*\(every section\)/);
  assert.doesNotMatch(p, /Unit 2: .*\(every section\)/);
  assert.match(p, /courses\/physics\/DECISIONS\.md` \(SHULL-CHG-0169\)/);
  assert.match(p, /written-problems sheet .* do not make it in this job/);
  assert.match(p, /Exams\/2026-27 Midterm\//);
  assert.match(p, /- P Midterm Test A Key - Units 1-2\.docx/);
  assert.match(p, /## Teacher notes\nSkip vectors\./);
  assert.match(p, /\.done\.json/);
  const chem = course('chemistry');
  const sg = planExam({ pack, course: chem, scope: 'final', picks: allOf(chem, 1, 2), kindId: 'study-guide' });
  const q = buildExamPrompt({ course: chem, scope: 'final', year: '2026-27', kindId: 'study-guide', plan: sg, jobFolder: 'OUT/x' });
  assert.match(q, /templates\/study-guide\//);
  assert.doesNotMatch(q, /written-problems/);
  assert.doesNotMatch(q, /Teacher notes/);
});
