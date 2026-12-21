/* Pictures by Codex (WorkWork SHULL-CHG-0188): the list Claude Code leaves, the cap, the script, the
 * file check, the place prompt, the WorkWork gate, and the three stages of a run in the queue. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  CODEX_CHOICE, checkRequest, cleanCap, cleanPromptText, codexPrompt, planFile, pictureScript, pictureCommandLine,
  imageInfo, checkMade, placePrompt, pictureJobLines, pictureStatus, usageEstimate, wantsPictures, FILES, DIR, MADE,
  checkStyles, pictureStyleOption, pickedStyle, docPictureJobLines, limitReset, resetWords, RESET_MARGIN_MS, MAX_AUTO_WAITS,
} from '../src/run/pictures.mjs';
import { checkTemplateList, useTemplates, optionsFor, codexPictures, readTemplateList, startStyle, anyCodexPictures } from '../src/content/templates.mjs';
import { buildPrompt } from '../src/create/job.mjs';
import { createControl } from '../src/run/control.mjs';
import { emptyQueue, claudeCommandLine, jobStatus, jobActions } from '../src/run/runner.mjs';
import { newJobId } from '../src/create/job.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));

const request = (n = 3, extra = {}) => ({
  schema: 'shull.pictures/1', course: 'chemistry', section: '4.2', folder: '/x',
  style: 'a cinematic render on a dark charcoal ground (#14161B). No text, letters, labels, numbers, logos, watermarks or people.',
  pictures: Array.from({ length: n }, (_, i) => ({ slide: i + 1, kind: i % 2 ? 'background' : 'picture', file: `pic-${i + 1}.png`, shape: i ? '16:9' : '1:1', subject: `Subject ${i + 1}.`, check: i === 1 ? 'Spheres alternate.' : null })),
  undeclared: [],
  ...extra,
});

/** A real PNG of w by h, padded with random bytes so it is past the size floor. */
function png(w, h, pad = 30000) {
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * Math.min(h, 4));
  const extra = chunk('tEXt', Buffer.from(`pad\0${'x'.repeat(pad)}`));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('the list Claude Code leaves is checked and cut to the cap, in the deck order', () => {
  const r = checkRequest(request(5), 3);
  assert.deepEqual(r.take.map((p) => p.file), ['pic-1.png', 'pic-2.png', 'pic-3.png']);
  assert.deepEqual(r.over.map((p) => p.file), ['pic-4.png', 'pic-5.png']);
  assert.equal(r.take[1].check, 'Spheres alternate.');
  assert.deepEqual(r.problems, []);
  assert.equal(checkRequest(request(20), 99).take.length, 12, 'never more than 12, whatever the setting says');
  assert.equal(checkRequest(request(20), 'x').take.length, 9, 'a bad setting falls back to 9');
});

test('a list that is not WorkWork\'s, or a file name that could leave the folder, is refused', () => {
  assert.equal(checkRequest({ pictures: [] }, 9).take.length, 0);
  assert.equal(checkRequest(null, 9).take.length, 0);
  const bad = request(1);
  bad.pictures.push(
    { slide: 2, kind: 'picture', file: '..\\..\\evil.png', shape: '16:9', subject: 'x' },
    { slide: 3, kind: 'picture', file: 'a/b.png', shape: '16:9', subject: 'x' },
    { slide: 4, kind: 'picture', file: 'run.ps1', shape: '16:9', subject: 'x' },
    { slide: 5, kind: 'picture', file: 'pic-1.png', shape: '16:9', subject: 'twice' },
    { slide: 6, kind: 'diagram', file: 'd.png', shape: '16:9', subject: 'x' },
    { slide: 7, kind: 'picture', file: 'e.png', shape: '4:3', subject: 'x' },
    { slide: 8, kind: 'picture', file: 'f.png', shape: '16:9', subject: '' },
  );
  const r = checkRequest(bad, 9);
  assert.deepEqual(r.take.map((p) => p.file), ['pic-1.png']);
  assert.equal(r.problems.length, 7);
  assert.equal(checkRequest({ ...request(2), style: '' }, 9).take.length, 0, 'no style, no pictures');
});

test('prompt text can sit in one PowerShell argument: no double quotes, backslashes, backticks, $ or line breaks', () => {
  const t = cleanPromptText('A "salt" crystal\\ with `ticks` and $env:X\nnext line  “curly”');
  assert.doesNotMatch(t, /["\\`$\n“”]/);
  const p = codexPrompt('dark look.', { shape: '1:1', subject: 'A "cube".', file: 'a.png' });
  assert.match(p, /square 1:1/);
  assert.match(p, /Save it as a\.png in this folder/);
  assert.match(p, /Do not use API keys/);
  assert.doesNotMatch(p, /"/);
  const plan = planFile({ jobId: 'J', style: 'dark look.', take: checkRequest(request(2), 9).take, cap: 9 });
  assert.equal(plan.pictures.length, 2);
  assert.ok(plan.pictures.every((x) => x.prompt.includes(x.file)));
});

test('the script refuses before any picture unless Codex is signed in with ChatGPT, and leaves API keys out', () => {
  const s = pictureScript();
  const first = s.indexOf('& $codex exec');
  for (const guard of ["Remove-Item \"Env:$v\"", "'OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'", "-notmatch 'Logged in using ChatGPT'", 'model_provider|profile', '--skip-git-repo-check']) {
    const at = s.indexOf(guard);
    assert.ok(at >= 0, guard);
    assert.ok(at < first || guard === '--skip-git-repo-check', `${guard} comes before the first picture`);
  }
  assert.match(s, /exec @noAsk --ephemeral --skip-git-repo-check --sandbox workspace-write -C \$made --json \$p\.prompt/);
  assert.match(s, /\$noAsk = if \(\$help -match '--config'\) \{ @\('-c', 'approval_policy=never'\) \} else \{ @\(\) \}/, 'codex exec is told not to ask for approval, whatever config.toml says');
  assert.doesNotMatch(s, /danger-full-access|--dangerously|--full-auto|sandbox_mode|approvals_reviewer/, 'the sandbox is never widened');
  assert.match(s, /usage limit\|rate limit\|/, 'a usage-limit message stops it');
  assert.match(s, /failedInARow -ge 2/, 'two failures in a row stop it');
  assert.match(s, /already-made/, 'a picture already made is never made again');
  assert.doesNotMatch(s, /Read-Host/, 'it asks nothing: picking Codex for the deck is the yes');
  assert.doesNotMatch(s, /Remove-Item -LiteralPath|Remove-Item -Path|Remove-Item -Recurse|\bdel\s|\brm\s/i, 'it deletes no file');
  assert.equal(pictureCommandLine("C:\\Users\\Matt's PC\\out\\pictures\\make-pictures.ps1"),
    "& powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\\Users\\Matt''s PC\\out\\pictures\\make-pictures.ps1'; exit $LASTEXITCODE");
});

test('a picture is known by its bytes, never by its name', () => {
  assert.deepEqual(imageInfo(png(1672, 941)), { kind: 'png', width: 1672, height: 941 });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0xad, 0x06, 0x88, 0x03, 0, 0, 0, 0]);
  assert.deepEqual(imageInfo(jpeg), { kind: 'jpeg', width: 1672, height: 941 });
  assert.equal(imageInfo(Buffer.from('not a picture at all, just words')), null);
});

test('after Codex: only real, large enough pictures go to the place stage', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-pic-'));
  const sys = nodeSys({ home: root });
  const made = join(root, DIR, MADE);
  mkdirSync(made, { recursive: true });
  const take = checkRequest(request(5), 9).take;
  writeFileSync(join(root, DIR, FILES.plan), JSON.stringify(planFile({ jobId: 'J', style: 's.', take, cap: 9 })));
  writeFileSync(join(made, 'pic-1.png'), png(1254, 1254));
  writeFileSync(join(made, 'pic-2.png'), png(300, 200));
  writeFileSync(join(made, 'pic-3.png'), 'I am text with a .png name'.repeat(2000));
  writeFileSync(join(made, 'pic-4.png'), png(1672, 941, 10));
  // pic-5 never made. The script's report says one picture took 41 s, as a single object (PowerShell 5.1 can do that).
  writeFileSync(join(root, DIR, FILES.results), `\uFEFF${JSON.stringify({ stopped: null, pictures: { file: 'pic-1.png', outcome: 'made', seconds: 41 } })}`);
  const r = await checkMade(sys, root);
  assert.deepEqual(r.checked.map((p) => [p.file, p.width, p.height, p.seconds]), [['pic-1.png', 1254, 1254, 41]]);
  assert.equal(r.checked[0].prompt, undefined, 'the Codex prompt is not carried into the place stage');
  assert.deepEqual(Object.fromEntries(r.missing.map((p) => [p.file, p.why])), {
    'pic-2.png': 'only 300 by 200', 'pic-3.png': 'not a picture file', 'pic-4.png': 'too small to be a real picture', 'pic-5.png': 'not made',
  });
  assert.ok(existsSync(join(made, 'pic-3.png')), 'a failed file is left where it is');
});

