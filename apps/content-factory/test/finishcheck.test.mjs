/* The finish check on Claude Code jobs: nothing is handed over as completed with a required file missing or
 * WorkWork's template check failing, the reason is kept, and Resume tells Claude Code what to put right. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createControl } from '../src/run/control.mjs';
import { emptyQueue } from '../src/run/runner.mjs';
import { nodeSys } from './helpers.mjs';

const ticket = JSON.parse(readFileSync(new URL('../../../packages/generation-schema/examples/ticket-new.json', import.meta.url)));
const outputs = ticket.resources.flatMap((r) => r.outputs);
const required = outputs.filter((o) => o.required !== false);

function fixture(t, { script = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), "CF Matt's ")), workwork = join(home, 'ww'), outbox = join(home, 'out');
  mkdirSync(join(workwork, 'scripts'), { recursive: true });
  if (script) writeFileSync(join(workwork, 'scripts/check_factory_template.py'), '');
  const base = nodeSys({ home, platform: 'win32' });
  const checks = [];
  const f = { answer: { code: 0, stdout: 'Template check passed', stderr: '' }, checks, lines: [], dir: join(outbox, ticket.jobId) };
  const sys = { ...base, exec: (cmd, o) => { if (!cmd.includes('check_factory_template')) return base.exec(cmd, o); checks.push({ cmd, cwd: o.cwd }); return Promise.resolve(f.answer); } };
  let exit;
  const pty = { spawn: () => ({ onExit: (x) => { exit = x; }, onError() {}, onData() {}, write: async (l) => f.lines.push(l) }) };
  f.workwork = workwork;
  f.ctl = createControl({ sys, pty, queue: emptyQueue(), where: () => ({ outbox, workwork, claude: 'claude', python: 'py -3' }), saveQueue: async () => {}, autoFinish: () => false });
  t.after(() => f.ctl.dispose());
  f.make = (list = outputs) => { for (const o of list) writeFileSync(join(f.dir, o.expectedName), 'example'); };
  f.end = async (code = 0) => { exit({ exitCode: code }); for (let i = 0; i < 200 && f.ctl.running; i++) await new Promise((r) => setTimeout(r, 10)); assert.equal(f.ctl.running, null); };
  f.finished = () => JSON.parse(readFileSync(join(f.dir, 'finished.json'), 'utf8'));
  f.run = () => f.ctl.queue.runs[ticket.jobId];
  return f;
}

test('a Claude Code job with a required file missing is not completed, and Resume names the file', async (t) => {
  const f = fixture(t);
  await f.ctl.submit(ticket, 'prompt');
  f.make(required.slice(1));
  writeFileSync(join(f.dir, '.done.json'), '{"done":true}');
  await f.end();
  assert.equal(f.finished().outcome, 'failed');
  assert.equal(f.finished().claudeExitCode, 0, 'the exit code stays the true one');
  assert.match(f.run().startError.message, /A required file is missing: .+Resume to correct/);
  assert.ok(f.run().startError.message.includes(required[0].expectedName));
  assert.equal(f.checks.length, 0, 'no template check on a job that is not all there');
  await f.ctl.resume(ticket.jobId);
  assert.match(f.lines[1], /--resume/);
  assert.match(f.lines[1], /The finish check stopped this job last time: A required file is missing/);
  assert.ok(f.lines[1].includes(required[0].expectedName));
  assert.equal(f.run().checkFailed, undefined, 'said once, then forgotten');
  assert.equal(f.run().startError, undefined);
  f.make();
  await f.end();
  assert.equal(f.finished().outcome, 'completed');
});

test('a failed template check stops a Claude Code job; its words are safe to type into the shell', async (t) => {
  const f = fixture(t);
  await f.ctl.submit(ticket, 'prompt');
  f.make();
  f.answer = { code: 1, stdout: '', stderr: 'Template check failed: Wrong section chip"; $(calc) \'\r\n`x`' };
  await f.end();
  assert.equal(f.finished().outcome, 'failed');
  assert.match(f.run().startError.message, /Wrong section chip/);
  assert.equal(f.checks[0].cwd, f.workwork);
  assert.match(f.checks[0].cmd, /^py -3 -B -X utf8 scripts\/check_factory_template\.py --encoded-job [A-Za-z0-9+/=]+$/);
  await f.ctl.resume(ticket.jobId);
  assert.match(f.lines[1], /last time: Template check failed: Wrong section chip/);
  assert.doesNotMatch(f.lines[1].slice(0, -1), /[\r\n"`]|\$\(/, 'one line, nothing the shell would act on');
  f.answer = { code: 0, stdout: 'Template check passed', stderr: '' };
  await f.end();
  assert.equal(f.finished().outcome, 'completed');
});

test('Claude Code is asked to record the check, for this folder, only when WorkWork has it', async (t) => {
  const f = fixture(t);
  await f.ctl.submit(ticket, 'prompt');
  const b64 = f.lines[0].match(/--encoded-job (\S+) --record templates\//)?.[1];
  assert.equal(Buffer.from(b64, 'base64').toString('utf8'), f.dir);
  assert.equal(readFileSync(join(f.dir, 'prompt.md'), 'utf8').trim(), 'prompt', 'the prompt itself is unchanged');
  f.make(); await f.end();
  const old = fixture(t, { script: false });
  await old.ctl.submit(ticket, 'prompt');
  assert.doesNotMatch(old.lines[0], /check_factory_template/);
  old.make(); await old.end();
  assert.equal(old.finished().outcome, 'completed', 'an older WorkWork: the files alone decide');
  assert.equal(old.checks.length, 0);
});

test('a run that failed by itself is not checked, and "I ran it myself" needs the files but not the template check', async (t) => {
  const f = fixture(t);
  await f.ctl.submit(ticket, 'prompt');
  await f.end(1);
  assert.equal(f.finished().outcome, 'failed');
  assert.equal(f.run().startError, undefined);
  const g = fixture(t);
  await g.ctl.setPaused(true);
  await g.ctl.submit(ticket, 'prompt');
  await assert.rejects(g.ctl.done(ticket.jobId), /missing: .+Nothing was handed over/);
  assert.equal(existsSync(join(g.dir, 'finished.json')), false);
  assert.ok(g.ctl.queue.order.includes(ticket.jobId), 'still in line');
  g.make();
  await g.ctl.done(ticket.jobId);
  assert.equal(g.finished().outcome, 'completed');
  assert.equal(g.checks.length, 0);
});
