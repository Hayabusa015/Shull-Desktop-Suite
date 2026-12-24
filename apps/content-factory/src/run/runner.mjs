/* Running jobs: the job folder, the Claude Code command, the finished marker, receipts and the queue.
 *
 * The job folder is the contract with File Butler (ADR-0022 §4): Content Factory writes job.json and
 * prompt.md before Claude Code starts and finished.json when the run ends; File Butler alone writes
 * receipt.json. Every JSON file is written to a dot-named temporary file (File Butler ignores those)
 * and renamed into place. Nothing here deletes anything. Playbook C5. */

import { REFERENCE, refName } from '../create/refs.mjs';
import { EARLIER } from '../create/earlier.mjs';
import { PLAN_FILE } from '../create/pageplan.mjs';
import { CHECK_RESULT } from './doccheck.mjs';
import { APP } from '../core/name.mjs';
import { modelKind } from '../content/catalog.mjs';

export const FILES = { ticket: 'job.json', prompt: 'prompt.md', finished: 'finished.json', receipt: 'receipt.json' };
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** SHA-256 of text's UTF-8 bytes, as hex (File Butler hashes job.json's bytes). */
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function writeAtomic(sys, dir, name, text) {
  const tmp = sys.join(dir, `.${name}.${Date.now().toString(36)}.tmp`);
  await sys.writeText(tmp, text);
  await sys.rename(tmp, sys.join(dir, name));
}

/** The job's text form, exactly as written (its SHA-256 is the ticket's fingerprint). */
export const ticketText = (ticket) => `${JSON.stringify(ticket, null, 2)}\n`;

/** The sub-folder a revision's starting files are copied into. File Butler ignores sub-folders. */
export const CURRENT = 'current';

/** The sub-folder a job sent back from Review gets the last attempt's files in (review/sendback.mjs). */
export const PREVIOUS = 'previous';
// `earlier`: the filed documents a new one builds on (create/earlier.mjs).
const COPY_FOLDERS = [CURRENT, PREVIOUS, EARLIER];

/** The sub-folder Matt's attached reference documents are written into (create/refs.mjs). */
export { REFERENCE };

/**
 * Make the job folder: job.json, then prompt.md, then any `copies` ({from, name, folder}) into current/
 * (or previous/, when `folder` says so) and any
 * `references` ({name, bytes}, files Matt attached) into reference/. A copy marked `optional` that isn't there or
 * can't be copied is left out; any other stops the job.
 * A revision works on those copies, so Claude Code is never pointed at the filed originals.
 * Refuses a folder that already exists, so a ticket is never written twice, and never replaces a file.
 * @returns {{dir, ticketSha256}}
 */
export async function createJobFolder(sys, outboxDir, ticket, prompt, { copies = [], references = [], pagePlan = null } = {}) {
  if (!ULID.test(ticket.jobId)) throw new Error(`Not a job id: ${ticket.jobId}`);
  const dir = sys.join(outboxDir, ticket.jobId);
  if (await sys.exists(dir)) throw new Error(`A job folder ${ticket.jobId} already exists.`);
  // Checked before anything is written, so a missing file leaves no half-made job behind.
  const names = new Set();
  for (const c of copies) {
    const folder = c.folder ?? CURRENT;
    if (!COPY_FOLDERS.includes(folder)) throw new Error(`${c.name} can't be copied into ${folder}.`);
    if (!c.name || c.name !== String(c.name).split(/[\\/]/).pop() || c.name === '.' || c.name === '..') throw new Error(`${c.name} isn't a name a starting file can have.`);
    const key = `${folder}/${c.name.toLowerCase()}`;
    if (names.has(key)) throw new Error(`Two starting files are both called ${c.name}.`);
    names.add(key);
    if (!c.optional && !(await sys.exists(c.from))) throw new Error(`${c.name} isn't where Nest's library index says (${c.from}). Open Library, so Nest writes the index again.`);
  }
  const refNames = new Set();
  for (const r of references) {
    if (r.name !== refName(r.name)) throw new Error(`${r.name} isn't a name a reference document can have.`);
    if (refNames.has(r.name.toLowerCase())) throw new Error(`Two reference documents are both called ${r.name}.`);
    refNames.add(r.name.toLowerCase());
    if (!(r.bytes instanceof Uint8Array) || !r.bytes.length) throw new Error(`${r.name} couldn't be read. Attach it again.`);
  }
  if (references.length && !sys.writeBytes) throw new Error(`This version of ${APP} can't save attached files. Update it and try again.`);
  await sys.mkdir(dir);
  const text = ticketText(ticket);
  await writeAtomic(sys, dir, FILES.ticket, text);
  await writeAtomic(sys, dir, FILES.prompt, prompt.endsWith('\n') ? prompt : `${prompt}\n`);
  if (pagePlan) await writeAtomic(sys, dir, PLAN_FILE, `${JSON.stringify(pagePlan, null, 2)}\n`);
  for (const folder of COPY_FOLDERS) {
    const these = copies.filter((c) => (c.folder ?? CURRENT) === folder);
    if (!these.length) continue;
    const to = sys.join(dir, folder);
    await sys.mkdir(to);
    for (const c of these) {
      try { await sys.copy(c.from, sys.join(to, c.name)); } catch (e) { if (!c.optional) throw e; }
    }
  }
  if (references.length) {
    const ref = sys.join(dir, REFERENCE);
    await sys.mkdir(ref);
    for (const r of references) await sys.writeBytes(sys.join(ref, r.name), r.bytes);
  }
  return { dir, ticketSha256: await sha256Hex(text) };
}

