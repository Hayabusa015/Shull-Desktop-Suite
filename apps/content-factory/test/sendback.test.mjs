import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendBackState, sentBackFrom, recordSentBack, dropSection, redoTicket, redoPrompt, redoJob, SENT_BACK } from '../src/review/sendback.mjs';
import { createJobFolder, readJobFolder, FILES } from '../src/run/runner.mjs';
import { needsReview } from '../src/review/review.mjs';
import { checkTicket } from '../../../packages/generation-schema/check.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ex = (n) => JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples', n), 'utf8'));
const ticket = ex('ticket-new.json');
const revTicket = ex('ticket-revision.json');
const pack = { commit: 'c'.repeat(40), origin: {} };
const fin = { outcome: 'completed', finishedAt: '2026-12-14T15:00:00Z' };
const job = (over = {}) => ({ dir: '/x/OUT', ticket, ticketSha256: 'a'.repeat(64), finished: fin, receipt: null, fileRequest: null, ...over });
const rec = (state, over = {}) => ({ ...ex('receipt-ready.json'), jobId: ticket.jobId, state, ...over });
const NEW = '01KQ0000000000000000000000';

test('which way Send back goes: a new attempt before filing, a revision after, nothing while File Butler files', () => {
  assert.equal(sendBackState(job({ finished: null })).key, 'not-finished');
  assert.equal(sendBackState(job()).key, 'redo');
  assert.equal(sendBackState(job({ receipt: rec('ready') })).key, 'redo');
  assert.equal(sendBackState(job({ receipt: rec('mismatch') })).key, 'redo');
  assert.equal(sendBackState(job({ receipt: rec('filing') })).can, false);
  // Asked to file, and File Butler hasn't answered: it may file it at any moment.
  const asked = sendBackState(job({ receipt: rec('ready'), fileRequest: { requestId: 'R1' } }));
  assert.deepEqual([asked.key, asked.can], ['busy', false]);
  assert.match(asked.why, /saving/);
  const filedOut = (o) => ({ ...o, status: 'filed', filed: { resourceId: 'RES1', revisionId: 'REV1' } });
  const filed = rec('filed', { outputs: rec('ready').outputs.map(filedOut) });
  assert.deepEqual(sendBackState(job({ receipt: filed })), { key: 'revise', can: true, why: '', resourceId: 'RES1' });
  const partly = rec('partly-filed', { outputs: rec('ready').outputs.map((o, i) => (i ? o : filedOut(o))) });
  assert.equal(sendBackState(job({ receipt: partly })).can, false);
  const reviews = recordSentBack({}, ticket.jobId, NEW, 'Question 4 is too hard', new Date('2026-12-15T01:00:00Z'));
  assert.deepEqual(reviews[ticket.jobId], { state: 'needs-revision', note: 'Question 4 is too hard', at: '2026-12-15T01:00:00.000Z', sentBackAs: NEW });
  assert.deepEqual([sendBackState(job(), reviews).key, sendBackState(job(), reviews).can], ['sent', false]);
  assert.deepEqual(sentBackFrom(reviews, NEW), { jobId: ticket.jobId, note: 'Question 4 is too hard' });
  assert.equal(sentBackFrom(reviews, ticket.jobId), null);
  // A job sent back is reviewed: it leaves the Review count.
  assert.equal(needsReview([job({ receipt: rec('ready') })], reviews).length, 0);
});

test('the new ticket asks for exactly the same files under a new job id, and follows the schema', () => {
  for (const old of [ticket, revTicket]) {
    const t = redoTicket(old, { jobId: NEW, createdAt: '2026-12-15T01:00:00Z', device: 'HOME-PC', pack, pulled: true, version: '0.1.0' });
    assert.deepEqual(checkTicket(t), []);
    assert.equal(t.jobId, NEW);
    assert.equal(t.workwork.commit, pack.commit);
    assert.deepEqual(t.resources, old.resources);
    assert.deepEqual(Object.keys(t).slice(0, 6), ['schema', 'kind', 'jobId', 'createdAt', 'createdBy', 'workwork']);
  }
});

