import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate, secondsPerFile, filesDone, minutes, clock, GUESS_SECONDS_PER_FILE } from '../src/run/progress.mjs';

const ticket = { jobId: 'J', resources: [{ outputs: [{ expectedName: 'a.pdf' }, { expectedName: 'b.pdf' }] }] };

test('the estimate rises with time but never reaches 100%, and says it is an estimate', () => {
  const none = estimate({ elapsed: 0, files: 2, done: 0, perFile: null });
  assert.equal(none.percent, 0);
  assert.equal(none.basis, 'guess');
  assert.match(none.note, /about 10 minutes left \(estimate\)/);
  const mid = estimate({ elapsed: 300, files: 2, done: 0, perFile: null });
  assert.ok(mid.percent > 10 && mid.percent < 60);
  const late = estimate({ elapsed: 10 * 3600, files: 2, done: 0, perFile: null });
  assert.ok(late.percent <= 97);
  assert.equal(late.note, 'Taking longer than usual');
  assert.equal(late.left, null);
});

test('written files are real progress and override the clock', () => {
  const one = estimate({ elapsed: 120, files: 2, done: 1, perFile: 200 });
  assert.ok(one.percent >= 50, `one of two files is at least half way (${one.percent})`);
  assert.equal(one.stage, 'Building', 'a first file means it is past planning; the line below the bar has the count');
  assert.ok(one.left >= 30 && one.left <= 130, 'what is left follows how long the first file took');
  const both = estimate({ elapsed: 400, files: 2, done: 2, perFile: 200 });
  assert.equal(both.percent, 95, 'the last 5% waits for the run to really end');
  assert.equal(both.stage, 'Checking and finishing');
});

test('history comes from this computer\'s finished runs: the median seconds per file, recent first', () => {
  const t = (s) => new Date(Date.UTC(2026, 11, 5, 10, 0, 0) + s * 1000).toISOString();
  const runs = {
    a: { outcome: 'completed', startedAt: t(0), endedAt: t(600), files: 2 }, // 300 per file
    b: { outcome: 'completed', startedAt: t(1000), endedAt: t(1400), files: 2 }, // 200
    c: { outcome: 'cancelled', startedAt: t(2000), endedAt: t(2005), files: 2 }, // ignored
    d: { outcome: 'completed', startedAt: t(3000), endedAt: t(3010), files: 2 }, // too short to count
    e: { startedAt: t(4000) },
  };
  assert.equal(secondsPerFile(runs, []), 250);
  assert.equal(secondsPerFile({}, []), null);
  const est = estimate({ elapsed: 0, files: 4, done: 0, perFile: 250 });
  assert.equal(est.basis, 'history');
  assert.match(est.note, /about 17 minutes/);
  assert.equal(GUESS_SECONDS_PER_FILE, 300);
});

test('counting files, and the clock', () => {
  const ls = (names) => names.map((name) => ({ name, isFile: true }));
  assert.equal(filesDone(ticket, ls(['job.json', 'a.pdf'])), 1);
  assert.equal(filesDone(ticket, [{ name: 'a.pdf', isFile: false }, ...ls(['b.pdf'])]), 1);
  assert.equal(filesDone(ticket, ['job.json', 'b.pdf']), 1, 'plain names work too');
  assert.equal(minutes(20), 'under a minute');
  assert.equal(minutes(60), '1 minute');
  assert.equal(clock(664), '11m 04s');
  assert.equal(clock(3725), '1h 2m');
});