test('the place prompt hands the check to the Auditor and says which slides keep the plain ground', () => {
  const checked = [{ slide: 4, kind: 'picture', file: 'salt-lattice.png', shape: '16:9', subject: 'A lattice.', check: 'Spheres alternate.' }];
  const t = placePrompt({ jobFolder: 'C:\\out\\J', sep: '\\', checked, missing: [{ file: 'bg-02.png', why: 'not made' }], over: [{ file: 'bg-06.png' }], stopped: 'Codex reported a usage limit.' });
  assert.match(t, /Auditor/);
  assert.match(t, /this session built the deck, so it does not judge them/);
  assert.match(t, /Check: Spheres alternate\./);
  assert.match(t, /`bg-02\.png`: not made/);
  assert.match(t, /`bg-06\.png`: over the deck's picture limit/);
  assert.match(t, /C:\\out\\J\\pictures\\rejected/);
  assert.match(t, /Never edit, crop or redraw a picture, and never make a new one/);
  assert.match(t, /review\.json/);
  assert.match(t, /\.done\.json/);
});

test('Create offers Codex pictures only when WorkWork\'s own list allows it', () => {
  try {
    useTemplates(null);
    assert.equal(codexPictures('slide'), false, 'the built-in table never allows it');
    assert.ok(!optionsFor('slide').some((d) => d.id === 'pictures'));
    const list = (pictures, type = 'Slides') => ({ schema: 'shull.templates/1', templates: { slide: { type, skill: 'build-presentation', formats: ['pptx'], noKey: true, ...(pictures ? { pictures } : {}) } } });
    const ok = checkTemplateList(list(['codex']));
    assert.deepEqual(ok.table.slide.pictures, ['codex']);
    useTemplates({ source: 'workwork', ...ok });
    assert.ok(codexPictures('slide'));
    assert.deepEqual(optionsFor('slide').find((d) => d.id === 'pictures').choices, ['', CODEX_CHOICE]);
    assert.ok(checkTemplateList(list(['dalle'])).problems[0].includes('pictures must be ["codex"]'));
    // Another document needs a picture style from WorkWork's styles file; without one it is offered without pictures.
    const noStyles = checkTemplateList(list(['codex'], 'Practice_Set'));
    assert.ok(noStyles.table.slide, 'the template itself is kept');
    assert.equal(noStyles.table.slide.pictures, undefined);
    assert.ok(noStyles.problems[0].includes('offered without Codex pictures'));
  } finally { useTemplates(null); }
});

test('the deck prompt gets the picture section only when Matt picks it, with the cap and no picture making of its own', () => {
  const family = { id: 'slide', name: 'Slides' };
  const course = { slug: 'chemistry', name: 'Chemistry' };
  const unit = { number: 4, title: 'Chemical Bonding', sections: [{ code: '4.2', title: 'Ionic Bonding' }] };
  const plan = { resources: [{ line: 'r1', sections: ['4.2'], outputs: [{ expectedName: 'C4.2 Slides - Ionic Bonding.pptx' }] }] };
  const defs = [{ id: 'pictures', label: 'Pictures', kind: 'choice', choices: ['', CODEX_CHOICE] }];
  const base = { family, course, unit, plan, optionDefs: defs, jobFolder: 'C:\\out\\<job-id>', sep: '\\', pictureCap: 6 };
  const off = buildPrompt({ ...base, options: {} });
  assert.doesNotMatch(off, /## Pictures: Codex makes them/);
  const on = buildPrompt({ ...base, options: { pictures: CODEX_CHOICE } });
  assert.match(on, /## Pictures: Codex makes them \(WorkWork SHULL-CHG-0188\)/);
  assert.match(on, /at most 6 pictures/);
  assert.match(on, /Do not make, draw or download any picture, and do not run Codex/);
  assert.match(on, /image_prompts\.py C:\\out\\<job-id>\\pictures\\deck-spec\.json --pictures C:\\out\\<job-id>\\pictures\\made --json/);
  assert.ok(on.indexOf('## Pictures') < on.indexOf('## Where things are'));
  assert.doesNotMatch(buildPrompt({ ...base, optionDefs: [], options: { pictures: CODEX_CHOICE } }), /## Pictures/, 'not without WorkWork\'s option');
  assert.deepEqual(pictureJobLines({ jobFolder: 'J', cap: 3 }).filter((l) => l.includes('at most 3')).length, 1);
});

test('the estimate and the Queue line say what a deck used', () => {
  assert.deepEqual(usageEstimate(3), { fiveHour: 2, weekly: 1 });
  assert.deepEqual(usageEstimate(9), { fiveHour: 6, weekly: 3 });
  assert.equal(cleanCap(0), 9); assert.equal(cleanCap(4.4), 4); assert.equal(cleanCap(50), 12);
  assert.ok(wantsPictures({ pictures: CODEX_CHOICE }) && !wantsPictures({}));
  assert.equal(pictureStatus(null), '');
  assert.match(pictureStatus({ stage: 'pictures', planned: 9 }), /making 9 pictures/);
  assert.match(pictureStatus({ stage: 'done', planned: 9, made: 8, placed: 7, rejected: [{ file: 'salt-lattice.png', reason: 'spheres touch their own colour' }] }),
    /7 pictures placed, 1 rejected by the Auditor \(salt-lattice\.png: spheres touch their own colour\), 1 picture not made/);
  assert.match(pictureStatus({ stage: 'skipped', why: 'Codex is not signed in with ChatGPT.' }), /plain dark grounds/);
});

test('claudeCommandLine takes a stage\'s own instruction', () => {
  const l = claudeCommandLine({ platform: 'win32', claude: 'claude', jobDir: 'C:\\o\\J', promptPath: 'C:\\o\\J\\prompt.md', sessionId: 'S', resume: true, ask: "Follow C:\\o\\J\\pictures\\place.md. It's ready." });
  assert.match(l, /--resume S/);
  assert.match(l, /'Follow C:\\o\\J\\pictures\\place\.md\. It''s ready\.'/);
});

/* ---------- the three stages in the queue, with a terminal the test drives ---------- */

function fakePty() {
  const spawned = [];
  return {
    spawned,
    spawn(file, args, { cwd }) {
      const h = { data: [], exit: [], error: [] };
      const p = {
        cwd, lines: [], killed: false,
        onData: (f) => h.data.push(f), onExit: (f) => h.exit.push(f), onError: (f) => h.error.push(f),
        write: async (d) => { p.lines.push(d); },
        resize: async () => {},
        kill: async () => { p.killed = true; setTimeout(() => h.exit.forEach((f) => f({ exitCode: 1 })), 5); },
        exit: (code) => h.exit.forEach((f) => f({ exitCode: code })),
      };
      spawned.push(p);
      return p;
    },
  };
}
const until = async (fn, ms = 4000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

/** The stand-in Claude Code saves nothing itself: the job's files are put there, as a finished build leaves them. */
function leavesFiles(ctl) {
  const { submit } = ctl;
  ctl.submit = async (t, ...rest) => {
    const dir = await submit(t, ...rest);
    for (const o of t.resources.flatMap((r) => r.outputs)) writeFileSync(join(dir, o.expectedName), 'made');
    return dir;
  };
}

function setupStages({ platform = 'win32' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cf-stages-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  mkdirSync(workwork, { recursive: true });
  const sys = { ...nodeSys({ home: root }), platform };
  const pty = fakePty();
  const ctl = createControl({ sys, pty, queue: emptyQueue(), where: () => ({ outbox, workwork, claude: 'claude' }), saveQueue: async () => {}, pollMs: 50, quietMs: 0 });
  leavesFiles(ctl);
  return { root, outbox, sys, pty, ctl };
}
const deckTicket = () => ({ ...structuredClone(example), jobId: newJobId(Date.UTC(2026, 11, 14, 12)) });

test('a deck with Codex pictures: build, then the picture script, then the same session places them; finished.json once, at the end', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 2 } });
  assert.equal(ctl.stage, 'build');
  const build = pty.spawned[0];
  assert.match(build.lines[0], /--session-id/);
  // Claude Code built the deck and left the list (3 pictures; the cap is 2) and its done marker.
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(3)));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => build.lines.includes('/exit\r'));
  build.exit(0);
  await until(() => pty.spawned.length === 2);
  assert.equal(existsSync(join(dir, 'finished.json')), false, 'not finished between stages');
  assert.equal(ctl.stage, 'pictures');
  const pics = pty.spawned[1];
  assert.match(pics.lines[0], /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File '.*make-pictures\.ps1'; exit \$LASTEXITCODE/);
  const plan = JSON.parse(readFileSync(join(dir, DIR, FILES.plan), 'utf8'));
  assert.deepEqual(plan.pictures.map((p) => p.file), ['pic-1.png', 'pic-2.png'], 'the cap holds');
  assert.ok(existsSync(join(dir, DIR, FILES.script)));
  assert.equal(existsSync(join(dir, '.done.json')), false, 'the build stage\'s done marker is kept aside');
  assert.ok(readdirSync(dir).some((n) => n.startsWith('.done-build-')), 'kept, not deleted');
  assert.deepEqual(ctl.picturesOf(t.jobId).over, ['pic-3.png']);
  await ctl.finish();
  assert.deepEqual(pics.lines.length, 1, 'Finished does nothing while Codex works');
  // Codex made one picture, the other not; the script stopped with exit 2.
  mkdirSync(join(dir, DIR, MADE), { recursive: true });
  writeFileSync(join(dir, DIR, MADE, 'pic-1.png'), png(1254, 1254));
  writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ stopped: 'Two pictures in a row were not made.', pictures: [] }));
  pics.exit(2);
  await until(() => pty.spawned.length === 3);
  assert.equal(ctl.stage, 'place');
  const place = pty.spawned[2];
  assert.match(place.lines[0], /--resume/);
  assert.ok(place.lines[0].includes(ctl.queue.runs[t.jobId].sessionId), 'the same Claude Code session');
  assert.match(place.lines[0], /place\.md/);
  const checked = JSON.parse(readFileSync(join(dir, DIR, FILES.checked), 'utf8'));
  assert.deepEqual(checked.checked.map((p) => p.file), ['pic-1.png']);
  assert.match(readFileSync(join(dir, DIR, FILES.place), 'utf8'), /`pic-2\.png`: not made/);
  // The Auditor rejects nothing; Claude Code places pic-1 and writes its review and done marker.
  writeFileSync(join(dir, DIR, FILES.review), JSON.stringify({ placed: ['pic-1.png'], rejected: [], missing: ['pic-2.png'] }));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => place.lines.includes('/exit\r'));
  place.exit(0);
  await until(() => existsSync(join(dir, 'finished.json')));
  const f = JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8'));
  assert.equal(f.outcome, 'completed');
  assert.equal(f.attempt, 1);
  assert.equal(ctl.picturesOf(t.jobId).stage, 'done');
  assert.equal(ctl.picturesOf(t.jobId).placed, 1);
  assert.equal(pty.spawned.length, 3, 'nothing more runs');
});