test('the new prompt points at the new folder, quotes the notes, and drops Codex pictures and old helper models', () => {
  const OLD = ticket.jobId;
  const prompt = [
    'Start with the Overseer.', '', '## Job', '- Make it', '', '## Teacher notes', 'Keep it short.', '',
    '## Pictures: Codex makes them (WorkWork SHULL-CHG-0190)', '- write pictures/request.json', '',
    '## Where things are', '- here', '', '## Files to make', `\`C:\\Out\\${OLD}\``, '- P1.2 Practice Set.pdf', '',
    '## Helper models', '- `auditor`: `opus`', '', '## Done when', '- done'].join('\n');
  const p = redoPrompt({ prompt, oldJobId: OLD, oldDir: `C:\\Out\\${OLD}`, notes: 'Question 4 is too hard.\n## not a heading', previous: ['P1.2 Practice Set.pdf'], sep: '\\', pictures: true });
  assert.equal(p.split(OLD).length, p.split(`${OLD}\\pictures`).length, 'the old id only stays where it names the old pictures');
  assert.match(p, /`C:\\Out\\<job-id>`/);
  assert.doesNotMatch(p, /## Pictures: Codex/);
  assert.doesNotMatch(p, /## Helper models/);
  assert.match(p, /C:\\Out\\<job-id>\\previous\\P1\.2 Practice Set\.pdf/);
  assert.match(p, /> Question 4 is too hard\.\n> ## not a heading/);
  assert.match(p, /Codex is not run for this job/);
  assert.ok(p.indexOf(SENT_BACK) < p.indexOf('## Where things are') && p.indexOf('## Teacher notes') < p.indexOf(SENT_BACK));
  // Sent back again: the earlier section is replaced, not stacked.
  const again = redoPrompt({ prompt: p.split('<job-id>').join(NEW), oldJobId: NEW, oldDir: `C:\\Out\\${NEW}`, notes: 'Now the key.', previous: [], sep: '\\' });
  assert.equal(again.split(SENT_BACK).length, 2);
  assert.match(again, /> Now the key\./);
  assert.doesNotMatch(again, /Question 4/);
  assert.equal(dropSection('a\n\n## X\nb\n\n## Y\nc', '## X'), 'a\n\n## Y\nc');
  assert.equal(dropSection('a\n\n## X\nb', '## X'), 'a\n');
});

test('a real job folder: the new job copies the last attempt into previous/, keeps its references, and never touches it', async () => {
  const sys = nodeSys({ home: tmpdir() });
  const out = mkdtempSync(join(tmpdir(), 'cf-sendback-'));
  const { dir } = await createJobFolder(sys, out, ticket, `Job\n\n## Files to make\n\`${join(out, ticket.jobId)}\`\n\n## Done when\n- done\n`, { references: [{ name: 'Old test.pdf', bytes: new Uint8Array([37, 80, 68, 70]) }] });
  const outputs = ticket.resources.flatMap((r) => r.outputs);
  for (const o of outputs.slice(0, -1)) writeFileSync(join(dir, o.expectedName), `made ${o.expectedName}`);
  mkdirSync(join(dir, 'pictures'));
  writeFileSync(join(dir, 'finished.json'), JSON.stringify({ ...fin, schema: 'shull.generation/1', kind: 'finished', jobId: ticket.jobId }));
  const before = readdirSync(dir).sort();
  const old = await readJobFolder(sys, dir);
  await assert.rejects(redoJob(sys, old, { notes: '  ', pack, device: 'PC', version: '0.1.0', pulled: false, jobId: NEW, createdAt: '2026-12-15T01:00:00Z' }), /notes/);
  const made = await redoJob(sys, old, { notes: 'Fix question 4.', pack, device: 'PC', version: '0.1.0', pulled: false, jobId: NEW, createdAt: '2026-12-15T01:00:00Z' });
  assert.deepEqual(made.copies.map((c) => [c.name, c.folder]), outputs.slice(0, -1).map((o) => [o.expectedName, 'previous']));
  assert.deepEqual(made.references.map((r) => [r.name, [...r.bytes]]), [['Old test.pdf', [37, 80, 68, 70]]]);
  assert.match(made.prompt, /Codex is not run/, 'a pictures folder means the last attempt had pictures');
  const { dir: newDir } = await createJobFolder(sys, out, made.ticket, made.prompt.split('<job-id>').join(NEW), { copies: made.copies, references: made.references });
  assert.deepEqual(readdirSync(join(newDir, 'previous')).sort(), outputs.slice(0, -1).map((o) => o.expectedName).sort());
  assert.equal(readFileSync(join(newDir, 'previous', outputs[0].expectedName), 'utf8'), `made ${outputs[0].expectedName}`);
  assert.ok(existsSync(join(newDir, 'reference', 'Old test.pdf')));
  assert.match(readFileSync(join(newDir, FILES.prompt), 'utf8'), new RegExp(`${NEW}.previous`));
  assert.deepEqual(readdirSync(dir).sort(), before, 'the last attempt is left exactly as it was');
  // Two files with one name in one folder are refused; the same name in previous/ and current/ is fine.
  const t2 = { ...ticket, jobId: '01KQ0000000000000000000001' };
  const f = join(dir, outputs[0].expectedName);
  await assert.rejects(createJobFolder(sys, out, t2, 'p', { copies: [{ from: f, name: 'a.pdf', folder: 'previous' }, { from: f, name: 'A.pdf', folder: 'previous' }] }), /both called/);
  await assert.rejects(createJobFolder(sys, out, t2, 'p', { copies: [{ from: f, name: '../a.pdf', folder: 'previous' }] }), /isn't a name/);
  await assert.rejects(createJobFolder(sys, out, t2, 'p', { copies: [{ from: f, name: 'a.pdf', folder: 'elsewhere' }] }), /can't be copied/);
  await createJobFolder(sys, out, t2, 'p', { copies: [{ from: f, name: 'a.pdf', folder: 'previous' }, { from: f, name: 'a.pdf' }] });
  assert.ok(existsSync(join(out, t2.jobId, 'previous', 'a.pdf')) && existsSync(join(out, t2.jobId, 'current', 'a.pdf')));
});
