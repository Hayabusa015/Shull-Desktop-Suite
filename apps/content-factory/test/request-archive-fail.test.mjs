// Review of e4567a8: what the queue does when start() can't set the older File request aside.
// The `todo` test states the behaviour the review suggests; it reports without failing the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createControl } from '../src/run/control.mjs';
import { emptyQueue } from '../src/run/runner.mjs';
import { newJobId } from '../src/create/job.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const FAKE = join(here, 'fixtures/fake-claude.mjs');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (!(await (async () => { try { return await fn(); } catch { return false; } })())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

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

test('a File request that cannot be set aside does not hold up the jobs behind it', { todo: 'start() throws before dequeuing, so the job stays first in line and every kick fails on it again' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-req-lock-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  const base = nodeSys({ home: root });
  let locked = true;
  // A request file held open elsewhere (on Windows a rename then fails).
  const sys = { ...base, rename: async (a, b) => { if (locked && a.endsWith('file-request.json')) throw new Error('EBUSY: file-request.json is in use'); return base.rename(a, b); } };
  await sys.mkdir(workwork);
  const ctl = createControl({ sys, pty: shPty(), queue: emptyQueue(), where: () => ({ outbox, workwork, claude: FAKE }), saveQueue: async () => {}, onChange: () => {} });
  const a = { ...structuredClone(example), jobId: newJobId(Date.UTC(2026, 11, 4, 9)) };
  await ctl.submit(a, 'p');
  const da = join(outbox, a.jobId);
  await until(() => existsSync(join(da, 'finished.json')) && ctl.running === null);
  const fin = json(join(da, 'finished.json'));
  writeFileSync(join(da, 'file-request.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'file-request', jobId: a.jobId, ticketSha256: fin.ticketSha256, requestId: '01M8VMB000000000000000000A', requestedAt: fin.finishedAt, requestedBy: { app: 'content-factory', version: '0.4.0' } }));
  await ctl.setPaused(true);
  await ctl.retry(a.jobId).catch(() => {});
  const b = { ...structuredClone(example), jobId: newJobId(Date.UTC(2026, 11, 4, 10)) };
  await ctl.submit(b, 'p').catch(() => {});
  assert.deepEqual(ctl.queue.order, [a.jobId, b.jobId]);
  await ctl.setPaused(false).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(existsSync(join(da, 'finished.json')), 'job A was left as it was: the old run intact');
  assert.ok(existsSync(join(da, 'file-request.json')));
  // Today: A is still first in line and B never starts.
  assert.notDeepEqual(ctl.queue.order, [a.jobId, b.jobId], 'the queue is stuck behind job A');
});
