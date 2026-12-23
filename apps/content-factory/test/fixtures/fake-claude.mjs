#!/usr/bin/env node
/* A stand-in for Claude Code in tests: it reads the job folder it was given (--add-dir), saves every
 * expected file there, says so, then waits for /exit (as the real one waits for Matt), and exits 0.
 * FAKE_CLAUDE_DONE writes .done.json after saving. FAKE_CLAUDE_EXIT makes it exit at once with that code instead.
 * FAKE_CLAUDE_LEFT: a program it started still runs, so /exit brings up the real one's question first (recorded from
 * 2.1.357) and Enter ends it. FAKE_CLAUDE_DEAF: nothing typed ends it. */
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { makePdf } from './pdf.mjs';
import { makeDocx } from './docx.mjs';
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('2.1.4 (Claude Code)'); process.exit(0); }
// The one-time outbox trust step (`claude --model opus --no-chrome /exit`, started in the outbox): the real one asks its
// trust question and exits. This one notes where it ran, then exits.
if (a.at(-1) === '/exit' && !a.includes('--add-dir')) {
  appendFileSync(join(process.cwd(), '.fake-claude-trust.log'), `${JSON.stringify({ cwd: process.cwd(), args: a })}\n`);
  process.exit(0);
}
const dir = a[a.indexOf('--add-dir') + 1];
// Like the real one: --add-dir takes every argument up to the next flag, so a prompt not after `--` is a folder.
const at = a.indexOf('--add-dir');
const swallowed = a.slice(at + 1).findIndex((x) => x.startsWith('--'));
if (swallowed !== 0 && a.slice(at + 1, swallowed < 0 ? undefined : at + 1 + swallowed).length > 1) { process.stderr.write('Error: the prompt was read as a value of --add-dir\n'); process.exit(2); }
appendFileSync(join(dir, '.fake-claude-args.log'), `${JSON.stringify(a)}\n`);
const t = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
// FAKE_CLAUDE_UNIQUE: every job's documents differ, as real ones do.
const mark = process.env.FAKE_CLAUDE_UNIQUE ? ` (${t.jobId.slice(-8)})` : '';
for (const r of t.resources) for (const o of r.outputs) writeFileSync(join(dir, o.expectedName), o.format === 'pdf' ? makePdf(o.expectedName.replace(/\.pdf$/, '') + mark, t.type === 'Practice_Set' ? 2 : 1) : o.format === 'docx' ? makeDocx(o.expectedName.replace(/\.docx$/, '') + mark) : `made for ${o.line}${mark}\n`);
process.stdout.write(`Saved ${t.resources.flatMap((r) => r.outputs).length} files.\n`);
// FAKE_CLAUDE_DONE: write the prompt's last-step marker, as a finished run does.
if (process.env.FAKE_CLAUDE_DONE) writeFileSync(join(dir, '.done.json'), '{"done": true}\n');
if (process.env.FAKE_CLAUDE_EXIT) process.exit(Number(process.env.FAKE_CLAUDE_EXIT));
const QUESTION = '\x1b[1mBackground work is running\r\x1b[2C\x1b[1B\x1b[22m\x1b[38;5;248mThe following will stop when you exit:\r\x1b[2C\x1b[2B\x1b[39m\x1b[1mshell\x1b[22m\x1b[38;5;248m · sleep 600\r\x1b[2C\x1b[1B\x1b[39m\x1b[K\r\x1b[2C\x1b[1B\x1b[38;5;153m❯\x1b[39m \x1b[38;5;248m1. \x1b[38;5;153mExit and stop tasks\x1b[39m\x1b[K\r\x1b[1B    \x1b[38;5;248m2. \x1b[39mMove to background and exit\x1b[K\r\x1b[1B    \x1b[38;5;248m3. \x1b[39mStay';
let asked = false;
createInterface({ input: process.stdin }).on('line', (l) => {
  appendFileSync(join(dir, '.fake-claude-typed.log'), `${JSON.stringify(l)}\n`);
  if (process.env.FAKE_CLAUDE_DEAF) return;
  if (l.trim() === '/exit' && process.env.FAKE_CLAUDE_LEFT) { asked = true; process.stdout.write(QUESTION); } else if (l.trim() === '/exit' || (asked && l === '')) process.exit(0);
});
