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
 * closed with /exit, as if Matt had pressed Finished (run/closing.mjs sees it through). Off in Settings, Matt presses
 * Finished himself.
 *
 * A deck Matt marked "Pictures: Codex makes them" runs in three stages in one run (run/pictures.mjs):
 * build (Claude Code), pictures (Codex, from Content Factory's own script) and place (the same Claude
 * Code session, resumed). finished.json is written once, after the last stage.
 *
 * The finish check: a run that says it is done is handed over as completed only when every required file
 * is in the job folder and WorkWork's template check passes (scripts/check_factory_template.py). Otherwise
 * it is marked failed with the reason, and Resume tells the creator what to put right.
 *
 * Then the document check (run/doccheck.mjs) looks inside the files, whatever type they are. Either check sends the
 * job back to its creator once by itself. What the document check still finds after that never holds a job: it is
 * kept with the job and Review shows it. */
import { createJobFolder, writeFinished, setAsideFinished, readJobFolder, listJobs, jobStatus, jobActions, codexCommandLine, providerOf, claudeCommandLine, cleanModel, newSessionId, trustCovers, trustKey, claudeConfigPath, enqueue, dequeue, nextJob, started, holdBefore, isHeld, stopAtCheckpoint, addToRun, requeueInRun, RETRY_IN_RUN, FILES } from './runner.mjs';
import { DONE_FILE } from '../create/job.mjs';
import { SCRIPT as DOC_SCRIPT, CHECK_SCRIPT, CHECK_RESULT, checkCommand, readCheck, stopWords } from './doccheck.mjs';
import { withHelperModels, withNames } from '../content/prompt.mjs';
import { withStanding } from '../create/standing.mjs';
import { closer } from './closing.mjs';
import { findSessionDir, modelSince, readTranscript } from './crew.mjs';
import { DIR as PIC_DIR, FILES as PIC, checkRequest, planFile, pictureScript, pictureCommandLine, checkMade, placePrompt, cleanCap, cleanPromptText, limitReset, resetWords, RESET_MARGIN_MS, MAX_AUTO_WAITS, triedAndNotMade } from './pictures.mjs';

/** WorkWork's template check, from the WorkWork folder. */
const TEMPLATE_SCRIPT = 'scripts/check_factory_template.py';

/** A document's picture style, kept with the run (SHULL-CHG-0190); nothing for a deck. */
const pictureKind = (p) => (p?.doc ? { doc: true, style: String(p.style ?? ''), styleName: String(p.styleName ?? '').slice(0, 40), styleText: cleanPromptText(p.styleText).slice(0, 800), ...(p.greyscale === true ? { greyscale: true } : {}) } : {});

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
 * @param {() => Promise<void>} [o.still]  resolves once nothing a job runs on is being brought up to date: none starts before
 * @param {() => string} [o.usual]  the kind of Claude model a job runs with when none was picked for it (runner usualModel)
 */
