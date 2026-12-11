import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXAM_KINDS, schoolYear, examFolder, examSelection, examDefaults, examOptions, tickedKinds, planExam, buildExamTicket, buildExamPrompt, PHYSICS_WRITTEN_FIT } from '../src/create/exam.mjs';
import { loadCourses, courseList } from '../src/core/workwork.mjs';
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

test('an exam can have a study guide, a multiple-choice test and a written test; options stay in their limits', () => {
  assert.deepEqual(Object.values(EXAM_KINDS).map((k) => k.type), ['Study_Guide', 'Test', 'Test']);
  assert.deepEqual(EXAM_KINDS.mc.versions, { min: 1, max: 1, def: 1 });
  assert.deepEqual([EXAM_KINDS.mc.count.min, EXAM_KINDS.mc.count.max, EXAM_KINDS.mc.count.def], [10, 100, 50]);
  assert.deepEqual([EXAM_KINDS.written.count.min, EXAM_KINDS.written.count.max, EXAM_KINDS.written.count.def], [1, 20, 3]);
  assert.deepEqual(tickedKinds(examDefaults({ slug: 'chemistry' })), ['mc']);
  assert.deepEqual(tickedKinds(examDefaults({ slug: 'geology' })), ['mc']);
  assert.deepEqual(tickedKinds(examDefaults({ slug: 'physics' })), ['mc', 'written']);
  const o = examOptions({ slug: 'chemistry' }, { study: true, mc: { count: 500, difficulty: 0, versions: 3 }, written: { on: true, count: 0, versions: 9, difficulty: 'x' } });
  assert.deepEqual(o.mc, { on: true, count: 100, difficulty: 1, versions: 1 });
  assert.deepEqual(o.written, { on: true, count: 1, difficulty: 3, versions: 3 });
  assert.deepEqual(tickedKinds(o), ['study-guide', 'mc', 'written']);
});

test('the selection is in course order, and units with nothing chosen drop out', { skip }, () => {
  const c = course('chemistry');
  const u2 = c.units.find((u) => u.number === 2).sections.map((s) => s.code);
  const sel = examSelection(c, { 3: [], 2: [u2[1], u2[0]], 1: allOf(c, 1)[1] });
  assert.deepEqual(sel.numbers, [1, 2]);
  assert.deepEqual(sel.codes.slice(-2), [u2[0], u2[1]]);
});

test('a midterm multiple-choice test is version A with its key, named by WorkWork', { skip }, () => {
  const c = course('chemistry');
  const plan = planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2, 3, 4), kindId: 'mc', libreoffice: true });
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.resources[0].scope, 'midterm');
  assert.deepEqual(plan.resources[0].outputs.map((o) => o.expectedName), [
    'C Midterm Test A - Units 1-4.docx', 'C Midterm Test A - Units 1-4.pdf',
    'C Midterm Test A Key - Units 1-4.docx', 'C Midterm Test A Key - Units 1-4.pdf']);
  assert.ok(plan.resources[0].outputs.every((o) => o.version === 'A' && !o.differentiation));
  assert.equal(plan.options.count, 50);
});

test('a written test makes each chosen version and its own key, marked Written', { skip }, () => {
  const c = course('geology');
  const opts = examOptions(c, { written: { on: true, versions: 3, count: 5, difficulty: 4 } });
  const plan = planExam({ pack, course: c, scope: 'final', picks: allOf(c, 1, 2, 3), kindId: 'written', opts, libreoffice: true });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.resources[0].outputs.filter((o) => o.format === 'docx').map((o) => o.expectedName), [
    'G Final Test A - Units 1-3 Written.docx', 'G Final Test A Key - Units 1-3 Written.docx',
    'G Final Test B - Units 1-3 Written.docx', 'G Final Test B Key - Units 1-3 Written.docx',
    'G Final Test C - Units 1-3 Written.docx', 'G Final Test C Key - Units 1-3 Written.docx']);
  assert.ok(plan.resources[0].outputs.every((o) => o.differentiation === 'Written'));
  assert.deepEqual(plan.warnings, []);
});

test('Physics warns when the written problems may not fit its 2-page limit', { skip }, () => {
  const c = course('physics');
  const many = examOptions(c, { written: { on: true, count: PHYSICS_WRITTEN_FIT + 1 } });
  assert.match(planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2), kindId: 'written', opts: many }).warnings.join(' '), /2-page limit/);
  const few = examOptions(c, { written: { on: true, count: PHYSICS_WRITTEN_FIT } });
  assert.deepEqual(planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2), kindId: 'written', opts: few }).warnings, []);
  const chem = course('chemistry');
  assert.deepEqual(planExam({ pack, course: chem, scope: 'midterm', picks: allOf(chem, 1, 2), kindId: 'written', opts: examOptions(chem, { written: { on: true, count: 20 } }) }).warnings, []);
});

