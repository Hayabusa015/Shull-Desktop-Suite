import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobPhase, jobStages, submitButton, segments, dial, modelSelect } from '../src/core/ui.mjs';
import { MODELS, modelKind, versionName } from '../src/content/catalog.mjs';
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
  assert.deepEqual(jobStages('generating').map((s) => s.state), ['done', 'now', '', '', '', '']);
  assert.deepEqual(jobStages('filed').map((s) => s.state), ['done', 'done', 'done', 'done', 'done', 'done']);
  assert.equal(jobStages('file-requested')[4].label, 'Requested');
  assert.equal(jobStages('filing')[4].state, 'now');
  assert.equal(jobStages('partly-filed')[4].state, 'fail');
  assert.equal(jobStages('mismatch')[2].state, 'fail');
});

test('the submission button: busy has no action and an indeterminate bar; failed shows the reason and a retry', () => {
  const busy = submitButton({ phase: 'processing', label: 'Generating', act: 'generate' });
  assert.match(busy, /aria-busy="true"/); assert.match(busy, /submit-ind/); assert.match(busy, /data-act=""/);
  assert.doesNotMatch(busy, /%/, 'no percentage for work that can\'t be measured');
  const bad = submitButton({ phase: 'failed', label: "Couldn't generate", act: 'generate', reason: 'Ember is busy.', retryAct: 'generate' });
  assert.match(bad, /role="alert"/); assert.match(bad, /Ember is busy\./); assert.match(bad, /Try again/);
});

test('segments and the dial count what they are given', () => {
  assert.match(segments(['on', 'part', ''], 'Files'), /Files: 1 of 3/);
  assert.match(dial(2, 8, 'Physics'), /2 of 8/);
});

test('the view switch counts lessons in the day, week and month', () => {
  const lessons = [{ date: '2026-12-07' }, { date: '2026-12-08' }, { date: '2026-12-21' }, { date: '2026-12-07', removed: true }, { date: null }];
  assert.deepEqual(viewCounts(lessons, '2026-12-07'), { day: 1, week: 2, month: 3 });
});

test('the model picker: every listed model, the current one selected, and a model no longer listed kept by name', () => {
  const html = modelSelect('opus');
  assert.equal((html.match(/<option/g) ?? []).length, MODELS.length);
  assert.match(html, /<option value="opus" selected>Newest Opus<\/option>/);
  assert.match(html, /data-model-pick/);
  const old = modelSelect('claude-opus-8-1', { attrs: 'data-model-for="J1"' });
  assert.match(old, /<option value="claude-opus-8-1" selected>Opus 8\.1<\/option>/, 'an exact version is never called the newest');
  assert.match(old, /data-model-for="J1"/);
  assert.doesNotMatch(old, /data-model-pick/);
});

test('the model list names kinds only: an exact version would stay on an old model for good', () => {
  const ids = MODELS.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of MODELS) { assert.match(m.id, /^[a-z]+$/); assert.ok(m.label); assert.ok(m.note); }
});

test('a model in words, and the kind it is of', () => {
  const words = { 'claude-opus-9-2': 'Opus 9.2', 'claude-sonnet-9-2[1m]': 'Sonnet 9.2', 'claude-haiku-8-5-20990101': 'Haiku 8.5', 'claude-fable-9': 'Fable 9', opus: 'opus', '': '' };
  for (const [id, says] of Object.entries(words)) assert.equal(versionName(id), says);
  const kinds = { 'claude-opus-9-1': 'opus', 'claude-opus-9-1[1m]': 'opus', 'claude-8-5-sonnet-20990101': 'sonnet', 'us.anthropic.claude-haiku-8-5-v1:0': 'haiku', 'sonnet[1m]': 'sonnet', best: 'opus', default: 'opus', opusplan: 'sonnet', '': 'opus', fable: 'fable', 'my-own-model': 'my-own-model' };
  for (const [id, kind] of Object.entries(kinds)) assert.equal(modelKind(id), kind, id);
});
