/* Pictures by Codex (WorkWork SHULL-CHG-0188): the list Claude Code leaves, the cap, the script, the
 * file check, the place prompt, the WorkWork gate, and the three stages of a run in the queue. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  CODEX_CHOICE, checkRequest, cleanCap, cleanPromptText, codexPrompt, planFile, pictureScript, pictureCommandLine,
  imageInfo, checkMade, placePrompt, pictureJobLines, pictureStatus, usageEstimate, wantsPictures, FILES, DIR, MADE,
} from '../src/run/pictures.mjs';
import { checkTemplateList, useTemplates, optionsFor, codexPictures } from '../src/content/templates.mjs';
import { buildPrompt } from '../src/create/job.mjs';
import { createControl } from '../src/run/control.mjs';
import { emptyQueue, claudeCommandLine } from '../src/run/runner.mjs';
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
  assert.match(s, /--ephemeral --skip-git-repo-check --sandbox workspace-write -C \$made --json \$p\.prompt/);
  assert.match(s, /usage limit\|rate limit\|quota/, 'a usage-limit message stops it');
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

test('Create offers Codex pictures only when WorkWork\'s own list allows it, and only on slides', () => {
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
    assert.ok(checkTemplateList(list(['codex'], 'Practice_Set')).problems[0].includes('only on a Slides template'));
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

function setupStages({ platform = 'win32' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cf-stages-'));
  const outbox = join(root, 'outbox'), workwork = join(root, 'ww');
  mkdirSync(workwork, { recursive: true });
  const sys = { ...nodeSys({ home: root }), platform };
  const pty = fakePty();
  const ctl = createControl({ sys, pty, queue: emptyQueue(), where: () => ({ outbox, workwork, claude: 'claude' }), saveQueue: async () => {}, pollMs: 50, quietMs: 0 });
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
  await until(() => existsSync(join(dir, 'finished.json')));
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
