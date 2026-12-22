import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { documents, pdfPairs, runChecks, fileState, filedBadge, writeFileRequest, replaceable, newRequestId, versionAtLeast, decide, canDecide, needsReview, FILE_REQUEST_FROM } from '../src/review/review.mjs';
import { createJobFolder, readJobFolder, jobStatus } from '../src/run/runner.mjs';
import { loadReviews, saveReviews } from '../src/core/settings.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const schemaDir = resolve(here, '../../../packages/generation-schema');
const ex = (n) => JSON.parse(readFileSync(join(schemaDir, 'examples', n), 'utf8'));
const req = createRequire(join(schemaDir, 'package.json'));
const Ajv2020 = req('ajv/dist/2020.js');
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, strictTypes: false });
req('ajv-formats')(ajv);
const validateRequest = ajv.compile(JSON.parse(readFileSync(join(schemaDir, 'schema/file-request.schema.json'), 'utf8')));

const ticket = ex('ticket-new.json');
const job = (over = {}) => ({ dir: '/x', ticket, ticketSha256: 'a'.repeat(64), finished: { outcome: 'completed', finishedAt: '2026-12-02T15:00:00Z' }, receipt: null, fileRequest: null, ...over });
const receipt = (over = {}) => ({ ...ex('receipt-ready.json'), jobId: ticket.jobId, ...over });
const names = ticket.resources.flatMap((r) => r.outputs.map((o) => o.expectedName));

test('documents and PDF pairs: student beside its own key', () => {
  const docs = documents(job());
  assert.equal(docs.length, ticket.resources.length);
  const pairs = pdfPairs(docs[0]);
  assert.ok(pairs.length >= 1);
  for (const p of pairs) { assert.equal(p.student?.format ?? 'pdf', 'pdf'); if (p.key) assert.equal(p.key.role, 'key'); }
  const doc = { outputs: [
    { role: 'student', format: 'pdf', version: 'A', expectedName: 'sa.pdf' }, { role: 'key', format: 'pdf', version: 'A', expectedName: 'ka.pdf' },
    { role: 'student', format: 'pdf', version: 'B', expectedName: 'sb.pdf' }, { role: 'key', format: 'pdf', version: 'B', expectedName: 'kb.pdf' },
    { role: 'student', format: 'docx', expectedName: 's.docx' }] };
  assert.deepEqual(pdfPairs(doc).map((p) => [p.student.expectedName, p.key.expectedName]), [['sa.pdf', 'ka.pdf'], ['sb.pdf', 'kb.pdf']]);
});