test('no usable picture: the run ends after Codex as completed, and the deck keeps its plain grounds', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 9 } });
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(2)));
  pty.spawned[0].exit(0);
  await until(() => pty.spawned.length === 2);
  writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ stopped: 'Codex is not signed in with ChatGPT. Nothing was made.', pictures: [] }));
  pty.spawned[1].exit(2);
  await until(() => existsSync(join(dir, 'finished.json')));
  assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'completed');
  assert.equal(pty.spawned.length, 2, 'Claude Code is not started again');
  assert.equal(ctl.picturesOf(t.jobId).stage, 'skipped');
  assert.match(ctl.output(t.jobId), /not signed in with ChatGPT/);
});

test('no picture list, a failed build, or a computer that is not Windows: Codex never runs', async () => {
  for (const [why, platform, setupDir, code, outcome] of [
    ['no list', 'win32', false, 0, 'completed'],
    ['failed build', 'win32', true, 1, 'failed'],
    ['not Windows', 'darwin', true, 0, 'completed'],
  ]) {
    const { outbox, pty, ctl } = setupStages({ platform });
    const t = deckTicket();
    const dir = join(outbox, t.jobId);
    await ctl.submit(t, 'Prompt', { pictures: { cap: 9 } });
    if (setupDir) { mkdirSync(join(dir, DIR), { recursive: true }); writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(2))); }
    pty.spawned[0].exit(code);
    await until(() => existsSync(join(dir, 'finished.json')));
    assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, outcome, why);
    assert.equal(pty.spawned.length, 1, `${why}: nothing else starts`);
    assert.equal(existsSync(join(dir, DIR, FILES.script)), false, `${why}: no script is written`);
  }
});

test('Cancel during the picture stage ends the run as cancelled; Resume runs the script again, which skips what is made', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 9 } });
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(2)));
  pty.spawned[0].exit(0);
  await until(() => pty.spawned.length === 2);
  await ctl.cancel(t.jobId);
  await until(() => existsSync(join(dir, 'finished.json')));
  assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'cancelled');
  assert.ok(pty.spawned[1].killed);
  await ctl.resume(t.jobId);
  await until(() => pty.spawned.length === 3);
  assert.equal(ctl.stage, 'pictures');
  assert.match(pty.spawned[2].lines[0], /make-pictures\.ps1/, 'Resume carries on with the pictures, not a new build');
  assert.ok(existsSync(join(dir, DIR, FILES.plan)), 'the plan is kept');
  pty.spawned[2].exit(1);
  await until(() => ctl.running === null && existsSync(join(dir, 'finished.json')));
});

test('Start again on a deck with pictures sets the last pictures folder aside and builds afresh', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 9 } });
  mkdirSync(join(dir, DIR, MADE), { recursive: true });
  writeFileSync(join(dir, DIR, MADE, 'old.png'), png(1000, 1000));
  pty.spawned[0].exit(1);
  await until(() => existsSync(join(dir, 'finished.json')));
  await ctl.retry(t.jobId);
  await until(() => pty.spawned.length === 2);
  assert.equal(ctl.stage, 'build');
  assert.equal(existsSync(join(dir, DIR)), false);
  const aside = readdirSync(dir).find((n) => n.startsWith('.pictures-attempt-1-'));
  assert.ok(aside, 'set aside, not deleted');
  assert.ok(existsSync(join(dir, aside, MADE, 'old.png')));
  assert.equal(ctl.picturesOf(t.jobId).stage, 'build');
  pty.spawned[1].exit(1);
  await until(() => ctl.running === null && existsSync(join(dir, 'finished.json')));
});

test('a job without Codex pictures runs exactly as before', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt');
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(2)));
  pty.spawned[0].exit(0);
  await until(() => ctl.running === null && existsSync(join(dir, 'finished.json')));
  assert.equal(pty.spawned.length, 1);
  assert.equal(ctl.picturesOf(t.jobId), null);
  assert.equal(ctl.stage, null);
});

test('review fixes: a cancelled place stage resumes placing and never runs Codex again', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 9 } });
  mkdirSync(join(dir, DIR, MADE), { recursive: true });
  writeFileSync(join(dir, DIR, MADE, 'planted.png'), png(1000, 1000));
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(2)));
  pty.spawned[0].exit(0);
  await until(() => pty.spawned.length === 2);
  assert.equal(existsSync(join(dir, DIR, MADE)), false, 'a file the build left in made/ is kept aside');
  assert.ok(readdirSync(join(dir, DIR)).some((n) => n.startsWith('.made-before-codex-')));
  mkdirSync(join(dir, DIR, MADE), { recursive: true });
  writeFileSync(join(dir, DIR, MADE, 'pic-1.png'), png(1254, 1254));
  pty.spawned[1].exit(0);
  await until(() => pty.spawned.length === 3);
  await ctl.cancel(t.jobId);
  await until(() => existsSync(join(dir, 'finished.json')));
  assert.equal(ctl.picturesOf(t.jobId).stage, 'place', 'still placing');
  await ctl.resume(t.jobId);
  await until(() => pty.spawned.length === 4);
  assert.match(pty.spawned[3].lines[0], /place\.md/, 'Resume places; it does not build or run Codex');
  pty.spawned[3].exit(1);
  await until(() => ctl.running === null && existsSync(join(dir, 'finished.json')));
});

test('review fixes: a JPEG under a .png name is not placed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-jpg-'));
  const sys = nodeSys({ home: root });
  mkdirSync(join(root, DIR, MADE), { recursive: true });
  writeFileSync(join(root, DIR, FILES.plan), JSON.stringify(planFile({ jobId: 'J', style: 's.', take: checkRequest(request(1), 9).take, cap: 9 })));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0xad, 0x06, 0x88, 0x03]), Buffer.alloc(40000)]);
  writeFileSync(join(root, DIR, MADE, 'pic-1.png'), jpeg);
  const r = await checkMade(sys, root);
  assert.equal(r.checked.length, 0);
  assert.equal(r.missing[0].why, 'a JPEG file, not a PNG');
});

test('review fixes: % is taken out of prompts (cmd.exe would expand it)', () => {
  assert.doesNotMatch(cleanPromptText('100% pure %PATH% salt'), /%/);
});

/* ---------- the Studio look as the starting look (WorkWork SHULL-CHG-0189) ---------- */

