/* The content catalog, the shared ticket and prompt parts, and WorkWork's template list (option 3). */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEMPLATES, EXAM_KINDS, OPTIONS, DEFAULT_OPTIONS } from '../src/content/catalog.mjs';
import { templates, templateFor, templateSource, useTemplates, readTemplateList, checkTemplateList, familyOf, canTicket, optionsFor, formsFor, defaultSplit, tickForm, versionLetters, TEMPLATE_LIST } from '../src/content/templates.mjs';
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
