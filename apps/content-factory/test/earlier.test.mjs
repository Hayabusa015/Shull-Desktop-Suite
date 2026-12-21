/* What a new job builds on: the filed documents before it in WorkWork's build order, copied into the job folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { earlierDocuments, earlierCopies, earlierLines, EARLIER_MAX } from '../src/create/earlier.mjs';
import { createJobFolder } from '../src/run/runner.mjs';
import { redoJob } from '../src/review/sendback.mjs';
import { buildPrompt, newJobId } from '../src/create/job.mjs';
import { hide, unhide, isHidden, canHide } from '../src/run/hidden.mjs';
import { nodeSys } from './helpers.mjs';

const example = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const file = (path, over = {}) => ({ role: 'student', version: '', topic: 'speed', format: path.split('.').pop(), path, ...over });
const doc = (type, sections, files, over = {}) => ({ resourceId: `${type}${sections}`, title: `${type} ${sections}`, course: 'physics', unit: 1, scope: 'section', type, sections, files, ...over });
const course = { slug: 'physics', name: 'Physics' }, unit = { number: 1, title: 'Motion', sections: [{ code: '1.1', title: 'Speed' }, { code: '1.2', title: 'Acceleration' }] };
const library = [
  doc('Quiz', ['1.1'], [file('Physics\\U1\\Quiz.pdf')]),
  doc('Practice_Set', ['1.1'], [file('Physics\\U1\\PS Key.pdf', { role: 'key' }), file('Physics\\U1\\PS.docx'), file('Physics\\U1\\PS.pdf'), file('Physics\\U1\\PS Modified.pdf', { topic: 'speed modified' })]),
  doc('Guided_Notes', ['1.1', '1.2'], [file('Physics\\U1\\Notes.docx')], { scope: 'unit' }),
  doc('Slides', ['1.2'], [file('Physics\\U1\\Deck 2.pptx')]),
  doc('Slides', ['1.1'], [file('Physics\\U1\\Deck 1.pptx')]),
  doc('Slides', ['1.1'], [file('Chem\\Deck.pptx')], { course: 'chemistry' }),
  doc('Slides', ['1.1'], [file('Physics\\U2\\Deck.pptx')], { unit: 2 }),
  doc('Slides', ['1.1'], [file('..\\outside.pptx')]),
];
const names = (type, codes, more = {}) => earlierDocuments({ resources: library, course, unit, codes, type, ...more }).map((d) => d.name);

test('each type gets the filed documents before it, for its own sections, in build order', () => {
  assert.deepEqual(names('Slides', ['1.1']), [], 'a deck comes first');
  assert.deepEqual(names('Guided_Notes', ['1.1', '1.2']), ['Deck 1.pptx', 'Deck 2.pptx']);
  assert.deepEqual(names('Practice_Set', ['1.1']), ['Deck 1.pptx', 'Notes.docx']);
  assert.deepEqual(names('Quiz', ['1.1']), ['Deck 1.pptx', 'PS.pdf'], 'the plain student PDF, never the key');
  assert.deepEqual(names('Reading', ['1.1']), []);
  assert.deepEqual(names('Quiz', ['1.1'], { made: [{ type: 'Slides', codes: ['1.1'] }] }), ['PS.pdf'], 'a deck this run makes again is left to the run');
  const many = Array.from({ length: 30 }, (_, i) => doc('Slides', ['1.1'], [file(`P\\D${i}.pptx`)]));
  assert.equal(earlierDocuments({ resources: many, course, unit, codes: ['1.1'], type: 'Quiz' }).length, EARLIER_MAX);
});

test('the prompt names the copies before the files to make, and says nothing when there are none', () => {
  const docs = earlierDocuments({ resources: library, course, unit, codes: ['1.1'], type: 'Practice_Set' });
  const o = { family: { id: 'worksheet', name: 'Worksheet' }, course, unit, plan: { resources: [{ sections: ['1.1'], outputs: [] }] }, jobFolder: 'C:\\Out\\<job-id>', sep: '\\' };
  const p = buildPrompt({ ...o, earlier: docs });
  assert.ok(p.includes('- Slides, section 1.1: `C:\\Out\\<job-id>\\earlier\\Deck 1.pptx`'));
  assert.ok(p.indexOf('## Already filed for these sections') < p.indexOf('## Files to make'));
  assert.ok(!buildPrompt(o).includes('Already filed'));
  assert.deepEqual(earlierLines({ docs: [], jobFolder: 'x' }), []);
});

test('copies go into earlier/; one that is missing or can\'t be copied never stops the job; a redo keeps them', async () => {
  const sys = nodeSys(), root = mkdtempSync(join(tmpdir(), 'cf-lib-')), outbox = mkdtempSync(join(tmpdir(), 'cf-out-'));
  mkdirSync(join(root, 'Physics', 'U1'), { recursive: true });
  writeFileSync(join(root, 'Physics', 'U1', 'Deck 1.pptx'), 'deck');
  mkdirSync(join(root, 'Physics', 'U1', 'Notes.docx')); // there, but not a file that can be copied
  const docs = earlierDocuments({ resources: library, course, unit, codes: ['1.1'], type: 'Test' });
  const ticket = { ...structuredClone(example), jobId: newJobId() };
  const { dir } = await createJobFolder(sys, outbox, ticket, `Read ${join(outbox, ticket.jobId, 'earlier', 'Deck 1.pptx')}`, { copies: earlierCopies(sys, root, docs) });
  assert.deepEqual(readdirSync(join(dir, 'earlier')), ['Deck 1.pptx']);
  assert.equal(readFileSync(join(root, 'Physics', 'U1', 'Deck 1.pptx'), 'utf8'), 'deck');
  const jobId = newJobId();
  const redo = await redoJob(sys, { dir, ticket, receipt: null }, { notes: 'Shorter.', pack: { commit: 'a'.repeat(40) }, device: 'PC', version: '0.1.0', pulled: true, jobId, createdAt: '2026-12-21T12:00:00Z' });
  assert.deepEqual(redo.copies.map((c) => [c.folder, c.name]), [['earlier', 'Deck 1.pptx']]);
  assert.match(redo.prompt, /## Last step/, 'a prompt from before the last step gets one');
  const next = await createJobFolder(sys, outbox, { ...ticket, jobId }, redo.prompt, { copies: redo.copies });
  assert.ok(existsSync(join(next.dir, 'earlier', 'Deck 1.pptx')));
});

test('only a filed job can be off the list, and it can be put back', () => {
  const s = { model: 'x', ...hide({}, ['A', 'B', 'A']) };
  assert.deepEqual(s.hiddenJobs, ['A', 'B']);
  assert.equal(isHidden(s, 'A', 'filed'), true);
  assert.equal(isHidden(s, 'A', 'needs-review'), false, 'a job that needs Matt always shows');
  assert.equal(canHide('failed'), false);
  assert.deepEqual(unhide(s, ['A']).hiddenJobs, ['B']);
  assert.equal(isHidden({ hiddenJobs: 'junk' }, 'A', 'filed'), false);
});
