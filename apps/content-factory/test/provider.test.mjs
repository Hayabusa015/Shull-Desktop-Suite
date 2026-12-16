import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createControl } from '../src/run/control.mjs';
import { providerOf, codexCommandLine, emptyQueue } from '../src/run/runner.mjs';
import { providerTabs } from '../src/core/ui.mjs';
import { makeRequest } from '../src/phone/remote.mjs';
import { nodeSys } from './helpers.mjs';

const ticket = JSON.parse(readFileSync(new URL('../../../packages/generation-schema/examples/ticket-new.json', import.meta.url)));
const root = () => mkdtempSync(join(tmpdir(), "CF Matt's "));
test('picker, legacy defaults and phone requests', () => {
  assert.equal(providerOf(), 'claude');
  assert.match(providerTabs(), /data-creator="claude" data-job="" aria-pressed="true"/);
  assert.match(providerTabs('codex', 'id'), /data-creator="codex" data-job="id" aria-pressed="true"/);
  const req = makeRequest({ course: 'physics', unit: 1, codes: ['1.1'], familyId: 'worksheet', provider: 'codex' }, { id: '123' });
  assert.equal(req.provider, 'codex');
});

test('Codex launch checks sign-in, quotes paths and never passes Claude aliases by default', () => {
  const dir = root();
  const opts = { workwork: dir, jobDir: dir, resume: true };
  const ps = codexCommandLine({ ...opts, platform: 'win32' });
  assert.match(ps, /Matt''s/);
  assert.match(ps, /login status/);
  assert.match(ps, /--sandbox workspace-write/);
  assert.doesNotMatch(ps, /--model|--resume|--last|--session-id/);
  assert.doesNotMatch(codexCommandLine({ ...opts, platform: 'win32', copy: true }), /; exit /);
  writeFileSync(join(dir, 'codex'), '#!/bin/sh\nif [ "$1" = login ]; then echo "$LOGIN" >&2; exit 0; fi\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const run = LOGIN => spawnSync('sh', ['-c', codexCommandLine({ ...opts, platform: 'linux', model: 'test-model' })],
    { env: { PATH: dir + ':' + process.env.PATH, LOGIN }, encoding: 'utf8' });
  assert.equal(run('Logged in using an API key').status, 1);
  const ok = run('Logged in using ChatGPT');
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout.split('\n')[1], dir);
  assert.match(ok.stdout, /test-model/);
  assert.match(ok.stdout, /Continue from existing files/);
});

function fixture(t, verified = true) {
  const home = root(), workwork = join(home, 'ww'), outbox = join(home, 'out');
  mkdirSync(workwork);
  const sys = nodeSys({ home, platform: 'win32', fake: { 'check_factory_template': verified ? { stdout: 'Template check passed' } : { code: 1, stderr: 'Wrong section chip' } } });
  const lines = [];
  let exit;
  const pty = { spawn: () => ({ onExit: f => { exit = f; }, onError() {}, onData() {}, write: async line => lines.push(line) }) };
  const ctl = createControl({ sys, pty, queue: emptyQueue(), where: () => ({ outbox, workwork, claude: 'claude' }),
    saveQueue: async () => {}, autoFinish: () => false });
  t.after(() => ctl.dispose());
  return { ctl, lines, dir: join(outbox, ticket.jobId), enable: () => writeFileSync(join(workwork, 'AGENTS.md'), 'codex-document-v1 factory-template-v1'),
    end: async () => { exit({ exitCode: 0 }); for (let i = 0; i < 200 && ctl.running; i++) await new Promise(r => setTimeout(r, 10)); assert.equal(ctl.running, null); } };
}

test('old WorkWork stops safely and switching to Claude starts fresh', async t => {
  const { ctl, lines, end } = fixture(t);
  await ctl.submit(ticket, 'test', { provider: 'codex', model: 'test-model' });
  assert.equal(lines.length, 0);
  assert.match(ctl.queue.runs[ticket.jobId].startError.message, /Update WorkWork/);
  await ctl.setProvider(ticket.jobId, 'claude', 'sonnet');
  await ctl.retry(ticket.jobId);
  assert.match(lines[0], /--model 'sonnet'/);
  assert.doesNotMatch(lines[0], /test-model|--resume/);
  await end();
});

test('Codex cannot complete by quitting early. Resume reuses saved files and requires all outputs', async t => {
  const { ctl, lines, dir, enable, end } = fixture(t);
  enable();
  await ctl.submit(ticket, 'prompt', { provider: 'codex', helperModels: { designer: 'opus' } });
  assert.equal(readFileSync(join(dir, 'prompt.md'), 'utf8').trim(), 'prompt');
  assert.match(lines[0], /cfCodex/);
  assert.equal(await ctl.setProvider(ticket.jobId, 'claude'), false);
  writeFileSync(join(dir, '.done.json'), '{"done":true}');
  await end();
  const result = () => JSON.parse(readFileSync(join(dir, 'finished.json'))).outcome;
  assert.equal(result(), 'failed');
  await ctl.resume(ticket.jobId);
  assert.match(lines[1], /Continue from existing files/);
  for (const o of ticket.resources.flatMap(r => r.outputs)) writeFileSync(join(dir, o.expectedName), 'example');
  writeFileSync(join(dir, '.done.json'), '{"done":true}');
  await end();
  assert.equal(result(), 'completed');
});

test('a rejected template blocks a completed Codex job even when every file exists', async t => {
  const { ctl, dir, enable, end } = fixture(t, false);
  enable();
  await ctl.submit(ticket, 'prompt', { provider: 'codex' });
  for (const o of ticket.resources.flatMap(r => r.outputs)) writeFileSync(join(dir, o.expectedName), 'example');
  writeFileSync(join(dir, '.done.json'), '{"done":true}');
  await end();
  assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'))).outcome, 'failed');
  assert.match(ctl.queue.runs[ticket.jobId].startError.message, /Wrong section chip/);
});
