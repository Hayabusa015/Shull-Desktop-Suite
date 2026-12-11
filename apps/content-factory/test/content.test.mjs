/* The content catalog, the shared ticket and prompt parts, and WorkWork's template list (option 3). */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEMPLATES, EXAM_KINDS, OPTIONS, DEFAULT_OPTIONS } from '../src/content/catalog.mjs';
import { templates, templateFor, templateSource, useTemplates, readTemplateList, checkTemplateList, familyOf, canTicket, optionsFor, formsFor, defaultSplit, tickForm, versionLetters, familyForResource, TEMPLATE_LIST } from '../src/content/templates.mjs';
import { planRevision } from '../src/create/revise.mjs';
import { planJob } from '../src/create/job.mjs';
import { ticketHead, ticketOutput } from '../src/content/ticket.mjs';
import { overseerLine, promptHead, FILING_LINE } from '../src/content/prompt.mjs';
import { columns, COLUMNS } from '../src/review/unitmap.mjs';
import { makeRequest } from '../src/phone/remote.mjs';
import { nodeSys } from './helpers.mjs';

afterEach(() => useTemplates(null));

const TYPES = ['Practice_Set', 'Guided_Notes', 'Lab', 'Activity', 'Slides', 'Study_Guide', 'Test', 'Quiz'];
const clone = (list) => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-ww-'));
  if (list !== undefined) {
    mkdirSync(join(dir, 'templates'), { recursive: true });
    writeFileSync(join(dir, ...TEMPLATE_LIST.split('/')), typeof list === 'string' ? list : JSON.stringify(list));
  }
  return dir;
};
const sys = nodeSys({ home: tmpdir() });

test('the exam study guide is the study-guide template, not a second copy', () => {
  const sg = EXAM_KINDS['study-guide'];
  assert.deepEqual([sg.type, sg.skill, sg.formats], [TEMPLATES['study-guide'].type, TEMPLATES['study-guide'].skill, TEMPLATES['study-guide'].formats]);
});

test('without a WorkWork list, the built-in table is used exactly as before', async () => {
  const list = await readTemplateList(sys, clone(), { types: TYPES });
  assert.deepEqual(list, { source: 'built-in', table: null, problems: [] });
  useTemplates(list);
  assert.equal(templates(), TEMPLATES);
  assert.deepEqual(templateSource(), { source: 'built-in', problems: [] });
  assert.equal(defaultSplit('notes'), 'combined');
  assert.equal(defaultSplit('worksheet'), 'each');
  assert.deepEqual(formsFor('slide').map((f) => f.id), ['ab', 'abc', 'modified', 'challenge']);
  assert.deepEqual(columns(), COLUMNS);
});

