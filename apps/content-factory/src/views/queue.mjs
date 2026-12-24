/* Generate, the queue's jobs and what is said about them (playbook C5). views/queuepage.mjs draws the Queue page.
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { APP } from '../core/name.mjs';
import { ready } from '../core/setup.mjs';
import { courseList } from '../core/workwork.mjs';
import { loadQueue, saveQueue, loadReviews, saveSettings } from '../core/settings.mjs';
import { createControl } from '../run/control.mjs';
import { providerOf, cleanModel } from '../run/runner.mjs';
import { MODELS, modelEntry, helperModels } from '../content/catalog.mjs';
import { checkTicket } from '../check.mjs';
import { buildTicket, canTicket, newJobId } from '../create/job.mjs';
import { PLAN_HEAD, planFile } from '../create/pageplan.mjs';
import { EXAM_LABEL, buildExamTicket } from '../create/exam.mjs';
import { filesDone } from '../run/progress.mjs';
import { standingFor } from '../create/standing.mjs';
import { submitButton, providerTabs, modelSelect } from '../core/ui.mjs';
import { earlierDocuments, earlierCopies } from '../create/earlier.mjs';
import { isHidden, canHide } from '../run/hidden.mjs';
import { listKey as keyFor, rowStatus } from '../run/queuelist.mjs';
import { reviewStatus } from '../review/review.mjs';
import { jobNews, askingIn, trayTip } from '../run/alerts.mjs';

export function install(app) {
  const { $, appIcon, currentUnit, esc, icon, keep, readCourses, renderMain, renderTabs, state, toast } = app;
  // From other parts of the page, looked up when called.
  const chosenFamily = (...a) => app.chosenFamily(...a);
  const currentExams = (...a) => app.currentExams(...a);
  const currentJob = (...a) => app.currentJob(...a);
  const examPickBar = (...a) => app.examPickBar(...a);
  const fail = (...a) => app.fail(...a);
  const isExam = (...a) => app.isExam(...a);
  const pickBar = (...a) => app.pickBar(...a);
  const pushStatus = (...a) => app.pushStatus(...a);
  const refreshMap = (...a) => app.refreshMap(...a);
  const renderReviewParts = (...a) => app.renderReviewParts(...a);

  /* ---------- generate, the queue and the terminal (playbook C5) ---------- */
  function generateButton(course, unit) {
    const fam = chosenFamily();
    if (!fam || !canTicket(fam.id, state.pack)) return '';
    const j = currentJob(course, unit);
    if (j.problems.length) return '<span class="muted">Fix what the preview says, then generate.</span>';
    const busyNow = state.ctl?.running;
    return `<span class="genwrap">${busyNow ? '<span class="muted">A job is running; this one waits its turn.</span>' : ''}${genButton('generate', busyNow)}</span>`;
  }

  async function startControl() {
    if (state.ctl || !ready(state.checks) || !state.desktop?.pty) return;
    state.reviews = await loadReviews(state.sys);
    const queue = await loadQueue(state.sys);
    state.ctl = createControl({
      sys: state.sys,
      pty: state.desktop.pty,
      queue,
      where: () => ({ outbox: state.checks.outbox.dir, workwork: state.checks.workwork.dir, claude: state.checks.claude.path, python: state.checks.python?.command }),
      saveQueue: (q) => saveQueue(state.sys, q),
      size: () => app.termSize(),
      autoFinish: () => state.settings.autoFinish !== false,
      standing: (ticket) => standingFor(state.settings, ticket),
      onChange: () => {
        // Drop a finished creator's question before drawing the next stage or announcing a new job.
        // The terminal poll can still be 1.5 seconds away. setAsking redraws the queue itself.
        if (state.asking && state.asking.id !== state.ctl.running) setAsking(null);
        else renderQueueParts();
        alerts(); badge(); renderReviewParts(); refreshMap(); pushStatus();
      },
      onData: (id, d) => app.termData(id, d),
      still: () => app.workStill(),
      usual: () => state.usualModel,
    });
    if (['queue', 'review'].includes(state.tab)) renderMain(); // the window opened on one of these
    await state.ctl.refresh().catch(fail);
    state.ctl.kick().catch(fail); // it waits until WorkWork is up to date
    if (state.tab === 'today') renderMain(); // its button waits for this
  }

  /** The dock badge: jobs running or waiting. */
  function badge() {
    const c = state.ctl;
    if (!c) return;
    const n = c.queue.order.length + (c.running ? 1 : 0);
    state.desktop?.app?.dock?.setBadge?.(n ? String(n) : '').catch(() => {});
  }

  /* ---------- alerts: what to say when Matt isn't looking (run/alerts.mjs) ---------- */
  let seenKeys = null, trayText = '';
  const looking = () => !document.hidden && document.hasFocus();
  const alertsOn = () => state.settings.alerts !== false;
  const jobName = (t) => { const x = jobTitle(t); return `${x.title} (${x.where})`; };
  /** On one of these screens he sees it happen, unless he is further down the Queue's list. */
  const inSight = (tabs) => tabs.includes(state.tab) && !(state.tab === 'queue' && $('#main').scrollTop > 200);
  /** A Windows notification when the window isn't in front; a message in the window when it is. */
  function tell(body, tone, tabs) {
    if (looking()) { if (!inSight(tabs)) toast(body, { tone: tone || 'info' }); return; }
    if (alertsOn()) state.desktop?.notification?.show?.({ body: body.slice(0, 300) })?.catch?.(() => {});
  }
  function alerts() {
    const c = state.ctl;
    if (!c) return;
    const jobs = c.jobs.map((j) => ({ id: j.ticket.jobId, name: jobName(j.ticket), key: c.statusOf(j).key }));
    const r = jobNews(seenKeys, jobs, { left: c.queue.order.length + (c.running ? 1 : 0) });
    seenKeys = r.seen;
    for (const n of r.news) tell(n.body, n.tone, ['queue', 'review']);
    tray();
  }
  /** The tray icon: what is going on, and one press brings the window back. It is what makes hiding the window safe. */
  async function tray() {
    const c = state.ctl, d = state.desktop;
    if (!d?.tray?.set) return;
    const run = c.running && c.jobs.find((x) => x.ticket.jobId === c.running);
    const text = trayTip({ running: run ? jobName(run.ticket) : '', waiting: c.queue.order.length, review: state.reviewCount || 0, asking: !!state.asking });
    if (text === trayText) return;
    trayText = text;
    const was = state.trayUp;
    try { state.trayUp = await d.tray.set({ icon: await appIcon(64), iconIsTemplate: false, toolTip: text, click: () => d.window.show().catch(() => {}) }) === true; } catch { state.trayUp = false; trayText = ''; }
    if (was !== state.trayUp) renderQueueParts();
  }
  /** A creator that asked something waits until it is answered: say so once its terminal has been quiet for 6 seconds. */
  function watchForQuestions() {
    const c = state.ctl, id = c?.running ?? null;
    if (!id) { setAsking(null); return; }
    if (Date.now() - c.heard < 6000 && state.asking?.id !== id) return;
    const q = askingIn(c.output(id));
    setAsking(q ? { id, q } : null);
  }
  function setAsking(a) {
    if ((state.asking?.q ?? '') === (a?.q ?? '') && state.asking?.id === a?.id) return;
    state.asking = a;
    if (a) {
      const j = state.ctl.jobs.find((x) => x.ticket.jobId === a.id);
      tell(`${j ? jobName(j.ticket) : 'The job'} is waiting for your answer: ${a.q}`, '', ['queue']);
    }
    renderTabs(); renderQueueParts(); tray();
    if (state.tab === 'today') renderMain();
  }
  setInterval(() => { try { watchForQuestions(); } catch { /* the next look tries again */ } }, 1500);

  /** Hide the window and keep working: only once the tray icon that brings it back is up. */
  async function hideWindow() {
    if (!state.trayUp) { toast('The tray icon isn\'t up, so the window would be hard to get back. Minimize it instead: the job keeps running.'); return; }
    await state.desktop.window.hide();
    state.desktop.notification?.show?.({ body: APP + ' is still working. Click its icon by the clock to bring it back.' })?.catch?.(() => {});
  }

  /* ---------- the Claude model each job runs with ---------- */
  /** The model new jobs run with: the last one picked, kept in this computer's settings, or for Claude the kind it is
   * set to here until one is picked (runner usualModel). '' is Codex's own setting. */
  const pickedProvider = () => providerOf(state.settings.provider);
  const pickedModel = (provider = pickedProvider()) => (provider === 'codex' ? cleanModel(state.settings.codexModel) : cleanModel(state.settings.model) || state.usualModel);
  /** Who makes a job, and on which model: its kind, or its exact version where Claude Code's log told it. */
  const creatorName = (provider, m) => `${provider === 'codex' ? 'Codex' : 'Claude'}${m ? ` · ${provider === 'codex' ? m : modelName(m)}` : ''}`;
  document.addEventListener('click', async e => {
    const b = e.target.closest?.('button[data-creator]');
    if (!b || state.generating) return;
    const provider = providerOf(b.dataset.creator);
    try {
      if (b.dataset.job) {
        if (!await state.ctl.setProvider(b.dataset.job, provider, pickedModel(provider))) toast('Wait for the current step to finish.');
        renderQueueParts();
        return;
      }
      state.settings = { ...state.settings, provider };
      if (document.documentElement.dataset.creator) document.documentElement.dataset.creator = provider;
      // Keep an edited prompt and attached files in place.
      document.querySelectorAll('button[data-creator][data-job=""]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.creator === provider)));
      document.querySelectorAll('[data-creator-model]').forEach(el => { el.innerHTML = creatorModel(); });
      if (state.sys) await saveSettings(state.sys, state.settings);
    } catch (err) { fail(err); }
  });
  const creatorModel = () => pickedProvider() === 'codex'
    ? `<span class="muted">${esc(pickedModel() || 'ChatGPT plan')}</span>`
    : modelSelect(pickedModel(), { label: 'Claude model for this job' });
  const modelName = (id) => modelEntry(id).label;
  /** Pick the model for new jobs, from beside any Generate button or from Settings. It stays picked. */
  async function pickModel(id) {
    state.settings = { ...state.settings, model: cleanModel(id) };
    await saveSettings(state.sys, state.settings).catch(fail);
    // Every other picker on the page shows the same choice.
    document.querySelectorAll('select[data-model-pick]').forEach((s) => { if (s.value !== pickedModel('claude')) s.value = pickedModel('claude'); s.closest('.modelpick')?.setAttribute('title', modelEntry(pickedModel('claude')).note); });
  }
  document.addEventListener('change', (e) => {
    const s = e.target.closest?.('select[data-model-pick], select[data-model-for]');
    if (!s) return;
    s.blur(); // let the page redraw again
    if (s.matches('[data-model-pick]')) { pickModel(s.value).catch(fail); return; }
    const id = s.dataset.modelFor;
    state.ctl?.setModel(id, s.value).then((ok) => { if (ok) toast(`This job will run with ${MODELS.includes(modelEntry(s.value)) ? 'the newest ' : ''}${modelName(s.value)}.`, { tone: 'ok' }); else { s.value = state.ctl.modelOf(id); renderQueueParts(); } }).catch(fail);
  });

  /** A picker inside `el` has the focus (open, or being changed with the keyboard). */
  const choosing = (el) => !!el && document.activeElement?.tagName === 'SELECT' && el.contains(document.activeElement);

  function soundChoice() {
    const mode = window.fenixGenerateSound?.();
    if (!mode) return '';
    const choices = [['full', 'Hover + click'], ['click', 'Click only'], ['off', 'Silent']];
    return `<select class="fx-sound" aria-label="Generate sound" title="Generate sound">${choices.map(([value, label]) =>
      `<option value="${value}" ${value === mode ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
  }

  /** The Generate control: idle, busy while really checking and queuing, or failed with the reason and a retry. The model picker sits beside it. */
  function genButton(act, busyNow) {
    const label = busyNow ? 'Add to the queue' : 'Generate';
    if (state.generating) return submitButton({ phase: 'queued', label: state.generateStep || 'Preparing job', act, generating: !busyNow });
    if (state.genError?.act === act) return providerTabs(pickedProvider()) + submitButton({ phase: 'failed', label: "Couldn't generate", act, reason: state.genError.message, retryAct: act });
    return `${providerTabs(pickedProvider())}<span data-creator-model>${creatorModel()}</span>${busyNow ? '' : soundChoice()}${submitButton({ phase: 'idle', label, act, ignite: !busyNow, icon: icon('pulse', { size: 16 }) })}`;
  }

  /**
   * Generate a job: bring WorkWork up to date (unless a job is running on it), then make the ticket and
   * prompt with `make({pulled, jobId})`, check the ticket and queue it. Create and Revision mode share it.
   * @param {(o: {pulled: boolean, jobId: string, createdAt: string}) => {ticket: object, prompt: string}} make
   * @param {() => void} redraw
   * @param {string} act which button asked, so a failure shows on that button
   * @returns {Promise<string|false|undefined>} the new job's id once it is in the queue
   */
  async function runGenerate(make, redraw, act = 'generate') {
    if (!state.ctl) await app.whenStarted(); // pressed while the window is still opening
    const ctl = state.ctl;
    if (!ctl) throw new Error(APP + ' isn\'t set up on this computer yet.');
    if (state.generating) return false;
    const provider = pickedProvider(), model = pickedModel(provider);
    const step = label => {
      state.generateStep = label;
      const el = document.querySelector('.submit[aria-busy=true] .submit-label');
      if (el) el.textContent = label;
    };
    state.generating = true; state.genError = null; state.generateStep = 'Preparing job'; redraw();
    try {
      let pulled = false;
      // Only a clone of Hayabusa015/WorkWork is pulled (as Settings' Update button), and never under a running job.
      if (!ctl.running && state.checks?.workwork?.canPull) {
        step('Checking Ember');
        const before = state.pack.commit;
        const r = await app.pullWork();
        pulled = r.ok;
        if (!r.ok && !r.busy) toast(r.problem);
        await readCourses();
        if (!state.pack) throw new Error(state.packError ?? "Ember couldn't be read.");
        if (state.pack.commit !== before) {
          window.stopFenixFire?.();
          toast(`Ember changed (${before.slice(0, 7)} → ${state.pack.commit.slice(0, 7)}). Check the preview, then press Generate again.`);
          return;
        }
      }
      step(act === 'generate-revision' ? 'Checking library' : 'Checking documents');
      const jobId = newJobId();
      // `hold` and `run` come from a whole unit: pause the queue before this job, and the run it belongs to.
      const { ticket, prompt, copies, references, hold, run, pictures, pagePlan } = await make({ pulled, jobId, createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') });
      const bad = checkTicket(ticket);
      if (bad.length) throw new Error(bad.map((p) => p.message).join(' '));
      step('Adding to queue');
      // A job with Codex pictures (run/pictures.mjs) needs the picture section in the prompt it runs with.
      const usePictures = pictures && prompt.includes('\n## Pictures: Codex makes them') ? pictures : null;
      await ctl.submit(ticket, prompt.split('<job-id>').join(jobId), { copies, references, hold, run, provider, model, helperModels: helperModels(state.settings.stepModels), pictures: usePictures, pagePlan });
      state.promptEdit = null;
      // "Codex makes them" is a yes for this one job: the next one starts without it, and on the template's own picture style.
      if (usePictures) for (const [fam, o] of Object.entries(state.options ?? {})) if (o?.pictures) { const { pictureStyle: _s, ...rest } = o; state.options = { ...state.options, [fam]: { ...rest, pictures: '' } }; keep('options', state.options); }
      state.viewJob = null;
      if (state.tab !== 'queue') app.show('queue');
      toast(ctl.running === jobId ? `Started with ${creatorName(provider, model)}.` : `Queued for ${creatorName(provider, model)}.`, { tone: 'ok' });
      return jobId;
    } catch (e) {
      window.stopFenixFire?.();
      state.genError = { act, message: String(e?.message ?? e).replace(/^E[A-Z]+:\s*/, '') };
      throw e;
    } finally {
      state.generating = false;
      redraw();
    }
  }

  /** The filed documents a new job builds on, from File Butler's library index (create/earlier.mjs). */
  const earlierFor = (o) => (state.library?.ok && state.library.libraryRoot && o.type ? earlierDocuments({ resources: state.library.resources, ...o }) : []);
  const earlierCopiesFor = (docs) => earlierCopies(state.sys, state.library?.libraryRoot, docs);

  const generate = async () => {
    const { course, unit } = currentUnit();
    const key = app.unitRefsKey(course, unit);
    const done = await runGenerate(({ pulled, jobId, createdAt }) => {
      const j = currentJob(course, unit);
      if (j.problems.length) throw new Error(j.problems.join(' '));
      const prompt = state.promptEdit ? state.promptEdit.text : j.prompt;
      if (j.refs.length && !prompt.includes('\n## Reference documents\n')) throw new Error('Your edited prompt doesn\'t name the attached documents. Press "Use the new prompt", or remove the attachments.');
      if (j.layout && !prompt.includes(`\n${PLAN_HEAD}\n`)) throw new Error(`Your edited prompt doesn't have the page plan of “${j.layout.name}”. Press "Use the new prompt", or choose one of Ember's templates.`);
      return {
        ticket: buildTicket({ plan: j.plan, pack: state.pack, course, unit, familyId: j.family.id, jobId, createdAt, pulled, device: state.device }),
        prompt, references: app.referencesFor(key), copies: app.earlierCopiesFor(j.earlier), pictures: j.pictures, pagePlan: j.layout && planFile(j.layout),
      };
    }, () => { if (state.tab === 'create') renderMain(); });
    // The attached files are in the job folder now, so the next job for this unit starts without them.
    if (done) app.clearRefs(key);
    return done;
  };

  /** Every ticked exam document goes to the queue as its own job, in order. */
  async function generateExam() {
    const { course } = currentUnit();
    const jobs = currentExams(course);
    if (!jobs.length) throw new Error('Tick a study guide or a test first.');
    const bad = jobs.flatMap((j) => j.problems);
    if (bad.length) throw new Error(bad.join(' '));
    for (const j of jobs) {
      const done = await runGenerate(({ pulled, jobId, createdAt }) => ({
        ticket: buildExamTicket({ plan: j.plan, pack: state.pack, course, scope: state.exam, year: j.year, kindId: j.kindId, jobId, createdAt, pulled, device: state.device }),
        prompt: j.prompt, references: app.referencesFor(app.examRefsKey(course)),
      }), () => { if (state.tab === 'create') renderMain(); }, 'generate-exam');
      if (!done) return;
    }
    // Every job got its own copy of the attached files, so the next exam starts without them.
    app.clearRefs(app.examRefsKey(course));
    if (jobs.length > 1) toast(`${jobs.length} jobs added to the queue.`, { tone: 'ok' });
  }

  const courseName = (slug) => courseList(state.pack ?? { courses: [] }).find((c) => c.slug === slug)?.name ?? slug;
  function jobTitle(t) {
    if (t.exam) return { title: `${EXAM_LABEL[t.exam.scope] ?? ''} ${String(t.type ?? '').replace(/_/g, ' ')}`, where: `${courseName(t.course)} · Units ${(t.exam.units ?? []).join(', ')} · ${t.exam.schoolYear}` };
    const secs = [...new Set(t.resources.flatMap((r) => r.sections ?? []))];
    return { title: `${String(t.type ?? '').replace(/_/g, ' ')}`, where: `${courseName(t.course)} · Unit ${t.unit}${secs.length ? ` · ${secs.length === 1 ? 'Section' : 'Sections'} ${secs.join(', ')}` : ''}` };
  }
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

  /** A job's status on the lists: its own, or 'sent-back' once Review sent it back. */
  const listKey = (j) => keyFor(state.ctl.statusOf(j).key, state.reviews?.[j.ticket.jobId]?.sentBackAs);
  /** How a job stands, in the words every list uses: what Matt decided in Review counts too. */
  function jobLook(j) {
    const st = state.ctl.statusOf(j), key = listKey(j), { short, label, tone } = reviewStatus(st, ['needs-review', 'sent-back'].includes(key) ? state.reviews?.[j.ticket.jobId] : null);
    return { key, label, tone, says: rowStatus(key, short, state.ctl.queue.order.indexOf(j.ticket.jobId) + 1) };
  }

  /* Finished-with jobs Matt took off the lists (run/hidden.mjs). `state.showHidden` shows them again on Review. */
  const jobHidden = (j) => isHidden(state.settings, j.ticket.jobId, listKey(j));
  const shownJobs = (jobs = state.ctl.jobs) => (state.showHidden ? jobs : jobs.filter((j) => !jobHidden(j)));
  /** "Remove from list" on a finished-with job, or "Put back" on one already removed. */
  function hideButton(j) {
    if (!canHide(listKey(j))) return '';
    const gone = jobHidden(j);
    return `<button class="btn press" data-act="${gone ? 'unhide-job' : 'hide-job'}" data-id="${esc(j.ticket.jobId)}" title="${gone ? 'Show this job on Queue and Review again' : 'Take this job off Queue and Review. No document is touched.'}">${gone ? 'Put back on the list' : `${icon('x', { size: 16 })}Remove from list`}</button>`;
  }
  /** Above Review's list: clear every saved job at once, and see or hide the removed ones. */
  function tidyRow() {
    const jobs = state.ctl.jobs, gone = jobs.filter(jobHidden).length, left = jobs.filter((j) => listKey(j) === 'filed' && !jobHidden(j)).length;
    if (!gone && !left) return '';
    return `<div class="qtidy">${left ? `<button class="btn press" data-act="hide-filed">Remove all saved (${left})</button>` : ''}${gone ? `<button class="btn press" data-act="toggle-hidden" aria-pressed="${!!state.showHidden}">${state.showHidden ? 'Hide removed' : `Show removed (${gone})`}</button>` : ''}</div>`;
  }

  /** Draw again what shows jobs: the Queue page, or the bar on Create with the Generate button. */
  function renderQueueParts() {
    if (state.tab === 'queue' && state.mode === 'ready' && $('#qlist')) { app.drawQueuePage(); return; }
    const bar = $('.pickbar');
    // Not while a model picker in it is open: the redraw would close it under Matt's mouse.
    if (bar && state.tab === 'create' && state.pack && !state.maker.screen && !choosing(bar)) { const { course, unit } = currentUnit(); bar.outerHTML = isExam() ? examPickBar(course) : state.exam === 'whole' ? app.wholePickBar(course, unit) : pickBar(course, unit); }
  }

  /** The queue as plain data, for the phone. The jobs Matt removed are out of its counts and its list too. */
  function statusModel() {
    const c = state.ctl;
    const jobs = c.jobs.filter((j) => !jobHidden(j)).map((j) => {
      const { key, says, tone } = jobLook(j), t = jobTitle(j.ticket);
      return { jobId: j.ticket.jobId, title: t.title, where: t.where, key, label: says, tone, createdAt: j.ticket.createdAt };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 200);
    const run = c.running && c.jobs.find((x) => x.ticket.jobId === c.running);
    let running = null;
    if (run) {
      const files = run.ticket.resources.flatMap((r) => r.outputs).length;
      running = { jobId: c.running, title: jobTitle(run.ticket).title, where: jobTitle(run.ticket).where, files, done: Math.min(filesWritten(c.running).n, files), startedAt: c.queue.runs[c.running]?.startedAt ?? null };
    }
    return { device: state.device, waiting: c.queue.order.length, paused: !!c.queue.paused, running, jobs };
  }

  /* How many of the running job's files are in its folder: the real progress (run/progress.mjs). */
  let progFiles = { id: null, n: 0 };
  async function countFiles() {
    const c = state.ctl, id = c?.running;
    if (!id) return;
    const j = c.jobs.find((x) => x.ticket.jobId === id);
    if (!j) return;
    const listing = await state.sys.readdir(j.dir).catch(() => null);
    if (c.running !== id || state.ctl !== c) return;
    if (!listing) {
      progFiles = { id, n: progFiles.id === id ? progFiles.n : 0, unavailable: true };
      return;
    }
    const n = filesDone(j.ticket, listing);
    const moved = progFiles.id !== id || progFiles.n !== n;
    progFiles = { id, n };
    if (moved) pushStatus();
  }
  /** Files written so far for this job, and whether its folder can't be read right now. */
  const filesWritten = (id) => (progFiles.id === id ? { n: progFiles.n, unavailable: !!progFiles.unavailable } : { n: 0, unavailable: false });
  setInterval(() => { if (state.ctl?.running) countFiles().catch(() => {}); }, 3000);

  // File Butler's receipts arrive in the job folders: look again every few seconds while something is unsettled.
  setInterval(() => {
    const c = state.ctl;
    if (!c || state.mode !== 'ready') return;
    if (state.tab !== 'queue' && state.tab !== 'review' && !c.running) return;
    // Nothing more comes for a saved job, or for a cancelled one File Butler has answered.
    const settled = (j) => { const s = c.statusOf(j); return s.final || (s.key === 'cancelled' && j.receipt && !j.receipt.stale); };
    if (c.running || !c.loaded || !c.jobs.every(settled)) c.refresh().catch(() => {});
  }, 4000);

  Object.assign(app, { choosing, courseName, creatorName, earlierFor, earlierCopiesFor, filesWritten, jobHidden, jobLook, listKey, shownJobs, hideButton, hideWindow, tidyRow, genButton, pickedModel, generate, generateButton, generateExam, jobTitle, renderQueueParts, runGenerate, startControl, statusModel, when });
}