test('a final study guide has no version, and a gap in the units is listed', { skip }, () => {
  const c = course('geology');
  const plan = planExam({ pack, course: c, scope: 'final', picks: allOf(c, 1, 2, 4), kindId: 'study-guide', opts: examOptions(c, { studyKey: false }) });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.resources[0].outputs.map((o) => [o.expectedName, o.required]), [
    ['G Final Study Guide - Units 1, 2 and 4.docx', true], ['G Final Study Guide - Units 1, 2 and 4.pdf', false]]);
  assert.ok(plan.resources[0].outputs.every((o) => !o.version));
  assert.equal(plan.options, null);
});

test('one unit is not an exam, and nothing is planned until there are two', { skip }, () => {
  const c = course('physics');
  const plan = planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1), kindId: 'mc' });
  assert.equal(plan.resources.length, 0);
  assert.match(plan.problems.join(' '), /two or more units/);
  assert.match(planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2), kindId: 'nonsense' }).problems.join(' '), /study guide or a test/);
});

test('the exam ticket passes the schema and the contract checks, and has no unit', { skip }, () => {
  for (const [slug, kindId, scope] of [['chemistry', 'mc', 'midterm'], ['physics', 'study-guide', 'final'], ['geology', 'written', 'final'], ['physics', 'written', 'midterm']]) {
    const c = course(slug);
    const opts = examOptions(c, { written: { on: true, versions: 2, count: 4, difficulty: 2 }, mc: { count: 40, difficulty: 5 } });
    const plan = planExam({ pack, course: c, scope, picks: allOf(c, 1, 2, 3), kindId, opts, libreoffice: true });
    const t = buildExamTicket({ plan, pack, course: c, scope, year: '2026-27', kindId, jobId: '01M8VMA1C0KNM84VN03R9EER31', createdAt: '2026-12-08T12:00:00Z', pulled: true, device: 'SHULL-HOME' });
    assert.ok(validate(t), JSON.stringify(validate.errors));
    assert.deepEqual(checkTicket(t), [], `${slug} ${kindId}`);
    assert.equal(t.unit, undefined);
    const test_ = { mc: { format: 'multiple-choice', count: 40, difficulty: 5, versions: 1 }, written: { format: 'written', count: 4, difficulty: 2, versions: 2 } }[kindId];
    assert.deepEqual(t.exam, { scope, schoolYear: '2026-27', units: [1, 2, 3], ...(test_ ? { test: test_ } : {}) });
    assert.equal(t.template, EXAM_KINDS[kindId].folder);
  }
  const c = course('chemistry');
  const plan = planExam({ pack, course: c, scope: 'midterm', picks: allOf(c, 1, 2), kindId: 'mc', libreoffice: true });
  const t = buildExamTicket({ plan, pack, course: c, scope: 'midterm', year: '2026-27', kindId: 'mc', jobId: '01M8VMA1C0KNM84VN03R9EER31', createdAt: '2026-12-08T12:00:00Z', pulled: true, device: 'X' });
  t.exam.test.versions = 2;
  assert.match(checkTicket(t).map((p) => p.message).join(' '), /version A only/);
});

test('the prompt starts at the Overseer, states the chosen options and names the folder', { skip }, () => {
  const c = course('physics');
  const picks = allOf(c, 1, 2);
  picks[2] = picks[2].slice(0, 1);
  const opts = examOptions(c, { written: { on: true, versions: 2, count: 6, difficulty: 4 } });
  const plan = planExam({ pack, course: c, scope: 'midterm', picks, kindId: 'written', opts });
  const p = buildExamPrompt({ course: c, scope: 'midterm', year: '2026-27', kindId: 'written', plan, notes: ' Skip vectors. ', jobFolder: 'OUT/<job-id>' });
  assert.match(p, /^Start with the Overseer/);
  assert.match(p, /Exam: Midterm, 2026-27 school year/);
  assert.match(p, /Unit 1: .*\(every section\)/);
  assert.doesNotMatch(p, /Unit 2: .*\(every section\)/);
  assert.match(p, /written problems, 6 problems, versions A, B/);
  assert.match(p, /Difficulty: 4 of 5/);
  assert.match(p, /SHULL-CHG-0171/);
  assert.match(p, /2-page limit/);
  assert.match(p, /Exams\/2026-27 Midterm\//);
  assert.match(p, /- P Midterm Test B Key - Units 1-2 Written\.docx/);
  assert.match(p, /## Teacher notes\nSkip vectors\./);
  assert.match(p, /\.done\.json/);
  const mc = buildExamPrompt({ course: c, scope: 'midterm', year: '2026-27', kindId: 'mc', plan: planExam({ pack, course: c, scope: 'midterm', picks, kindId: 'mc', opts }), jobFolder: 'OUT/x' });
  assert.match(mc, /multiple choice, 50 questions, version A only/);
  assert.doesNotMatch(mc, /2-page/);
  const chem = course('chemistry');
  const sg = planExam({ pack, course: chem, scope: 'final', picks: allOf(chem, 1, 2), kindId: 'study-guide' });
  const q = buildExamPrompt({ course: chem, scope: 'final', year: '2026-27', kindId: 'study-guide', plan: sg, jobFolder: 'OUT/x' });
  assert.match(q, /templates\/study-guide\//);
  assert.doesNotMatch(q, /Difficulty/);
  assert.doesNotMatch(q, /Teacher notes/);
});
