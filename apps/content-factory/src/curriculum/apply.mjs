/* Applying a board change safely (plan §11, playbook E1; WorkWork governance/CHANGE_CONTROL.md §1a).
 *
 * Content Factory never writes to WorkWork's courses/. Apply makes a change folder on this computer and
 * runs Claude Code in the WorkWork clone, where WorkWork's own Secretary writes one PENDING change record
 * (§1a step 1). Matt then approves or rejects that record here, in their own words; a second run records
 * the decision and, when approved, the Secretary implements and verifies it (§1a steps 2–4). File
 * Butler follows the changed codes on its own, as a preview Matt approves (§1a step 5).
 *
 * The prompts point to WorkWork's rules and never restate them. Each run ends by writing one small
 * result file in the change folder, which is how the board knows what happened. Nothing here deletes. */
import { recordParts } from './board.mjs';
import { knockOnText } from './knockon.mjs';
import { settingsPath } from '../core/settings.mjs';
import { newJobId } from '../content/ticket.mjs';
import { APP } from '../core/name.mjs';

export const CHANGE_SCHEMA = 'shull.curriculum-change/1';
export const CHANGE_FILES = { change: 'change.json', proposed: 'DECISIONS.proposed.md', prompt: 'record-prompt.md', record: 'record.json', decide: 'decision-prompt.md', decision: 'decision.json' };
const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Where change folders live: beside the settings, never in the outbox (File Butler watches that). */
export const changesDir = (sys) => sys.join(sys.dirname(settingsPath(sys)), 'Curriculum changes');

/** SHA-256 of text with its line endings made LF, as hex. Git can check DECISIONS.md out either way. */
export async function textSha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text).replace(/\r\n?/g, '\n')));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function writeAtomic(sys, dir, name, text) {
  const tmp = sys.join(dir, `.${name}.${Date.now().toString(36)}.tmp`);
  await sys.writeText(tmp, text);
  await sys.rename(tmp, sys.join(dir, name));
}
const readJson = async (sys, p) => { try { return JSON.parse((await sys.readText(p)).replace(/^﻿/, '')); } catch { return null; } };

/**
 * The change as the folder records it: what Matt saw on the board, exactly.
 * @param {object} o {course, commit, oldText, proposal, hunks, knock, edits, policy, now, libraryKnown, plannerKnown}
 */
export async function changeRecord({ id = newJobId(), course, commit, oldText, proposal, hunks, knock, edits, policy, now = new Date(), libraryKnown = true, plannerKnown = true }) {
  if (!hunks.length) throw new Error('The board has no changes to apply.');
  return {
    schema: CHANGE_SCHEMA, kind: 'curriculum-change', id, course,
    createdAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    workwork: { commit, file: `courses/${course}/DECISIONS.md`, sha256: await textSha256(oldText) },
    proposedSha256: await textSha256(proposal.text),
    policy, edits,
    hunks: recordParts(hunks),
    codes: Object.fromEntries([...proposal.codes].filter(([a, b]) => a !== b)),
    units: Object.fromEntries([...proposal.unitsMoved].filter(([a, b]) => a !== b).map(([a, b]) => [`U${a}`, b == null ? null : `U${b}`])),
    knockOn: knock,
    knockOnText: knockOnText(knock, { libraryKnown, plannerKnown }),
  };
}

/** The Current Rule / Proposed Rule lines, as Markdown the record can carry verbatim. */
export function hunksText(change) {
  return change.hunks.map((h) => [
    `Lines from ${h.at} of ${change.workwork.file}:`, '', 'Current:', '```', ...h.current, '```', '', 'Proposed:', '```', ...h.proposed, '```',
  ].join('\n')).join('\n\n');
}

const say = (s) => JSON.stringify(s);

