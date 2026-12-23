import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, chmodSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJobFolder, writeFinished, setAsideFinished, readJobFolder, listJobs, jobStatus, jobActions, claudeCommandLine, cleanModel, usualModel, shellQuote, trustCovers, trustKey, enqueue, dequeue, nextJob, started, emptyQueue, sha256Hex, ticketText } from '../src/run/runner.mjs';
import { loadQueue, saveQueue } from '../src/core/settings.mjs';
import { newJobId } from '../src/create/job.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const schemaDir = resolve(here, '../../../packages/generation-schema');
const example = JSON.parse(readFileSync(join(schemaDir, 'examples/ticket-new.json'), 'utf8'));
let validateFinished;
before(() => {
  const req = createRequire(join(schemaDir, 'package.json'));
  const Ajv2020 = req('ajv/dist/2020.js');
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, strictTypes: false });
  req('ajv-formats')(ajv);
  validateFinished = ajv.compile(JSON.parse(readFileSync(join(schemaDir, 'schema/finished.schema.json'), 'utf8')));
});
const outbox = () => mkdtempSync(join(tmpdir(), 'cf-run-'));
const ticket = (id = newJobId()) => ({ ...structuredClone(example), jobId: id });

test('the job folder holds job.json then prompt.md; its fingerprint is the bytes on disk; never written twice', async () => {
  const sys = nodeSys(), o = outbox(), t = ticket();
  const { dir, ticketSha256 } = await createJobFolder(sys, o, t, 'Start with the Overseer.');
  const bytes = readFileSync(join(dir, 'job.json'));
  assert.equal(ticketSha256, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(JSON.parse(bytes), t);
  assert.equal(readFileSync(join(dir, 'prompt.md'), 'utf8'), 'Start with the Overseer.\n');
  assert.deepEqual(readdirSync(dir).sort(), ['job.json', 'prompt.md'], 'no temporary files left behind');
  await assert.rejects(createJobFolder(sys, o, t, 'again'), /already exists/);
  await assert.rejects(createJobFolder(sys, o, { ...t, jobId: '../x' }, 'p'), /Not a job id/);
});

test('a revision\'s starting files are copied into current/; the originals are left exactly as they were', async () => {
  const sys = nodeSys(), o = outbox(), lib = mkdtempSync(join(tmpdir(), 'cf-lib-'));
  const a = join(lib, 'PS_1.1_Speed.docx'), b = join(lib, 'PS_1.1_Speed.pdf');
  writeFileSync(a, 'docx bytes'); writeFileSync(b, 'pdf bytes');
  const { dir } = await createJobFolder(sys, o, ticket(), 'p', { copies: [{ from: a, name: 'PS_1.1_Speed.docx' }, { from: b, name: 'PS_1.1_Speed.pdf' }] });
  assert.deepEqual(readdirSync(join(dir, 'current')).sort(), ['PS_1.1_Speed.docx', 'PS_1.1_Speed.pdf']);
  assert.equal(readFileSync(join(dir, 'current', 'PS_1.1_Speed.docx'), 'utf8'), 'docx bytes');
  assert.equal(readFileSync(a, 'utf8'), 'docx bytes');
  assert.deepEqual(readdirSync(lib).sort(), ['PS_1.1_Speed.docx', 'PS_1.1_Speed.pdf'], 'nothing in the library moved');
  assert.deepEqual(readdirSync(dir).sort(), ['current', 'job.json', 'prompt.md']);
  const t2 = { ...ticket(), jobId: '01JDZZZZZZZZZZZZZZZZZZZZZZ' };
  await assert.rejects(createJobFolder(sys, o, t2, 'p', { copies: [{ from: a, name: 'x.docx' }, { from: b, name: 'x.docx' }] }), /both called/);
  await assert.rejects(createJobFolder(sys, o, t2, 'p', { copies: [{ from: join(lib, 'gone.docx'), name: 'gone.docx' }] }), /isn't where Nest's library index says/);
  assert.equal(existsSync(join(o, t2.jobId)), false, 'no half-made job folder');
});

test('finished.json follows the schema; a retry sets the old one aside as a dot-file, nothing deleted', async () => {
  const sys = nodeSys(), o = outbox(), t = ticket();
  const { dir, ticketSha256 } = await createJobFolder(sys, o, t, 'p');
  const f = await writeFinished(sys, dir, { jobId: t.jobId, ticketSha256, outcome: 'completed', exitCode: 0, attempt: 1, now: new Date('2026-12-04T12:00:00.123Z') });
  assert.ok(validateFinished(f), JSON.stringify(validateFinished.errors));
  assert.equal(f.finishedAt, '2026-12-04T12:00:00Z');
  assert.ok(validateFinished(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8'))));
  await assert.rejects(writeFinished(sys, dir, { jobId: t.jobId, ticketSha256, outcome: 'done' }), /Not an outcome/);
  assert.equal(await setAsideFinished(sys, dir, 1), true);
  assert.deepEqual(readdirSync(dir).sort(), ['.finished-attempt-1.json', 'job.json', 'prompt.md']);
  assert.equal(await setAsideFinished(sys, dir, 2), false);
});

test('the folder is read back; a receipt for another copy of the ticket is marked stale', async () => {
  const sys = nodeSys(), o = outbox();
  const a = ticket(newJobId(Date.UTC(2026, 11, 1))), b = ticket(newJobId(Date.UTC(2026, 11, 2)));
  const ja = await createJobFolder(sys, o, a, 'p');
  const jb = await createJobFolder(sys, o, b, 'p');
  writeFileSync(join(ja.dir, 'receipt.json'), JSON.stringify({ jobId: a.jobId, ticketSha256: ja.ticketSha256, state: 'ready' }));
  writeFileSync(join(jb.dir, 'receipt.json'), JSON.stringify({ jobId: b.jobId, ticketSha256: '0'.repeat(64), state: 'ready' }));
  writeFileSync(join(o, 'library-index.json'), '{}');
  const jobs = await listJobs(sys, o);
  assert.deepEqual(jobs.map((j) => j.ticket.jobId), [b.jobId, a.jobId], 'newest first, only job folders');
  assert.equal(jobs[1].receipt.stale, undefined);
  assert.equal(jobs[0].receipt.stale, true);
  assert.equal(jobStatus(jobs[1]).key, 'not-started', 'a receipt counts only after the run finished');
  assert.equal(await readJobFolder(sys, join(o, 'nope')), null);
});

test('statuses follow the folder and the receipt; actions follow the status', () => {
  const j = (finished, receipt) => ({ finished, receipt });
  assert.equal(jobStatus(j(null, null), { running: true }).key, 'generating');
  assert.equal(jobStatus(j(null, null), { queued: true }).key, 'queued');
  assert.equal(jobStatus(j(null, null), { started: true }).key, 'interrupted');
  assert.equal(jobStatus(j({ outcome: 'completed' }, null)).key, 'generated');
  assert.equal(jobStatus(j({ outcome: 'completed' }, { state: 'waiting' })).key, 'generated');
  assert.equal(jobStatus(j({ outcome: 'completed' }, { state: 'ready' })).key, 'needs-review');
  assert.equal(jobStatus(j({ outcome: 'completed' }, { state: 'ready', stale: true })).key, 'generated');
  assert.equal(jobStatus(j({ outcome: 'completed' }, { state: 'mismatch' })).key, 'mismatch');
  assert.equal(jobStatus(j({ outcome: 'cancelled' }, null)).key, 'cancelled');
  assert.equal(jobStatus(j({ outcome: 'completed' }, { state: 'filed' })).key, 'filed');
  assert.deepEqual(jobActions('filed'), { cancel: false, retry: false, resume: false, stop: false, done: false });
  assert.deepEqual(jobActions('needs-review'), { cancel: false, retry: false, resume: false, stop: false, done: false });
  assert.equal(jobActions('not-started').done, true);
  assert.equal(jobActions('interrupted').resume, true);
  assert.equal(jobActions('generating').cancel, true);
});

test('the Claude Code line: quoted for PowerShell and POSIX, session id for resume, exit code passed on', () => {
  const w = claudeCommandLine({ platform: 'win32', claude: "C:\\Users\\O'Neil\\claude.exe", jobDir: 'C:\\Out\\J1', promptPath: 'C:\\Out\\J1\\prompt.md', sessionId: 'S' });
  assert.equal(w, "$env:PYTHONUTF8='1'; & 'C:\\Users\\O''Neil\\claude.exe' --session-id S --model 'opus' --no-chrome --add-dir 'C:\\Out\\J1' -- 'Read the job prompt at C:\\Out\\J1\\prompt.md and do what it says.'; exit $LASTEXITCODE");
  const r = claudeCommandLine({ platform: 'win32', claude: 'claude', jobDir: 'C:\\J', promptPath: 'C:\\J\\prompt.md', sessionId: 'S', resume: true });
  assert.match(r, /--resume S/);
  assert.doesNotMatch(r, /--session-id/);
  assert.equal(shellQuote('linux', "it's"), `'it'\\''s'`);
  assert.equal(shellQuote('win32', 'Matt\u2019s \u2018Outbox\u2019'), "'Matt\u2019\u2019s \u2018\u2018Outbox\u2019\u2019'", 'PowerShell curly quotes are doubled too');
});

test('the POSIX line really runs: the arguments arrive whole and the exit code comes back', () => {
  const d = outbox();
  const fake = join(d, "my claude");
  writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do printf "[%s]\\n" "$a"; done\nexit 3\n');
  chmodSync(fake, 0o755);
  const line = claudeCommandLine({ platform: 'linux', claude: fake, jobDir: join(d, "job's folder"), promptPath: join(d, "job's folder", 'prompt.md'), sessionId: 'abc' });
  let out = '', code = 0;
  try { out = execFileSync('sh', ['-c', line], { encoding: 'utf8' }); } catch (e) { out = e.stdout; code = e.status; }
  assert.equal(code, 3);
  assert.deepEqual(out.trim().split('\n'), ['[--session-id]', '[abc]', '[--model]', '[opus]', '[--no-chrome]', '[--add-dir]', `[${join(d, "job's folder")}]`, '[--]', `[Read the job prompt at ${join(d, "job's folder", 'prompt.md')} and do what it says.]`]);
});

test('the outbox trust step: Claude Code asks about the outbox once, then the job runs as before', () => {
  const w = claudeCommandLine({ platform: 'win32', claude: 'C:\\c\\claude.exe', jobDir: 'C:\\Out\\J1', promptPath: 'C:\\Out\\J1\\prompt.md', sessionId: 'S', trustDir: 'C:\\Out' });
  assert.equal(w, "$env:PYTHONUTF8='1'; Push-Location -LiteralPath 'C:\\Out'; & 'C:\\c\\claude.exe' --model 'opus' --no-chrome '/exit'; Pop-Location; & 'C:\\c\\claude.exe' --session-id S --model 'opus' --no-chrome --add-dir 'C:\\Out\\J1' -- 'Read the job prompt at C:\\Out\\J1\\prompt.md and do what it says.'; exit $LASTEXITCODE");
  const plain = claudeCommandLine({ platform: 'win32', claude: 'claude', jobDir: 'C:\\Out\\J1', promptPath: 'C:\\Out\\J1\\prompt.md', sessionId: 'S' });
  assert.doesNotMatch(plain, /Push-Location|\/exit/, 'no step once the outbox is trusted');
  for (const l of [w, plain]) assert.doesNotMatch(l, /dangerously|skip-permissions|permission-mode/, 'the trust question is never skipped by a flag');
  // POSIX, really run: the step runs in the outbox and its exit code is ignored; the job's code comes back.
  const d = outbox();
  const fake = join(d, 'fake claude');
  writeFileSync(fake, '#!/bin/sh\nprintf "%s|" "$(pwd)"; for a in "$@"; do printf "[%s]" "$a"; done; echo\n[ "$4" = "/exit" ] && exit 9\nexit 3\n');
  chmodSync(fake, 0o755);
  const ob = join(d, "the outbox's folder");
  execFileSync('mkdir', ['-p', join(ob, 'J1')]);
  const line = claudeCommandLine({ platform: 'linux', claude: fake, jobDir: join(ob, 'J1'), promptPath: join(ob, 'J1', 'prompt.md'), sessionId: 'abc', trustDir: ob });
  let out = '', code = 0;
  try { out = execFileSync('sh', ['-c', line], { encoding: 'utf8', cwd: d }); } catch (e) { out = e.stdout; code = e.status; }
  assert.equal(code, 3, "the job's exit code, not the trust step's");
  const [first, second] = out.trim().split('\n');
  assert.equal(first, `${ob}|[--model][opus][--no-chrome][/exit]`, 'the step starts in the outbox with just /exit');
  assert.ok(second.startsWith(`${d}|[--session-id][abc]`), 'the job still starts where the line started (the WorkWork clone)');
});

test('trustCovers: saved trust on the outbox or a folder above it covers the job folders; anything else asks', () => {
  const win = (projects) => ({ projects });
  const ob = 'C:\\Users\\Shull\\Documents\\Shull\\Content Factory Outbox';
  assert.equal(trustCovers(win({ 'C:/Users/Shull/Documents/Shull/Content Factory Outbox': { hasTrustDialogAccepted: true } }), ob, 'win32'), true, 'Claude Code writes Windows keys with forward slashes');
  assert.equal(trustCovers(win({ 'c:\\users\\shull\\documents\\shull\\content factory outbox\\': { hasTrustDialogAccepted: true } }), ob, 'win32'), true, 'case and slashes do not matter on Windows');
  assert.equal(trustCovers(win({ 'C:/Users/Shull/Documents/Shull': { hasTrustDialogAccepted: true } }), ob, 'win32'), true, 'a trusted folder above covers it');
  assert.equal(trustCovers(win({ 'C:/Users/Shull/Documents/Shull/WorkWork': { hasTrustDialogAccepted: true } }), ob, 'win32'), false, 'the WorkWork clone beside it does not');
  assert.equal(trustCovers(win({ 'C:/Users/Shull/Documents/Shull/Content Factory Out': { hasTrustDialogAccepted: true } }), ob, 'win32'), false, 'a name that only starts the same does not');
  assert.equal(trustCovers(win({ 'C:/Users/Shull/Documents/Shull/Content Factory Outbox': { hasTrustDialogAccepted: false } }), ob, 'win32'), false);
  assert.equal(trustCovers(win({ 'C:/Users/Shull/Documents/Shull/Content Factory Outbox/01J': { hasTrustDialogAccepted: true } }), ob, 'win32'), false, 'one job folder does not cover the outbox');
  assert.equal(trustCovers({ projects: { '/home/m/Outbox': { hasTrustDialogAccepted: true } } }, '/home/m/outbox', 'linux'), false, 'case matters off Windows');
  for (const bad of [null, {}, { projects: null }, { projects: [] }, 'x']) assert.equal(trustCovers(bad, ob, 'win32'), false);
  assert.equal(trustKey('C:\\A\\B\\', 'win32'), 'c:/a/b');
});

test('the queue: order, pause, one at a time, attempts and sessions; kept beside the settings', async () => {
  let q = enqueue(enqueue(emptyQueue(), 'A'), 'B');
  assert.deepEqual(enqueue(q, 'A').order, ['A', 'B']);
  assert.equal(nextJob(q, null), 'A');
  assert.equal(nextJob(q, 'X'), null, 'one at a time');
  assert.equal(nextJob({ ...q, paused: true }, null), null);
  q = started(q, 'A', 'sess-1', new Date('2026-12-04T12:00:00Z'));
  assert.deepEqual(q.order, ['B']);
  assert.deepEqual(q.runs.A, { attempt: 1, sessionId: 'sess-1', startedAt: '2026-12-04T12:00:00.000Z' });
  q = started(q, 'A', 'sess-2');
  assert.equal(q.runs.A.attempt, 2);
  assert.deepEqual(dequeue(q, 'B').order, []);
  const sys = nodeSys({ home: outbox() });
  assert.deepEqual(await loadQueue(sys), emptyQueue());
  await saveQueue(sys, q);
  assert.deepEqual(await loadQueue(sys), q);
  const asked = { ...q, trustAsked: { 'c:/out': '2026-12-14T16:00:00.000Z' } };
  await saveQueue(sys, asked);
  assert.deepEqual(await loadQueue(sys), asked, 'the one-time trust question is remembered across restarts');
});

test('ticket text is the fingerprinted form', async () => {
  assert.equal(await sha256Hex(ticketText({ a: 1 })), createHash('sha256').update('{\n  "a": 1\n}\n').digest('hex'));
});

test('the model: always named and quoted, so a version saved in Claude Code never holds a job on an old one', () => {
  const none = claudeCommandLine({ platform: 'win32', claude: 'claude', jobDir: 'C:\\J', promptPath: 'C:\\J\\prompt.md', sessionId: 'S' });
  assert.match(none, /--session-id S --model 'opus' --no-chrome/);
  const w = claudeCommandLine({ platform: 'win32', claude: 'claude', jobDir: 'C:\\J', promptPath: 'C:\\J\\prompt.md', sessionId: 'S', model: 'opus' });
  assert.equal(w, "$env:PYTHONUTF8='1'; & 'claude' --session-id S --model 'opus' --no-chrome --add-dir 'C:\\J' -- 'Read the job prompt at C:\\J\\prompt.md and do what it says.'; exit $LASTEXITCODE");
  const r = claudeCommandLine({ platform: 'linux', claude: 'claude', jobDir: '/j', promptPath: '/j/prompt.md', sessionId: 'S', resume: true, model: 'sonnet[1m]' });
  assert.match(r, /--resume S --model 'sonnet\[1m\]' --no-chrome/, 'a resume goes on in the chosen model');
  const bad = claudeCommandLine({ platform: 'linux', claude: 'claude', jobDir: '/j', promptPath: '/j/prompt.md', sessionId: 'S', model: '--dangerously-skip-permissions' });
  assert.match(bad, /--model 'opus'/);
  assert.doesNotMatch(bad, /dangerously/, 'a model id that is not one is dropped, never passed as a flag');
  assert.equal(cleanModel(' haiku '), 'haiku');
  assert.equal(cleanModel('claude-opus-5-5[1m]'), 'claude-opus-5-5[1m]');
  for (const x of ['', null, undefined, 'a b', 'opus; rm -rf /', '-x', 7]) assert.equal(cleanModel(x), '');
});

test('the usual model: the kind Claude Code is set to here, never the exact version it saved', async () => {
  const home = outbox(), sys = nodeSys({ home });
  assert.equal(await usualModel(sys), 'opus', 'nothing saved');
  mkdirSync(join(home, '.claude'));
  for (const [saved, usual] of Object.entries({ '{"model": "claude-opus-9-1"}': 'opus', '{"model": "claude-sonnet-9-1[1m]", "theme": "dark"}': 'sonnet', '\uFEFF{"model": "haiku"}': 'haiku', '{"model": 7}': 'opus', '{"model": "--bad flag"}': 'opus', '{"theme": "dark"}': 'opus', '{"model": "son': 'opus' })) {
    writeFileSync(join(home, '.claude', 'settings.json'), saved);
    assert.equal(await usualModel(sys), usual, saved);
  }
});

test('the POSIX line with a model really runs: --model and the model arrive as two whole arguments', () => {
  const d = outbox();
  const fake = join(d, 'claude');
  writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do printf "[%s]\\n" "$a"; done\n');
  chmodSync(fake, 0o755);
  const out = execFileSync('sh', ['-c', claudeCommandLine({ platform: 'linux', claude: fake, jobDir: d, promptPath: join(d, 'prompt.md'), sessionId: 'abc', model: 'opus[1m]' })], { encoding: 'utf8' });
  assert.deepEqual(out.trim().split('\n').slice(0, 5), ['[--session-id]', '[abc]', '[--model]', '[opus[1m]]', '[--no-chrome]']);
});

test('stopped generation stays retryable when a receipt arrives', () => {
  for (const outcome of ['failed', 'cancelled']) {
    for (const state of ['ready', 'mismatch']) {
      const status = jobStatus({ finished: { outcome }, receipt: { state } });
      assert.equal(status.key, outcome);
      assert.equal(jobActions(status.key).retry, true);
    }
  }
});