test('the Look choice appears only when WorkWork names a look, with that look first', () => {
  try {
    useTemplates(null);
    assert.ok(!optionsFor('slide').some((d) => d.id === 'look'), 'not from the built-in table');
    const list = (look) => ({ schema: 'shull.templates/1', templates: { slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true, look } } });
    const ok = checkTemplateList(list('studio'));
    assert.equal(ok.table.slide.look, 'studio');
    useTemplates({ source: 'workwork', ...ok });
    assert.deepEqual(optionsFor('slide').find((d) => d.id === 'look').choices, ['Studio', 'Classic (twelve layouts)']);
    useTemplates({ source: 'workwork', ...checkTemplateList(list('classic')) });
    assert.deepEqual(optionsFor('slide').find((d) => d.id === 'look').choices, ['Classic (twelve layouts)', 'Studio']);
    assert.ok(checkTemplateList(list('neon')).problems[0].includes('look must be "studio" or "classic"'));
  } finally { useTemplates(null); }
});

test('a deck is built in the look WorkWork starts it in, unless Matt picks the other; Codex pictures always use Studio', () => {
  try {
    const list = { schema: 'shull.templates/1', templates: { slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true, pictures: ['codex'], look: 'studio' } } };
    useTemplates({ source: 'workwork', ...checkTemplateList(list) });
    const family = { id: 'slide', name: 'Section slide deck', folder: 'slide' };
    const course = { slug: 'chemistry', name: 'Chemistry' };
    const unit = { number: 4, title: 'Chemical Bonding', sections: [{ code: '4.2', title: 'Ionic Bonding' }] };
    const plan = { resources: [{ line: 'r1', sections: ['4.2'], outputs: [{ expectedName: 'C4.2 Slides - Ionic Bonding.pptx' }] }] };
    const base = { family, course, unit, plan, optionDefs: optionsFor('slide'), jobFolder: 'J', pictureCap: 3 };
    const studio = buildPrompt({ ...base, options: {} });
    assert.match(studio, /Section slide deck, Studio look \(`templates\/slide\/studio\/`\)/);
    assert.match(studio, /## Look: Studio/);
    assert.match(studio, /chatgpt-prompts\.txt/);
    assert.match(studio, /- Template: `templates\/slide\/studio\/`/);
    assert.doesNotMatch(studio, /## Pictures: Codex/);
    const classic = buildPrompt({ ...base, options: { look: 'Classic (twelve layouts)' } });
    assert.match(classic, /Section slide deck \(`templates\/slide\/`\)/);
    assert.doesNotMatch(classic, /## Look: Studio/);
    const codex = buildPrompt({ ...base, options: { look: 'Classic (twelve layouts)', pictures: CODEX_CHOICE } });
    assert.match(codex, /Studio look \(`templates\/slide\/studio\/`\)/, 'Codex pictures need the Studio look');
    assert.match(codex, /## Pictures: Codex makes them/);
    assert.doesNotMatch(codex, /## Look: Studio/, 'one section, not two');
    useTemplates(null);
    const before = buildPrompt({ ...base, optionDefs: optionsFor('slide'), options: {} });
    assert.match(before, /Section slide deck \(`templates\/slide\/`\)/, 'without WorkWork\'s look, decks are built as before');
  } finally { useTemplates(null); }
});

test('review fixes: a whole unit\'s deck gets the default look; a saved look is ignored when none is offered; no contradictory Look line', () => {
  try {
    const family = { id: 'slide', name: 'Section slide deck', folder: 'slide' };
    const course = { slug: 'physics', name: 'Physics' };
    const unit = { number: 2, title: 'Motion', sections: [{ code: '2.2', title: 'Velocity' }] };
    const plan = { resources: [{ line: 'r1', sections: ['2.2'], outputs: [{ expectedName: 'P2.2 Slides - Velocity.pptx' }] }] };
    const tpl = (extra) => ({ schema: 'shull.templates/1', templates: { slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true, ...extra } } });
    useTemplates({ source: 'workwork', ...checkTemplateList(tpl({ pictures: ['codex'], look: 'studio' })) });
    const whole = buildPrompt({ family, course, unit, plan, jobFolder: 'J' });
    assert.match(whole, /Studio look \(`templates\/slide\/studio\/`\)/, 'a whole unit passes no options and still gets Studio');
    assert.match(whole, /worked examples with their solution slides/, 'worked-example sections fall back to classic');
    const odd = buildPrompt({ family, course, unit, plan, jobFolder: 'J', optionDefs: optionsFor('slide'), options: { look: 'Neon', pictures: '' } });
    assert.doesNotMatch(odd, /- Look: Neon/);
    const both = buildPrompt({ family, course, unit, plan, jobFolder: 'J', optionDefs: optionsFor('slide'), options: { look: 'Classic (twelve layouts)', pictures: CODEX_CHOICE } });
    assert.doesNotMatch(both, /- Look: Classic/, 'no Classic line under a Studio deck');
    useTemplates({ source: 'workwork', ...checkTemplateList(tpl({ pictures: ['codex'] })) });
    const saved = buildPrompt({ family, course, unit, plan, jobFolder: 'J', optionDefs: optionsFor('slide'), options: { look: 'Studio' } });
    assert.match(saved, /Section slide deck \(`templates\/slide\/`\)/, 'a saved Studio pick does nothing until WorkWork offers the choice');
    assert.doesNotMatch(saved, /## Look: Studio/);
  } finally { useTemplates(null); }
});


/* ---------- SHULL-CHG-0190: pictures in every document that can place one, in a picture style ---------- */

const STYLES = {
  schema: 'shull.picture-styles/1',
  styles: {
    studio: { name: 'Detailed render', hint: 'The Studio slide look.', text: null },
    line: { name: 'Simple line drawing', hint: 'Black outlines on white.', text: 'A simple black line drawing on white. No text, letters, labels, numbers or logos.' },
    illustration: { name: 'Clean illustration', hint: 'Flat colour.', text: 'A clean flat illustration on white. No text, letters, labels, numbers or logos.' },
    photo: { name: 'Realistic photo', hint: 'A real photo.', text: 'A realistic photo on light grey. No text, letters, labels, numbers or logos.' },
  },
};
const DOC_LIST = {
  schema: 'shull.templates/1',
  templates: {
    slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true, pictures: ['codex'], pictureStyle: 'studio', look: 'studio' },
    lab: { type: 'Lab', skill: 'build-lab', formats: ['pdf'], pictures: ['codex'], pictureStyle: 'line' },
    reading: { type: 'Reading', skill: 'build-document', formats: ['docx', 'pdf'], pictures: ['codex'], pictureStyle: 'photo' },
    practice: { type: 'Activity', skill: 'build-document', formats: ['docx', 'pdf'] },
  },
};
const useDocList = () => { const st = checkStyles(STYLES); assert.deepEqual(st.problems, []); const l = checkTemplateList(DOC_LIST, { styles: st.styles }); assert.deepEqual(l.problems, []); useTemplates({ source: 'workwork', ...l, styles: st.styles }); };

test('WorkWork\'s picture styles are checked; a style with no words or a strange name is left out', () => {
  const ok = checkStyles(STYLES);
  assert.deepEqual(Object.keys(ok.styles), ['studio', 'line', 'illustration', 'photo']);
  assert.equal(ok.styles.studio.text, null);
  const bad = checkStyles({ ...STYLES, styles: { ...STYLES.styles, neon: { name: 'Neon', text: '' }, 'Bad Id': { name: 'X', text: 'y' }, quote: { name: 'A "quoted" name', text: 'y' } } });
  assert.equal(bad.problems.length, 3);
  assert.ok(!bad.styles.neon && !bad.styles['Bad Id'] && !bad.styles.quote);
  assert.equal(checkStyles({ schema: 'other' }).styles, null);
  assert.ok(checkStyles({ schema: 'shull.picture-styles/1', styles: { x: { name: 'X', text: 'say "hi" 100% $HOME' } } }).styles.x.text.match(/^say 'hi' 100 HOME$/), 'words are made safe for PowerShell');
});

test('a document gets Pictures and a Picture style choice starting on its own style; a deck gets no style choice', () => {
  try {
    useDocList();
    assert.ok(codexPictures('lab') && codexPictures('reading') && codexPictures('slide'));
    assert.ok(!codexPictures('practice'));
    assert.ok(anyCodexPictures());
    assert.equal(startStyle('lab'), 'line');
    assert.equal(startStyle('slide'), null, 'a deck\'s pictures are always in the Studio look');
    const style = optionsFor('lab').find((d) => d.id === 'pictureStyle');
    assert.deepEqual(style.choices, ['Simple line drawing', 'Clean illustration', 'Realistic photo'], 'its own style first, never the studio render');
    assert.equal(optionsFor('reading').find((d) => d.id === 'pictureStyle').choices[0], 'Realistic photo');
    assert.ok(!optionsFor('slide').some((d) => d.id === 'pictureStyle'));
    assert.ok(!optionsFor('practice').some((d) => d.id === 'pictures' || d.id === 'pictureStyle'));
    // A style the template names that the styles file doesn't have: offered without pictures, and said why.
    const l = checkTemplateList({ ...DOC_LIST, templates: { lab: { ...DOC_LIST.templates.lab, pictureStyle: 'neon' } } }, { styles: checkStyles(STYLES).styles });
    assert.equal(l.table.lab.pictures, undefined);
    assert.match(l.problems[0], /pictureStyle isn't one of the styles/);
    // A document can't start on the studio render.
    assert.ok(checkTemplateList({ ...DOC_LIST, templates: { lab: { ...DOC_LIST.templates.lab, pictureStyle: 'studio' } } }, { styles: checkStyles(STYLES).styles }).problems.length);
  } finally { useTemplates(null); }
});

test('Matt\'s pick decides the style, his saved pick of a style that is gone falls back to the start', () => {
  const st = checkStyles(STYLES).styles;
  assert.equal(pickedStyle({}, 'line', st).id, 'line');
  assert.equal(pickedStyle({ pictureStyle: 'Realistic photo' }, 'line', st).id, 'photo');
  assert.equal(pickedStyle({ pictureStyle: 'Detailed render' }, 'line', st).id, 'line', 'the studio render is never a document style');
  assert.equal(pickedStyle({ pictureStyle: 'Gone' }, 'line', st).id, 'line');
  assert.equal(pickedStyle({}, 'line', null), null);
  assert.deepEqual(pictureStyleOption('photo', st).choices, ['Realistic photo', 'Simple line drawing', 'Clean illustration']);
});

test('readTemplateList reads the styles file only when a document asks for pictures', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cf-styles-'));
  mkdirSync(join(root, 'templates'), { recursive: true });
  writeFileSync(join(root, 'templates', 'content-factory.json'), JSON.stringify(DOC_LIST));
  const sys = nodeSys({ home: root });
  const without = await readTemplateList(sys, root);
  assert.equal(without.source, 'workwork');
  assert.equal(without.table.lab.pictures, undefined, 'no styles file: the lab is offered without pictures');
  assert.deepEqual(without.table.slide.pictures, ['codex'], 'a deck still has its pictures');
  assert.ok(without.problems.some((p) => /picture-styles\.json couldn't be read/.test(p)));
  writeFileSync(join(root, 'templates', 'picture-styles.json'), '\uFEFF' + JSON.stringify(STYLES));
  const withStyles = await readTemplateList(sys, root);
  assert.deepEqual(withStyles.problems, []);
  assert.deepEqual(withStyles.table.lab, { type: 'Lab', skill: 'build-lab', formats: ['pdf'], pictures: ['codex'], pictureStyle: 'line' });
  assert.equal(withStyles.styles.line.name, 'Simple line drawing');
});

test('a document\'s picture list: its own shapes, a place for each picture, and the style Matt picked', () => {
  const style = STYLES.styles.line.text;
  const list = {
    schema: 'shull.pictures/1', style: 'ignored: a cinematic render',
    pictures: [
      { file: 'ring-stand.png', kind: 'picture', shape: '4:3', subject: 'A ring stand with a funnel.', where: 'Procedure step 3' },
      { file: 'fold.png', kind: 'picture', shape: '3:4', subject: 'Filter paper folded in half.', where: 'Procedure step 2', check: 'The paper is a semicircle.' },
      { file: 'bg.png', kind: 'background', shape: '16:9', subject: 'A dark ground.', where: 'Behind it all' },
      { file: 'nowhere.png', kind: 'picture', shape: '1:1', subject: 'A beaker.' },
      { file: 'odd.png', kind: 'picture', shape: '2:1', subject: 'A flask.', where: 'Step 1' },
    ],
  };
  const r = checkRequest(list, 9, { styleText: style });
  assert.deepEqual(r.take.map((p) => p.file), ['ring-stand.png', 'fold.png']);
  assert.equal(r.style, style, 'the style is Matt\'s pick, never the list\'s');
  assert.equal(r.take[0].where, 'Procedure step 3');
  assert.equal(r.problems.length, 3);
  assert.match(codexPrompt(r.style, r.take[0]), /landscape 4:3/);
  assert.match(codexPrompt(r.style, r.take[1]), /portrait 3:4/);
  assert.match(codexPrompt(r.style, r.take[0]), /simple black line drawing/);
  // A deck's list is checked as before: 4:3 is not a deck shape.
  assert.equal(checkRequest({ ...request(1), pictures: [{ ...request(1).pictures[0], shape: '4:3' }] }, 9).take.length, 0);
  // No words for the style: nothing is taken.
  assert.equal(checkRequest(list, 9, { styleText: '' }).take.length, 0);
});

test('a lab prompt asks for the pictures after the document is built, in the picked style; never the Studio look', () => {
  try {
    useDocList();
    const family = { id: 'lab', name: 'Lab' };
    const course = { slug: 'chemistry', name: 'Chemistry' };
    const unit = { number: 2, title: 'Matter', sections: [{ code: '2.3', title: 'Separating Mixtures' }] };
    const plan = { resources: [{ line: 'r1', sections: ['2.3'], outputs: [{ expectedName: 'C2.3 Lab - Separating Mixtures.pdf' }] }] };
    const optionDefs = optionsFor('lab');
    const off = buildPrompt({ family, course, unit, plan, options: { pictureStyle: 'Realistic photo' }, optionDefs, jobFolder: '/o/J', pictureCap: 3 });
    assert.ok(!off.includes('## Pictures'), 'nothing without Codex picked');
    assert.ok(!off.includes('Picture style'), 'the style means nothing without pictures');
    const on = buildPrompt({ family, course, unit, plan, options: { pictures: CODEX_CHOICE }, optionDefs, jobFolder: '/o/J', pictureCap: 3 });
    assert.match(on, /## Pictures: Codex makes them \(WorkWork SHULL-CHG-0190\)/);
    assert.match(on, /picture style \*\*Simple line drawing\*\*/);
    assert.match(on, /up to 3 places/);
    assert.match(on, /Build the document complete first/);
    assert.match(on, /\/o\/J\/pictures\/specs/);
    assert.ok(!/studio/i.test(on.split('## Pictures')[0]), 'a lab is never built in the Studio look');
    assert.ok(!on.includes('Picture style:'), 'the style is said in the pictures section, not as a request');
    const photo = buildPrompt({ family, course, unit, plan, options: { pictures: CODEX_CHOICE, pictureStyle: 'Realistic photo' }, optionDefs, jobFolder: '/o/J', pictureCap: 3 });
    assert.match(photo, /\*\*Realistic photo\*\*/);
  } finally { useTemplates(null); }
});

test('a document\'s place prompt and Queue line speak of the document, not slides', () => {
  const t = placePrompt({ jobFolder: '/o/J', checked: [{ file: 'a.png', shape: '4:3', where: 'Step 3', subject: 'A funnel.' }], missing: [{ file: 'b.png', why: 'not made' }], doc: { name: 'Simple line drawing' } });
  assert.match(t, /for Step 3: A funnel/);
  assert.match(t, /the document stands without these/);
  assert.match(t, /\/o\/J\/pictures\/specs/);
  assert.match(t, /not in the simple line drawing style/);
  assert.match(t, /never pushes a lab past its page count/);
  assert.ok(!/plain dark ground/.test(t));
  assert.match(pictureStatus({ stage: 'build', cap: 3, doc: true, styleName: 'Simple line drawing' }), /\(Simple line drawing\): up to 3 once Claude Code has built the document/);
  assert.match(pictureStatus({ stage: 'done', doc: true, planned: 2, made: 2, placed: 1, rejected: [{ file: 'b.png', reason: 'text' }] }), /The document stands without/);
  assert.match(pictureStatus({ stage: 'skipped', doc: true, why: 'No list.' }), /The document stands as built/);
  assert.ok(docPictureJobLines({ jobFolder: 'C:\\o\\J', sep: '\\', cap: 20, style: { name: 'Clean illustration', hint: 'Flat.' } }).join('\n').includes('up to 12 places'), 'the cap holds');
});

test('a lab with Codex pictures runs the three stages with the style Matt picked', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  const styleText = STYLES.styles.line.text;
  await ctl.submit(t, 'Prompt', { pictures: { cap: 2, doc: true, style: 'line', styleName: 'Simple line drawing', styleText } });
  assert.deepEqual(ctl.picturesOf(t.jobId), { doc: true, style: 'line', styleName: 'Simple line drawing', styleText, cap: 2, stage: 'build' });
  const build = pty.spawned[0];
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify({ schema: 'shull.pictures/1', pictures: [
    { file: 'ring-stand.png', kind: 'picture', shape: '4:3', subject: 'A ring stand with a funnel.', where: 'Procedure step 3' },
  ] }));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => build.lines.includes('/exit\r'));
  build.exit(0);
  await until(() => pty.spawned.length === 2);
  const plan = JSON.parse(readFileSync(join(dir, DIR, FILES.plan), 'utf8'));
  assert.equal(plan.pictures.length, 1);
  assert.match(plan.pictures[0].prompt, /landscape 4:3\. A ring stand with a funnel\. Match this look: A simple black line drawing on white/);
  const pics = pty.spawned[1];
  mkdirSync(join(dir, DIR, MADE), { recursive: true });
  writeFileSync(join(dir, DIR, MADE, 'ring-stand.png'), png(1254, 940));
  writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ stopped: null, pictures: [] }));
  pics.exit(0);
  await until(() => pty.spawned.length === 3);
  const place = pty.spawned[2];
  assert.match(place.lines[0], /the document''?s pictures/);
  const md = readFileSync(join(dir, DIR, FILES.place), 'utf8');
  assert.match(md, /SHULL-CHG-0190/);
  assert.match(md, /for Procedure step 3/);
  writeFileSync(join(dir, DIR, FILES.review), JSON.stringify({ placed: ['ring-stand.png'], rejected: [], missing: [] }));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => place.lines.includes('/exit\r'));
  place.exit(0);
  await until(() => existsSync(join(dir, 'finished.json')));
  assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'completed');
  assert.equal(ctl.picturesOf(t.jobId).placed, 1);
});

