import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobPhase, jobStages, submitButton, segments, dial } from '../src/core/ui.mjs';
import { viewCounts } from '../src/planner/plannerview.mjs';

test('job statuses map to the six submission phases, from real states only', () => {
  assert.equal(jobPhase('queued').phase, 'queued');
  assert.equal(jobPhase('generating').phase, 'processing');
  assert.equal(jobPhase('generated').phase, 'validating');
  assert.equal(jobPhase('needs-review').phase, 'completed');
  assert.equal(jobPhase('filed').phase, 'completed');
  for (const k of ['failed', 'mismatch', 'rejected', 'filing-failed', 'interrupted']) assert.equal(jobPhase(k).phase, 'failed');
});

test('the job pipeline marks done, current and failed stages in order', () => {
  assert.deepEqual(jobStages('generating').map((s) => s.state), ['done', 'now', '', '', '']);
  assert.deepEqual(jobStages('filed').map((s) => s.state), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(jobStages('mismatch')[2].state, 'fail');
});

test('the submission button: busy has no action and an indeterminate bar; failed shows the reason and a retry', () => {
  const busy = submitButton({ phase: 'processing', label: 'Generating', act: 'generate' });
  assert.match(busy, /aria-busy="true"/); assert.match(busy, /submit-ind/); assert.match(busy, /data-act=""/);
  assert.doesNotMatch(busy, /%/, 'no percentage for work that can\'t be measured');
  const bad = submitButton({ phase: 'failed', label: "Couldn't generate", act: 'generate', reason: 'WorkWork is busy.', retryAct: 'generate' });
  assert.match(bad, /role="alert"/); assert.match(bad, /WorkWork is busy\./); assert.match(bad, /Try again/);
});

test('segments and the dial count what they are given', () => {
  assert.match(segments(['on', 'part', ''], 'Files'), /Files: 1 of 3/);
  assert.match(dial(2, 8, 'Physics'), /2 of 8/);
});

test('the view switch counts lessons in the day, week and month', () => {
  const lessons = [{ date: '2026-12-07' }, { date: '2026-12-08' }, { date: '2026-12-21' }, { date: '2026-12-07', removed: true }, { date: null }];
  assert.deepEqual(viewCounts(lessons, '2026-12-07'), { day: 1, week: 2, month: 3 });
});