/** The run has ended: File Butler may now match the outputs. */
export async function writeFinished(sys, dir, { jobId, ticketSha256, outcome, exitCode = null, attempt = 1, now = new Date() }) {
  if (!['completed', 'cancelled', 'failed'].includes(outcome)) throw new Error(`Not an outcome: ${outcome}`);
  const f = { schema: 'shull.generation/1', kind: 'finished', jobId, ticketSha256, finishedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), outcome, claudeExitCode: Number.isInteger(exitCode) ? exitCode : null, attempt };
  await writeAtomic(sys, dir, FILES.finished, `${JSON.stringify(f, null, 2)}\n`);
  return f;
}

/**
 * Before a retry or resume: the old marker is renamed to a dot-file (kept, and ignored by File Butler),
 * so File Butler waits for the new run instead of matching half-written documents.
 */
export async function setAsideFinished(sys, dir, attempt) {
  const p = sys.join(dir, FILES.finished);
  if (!(await sys.exists(p))) return false;
  await sys.rename(p, sys.join(dir, `.finished-attempt-${attempt}.json`));
  return true;
}

const readJson = async (sys, p) => {
  try { return JSON.parse((await sys.readText(p)).replace(/^﻿/, '')); } catch { return null; }
};

/** Everything the folder says about a job. A receipt for another copy of the ticket is ignored. */
export async function readJobFolder(sys, dir) {
  const ticketRaw = await sys.readText(sys.join(dir, FILES.ticket)).catch(() => null);
  if (ticketRaw == null) return null;
  let ticket;
  try { ticket = JSON.parse(ticketRaw); } catch { return null; }
  const ticketSha256 = await sha256Hex(ticketRaw);
  const finished = await readJson(sys, sys.join(dir, FILES.finished));
  let receipt = await readJson(sys, sys.join(dir, FILES.receipt));
  if (receipt && (receipt.jobId !== ticket.jobId || receipt.ticketSha256 !== ticketSha256)) receipt = { ...receipt, stale: true };
  const fin = finished?.jobId === ticket.jobId ? finished : null;
  // A receipt from before this run finished (a retry or resume) says nothing about this run yet.
  if (receipt && !receipt.stale && fin && receipt.writtenAt && Date.parse(receipt.writtenAt) < Date.parse(fin.finishedAt)) receipt = { ...receipt, stale: true };
  let fileRequest = await readJson(sys, sys.join(dir, 'file-request.json'));
  if (fileRequest && (fileRequest.jobId !== ticket.jobId || fileRequest.ticketSha256 !== ticketSha256)) fileRequest = null;
  // What the document check found, only when it looked at this run's files.
  const seen = await readJson(sys, sys.join(dir, CHECK_RESULT));
  const docCheck = seen && fin && seen.ticketSha256 === ticketSha256 && seen.attempt === fin.attempt ? seen : null;
  return { dir, ticket, ticketSha256, finished: fin, receipt, fileRequest, docCheck };
}

/**
 * Job folders in the outbox, newest first (ULIDs sort by time). Null when the outbox is there but can't be read just now.
 * @param {(dir: string) => object|undefined} [known] a job whose folder can't change any more, as it was read before
 */