test('checks: waiting before a receipt; then pass; a missing file, a name problem and a stale receipt fail', () => {
  assert.ok(runChecks(job()).filter((c) => c.id !== 'key' && c.id !== 'opens' && c.id !== 'pages' && c.id !== 'inside').every((c) => c.state === 'wait'));
  const pdfs = Object.fromEntries(names.filter((n) => n.endsWith('.pdf')).map((n) => [n, { pages: 2 }]));
  const good = runChecks(job({ receipt: receipt() }), pdfs);
  assert.deepEqual(good.filter((c) => c.state === 'fail'), []);
  assert.ok(good.find((c) => c.id === 'pages'));
  const r = receipt();
  r.outputs = r.outputs.map((o, i) => (i === 0 ? { line: o.line, status: 'missing' } : o));
  const miss = runChecks(job({ receipt: r }), pdfs);
  assert.equal(miss.find((c) => c.id === 'files').state, 'fail');
  assert.match(miss.find((c) => c.id === 'files').detail, new RegExp(names[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const nm = runChecks(job({ receipt: receipt({ state: 'mismatch', problems: [{ code: 'name-mismatch', message: 'Name is wrong.' }] }) }), pdfs);
  assert.equal(nm.find((c) => c.id === 'names').state, 'fail');
  assert.equal(runChecks(job({ receipt: receipt({ stale: true }) }), pdfs).find((c) => c.id === 'ticket').state, 'fail');
});

test('page budget: a practice set is exactly two pages (QA_GATE §2); other types only report a count', () => {
  const pdfName = names.find((n) => n.endsWith('.pdf'));
  const seen = Object.fromEntries(names.filter((n) => n.endsWith('.pdf')).map((n) => [n, { pages: 3 }]));
  const ps = runChecks(job({ receipt: receipt() }), seen).find((c) => c.id === 'pages');
  assert.equal(ps.state, 'fail');
  assert.match(ps.detail, /exactly 2/);
  assert.match(ps.detail, new RegExp(pdfName.slice(0, 8)));
  const lab = { ...job({ receipt: receipt() }), ticket: { ...ticket, type: 'Lab' } };
  const info = runChecks(lab, seen).find((c) => c.id === 'pages');
  assert.equal(info.state, 'info');
  assert.match(info.detail, /no fixed budget/);
  const broken = runChecks(job({ receipt: receipt() }), { [pdfName]: { error: 'bad' } });
  assert.equal(broken.find((c) => c.id === 'opens').state, 'fail');
});

test('the File button: each state of the receipt says what it can do and why', () => {
  const R = (state, over = {}, v = '0.7.1') => job({ receipt: receipt({ state, fileButler: { version: v, rules: 'a'.repeat(40) }, ...over }) });
  assert.equal(fileState(job({ finished: null })).key, 'not-finished');
  assert.equal(fileState(job()).key, 'waiting');
  assert.match(fileState(job()).why, /File Butler needs to be open/);
  assert.equal(fileState(R('mismatch')).can, false);
  assert.equal(fileState(R('ready')).can, true);
  assert.equal(fileState(R('ready', {}, '0.7.0')).key, 'old-file-butler');
  assert.equal(fileState(R('ready', {}, '0.7.0')).can, false);
  assert.equal(fileState(R('filing', { writtenAt: new Date().toISOString() })).key, 'filing');
  // Closed or cut off part way: File Butler goes on by itself, and Try again is there too.
  const cut = fileState(R('filing', { writtenAt: new Date(Date.now() - 180000).toISOString() }));
  assert.deepEqual([cut.key, cut.can, cut.label], ['try-again', true, 'Try again']);
  assert.match(cut.why, /interrupted.*by itself/);
  assert.equal(fileState(R('filed')).key, 'filed');
  assert.deepEqual([fileState(R('failed')).key, fileState(R('failed')).label, fileState(R('partly-filed')).can], ['try-again', 'Try again', true]);
  const asked = { ...R('ready'), fileRequest: { requestId: newRequestId() } };
  assert.equal(fileState(asked).key, 'requested');
  assert.equal(jobStatus(asked).key, 'file-requested');
  const answered = { ...R('failed', { fileRequestId: asked.fileRequest.requestId }), fileRequest: asked.fileRequest };
  assert.equal(fileState(answered).key, 'try-again', 'the request was answered; a new press is a new request');
  assert.equal(versionAtLeast('0.10.0', '0.7.1'), true);
  assert.equal(versionAtLeast('0.7.0', '0.7.1'), false);
  assert.equal(FILE_REQUEST_FROM, '0.7.1');
});

test('the Saved badge says only what File Butler confirmed', () => {
  const filed = (sci) => receipt({ state: 'filed', outputs: [{ line: 'r1.o1', status: 'filed', file: 'a.pdf', sha256: 'b'.repeat(64), filed: { at: '2026-12-02T16:00:00Z', resourceId: '01M8VMA1C0KNM84VN03R9EER30', revisionId: '01M8VMA1C0KNM84VN03R9EER31', pc: { path: 'C:/x', verified: true }, ...(sci ? { shullScience: { path: 'G:/y', upload: 'in-drive-folder', ...sci } } : {}) } }] });
  assert.deepEqual(filedBadge(job({ receipt: filed({ verified: true }) })), { at: '2026-12-02T16:00:00Z', files: 1, of: 1, pc: true, shullScience: true });
  assert.equal(filedBadge(job({ receipt: filed({ verified: false }) })).shullScience, false);
  assert.equal(filedBadge(job({ receipt: filed(null) })).shullScience, false, 'on this PC only');
  assert.equal(filedBadge(job({ receipt: receipt() })), null);
});

test('the File request is a valid, atomic file; a second press keeps the first as a dot-file', async () => {
  const sys = nodeSys({ home: tmpdir() });
  const o = mkdtempSync(join(tmpdir(), 'cf-rev-'));
  const t = { ...ticket, jobId: newRequestId() };
  const { dir } = await createJobFolder(sys, o, t, 'p');
  let j = await readJobFolder(sys, dir);
  const r1 = await writeFileRequest(sys, j, { version: '0.1.0', now: new Date('2026-12-04T12:00:00.500Z') });
  assert.ok(validateRequest(r1), JSON.stringify(validateRequest.errors));
  assert.equal(r1.requestedAt, '2026-12-04T12:00:00Z');
  assert.equal(r1.ticketSha256, createHash('sha256').update(readFileSync(join(dir, 'job.json'))).digest('hex'));
  j = await readJobFolder(sys, dir);
  assert.equal(j.fileRequest.requestId, r1.requestId);
  const r2 = await writeFileRequest(sys, j, { version: '0.1.0' });
  assert.notEqual(r2.requestId, r1.requestId);
  assert.deepEqual(readdirSync(dir).sort(), [`.file-request-${r1.requestId}.json`, 'file-request.json', 'job.json', 'prompt.md']);
  writeFileSync(join(dir, 'file-request.json'), JSON.stringify({ ...r2, ticketSha256: 'f'.repeat(64) }));
  assert.equal((await readJobFolder(sys, dir)).fileRequest, null, 'a request for another copy of the ticket is ignored');
  assert.match(newRequestId(Date.UTC(2026, 11, 4)), /^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('decisions: only you approve, and only what File Butler marked ready; kept on this computer', async () => {
  const rdy = job({ receipt: receipt({ state: 'ready' }) });
  assert.equal(canDecide(job(), 'approved', {}).can, false);
  assert.equal(canDecide(rdy, 'approved', {}).can, true);
  assert.equal(canDecide(rdy, 'ready-for-class', {}).can, false);
  assert.equal(canDecide(rdy, 'ready-for-class', { [ticket.jobId]: { state: 'approved' } }).can, true);
  assert.equal(canDecide(job(), 'needs-revision', {}).can, true);
  const r = decide({}, ticket.jobId, 'needs-revision', 'Question 4 is too hard.', new Date('2026-12-04T12:00:00Z'));
  assert.deepEqual(r[ticket.jobId], { state: 'needs-revision', note: 'Question 4 is too hard.', at: '2026-12-04T12:00:00.000Z' });
  assert.throws(() => decide({}, ticket.jobId, 'done'), /Not a review decision/);
  const sys = nodeSys({ home: mkdtempSync(join(tmpdir(), 'cf-rev-')) });
  assert.deepEqual(await loadReviews(sys), {});
  await saveReviews(sys, r);
  assert.deepEqual(await loadReviews(sys), r);
  assert.equal(needsReview([rdy], {}).length, 1);
  assert.equal(needsReview([rdy], r).length, 0);
});

test('Replace: only a document File Butler found in the way, and the request names exactly that one', async () => {
  const taken = { path: 'Physics/Unit 03 - Forces and Motion/Section 03.6 - Frictional Forces/P3.6 Practice Set.docx', sha256: 'c'.repeat(64) };
  const rc = (state, outputs) => ({ schema: 'shull.generation/1', kind: 'receipt', jobId: ticket.jobId, state, outputs, problems: [] });
  const bad = (line, code, t) => ({ line, status: 'failed', error: { code, message: 'x', retryable: true, ...(t ? { taken: t } : {}) } });
  assert.deepEqual(replaceable(job({ receipt: rc('failed', [bad('r1.o1', 'name-taken', taken), bad('r1.o2', 'name-taken'), bad('r1.o3', 'access-denied', taken)]) })),
    [{ line: 'r1.o1', ...taken }]);
  // Changed on the other PC after the revision started: the one that changed can be replaced, the rest wait for it.
  assert.deepEqual(replaceable(job({ receipt: rc('failed', [bad('r1.o1', 'revision-conflict', taken), bad('r1.o2', 'revision-conflict')]) })),
    [{ line: 'r1.o1', ...taken }]);
  const pc = { ...taken, path: 'pc:' + taken.path };
  assert.deepEqual(replaceable(job({ receipt: rc('failed', [bad('r1.o1', 'name-taken', pc), bad('r1.o2', 'name-taken', taken)]) })),
    [{ line: 'r1.o1', ...pc }, { line: 'r1.o2', ...taken }]);
  assert.deepEqual(replaceable(job({ receipt: rc('ready', [bad('r1.o1', 'name-taken', taken)]) })), []);
  const sys = nodeSys({ home: tmpdir() });
  const o = mkdtempSync(join(tmpdir(), 'cf-rep-'));
  const { dir } = await createJobFolder(sys, o, { ...ticket, jobId: newRequestId() }, 'p');
  const j = await readJobFolder(sys, dir);
  const r = await writeFileRequest(sys, j, { version: '0.1.0', replace: [{ line: 'r1.o1', ...taken, extra: 1 }] });
  assert.ok(validateRequest(r), JSON.stringify(validateRequest.errors));
  assert.deepEqual(r.replace, [{ line: 'r1.o1', ...taken }]);
  assert.equal((await writeFileRequest(sys, j, { version: '0.1.0' })).replace, undefined);
});

test('unsuccessful generations cannot be approved or filed even with an old Ready receipt', async () => {
  for (const outcome of ['failed', 'cancelled']) {
    for (const state of ['ready', 'mismatch']) {
      const j = job({ finished: { outcome }, receipt: receipt({ state }) });
      assert.equal(fileState(j).can, false);
      assert.equal(canDecide(j, 'approved', {}).can, false);
      assert.deepEqual(needsReview([j], {}), []);
      await assert.rejects(writeFileRequest({}, j, { version: 'test' }), /Generation did not complete/);
    }
  }
});

test('one status per job on the Review tab: your decision and File Butler\'s state never disagree', async () => {
  const { reviewStatus } = await import('../src/review/review.mjs');
  const ready = { key: 'needs-review', label: 'Needs review · ready to save', tone: 'ok' };
  const filed = { key: 'filed', label: 'Saved', tone: 'ok' };
  assert.deepEqual(reviewStatus(ready, undefined), { short: 'Needs review', label: ready.label, tone: 'ok' });
  assert.equal(reviewStatus(ready, { state: 'approved' }).label, 'Approved · ready to save');
  assert.equal(reviewStatus(ready, { state: 'ready-for-class' }).short, 'Ready for class');
  assert.deepEqual(reviewStatus(ready, { state: 'needs-revision' }), { short: 'Needs revision', label: 'Needs revision · not saved', tone: 'wait' });
  assert.equal(reviewStatus(filed, { state: 'approved' }).short, 'Saved');
  assert.equal(reviewStatus(ready, { state: 'needs-revision', sentBackAs: 'x' }).short, 'Sent back');
});
