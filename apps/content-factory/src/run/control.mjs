/* The job queue at work: one Claude Code run at a time, in a terminal the page shows (playbook C5).
 *
 * The folders in the outbox say where each job stands; the queue (order, pause, attempts, sessions) is
 * this computer's, kept beside the settings. A run ends three ways: Claude Code exits by itself, Matt
 * types /exit or presses "Finished", or Cancel ends the terminal. Each way writes finished.json, and
 * File Butler takes it from there. Terminals end when the window closes, so a run that was going then
 * shows as Interrupted, with Resume (the same Claude Code session), Start again, or Stop.
 *
 * Finishing by itself: the prompt's last step writes .done.json in the job folder. Once that file is
 * there and the terminal has been quiet for a few seconds (the final report is written), the run is
 * closed with /exit, as if Matt had pressed Finished. Off in Settings, Matt presses Finished himself. */
import { createJobFolder, writeFinished, setAsideFinished, readJobFolder, listJobs, jobStatus, jobActions, claudeCommandLine, cleanModel, newSessionId, trustCovers, trustKey, claudeConfigPath, enqueue, dequeue, nextJob, started, holdBefore, isHeld, stopAtCheckpoint, addToRun, requeueInRun, RETRY_IN_RUN, FILES } from './runner.mjs';
import { DONE_FILE } from '../create/job.mjs';
import { withHelperModels } from '../content/prompt.mjs';

/**
 * Why a job couldn't start, in words for the queue. `what` names the file being set aside when it
 * failed (known from the step, not guessed from the error text, which may not name the file).
 */
export function setAsideMessage(what, e) {
  const m = String(e?.message ?? e ?? '');
  if (/EBUSY|being used by another process|os error 32\b/i.test(m)) return `Couldn't start: ${what} is in use by another program. Close it, then press Start again. Nothing was lost.`;
  if (/EPERM|EACCES|os error 5\b|access is denied|permission denied/i.test(m)) return `Couldn't start: ${what} couldn't be moved. Another program may have it open, or the folder may not allow changes. Close anything using the job folder, then press Start again. Nothing was lost.`;
  return `Couldn't start: ${what} couldn't be moved aside (${m.slice(0, 160)}). Press Start again; nothing was lost.`;
}

/**
 * @param {object} o
 * @param {object} o.sys            files (see host.mjs)
 * @param {{spawn: Function}} o.pty the desktop terminal
 * @param {() => {outbox: string, workwork: string, claude: string}} o.where  read when a run starts
 * @param {(q) => Promise<void>} o.saveQueue
 * @param {object} o.queue          the saved queue
 * @param {(why: string) => void} o.onChange   redraw
 * @param {(jobId: string, data: string) => void} o.onData   terminal output
 */