export async function listJobs(sys, outboxDir, known = () => undefined) {
  let names;
  try { names = await sys.readdir(outboxDir); } catch { return (await sys.exists(outboxDir)) ? null : []; }
  const jobs = [];
  for (const n of names.filter((x) => ULID.test(x)).sort().reverse()) {
    const dir = sys.join(outboxDir, n), j = known(dir) ?? await readJobFolder(sys, dir);
    if (j) jobs.push(j);
  }
  return jobs;
}

/**
 * Where a job stands, from its folder, this window's queue and whether its process is running here.
 * @returns {{key: string, label: string, tone: 'wait'|'run'|'ok'|'bad'|'off', final: boolean}} final only once filed: File Butler may still rewrite the receipt (File pressed, Try again, a fixed file)
 */
export function jobStatus(job, { running = false, queued = false, started = false, waiting = false } = {}) {
  const r = job.receipt && !job.receipt.stale ? job.receipt : null;
  if (running) return { key: 'generating', label: 'Generating', tone: 'run', final: false };
  if (!job.finished) {
    if (queued) return { key: 'queued', label: 'Queued', tone: 'wait', final: false };
    // Codex reached the ChatGPT limit partway through the pictures: the job waits for it to reset (run/pictures.mjs).
    // `waiting` is the reset time in a few words when Codex gave one, or true.
    if (waiting) return { key: 'waiting-pictures', label: typeof waiting === 'string' ? `In progress · goes on after ${waiting}` : 'In progress · paused until your ChatGPT limit resets', tone: 'pause', final: false };
    if (started) return { key: 'interrupted', label: 'Interrupted', tone: 'bad', final: false };
    return { key: 'not-started', label: 'Not started', tone: 'wait', final: false };
  }
  const o = job.finished.outcome;
  // An older Butler can return Ready even after a failed generation.
  // Preserve real filing states so a filing retry never regenerates documents.
  if (r && ['ready', 'mismatch'].includes(r.state)) {
    if (o === 'cancelled') return { key: 'cancelled', label: 'Generation cancelled', tone: 'off', final: false };
    if (o === 'failed') return { key: 'failed', label: 'Generation failed', tone: 'bad', final: false };
  }
  if (!r || r.state === 'waiting') {
    if (o === 'cancelled') return { key: 'cancelled', label: 'Cancelled · waiting for Nest', tone: 'off', final: false };
    if (o === 'failed') return { key: 'failed', label: 'Document creation stopped with an error · waiting for Nest', tone: 'bad', final: false };
    return { key: 'generated', label: 'Generated · waiting for Nest', tone: 'wait', final: false };
  }
  if (['ready', 'partly-filed', 'failed'].includes(r.state) && job.fileRequest && job.fileRequest.requestId !== r.fileRequestId) {
    return { key: 'file-requested', label: 'Asked Nest to save it · waiting for it', tone: 'run', final: false };
  }
  switch (r.state) {
    case 'ready': return { key: 'needs-review', label: 'Needs review · ready to save', tone: 'ok', final: false };
    case 'mismatch': return { key: 'mismatch', label: "Nest: the files don't match the ticket", tone: 'bad', final: false };
    case 'rejected': return { key: 'rejected', label: 'Nest refused the ticket', tone: 'bad', final: false };
    case 'filing': return { key: 'filing', label: 'Saving', tone: 'run', final: false };
    case 'filed': return { key: 'filed', label: 'Saved', tone: 'ok', final: true };
    case 'partly-filed': return { key: 'partly-filed', label: 'Partly saved', tone: 'bad', final: false };
    case 'failed': return { key: 'filing-failed', label: 'Not saved', tone: 'bad', final: false };
    default: return { key: 'unknown', label: `Nest: ${r.state}`, tone: 'wait', final: false };
  }
}

/** What can be done with a job in this state. Nothing is offered once it is filed or File Butler is filing. */
export function jobActions(statusKey) {
  return {
    cancel: statusKey === 'generating' || statusKey === 'queued',
    retry: ['interrupted', 'cancelled', 'failed', 'mismatch', 'not-started'].includes(statusKey),
    resume: statusKey === 'interrupted' || statusKey === 'cancelled' || statusKey === 'failed' || statusKey === 'waiting-pictures',
    stop: statusKey === 'interrupted' || statusKey === 'waiting-pictures',
    done: statusKey === 'interrupted' || statusKey === 'not-started',
    // A job waiting for the ChatGPT limit can also be finished with the pictures already made.
    ...(statusKey === 'waiting-pictures' ? { finishPictures: true } : {}),
  };
}