export function createControl({ sys, pty, where, saveQueue, queue, onChange = () => {}, onData = () => {}, size = () => ({ cols: 120, rows: 32 }), now = () => new Date(), autoFinish = () => true, standing = () => [], still = async () => {}, usual = () => 'opus', quietMs = 8000, pollMs = 3000, waitPollMs = 60000 }) {
  let q = queue;
  let jobs = [], loaded = false;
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

  const statusOf = (job) => jobStatus(job, { running: run?.jobId === job.ticket.jobId, queued: q.order.includes(job.ticket.jobId), started: !!q.runs[job.ticket.jobId]?.startedAt, waiting: q.runs[job.ticket.jobId]?.pictures?.stage === 'waiting' && !job.finished ? (resetWords(q.runs[job.ticket.jobId].pictures.resetAt ?? '', now()) || true) : false });

  /**
   * Every job in the outbox. A saved one stays as it was read: File Butler is done with its folder, and the list only
   * grows. An outbox that can't be read just now leaves the jobs as they are.
   */
  async function readJobs() {
    const saved = new Map(jobs.filter((j) => statusOf(j).final).map((j) => [j.dir, j]));
    const now = await listJobs(sys, where().outbox, (dir) => saved.get(dir));
    loaded ||= !!now;
    return now ?? jobs;
  }

  async function refresh() {
    jobs = await readJobs();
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
    const provider = providerOf(opts.provider);
    const noted = ticket.resources?.every((r) => r.intent === 'new') ? withStanding(prompt, standing(ticket)) : prompt;
    const text = withNames(provider === 'claude' && opts.helperModels ? withHelperModels(noted, opts.helperModels) : noted);
    const { dir } = await createJobFolder(sys, outbox, ticket, text, { copies: opts.copies ?? [], references: opts.references ?? [], pagePlan: opts.pagePlan ?? null });
    q = enqueue(q, ticket.jobId);
    const model = cleanModel(opts.model);
    if (provider === 'codex') q.runs[ticket.jobId] = { ...q.runs[ticket.jobId], provider };
    if (model) q.runs[ticket.jobId] = { ...q.runs[ticket.jobId], model };
    // Pictures by Codex: Matt picked it for this deck or document. Kept with the run, outside the ticket.
    if (opts.pictures) q.runs[ticket.jobId] = { ...q.runs[ticket.jobId], pictures: { ...pictureKind(opts.pictures), cap: cleanCap(opts.pictures.cap), stage: 'build' } };
    if (opts.hold) q = holdBefore(q, ticket.jobId);
    if (opts.run) q = addToRun(q, opts.run, ticket.jobId, now());
    await persist();
    await refresh();
    await kick();
    return dir;
  }

  // One job at a time: a start in progress (still writing the queue, before the run exists) counts.
  let starting = null, going = false;
  async function kick() {
    if (starting) return starting;
    if (!nextJob(q, run?.jobId)) return;
    starting = startNext();
    let outcome;
    try { outcome = await starting; } finally { starting = null; }
    // A job that couldn't be set up left the line with its reason: the next one goes now.
    if (outcome === 'skipped') return kick();
  }
  async function startNext() {
    await still();
    const id = nextJob(q, run?.jobId); // the line may have changed meanwhile
    if (!id) return;
    // A checkpoint: pause here, so Matt checks what came before. Resume starts this job.
    if (isHeld(q, id)) { q = stopAtCheckpoint(q, id); await persist(); changed('checkpoint'); return; }
    going = true;
    try { return await start(id); } finally { going = false; }
  }

  async function start(jobId) {
    const { outbox, workwork, claude } = where();
    const dir = sys.join(outbox, jobId);
    const job = await readJobFolder(sys, dir);
    if (!job) {
      q = dequeue(q, jobId);
      // A job waiting for the ChatGPT limit whose folder is gone stops waiting, so the wake never puts it back.
      if (q.runs[jobId]?.pictures?.stage === 'waiting') q.runs[jobId] = { ...q.runs[jobId], pictures: { ...q.runs[jobId].pictures, stage: 'skipped', resetAt: null, why: 'Its job folder is gone.' } };
      await persist();
      changed('missing');
      return 'skipped';
    }
    const prev = q.runs[jobId] ?? { attempt: 0 };
    const codex = providerOf(prev.provider) === 'codex';
    if (codex && !(await sys.readText(sys.join(workwork, 'AGENTS.md')).catch(() => '')).includes('factory-template-v1')) {
      q = dequeue(q, jobId);
      q.runs[jobId] = { ...prev, startError: { at: now().toISOString(), message: 'Update Ember for Codex document creation, then retry.' } };
      await persist();
      await refresh();
      return 'skipped';
    }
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
      if (!(codex && resume && ['waiting', 'pictures'].includes(prev.pictures?.stage)) && await sys.exists(donePath)) await sys.rename(donePath, sys.join(dir, `.done-attempt-${prev.attempt || 1}-${Date.now()}.json`));
      // A fresh start (not a resume) of a deck with Codex pictures begins again at the build: the
      // last attempt's pictures folder is kept aside, never deleted.
      step = 'its pictures folder';
      if (prev.pictures && !resume && (await sys.exists(sys.join(dir, PIC_DIR)))) {
        await sys.rename(sys.join(dir, PIC_DIR), sys.join(dir, `.pictures-attempt-${prev.attempt || 1}-${Date.now()}`));
      }
      // A job that waited for the ChatGPT limit sets the last results aside, so a run that stops before it writes
      // its own is never read as the old limit again.
      step = 'its picture results';
      const res = sys.join(dir, PIC_DIR, PIC.results);
      if (resume && prev.pictures?.stage === 'waiting' && (await sys.exists(res))) await sys.rename(res, sys.join(dir, PIC_DIR, `.results-attempt-${prev.attempt || 1}-${Date.now()}.json`));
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
    if (q.runs[jobId].checkFailed) { const { checkFailed: _old, ...rest } = q.runs[jobId]; q.runs[jobId] = rest; }
    if (!resume && q.runs[jobId].docReturned) { const { docReturned: _old, ...rest } = q.runs[jobId]; q.runs[jobId] = rest; }
    const model = modelOf(jobId);
    { const { ranOn: _old, ...rest } = q.runs[jobId]; q.runs[jobId] = model ? { ...rest, model } : rest; }
    await writeDocScript(dir).catch(() => {}); // written again before the check; without it the run is only not told about it
    // Which stage this run starts at: a resumed picture or place stage carries on there, a job that waited for the
    // ChatGPT limit makes the rest of its pictures, anything else builds.
    const stage = prev.pictures && resume && ['pictures', 'place', 'waiting'].includes(prev.pictures.stage) ? (prev.pictures.stage === 'waiting' ? 'pictures' : prev.pictures.stage) : 'build';
    q.runs[jobId] = { ...q.runs[jobId], resume: false, ...(prev.pictures ? { pictures: stage === 'build' ? { ...pictureKind(prev.pictures), cap: prev.pictures.cap, stage } : { ...prev.pictures, stage } } : {}) };
    await persist();
    const attempt = q.runs[jobId].attempt;
    // Claude Code asks about every new folder a run adds, and each job has a new one. Once the outbox itself is
    // trusted, the folders inside it are covered, so the first run asks Claude Code's own trust question about
    // the outbox, once. Once that run ends by itself or with Finished, the queue remembers it was asked, so a "No"
    // never adds a second question to every job. A run cancelled or cut off before then asks again next time.
    // Only a build asks: the picture and place stages of a deck with Codex pictures come after one.
    const tk = trustKey(outbox, sys.platform);
    const askTrust = !codex && stage === 'build' && !!outbox && !q.trustAsked?.[tk] && !(await claudeTrusts(outbox));
    // Claude Code is asked to record the template check only when this WorkWork has the script.
    const template = codex || (await sys.exists(sys.join(workwork, TEMPLATE_SCRIPT)));
    const tail = codex ? '' : finishAsk(dir, template, resume ? prev.checkFailed : '');
    const line = stage === 'pictures' ? pictureCommandLine(sys.join(dir, PIC_DIR, PIC.script))
      : codex ? codexCommandLine({ platform: sys.platform, workwork, jobDir: dir, model, resume, ask: stage === 'place' ? placeAsk(dir, prev.pictures.doc) : '' })
      : stage === 'place' ? claudeCommandLine({ platform: sys.platform, claude, jobDir: dir, promptPath: sys.join(dir, FILES.prompt), sessionId, resume: true, model, ask: placeAsk(dir, prev.pictures.doc) + tail })
      : claudeCommandLine({ platform: sys.platform, claude, jobDir: dir, promptPath: sys.join(dir, FILES.prompt), sessionId, resume, model, trustDir: askTrust ? outbox : '', then: tail });
    // A job that waited in a paused queue can run on a newer WorkWork than its ticket records: say so.
    const made = job.ticket.workwork?.commit;
    const head = made && sys.exec ? await sys.exec('git rev-parse HEAD', { cwd: workwork, timeout: 15000 }).then((r) => (r.code === 0 ? r.stdout.trim() : null), () => null) : null;
    const moved = head && head !== made ? `\x1b[33mEmber has moved on since this job was made (${made.slice(0, 7)} → ${head.slice(0, 7)}); it runs on ${head.slice(0, 7)}.\x1b[0m\r\n` : null;
    run = { jobId, codex, template, ticket: job.ticket, proc: null, attempt, ticketSha256: job.ticketSha256, dir, how: null, heard: Date.now(), close: null, stage, sessionId, model, claude, workwork, trustAsked: askTrust ? tk : null };
    out.set(jobId, '');
    if (job.ticket.workwork?.commit && job.ticket.workwork.pulled === false) keepOut(jobId, '\x1b[33mEmber wasn\'t brought up to date for this job; it runs on the copy on this computer.\x1b[0m\r\n');
    if (moved) keepOut(jobId, moved);
    if (askTrust) keepOut(jobId, `\x1b[33mOne time only: Claude Code will ask whether you trust the Content Factory outbox folder. If you trust it, choose "Yes, I trust this folder", and later jobs won't ask about their own folders.\x1b[0m\r\n`);
    await launch(run, line);
    changed('started');
  }

  /** One terminal for one stage of a run. Events from an earlier stage's terminal are ignored. */
  async function launch(r, line) {
    const { cols, rows } = size();
    const proc = pty.spawn(undefined, [], { cols, rows, cwd: r.workwork });
    r.proc = proc; r.heard = Date.now();
    r.close = closer(proc, { quietMs, onForce: () => { r.forced = true; say(r, "The session didn't close by itself, so its terminal was ended. The job goes on."); } });
    clearInterval(r.watch);
    r.watch = setInterval(() => watchDone(r), pollMs);
    proc.onData((d) => { if (r.proc === proc) r.close.hear(d); keepOut(r.jobId, d); });
    proc.onError((e) => { keepOut(r.jobId, `\r\n\x1b[31m${String(e?.message ?? e)}\x1b[0m\r\n`); ended(r.jobId, null, proc); });
    proc.onExit(({ exitCode }) => ended(r.jobId, exitCode, proc));
    await proc.write(`${line}\r`);
  }

  /** The line that sends a finished run back to its creator with what the finish check found. */
  function returnLine(r, why) {
    const doc = q.runs[r.jobId]?.pictures?.doc;
    const ask = r.stage === 'place' ? placeAsk(r.dir, doc) : '';
    if (r.codex) return codexCommandLine({ platform: sys.platform, workwork: r.workwork, jobDir: r.dir, model: r.model, resume: true, ask: `${ask || 'Continue from existing files. Check what is already complete first.'}${finishAsk(r.dir, false, why)}` });
    return claudeCommandLine({ platform: sys.platform, claude: r.claude, jobDir: r.dir, promptPath: sys.join(r.dir, FILES.prompt), sessionId: r.sessionId, resume: true, model: r.model, ...(ask ? { ask: ask + finishAsk(r.dir, r.template, why) } : { then: finishAsk(r.dir, r.template, why) }) });
  }
  const placeAsk = (dir, doc) => `Carry on with this job: Codex has made the ${doc ? "document's" : "deck's"} pictures. Follow ${sys.join(dir, PIC_DIR, PIC.place)}.`;
  const say = (r, text, tone = 33) => keepOut(r.jobId, `\r\n\x1b[${tone}m${text}\x1b[0m\r\n`);
  const setPictures = async (jobId, patch) => { q.runs[jobId] = { ...q.runs[jobId], pictures: { ...q.runs[jobId]?.pictures, ...patch } }; await persist(); };
  const writeJson = async (dir, name, obj) => {
    const tmp = sys.join(dir, `.${name}.${Date.now().toString(36)}.tmp`);
    await sys.writeText(tmp, `${JSON.stringify(obj, null, 2)}\n`);
    await sys.rename(tmp, sys.join(dir, name));
  };
  /** The words a run's terminal and the Queue use for when a waiting job goes on. */
  const resetLine = (resetAt) => (resetAt ? `about ${resetWords(resetAt, now())}` : 'when you press Make the rest now');
  /** What a job keeps when its pictures stop early. */
  const kept = (pic) => (pic?.doc ? 'The document stands as built.' : 'The deck keeps its plain dark grounds.');
  /** The done marker the build stage wrote would close the place stage at once: keep it aside. */
  const doneAside = async (r) => {
    const p = sys.join(r.dir, DONE_FILE);
    if (await sys.exists(p)) await sys.rename(p, sys.join(r.dir, `.done-${r.stage}-${Date.now()}.json`));
  };

  /**
   * After a stage of a deck with Codex pictures: the next stage's command line, or null when the run
   * ends here. Every way it ends early says why in the terminal, and the deck stays as built.
   */
  async function nextStage(r, exitCode) {
    const pic = q.runs[r.jobId]?.pictures;
    if (!pic || r.how === 'cancel') return null;
    const pdir = sys.join(r.dir, PIC_DIR);
    if (r.stage === 'build') {
      if (exitCode !== 0) return null;
      const stop = async (why) => { say(r, `${why} ${kept(pic)}`); await setPictures(r.jobId, { stage: 'skipped', why }); return null; };
      if (sys.platform !== 'win32') return stop('Codex pictures run on Windows only for now, so none were made.');
      // Past the build already (a plan exists): Codex never runs a second time for the same attempt.
      if (await sys.exists(sys.join(pdir, PIC.plan))) return stop('The pictures for this attempt were already asked for once, so Codex was not run again.');
      let json = null;
      try { json = JSON.parse((await sys.readText(sys.join(pdir, PIC.request))).replace(/^\uFEFF/, '')); } catch { /* none */ }
      if (!json) return stop("The creator didn't leave the picture list, so no pictures were made.");
      // A document may need no picture at all: an empty list is Claude Code's choice, not a failure.
      if (pic.doc && Array.isArray(json.pictures) && !json.pictures.length && json.schema === 'shull.pictures/1') {
        say(r, 'The creator asked for no pictures, so Codex was not run. The document stands as built.', 36);
        await setPictures(r.jobId, { stage: 'skipped', none: true, why: 'Claude Code asked for no pictures.' });
        return null;
      }
      if (pic.doc && !pic.styleText) return stop('The picture style for this job has no words, so no pictures were made.');
      const { take, over, problems, style } = checkRequest(json, pic.cap, { styleText: pic.doc ? pic.styleText : null });
      for (const p of problems) say(r, p);
      if (!take.length) return stop('The picture list has nothing Codex can make, so no pictures were made.');
      // made/ must hold only what Codex makes: anything already there is kept aside, never counted as Codex's.
      const madeDir = sys.join(pdir, 'made');
      if (await sys.exists(madeDir)) await sys.rename(madeDir, sys.join(pdir, `.made-before-codex-${Date.now()}`));
      await writeJson(pdir, PIC.plan, planFile({ jobId: r.jobId, style, take, cap: pic.cap, greyscale: pic.greyscale === true }));
      await sys.writeText(sys.join(pdir, PIC.script), pictureScript());
      if (!r.codex) await doneAside(r); // Codex may finish without pictures. Archive before placement instead.
      r.stage = 'pictures';
      await setPictures(r.jobId, { stage: 'pictures', planned: take.length, over: over.map((p) => p.file), problems });
      say(r, `${pic.doc ? 'Document' : 'Deck'} built. Codex now makes ${take.length} picture${take.length === 1 ? '' : 's'} on your ChatGPT plan${over.length ? ` (${over.length} more are over this ${pic.doc ? 'document' : 'deck'}'s limit of ${cleanCap(pic.cap)})` : ''}.`, 36);
      return pictureCommandLine(sys.join(pdir, PIC.script));
    }
    if (r.stage === 'pictures') {
      const { checked, missing, stopped, results } = await checkMade(sys, r.dir);
      const planned = pic.planned ?? checked.length + missing.length;
      const over = (pic.over ?? []).map((file) => ({ file }));
      await writeJson(pdir, PIC.checked, { schema: 'shull.picture-check/1', checked, missing, over: pic.over ?? [], stopped });
      // The ChatGPT limit was reached with pictures still to make: the job waits for the reset instead of finishing
      // without them (Matt, 2026-12-15). It never buys anything. After MAX_AUTO_WAITS limits in a row with no new
      // picture, it stops going on by itself and waits for Matt's Make the rest now.
      // Only pictures not made at all count: one made but failing the checks is never made again.
      const toMake = missing.filter((p) => p.why === 'not made' && !(pic.gaveUp ?? []).includes(p.file) && !triedAndNotMade(results).includes(p.file));
      if (results?.limit && toMake.length && r.how !== 'cancel') {
        const progress = checked.length > (pic.madeAtWait ?? -1);
        const waits = progress ? 1 : (pic.waits ?? 0) + 1;
        const reset = waits > MAX_AUTO_WAITS ? null : limitReset(results.limit.text, results.limit.at ?? results.finishedAt ?? now());
        // A picture Codex tried and didn't make before the limit is never tried again: plan.json says to skip it.
        const gaveUp = [...new Set([...(pic.gaveUp ?? []), ...triedAndNotMade(results)])];
        if (gaveUp.length) {
          try { const plan = JSON.parse((await sys.readText(sys.join(pdir, PIC.plan))).replace(/^\uFEFF/, '')); await writeJson(pdir, PIC.plan, { ...plan, skip: gaveUp }); } catch { /* the plan stays as it was */ }
        }
        await setPictures(r.jobId, { stage: 'waiting', made: checked.length, planned, waits, madeAtWait: checked.length, gaveUp, resetAt: reset ? reset.toISOString() : null, limitText: String(results.limit.text ?? '').slice(0, 300), waitingSince: now().toISOString() });
        say(r, `Your ChatGPT limit was reached with ${checked.length} of ${planned} picture${planned === 1 ? '' : 's'} made. This job waits in the Queue and makes the rest ${resetLine(reset && reset.toISOString())}, then finishes as usual. Nothing was bought.`, 33);
        return { wait: true };
      }
      const stoppedWhy = results?.limit ? 'Codex reached your ChatGPT limit, and no picture was left that it could make.' : stopped;
      if (!checked.length) {
        const why = stoppedWhy ?? 'Codex made no usable picture.';
        say(r, `${why} ${kept(pic)}`);
        await setPictures(r.jobId, { stage: 'skipped', made: 0, why });
        return null;
      }
      await sys.writeText(sys.join(pdir, PIC.place), placePrompt({ jobFolder: r.dir, sep: sys.sep, checked, missing, over, stopped: stoppedWhy, doc: pic.doc ? { name: pic.styleName || 'chosen', greyscale: pic.greyscale === true } : null }));
      await doneAside(r);
      r.stage = 'place';
      await setPictures(r.jobId, { stage: 'place', made: checked.length, notMade: missing.map((p) => ({ file: p.file, why: p.why })), stopped: stoppedWhy });
      say(r, `${checked.length} of ${planned} picture${planned === 1 ? '' : 's'} made. The creator now has the Auditor check them and places the ones that pass.`, 36);
      if (r.codex) return codexCommandLine({ platform: sys.platform, workwork: r.workwork, jobDir: r.dir, model: r.model, ask: placeAsk(r.dir, pic.doc) });
      return claudeCommandLine({ platform: sys.platform, claude: r.claude, jobDir: r.dir, promptPath: sys.join(r.dir, FILES.prompt), sessionId: r.sessionId, resume: true, model: r.model, ask: placeAsk(r.dir, pic.doc) + finishAsk(r.dir, r.template) });
    }
    return null;
  }

  // Only run the verifier from the WorkWork checkout. No job filenames or model
  // output become shell syntax. The encoded argument is UTF-8 on both platforms.
  const pythonExe = () => { const { python } = where(); return ['py -3', 'python', 'python3'].includes(python) ? python : sys.platform === 'win32' ? 'py -3' : 'python3'; };
  const templateCommand = (dir) => {
    return `${pythonExe()} -B -X utf8 ${TEMPLATE_SCRIPT} --encoded-job ${btoa(String.fromCharCode(...new TextEncoder().encode(dir)))}`;
  };
  async function verifyTemplate(dir) {
    const result = await sys.exec(templateCommand(dir), { cwd: where().workwork, timeout: 90000 });
    if (result.code !== 0 || !result.stdout?.includes('Template check passed')) {
      throw new Error((result.stderr || result.stdout || 'The template check failed.').trim().slice(-500));
    }
  }

  const writeDocScript = (dir) => sys.writeText(sys.join(dir, CHECK_SCRIPT), DOC_SCRIPT);

  /**
   * The document check. Its answer is kept in the job folder for Review, with the attempt it belongs to. It never
   * throws: a computer that can't run it gets {error}, which Review says, and the job goes on.
   */
  async function documentCheck(jobId, dir, ticketSha256, attempt) {
    let check;
    try {
      await writeDocScript(dir);
      check = readCheck(await sys.exec(checkCommand(pythonExe(), dir), { cwd: where().workwork, timeout: 90000 }));
    } catch (e) { check = { error: String(e?.message ?? e).slice(0, 300) }; }
    try { await writeJson(dir, CHECK_RESULT, { jobId, ticketSha256, attempt, at: now().toISOString(), ...check }); } catch { /* Review says it wasn't checked */ }
    return check;
  }

  /**
   * What Claude Code is told about the finish check, after its instruction. The session runs the record
   * command, not the Auditor, who writes to reports/ only. `failed`: why the last run's check stopped it.
   * No double quotes: Windows PowerShell 5.1 drops them from a program's arguments.
   */
  function finishAsk(dir, template, failed = '') {
    const why = String(failed ?? '').replace(/[^\p{L}\p{N} .,:;()/_-]+/gu, ' ').replace(/ +/g, ' ').trim().slice(0, 700);
    return (why ? ` The finish check stopped this job last time: ${why}${/[.]$/.test(why) ? '' : '.'} Put that right first.` : '')
      + ` Before the Auditor's last look, run the Python script ${CHECK_SCRIPT} in the job folder, from the WorkWork folder, with ${pythonExe()} -B -X utf8, and put right every line that starts with FIX.`
      + (template ? ` Before writing ${DONE_FILE}, once the Auditor has passed the finished files, run this yourself from the WorkWork folder: ${templateCommand(dir)} --record templates/PATH, where templates/PATH is the WorkWork builder or template file you really used (for a worksheet, templates/worksheet/build_worksheet_docx.py). It must say Template check passed. If a file changes after that, have it audited and run it again. Content Factory runs the same check before it hands the job over.` : '');
  }

  /** The ticket's required files that aren't in the job folder. */
  async function missingFiles(dir, ticket) {
    const gone = [];
    for (const o of ticket.resources.flatMap((x) => x.outputs)) {
      if (o.required !== false && !(await sys.exists(sys.join(dir, o.expectedName)))) gone.push(o.expectedName);
    }
    return gone;
  }
  const missingWords = (gone) => `${gone.length === 1 ? 'A required file is' : `${gone.length} required files are`} missing: ${gone.slice(0, 4).join(', ')}${gone.length > 4 ? ' and more' : ''}.`;

  // An interactive CLI can exit successfully even if the user only opened it and quit.
  async function codexComplete(dir, ticket, check = false) {
    try {
      const marker = JSON.parse((await sys.readText(sys.join(dir, DONE_FILE))).replace(/^\uFEFF/, ''));
      if (marker?.done !== true || !ticket) return false;
      if ((await missingFiles(dir, ticket)).length) return false;
    } catch { return false; }
    if (check) await verifyTemplate(dir);
    return true;
  }

  /**
   * The finish check, for a stage that ended normally. Throws the reason it can't be handed over. Claude Code
   * needs no done marker: without one, its session ends normally only when Matt presses Finished or types /exit.
   */
  async function finishCheck(r) {
    if (r.codex) {
      if (!(await codexComplete(r.dir, r.ticket, true))) throw new Error('Codex closed before the completion marker and required files were ready.');
      return;
    }
    const gone = await missingFiles(r.dir, r.ticket);
    if (gone.length) throw new Error(missingWords(gone));
    if (r.template) await verifyTemplate(r.dir);
  }

  /** Close a run whose last step is done, once the terminal has gone quiet, and see that it closes. */
  async function watchDone(r) {
    if (run !== r || r.checking) return;
    r.checking = true;
    try {
      if (r.close.on) { await r.close.step(); return; }
      if (r.stage === 'pictures' || !autoFinish() || Date.now() - r.heard < quietMs) return;
      if (run !== r || !(await sys.exists(sys.join(r.dir, DONE_FILE)))) return;
      if (r.codex && !(await codexComplete(r.dir, r.ticket))) return;
      if (run !== r) return;
      keepOut(r.jobId, '\r\n\x1b[32mThe job says it is done. Closing the session so Nest can check the files.\x1b[0m\r\n');
      await r.close.start();
      changed('closing');
    } finally { r.checking = false; }
  }

  let ending = null;
  async function ended(jobId, exitCode, proc = null) { // exitCode may be cleared below if the next stage can't start
    if (!run || run.jobId !== jobId || ending) return;
    const r = run;
    if (proc && r.proc && proc !== r.proc) return; // an earlier stage's terminal
    clearInterval(r.watch);
    // It was told to close and its terminal had to be ended: the files say whether the job is finished, as after /exit.
    if (r.forced && r.how !== 'cancel') exitCode = 0;
    r.forced = false;
    ending = (async () => {
      // The trust question was put and the build went on past it: it isn't asked again, whatever the answer.
      if (r.trustAsked && r.how !== 'cancel' && Number.isInteger(exitCode)) { q = { ...q, trustAsked: { ...(q.trustAsked ?? {}), [r.trustAsked]: now().toISOString() } }; r.trustAsked = null; }
      let checkFailed = '';
      if (r.stage !== 'pictures' && !r.how && exitCode === 0) {
        try {
          await finishCheck(r);
          if (r.template) say(r, 'The template check passed.', 32);
        } catch (err) {
          checkFailed = String(err?.message ?? err).slice(-500);
        }
        if (!checkFailed) {
          const check = await documentCheck(jobId, r.dir, r.ticketSha256, r.attempt);
          const why = stopWords(check);
          if (check.error) say(r, `The document check couldn't run: ${check.error}. The job goes on without it.`);
          else if (!why) say(r, 'Document check passed.', 32);
          // Sent back once. After that Review shows what is left, and Matt decides.
          else if (q.runs[jobId]?.docReturned) say(r, `The document check still finds: ${why} Review shows it too.`);
          else { checkFailed = why.slice(0, 700); q.runs[jobId] = { ...q.runs[jobId], docReturned: true }; }
        }
      }
      // A run that said it was done goes back to its creator once, by itself, with the reason.
      if (checkFailed && !r.sentBack && !r.how && autoFinish() && (await sys.exists(sys.join(r.dir, DONE_FILE)))) {
        r.sentBack = true;
        try {
          await persist();
          await doneAside(r);
          say(r, `The finish check found something, so the job goes back to its creator once: ${checkFailed}`);
          await launch(r, returnLine(r, checkFailed));
          changed('stage');
          return;
        } catch (e) { say(r, `It couldn't be sent back by itself: ${String(e?.message ?? e).slice(0, 200)}`, 31); }
      }
      if (checkFailed) {
        const message = `${checkFailed}${/[.]$/.test(checkFailed) ? '' : '.'} Resume to correct the files and repeat the audit.`;
        q.runs[jobId] = { ...q.runs[jobId], startError: { at: now().toISOString(), message }, checkFailed };
        say(r, message, 31);
        if (r.codex) exitCode = 1;
      }
      let next = null;
      try { if (!checkFailed) next = await nextStage(r, exitCode); } catch (e) { say(r, `The picture step stopped: ${String(e?.message ?? e).slice(0, 200)}. ${kept(q.runs[jobId]?.pictures)}`); await setPictures(r.jobId, { stage: 'skipped', why: 'error' }).catch(() => {}); }
      // Paused for the ChatGPT limit: no finished marker, so File Butler waits too; the next job in line goes now.
      if (next?.wait) {
        q.runs[jobId] = { ...q.runs[jobId], endedAt: now().toISOString() };
        await persist();
        jobs = await readJobs();
        run = null;
        changed('waiting');
        await kick();
        return;
      }
      if (next && r.how !== 'cancel') {
        try { await launch(r, next); changed('stage'); return; } catch (e) {
          say(r, `The next step couldn't start: ${String(e?.message ?? e).slice(0, 200)}. Press Resume to try it again.`, 31);
          exitCode = null; r.launchFailed = true;
        }
      }
      // The picture stage never fails the job: the deck was built before it, so the run completed.
      const outcome = r.how === 'cancel' ? 'cancelled' : r.launchFailed || checkFailed ? 'failed' : r.stage === 'pictures' || exitCode === 0 ? 'completed' : 'failed';
      // A place stage that was cancelled or stopped keeps its stage, so Resume carries on placing and never runs Codex again.
      if (q.runs[jobId]?.pictures && r.stage === 'place' && outcome === 'completed') {
        let review = null;
        try { review = JSON.parse((await sys.readText(sys.join(r.dir, PIC_DIR, PIC.review))).replace(/^\uFEFF/, '')); } catch { /* not written */ }
        const list = (v) => (Array.isArray(v) ? v : []);
        await setPictures(jobId, { stage: 'done', placed: review ? list(review.placed).length : null, rejected: review ? list(review.rejected).map((x) => ({ file: String(x?.file ?? ''), reason: String(x?.reason ?? '').slice(0, 300) })) : null });
      }
      const ranOn = r.codex ? '' : await versionOf(r); // before the marker: the queue is saved right behind it
      await writeFinished(sys, r.dir, { jobId, ticketSha256: r.ticketSha256, outcome, exitCode: !r.codex && Number.isInteger(exitCode) ? exitCode : null, attempt: r.attempt, now: now() });
      // How long a finished run took, so the progress estimate learns from this computer's own history.
      const made = jobs.find((x) => x.ticket.jobId === jobId);
      q.runs[jobId] = { ...q.runs[jobId], ...(r.codex ? { codexExitCode: exitCode } : ranOn ? { ranOn } : {}), outcome, endedAt: now().toISOString(), files: made ? made.ticket.resources.flatMap((x) => x.outputs).length : undefined };
      await persist();
      // Read the folder before letting go of the run, so the job never shows as Interrupted between.
      jobs = await readJobs();
      run = null;
      changed('ended');
      await kick();
    })();
    try { await ending; } finally { ending = null; }
  }

  /** The exact model a run ended on, from Claude Code's own log of it: what was asked for says only the kind. */
  async function versionOf(r) {
    try {
      const dir = await findSessionDir(sys, r.sessionId);
      return dir ? modelSince(readTranscript(await sys.readText(sys.join(dir, `${r.sessionId}.jsonl`))), q.runs[r.jobId].startedAt) : '';
    } catch { return ''; }
  }

  /** Ask Claude Code to end the way it ends by hand, so the finished marker is written. */
  async function finish() {
    if (run && run.stage !== 'pictures') await run.close?.start();
  }

  /** A job that stops for good no longer waits for the ChatGPT limit: the wake never puts it back. */
  function endWait(jobId, why) {
    const pic = q.runs[jobId]?.pictures;
    if (pic?.stage === 'waiting') q.runs[jobId] = { ...q.runs[jobId], resume: false, pictures: { ...pic, stage: 'skipped', resetAt: null, why } };
  }

  async function cancel(jobId) {
    if (run?.jobId === jobId) { run.how = 'cancel'; await run.proc.kill(); return; }
    if (q.runs[jobId]?.pictures?.stage === 'waiting' && !q.order.includes(jobId)) return mark(jobId, 'cancelled');
    if (q.order.includes(jobId)) {
      endWait(jobId, 'You cancelled it.');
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
    if (outcome === 'completed' && q.runs[jobId]?.provider === 'codex' && !(await codexComplete(job.dir, job.ticket, true))) {
      throw new Error('The Codex job needs its required files and .done.json before handoff.');
    }
    // "I ran it myself" is Matt's own word that it's finished, so only the files are checked.
    if (outcome === 'completed' && q.runs[jobId]?.provider !== 'codex') {
      const gone = await missingFiles(job.dir, job.ticket);
      if (gone.length) throw new Error(`${missingWords(gone)} Nothing was handed over.`);
    }
    if (q.order.includes(jobId)) q = dequeue(q, jobId);
    endWait(jobId, outcome === 'cancelled' ? 'You stopped it.' : 'You marked it done.');
    clearStartError(jobId);
    await persist();
    const attempt = Math.max(1, q.runs[jobId]?.attempt ?? 1);
    if (outcome === 'completed') await documentCheck(jobId, job.dir, job.ticketSha256, attempt); // for Review; it holds nothing back
    await writeFinished(sys, job.dir, { jobId, ticketSha256: job.ticketSha256, outcome, exitCode: null, attempt, now: now() });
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

  /**
   * A job waiting for the ChatGPT limit, finished now with the pictures already made: Claude Code places them
   * (the place stage, resumed in the same session) and the job goes to File Butler. With none made, the document
   * goes as built.
   */
  const finishing = new Set();
  async function finishPictures(jobId) {
    const pic = q.runs[jobId]?.pictures;
    if (pic?.stage !== 'waiting' || run?.jobId === jobId || q.order.includes(jobId) || finishing.has(jobId)) return false;
    finishing.add(jobId);
    try { return await finishNow(jobId, pic); } finally { finishing.delete(jobId); }
  }
  async function finishNow(jobId, pic) {
    const dir = sys.join(where().outbox, jobId);
    const job = await readJobFolder(sys, dir);
    if (!job || job.finished) return false;
    const { checked, missing } = await checkMade(sys, dir);
    const why = 'You finished it before your ChatGPT limit reset.';
    if (!checked.length) {
      await setPictures(jobId, { stage: 'skipped', made: 0, why });
      await mark(jobId, 'completed');
      return { placed: 0 };
    }
    const over = (pic.over ?? []).map((file) => ({ file }));
    await sys.writeText(sys.join(dir, PIC_DIR, PIC.place), placePrompt({ jobFolder: dir, sep: sys.sep, checked, missing, over, stopped: why, doc: pic.doc ? { name: pic.styleName || 'chosen', greyscale: pic.greyscale === true } : null }));
    await setPictures(jobId, { stage: 'place', made: checked.length, notMade: missing.map((p) => ({ file: p.file, why: p.why })), stopped: why, resetAt: null });
    await again(jobId, true);
    return { placed: checked.length, paused: !!q.paused };
  }

  /** Waiting jobs whose ChatGPT limit has reset go back in line, to make the rest of their pictures. */
  async function wakeWaiting() {
    const due = Object.entries(q.runs).filter(([id, r]) => r?.pictures?.stage === 'waiting' && r.pictures.resetAt
      && now().getTime() >= new Date(r.pictures.resetAt).getTime() + RESET_MARGIN_MS && run?.jobId !== id && !q.order.includes(id) && !finishing.has(id)
      && jobs.some((j) => j.ticket.jobId === id && !j.finished));
    if (!due.length) return 0;
    for (const [id] of due) {
      q = requeueInRun(q, id);
      q.runs[id] = { ...q.runs[id], resume: true };
    }
    await persist();
    await refresh();
    changed('wake');
    await kick();
    return due.length;
  }
  // Checked every minute, and once soon after the window opens (a reset may have passed while it was closed).
  const waitTimer = setInterval(() => { wakeWaiting().catch(() => {}); }, waitPollMs);
  waitTimer?.unref?.();
  const firstWake = setTimeout(() => { wakeWaiting().catch(() => {}); }, Math.min(5000, waitPollMs));
  firstWake?.unref?.();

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
   * Change who makes a job, or the model it runs with next: any job not running now (waiting, interrupted, stopped).
   * A resume keeps its conversation and goes on in the new model. '' goes back to this computer's usual one.
   */
  async function setProvider(jobId, value, model = '') {
    const prev = q.runs[jobId];
    if (!prev || starting || run?.jobId === jobId || finishing.has(jobId) || prev.pictures?.stage === 'waiting') return false;
    const provider = providerOf(value);
    if (provider === providerOf(prev.provider)) return true;
    // A provider switch starts fresh, never resume a conversation from the other CLI.
    q.runs[jobId] = { ...prev, provider, model: cleanModel(model), sessionId: null, resume: false };
    await persist();
    changed('model');
    return true;
  }

  async function setModel(jobId, model) {
    if (run?.jobId === jobId) return false;
    const m = cleanModel(model);
    const { model: _old, ...rest } = q.runs[jobId] ?? { attempt: 0 };
    q = { ...q, runs: { ...q.runs, [jobId]: m ? { ...rest, model: m } : rest } };
    await persist();
    changed('model');
    return true;
  }
  /** The model a job runs with: the one picked for it, else this computer's usual one ('' for Codex's own setting). */
  const modelOf = (jobId) => cleanModel(q.runs[jobId]?.model) || (providerOf(q.runs[jobId]?.provider) === 'codex' ? '' : usual());

  /** Cancel the jobs of a whole unit still waiting in line. The one running, if any, carries on. */
  async function cancelRun(runId) {
    const r = q.units?.[runId];
    if (!r) return 0;
    const waiting = r.jobs.filter((id) => {
      if (run?.jobId === id || finishing.has(id)) return false;
      const job = jobs.find((item) => item.ticket.jobId === id);
      return q.order.includes(id) || (job && ['not-started', 'waiting-pictures'].includes(statusOf(job).key));
    });
    for (const id of waiting) {
      if (q.order.includes(id)) await cancel(id);
      else await stop(id);
    }
    return waiting.length;
  }

  return {
    refresh, submit, kick, finish, cancel, retry, resume, stop, done, setPaused, retryRun, cancelRun, setProvider, setModel, modelOf, finishPictures, wakeWaiting,
    /** Stop the timers (tests, or a window closing). */
    dispose: () => { clearInterval(waitTimer); clearTimeout(firstWake); },
    write: (d) => run?.proc.write(d),
    resize: (cols, rows) => run?.proc.resize(cols, rows),
    get queue() { return q; },
    get jobs() { return jobs; },
    /** The outbox has been read: until then `jobs` is empty because nobody looked yet. */
    get loaded() { return loaded; },
    get running() { return run?.jobId ?? null; },
    /** A job is running or being started: WorkWork must stay as it is. */
    get busy() { return !!run || going; },
    /** The stage the running job is at: 'build', 'pictures' or 'place' (decks with Codex pictures), else null. */
    get stage() { return run?.stage ?? null; },
    /** What the picture step did for a job, from its run record. */
    picturesOf: (jobId) => q.runs[jobId]?.pictures ?? null,
    output: (id) => out.get(id) ?? '',
    /** When the running job's terminal last said anything (ms), or null. */
    get heard() { return run?.heard ?? null; },
    statusOf,
    actionsOf: (job) => jobActions(statusOf(job).key),
  };
}
