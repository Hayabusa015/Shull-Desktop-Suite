/* Whole units (playbook F): which documents a unit needs, in WorkWork's build order, what already exists,
 * checkpoints, and the queue working through a run: pause at a checkpoint, retry in place, cancel the rest. */
import { test, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { UNIT_STAGES, UNIT_DEFAULTS } from '../src/content/catalog.mjs';
import { useTemplates, checkTemplateList, readTemplateList } from '../src/content/templates.mjs';
import { stageOf, unitSplit, unitTemplates, madeSections, unitDefaults, unitChoices, planUnit, jobLine, unitPromptLines, unitForms } from '../src/create/wholeunit.mjs';
import { buildTicket, buildPrompt, newJobId } from '../src/create/job.mjs';
import { emptyQueue, enqueue, dequeue, nextJob, started, holdBefore, isHeld, stopAtCheckpoint, addToRun, runOf, requeueInRun, runProgress } from '../src/run/runner.mjs';
import { loadQueue, saveQueue } from '../src/core/settings.mjs';
import { loadCourses, courseList } from '../src/core/workwork.mjs';
import { checkTicket } from '../../../packages/generation-schema/check.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { nodeSys, workworkDir, dataUrl } from './helpers.mjs';

afterEach(() => useTemplates(null));

/* WorkWork's template list as it stands (templates/content-factory.json, SHULL-CHG-0174 and 0175). */
const LIST = { schema: 'shull.templates/1', templates: {
  worksheet: { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
  'practice-plain': { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
  notes: { type: 'Guided_Notes', skill: 'build-document', formats: ['docx', 'pdf'], split: 'combined' },
  lab: { type: 'Lab', skill: 'build-lab', formats: ['pdf'] },
  practice: { type: 'Activity', skill: 'build-document', formats: ['docx', 'pdf'] },
  'study-guide': { type: 'Study_Guide', skill: 'build-document', formats: ['docx', 'pdf'] },
  'unit-roadmap': { type: 'Roadmap', skill: 'build-document', formats: ['pdf'], split: 'combined', noKey: true },
  reading: { type: 'Reading', skill: 'build-document', formats: ['docx', 'pdf'], split: 'combined' },
  'quiz-versions': { type: 'Quiz', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined' },
  'quiz-written': { type: 'Quiz', skill: 'build-assessment', formats: ['docx', 'pdf'] },
  'test-mc': { type: 'Test', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined', descriptor: 'Multiple Choice' },
  'test-written': { type: 'Test', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined', descriptor: 'Written' },
  'test-bank': { type: 'Test', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined', descriptor: 'Edulastic' },
  slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true },
} };
const TYPES = ['Practice_Set', 'Guided_Notes', 'Lab', 'Activity', 'Slides', 'Study_Guide', 'Test', 'Quiz', 'Roadmap', 'Reading'];
const useList = () => { const l = checkTemplateList(LIST, { types: TYPES }); assert.deepEqual(l.problems, []); useTemplates({ source: 'workwork', ...l }); };

// A stand-in for WorkWork's documentName(): enough to tell names apart.
const naming = { documentName: ({ type, sections, unit, version, key, extension, descriptor }) =>
  `C ${sections.length === 1 ? sections[0] : `Unit ${unit}`} ${type}${version ? ` ${version}` : ''}${key ? ' Key' : ''}${descriptor ? ` ${descriptor}` : ''}.${extension}` };
const pack = { naming, types: TYPES };
const course = { slug: 'chemistry', name: 'Chemistry' };
const unit = { number: 6, title: 'Chemical Nomenclature', short: 'Nomenclature', sections: ['6.1', '6.2', '6.3', '6.4'].map((code) => ({ code, title: `Section ${code}` })) };

test('the build order is WorkWork’s: start of the unit, slides, notes, practice, labs, quiz, study guide, test', () => {
  assert.deepEqual(UNIT_STAGES.map((s) => s.id), ['start', 'slides', 'notes', 'practice', 'labs', 'quiz', 'study', 'test', 'other']);
  assert.deepEqual(['Roadmap', 'Reading', 'Slides', 'Guided_Notes', 'Practice_Set', 'Lab', 'Activity', 'Quiz', 'Study_Guide', 'Test'].map(stageOf), [0, 0, 1, 2, 3, 4, 4, 5, 6, 7]);
  assert.equal(stageOf('Reference'), UNIT_STAGES.length - 1, 'a type WorkWork adds later still has a place: Other');
  // the workflow it repeats still says so
  const ww = workworkDir();
  if (ww && existsSync(join(ww, 'workflows/build-deliverable.md'))) {
    const text = readFileSync(join(ww, 'workflows/build-deliverable.md'), 'utf8');
    const at = (w) => text.indexOf(w, text.indexOf('## Build order within a section'));
    const order = ['Slide deck', 'Guided notes', 'Practice set', 'Lab or activity', 'Quiz', 'Study guide', 'Unit test'].map(at);
    assert.ok(order.every((n) => n > 0), 'build-deliverable.md still has the build order');
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'and in the same order as UNIT_STAGES');
  }
});

test('every template in the list has a place, in order; the roadmap comes before the reading', () => {
  useList();
  const t = unitTemplates(pack);
  assert.equal(t.length, Object.keys(LIST.templates).length);
  assert.deepEqual(t.map((x) => x.familyId), ['unit-roadmap', 'reading', 'slide', 'notes', 'worksheet', 'practice-plain', 'lab', 'practice', 'quiz-versions', 'quiz-written', 'study-guide', 'test-mc', 'test-written', 'test-bank']);
  assert.equal(unitSplit('study-guide'), 'combined', 'one study guide for the unit, after its last section');
  assert.equal(unitSplit('worksheet'), 'each');
  // a template whose type isn't in WorkWork's naming rules is left out
  assert.ok(!unitTemplates({ ...pack, types: TYPES.filter((x) => x !== 'Slides') }).some((x) => x.familyId === 'slide'));
});

test('a fresh unit starts with the usual set, ticked, with keys and versions as Matt files them', () => {
  useList();
  const d = unitDefaults({ pack, course, unit, jobs: [], library: [] });
  const on = Object.entries(d.items).filter(([, v]) => v.on).map(([k]) => k);
  assert.deepEqual(on.sort(), Object.keys(UNIT_DEFAULTS).sort());
  assert.deepEqual(d.items['quiz-versions'].forms, { key: true, abc: true });
  assert.deepEqual(d.items['test-written'].forms, { key: true, abc: true });
  assert.deepEqual(d.items['unit-roadmap'].forms, {}, 'the roadmap never has a key');
  assert.deepEqual(d.items.lab.forms, { key: true }, 'one not ticked by default still starts with a key');
  assert.deepEqual(unitForms('slide'), {});
  assert.deepEqual(d.checkpoints, ['quiz']);
  assert.ok(Object.values(d.items).every((v) => v.codes.length === 4));
});

test('what exists starts unticked: filed documents and jobs on their way; a cancelled job says nothing', () => {
  useList();
  const job = (template, sections, statusKey = 'needs-review') => ({ statusKey, ticket: { course: 'chemistry', unit: 6, template, resources: [{ sections }] } });
  const jobs = [job('worksheet', ['6.1']), job('worksheet', ['6.2'], 'cancelled'), job('notes', ['6.1', '6.2', '6.3', '6.4']), job('worksheet', ['6.3'], 'generating'), { statusKey: 'filed', ticket: { course: 'physics', unit: 6, template: 'worksheet', resources: [{ sections: ['6.4'] }] } }];
  const library = [
    { course: 'chemistry', unit: 6, type: 'Reading', scope: 'unit', sections: ['6.1', '6.2', '6.3', '6.4'], files: [{ path: 'C Unit 6 Reading - Nomenclature.pdf' }] },
    { course: 'chemistry', unit: 6, type: 'Test', scope: 'unit', sections: ['6.1', '6.2', '6.3', '6.4'], files: [{ topic: 'Nomenclature Written' }] },
  ];
  assert.deepEqual([...madeSections({ course, unit, familyId: 'worksheet', jobs, library })].sort(), ['6.1', '6.3']);
  assert.equal(madeSections({ course, unit, familyId: 'test-written', jobs, library }).size, 4, 'the filed test is the written one, by its word');
  assert.equal(madeSections({ course, unit, familyId: 'test-bank', jobs, library }).size, 0);
  const d = unitDefaults({ pack, course, unit, jobs, library });
  assert.deepEqual(d.items.worksheet, { on: true, codes: ['6.2', '6.4'], forms: { key: true } });
  assert.equal(d.items.notes.on, false, 'one-per-unit notes already made');
  assert.equal(d.items.reading.on, false);
  assert.deepEqual(d.items.reading.codes, ['6.1', '6.2', '6.3', '6.4'], 'ticking it again makes a fresh one for the whole unit');
  assert.equal(d.items['test-written'].on, false);
  assert.equal(d.items['test-bank'].on, true);
});

test('saved choices are kept, but a section the unit no longer has is dropped', () => {
  useList();
  const saved = { items: { worksheet: { on: true, codes: ['6.4', '6.9', '6.2'], forms: { key: false, ab: true } }, slide: { on: false } }, checkpoints: ['test', 'nonsense', 'quiz'] };
  const c = unitChoices({ pack, course, unit, jobs: [], library: [], saved });
  assert.deepEqual(c.items.worksheet, { on: true, codes: ['6.2', '6.4'], forms: { key: false, ab: true } });
  assert.equal(c.items.slide.on, false);
  assert.equal(c.items.notes.on, true, 'not saved: the default');
  assert.deepEqual(c.checkpoints, ['test', 'quiz']);
});

test('the plan: one job per section where the template makes one each, one per unit otherwise, in order, with the checkpoint before the quiz', () => {
  useList();
  const choices = unitDefaults({ pack, course, unit, jobs: [], library: [] });
  const run = planUnit({ pack, course, unit, choices, libreoffice: true });
  assert.deepEqual(run.problems, []);
  const lines = run.jobs.map((j) => `${j.familyId} ${j.codes.join('+')}`);
  assert.deepEqual(lines, [
    'unit-roadmap 6.1+6.2+6.3+6.4', 'reading 6.1+6.2+6.3+6.4',
    'slide 6.1', 'slide 6.2', 'slide 6.3', 'slide 6.4',
    'notes 6.1+6.2+6.3+6.4',
    'worksheet 6.1', 'worksheet 6.2', 'worksheet 6.3', 'worksheet 6.4',
    'quiz-versions 6.1+6.2+6.3+6.4', 'study-guide 6.1+6.2+6.3+6.4', 'test-written 6.1+6.2+6.3+6.4', 'test-bank 6.1+6.2+6.3+6.4',
  ]);
  assert.deepEqual(run.jobs.filter((j) => j.hold).map((j) => j.familyId), ['quiz-versions']);
  assert.equal(run.holds, 1);
  assert.deepEqual(run.jobs.map((j) => j.n), run.jobs.map((_, i) => i + 1));
  const quiz = run.jobs.find((j) => j.familyId === 'quiz-versions');
  assert.deepEqual(quiz.plan.resources[0].outputs.filter((o) => o.format === 'docx').map((o) => o.expectedName), [
    'C Unit 6 Quiz A.docx', 'C Unit 6 Quiz A Key.docx', 'C Unit 6 Quiz B.docx', 'C Unit 6 Quiz B Key.docx', 'C Unit 6 Quiz C.docx', 'C Unit 6 Quiz C Key.docx',
  ]);
  assert.equal(run.jobs.find((j) => j.familyId === 'slide').plan.resources[0].outputs.length, 1, 'one deck, no key');
  assert.equal(run.files, run.jobs.reduce((n, j) => n + j.plan.resources[0].outputs.length, 0));
  assert.equal(jobLine(quiz, unit, 'Quiz A'), 'Quiz A · the whole unit · versions A, B and C');
  assert.equal(jobLine(run.jobs[2], unit, 'Slides'), 'Slides · 6.1');
});

test('no checkpoint on the first job of a run, and a stage with nothing ticked has none', () => {
  useList();
  const choices = unitDefaults({ pack, course, unit, jobs: [], library: [] });
  for (const k of Object.keys(choices.items)) choices.items[k].on = k === 'quiz-versions' || k === 'test-bank';
  choices.checkpoints = ['quiz', 'test', 'notes'];
  const run = planUnit({ pack, course, unit, choices });
  assert.deepEqual(run.jobs.map((j) => [j.familyId, j.hold]), [['quiz-versions', false], ['test-bank', true]]);
  choices.items['quiz-versions'].codes = [];
  assert.match(planUnit({ pack, course, unit, choices }).problems.join(' '), /Choose at least one section/);
});

test('a whole-unit job is an ordinary ticket, and its prompt says where it sits and what came before', () => {
  useList();
  const run = planUnit({ pack, course, unit, choices: unitDefaults({ pack, course, unit, jobs: [], library: [] }) });
  const j = run.jobs.find((x) => x.familyId === 'worksheet');
  const ticket = buildTicket({ plan: j.plan, pack: { ...pack, commit: 'a'.repeat(40), naming }, course, unit, familyId: j.familyId, jobId: newJobId(), createdAt: '2026-12-11T12:00:00Z', pulled: true, device: 'PC' });
  assert.equal(ticket.template, 'worksheet');
  assert.equal(ticket.resources.length, 1);
  const lines = unitPromptLines({ unit, run: { step: j.n, of: run.jobs.length, before: [{ line: 'Slides · 6.1', dir: '/out/01A' }] } });
  const prompt = buildPrompt({ family: { id: 'worksheet', name: 'Practice set' }, course, unit: { ...unit, sections: unit.sections }, plan: j.plan, jobFolder: '/out/<job-id>', more: lines });
  assert.match(prompt, /^Start with the Overseer/);
  assert.match(prompt, new RegExp(`This is job ${j.n} of ${run.jobs.length} for Unit 6`));
  assert.match(prompt, /workflows\/build-deliverable\.md/);
  assert.match(prompt, /- Slides · 6\.1: `\/out\/01A`/);
  assert.ok(prompt.indexOf('## Part of a whole unit') < prompt.indexOf('## Where things are'));
  assert.doesNotMatch(unitPromptLines({ unit, run: { step: 1, of: 3, before: [] } }).join('\n'), /Made earlier/);
});

/* ---------- the queue ---------- */

test('a checkpoint: the line stops before the held job and lets it go on resume', () => {
  let q = emptyQueue();
  for (const id of ['A', 'B', 'C']) q = enqueue(q, id);
  q = holdBefore(q, 'B');
  q = started(q, 'A', 's1');
  assert.equal(nextJob(q, null), 'B');
  assert.ok(isHeld(q, 'B'));
  q = stopAtCheckpoint(q, 'B');
  assert.equal(q.paused, true);
  assert.equal(q.checkpoint, 'B');
  assert.equal(isHeld(q, 'B'), false);
  assert.equal(nextJob(q, null), null, 'paused');
  assert.equal(nextJob({ ...q, paused: false }, null), 'B');
  // a held job taken out of the line takes its checkpoint with it
  const r = dequeue(holdBefore(q, 'C'), 'C');
  assert.equal(isHeld(r, 'C'), false);
});

test('a run records its jobs; a retried job goes back in its place, ahead of later jobs still waiting', () => {
  let q = emptyQueue();
  const run = { id: 'u1', course: 'chemistry', unit: 6, title: 'Chemistry Unit 6' };
  for (const id of ['A', 'B', 'C', 'D', 'E']) { q = enqueue(q, id); q = addToRun(q, run, id, new Date('2026-12-11T12:00:00Z')); }
  q = enqueue(q, 'X'); // another job, not in the run
  assert.deepEqual(q.units.u1.jobs, ['A', 'B', 'C', 'D', 'E']);
  assert.equal(q.units.u1.createdAt, '2026-12-11T12:00:00.000Z');
  assert.equal(runOf(q, 'C')[0], 'u1');
  assert.equal(runOf(q, 'X'), null);
  q = started(q, 'A', 's'); q = started(q, 'B', 's'); q = started(q, 'C', 's');
  assert.deepEqual(q.order, ['D', 'E', 'X']);
  q = requeueInRun(q, 'B');
  assert.deepEqual(q.order, ['B', 'D', 'E', 'X'], 'B goes before D, its run’s next job');
  q = started(q, 'B', 's'); q = started(q, 'D', 's'); q = started(q, 'E', 's');
  q = requeueInRun(q, 'C');
  assert.deepEqual(q.order, ['X', 'C'], 'nothing later from its run is waiting: the end');
  assert.deepEqual(requeueInRun(q, 'Y').order, ['X', 'C', 'Y']);
  assert.equal(requeueInRun(q, 'Y').runs.Y.attempt, 0);
});

test('a run’s progress comes from its jobs’ statuses', () => {
  const keys = { A: 'filed', B: 'needs-review', C: 'interrupted', D: 'generating', E: 'queued', F: 'cancelled', G: null };
  const p = runProgress({ jobs: Object.keys(keys) }, (id) => keys[id]);
  assert.deepEqual(p, { total: 7, made: 2, filed: 1, running: 1, waiting: 1, stopped: 1, attention: 0, cancelled: 1, gone: 1 });
});

test('the saved queue keeps checkpoints and runs, and drops what is malformed', async () => {
  const sys = nodeSys({ home: mkdtempSync(join(tmpdir(), 'cf-q-')) });
  const q = { ...emptyQueue(), order: ['B'], holds: { B: true }, checkpoint: 'B', units: { u1: { course: 'chemistry', unit: 6, title: 'x', jobs: ['A', 'B'] }, bad: { jobs: 'no' } } };
  await saveQueue(sys, q);
  const back = await loadQueue(sys);
  assert.deepEqual(back.holds, { B: true });
  assert.equal(back.checkpoint, 'B');
  assert.deepEqual(Object.keys(back.units), ['u1']);
  await saveQueue(sys, emptyQueue());
  assert.deepEqual(await loadQueue(sys), emptyQueue(), 'an old queue loads as before');
});

/* ---------- against the real WorkWork ---------- */

const ww = workworkDir();
let real = null;
before(async () => { if (ww) real = await loadCourses(nodeSys(), ww, dataUrl); });

test('against the real WorkWork: a whole unit plans with WorkWork’s own names, and every ticket checks', { skip: ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)' }, async () => {
  const list = await readTemplateList(nodeSys(), ww, { types: real.types });
  if (list.source === 'workwork') useTemplates(list); else { const l = checkTemplateList(LIST, { types: real.types }); useTemplates({ source: 'workwork', ...l }); }
  const plans = courseList(real).flatMap((c) => c.units.filter((u) => u.sections.length).map((u) => ({ c, u, run: planUnit({ pack: real, course: c, unit: u, choices: unitDefaults({ pack: real, course: c, unit: u, jobs: [], library: [] }), libreoffice: true }) })));
  // A name WorkWork refuses (a section title past 20 characters with no approved short title) is a problem the plan names, by job.
  for (const { run } of plans) for (const p of run.problems) assert.match(p, /^.+ \(.+\): /);
  const ok = plans.filter((x) => !x.run.problems.length);
  assert.ok(ok.length, 'at least one unit plans with no problems');
  for (const { c, u, run } of ok) {
    assert.ok(run.jobs.length >= u.sections.length + 4);
    for (const j of run.jobs) {
      const t = buildTicket({ plan: j.plan, pack: real, course: c, unit: u, familyId: j.familyId, jobId: newJobId(), createdAt: '2026-12-11T12:00:00Z', pulled: true, device: 'PC' });
      assert.deepEqual(checkTicket(t), [], `${c.slug} ${u.number} ${j.familyId} ${j.codes.join(',')}`);
    }
  }
});

test('with WorkWork\'s slide default of one deck a unit (SHULL-CHG-0191), a whole unit makes one slide deck named for the unit', () => {
  const l = checkTemplateList({ ...LIST, templates: { ...LIST.templates, slide: { ...LIST.templates.slide, split: 'combined' } } }, { types: TYPES });
  assert.deepEqual(l.problems, []);
  useTemplates({ source: 'workwork', ...l });
  assert.equal(unitSplit('slide'), 'combined');
  const choices = unitDefaults({ pack, course, unit, jobs: [], library: [] });
  const run = planUnit({ pack, course, unit, choices, libreoffice: true });
  const slides = run.jobs.filter((j) => j.familyId === 'slide');
  assert.equal(slides.length, 1);
  assert.deepEqual(slides[0].codes, ['6.1', '6.2', '6.3', '6.4']);
  assert.match(slides[0].plan.resources[0].outputs[0].expectedName, /^C Unit 6 Slides/);
  assert.equal(slides[0].plan.resources[0].scope, 'unit');
});