/** The prompt for §1a step 1: the Secretary writes the record. */
export function recordPrompt(change, dir) {
  return `# Curriculum change from Content Factory: write the change record

Matt changed the ${change.course} curriculum on Content Factory's board and pressed **Apply**. This run writes
the change record for it, and nothing else. Act as the Secretary (\`.claude/agents/secretary.md\`) and follow
\`governance/CHANGE_CONTROL.md\` §1a step 1, with §2 for the ID. Read both before you start; this prompt
doesn't restate them.

The change folder is \`${dir}\`. It holds:
- \`${CHANGE_FILES.change}\`: the change. \`hunks\` are the exact lines Matt saw replaced (Current Rule) and the
  exact new lines (Proposed Rule); \`knockOnText\` is the knock-on report; \`codes\` and \`units\` are the codes
  that change, old to new.
- \`${CHANGE_FILES.proposed}\`: the whole file as it would read after the change.

Steps:
1. \`git fetch origin main\`. The clone must be on \`main\`, with nothing uncommitted, and able to fast-forward
   to \`origin/main\`. Fast-forward it. If any of that isn't true, stop.
2. \`${change.workwork.file}\` must be the file Matt edited: the SHA-256 of its text with line endings made
   LF must be \`${change.workwork.sha256}\` (it was read at commit ${change.workwork.commit}). If it differs,
   the board is out of date: stop, and allocate nothing.
3. Write ONE change record, Status PENDING, as §1a step 1 says. Source: User (Content Factory's curriculum
   editor, ${change.createdAt}). Course: ${change.course}. Current Rule and Proposed Rule: exactly the lines in
   \`hunks\`, with the line numbers. The knock-on report: \`knockOnText\`, verbatim. Do not touch \`courses/\`.
4. Allocate the Change ID as §2 says, commit, and push to \`origin/main\`. A record that isn't pushed isn't
   allocated.
5. Last, write \`${CHANGE_FILES.record}\` in the change folder, as one JSON object:
   - done: \`{"ok": true, "changeId": "SHULL-CHG-NNNN", "path": "governance/proposals/…", "commit": "<sha>"}\`
   - stopped: \`{"ok": false, "problem": "<what stopped it, in one plain sentence>"}\`
   Then say in one line what happened.
`;
}

/** The prompt for §1a steps 2–4: Matt's decision is recorded and, if approved, implemented and verified. */
export function decisionPrompt(change, dir, { changeId, path, approve, words, at }) {
  return `# Curriculum change from Content Factory: Matt's decision on ${changeId}

Matt ${approve ? 'approved' : 'rejected'} ${changeId} in Content Factory (\`governance/CHANGE_CONTROL.md\` §1a step 2).
Matt's words, typed in Content Factory on ${at}, verbatim: ${say(words)}

The change folder is \`${dir}\` (\`${CHANGE_FILES.change}\` and \`${CHANGE_FILES.proposed}\`, as before).

Steps:
1. \`git fetch origin main\`; the clone must be on \`main\`, clean, and fast-forward to \`origin/main\`. If not, stop.
2. Open \`${path}\`. Its Status must be PENDING, and its Proposed Rule must be the lines in
   \`${CHANGE_FILES.change}\` \`hunks\`. If not, stop and change nothing.
3. Record the decision under the recording path in §4 (its item 2 says what that commit may touch), with
   Matt's words above, verbatim, and the date. Push.
${approve ? `4. As the Secretary, implement it as §1a step 3 says: \`${change.workwork.file}\` gets exactly the Proposed Rule
   lines (its curriculum map and short-titles rows must then read as in \`${CHANGE_FILES.proposed}\`), plus the dated
   decision-log entry Path A requires. Commit with the Change ID, push, and fill in Implemented By.
5. Verify as §1a step 4 says, run the repository's checks (\`npm test\`), and record Verified. Push.
6. Last, write \`${CHANGE_FILES.decision}\` in the change folder, as one JSON object:
   \`{"ok": true, "changeId": "${changeId}", "decision": "approved", "implementedBy": "<sha>", "verified": "<one line>"}\`,
   or \`{"ok": false, "changeId": "${changeId}", "problem": "<what stopped it>"}\`. Then say in one line what happened.`
    : `4. Nothing is implemented. Last, write \`${CHANGE_FILES.decision}\` in the change folder, as one JSON object:
   \`{"ok": true, "changeId": "${changeId}", "decision": "rejected"}\`, or \`{"ok": false, "changeId": "${changeId}", "problem": "<what stopped it>"}\`.
   Then say in one line what happened.`}