/** Quote for the login shell the terminal runs: PowerShell on Windows, a POSIX shell elsewhere.
 * PowerShell also ends a single-quoted string at the curly quotes ‘ ’ ‚ ‛ (a folder like "Matt’s Outbox"), so each is doubled too. */
export const shellQuote = (platform, s) => (platform === 'win32' ? `'${String(s).replace(/['\u2018\u2019\u201A\u201B]/g, (c) => c + c)}'` : `'${String(s).replace(/'/g, `'\\''`)}'`);

/**
 * Python reads and writes UTF-8 in every job, as it does where WorkWork's scripts are written. Windows' own code page
 * stopped the QA script on a "→" and reads a "—" in a spec as three other characters (the P4.2 lab, 2026-12-23).
 */
const utf8 = (platform) => (platform === 'win32' ? "$env:PYTHONUTF8='1'; " : '');

/** A random UUID (Claude Code's --session-id wants one), so the run can be resumed exactly. */
export const newSessionId = () => crypto.randomUUID();

/**
 * The line typed into the terminal's shell to run Claude Code for a job: in the WorkWork clone (cwd),
 * with the job folder added so it can read the prompt and save there, then the shell exits with
 * Claude Code's exit code. `--add-dir` takes any number of folders, so the instruction goes after `--`
 * or Claude Code reads it as one more folder and never starts (seen on Matt's PC, 2026-12-05).
 * `model`: the job's model (catalog MODELS), passed as `--model`, which sets it for this session only and wins over
 * what is saved in Claude Code. One is always named, for a saved exact version never moves on to the next (catalog MODELS).
 * `--no-chrome`: a job never needs the browser, and Claude in Chrome would load its tools and ask about them at every start.
 * `trustDir`: the outbox, when Claude Code has no saved trust for it yet (see `trustCovers`). The line then starts
 * Claude Code there first with just `/exit`: Claude Code shows its own folder-trust question once, saves Matt's
 * answer, and exits by itself. Every job folder inside a trusted outbox is covered, so later jobs don't ask about
 * their folders. Nothing is trusted without Matt's answer: a "No" there leaves things as they were.
 */
export function claudeCommandLine({ platform, claude, jobDir, promptPath, sessionId, resume = false, model = '', trustDir = '', ask: said = '', then = '' }) {
  const q = (s) => shellQuote(platform, s);
  // `said`: a stage's own instruction (the place stage of a deck with Codex pictures, run/pictures.mjs).
  // `then`: what to add to the usual instruction (the finish check, run/control.mjs).
  const ask = said || (resume
    ? `Carry on with the job in ${promptPath}. Check which of its files already exist before making more.`
    : `Read the job prompt at ${promptPath} and do what it says.`) + then;
  const on = `--model ${q(cleanModel(model) || 'opus')} --no-chrome`;
  const parts = [q(claude || 'claude'), resume ? '--resume' : '--session-id', sessionId, on, '--add-dir', q(jobDir), '--', q(ask)];
  const run = platform === 'win32' ? `& ${parts.join(' ')}` : parts.join(' ');
  // The trust step's own exit code is not the job's: only the job's run decides how the line exits.
  const trust = !trustDir ? ''
    : platform === 'win32' ? `Push-Location -LiteralPath ${q(trustDir)}; & ${q(claude || 'claude')} ${on} '/exit'; Pop-Location; `
      : `(cd ${q(trustDir)} && ${q(claude || 'claude')} ${on} '/exit'); `;
  return `${utf8(platform)}${trust}${run}; exit ${platform === 'win32' ? '$LASTEXITCODE' : '$?'}`;
}

/** The key the queue remembers the one-time trust question under, so it is asked once per outbox. */
export const trustKey = (dir, platform) => { const s = String(dir).replace(/\\/g, '/').replace(/\/+$/, ''); return platform === 'win32' ? s.toLowerCase() : s; };

/** Claude Code's own record of the folders Matt trusted (read only, never written by Content Factory). */
export const claudeConfigPath = (sys) => sys.join(sys.home, '.claude.json');

/**
 * The kind of model Claude Code is set to on this computer (/model saves it), for jobs nobody picked one for. Only the
 * kind: every start asks for the newest of it. Nothing saved, or nothing readable, is Opus, as in Claude Code.
 */
export async function usualModel(sys) {
  let saved = '';
  try { saved = JSON.parse((await sys.readText(sys.join(sys.home, '.claude', 'settings.json'))).replace(/^\uFEFF/, '')).model; } catch { /* none */ }
  return cleanModel(modelKind(typeof saved === 'string' ? saved : '')) || 'opus';
}

/**
 * Does Claude Code already have saved trust that covers `dir`? Claude Code keeps it in ~/.claude.json as
 * `projects[<folder>].hasTrustDialogAccepted`, and outside a git repository a trusted folder covers every
 * folder inside it; inside one, the trust sits on the repository's root, which is also a folder above.
 * So `dir` is covered when it or a folder above it has that mark. Windows paths are matched without regard
 * to case or slash direction. Anything unreadable counts as not covered: the worst case is one question.
 */
export function trustCovers(config, dir, platform) {
  const projects = config && typeof config === 'object' && config.projects && typeof config.projects === 'object' ? config.projects : null;
  if (!projects || typeof dir !== 'string' || !dir) return false;
  const norm = (p) => trustKey(p, platform);
  const target = norm(dir);
  return Object.entries(projects).some(([k, v]) => {
    if (!v || v.hasTrustDialogAccepted !== true) return false;
    const key = norm(k);
    return !!key && (target === key || target.startsWith(`${key}/`));
  });
}

/**
 * A model id as Claude Code's `--model` takes it (an alias such as `opus`, or a full name such as
 * `claude-opus-5-5[1m]`), or '' for none. Anything else is dropped, so a hand-edited queue file can't add flags.
 */
export const cleanModel = (m) => (typeof m === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@/-]*(\[[A-Za-z0-9]+\])?$/.test(m.trim()) ? m.trim() : '');

/* ---------- the queue: this computer's order of work, kept beside the settings ---------- */

export const emptyQueue = () => ({ order: [], paused: false, runs: {} });

/** Add a job at the end. A run record says how many attempts and which Claude Code session. */
export function enqueue(q, jobId) {
  if (q.order.includes(jobId)) return q;
  return { ...q, order: [...q.order, jobId], runs: { ...q.runs, [jobId]: q.runs[jobId] ?? { attempt: 0 } } };
}

/** Take a job out of the line; a checkpoint on it goes with it. */
export function dequeue(q, jobId) {
  const { [jobId]: _held, ...holds } = q.holds ?? {};
  return { ...q, order: q.order.filter((x) => x !== jobId), ...(q.holds ? { holds } : {}) };
}

/** The next job to start, if the queue isn't paused and nothing is running. */
export const nextJob = (q, runningId) => (q.paused || runningId ? null : q.order[0] ?? null);

/** Record that a run started: a new attempt, with its session. */
export function started(q, jobId, sessionId, now = new Date()) {
  const prev = q.runs[jobId] ?? { attempt: 0 };
  return { ...dequeue(q, jobId), runs: { ...q.runs, [jobId]: { ...prev, attempt: prev.attempt + 1, sessionId, startedAt: now.toISOString() } } };
}

/* ---------- checkpoints and whole-unit runs (playbook F) ---------- */

/** Stop before this job when it comes up, so Matt can check what came before it. */
export const holdBefore = (q, jobId) => ({ ...q, holds: { ...(q.holds ?? {}), [jobId]: true } });
export const isHeld = (q, jobId) => !!q.holds?.[jobId];

/** The line reached a held job: pause there and let the job go, so Resume starts it. `checkpoint` says where it stopped. */
export function stopAtCheckpoint(q, jobId) {
  const { [jobId]: _held, ...holds } = q.holds ?? {};
  return { ...q, paused: true, holds, checkpoint: jobId };
}

/**
 * Record a job as part of a whole-unit run. The run is made with its first job.
 * @param {{id: string, course: string, unit: number, title: string}} run
 */
export function addToRun(q, run, jobId, now = new Date()) {
  const units = { ...(q.units ?? {}) };
  const r = units[run.id] ?? { course: run.course, unit: run.unit, title: run.title, createdAt: now.toISOString(), jobs: [] };
  units[run.id] = { ...r, jobs: r.jobs.includes(jobId) ? r.jobs : [...r.jobs, jobId] };
  return { ...q, units };
}

/** The run a job belongs to, if any: [runId, run]. */
export const runOf = (q, jobId) => Object.entries(q.units ?? {}).find(([, r]) => r.jobs.includes(jobId)) ?? null;

/**
 * Put a job back in the line ahead of the later jobs of its run that are still waiting, so a retried
 * document keeps its place in the build order. A job in no run goes at the end, as enqueue does.
 */
export function requeueInRun(q, jobId) {
  const own = runOf(q, jobId)?.[1]?.jobs ?? null;
  const base = dequeue(q, jobId);
  const runs = { ...base.runs, [jobId]: base.runs[jobId] ?? { attempt: 0 } };
  if (!own) return { ...base, order: [...base.order, jobId], runs };
  const mine = own.indexOf(jobId);
  const at = base.order.findIndex((x) => own.indexOf(x) > mine);
  const order = at < 0 ? [...base.order, jobId] : [...base.order.slice(0, at), jobId, ...base.order.slice(at)];
  return { ...base, order, runs };
}

/** Status keys a run's "Try the stopped ones again" picks up: runs that stopped or whose files didn't match. Cancelled ones were meant. */
export const RETRY_IN_RUN = ['interrupted', 'failed', 'mismatch'];

/**
 * Where a whole-unit run stands, from its jobs' status keys.
 * @param {{jobs: string[]}} run
 * @param {(jobId: string) => string|null} keyOf  the job's status key, or null once its folder is gone
 */
export function runProgress(run, keyOf) {
  const keys = run.jobs.map((id) => keyOf(id));
  const count = (list) => keys.filter((k) => list.includes(k)).length;
  const made = count(['generated', 'needs-review', 'file-requested', 'filing', 'filed']);
  return {
    total: run.jobs.length,
    made,
    filed: count(['filed']),
    running: count(['generating']),
    waiting: count(['queued', 'not-started', 'waiting-pictures']),
    stopped: count(RETRY_IN_RUN),
    attention: count(['rejected', 'partly-filed', 'filing-failed', 'unknown']),
    cancelled: count(['cancelled']),
    gone: keys.filter((k) => k == null).length,
  };
}


/** Missing provider means a job created before the picker shipped. */
export const providerOf = (value) => value === 'codex' ? 'codex' : 'claude';

/** Interactive Codex has its own session IDs. Continue from the ticket and files,
 * never from a global "last" session that could belong to another job.
 * The job is the writable workspace. WorkWork is only a source of instructions. */
export function codexCommandLine({ platform, workwork, jobDir, model, resume, ask, copy = false }) {
  const q = s => shellQuote(platform, s);
  const win = platform === 'win32';
  const brief = [
    'Content Factory assigned this document job to Codex. Read ' + workwork + '/AGENTS.md and follow codex-document-v1 before doing anything else.',
    'WorkWork paths in the prompt are relative to ' + workwork + '. The current directory is the only job folder. Read job.json and prompt.md.',
    'Use separate Codex subagents for building and auditing. Ignore Claude helper model settings.',
    ask || (resume ? 'Continue from existing files. Check what is already complete first.' : 'Follow the job prompt.'),
    'Use the exact WorkWork template builder for this ticket. Never hand-draw a header. Follow factory-template-v1 in AGENTS.md. Have the independent Auditor run scripts/check_factory_template.py --record with the actual template source after visually checking each variant. Only then write .done.json.'
  ].join(' ');
  const m = cleanModel(model);
  const args = ['--cd', q(jobDir), '--sandbox workspace-write', '-c model_provider=openai',
    '-c forced_login_method=chatgpt', ...(m ? ['--model', q(m)] : []), '--', q(brief)].join(' ');
  const fix = q('Codex needs ChatGPT sign-in. Run codex login and choose ChatGPT. No other provider was started.');
  if (win) {
    const cmd = "$cfCodex = (Get-Command codex -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source; " +
      "$cfLogin = if ($cfCodex) { (& $cfCodex login status 2>&1 | ForEach-Object { \"$_\" }) -join ' ' }; " +
      "if ($cfCodex -and $LASTEXITCODE -eq 0 -and $cfLogin -match 'Logged in using ChatGPT') { & $cfCodex " + args +
      "; $cfResult = $LASTEXITCODE } else { Write-Warning " + fix + "; $cfResult = 1 }";
    return utf8(platform) + cmd + (copy ? '' : '; exit $cfResult');
  }
  const cmd = 'if cfLogin=$(codex login status 2>&1) && printf "%s" "$cfLogin" | grep -qi "Logged in using ChatGPT"; then codex ' +
    args + '; else echo ' + fix + ' >&2; false; fi';
  return cmd + (copy ? '' : '; exit $?');
}