test("WorkWork's list replaces the built-in table everywhere it is read", async () => {
  const list = await readTemplateList(sys, clone({ schema: 'shull.templates/1', templates: {
    worksheet: { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
    quiz: { type: 'Quiz', skill: 'build-assessment', formats: ['docx', 'pdf', 'pdf'], split: 'combined' },
    slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true },
  } }), { types: TYPES });
  assert.equal(list.source, 'workwork');
  assert.deepEqual(list.problems, []);
  useTemplates(list);
  assert.deepEqual(Object.keys(templates()), ['worksheet', 'quiz', 'slide']);
  assert.deepEqual(templateFor('quiz'), { type: 'Quiz', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined' });
  assert.equal(templateFor('lab'), null);
  assert.equal(familyOf('Quiz').id, 'quiz');
  assert.equal(familyOf('Lab'), null);
  assert.equal(canTicket('quiz', { types: TYPES }), true);
  assert.equal(defaultSplit('quiz'), 'combined');
  assert.equal(optionsFor('quiz'), DEFAULT_OPTIONS);
  assert.equal(optionsFor('worksheet'), OPTIONS.worksheet);
  assert.deepEqual(columns().map((c) => c.type), ['Practice_Set', 'Quiz', 'Slides']);
  assert.equal(templateSource().source, 'workwork');
});

test('entries that cannot be used are left out and said why; nothing usable means the built-in table', async () => {
  const { table, problems } = checkTemplateList({ schema: 'shull.templates/1', templates: {
    ok: { type: 'Lab', skill: 'build-lab', formats: ['pdf'] },
    'Bad Name': { type: 'Lab', skill: 'build-lab', formats: ['pdf'] },
    notype: { type: 'Nope_Type', skill: 'build-lab', formats: ['pdf'] },
    fmt: { type: 'Lab', skill: 'build-lab', formats: ['exe'] },
    split: { type: 'Lab', skill: 'build-lab', formats: ['pdf'], split: 'some' },
  } }, { types: TYPES });
  assert.deepEqual(Object.keys(table), ['ok']);
  assert.equal(problems.length, 4);
  assert.ok(problems.every((p) => p.startsWith(TEMPLATE_LIST)));

  for (const bad of ['{not json', JSON.stringify({ schema: 'other/1', templates: {} }), JSON.stringify({ schema: 'shull.templates/1', templates: { x: { type: 'Nope' } } })]) {
    const list = await readTemplateList(sys, clone(bad), { types: TYPES });
    assert.equal(list.source, 'built-in');
    assert.ok(list.problems.length >= 1);
    useTemplates(list);
    assert.equal(templates(), TEMPLATES);
    assert.equal(templateSource().problems.length, list.problems.length);
  }
});

test('every ticket and prompt opens the same way', () => {
  const head = ticketHead({ jobId: 'J', createdAt: 'T', device: 'pc', pack: { commit: 'c', origin: { localChanges: false } }, pulled: true });
  assert.deepEqual(Object.keys(head), ['schema', 'kind', 'jobId', 'createdAt', 'createdBy', 'workwork']);
  assert.deepEqual(ticketOutput({ line: 'r1.o1', role: 'key', format: 'pdf', expectedName: 'x.pdf', required: true, existing: true, version: '' }),
    { line: 'r1.o1', role: 'key', format: 'pdf', expectedName: 'x.pdf' });
  assert.deepEqual(promptHead(), [overseerLine(), '', FILING_LINE, '']);
  assert.match(overseerLine('a revision of a classroom deliverable'), /This is a revision of a classroom deliverable, so it routes/);
});

test("a phone request is checked against the PC's catalog when it has one", () => {
  const choices = { course: 'physics', unit: 1, codes: ['1.1'], familyId: 'quiz' };
  assert.throws(() => makeRequest(choices, { id: 'I' }), /Choose a template/);
  assert.equal(makeRequest(choices, { id: 'I', known: ['quiz'] }).familyId, 'quiz');
  assert.throws(() => makeRequest({ ...choices, familyId: 'worksheet' }, { id: 'I', known: ['quiz'] }), /Choose a template/);
});

test('versions: none, A and B, or A, B and C; ticking one unticks the other', () => {
  assert.deepEqual(versionLetters({}), []);
  assert.deepEqual(versionLetters({ ab: true }), ['A', 'B']);
  assert.deepEqual(versionLetters({ abc: true }), ['A', 'B', 'C']);
  assert.deepEqual(versionLetters({ ab: true, abc: true }), ['A', 'B', 'C']);
  assert.deepEqual(tickForm({ ab: true, key: true }, 'abc', true), { ab: false, key: true, abc: true });
  assert.deepEqual(tickForm({ abc: true }, 'ab', true), { abc: false, ab: true });
  assert.deepEqual(tickForm({ abc: true, ab: false }, 'abc', false), { abc: false, ab: false });
  assert.deepEqual(tickForm({ ab: true }, 'key', true), { ab: true, key: true });
});

test('A, B and C versions make three parallel forms, each with its key', () => {
  const naming = { documentName: (a) => `${a.sections.join('+')} ${a.type}${a.version ? ` ${a.version}` : ''}${a.key ? ' Key' : ''}.${a.extension}` };
  const unit = { number: 3, title: 'Forces', sections: [{ code: '3.1', title: 'Newton' }] };
  const plan = planJob({ pack: { naming, types: TYPES }, course: { slug: 'physics' }, unit, codes: ['3.1'], split: 'each', familyId: 'worksheet', forms: { abc: true, key: true }, libreoffice: true });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.resources[0].outputs.filter((o) => o.format === 'docx').map((o) => o.expectedName),
    ['3.1 Practice_Set A.docx', '3.1 Practice_Set A Key.docx', '3.1 Practice_Set B.docx', '3.1 Practice_Set B Key.docx', '3.1 Practice_Set C.docx', '3.1 Practice_Set C Key.docx']);
  assert.deepEqual([...new Set(plan.resources[0].outputs.map((o) => o.version))], ['A', 'B', 'C']);
});

/* WorkWork's three test templates share the Test type; each one's descriptor goes into its file names. */
const TESTS = { schema: 'shull.templates/1', templates: {
  worksheet: { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
  'practice-plain': { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
  'test-mc': { type: 'Test', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined', descriptor: 'Multiple Choice' },
  'test-written': { type: 'Test', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined', descriptor: 'Written' },
  'test-bank': { type: 'Test', skill: 'build-assessment', formats: ['docx', 'pdf'], split: 'combined', descriptor: 'Edulastic' },
} };
// documentName's unit form, as WorkWork writes it: descriptor words follow the title, minus any the title has.
const wwNaming = { documentName: ({ type, sections, unit, unitTitle, topic, version, key, extension, descriptor }) => {
  const single = sections.length === 1;
  const label = `${type.replace(/_/g, ' ')}${version ? ` ${version}` : ''}${key ? ' Key' : ''}`;
  const t = single ? topic : unitTitle;
  const have = new Set(t.toLowerCase().split(/\s+/));
  const extra = (descriptor ?? '').split(/\s+/).filter((w) => w && !have.has(w.toLowerCase())).join(' ');
  return `${single ? `P${sections[0]}` : `P Unit ${unit}`} ${label} - ${t}${extra ? ` ${extra}` : ''}.${extension}`;
} };
const forces = { number: 3, title: 'Forces and Motion', short: 'Forces and Motion', sections: [{ code: '3.1', title: 'Newton' }, { code: '3.2', title: 'Friction' }] };
const testPack = { naming: wwNaming, types: TYPES };

test("three test templates plan three different file names, each with its template's word", () => {
  const list = checkTemplateList(TESTS, { types: TYPES });
  assert.deepEqual(list.problems, []);
  assert.equal(list.table['test-mc'].descriptor, 'Multiple Choice');
  useTemplates({ source: 'workwork', ...list });
  const names = (familyId, forms = {}) => planJob({ pack: testPack, course: { slug: 'physics' }, unit: forces, codes: ['3.1', '3.2'], split: 'combined', familyId, forms, libreoffice: true })
    .resources.flatMap((r) => r.outputs.filter((o) => o.format === 'docx').map((o) => o.expectedName));
  assert.deepEqual(names('test-mc'), ['P Unit 3 Test - Forces and Motion Multiple Choice.docx']);
  assert.deepEqual(names('test-written'), ['P Unit 3 Test - Forces and Motion Written.docx']);
  assert.deepEqual(names('test-bank'), ['P Unit 3 Test - Forces and Motion Edulastic.docx']);
  // with versions, keys and a modified form, the word stays and the form's word follows it
  assert.deepEqual(names('test-written', { ab: true, key: true, modified: true }), [
    'P Unit 3 Test A - Forces and Motion Written.docx', 'P Unit 3 Test A Key - Forces and Motion Written.docx',
    'P Unit 3 Test B - Forces and Motion Written.docx', 'P Unit 3 Test B Key - Forces and Motion Written.docx',
    'P Unit 3 Test - Forces and Motion Written Modified.docx', 'P Unit 3 Test Key - Forces and Motion Written Modified.docx',
  ]);
  // the ticket's differentiation is only the form (the schema allows one word); the template's word is in the name
  const plan = planJob({ pack: testPack, course: { slug: 'physics' }, unit: forces, codes: ['3.1', '3.2'], split: 'combined', familyId: 'test-mc', forms: { modified: true }, libreoffice: true });
  assert.deepEqual([...new Set(plan.resources[0].outputs.map((o) => o.differentiation ?? null))], [null, 'Modified']);
  // the unit map has one column per type, not one per template
  assert.deepEqual(columns().map((c) => c.type), ['Practice_Set', 'Test']);
});

test('a descriptor that is not a few capitalised words is left out with the reason', () => {
  const { table, problems } = checkTemplateList({ schema: 'shull.templates/1', templates: {
    ok: { type: 'Test', skill: 'build-assessment', formats: ['pdf'], descriptor: 'Multiple Choice' },
    bad: { type: 'Test', skill: 'build-assessment', formats: ['pdf'], descriptor: 'multiple-choice!' },
  } }, { types: TYPES });
  assert.deepEqual(Object.keys(table), ['ok']);
  assert.match(problems[0], /"bad" is left out because descriptor/);
});

test('a filed test is revised with the template whose word its file names carry', () => {
  useTemplates({ source: 'workwork', ...checkTemplateList(TESTS, { types: TYPES }) });
  const res = (topic) => ({ type: 'Test', files: [{ role: 'student', topic, path: `P Unit 3 Test - ${topic}.docx` }, { role: 'key', topic, path: `P Unit 3 Test Key - ${topic}.docx` }] });
  assert.equal(familyForResource(res('Forces and Motion Multiple Choice')).id, 'test-mc');
  assert.equal(familyForResource(res('Forces and Motion Written')).id, 'test-written');
  assert.equal(familyForResource(res('Forces and Motion Edulastic')).id, 'test-bank');
  assert.equal(familyForResource({ type: 'Practice_Set', files: [] }).id, 'worksheet');
  assert.equal(familyForResource({ type: 'Lab', files: [] }), null);
});

test("revising a multiple-choice test keeps its files and doesn't read its word as a form", () => {
  useTemplates({ source: 'workwork', ...checkTemplateList(TESTS, { types: TYPES }) });
  const topic = 'Forces and Motion Multiple Choice';
  const resource = { resourceId: 'R', title: 'Unit 3 Test', course: 'physics', unit: 3, scope: 'unit', sections: ['3.1', '3.2'], type: 'Test',
    files: [{ role: 'student', format: 'docx', topic, path: `C:\\lib\\P Unit 3 Test - ${topic}.docx`, revisionId: 'r1' },
      { role: 'student', format: 'docx', topic: `${topic} Modified`, path: `C:\\lib\\P Unit 3 Test - ${topic} Modified.docx`, revisionId: 'r2' }] };
  const plan = planRevision({ resource, pack: testPack, course: { slug: 'physics' }, unit: forces, objectives: ['make-answer-key'], libreoffice: true });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.outputs.map((o) => [o.role, o.differentiation ?? null, o.expectedName]), [
    ['student', null, 'P Unit 3 Test - Forces and Motion Multiple Choice.docx'],
    ['student', 'Modified', 'P Unit 3 Test - Forces and Motion Multiple Choice Modified.docx'],
    ['key', null, 'P Unit 3 Test Key - Forces and Motion Multiple Choice.docx'],
    ['key', 'Modified', 'P Unit 3 Test Key - Forces and Motion Multiple Choice Modified.docx'],
  ]);
});
