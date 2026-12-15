// What the queue does when start() can't set the last run's markers aside (a file held open by
// another program on Windows): the job leaves the line with the reason, its last run stays as it
// was, and the jobs behind it still run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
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

test('a File request that cannot be set aside does not hold up the jobs behind it', async () => {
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
  const db = join(outbox, b.jobId);
  await until(() => existsSync(join(db, 'finished.json')) && ctl.running === null);
  assert.equal(json(join(db, 'finished.json')).outcome, 'completed', 'job B ran');
  assert.deepEqual(ctl.queue.order, []);
  assert.match(ctl.queue.runs[a.jobId].startError.message, /File request is in use/);
  assert.equal(json(join(da, 'finished.json')).attempt, fin.attempt, 'job A still shows its last run');
  assert.equal(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === a.jobId)).key, 'failed');
  // Once the file is free, Start again works and the reason goes.
  locked = false;
  await ctl.retry(a.jobId);
  await until(() => json(join(da, 'finished.json')).attempt === fin.attempt + 1 && ctl.running === null);
  assert.equal(ctl.queue.runs[a.jobId].startError, undefined);
  assert.equal(existsSync(join(da, 'file-request.json')), false);
});

test('a done marker that cannot be set aside leaves finished.json where it was', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-done-lock-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  const base = nodeSys({ home: root });
  const sys = { ...base, rename: async (a, b) => { if (a.endsWith('.done.json')) throw new Error('EBUSY: .done.json is in use'); return base.rename(a, b); } };
  await sys.mkdir(workwork);
  const ctl = createControl({ sys, pty: shPty(), queue: emptyQueue(), where: () => ({ outbox, workwork, claude: FAKE }), saveQueue: async () => {}, onChange: () => {} });
  const a = { ...structuredClone(example), jobId: newJobId(Date.UTC(2026, 11, 4, 11)) };
  await ctl.submit(a, 'p');
  const da = join(outbox, a.jobId);
  await until(() => existsSync(join(da, 'finished.json')) && ctl.running === null);
  writeFileSync(join(da, '.done.json'), '{"done": true}\n');
  const fin = json(join(da, 'finished.json'));
  const request = JSON.stringify({ schema: 'shull.generation/1', kind: 'file-request', jobId: a.jobId, ticketSha256: fin.ticketSha256, requestId: '01M8VMB000000000000000000B', requestedAt: fin.finishedAt, requestedBy: { app: 'content-factory', version: '0.4.0' } });
  writeFileSync(join(da, 'file-request.json'), request);
  await ctl.retry(a.jobId).catch(() => {});
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(existsSync(join(da, 'finished.json')), 'finished.json is set aside last, so it is still there');
  assert.equal(json(join(da, 'finished.json')).attempt, fin.attempt);
  // The File request was moved first; with the start abandoned, it is put back as it was.
  assert.equal(readFileSync(join(da, 'file-request.json'), 'utf8'), request);
  assert.deepEqual(readdirSync(da).filter((n) => n.startsWith('.file-request-')), []);
  assert.equal(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === a.jobId)).key, 'failed');
  assert.match(ctl.queue.runs[a.jobId].startError.message, /done marker is in use/);
});

test('the reason names the file from the step that failed, even when the error text names none', async () => {
  const { setAsideMessage } = await import('../src/run/control.mjs');
  // Windows reports a locked file as os error 32 and doesn't always name the path.
  assert.match(setAsideMessage('its finished marker', new Error('The process cannot access the file because it is being used by another process. (os error 32)')), /its finished marker is in use by another program/);
  // Access denied can be a lock or a folder that doesn't allow changes: say both, not just "in use".
  const denied = setAsideMessage('its File request', new Error('EPERM: operation not permitted'));
  assert.match(denied, /its File request couldn't be moved\. Another program may have it open, or the folder may not allow changes/);
  // Anything else is reported as it is, not as "in use".
  const other = setAsideMessage('its done marker', new Error('ENOSPC: no space left on device'));
  assert.match(other, /its done marker couldn't be moved aside \(ENOSPC/);
  assert.doesNotMatch(other, /in use/);
});
