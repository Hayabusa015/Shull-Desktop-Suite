/* Applying a board change (playbook E1, WorkWork CHANGE_CONTROL §1a): the change folder, the prompts that
 * point the Secretary at WorkWork's rules, and reading back where a change stands. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeRecord, createChange, readChange, listChanges, writeDecision, setAsideRecord, recordStatus, stageOf, canRun, textSha256, changesDir, recordPrompt, decisionPrompt, hunksText, CHANGE_FILES } from '../src/curriculum/apply.mjs';
import { nodeSys } from './helpers.mjs';

const proposal = { text: 'new\ntext\n', codes: new Map([['3.5', '4.2'], ['3.1', '3.1']]), unitsMoved: new Map([[3, 3], [7, 8]]) };
const hunks = [{ at: 12, lines: [{ kind: ' ', text: 'a' }, { kind: '-', text: 'old' }, { kind: '+', text: 'new' }] }];
const knock = { policy: 'retire', codeChanges: [{ from: '3.5', to: '4.2', title: 'Friction' }], removed: [], added: [], renamed: [], unitChanges: [], unitsRemoved: [], unitsAdded: [], unitsRenamed: [], documents: [], plans: [], staleLines: [], warnings: [] };
const ID = '01JF0000000000000000000000';

const make = (over = {}) => changeRecord({ id: ID, course: 'physics', commit: 'a'.repeat(40), oldText: 'old\r\ntext\r\n', proposal, hunks, knock, edits: [{ op: 'move-section', key: 's3.5', to: 'u4', index: 1 }], policy: 'retire', now: new Date('2026-12-11T20:00:00Z'), ...over });

test('the change records exactly what the board showed', async () => {
  const c = await make();
  assert.equal(c.schema, 'shull.curriculum-change/1');
  assert.deepEqual(c.hunks, [{ at: 12, current: ['a', 'old'], proposed: ['a', 'new'] }]);
  assert.deepEqual(c.codes, { '3.5': '4.2' });
  assert.deepEqual(c.units, { U7: 'U8' });
  // The fingerprint ignores line endings: Git may check the file out either way.
  assert.equal(c.workwork.sha256, await textSha256('old\ntext\n'));
  assert.match(c.knockOnText, /3\.5 → 4\.2 \(Friction\)/);
  await assert.rejects(make({ hunks: [] }), /no changes/);
  assert.match(hunksText(c), /Lines from 12 of courses\/physics\/DECISIONS\.md:[\s\S]*Current:\n```\na\nold\n```[\s\S]*Proposed:\n```\na\nnew\n```/);
});

test('the prompts point to WorkWork\'s rules and say how the run reports back', async () => {
  const c = await make();
  const p = recordPrompt(c, '/x/change');
  assert.match(p, /governance\/CHANGE_CONTROL\.md` §1a step 1/);
  assert.match(p, /\.claude\/agents\/secretary\.md/);
  assert.match(p, new RegExp(c.workwork.sha256));
  assert.match(p, /Do not touch `courses\/`/);
  assert.match(p, /record\.json/);
  const ok = decisionPrompt(c, '/x/change', { changeId: 'SHULL-CHG-0180', path: 'governance/proposals/SHULL-CHG-0180-x.md', approve: true, words: 'Yes, move Friction "now"', at: '2026-12-11' });
  assert.match(ok, /approved SHULL-CHG-0180/);
  assert.match(ok, /"Yes, move Friction \\"now\\""/); // verbatim, quoted safely
  assert.match(ok, /recording path in §4/);
  assert.match(ok, /§1a step 3/);
  assert.match(ok, /npm test/);
  const no = decisionPrompt(c, '/x/change', { changeId: 'SHULL-CHG-0180', path: 'governance/proposals/SHULL-CHG-0180-x.md', approve: false, words: 'No', at: '2026-12-11' });
  assert.match(no, /Nothing is implemented/);
  assert.doesNotMatch(no, /§1a step 3/);
});

test('the change folder: written once, read back, and its stage follows the result files', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cf-chg-'));
  const sys = nodeSys({ home });
  const base = changesDir(sys);
  assert.match(base, /shull-content-factory[/\\]Curriculum changes$/);
  const c = await make();
  const dir = await createChange(sys, base, c, 'new\r\ntext\r\n');
  assert.equal(readFileSync(join(dir, CHANGE_FILES.proposed), 'utf8'), 'new\ntext\n');
  assert.match(readFileSync(join(dir, CHANGE_FILES.prompt), 'utf8'), /write the change record/);
  await assert.rejects(createChange(sys, base, c, 'x'), /already exists/);

  let r = await readChange(sys, dir);
  assert.equal(r.stage, 'recording');
  writeFileSync(join(dir, CHANGE_FILES.record), JSON.stringify({ ok: false, problem: 'DECISIONS.md changed' }));
  assert.equal((await readChange(sys, dir)).stage, 'record-failed');
  await setAsideRecord(sys, dir);
  assert.equal(existsSync(join(dir, CHANGE_FILES.record)), false);
  // A record answer that doesn't look like a change record is not trusted.
  writeFileSync(join(dir, CHANGE_FILES.record), JSON.stringify({ ok: true, changeId: 'CHG-1', path: '../../etc' }));
  assert.equal((await readChange(sys, dir)).stage, 'record-failed');
  writeFileSync(join(dir, CHANGE_FILES.record), JSON.stringify({ ok: true, changeId: 'SHULL-CHG-0180', path: 'governance/proposals/SHULL-CHG-0180-move.md', commit: 'b'.repeat(40) }));
  r = await readChange(sys, dir);
  assert.equal(r.stage, 'pending');

  await assert.rejects(writeDecision(sys, dir, c, { changeId: 'SHULL-CHG-0180', path: r.record.path, approve: true, words: '  ', at: '2026-12-11' }), /own words/);
  await writeDecision(sys, dir, c, { changeId: 'SHULL-CHG-0180', path: r.record.path, approve: true, words: 'Approve', at: '2026-12-11' });
  assert.match(readFileSync(join(dir, CHANGE_FILES.decide), 'utf8'), /"Approve"/);
  writeFileSync(join(dir, CHANGE_FILES.decision), JSON.stringify({ ok: true, changeId: 'SHULL-CHG-0999', decision: 'approved' }));
  assert.equal((await readChange(sys, dir)).stage, 'pending', 'an answer for another record is ignored');
  writeFileSync(join(dir, CHANGE_FILES.decision), JSON.stringify({ ok: true, changeId: 'SHULL-CHG-0180', decision: 'approved', implementedBy: 'c'.repeat(40) }));
  assert.equal((await readChange(sys, dir)).stage, 'implemented');
  // A second decision attempt keeps the first answer, set aside.
  await writeDecision(sys, dir, c, { changeId: 'SHULL-CHG-0180', path: r.record.path, approve: true, words: 'Approve', at: '2026-12-11' });
  assert.equal((await readChange(sys, dir)).stage, 'pending');

  const list = await listChanges(sys, base);
  assert.deepEqual(list.map((x) => x.change.id), [ID]);
  assert.deepEqual(await listChanges(sys, join(home, 'nowhere')), []);
});

test('stages and when a run may start', () => {
  assert.equal(stageOf({ record: null, decision: null }), 'recording');
  assert.equal(stageOf({ record: { ok: true }, decision: { ok: true, decision: 'rejected' } }), 'rejected');
  assert.equal(stageOf({ record: { ok: true }, decision: { ok: false } }), 'decision-failed');
  assert.equal(canRun({}).can, true);
  assert.match(canRun({ jobRunning: true }).why, /job is using Ember/);
  assert.match(canRun({ changeRunning: true }).why, /already running/);
  assert.match(canRun({ localChanges: true }).why, /aren't committed/);
});

test('the record\'s Status is read from the WorkWork clone, the authority', async () => {
  const ww = mkdtempSync(join(tmpdir(), 'cf-ww-'));
  const sys = nodeSys({ home: ww });
  await sys.mkdir(join(ww, 'governance', 'proposals'));
  writeFileSync(join(ww, 'governance/proposals/SHULL-CHG-0180-move.md'), '| Field | Value |\n|---|---|\n| **Status** | **PENDING** |\n');
  assert.equal(await recordStatus(sys, ww, 'governance/proposals/SHULL-CHG-0180-move.md'), 'PENDING');
  writeFileSync(join(ww, 'governance/proposals/SHULL-CHG-0181-x.md'), 'Status:           IMPLEMENTED\n');
  assert.equal(await recordStatus(sys, ww, 'governance/proposals/SHULL-CHG-0181-x.md'), 'IMPLEMENTED');
  assert.equal(await recordStatus(sys, ww, 'governance/proposals/missing.md'), null);
  assert.equal(await recordStatus(sys, ww, '../secret.md'), null);
});