test('Start again on a document with pictures keeps its picture style', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const styleText = STYLES.styles.photo.text;
  await ctl.submit(t, 'Prompt', { pictures: { cap: 4, doc: true, style: 'photo', styleName: 'Realistic photo', styleText } });
  const dir = join(outbox, t.jobId);
  pty.spawned[0].exit(1);
  await until(() => existsSync(join(dir, 'finished.json')));
  await ctl.retry(t.jobId);
  await until(() => pty.spawned.length === 2);
  assert.deepEqual(ctl.picturesOf(t.jobId), { doc: true, style: 'photo', styleName: 'Realistic photo', styleText, cap: 4, stage: 'build' });
  pty.spawned[1].exit(1);
  await until(() => ctl.running === null);
});

test('review fixes: a document whose list asks for no pictures ends plainly, and Codex never runs', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 3, doc: true, style: 'line', styleName: 'Simple line drawing', styleText: STYLES.styles.line.text } });
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify({ schema: 'shull.pictures/1', pictures: [] }));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => pty.spawned[0].lines.includes('/exit\r'));
  pty.spawned[0].exit(0);
  await until(() => existsSync(join(dir, 'finished.json')));
  assert.equal(pty.spawned.length, 1, 'Codex never ran');
  assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'completed');
  assert.equal(pictureStatus(ctl.picturesOf(t.jobId)), 'No Codex pictures: Claude Code asked for none for this document.');
});

