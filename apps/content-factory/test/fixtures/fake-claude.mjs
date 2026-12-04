#!/usr/bin/env node
/* A stand-in for Claude Code in tests: it reads the job folder it was given (--add-dir), saves every
 * expected file there, says so, then waits for /exit (as the real one waits for Matt), and exits 0.
 * FAKE_CLAUDE_EXIT makes it exit at once with that code instead. */
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { makePdf } from './pdf.mjs';
const a = process.argv.slice(2);
const dir = a[a.indexOf('--add-dir') + 1];
appendFileSync(join(dir, '.fake-claude-args.log'), `${JSON.stringify(a)}\n`);
const t = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
for (const r of t.resources) for (const o of r.outputs) writeFileSync(join(dir, o.expectedName), o.format === 'pdf' ? makePdf(o.expectedName.replace(/\.pdf$/, ''), t.type === 'Practice_Set' ? 2 : 1) : `made for ${o.line}\n`);
process.stdout.write(`Saved ${t.resources.flatMap((r) => r.outputs).length} files.\n`);
if (process.env.FAKE_CLAUDE_EXIT) process.exit(Number(process.env.FAKE_CLAUDE_EXIT));
createInterface({ input: process.stdin }).on('line', (l) => { if (l.trim() === '/exit') process.exit(0); });
