/* The queue at work against a real shell: the job folder is written first, the typed command line
 * really runs (a stand-in Claude Code saves the files), /exit or Cancel ends the run, finished.json
 * follows, and the next job starts. The terminal is a plain sh with \r turned into \n, as a tty would. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createControl } from '../src/run/control.mjs';
import { createJobFolder, emptyQueue, writeFinished } from '../src/run/runner.mjs';
import { newJobId } from '../src/create/job.mjs';
import { nodeSys } from './helpers.mjs';
import { writeSession } from './fixtures/crewlog.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const FAKE = join(here, 'fixtures/fake-claude.mjs');

function shPty(env = {}) {
  const spawned = [];
  return {
    spawned,
    spawn(file, args, { cwd }) {
      const c = spawn('sh', [], { cwd, env: { ...process.env, ...env } });
      const h = { data: [], exit: [], error: [] };
      c.stdout.on('data', (d) => h.data.forEach((f) => f(String(d))));
      c.stderr.on('data', (d) => h.data.forEach((f) => f(String(d))));
      c.on('exit', (code) => setTimeout(() => h.exit.forEach((f) => f({ exitCode: code ?? 1 })), 20));
      const p = {
        cwd, onData: (f) => h.data.push(f), onExit: (f) => h.exit.push(f), onError: (f) => h.error.push(f),
        write: async (d) => { c.stdin.write(d.replace(/\r/g, '\n')); },
        resize: async () => {}, kill: async () => { c.kill('SIGKILL'); },
      };
      spawned.push(p);
      return p;
    },
  };
}

function setup(env, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cf-ctl-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  const sys = nodeSys({ home: root });
  const saved = [];
  const pty = shPty(env);
  const waits = [];
  const ctl = createControl({
    sys, pty, queue: emptyQueue(),
    where: () => ({ outbox, workwork, claude: FAKE }),
    saveQueue: async (q) => { saved.push(structuredClone(q)); },
    onChange: () => waits.splice(0).forEach((w) => w()),
    ...opts,
  });
  return { root, outbox, workwork, sys, ctl, pty, saved };
}
const until = async (fn, ms = 8000) => { const t = Date.now(); const ok = async () => { try { return await fn(); } catch { return false; } }; while (!(await ok())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };
const ticket = (t) => ({ ...structuredClone(example), jobId: newJobId(t) });
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

test('a job runs end to end: ticket first, files made, /exit, finished.json, then the next job starts', async () => {
  const { outbox, workwork, sys, ctl, pty } = setup();
  await sys.mkdir(workwork);
  const a = ticket(Date.UTC(2026, 11, 4, 9)), b = ticket(Date.UTC(2026, 11, 4, 10));
  await ctl.submit(a, 'Prompt A');
  await ctl.submit(b, 'Prompt B');
  assert.equal(ctl.running, a.jobId);
  assert.deepEqual(ctl.queue.order, [b.jobId], 'one at a time');
  assert.equal(pty.spawned[0].cwd, workwork, 'Claude Code runs in the WorkWork clone');
  const da = join(outbox, a.jobId);
  const names = a.resources.flatMap((r) => r.outputs.map((o) => o.expectedName));
  await until(() => ctl.output(a.jobId).includes('Saved'));
  assert.ok(names.every((n) => existsSync(join(da, n))));
  assert.equal(existsSync(join(da, 'finished.json')), false, 'nothing finished while Claude Code is still open');
  const args = JSON.parse(readFileSync(join(da, '.fake-claude-args.log'), 'utf8'));
  assert.equal(args[0], '--session-id');
  assert.equal(args[1], ctl.queue.runs[a.jobId].sessionId);
  assert.deepEqual(args.slice(2, 7), ['--model', 'opus', '--no-chrome', '--add-dir', da]);
  assert.equal(args[7], '--', 'the instruction follows --, or --add-dir would swallow it');
  assert.match(args[8], /prompt\.md/);
  await ctl.finish();
  await until(() => existsSync(join(da, 'finished.json')));
  const f = json(join(da, 'finished.json'));
  assert.equal(f.outcome, 'completed');
  assert.equal(f.claudeExitCode, 0);
  assert.equal(f.attempt, 1);
  assert.equal(f.ticketSha256, ctl.jobs.find((j) => j.ticket.jobId === a.jobId).ticketSha256);
  await until(() => ctl.running === b.jobId);
  assert.equal(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === a.jobId)).key, 'generated');
  // File Butler's receipt arrives: the job needs review.
  writeFileSync(join(da, 'receipt.json'), JSON.stringify({ jobId: a.jobId, ticketSha256: f.ticketSha256, writtenAt: new Date(Date.now() + 1000).toISOString(), state: 'ready' }));
  await ctl.refresh();
  assert.equal(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === a.jobId)).key, 'needs-review');
  await ctl.cancel(b.jobId);
  await until(() => existsSync(join(outbox, b.jobId, 'finished.json')));
  assert.equal(json(join(outbox, b.jobId, 'finished.json')).outcome, 'cancelled');
  await until(() => ctl.running === null);
});

test('an outbox that cannot be read just now leaves the jobs as they were; one that is not there has none', async () => {
  const none = setup();
  await none.ctl.refresh();
  assert.deepEqual([none.ctl.loaded, none.ctl.jobs.length], [true, 0], 'no outbox yet: no jobs');
  const { outbox, sys, ctl } = setup(), real = sys.readdir, busy = async () => { throw new Error('EBUSY: resource busy or locked'); };
  await createJobFolder(sys, outbox, ticket(Date.UTC(2026, 11, 4, 8)), 'p');
  const look = async (readdir) => { sys.readdir = readdir; await ctl.refresh(); return [ctl.loaded, ctl.jobs.length]; };
  assert.equal(ctl.loaded, false, 'nobody looked yet');
  assert.deepEqual(await look(busy), [false, 0], 'still to be read, not empty');
  assert.deepEqual(await look(real), [true, 1]);
  assert.deepEqual(await look(busy), [true, 1], 'one bad look never empties the list');
});

test('a saved job is not read again with every look at the outbox; the others are, and a new folder shows', async () => {
  const reads = [];
  const { outbox, workwork, sys, ctl } = setup();
  await sys.mkdir(workwork);
  const real = sys.readText;
  sys.readText = (p) => { reads.push(p); return real(p); };
  const made = [];
  for (const h of [8, 9, 10]) {
    const t = ticket(Date.UTC(2026, 11, 4, h)), { dir, ticketSha256 } = await createJobFolder(sys, outbox, t, 'p');
    made.push({ id: t.jobId, dir, ticketSha256 });
  }
  const [saved, open] = made;
  const receipt = (j, state) => writeFileSync(join(j.dir, 'receipt.json'), JSON.stringify({ jobId: j.id, ticketSha256: j.ticketSha256, writtenAt: '2026-12-05T10:00:00Z', state }));
  for (const j of [saved, open]) await writeFinished(sys, j.dir, { jobId: j.id, ticketSha256: j.ticketSha256, outcome: 'completed', attempt: 1, now: new Date('2026-12-05T09:00:00Z') });
  receipt(saved, 'filed'); receipt(open, 'ready');
  const keys = () => ctl.jobs.map((j) => ctl.statusOf(j).key);
  await ctl.refresh();
  assert.deepEqual(keys(), ['not-started', 'needs-review', 'filed']);
  assert.ok(reads.some((p) => p.startsWith(saved.dir)), 'read once');
  reads.length = 0;
  receipt(open, 'filing');
  const late = ticket(Date.UTC(2026, 11, 4, 11));
  await createJobFolder(sys, outbox, late, 'p');
  await ctl.refresh();
  assert.deepEqual(keys(), ['not-started', 'not-started', 'filing', 'filed'], 'what changed is seen, and the new folder');
  assert.equal(reads.filter((p) => p.startsWith(saved.dir)).length, 0, 'the saved one is not read again');
  receipt(open, 'filed');
  await ctl.refresh();
  reads.length = 0;
  await ctl.refresh();
  assert.equal(reads.filter((p) => p.startsWith(open.dir)).length, 0, 'nor the other once it is saved');
});

test('the outbox trust question: asked once, in the outbox, before the first job; never again after', async () => {
  const { root, outbox, workwork, sys, ctl, saved } = setup();
  await sys.mkdir(workwork);
  const a = ticket(Date.UTC(2026, 11, 14, 9)), b = ticket(Date.UTC(2026, 11, 14, 10));
  await ctl.submit(a, 'Prompt A');
  await ctl.submit(b, 'Prompt B');
  const log = join(outbox, '.fake-claude-trust.log');
  await until(() => existsSync(log));
  const steps = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(steps, [{ cwd: outbox, args: ['--model', 'opus', '--no-chrome', '/exit'] }], 'Claude Code started once in the outbox, with only /exit');
  assert.match(ctl.output(a.jobId), /One time only: Claude Code will ask whether you trust the Content Factory outbox folder/);
  assert.equal(saved.at(-1).trustAsked, undefined, 'not remembered until the run goes on past the question');
  // The job itself still ran as before, with its folder added.
  await until(() => ctl.output(a.jobId).includes('Saved'));
  assert.deepEqual(JSON.parse(readFileSync(join(outbox, a.jobId, '.fake-claude-args.log'), 'utf8')).slice(4, 7), ['--no-chrome', '--add-dir', join(outbox, a.jobId)]);
  await ctl.finish();
  await until(() => existsSync(join(outbox, a.jobId, 'finished.json')));
  assert.equal(json(join(outbox, a.jobId, 'finished.json')).outcome, 'completed');
  await until(() => Object.keys(saved.at(-1).trustAsked ?? {}).includes(outbox)); // the queue remembers it asked; it is saved right behind the marker
  await until(() => ctl.running === b.jobId && ctl.output(b.jobId).includes('Saved'));
  await ctl.finish();
  await until(() => existsSync(join(outbox, b.jobId, 'finished.json')));
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1, 'the second job does not ask again, even if the answer was No');
  assert.doesNotMatch(ctl.output(b.jobId), /One time only/);
  assert.equal(existsSync(join(root, '.claude.json')), false, "Content Factory never writes Claude Code's trust record itself");
  await until(() => ctl.running === null);
});

test('the outbox trust question: not asked when Claude Code already trusts the outbox or a folder above it', async () => {
  const { root, outbox, workwork, sys, ctl, saved } = setup();
  await sys.mkdir(workwork);
  const config = JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true } } });
  writeFileSync(join(root, '.claude.json'), config);
  const a = ticket(Date.UTC(2026, 11, 14, 11));
  await ctl.submit(a, 'Prompt A');
  await until(() => ctl.output(a.jobId).includes('Saved'));
  await ctl.finish();
  await until(() => existsSync(join(outbox, a.jobId, 'finished.json')));
  assert.equal(existsSync(join(outbox, '.fake-claude-trust.log')), false);
  assert.ok(saved.every((q) => !q.trustAsked));
  assert.equal(readFileSync(join(root, '.claude.json'), 'utf8'), config, "Claude Code's record is only read, never changed");
  await until(() => ctl.running === null);
});

test('the outbox trust question: a half-written Claude Code record counts as no trust; a cancelled run asks again next time', async () => {
  const { root, outbox, workwork, sys, ctl, saved } = setup();
  await sys.mkdir(workwork);
  writeFileSync(join(root, '.claude.json'), '{"projects": {"');
  const a = ticket(Date.UTC(2026, 11, 14, 12)), b = ticket(Date.UTC(2026, 11, 14, 13));
  await ctl.submit(a, 'Prompt A');
  await until(() => ctl.output(a.jobId).includes('Saved'));
  await ctl.cancel(a.jobId);
  await until(() => existsSync(join(outbox, a.jobId, 'finished.json')));
  await until(() => ctl.running === null);
  assert.ok(saved.every((q) => !q.trustAsked), 'a cancelled run does not count as asked');
  await ctl.submit(b, 'Prompt B');
  await until(() => ctl.output(b.jobId).includes('Saved'));
  assert.equal(readFileSync(join(outbox, '.fake-claude-trust.log'), 'utf8').trim().split('\n').length, 2, 'asked again');
  await ctl.finish();
  await until(() => ctl.running === null);
  assert.ok(Object.keys(saved.at(-1).trustAsked ?? {}).includes(outbox));
});

test('a failed run, then Retry: the old marker is kept as a dot-file and attempt 2 gets a new session', async () => {
  const { outbox, workwork, sys, ctl } = setup({ FAKE_CLAUDE_EXIT: '2' });
  await sys.mkdir(workwork);
  const a = ticket();
  await ctl.submit(a, 'p');
  const d = join(outbox, a.jobId);
  await until(() => existsSync(join(d, 'finished.json')));
  assert.equal(json(join(d, 'finished.json')).outcome, 'failed');
  assert.equal(json(join(d, 'finished.json')).claudeExitCode, 2);
  await until(() => ctl.running === null);
  const job = ctl.jobs[0];
  assert.equal(ctl.statusOf(job).key, 'failed');
  assert.deepEqual(ctl.actionsOf(job), { cancel: false, retry: true, resume: true, stop: false, done: false });
  const s1 = ctl.queue.runs[a.jobId].sessionId;
  await ctl.retry(a.jobId);
  await until(() => json(join(d, 'finished.json')).attempt === 2);
  assert.ok(readdirSync(d).includes('.finished-attempt-1.json'));
  assert.notEqual(ctl.queue.runs[a.jobId].sessionId, s1);
});

test('after the window closed mid-run: Interrupted, then Resume uses the same session; Stop marks it cancelled', async () => {
  const { outbox, workwork, sys, ctl, saved } = setup();
  await sys.mkdir(workwork);
  const a = ticket();
  await ctl.submit(a, 'p');
  await until(() => ctl.output(a.jobId).includes('Saved'));
  // The window closes: the terminal dies with it and nothing writes finished.json.
  const q = saved.at(-1);
  const again = createControl({ sys, pty: shPty(), queue: q, where: () => ({ outbox, workwork, claude: FAKE }), saveQueue: async () => {} });
  await again.refresh();
  assert.equal(again.statusOf(again.jobs[0]).key, 'interrupted');
  await again.resume(a.jobId);
  await until(() => existsSync(join(outbox, a.jobId, '.fake-claude-args.log')) && readFileSync(join(outbox, a.jobId, '.fake-claude-args.log'), 'utf8').trim().split('\n').length === 2);
  const second = JSON.parse(readFileSync(join(outbox, a.jobId, '.fake-claude-args.log'), 'utf8').trim().split('\n')[1]);
  assert.deepEqual(second.slice(0, 2), ['--resume', q.runs[a.jobId].sessionId]);
  await again.finish();
  await until(() => existsSync(join(outbox, a.jobId, 'finished.json')));
  assert.equal(json(join(outbox, a.jobId, 'finished.json')).attempt, 2);
  await ctl.cancel(a.jobId); // the first window's terminal, still alive in this test
  // Stop: a second job interrupted and not resumed.
  const b = ticket();
  const c3 = createControl({ sys, pty: shPty(), queue: { order: [], paused: false, runs: { [b.jobId]: { attempt: 1, sessionId: 'x', startedAt: new Date().toISOString() } } }, where: () => ({ outbox, workwork, claude: FAKE }), saveQueue: async () => {} });
  const { createJobFolder } = await import('../src/run/runner.mjs');
  await createJobFolder(sys, outbox, b, 'p');
  await c3.refresh();
  assert.equal(c3.statusOf(c3.jobs.find((j) => j.ticket.jobId === b.jobId)).key, 'interrupted');
  await c3.stop(b.jobId);
  assert.equal(json(join(outbox, b.jobId, 'finished.json')).outcome, 'cancelled');
});

test('paused: jobs wait; unpausing starts the first', async () => {
  const { workwork, sys, ctl } = setup();
  await sys.mkdir(workwork);
  await ctl.setPaused(true);
  const a = ticket();
  await ctl.submit(a, 'p');
  assert.equal(ctl.running, null);
  assert.equal(ctl.statusOf(ctl.jobs[0]).key, 'queued');
  await ctl.setPaused(false);
  assert.equal(ctl.running, a.jobId);
  await ctl.cancel(a.jobId);
  await until(() => ctl.running === null);
});

test('two Generates at once still run one job at a time (C9)', async () => {
  const { workwork, sys, ctl, pty } = setup();
  await sys.mkdir(workwork);
  const a = ticket(), b = ticket(Date.now() + 1);
  await Promise.all([ctl.submit(a, 'p'), ctl.submit(b, 'p')]);
  assert.equal(pty.spawned.length, 1, 'one terminal, not two');
  const first = ctl.running;
  assert.ok(first === a.jobId || first === b.jobId);
  const second = first === a.jobId ? b.jobId : a.jobId;
  await ctl.cancel(second);
  await ctl.cancel(first);
  await until(() => ctl.running === null);
  assert.equal(pty.spawned.length, 1);
});

test('no job starts while WorkWork is being brought up to date', async () => {
  let up; const still = () => new Promise((r) => { up = r; });
  const { workwork, sys, ctl, pty } = setup(undefined, { still });
  await sys.mkdir(workwork);
  const a = ticket();
  const sent = ctl.submit(a, 'p');
  await until(() => !!up);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(pty.spawned.length, 0, 'it waits');
  assert.ok(!ctl.busy, 'a job that waits is not in the way of the update it waits for');
  up();
  await sent;
  await until(() => ctl.running === a.jobId);
  assert.ok(ctl.busy, 'and from here on WorkWork is left alone');
  assert.equal(pty.spawned.length, 1);
  await ctl.cancel(a.jobId);
  await until(() => ctl.running === null);
  assert.ok(!ctl.busy);
});

test('the copy-prompt fallback: a job run by hand is handed over as completed', async () => {
  const { outbox, sys, ctl } = setup();
  await ctl.setPaused(true);
  const a = ticket();
  await ctl.submit(a, 'p');
  for (const o of a.resources.flatMap((r) => r.outputs)) writeFileSync(join(outbox, a.jobId, o.expectedName), 'made');
  await ctl.done(a.jobId);
  const f = json(join(outbox, a.jobId, 'finished.json'));
  assert.equal(f.outcome, 'completed');
  assert.equal(f.claudeExitCode, null);
  assert.deepEqual(ctl.queue.order, []);
});

test('a run that writes .done.json closes itself once the terminal is quiet; off in Settings, it waits for Finished', async () => {
  const { outbox, workwork, sys, ctl } = setup({ FAKE_CLAUDE_DONE: '1' }, { quietMs: 300, pollMs: 50 });
  await sys.mkdir(workwork);
  const a = ticket(Date.now());
  await ctl.submit(a, 'Prompt A');
  const da = join(outbox, a.jobId);
  await until(() => existsSync(join(da, 'finished.json')));
  assert.equal(json(join(da, 'finished.json')).outcome, 'completed', 'closed with /exit, as if Finished was pressed');
  assert.match(ctl.output(a.jobId), /says it is done/);
  await until(() => ctl.running === null); // finished.json lands just before the controller lets go of the run
  assert.equal(ctl.running, null);

  let auto = false;
  const off = setup({ FAKE_CLAUDE_DONE: '1' }, { quietMs: 100, pollMs: 30, autoFinish: () => auto });
  await off.sys.mkdir(off.workwork);
  const b = ticket(Date.now() + 1);
  await off.ctl.submit(b, 'Prompt B');
  const db = join(off.outbox, b.jobId);
  await until(() => existsSync(join(db, '.done.json')));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(existsSync(join(db, 'finished.json')), false, 'with the setting off, the run stays open');
  auto = true;
  await until(() => existsSync(join(db, 'finished.json')));

  // A retry sets the old marker aside, so the new attempt doesn't close at once.
  await off.ctl.retry(b.jobId);
  await until(() => off.ctl.running === b.jobId);
  await until(() => readdirSync(db).some((n) => /^\.done-attempt-1-/.test(n))); // the earlier marker is kept aside
  await until(() => !off.ctl.running);
});

test('a job whose helper left a program running still closes: the question that brings up is answered, whoever ended it', async () => {
  const typed = (dir) => readFileSync(join(dir, '.fake-claude-typed.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const { outbox, workwork, sys, ctl } = setup({ FAKE_CLAUDE_DONE: '1', FAKE_CLAUDE_LEFT: '1' }, { quietMs: 300, pollMs: 50 });
  await sys.mkdir(workwork);
  const a = ticket(Date.UTC(2026, 11, 23, 9)), b = ticket(Date.UTC(2026, 11, 23, 10));
  await ctl.submit(a, 'Prompt A');
  await ctl.submit(b, 'Prompt B');
  for (const t of [a, b]) {
    await until(() => existsSync(join(outbox, t.jobId, 'finished.json')));
    assert.equal(json(join(outbox, t.jobId, 'finished.json')).outcome, 'completed');
    assert.deepEqual(typed(join(outbox, t.jobId)), ['/exit', ''], 'told once, and the marked answer');
  }
  await until(() => ctl.running === null);

  // With the setting off, Finished does the same.
  const off = setup({ FAKE_CLAUDE_LEFT: '1' }, { quietMs: 300, pollMs: 50, autoFinish: () => false });
  await off.sys.mkdir(off.workwork);
  await off.ctl.submit(a, 'Prompt A');
  await until(() => off.ctl.output(a.jobId).includes('Saved'));
  await off.ctl.finish();
  await until(() => existsSync(join(off.outbox, a.jobId, 'finished.json')));
  assert.equal(json(join(off.outbox, a.jobId, 'finished.json')).outcome, 'completed');
});

test('a finished session that nothing closes: told three times, then its terminal is ended and the job goes on', async () => {
  const { outbox, workwork, sys, ctl } = setup({ FAKE_CLAUDE_DONE: '1', FAKE_CLAUDE_DEAF: '1' }, { quietMs: 120, pollMs: 40 });
  await sys.mkdir(workwork);
  const a = ticket(Date.UTC(2026, 11, 23, 11));
  await ctl.submit(a, 'Prompt A');
  await until(() => existsSync(join(outbox, a.jobId, 'finished.json')));
  assert.equal(json(join(outbox, a.jobId, 'finished.json')).outcome, 'completed', 'its files are all there');
  assert.equal(readFileSync(join(outbox, a.jobId, '.fake-claude-typed.log'), 'utf8'), '"/exit"\n'.repeat(3));
  assert.match(ctl.output(a.jobId), /didn't close by itself/);
  await until(() => ctl.running === null);

  // One that has its files missing is not passed off as finished.
  const gone = setup({ FAKE_CLAUDE_DEAF: '1' }, { quietMs: 120, pollMs: 40, autoFinish: () => false });
  await gone.sys.mkdir(gone.workwork);
  await gone.ctl.submit(a, 'Prompt A');
  await until(() => gone.ctl.output(a.jobId).includes('Saved'));
  rmSync(join(gone.outbox, a.jobId, a.resources[0].outputs[0].expectedName));
  await gone.ctl.finish();
  await until(() => existsSync(join(gone.outbox, a.jobId, 'finished.json')));
  assert.equal(json(join(gone.outbox, a.jobId, 'finished.json')).outcome, 'failed');
});

test('a whole unit: the queue pauses at the checkpoint, Resume starts the held job; stopped jobs retry in place; Cancel the rest', async () => {
  const { outbox, workwork, sys, ctl } = setup({ FAKE_CLAUDE_EXIT: '3' });
  await sys.mkdir(workwork);
  const run = { id: 'unit-chemistry-6-x', course: 'chemistry', unit: 6, title: 'Chemistry Unit 6' };
  const [a, b, c, d] = [9, 10, 11, 12].map((h) => ticket(Date.UTC(2026, 11, 11, h)));
  await ctl.submit(a, 'A', { run });
  await ctl.submit(b, 'B', { run, hold: true });
  await ctl.submit(c, 'C', { run });
  await ctl.submit(d, 'D', { run });
  assert.deepEqual(ctl.queue.units[run.id].jobs, [a, b, c, d].map((t) => t.jobId));
  // A fails at once (FAKE_CLAUDE_EXIT); the line reaches B, which is held: it pauses there instead of starting B.
  await until(() => ctl.queue.paused && ctl.queue.checkpoint === b.jobId);
  assert.equal(ctl.running, null);
  assert.deepEqual(ctl.queue.order, [b.jobId, c.jobId, d.jobId]);
  assert.equal(existsSync(join(outbox, b.jobId, '.fake-claude-args.log')), false, 'B has not started');
  // While paused, A is retried: it goes back in ahead of B, its place in the build order.
  assert.equal(await ctl.retryRun(run.id), 1);
  assert.deepEqual(ctl.queue.order, [a.jobId, b.jobId, c.jobId, d.jobId]);
  assert.equal(ctl.running, null, 'still paused');
  await ctl.setPaused(false);
  assert.equal(ctl.queue.checkpoint, null);
  await until(() => json(join(outbox, a.jobId, 'finished.json')).attempt === 2);
  // A fails again; B was let go at the checkpoint, so it now runs.
  await until(() => existsSync(join(outbox, b.jobId, 'finished.json')));
  await ctl.setPaused(true);
  // Cancel the rest: whatever of C and D is still waiting is cancelled and marked so for File Butler.
  await until(() => ctl.running === null);
  const waiting = ctl.queue.order.filter((id) => [c.jobId, d.jobId].includes(id));
  assert.equal(await ctl.cancelRun(run.id), waiting.length);
  assert.deepEqual(ctl.queue.order, []);
  for (const id of waiting) assert.equal(json(join(outbox, id, 'finished.json')).outcome, 'cancelled');
});

test('the model: kept with each job, passed to Claude Code when it starts, changeable while it waits, kept for a retry', async () => {
  let usual = 'opus';
  const { outbox, workwork, sys, ctl, saved } = setup({ FAKE_CLAUDE_EXIT: '2' }, { usual: () => usual });
  await sys.mkdir(workwork);
  await ctl.setPaused(true);
  const a = ticket(Date.UTC(2026, 11, 12, 9)), b = ticket(Date.UTC(2026, 11, 12, 10));
  await ctl.submit(a, 'p', { model: 'opus' });
  await ctl.submit(b, 'p');
  assert.equal(ctl.modelOf(a.jobId), 'opus');
  assert.equal(ctl.modelOf(b.jobId), 'opus', 'no model picked: the usual one');
  usual = 'sonnet';
  assert.equal(ctl.modelOf(b.jobId), 'sonnet', 'and that may still change until it starts');
  assert.equal(saved.at(-1).runs[a.jobId].model, 'opus', 'saved with the queue, so it survives the window closing');
  assert.equal(await ctl.setModel(b.jobId, 'haiku'), true, 'a waiting job can change model');
  assert.equal(await ctl.setModel(b.jobId, '--bad flag'), true);
  assert.equal(ctl.modelOf(b.jobId), 'sonnet', 'not a model: back to the usual one, never a flag');
  await ctl.setModel(b.jobId, 'haiku');
  const args = (id) => readFileSync(join(outbox, id, '.fake-claude-args.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  await ctl.setPaused(false);
  await until(() => existsSync(join(outbox, b.jobId, 'finished.json')));
  assert.deepEqual(args(a.jobId)[0].slice(2, 5), ['--model', 'opus', '--no-chrome']);
  assert.deepEqual(args(b.jobId)[0].slice(2, 5), ['--model', 'haiku', '--no-chrome']);
  await until(() => ctl.running === null);
  // A retry keeps the job's model; changed first, the next run uses the new one.
  await ctl.setModel(a.jobId, 'sonnet');
  await ctl.retry(a.jobId);
  await until(() => args(a.jobId).length === 2 && json(join(outbox, a.jobId, 'finished.json')).attempt === 2);
  assert.deepEqual(args(a.jobId)[1].slice(2, 5), ['--model', 'sonnet', '--no-chrome']);
  await until(() => ctl.running === null);
  await ctl.setModel(a.jobId, '');
  await ctl.retry(a.jobId);
  await until(() => args(a.jobId).length === 3);
  assert.deepEqual(args(a.jobId)[2].slice(2, 4), ['--model', 'sonnet'], 'back to the usual one');
  assert.equal(ctl.queue.runs[a.jobId].model, 'sonnet', 'and what it ran with is kept');
  await until(() => ctl.running === null);
});

test('the exact version a job ran on is kept with it, from Claude Code\'s own log, and a new run asks again', async () => {
  const { root, outbox, workwork, sys, ctl } = setup();
  await sys.mkdir(workwork);
  const a = ticket();
  await ctl.submit(a, 'p');
  await until(() => ctl.output(a.jobId).includes('Saved'));
  writeSession(root, ctl.queue.runs[a.jobId].sessionId, { start: Date.now() });
  await ctl.finish();
  await until(() => ctl.running === null);
  assert.deepEqual([ctl.queue.runs[a.jobId].model, ctl.queue.runs[a.jobId].ranOn], ['opus', 'claude-opus-9-2']);
  await ctl.retry(a.jobId);
  await until(() => ctl.output(a.jobId).includes('Saved'));
  assert.equal(ctl.queue.runs[a.jobId].ranOn, undefined, 'nothing is said about the new run before its own log does');
  // As after a Resume: the log holds what was said before this run started, and nothing since.
  writeSession(root, ctl.queue.runs[a.jobId].sessionId, { model: 'claude-opus-9-1' });
  await ctl.finish();
  await until(() => ctl.running === null);
  assert.equal(ctl.queue.runs[a.jobId].ranOn, undefined, 'an earlier answer is not this run\'s');
  assert.equal(json(join(outbox, a.jobId, 'finished.json')).attempt, 2);
});

test('the model of a running job does not change under it', async () => {
  const { workwork, sys, ctl } = setup();
  await sys.mkdir(workwork);
  const a = ticket();
  await ctl.submit(a, 'p', { model: 'opus' });
  assert.equal(ctl.running, a.jobId);
  assert.equal(await ctl.setModel(a.jobId, 'haiku'), false);
  assert.equal(ctl.modelOf(a.jobId), 'opus');
  await ctl.cancel(a.jobId);
  await until(() => ctl.running === null);
});