test('review fixes: a document job whose style lost its words stops before Codex, and is never run as a deck', async () => {
  const { outbox, pty, ctl } = setupStages();
  const t = deckTicket();
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: { cap: 3, doc: true, style: 'line', styleName: 'Simple line drawing', styleText: '' } });
  assert.equal(ctl.picturesOf(t.jobId).doc, true);
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify({ schema: 'shull.pictures/1', pictures: [{ file: 'a.png', kind: 'picture', shape: '4:3', subject: 'A funnel.', where: 'Step 1' }] }));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => pty.spawned[0].lines.includes('/exit\r'));
  pty.spawned[0].exit(0);
  await until(() => existsSync(join(dir, 'finished.json')));
  assert.equal(pty.spawned.length, 1);
  assert.match(ctl.picturesOf(t.jobId).why, /picture style for this job has no words/);
});

test('review fixes: place.md asks for file:/// lab pictures and a check that each placed picture is in the file', () => {
  const t = placePrompt({ jobFolder: '/o/J', checked: [{ file: 'a.png', shape: '4:3', where: 'Step 3', subject: 'A funnel.' }], missing: [], doc: { name: 'Simple line drawing' } });
  assert.match(t, /file:\/\/\/` address with forward slashes/);
  assert.match(t, /confirm every picture you placed is really in it/);
  assert.match(docPictureJobLines({ jobFolder: '/o/J', cap: 3, style: { name: 'Simple line drawing', hint: 'x' } }).join('\n'), /"pictures": \[\]/);
});


/* ---------- the ChatGPT limit: the job pauses in the Queue and goes on after the reset (Matt, 2026-12-15) ---------- */

test('the reset time is read from Codex\'s own words, and anything it can\'t trust is null', () => {
  const seen = new Date(2026, 11, 15, 13, 0);   // 1:00 PM local
  const at = (t) => limitReset(t, seen)?.getTime() ?? null;
  assert.equal(at("You've hit your usage limit. Upgrade to Pro or try again in 2 hours 14 minutes."), seen.getTime() + (2 * 60 + 14) * 60000);
  assert.equal(at('try again at 12:59 PM'), new Date(2026, 11, 16, 12, 59).getTime());
  assert.equal(limitReset('try again at Feb 30, 2026 3:00 PM', new Date(2026, 1, 28)), null);
  assert.equal(at('try again in 45m'), seen.getTime() + 45 * 60000);
  assert.equal(at('try again at 3:42 PM.'), new Date(2026, 11, 15, 15, 42).getTime());
  assert.equal(at('try again at 9:05 AM'), new Date(2026, 11, 16, 9, 5).getTime(), 'a time already past today is tomorrow');
  assert.equal(at('Try again at Dec 18th, 2026 3:42 PM.'), new Date(2026, 11, 18, 15, 42).getTime());
  assert.equal(at('{"type":"error","resets_in_seconds":5400}'), seen.getTime() + 5400 * 1000);
  assert.equal(at(`{"resets_at":${Math.floor(seen.getTime() / 1000) + 600}}`), Math.floor(seen.getTime() / 1000) * 1000 + 600000);
  assert.equal(at('try again in 1h2m'), seen.getTime() + 62 * 60000, 'short forms run together');
  assert.equal(at('try again in 1.5s'), seen.getTime() + 1500);
  assert.equal(at('try again in 20ms'), seen.getTime() + 20);
  for (const t of ['rate limit exceeded', 'try again at 25:00', 'try again in a while', 'try again in 30 days', '{"resets_at":1000000000}', '']) assert.equal(at(t), null, t);
  assert.equal(resetWords(new Date(2026, 11, 15, 15, 42).toISOString(), seen), '3:42 PM');
  assert.match(resetWords(new Date(2026, 11, 16, 9, 5).toISOString(), seen), /^Wed 9:05 AM$/);
});

test('the script keeps Codex\'s limit message in results.json and never goes on past it', () => {
  const s = pictureScript();
  assert.match(s, /limit = \$state\.limit/);
  assert.match(s, /\$state\.limit = \[ordered\]@\{ text = \$line/);
  assert.match(s, /waits for it to reset, then makes the rest; nothing was bought/);
});

test('a waiting job is In progress in yellow, and offers Make the rest now and Finish without them', () => {
  const job = { ticket: { jobId: 'J' }, finished: null };
  const st = jobStatus(job, { started: true, waiting: true });
  assert.equal(st.key, 'waiting-pictures');
  assert.equal(st.tone, 'pause');
  assert.match(st.label, /^In progress · /);
  assert.deepEqual(jobActions(st.key), { cancel: false, retry: false, resume: true, finishPictures: true, stop: true, done: false });
  assert.equal(jobStatus(job, { started: true, waiting: '3:42 PM' }).label, 'In progress · goes on after 3:42 PM', 'the card shows the reset time');
  assert.equal(jobStatus(job, { started: true, waiting: true, queued: true }).key, 'queued', 'once it goes on, it is in line again');
  assert.match(pictureStatus({ stage: 'waiting', made: 2, planned: 6, resetAt: new Date(Date.now() + 3600000).toISOString() }), /^In progress: 2 of 6 pictures made .* goes on by itself .* Nothing is bought\.$/);
  assert.match(pictureStatus({ stage: 'waiting', made: 0, planned: 3, resetAt: null }), /press Make the rest now/);
});

function setupClock({ platform = 'win32' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cf-limit-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  mkdirSync(workwork, { recursive: true });
  const sys = { ...nodeSys({ home: root }), platform };
  const pty = fakePty();
  const clock = { t: new Date(2026, 11, 15, 13, 0).getTime() };
  const ctl = createControl({ sys, pty, queue: emptyQueue(), where: () => ({ outbox, workwork, claude: 'claude' }), saveQueue: async () => {}, pollMs: 50, quietMs: 0, waitPollMs: 3600000, now: () => new Date(clock.t) });
  leavesFiles(ctl);
  return { outbox, pty, ctl, clock };
}
/** Run a job with pictures through its build to the picture stage, with `n` pictures planned. */
async function toPictureStage({ outbox, pty, ctl }, t, n = 2, opts = { cap: 9 }) {
  const dir = join(outbox, t.jobId);
  await ctl.submit(t, 'Prompt', { pictures: opts });
  const build = pty.spawned.at(-1);
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(n)));
  writeFileSync(join(dir, '.done.json'), '{"done": true}');
  await until(() => build.lines.includes('/exit\r'));
  const before = pty.spawned.length;
  build.exit(0);
  await until(() => pty.spawned.length === before + 1);
  return { dir, pics: pty.spawned.at(-1) };
}
const limitResults = (text, at) => JSON.stringify({ schema: 'shull.picture-results/1', finishedAt: at, stopped: 'Codex reported a usage limit.', limit: { text, at }, pictures: [] });

test('at the ChatGPT limit the job waits, unfinished, the next job runs, and after the reset it makes the rest and finishes', async () => {
  const env = setupClock();
  const { outbox, pty, ctl, clock } = env;
  try {
    const t = deckTicket();
    const { dir, pics } = await toPictureStage(env, t, 2);
    // Codex made the first picture, then hit the limit with "try again in 2 hours".
    mkdirSync(join(dir, DIR, MADE), { recursive: true });
    writeFileSync(join(dir, DIR, MADE, 'pic-1.png'), png(1254, 1254));
    writeFileSync(join(dir, DIR, FILES.results), limitResults("You've hit your usage limit. Try again in 2 hours.", new Date(clock.t).toISOString()));
    // A second job waits behind it.
    const t2 = { ...deckTicket(), jobId: newJobId(Date.UTC(2026, 11, 15, 12)) };
    await ctl.submit(t2, 'Prompt 2');
    const count = pty.spawned.length;
    pics.exit(2);
    await until(() => pty.spawned.length === count + 1);
    assert.equal(ctl.running, t2.jobId, 'the next job runs while this one waits');
    assert.equal(existsSync(join(dir, 'finished.json')), false, 'no finished marker: File Butler waits too');
    const p = ctl.picturesOf(t.jobId);
    assert.equal(p.stage, 'waiting');
    assert.equal(p.made, 1);
    assert.equal(p.resetAt, new Date(clock.t + 2 * 3600000).toISOString());
    assert.match(ctl.output(t.jobId), /This job waits in the Queue and makes the rest about/);
    await ctl.refresh();
    assert.equal(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === t.jobId)).key, 'waiting-pictures');
    // Nothing goes on before the reset (and its margin).
    clock.t += 2 * 3600000;
    assert.equal(await ctl.wakeWaiting(), 0);
    // Let the second job finish, then pass the reset: the first goes back in line and resumes its picture stage.
    writeFileSync(join(outbox, t2.jobId, '.done.json'), '{"done": true}');
    const j2 = pty.spawned.at(-1);
    await until(() => j2.lines.includes('/exit\r'));
    j2.exit(0);
    await until(() => existsSync(join(outbox, t2.jobId, 'finished.json')));
    clock.t += RESET_MARGIN_MS + 1000;
    const before = pty.spawned.length;
    assert.equal(await ctl.wakeWaiting(), 1);
    await until(() => pty.spawned.length === before + 1);
    assert.equal(ctl.stage, 'pictures');
    const again = pty.spawned.at(-1);
    assert.match(again.lines[0], /make-pictures\.ps1/);
    // The script skips pic-1 and makes pic-2; then the same session places both.
    writeFileSync(join(dir, DIR, MADE, 'pic-2.png'), png(1254, 1254));
    writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ schema: 'shull.picture-results/1', stopped: null, limit: null, pictures: [] }));
    again.exit(0);
    await until(() => pty.spawned.length === before + 2);
    assert.equal(ctl.stage, 'place');
    const place = pty.spawned.at(-1);
    assert.match(place.lines[0], /--resume/);
    writeFileSync(join(dir, DIR, FILES.review), JSON.stringify({ placed: ['pic-1.png', 'pic-2.png'], rejected: [], missing: [] }));
    writeFileSync(join(dir, '.done.json'), '{"done": true}');
    await until(() => place.lines.includes('/exit\r'));
    place.exit(0);
    await until(() => existsSync(join(dir, 'finished.json')));
    assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'completed');
    assert.equal(ctl.picturesOf(t.jobId).placed, 2);
  } finally { ctl.dispose(); }
});

test('with no reset time it waits for Make the rest now; Finish without them places what was made', async () => {
  const env = setupClock();
  const { pty, ctl, clock } = env;
  try {
    const t = deckTicket();
    const { dir, pics } = await toPictureStage(env, t, 3);
    mkdirSync(join(dir, DIR, MADE), { recursive: true });
    writeFileSync(join(dir, DIR, MADE, 'pic-1.png'), png(1254, 1254));
    writeFileSync(join(dir, DIR, FILES.results), limitResults('usage limit reached', new Date(clock.t).toISOString()));
    pics.exit(2);
    await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
    assert.equal(ctl.picturesOf(t.jobId).resetAt, null);
    clock.t += 30 * 86400000;
    assert.equal(await ctl.wakeWaiting(), 0, 'never by itself without a reset time');
    const before = pty.spawned.length;
    assert.deepEqual(await ctl.finishPictures(t.jobId), { placed: 1, paused: false });
    await until(() => pty.spawned.length === before + 1);
    assert.equal(ctl.stage, 'place');
    assert.match(pty.spawned.at(-1).lines[0], /--resume/);
    const md = readFileSync(join(dir, DIR, FILES.place), 'utf8');
    assert.match(md, /`pic-1\.png`/);
    assert.match(md, /`pic-2\.png`: not made/);
    assert.match(md, /You finished it before your ChatGPT limit reset/);
    pty.spawned.at(-1).exit(1);
    await until(() => ctl.running === null);
  } finally { ctl.dispose(); }
});

test('Make the rest now on a waiting job runs the picture stage again; repeated limits with nothing new stop going on by themselves', async () => {
  const env = setupClock();
  const { pty, ctl, clock } = env;
  try {
    const t = deckTicket();
    let { dir, pics } = await toPictureStage(env, t, 2);
    for (let i = 1; i <= MAX_AUTO_WAITS + 1; i++) {
      writeFileSync(join(dir, DIR, FILES.results), limitResults('Try again in 1 hour.', new Date(clock.t).toISOString()));
      pics.exit(2);
      await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
      assert.equal(ctl.picturesOf(t.jobId).waits, i);
      if (i <= MAX_AUTO_WAITS) assert.ok(ctl.picturesOf(t.jobId).resetAt, `wait ${i} has a reset time`);
      else assert.equal(ctl.picturesOf(t.jobId).resetAt, null, 'it stops going on by itself and waits for Matt');
      if (i > MAX_AUTO_WAITS) break;
      const before = pty.spawned.length;
      await ctl.resume(t.jobId);
      await until(() => pty.spawned.length === before + 1);
      assert.match(pty.spawned.at(-1).lines[0], /make-pictures\.ps1/, 'it makes pictures again, never rebuilds');
      pics = pty.spawned.at(-1);
    }
    await ctl.refresh();
    assert.equal(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === t.jobId)).key, 'waiting-pictures');
  } finally { ctl.dispose(); }
});

test('Cancel the rest stops a unit waiting for pictures even after the reset', async () => {
  const env = setupClock();
  const { ctl, clock } = env;
  try {
    const t = deckTicket();
    const { dir, pics } = await toPictureStage(env, t);
    ctl.queue.units = { unit: { jobs: [t.jobId] } };
    writeFileSync(join(dir, DIR, FILES.results), limitResults('Try again in 1 hour.', new Date(clock.t).toISOString()));
    pics.exit(2);
    await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
    assert.equal(await ctl.cancelRun('unit'), 1);
    assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'cancelled');
    clock.t += 7200000;
    assert.equal(await ctl.wakeWaiting(), 0);
    assert.equal(await ctl.cancelRun('unit'), 0);
  } finally { ctl.dispose(); }
});

test('a finished job with no picture made yet is handed on as built', async () => {
  const env = setupClock();
  const { outbox, ctl, clock } = env;
  try {
    const t = deckTicket();
    const { dir, pics } = await toPictureStage(env, t, 2);
    writeFileSync(join(dir, DIR, FILES.results), limitResults('Try again in 1 hour.', new Date(clock.t).toISOString()));
    pics.exit(2);
    await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
    assert.deepEqual(await ctl.finishPictures(t.jobId), { placed: 0 });
    await until(() => existsSync(join(outbox, t.jobId, 'finished.json')));
    assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'completed');
    assert.equal(ctl.picturesOf(t.jobId).stage, 'skipped');
  } finally { ctl.dispose(); }
});

test('a picture Codex tried and didn\'t make before the limit is skipped after the reset, never tried again', async () => {
  const env = setupClock();
  const { pty, ctl, clock } = env;
  try {
    const t = deckTicket();
    const { dir, pics } = await toPictureStage(env, t, 3);
    // pic-1 was tried and not made; pic-2 hit the limit; pic-3 was never reached.
    writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ schema: 'shull.picture-results/1', stopped: 'limit', limit: { text: 'Try again in 1 hour.', at: new Date(clock.t).toISOString() },
      pictures: [{ file: 'pic-1.png', outcome: 'not-made' }, { file: 'pic-2.png', outcome: 'not-made' }] }));
    pics.exit(2);
    await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
    assert.deepEqual(ctl.picturesOf(t.jobId).gaveUp, ['pic-1.png']);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, DIR, FILES.plan), 'utf8')).skip, ['pic-1.png']);
    assert.match(pictureScript(), /\$skip -contains \$p\.file/);
    const before = pty.spawned.length;
    await ctl.resume(t.jobId);
    await until(() => pty.spawned.length === before + 1);
    pty.spawned.at(-1).exit(1);
    await until(() => ctl.running === null);
  } finally { ctl.dispose(); }
});

test('review fixes: a cancelled or stopped waiting job never comes back, and one whose folder is gone stops waiting', async () => {
  for (const how of ['cancel-in-line', 'stop', 'gone']) {
    const env = setupClock();
    const { outbox, pty, ctl, clock } = env;
    try {
      const t = deckTicket();
      const { dir, pics } = await toPictureStage(env, t, 2);
      writeFileSync(join(dir, DIR, FILES.results), limitResults('Try again in 1 hour.', new Date(clock.t).toISOString()));
      pics.exit(2);
      await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
      await ctl.refresh();
      if (how === 'cancel-in-line') {
        // Woken while the Queue is paused, so it sits in line; then Matt cancels it.
        await ctl.setPaused(true);
        clock.t += 3600000 + 3 * 60000;
        assert.equal(await ctl.wakeWaiting(), 1);
        await ctl.cancel(t.jobId);
        assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'cancelled');
        await ctl.setPaused(false);
      } else if (how === 'stop') {
        assert.equal(jobActions(ctl.statusOf(ctl.jobs.find((j) => j.ticket.jobId === t.jobId)).key).stop, true);
        await ctl.stop(t.jobId);
        assert.equal(JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8')).outcome, 'cancelled');
      } else {
        rmSync(dir, { recursive: true, force: true });
        await ctl.refresh();
      }
      if (how !== 'gone') assert.notEqual(ctl.picturesOf(t.jobId)?.stage, 'waiting', how);
      const before = pty.spawned.length;
      clock.t += 6 * 3600000;
      assert.equal(await ctl.wakeWaiting(), 0, `${how}: the wake leaves it alone`);
      assert.equal(pty.spawned.length, before);
      assert.equal(ctl.running, null);
    } finally { ctl.dispose(); }
  }
});

test('review fixes: a resumed wait sets the old results aside, and a picture made but failing the checks causes no wait', async () => {
  const env = setupClock();
  const { pty, ctl, clock } = env;
  try {
    const t = deckTicket();
    const { dir, pics } = await toPictureStage(env, t, 2);
    writeFileSync(join(dir, DIR, FILES.results), limitResults('Try again in 1 hour.', new Date(clock.t).toISOString()));
    pics.exit(2);
    await until(() => ctl.picturesOf(t.jobId)?.stage === 'waiting' && ctl.running === null);
    const before = pty.spawned.length;
    await ctl.resume(t.jobId);
    await until(() => pty.spawned.length === before + 1);
    assert.equal(existsSync(join(dir, DIR, FILES.results)), false, 'the last results are set aside, not deleted');
    assert.ok(readdirSync(join(dir, DIR)).some((f) => f.startsWith('.results-attempt-')));
    // This run: pic-1 made but too small (it fails the checks), pic-2 made, then the limit. Nothing is left that
    // Codex would make, so the job goes on to place pic-2 instead of waiting.
    mkdirSync(join(dir, DIR, MADE), { recursive: true });
    writeFileSync(join(dir, DIR, MADE, 'pic-1.png'), png(40, 40));
    writeFileSync(join(dir, DIR, MADE, 'pic-2.png'), png(1254, 1254));
    writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ schema: 'shull.picture-results/1', stopped: 'limit', limit: { text: 'Try again in 1 hour.', at: new Date(clock.t).toISOString() }, pictures: [{ file: 'pic-1.png', outcome: 'made' }, { file: 'pic-2.png', outcome: 'made' }] }));
    const n = pty.spawned.length;
    pty.spawned.at(-1).exit(2);
    await until(() => pty.spawned.length === n + 1);
    assert.equal(ctl.picturesOf(t.jobId).stage, 'place');
    assert.match(ctl.picturesOf(t.jobId).stopped, /no picture was left that it could make/);
    pty.spawned.at(-1).exit(1);
    await until(() => ctl.running === null);
  } finally { ctl.dispose(); }
});

test('a printed style (print: greyscale, SHULL-CHG-0195) turns its pictures to greyscale; slides never do', () => {
  const st = checkStyles({ ...STYLES, styles: { ...STYLES.styles, line: { ...STYLES.styles.line, print: 'greyscale' }, studio: { ...STYLES.styles.studio, print: 'greyscale' } } }).styles;
  assert.equal(st.line.greyscale, true);
  assert.equal(st.photo.greyscale, false, 'no marker, no conversion');
  assert.equal(st.studio.greyscale, false, 'the Studio deck look keeps its colour');
  assert.equal(pickedStyle({}, 'line', st).greyscale, true);
  const take = checkRequest(request(1), 9).take;
  assert.equal(planFile({ jobId: 'J', style: 's.', take, cap: 9, greyscale: true }).greyscale, true);
  assert.ok(!('greyscale' in planFile({ jobId: 'J', style: 's.', take, cap: 9 })), 'an older plan is unchanged');
  const s = pictureScript();
  assert.match(s, /if \(\$ok -and \$plan\.greyscale -eq \$true\) \{ \$grey = Convert-ToGrey \$target \$p\.file \}/);
  assert.match(s, /\$k = 255\.0 \/ 235\.0/, 'near-white becomes pure white');
  assert.match(s, /0\.299 \* \$k[\s\S]*0\.587 \* \$k[\s\S]*0\.114 \* \$k/, 'true luminance');
  assert.match(s, /\$g\.Clear\(\[System\.Drawing\.Color\]::White\)/, 'transparency is flattened onto white');
  assert.match(s, /Join-Path \$here 'originals'/, 'the colour picture is kept');
  assert.ok(s.indexOf("Join-Path $here '.grey.tmp.png'") > 0 && !/Join-Path \$made '\.grey/.test(s), 'the working file never sits in made/');
  assert.match(s, /greyscale = \$grey \}\)/);
  const t = placePrompt({ jobFolder: '/o/J', checked: [{ file: 'a.png', shape: '4:3', where: 'Step 3', subject: 'A funnel.' }], missing: [], doc: { name: 'Simple line drawing', greyscale: true } });
  assert.match(t, /turned each picture to greyscale/);
  assert.match(t, /\/o\/J\/pictures\/originals` never go in the document/);
  assert.doesNotMatch(placePrompt({ jobFolder: '/o/J', checked: [], missing: [], doc: { name: 'Simple line drawing' } }), /greyscale as soon/);
});