`;
}

/** Make the change folder for Apply. Refuses an id that exists, so nothing is written twice. */
export async function createChange(sys, base, change, proposedText) {
  if (!ID.test(change.id)) throw new Error(`Not a change id: ${change.id}`);
  const dir = sys.join(base, change.id);
  if (await sys.exists(dir)) throw new Error(`A change folder ${change.id} already exists.`);
  await sys.mkdir(dir);
  await writeAtomic(sys, dir, CHANGE_FILES.change, `${JSON.stringify(change, null, 2)}\n`);
  await writeAtomic(sys, dir, CHANGE_FILES.proposed, proposedText.replace(/\r\n?/g, '\n'));
  await writeAtomic(sys, dir, CHANGE_FILES.prompt, recordPrompt(change, dir));
  return dir;
}

/** Write the decision prompt (approve or reject), replacing an earlier decision attempt's result. */
export async function writeDecision(sys, dir, change, o) {
  if (!o.words?.trim()) throw new Error('Type your decision in your own words first.');
  const old = sys.join(dir, CHANGE_FILES.decision);
  if (await sys.exists(old)) await sys.rename(old, sys.join(dir, `.decision-${Date.now().toString(36)}.json`));
  await writeAtomic(sys, dir, CHANGE_FILES.decide, decisionPrompt(change, dir, o));
  return sys.join(dir, CHANGE_FILES.decide);
}

/** Before running the record step again, set its old result aside (kept, as a dot-file). */
export async function setAsideRecord(sys, dir) {
  const p = sys.join(dir, CHANGE_FILES.record);
  if (await sys.exists(p)) await sys.rename(p, sys.join(dir, `.record-${Date.now().toString(36)}.json`));
}

const CHG = /^SHULL-CHG-\d{4,}$/;

/** Everything a change folder says, and where the change stands. */
export async function readChange(sys, dir) {
  const change = await readJson(sys, sys.join(dir, CHANGE_FILES.change));
  if (!change || change.schema !== CHANGE_SCHEMA) return null;
  let record = await readJson(sys, sys.join(dir, CHANGE_FILES.record));
  if (record && record.ok && (!CHG.test(record.changeId ?? '') || !/^governance\/proposals\/[^/\\]+\.md$/.test(record.path ?? ''))) record = { ok: false, problem: `The record step wrote an answer ${APP} can't read.` };
  let decision = await readJson(sys, sys.join(dir, CHANGE_FILES.decision));
  if (decision && record?.ok && decision.changeId !== record.changeId) decision = null;
  return { dir, change, record, decision, stage: stageOf({ record, decision }) };
}

/**
 * Where a change stands: 'recording' (Apply pressed, no record yet), 'record-failed', 'pending' (the record
 * exists; Matt decides), 'decision-failed', 'rejected', 'implemented'.
 */
export function stageOf({ record, decision }) {
  if (!record) return 'recording';
  if (!record.ok) return 'record-failed';
  if (!decision) return 'pending';
  if (!decision.ok) return 'decision-failed';
  return decision.decision === 'approved' ? 'implemented' : 'rejected';
}

export const STAGE_LABEL = {
  recording: 'Writing the change record',
  'record-failed': "The record wasn't written",
  pending: 'Waiting for your decision',
  'decision-failed': "Your decision wasn't recorded",
  rejected: 'Rejected',
  implemented: 'Applied to WorkWork',
};

/** Change folders, newest first. */
export async function listChanges(sys, base) {
  let names = [];
  try { names = await sys.readdir(base); } catch { return []; }
  const out = [];
  for (const n of names.filter((x) => ID.test(x)).sort().reverse()) {
    const c = await readChange(sys, sys.join(base, n));
    if (c) out.push(c);
  }
  return out;
}

/** The record's Status, read from the clone (the record is the authority, not Content Factory). */
export async function recordStatus(sys, workworkDir, path) {
  if (!/^governance\/proposals\/[^/\\]+\.md$/.test(path ?? '')) return null;
  const text = await sys.readText(sys.join(workworkDir, ...path.split('/'))).catch(() => null);
  if (text == null) return null;
  const m = text.match(/^\|\s*\*\*Status\*\*\s*\|\s*\**([A-Z]+)/m) ?? text.match(/^Status:\s*\**([A-Z]+)/m);
  return m ? m[1] : 'UNKNOWN';
}

/** Is it safe to run Claude Code on the clone for a change now? */
export function canRun({ jobRunning, changeRunning, localChanges }) {
  if (changeRunning) return { can: false, why: 'A curriculum change is already running.' };
  if (jobRunning) return { can: false, why: 'A job is running on WorkWork. Apply once it finishes.' };
  if (localChanges) return { can: false, why: 'Your WorkWork folder has changes that aren\'t committed. Sort those out first, so the change record starts clean.' };
  return { can: true, why: null };
}