export function createControl({ sys, pty, where, saveQueue, queue, onChange = () => {}, onData = () => {}, size = () => ({ cols: 120, rows: 32 }), now = () => new Date(), autoFinish = () => true, quietMs = 8000, pollMs = 3000 }) {
  let q = queue;
  let jobs = [];
  let run = null; // {jobId, proc, attempt, ticketSha256, dir, how: null|'cancel'}
  const out = new Map(); // jobId -> terminal text this window has seen (capped)

  const persist = async () => { await saveQueue(q); };
  /** Whether Claude Code's saved trust already covers `dir`. Read only; anything unreadable counts as no. */
  const claudeTrusts = async (dir) => {
    // Claude Code rewrites this file often, so a half-written copy can be read: it counts as no trust, never an error.
    let config = null;
    try { config = JSON.parse((await sys.readText(claudeConfigPath(sys))).replace(/^\uFEFF/, '')); } catch { /* none, or mid-write */ }
    return trustCovers(config, dir, sys.platform);
  };
  /** A start that failed is history once the job starts, stops or is cancelled. */
  const clearStartError = (jobId) => {
    if (!q.runs[jobId]?.startError) return;
    const { startError: _gone, ...rest } = q.runs[jobId];
    q = { ...q, runs: { ...q.runs, [jobId]: rest } };
  };
  const changed = (why) => onChange(why);
  const keepOut = (id, d) => { if (run?.jobId === id) run.heard = Date.now(); const t = (out.get(id) ?? '') + d; out.set(id, t.length > 400000 ? t.slice(-300000) : t); onData(id, d); };

  const statusOf = (job) => jobStatus(job, { running: run?.jobId === job.ticket.jobId, queued: q.order.includes(job.ticket.jobId), started: !!q.runs[job.ticket.jobId]?.startedAt });

  async function refresh() {
    const { outbox } = where();
    jobs = await listJobs(sys, outbox);
    changed('refresh');
    return jobs;
  }

  /**
   * Write the job folder (ticket before anything runs), queue it, and start it if nothing is running.
   * `hold`: the queue pauses before this job (a whole unit's checkpoint). `run`: the whole-unit run it belongs to.
   * `model`: the Claude model it runs with (catalog MODELS); kept with its run record, so a retry or resume uses it too.
   * `helperModels`: role -> alias for the helpers it starts (catalog `helperModels`); goes into the prompt.
   * `references`: files Matt attached ({name, bytes}), written into the job folder's reference/ (create/refs.mjs).
   */
  async function submit(ticket, prompt, opts = {}) {
    const { outbox } = where();
    // `helperModels`: the model to pass each WorkWork helper (catalog HELPER_STEPS), written into the prompt.
    const text = opts.helperModels ? withHelperModels(prompt, opts.helperModels) : prompt;
    const { dir } = await createJobFolder(sys, outbox, ticket, text, { copies: opts.copies ?? [], references: opts.references ?? [] });
    q = enqueue(q, ticket.jobId);
    const model = cleanModel(opts.model);
    if (model) q.runs[ticket.jobId] = { ...q.runs[ticket.jobId], model };
    if (opts.hold) q = holdBefore(q, ticket.jobId);
    if (opts.run) q = addToRun(q, opts.run, ticket.jobId, now());
    await persist();
    await refresh();
    await kick();
    return dir;
  }

  // One job at a time: a start in progress (still writing the queue, before the run exists) counts.
  let starting = null;
  async function kick() {
    if (starting) return starting;
    const id = nextJob(q, run?.jobId);
    if (!id) return;
    // A checkpoint: pause here, so Matt checks what came before. Resume starts this job.
    if (isHeld(q, id)) { q = stopAtCheckpoint(q, id); await persist(); changed('checkpoint'); return; }
    starting = start(id);
    let outcome;
    try { outcome = await starting; } finally { starting = null; }
    // A job that couldn't be set up left the line with its reason: the next one goes now.
    if (outcome === 'skipped') return kick();
  }

  async function start(jobId) {
    const { outbox, workwork, claude } = where();
    const dir = sys.join(outbox, jobId);
    const job = await readJobFolder(sys, dir);
    if (!job) { q = dequeue(q, jobId); await persist(); changed('missing'); return; }
    const prev = q.runs[jobId] ?? { attempt: 0 };
    const resume = !!prev.resume && !!prev.sessionId;
    // Set the last run's markers aside before this one starts. If a file can't be moved (on
    // Windows, another program has it open), the job leaves the line with the reason, the last run
    // stays as it was, and the jobs behind it still run. finished.json goes last: a failure before
    // it leaves the job showing exactly what it showed before.
    let step = 'a file in its folder';
    const request = sys.join(dir, 'file-request.json');
    let archived = null;
    try {
      // File approves only the previous run. Archive even an unreadable request.
      step = 'its File request';
      if (await sys.exists(request)) {
        const archive = sys.join(dir, `.file-request-${crypto.randomUUID()}-attempt-${prev.attempt || 1}.json`);
        await sys.rename(request, archive);
        archived = archive;
      }
      // A done marker from an earlier attempt would close this one at once: keep it aside, as with finished.json.
      step = 'its done marker';
      const donePath = sys.join(dir, DONE_FILE);
      if (await sys.exists(donePath)) await sys.rename(donePath, sys.join(dir, `.done-attempt-${prev.attempt || 1}-${Date.now()}.json`));
      step = 'its finished marker';
      if (job.finished) await setAsideFinished(sys, dir, job.finished.attempt ?? prev.attempt ?? 1);
    } catch (e) {
      // The last run stays as it was, File request included: put it back if it was already moved.
      if (archived) await sys.rename(archived, request).catch(() => {});
      q = dequeue(q, jobId);
      q.runs[jobId] = { ...q.runs[jobId], resume: false, startError: { at: now().toISOString(), message: setAsideMessage(step, e) } };
      await persist();
      await refresh();
      changed('start-failed');
      return 'skipped';
    }
    const sessionId = resume ? prev.sessionId : newSessionId();
    q = started(q, jobId, sessionId, now());
    clearStartError(jobId);
    q.runs[jobId] = { ...q.runs[jobId], resume: false };
    await persist();
    const attempt = q.runs[jobId].attempt;
    const model = cleanModel(q.runs[jobId].model);
    // Claude Code asks about every new folder a run adds, and each job has a new one. Once the outbox itself is
    // trusted, the folders inside it are covered, so the first run asks Claude Code's own trust question about
    // the outbox, once. Once that run ends by itself or with Finished, the queue remembers it was asked, so a "No"
    // never adds a second question to every job. A run cancelled or cut off before then asks again next time.
    const tk = trustKey(outbox, sys.platform);
    const askTrust = !!outbox && !q.trustAsked?.[tk] && !(await claudeTrusts(outbox));
    const line = claudeCommandLine({ platform: sys.platform, claude, jobDir: dir, promptPath: sys.join(dir, FILES.prompt), sessionId, resume, model, trustDir: askTrust ? outbox : '' });
    // A job that waited in a paused queue can run on a newer WorkWork than its ticket records: say so.
    const made = job.ticket.workwork?.commit;
    const head = made && sys.exec ? await sys.exec('git rev-parse HEAD', { cwd: workwork, timeout: 15000 }).then((r) => (r.code === 0 ? r.stdout.trim() : null), () => null) : null;
    const moved = head && head !== made ? `\x1b[33mWorkWork has moved on since this job was made (${made.slice(0, 7)} → ${head.slice(0, 7)}); it runs on ${head.slice(0, 7)}.\x1b[0m\r\n` : null;
    const { cols, rows } = size();
    const proc = pty.spawn(undefined, [], { cols, rows, cwd: workwork });
    run = { jobId, proc, attempt, ticketSha256: job.ticketSha256, dir, how: null, heard: Date.now(), closing: false, trustAsked: askTrust ? tk : null };
    run.watch = setInterval(() => watchDone(run), pollMs);
    out.set(jobId, '');
    if (job.ticket.workwork?.commit && job.ticket.workwork.pulled === false) keepOut(jobId, '\x1b[33mWorkWork wasn\'t brought up to date for this job; it runs on the copy on this computer.\x1b[0m\r\n');
    if (moved) keepOut(jobId, moved);
    if (askTrust) keepOut(jobId, `\x1b[33mOne time only: Claude Code will ask whether you trust the Content Factory outbox folder. If you trust it, choose "Yes, I trust this folder", and later jobs won't ask about their own folders.\x1b[0m\r\n`);
    proc.onData((d) => keepOut(jobId, d));
    proc.onError((e) => { keepOut(jobId, `\r\n\x1b[31m${String(e?.message ?? e)}\x1b[0m\r\n`); ended(jobId, null); });
    proc.onExit(({ exitCode }) => ended(jobId, exitCode));
    await proc.write(`${line}\r`);
    changed('started');
  }

  /** Close a run whose last step is done, once the terminal has gone quiet. */
  async function watchDone(r) {
    if (run !== r || r.closing || r.checking || !autoFinish()) return;
    if (Date.now() - r.heard < quietMs) return;
    r.checking = true;
    try {
      if (run !== r || !(await sys.exists(sys.join(r.dir, DONE_FILE)))) return;
      r.closing = true;
      keepOut(r.jobId, '\r\n\x1b[32mThe job says it is done. Closing Claude Code so File Butler can check the files.\x1b[0m\r\n');
      await r.proc.write('/exit\r');
      changed('closing');
    } finally { r.checking = false; }
  }

  let ending = null;
  async function ended(jobId, exitCode) {
    if (!run || run.jobId !== jobId || ending) return;
    const r = run;
    clearInterval(r.watch);
    ending = (async () => {
      const outcome = r.how === 'cancel' ? 'cancelled' : exitCode === 0 ? 'completed' : 'failed';
      // The trust question was put and the run went on past it: it isn't asked again, whatever the answer.
      if (r.trustAsked && outcome !== 'cancelled' && Number.isInteger(exitCode)) q = { ...q, trustAsked: { ...(q.trustAsked ?? {}), [r.trustAsked]: now().toISOString() } };
      await writeFinished(sys, r.dir, { jobId, ticketSha256: r.ticketSha256, outcome, exitCode: Number.isInteger(exitCode) ? exitCode : null, attempt: r.attempt, now: now() });
      // How long a finished run took, so the progress estimate learns from this computer's own history.
      const made = jobs.find((x) => x.ticket.jobId === jobId);
      q.runs[jobId] = { ...q.runs[jobId], outcome, endedAt: now().toISOString(), files: made ? made.ticket.resources.flatMap((x) => x.outputs).length : undefined };
      await persist();
      // Read the folder before letting go of the run, so the job never shows as Interrupted between.
      jobs = await listJobs(sys, where().outbox);
      run = null;
      changed('ended');
      await kick();
    })();
    try { await ending; } finally { ending = null; }
  }

  /** Ask Claude Code to end the way it ends by hand, so the finished marker is written. */
  async function finish() {
    if (run) await run.proc.write('/exit\r');
  }

  async function cancel(jobId) {
    if (run?.jobId === jobId) { run.how = 'cancel'; await run.proc.kill(); return; }
    if (q.order.includes(jobId)) {
      q = dequeue(q, jobId);
      clearStartError(jobId);
      await persist();
      const job = await readJobFolder(sys, sys.join(where().outbox, jobId));
      // A job that never ran is marked cancelled too, so File Butler isn't left waiting on it.
      if (job && !job.finished) await writeFinished(sys, job.dir, { jobId, ticketSha256: job.ticketSha256, outcome: 'cancelled', exitCode: null, attempt: Math.max(1, q.runs[jobId]?.attempt ?? 1), now: now() });
      await refresh();
    }
  }

  async function again(jobId, resume) {
    q = q.order.includes(jobId) ? q : requeueInRun(q, jobId);
    q.runs[jobId] = { ...q.runs[jobId], resume };
    await persist();
    await refresh();
    await kick();
  }
  const retry = (jobId) => again(jobId, false);
  const resume = (jobId) => again(jobId, true);

  async function mark(jobId, outcome) {
    if (run?.jobId === jobId) return;
    const job = await readJobFolder(sys, sys.join(where().outbox, jobId));
    if (!job || job.finished) return;
    if (q.order.includes(jobId)) q = dequeue(q, jobId);
    clearStartError(jobId);
    await persist();
    await writeFinished(sys, job.dir, { jobId, ticketSha256: job.ticketSha256, outcome, exitCode: null, attempt: Math.max(1, q.runs[jobId]?.attempt ?? 1), now: now() });
    await refresh();
  }
  /** An interrupted run that won't be resumed: mark it cancelled; anything it made is kept. */
  const stop = (jobId) => mark(jobId, 'cancelled');
  /** The copy-prompt fallback: Matt ran Claude Code himself and it's done. */
  const done = (jobId) => mark(jobId, 'completed');

  async function setPaused(paused) {
    q = { ...q, paused, ...(paused ? {} : { checkpoint: null }) };
    await persist();
    changed('paused');
    if (!paused) await kick();
  }

  /** A whole unit's stopped jobs go back in line, each in its place in the build order, as fresh runs. */
  async function retryRun(runId) {
    const r = q.units?.[runId];
    if (!r) return 0;
    let n = 0;
    for (const id of r.jobs) {
      const job = jobs.find((x) => x.ticket.jobId === id);
      if (!job || run?.jobId === id || q.order.includes(id) || !RETRY_IN_RUN.includes(statusOf(job).key)) continue;
      q = requeueInRun(q, id);
      q.runs[id] = { ...q.runs[id], resume: false };
      n += 1;
    }
    if (!n) return 0;
    await persist();
    await refresh();
    await kick();
    return n;
  }

  /**
   * Change the model a job runs with next: any job not running now (waiting, interrupted, stopped). A resume
   * keeps its conversation and goes on in the new model. '' goes back to Claude Code's own setting.
   */
  async function setModel(jobId, model) {
    if (run?.jobId === jobId) return false;
    const m = cleanModel(model);
    const { model: _old, ...rest } = q.runs[jobId] ?? { attempt: 0 };
    q = { ...q, runs: { ...q.runs, [jobId]: m ? { ...rest, model: m } : rest } };
    await persist();
    changed('model');
    return true;
  }
  /** The model a job runs with, '' for Claude Code's own setting. */
  const modelOf = (jobId) => cleanModel(q.runs[jobId]?.model);

  /** Cancel the jobs of a whole unit still waiting in line. The one running, if any, carries on. */
  async function cancelRun(runId) {
    const r = q.units?.[runId];
    if (!r) return 0;
    const waiting = r.jobs.filter((id) => q.order.includes(id));
    for (const id of waiting) await cancel(id);
    return waiting.length;
  }

  return {
    refresh, submit, kick, finish, cancel, retry, resume, stop, done, setPaused, retryRun, cancelRun, setModel, modelOf,
    write: (d) => run?.proc.write(d),
    resize: (cols, rows) => run?.proc.resize(cols, rows),
    get queue() { return q; },
    get jobs() { return jobs; },
    get running() { return run?.jobId ?? null; },
    output: (id) => out.get(id) ?? '',
    statusOf,
    actionsOf: (job) => jobActions(statusOf(job).key),
  };
}
