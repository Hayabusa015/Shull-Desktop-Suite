// Review of codex/guard-ready-outcomes (18eb470): what the "stopped generation" guard does to
// good jobs, retries, and job records written before the change. The `todo` tests state the
// behaviour the review asks for; they report without failing the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileState, canDecide, needsReview, writeFileRequest } from '../src/review/review.mjs';
import { jobStatus, jobActions } from '../src/run/runner.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ex = (n) => JSON.parse(readFileSync(join(here, '../../../packages/generation-schema/examples', n), 'utf8'));
const ticket = ex('ticket-new.json');
const job = (over = {}) => ({ dir: '/x', ticket, ticketSha256: 'a'.repeat(64), finished: { outcome: 'completed', finishedAt: '2026-12-02T15:00:00Z' }, receipt: null, fileRequest: null, ...over });
const receipt = (over = {}) => ({ ...ex('receipt-ready.json'), jobId: ticket.jobId, fileButler: { version: '0.8.2' }, ...over });

test('a completed job with a Ready receipt is still reviewable and fileable', () => {
  const j = job({ receipt: receipt({ state: 'ready' }) });
  assert.equal(jobStatus(j).key, 'needs-review');
  assert.equal(fileState(j).can, true);
  assert.equal(canDecide(j, 'approved', {}).can, true);
  assert.equal(needsReview([j], {}).length, 1);
});

test('failed, retried, then completed: the job comes back to Ready with nothing left blocked', async () => {
  const failed = job({ finished: { outcome: 'failed', finishedAt: '2026-12-02T15:00:00Z' }, receipt: receipt({ state: 'mismatch' }) });
  const s = jobStatus(failed);
  assert.equal(s.key, 'failed');
  assert.equal(jobActions(s.key).retry, true);
  assert.equal(jobActions(s.key).resume, true);
  // Retry sets finished.json aside: no marker, so the queue owns it again.
  assert.equal(jobStatus(job({ finished: null, receipt: null }), { queued: true }).key, 'queued');
  const again = job({ finished: { outcome: 'completed', finishedAt: '2026-12-02T16:00:00Z', attempt: 2 }, receipt: receipt({ state: 'ready' }) });
  assert.equal(jobStatus(again).key, 'needs-review');
  assert.equal(fileState(again).can, true);
});

test('a filed job from before the change keeps its Filed status', () => {
  const j = job({ finished: { outcome: 'failed', finishedAt: '2026-12-02T15:00:00Z' }, receipt: receipt({ state: 'filed' }) });
  assert.equal(jobStatus(j).key, 'filed');
  assert.equal(fileState(j).key, 'filed');
});

for (const state of ['partly-filed', 'failed']) {
  test(`older record: a stopped generation already ${state} can still be finished from Content Factory`, { todo: 'fileState blocks it and jobActions offers no Retry: dead end in Content Factory' }, () => {
    const j = job({ finished: { outcome: 'failed', finishedAt: '2026-12-02T15:00:00Z' }, receipt: receipt({ state }) });
    const s = jobStatus(j);
    assert.ok(fileState(j).can || jobActions(s.key).retry, `status ${s.key}: no File and no Retry`);
  });
}

test('older record: a filed document whose generation was marked failed can still be approved', { todo: 'canDecide checks stopped() before it looks at a filed receipt' }, () => {
  const j = job({ finished: { outcome: 'failed', finishedAt: '2026-12-02T15:00:00Z' }, receipt: receipt({ state: 'filed' }) });
  assert.equal(canDecide(j, 'approved', {}).can, true);
});

test('writeFileRequest refuses a stopped job before touching the folder', async () => {
  const touched = [];
  const sys = new Proxy({}, { get: (_, k) => (...a) => { touched.push(k); return Promise.resolve(false); } });
  await assert.rejects(writeFileRequest(sys, job({ finished: { outcome: 'cancelled' }, receipt: receipt({ state: 'ready' }) }), { version: 't' }));
  assert.deepEqual(touched, []);
});
