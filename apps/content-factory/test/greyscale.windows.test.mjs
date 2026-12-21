/* Content Factory's own picture script, really run by Windows PowerShell (windows.yml), with a stand-in Codex
 * that saves sample pictures. Proves what the printed page gets: true grey, clean white, the colour picture
 * kept, and a picture that can't be converted left as made. Skipped anywhere but Windows. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { planFile, pictureScript, pictureCommandLine, FILES } from '../src/run/pictures.mjs';
import { writePng, readPng } from './png.mjs';

// Bands of colour, left to right, 40 pixels each: [r, g, b, a] and the grey it should print as.
const lum = (r, g, b) => Math.min(255, (0.299 * r + 0.587 * g + 0.114 * b) * 255 / 235);
const BANDS = [
  [[255, 0, 0, 255], lum(255, 0, 0)], [[0, 160, 0, 255], lum(0, 160, 0)], [[0, 0, 255, 255], lum(0, 0, 255)],
  [[0, 0, 0, 255], 0], [[128, 128, 128, 255], lum(128, 128, 128)],
  [[255, 255, 255, 255], 255], [[240, 238, 236, 255], 255], [[200, 30, 30, 0], 255], // near-white, then see-through
];
const BAND = 40, W = BAND * BANDS.length, H = 60;
const sample = () => writePng(W, H, (x) => BANDS[Math.floor(x / BAND)][0]);

test('the sample picture reads back as it was written', () => {
  const p = readPng(sample());
  assert.deepEqual([p.w, p.h], [W, H]);
  BANDS.forEach(([rgba], i) => assert.deepEqual(p.at(i * BAND + 20, 30), rgba));
});

test('Windows turns a printed document\'s pictures to greyscale', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const root = mkdtempSync(join(tmpdir(), "cf Matt's grey "));
  const bin = join(root, 'bin'), src = join(root, 'src');
  mkdirSync(bin); mkdirSync(src);
  writeFileSync(join(src, 'funnel.png'), sample());
  writeFileSync(join(src, 'broken.png'), 'not a picture');
  writeFileSync(join(src, 'beaker.png'), sample());
  // The stand-in: answers what the script asks Codex, and "makes" the next picture in the plan.
  writeFileSync(join(bin, 'codex.cmd'), '@node "%~dp0codex.mjs" %*\r\n');
  writeFileSync(join(bin, 'codex.mjs'), `
    import { copyFileSync, existsSync, readFileSync, appendFileSync } from 'node:fs';
    import { join } from 'node:path';
    const a = process.argv.slice(2);
    if (a[0] === '--version') console.log('codex-cli 0.0.0-test');
    else if (a[0] === 'login') console.log('Logged in using ChatGPT');
    else if (a.includes('--help')) console.log('--ephemeral --sandbox --json --skip-git-repo-check --cd --config');
    else {
      const made = a[a.indexOf('-C') + 1];
      const plan = JSON.parse(readFileSync(join(made, '..', 'plan.json'), 'utf8'));
      const p = plan.pictures.find((x) => !existsSync(join(made, x.file)));
      copyFileSync(join(process.env.CF_TEST_SRC, p.file), join(made, p.file));
      appendFileSync(join(process.env.CF_TEST_SRC, 'calls.log'), p.file + '\\n');
      console.log('{"type":"image_gen"}');
    }
  `);
  const runIn = (name, greyscale) => {
    const dir = join(root, name);
    mkdirSync(dir);
    const take = ['funnel.png', 'broken.png', 'beaker.png'].map((file) => ({ slide: null, kind: 'picture', file, shape: '4:3', subject: 'A funnel.', check: null, where: 'Step 3' }));
    writeFileSync(join(dir, FILES.plan), JSON.stringify(planFile({ jobId: 'J', style: 'A line drawing.', take, cap: 9, greyscale })));
    writeFileSync(join(dir, FILES.script), pictureScript());
    return dir;
  };
  // The very line Content Factory types, in the same PowerShell.
  const go = (dir) => {
    const env = { ...process.env, CF_TEST_SRC: src, CODEX_HOME: join(root, 'codex-home') };
    const path = Object.keys(env).find((k) => k.toLowerCase() === 'path');
    env[path] = `${bin};${env[path]}`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', pictureCommandLine(join(dir, FILES.script))], { env, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    return { said: r.stdout, results: JSON.parse(readFileSync(join(dir, FILES.results), 'utf8').replace(/^\uFEFF/, '')) };
  };

  const dir = runIn('printed', true);
  const { said, results } = go(dir);
  assert.deepEqual(results.pictures.map((p) => [p.file, p.outcome, p.greyscale]), [['funnel.png', 'made', 'done'], ['broken.png', 'made', 'failed'], ['beaker.png', 'made', 'done']], said);
  for (const file of ['funnel.png', 'beaker.png']) {
    const p = readPng(readFileSync(join(dir, 'made', file)));
    assert.deepEqual([p.w, p.h], [W, H], 'the same size');
    BANDS.forEach(([rgba, want], i) => {
      const px = p.at(i * BAND + 20, 30);
      assert.ok(px[0] === px[1] && px[1] === px[2], `${rgba} is grey, not ${px}`);
      assert.ok(Math.abs(px[0] - want) <= 2, `${rgba} prints as ${want.toFixed(0)}, got ${px[0]}`);
      if (want === 255) assert.equal(px[0], 255, `${rgba} prints as clean white`);
      if (px.length === 4) assert.equal(px[3], 255, 'nothing see-through');
    });
    assert.ok(readFileSync(join(dir, 'originals', file)).equals(sample()), 'the colour picture is kept as made');
  }
  assert.equal(readFileSync(join(dir, 'made', 'broken.png'), 'utf8'), 'not a picture', "a picture that can't be converted is left as made");

  // Run again: nothing is asked of Codex or converted a second time.
  const before = readFileSync(join(dir, 'made', 'funnel.png')), calls = readFileSync(join(src, 'calls.log'), 'utf8');
  assert.ok(go(dir).results.pictures.every((p) => p.outcome === 'already-made'));
  assert.ok(readFileSync(join(dir, 'made', 'funnel.png')).equals(before));
  assert.equal(readFileSync(join(src, 'calls.log'), 'utf8'), calls);

  // A deck, or any plan without the mark, keeps its colour.
  const deck = runIn('deck', false);
  go(deck);
  assert.ok(readFileSync(join(deck, 'made', 'funnel.png')).equals(sample()));
  assert.equal(existsSync(join(deck, 'originals')), false);
});
