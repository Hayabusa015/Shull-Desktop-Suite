/* A template's pieces (create/pageplan.mjs): read out of WorkWork's real worksheets, laid out, and said to a job. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addPiece, advice, blankBlocks, canAdd, cleanBlocks, cleanTemplate, COURSES, firstName, freeName, isSheet, KINDS, layout, movePiece, planFile, planLines, sameLayout, specLines, standing, startFrom, sum, about } from '../src/create/pageplan.mjs';
import { templateStore } from '../src/create/templatestore.mjs';
import { fakeDb } from './fakedb.mjs';
import { workworkDir } from './helpers.mjs';

const ww = workworkDir(), skip = ww ? false : 'no WorkWork checkout';
const dir = ww && join(ww, 'templates/worksheet/specs');
const specs = () => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(readFileSync(join(dir, f), 'utf8'))]).filter(([, s]) => isSheet(s));
const T = (course, blocks, more = {}) => ({ id: 't1', course, name: 'Mine', pages: 0, blocks: cleanBlocks(blocks, course), ...more });
const kinds = (t) => t.blocks.map((b) => b.kind);

test("every worksheet of his is read as the page it is: his words come out at the length it was made for", { skip }, () => {
  let read = 0, right = 0;
  const left = [];
  for (const [f, s] of specs()) s.sectionsContent.forEach((_, i) => {
    const p = startFrom(s, i);
    if (!p) { left.push(f); return; }
    read++;
    assert.deepEqual(cleanBlocks(p.blocks, p.course), p.blocks, `${f} is a layout its course can have`);
    if (!p.pages || layout(p, p.words).pages.length === p.pages) right++;
    assert.ok(!/<b>|\*\*|&nbsp;/.test(JSON.stringify(p.words)), `${f} has no marks in its words`);
  });
  assert.ok(read >= 35 && right >= read - 2, `${right} of ${read} come out right`);
  // Cut and glue, a poster and a grid of drawings are layouts of their own: not offered, rather than offered wrong.
  assert.deepEqual([...new Set(left)].sort(), ['geo_u01_s01.4.json', 'geo_u02_s02.3_dinosaur_poster.json', 'phys_u03_fbd_problem_set_1.json']);
});

test('sheets that share a layout are one page to start from', { skip }, () => {
  const pages = specs().flatMap(([, s]) => s.sectionsContent.map((_, i) => startFrom(s, i))).filter(Boolean);
  assert.ok(new Set(pages.map(sameLayout)).size < pages.length - 5);
});

test('a worked example, a new page, labels and lines are read as such', () => {
  const p = startFrom({ course: 'chemistry', unit: 5, docType: 'Practice_Set', pagesPerSection: 2, sectionsContent: [{ code: '5.4', title: 'Polarity', concept: { summary: 'S', keyIdeas: ['a', 'b', 'c'] },
    blocks: [{ kind: 'table', label: 'EX', headers: ['A', 'B'], blankCols: [], rows: [['1', '2']], pageBreakBefore: true }, { kind: 'table', headers: ['A', 'B'], blankCols: [1], rowHeightIn: 0.58, rows: 6 },
      { kind: 'diagram', labelSlots: 4, heightIn: 3.2 }, { kind: 'reflection', prompts: ['why'], linesEach: 2 }] }] });
  assert.deepEqual(p.blocks.map(({ id: _i, ...b }) => b), [{ kind: 'remember', n: 3 }, { kind: 'table', n: 6, cols: 2, room: 'large', example: true, brk: true }, { kind: 'label', n: 4, size: 'large' }, { kind: 'lines', n: 1, each: 2 }]);
  assert.equal(firstName(p), 'Tables, label');
  assert.equal(startFrom({ course: 'chemistry', sectionsContent: [{ blocks: [{ kind: 'slots' }] }] }), null);
  assert.equal(isSheet({ course: 'physics', docType: 'Quiz', sectionsContent: [{}] }), false);
});

test("each course's own rules: what a sheet must have, can't have, and needs one of", () => {
  assert.deepEqual(kinds({ blocks: blankBlocks('physics') }), ['recall', 'equations']);
  assert.deepEqual(kinds(T('physics', [{ kind: 'questions', n: 3 }, { kind: 'lines' }, { kind: 'remember' }])), ['remember', 'recall', 'equations', 'questions']);
  assert.deepEqual(kinds(T('geology', [{ kind: 'equations' }, { kind: 'questions' }, { kind: 'mc' }])), ['mc']);
  assert.match(standing(T('geology', [{ kind: 'mc' }])).stop, /something to do/);
  assert.equal(standing(T('geology', [{ kind: 'mc' }, { kind: 'match' }])).stop, '');
  assert.ok(!canAdd(T('geology', [])).includes('questions') && canAdd(T('chemistry', [])).includes('questions') && !canAdd(T('physics', [])).includes('recall'));
});

test('adding and moving keep the fixed pieces on top, and ids apart', () => {
  let t = T('chemistry', [{ id: 'p1', kind: 'questions' }, { id: 'p2', kind: 'table' }, { id: 'p3', kind: 'match' }]);
  t = { ...t, blocks: addPiece(t, 'remember', 'p4') };
  assert.deepEqual(kinds(t), ['remember', 'questions', 'table', 'match']);
  assert.deepEqual(kinds({ blocks: movePiece(t.blocks, 'p3', 0) }), ['remember', 'questions', 'match', 'table']);
  assert.deepEqual(movePiece(t.blocks, 'p1', 3), t.blocks);
  const twice = cleanBlocks([{ id: 'p1', kind: 'table' }, { id: 'p1', kind: 'table' }, { kind: 'recall' }], 'physics').map((b) => b.id);
  assert.equal(new Set(twice).size, twice.length);
});

test('too long is said, with what would fix it', () => {
  const t = T('chemistry', [{ kind: 'questions', n: 14, work: 'large' }], { pages: 1 });
  const s = standing(t);
  assert.ok(s.over && !s.ok && !s.stop);
  assert.match(s.more, /^Take out \d+ problems to stay on 1 page, or allow more\.$/);
  const less = Number(s.more.match(/\d+/)[0]);
  assert.equal(layout({ ...t, blocks: [{ ...t.blocks[0], n: 14 - less }] }).pages.length, 1);
  assert.match(advice(T('chemistry', [{ kind: 'table', n: 3 }, { kind: 'table', n: 3, brk: true }], { pages: 1 })), /starts a new page/);
  assert.equal(standing(T('chemistry', [{ kind: 'questions', n: 2 }], { pages: 2 })).more, 'You allowed 2.');
  // Every row of a long table is on a page once, whatever it takes.
  const long = layout(T('chemistry', [{ kind: 'table', n: 25, room: 'draw' }]));
  assert.equal(long.pages.flatMap((p) => p.groups.flatMap((g) => g.parts.filter((x) => x.is === 'trow'))).length, 25);
  assert.ok(long.pages.length >= 3);
});

test('a name is asked for once per course', () => {
  const others = [{ id: 'a', course: 'physics', name: 'Six problems' }];
  assert.equal(freeName('Six problems', 'physics', others), 'Six problems 2');
  assert.equal(freeName('Six problems', 'chemistry', others), 'Six problems');
  assert.match(standing(T('physics', [], { name: 'six problems' }), {}, others).stop, /already have/);
  assert.equal(standing({ ...T('physics', []), id: 'a', name: 'Six problems' }, {}, others).stop, '');
  assert.match(standing(T('physics', [], { name: ' ' })).stop, /name/);
});

test('every piece can be said, summed up and drawn, with and without words', () => {
  for (const course of Object.keys(COURSES)) for (const kind of Object.keys(KINDS)) {
    const t = T(course, [{ kind }]);
    if (!t.blocks.some((b) => b.kind === kind)) { assert.ok(COURSES[course].no.includes(kind)); continue; }
    assert.ok(layout(t).pages[0].groups.length && about(t).length > 3 && t.blocks.every((b) => sum(b, course).length));
    assert.ok(!/undefined|NaN|\[object/.test(JSON.stringify([layout(t), planLines(t), about(t), t.blocks.map((b) => sum(b, course))])), `${course} ${kind}`);
  }
});

test("the page plan is said in the worksheet builder's own terms, and only names things it knows", { skip }, () => {
  const t = T('chemistry', [{ kind: 'remember', n: 3 }, { kind: 'directions', say: 'Show your work.' }, { kind: 'questions', n: 5, work: 'small' }, { kind: 'table', n: 4, cols: 6, room: 'draw', example: true, brk: true }, { kind: 'label', n: 3 }, { kind: 'lines', n: 1, each: 4 }], { pages: 2 });
  const text = planLines(t).join('\n');
  assert.match(text, /^\n## Page plan\n/);
  assert.match(text, /3\. Problems \(`questions`\): exactly 5 problems/);
  assert.match(text, /at most 2 pages \(`pagesPerSection`: 2\)/);
  assert.match(text, /in exactly these words: "Show your work\."/);
  const builder = ['worksheet/build_worksheet_docx.py', '_shull_docx.py', 'worksheet/specs/chem_u05_s05.5_imf.json'].map((f) => readFileSync(join(ww, 'templates', f), 'utf8')).join('\n');
  for (const [, field] of [planLines(T('physics', [{ kind: 'questions' }])).join('\n'), text].join('\n').matchAll(/`([a-zA-Z]+)`/g)) assert.match(builder, new RegExp(`["']${field}["']`), field);
  assert.match(text, /set `noEquationBar`/);
});

test('the plan as data: a worked example is a table of its own, a picture has no labels', () => {
  const f = planFile(T('chemistry', [{ kind: 'equations', n: 3 }, { kind: 'table', n: 5, cols: 7, example: true }, { kind: 'picture' }, { kind: 'label', n: 4 }], { pages: 1 }));
  assert.deepEqual(f.pieces.map((p) => [p.kind, p.n, p.cols]), [['equations', 3, undefined], ['table', 1, 7], ['table', 5, 7], ['picture', undefined, undefined], ['label', 4, undefined]]);
  assert.equal(f.pages, 1);
  assert.match(specLines(['r1', 'r2']).join('\n'), /`\.page-spec\.r1\.json`, `\.page-spec\.r2\.json`, in the order/);
});

test('what is stored is only what a template is', () => {
  assert.equal(cleanTemplate({ id: 'a/b', course: 'physics', name: 'x' }), null);
  assert.equal(cleanTemplate({ id: 'a', course: 'constructor', name: 'x' }), null);
  assert.equal(cleanTemplate({ id: 'a', course: 'physics', name: '  ' }), null);
  const t = cleanTemplate({ id: 'a', course: 'chemistry', name: ' My   page ', pages: 9, words: { p1: 'his words' }, blocks: [{ kind: 'table', n: 900, cols: 'x', extra: 1 }, { kind: 'nope' }, null] });
  assert.deepEqual(t, { v: 1, kind: 'template', id: 'a', course: 'chemistry', name: 'My page', pages: 0, blocks: [{ id: 'p1', kind: 'table', n: 25, cols: 2, room: 'medium', example: false }], from: null, updatedAt: '' });
});

test('templates are kept one document each; a copy changed on the other PC is never overwritten; removing only hides', async () => {
  const f = fakeDb(), a = templateStore(f.db, 'u1'), b = templateStore(f.db, 'u1');
  const { saved } = await a.save(T('physics', [{ kind: 'questions' }]), null, new Date(1000));
  assert.deepEqual([...f.docs.keys()], ['data/users/u1/make/templates/t1']);
  const [there] = await b.list();
  assert.deepEqual(there, saved);
  const mine = (await a.save({ ...saved, name: 'Home' }, saved, new Date(2000))).saved;
  const late = await b.save({ ...there, name: 'Work' }, there, new Date(3000));
  assert.equal(late.conflict.name, 'Home');
  assert.equal((await b.list())[0].name, 'Home');
  assert.ok((await a.save({ ...saved, id: 't1' }, null)).conflict, 'a new one never lands on an old one');
  await a.remove(mine);
  assert.deepEqual([await b.list(), f.docs.size], [[], 1]);
  f.docs.set('data/users/u1/make/templates/bad', { hello: 1 });
  assert.deepEqual(await b.list(), []);
  const down = templateStore({ collection: () => ({ get: async () => { throw { code: 'unavailable' }; } }) }, 'u1');
  await assert.rejects(down.list(), /couldn't be reached/);
  assert.throws(() => templateStore(f.db, null), /Sign in/);
});
