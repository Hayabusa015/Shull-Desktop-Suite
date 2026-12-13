// Codex's finding (Dec 13): an unanswered file-request.json survives Retry and Resume. These tests
// show where Retry is offered while a request waits, and what the controller does with the request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createControl } from '../src/run/control.mjs';
import { emptyQueue, jobStatus, jobActions } from '../src/run/runner.mjs';
import { newJobId } from '../src/create/job.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const FAKE = join(here, 'fixtures/fake-claude.mjs');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (!(await (async () => { try { return await fn(); } catch { return false; } })())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

const pendingJob = (outcome) => ({
  dir: '/x', ticket: example, ticketSha256: 'a'.repeat(64),
  finished: { outcome, finishedAt: '2026-12-02T15:00:00Z' },
  receipt: { state: 'ready', fileRequestId: null, fileButler: { version: '0.8.2' }, writtenAt: '2026-12-02T15:01:00Z' },
  fileRequest: { requestId: '01M8VMB000000000000000000A' },
});

test('a completed job with an unanswered request offers no Retry (as on main)', () => {
  const s = jobStatus(pendingJob('completed'));
  assert.equal(s.key, 'file-requested');
  assert.equal(jobActions(s.key).retry, false);
  assert.equal(jobActions(s.key).resume, false);
});

test('this branch: a stopped run with an older Ready receipt and an unanswered request offers Retry and Resume', () => {
  // On main the same job shows "file-requested" with no Retry. Here the stopped check comes first,
  // so the job can be made again while the older request still waits in the folder.
  for (const outcome of ['failed', 'cancelled']) {
    const s = jobStatus(pendingJob(outcome));
    assert.equal(s.key, outcome);
    assert.equal(jobActions(s.key).retry, true);
    assert.equal(jobActions(s.key).resume, true);
  }
});

function shPty() {
  let runs = 0;
  return {
    spawn(file, args, { cwd }) {
      const c = spawn('sh', [], { cwd, env: { ...process.env, FAKE_CLAUDE_EXIT: ++runs === 1 ? '2' : '0' } });
      const h = { data: [], exit: [] };
      c.stdout.on('data', (d) => h.data.forEach((f) => f(String(d))));
      c.on('exit', (code) => setTimeout(() => h.exit.forEach((f) => f({ exitCode: code ?? 1 })), 20));
      return { cwd, onData: (f) => h.data.push(f), onExit: (f) => h.exit.push(f), onError: () => {}, write: async (d) => { c.stdin.write(d.replace(/\r/g, '\n')); }, resize: async () => {}, kill: async () => { c.kill('SIGKILL'); } };
    },
  };
}

for (const action of ['retry', 'resume']) test(`${action} archives an unanswered File request before the next run`, async () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-req-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  const sys = nodeSys({ home: root });
  await sys.mkdir(workwork);
  const ctl = createControl({ sys, pty: shPty(), queue: emptyQueue(), where: () => ({ outbox, workwork, claude: FAKE }), saveQueue: async () => {}, onChange: () => {} });
  const t = { ...structuredClone(example), jobId: newJobId(Date.UTC(2026, 11, 4, 9)) };
  await ctl.submit(t, 'p');
  const d = join(outbox, t.jobId);
  await until(() => existsSync(join(d, 'finished.json')) && ctl.running === null);
  const fin = json(join(d, 'finished.json'));
  // An older File Butler's Ready receipt, and an older Content Factory's press of File, unanswered.
  writeFileSync(join(d, 'receipt.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'receipt', jobId: t.jobId, ticketSha256: fin.ticketSha256, writtenAt: new Date(Date.parse(fin.finishedAt) + 1000).toISOString(), sequence: 1, fileButler: { version: '0.8.2' }, state: 'ready', problems: [], outputs: [], unexpected: [] }));
  writeFileSync(join(d, 'file-request.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'file-request', jobId: t.jobId, ticketSha256: fin.ticketSha256, requestId: '01M8VMB000000000000000000A', requestedAt: fin.finishedAt, requestedBy: { app: 'content-factory', version: '0.4.0' } }));
  await ctl.refresh();
  const job = ctl.jobs.find((j) => j.ticket.jobId === t.jobId);
  assert.equal(ctl.statusOf(job).key, 'failed');
  const request = readFileSync(join(d, 'file-request.json'), 'utf8');
  const history = `.file-request-${JSON.parse(request).requestId}.json`;
  writeFileSync(join(d, history), 'older request');
  await ctl[action](t.jobId);
  await until(() => json(join(d, 'finished.json')).attempt === 2 && ctl.running === null);
  assert.equal(existsSync(join(d, 'file-request.json')), false, 'the older press still waits beside the new run');
  assert.equal(readFileSync(join(d, history), 'utf8'), 'older request');
  const archives = readdirSync(d).filter(name => name.startsWith('.file-request-') && name !== history);
  assert.equal(archives.length, 1);
  assert.equal(readFileSync(join(d, archives[0]), 'utf8'), request);
  const next = json(join(d, 'finished.json'));
  assert.equal(next.outcome, 'completed');
  const receipt = { ...json(join(d, 'receipt.json')), writtenAt: next.finishedAt, sequence: 2 };
  writeFileSync(join(d, 'receipt.json'), JSON.stringify(receipt));
  await ctl.refresh();
  assert.equal(ctl.statusOf(ctl.jobs.find(j => j.ticket.jobId === t.jobId)).key, 'needs-review');
});
