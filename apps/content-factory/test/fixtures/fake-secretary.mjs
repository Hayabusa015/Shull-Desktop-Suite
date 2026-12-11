#!/usr/bin/env node
/* A stand-in for Claude Code running a curriculum change step (CHANGE_CONTROL §1a) in a throwaway WorkWork
 * copy. The record step writes a PENDING proposal and record.json; the decision step marks it and, when
 * approved, puts DECISIONS.proposed.md in place, then writes decision.json. It waits for /exit, as the real
 * one does. FAKE_SECRETARY_FAIL makes the record step report that DECISIONS.md changed. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
const a = process.argv.slice(2);
const dir = a[a.indexOf('--add-dir') + 1];
const ask = a.at(-1);
const change = JSON.parse(readFileSync(join(dir, 'change.json'), 'utf8'));
const ww = process.cwd();
const rel = 'governance/proposals/SHULL-CHG-9001-board-change.md';
if (/record-prompt\.md/.test(ask)) {
  if (process.env.FAKE_SECRETARY_FAIL) writeFileSync(join(dir, 'record.json'), JSON.stringify({ ok: false, problem: 'DECISIONS.md changed since the board read it.' }));
  else {
    mkdirSync(join(ww, 'governance', 'proposals'), { recursive: true });
    writeFileSync(join(ww, rel), `# SHULL-CHG-9001\n\n| Field | Value |\n|---|---|\n| **Status** | **PENDING** |\n\n${change.knockOnText}\n`);
    writeFileSync(join(dir, 'record.json'), JSON.stringify({ ok: true, changeId: 'SHULL-CHG-9001', path: rel, commit: 'f'.repeat(40) }));
  }
  process.stdout.write('Wrote the change record.\n');
} else {
  const prompt = readFileSync(join(dir, 'decision-prompt.md'), 'utf8');
  const approved = /Matt approved/.test(prompt);
  const text = readFileSync(join(ww, rel), 'utf8').replace('**PENDING**', approved ? '**IMPLEMENTED**' : '**REJECTED**');
  writeFileSync(join(ww, rel), `${text}\nDecision: ${prompt.match(/verbatim: (".*")/)[1]}\n`);
  if (approved) writeFileSync(join(ww, change.workwork.file), readFileSync(join(dir, 'DECISIONS.proposed.md'), 'utf8'));
  writeFileSync(join(dir, 'decision.json'), JSON.stringify({ ok: true, changeId: 'SHULL-CHG-9001', decision: approved ? 'approved' : 'rejected', implementedBy: 'e'.repeat(40) }));
  process.stdout.write('Recorded the decision.\n');
}
createInterface({ input: process.stdin }).on('line', (l) => { if (l.trim() === '/exit') process.exit(0); });
