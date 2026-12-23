/* A Queue with jobs in any state, as the window finds them when it opens: a folder each in the outbox (the ticket, what
 * the run left, File Butler's receipt) and the queue file. A job is { state, ago } (ago: minutes), and what it makes:
 * course, sec, type, template, topic, and pages (of its PDF). States: queued, interrupted, failed, cancelled, generated,
 * ready, mismatch, filed. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newJobId } from '../../src/create/job.mjs';
import { makePdf } from './pdf.mjs';

const example = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const sha = (x) => createHash('sha256').update(x).digest('hex');
const about = (raw) => ({ schema: 'shull.generation/1', jobId: JSON.parse(raw).jobId, ticketSha256: sha(raw) });
const RECEIPT = { failed: 'ready', cancelled: 'ready', ready: 'ready', mismatch: 'mismatch', filed: 'filed' };

/** @returns {string[]} the jobs' ids, in the order given */
export function seedJobs({ outbox, settingsDir, jobs, library, paused = true, now = Date.now() }) {
  mkdirSync(outbox, { recursive: true });
  const order = [], runs = {}, ids = [];
  for (const j of jobs) {
    const at = now - j.ago * 60000, id = newJobId(at), dir = join(outbox, id), type = j.type ?? 'Practice_Set', { sec = '1.2', topic = 'Acceleration', course = 'physics' } = j;
    const name = `${course[0].toUpperCase()}${sec} ${type.replace(/_/g, ' ')} - ${topic}`;
    const outputs = ['docx', 'pdf'].map((format, i) => ({ line: `r1.o${i + 1}`, role: 'student', format, expectedName: `${name}.${format}` }));
    const ticket = { ...example, jobId: id, createdAt: iso(at), course, unit: Number(sec.split('.')[0]), type, template: j.template ?? 'worksheet', resources: [{ line: 'r1', intent: 'new', scope: 'section', sections: [sec], outputs }] };
    mkdirSync(dir);
    writeFileSync(join(dir, 'job.json'), `${JSON.stringify(ticket, null, 2)}\n`);
    writeFileSync(join(dir, 'prompt.md'), 'Read the job.');
    ids.push(id);
    if (j.state === 'queued') { order.push(id); runs[id] = { model: 'opus' }; continue; }
    runs[id] = { attempt: 1, model: 'opus', startedAt: iso(at) };
    if (j.state === 'interrupted') continue;
    leave(dir, { outcome: ['failed', 'cancelled'].includes(j.state) ? j.state : 'completed', pages: j.pages, at: at + 60000 });
    if (RECEIPT[j.state]) answer(dir, RECEIPT[j.state], { library, at: at + 120000 });
  }
  mkdirSync(settingsDir, { recursive: true });
  writeFileSync(join(settingsDir, 'jobs.json'), JSON.stringify({ order, paused, runs }));
  return ids;
}

/** What a run leaves in the job folder: its files, and the note that it ended. */
export function leave(dir, { outcome = 'completed', pages = 1, attempt = 1, at = Date.now() } = {}) {
  const raw = readFileSync(join(dir, 'job.json'), 'utf8');
  for (const o of JSON.parse(raw).resources.flatMap((r) => r.outputs)) writeFileSync(join(dir, o.expectedName), o.format === 'pdf' ? makePdf(o.expectedName, pages) : 'made\n');
  writeFileSync(join(dir, 'finished.json'), JSON.stringify({ ...about(raw), kind: 'finished', finishedAt: iso(at), outcome, claudeExitCode: 0, attempt }));
}

/** File Butler's answer about the files that are in the job folder now: ready, mismatch or filed. */
export function answer(dir, state, { library = '/none', sequence = 1, at = Date.now() } = {}) {
  const raw = readFileSync(join(dir, 'job.json'), 'utf8'), { jobId: id, resources } = JSON.parse(raw), outputs = resources.flatMap((r) => r.outputs);
  const filed = (o) => (state === 'filed' ? { filed: { at: iso(at + 60000), resourceId: id, revisionId: id, pc: { path: join(library, o.expectedName), verified: true }, shullScience: { path: `SHULL Science/${o.expectedName}`, verified: true } } } : {});
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify({ ...about(raw), kind: 'receipt', writtenAt: iso(at), sequence, fileButler: { version: '0.9.1', rules: 'b'.repeat(40) }, state,
    problems: state === 'mismatch' ? [{ message: `${outputs.at(-1).expectedName} is missing.` }] : [],
    outputs: outputs.map((o) => ({ line: o.line, status: state === 'filed' ? 'filed' : 'matched', file: o.expectedName, sha256: sha(readFileSync(join(dir, o.expectedName))), ...filed(o) })), unexpected: [] }));
}