test('Codex document jobs return to Codex for picture placement, with a fresh completion check', async () => {
  const { root, outbox, pty, ctl, sys } = setupStages();
  const exec = sys.exec;
  sys.exec = (cmd, opts) => cmd.includes('check_factory_template') ? Promise.resolve({ code: 0, stdout: 'Template check passed' }) : exec(cmd, opts);
  const t = deckTicket(), dir = join(outbox, t.jobId);
  writeFileSync(join(root, 'ww', 'AGENTS.md'), 'codex-document-v1 factory-template-v1');
  await ctl.submit(t, 'Prompt', { provider: 'codex', pictures: { cap: 1 } });
  const build = pty.spawned[0];
  assert.match(build.lines[0], /cfCodex/);
  for (const o of t.resources.flatMap(r => r.outputs)) writeFileSync(join(dir, o.expectedName), 'file');
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, FILES.request), JSON.stringify(request(1)));
  writeFileSync(join(dir, '.done.json'), '{"done":true}');
  await until(() => build.lines.includes('/exit\r'));
  build.exit(0);
  await until(() => pty.spawned.length === 2);
  mkdirSync(join(dir, DIR, MADE), { recursive: true });
  writeFileSync(join(dir, DIR, MADE, 'pic-1.png'), png(1254, 1254));
  writeFileSync(join(dir, DIR, FILES.results), JSON.stringify({ pictures: [] }));
  pty.spawned[1].exit(0);
  await until(() => pty.spawned.length === 3);
  const place = pty.spawned[2];
  assert.match(place.lines[0], /cfCodex.*place\.md/);
  assert.doesNotMatch(place.lines[0], /--resume/);
  assert.equal(existsSync(join(dir, '.done.json')), false);
  writeFileSync(join(dir, '.done.json'), '{"done":true}');
  await until(() => place.lines.includes('/exit\r'));
  place.exit(0);
  await until(() => !ctl.running);
  assert.equal(ctl.picturesOf(t.jobId).stage, 'done');
  ctl.dispose();
});
