/* The crew panel's reading of Claude Code's own log files: found by session id, each reply counted once,
 * helper agents with their role, task, state and tokens, and nothing breaks when a file is missing or half-written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTranscript, findSessionDir, modelSince, readCrew, settleCrew, endedState, actionLine, roleName, shortCount, shortTime, QUIET_MS } from '../src/run/crew.mjs';
import { writeSession } from './fixtures/crewlog.mjs';
import { nodeSys } from './helpers.mjs';

test('a transcript: each API reply counted once, the last tool call in plain words, a half-written line skipped', () => {
  const home = mkdtempSync(join(tmpdir(), 'cf-crew-'));
  const dir = writeSession(home, 'S1', { start: Date.UTC(2026, 11, 8, 10) });
  appendFileSync(join(dir, 'S1.jsonl'), '{"type":"assistant","timest'); // still being written
  const sys = nodeSys({ home });
  return sys.readText(join(dir, 'S1.jsonl')).then((text) => {
    const t = readTranscript(text);
    assert.equal(t.turns, 2, 'two replies, though each was written as two lines');
    assert.equal(t.written, 1300);
    assert.equal(t.context, 31005);
    assert.equal(t.action, 'Handing work to the Designer');
    assert.equal(t.model, 'claude-opus-9-2', "the model that answered, not Claude Code's own note");
    const at = (ms) => new Date(t.last + ms).toISOString();
    assert.deepEqual([modelSince(t, at(-90000)), modelSince(t, at(1)), modelSince(null, at(0)), modelSince(t, undefined)], ['claude-opus-9-2', '', '', ''], 'only what was said since the run started');
    assert.equal(t.start, Date.UTC(2026, 11, 8, 10));
    assert.equal(t.last, Date.UTC(2026, 11, 8, 10) + 60000);
  });
});

test('the crew: found by session id, helpers with role, task and state, a finished one done, a quiet one waiting', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cf-crew-'));
  const now = Date.UTC(2026, 11, 8, 11);
  const start = now - 30 * 60000;
  writeSession(home, 'other', { folder: '-elsewhere' });
  writeSession(home, 'S2', { start, agents: [
    { id: 'a1', type: 'designer', description: 'Build the practice set', after: 60000, last: 28 * 60000, finished: false },
    { id: 'a2', type: 'auditor', description: 'QA gate', after: 2 * 60000, last: 3 * 60000, finished: false, tool: 'Read' },
    { id: 'a3', type: 'researcher', description: 'Check the physics', after: 30000, last: 90000, finished: true },
  ] });
  const sys = nodeSys({ home });
  const dir = await findSessionDir(sys, 'S2');
  assert.match(dir, /-work-WorkWork$/);
  assert.equal(await findSessionDir(sys, 'nope'), null);
  const crew = await readCrew(sys, dir, 'S2', { running: true, now });
  assert.deepEqual(crew.map((c) => c.role), ['Overseer', 'Researcher', 'Designer', 'Auditor'], 'the main session first, then helpers by start');
  const [main, res, des, aud] = crew;
  assert.equal(main.state, 'waiting', 'quiet for more than two minutes');
  assert.equal(res.state, 'done');
  assert.equal(res.end, res.last);
  assert.equal(des.state, 'working');
  assert.equal(des.end, null);
  assert.equal(des.action, 'Writing P1.2 Practice Set - Acceleration.docx');
  assert.equal(des.written, 5500);
  assert.deepEqual([main.model, des.model], ['claude-opus-9-2', 'claude-sonnet-9-2']);
  assert.equal(aud.state, 'waiting');
  assert.equal(aud.action, 'Reading P1.2 Practice Set - Acceleration.docx');
  const after = await readCrew(sys, dir, 'S2', { running: false, now });
  assert.ok(after.every((c) => c.state === 'done' || c.state === 'stopped'));
  assert.equal(after[0].state, 'done');
});

test('no log folder: nothing found, nothing thrown', async () => {
  const sys = nodeSys({ home: mkdtempSync(join(tmpdir(), 'cf-crew-')) });
  assert.equal(await findSessionDir(sys, 'S'), null);
  const crew = await readCrew(sys, '/no/such', 'S');
  assert.equal(crew.length, 1);
  assert.equal(crew[0].start, null);
});

test('words for the cards', () => {
  assert.equal(actionLine({ name: 'Bash', input: { description: 'Render the PDF' } }), 'Render the PDF');
  assert.equal(actionLine({ name: 'Skill', input: { skill: 'audit-deliverable' } }), 'Using the audit-deliverable skill');
  assert.equal(roleName('textbook-page-designer'), 'Textbook designer');
  assert.equal(roleName('new-kind'), 'New kind');
  assert.equal(shortCount(245400), '245k');
  assert.equal(shortCount(1460000), '1.5M');
  assert.equal(shortTime(35 * 60000 + 57000), '35m 57s');
  assert.equal(shortTime(73 * 60000), '1h 13m');
  assert.ok(QUIET_MS >= 60000);
});

test('a run that has ended: nobody is still working, even on a list read while it was going (Dec 14, the stuck Overseer)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cf-crew-'));
  const now = Date.UTC(2026, 11, 14, 12, 38);
  const start = now - 15 * 60000;
  writeSession(home, 'S3', { start, agents: [
    { id: 'a1', type: 'auditor', description: 'Audit the midterm study guide', after: 6 * 60000, last: 8 * 60000, finished: true },
    { id: 'd1', type: 'designer', description: 'Build the guide', after: 60000, last: 13 * 60000, finished: false } ] });
  const sys = nodeSys({ home });
  const dir = await findSessionDir(sys, 'S3');
  // Read while the run was going, then kept: the Overseer and the Designer show as working.
  const mid = await readCrew(sys, dir, 'S3', { running: true, now: start + 61000 });
  assert.equal(mid[0].state, 'working');
  assert.equal(mid[0].end, null);
  assert.ok(mid.some((a) => a.role === 'Designer' && a.state === 'working'));
  // The same list once the run has ended and the job is filed.
  const after = settleCrew(mid, { running: false, ended: endedState({ finished: { outcome: 'completed' } }) });
  assert.equal(after[0].state, 'done', 'the Overseer shows Done, not "Writing its report"');
  assert.equal(after[0].end, mid[0].last, 'its lane stops at its last log line');
  assert.equal(after.find((a) => a.role === 'Auditor').state, 'done');
  assert.equal(after.find((a) => a.role === 'Designer').state, 'stopped', 'a helper that never said it finished');
  assert.ok(after.every((a) => a.state !== 'working' && a.state !== 'waiting' && a.end != null));
  assert.equal(mid[0].state, 'working', 'the list it was given is left as it was');
  // While the run goes on, the list is shown as read.
  assert.equal(settleCrew(mid, { running: true }), mid);
  assert.equal(settleCrew(null, { running: false }), null);
  // A stopped, cancelled, failed or cut-off run shows its Overseer as Stopped; a fresh read agrees with the settled one.
  // From the run's own outcome: a cancelled run stays Stopped even once File Butler has filed what it made.
  assert.equal(endedState({ finished: { outcome: 'cancelled' }, receipt: { state: 'filed' } }), 'stopped');
  assert.equal(endedState({ finished: { outcome: 'failed' } }), 'stopped');
  assert.equal(endedState({}), 'stopped', 'no finished marker: cut off by a closed window, or back in line');
  assert.equal(endedState(undefined), 'stopped');
  assert.equal(endedState({ finished: { outcome: 'completed' }, receipt: { state: 'filed' } }), 'done');
  // The Overseer follows the job: read as Stopped, then the job is handed on by hand and the run counts as done.
  const handed = settleCrew(settleCrew(mid, { running: false, ended: 'stopped' }), { running: false, ended: 'done' });
  assert.equal(handed[0].state, 'done');
  assert.equal(handed.find((a) => a.role === 'Designer').state, 'stopped');
  const fresh = await readCrew(sys, dir, 'S3', { running: false, now, ended: endedState({}) });
  assert.equal(fresh[0].state, 'stopped');
  assert.deepEqual(settleCrew(mid, { running: false, ended: 'stopped' }).map((a) => a.state), fresh.map((a) => a.state));
});
