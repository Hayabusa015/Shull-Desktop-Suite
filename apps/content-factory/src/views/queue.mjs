/* Generate, the Queue tab and the terminal, and the crew panel (playbook C5).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { documents } from '../review/review.mjs';
import { APP } from '../core/name.mjs';
import { ready } from '../core/setup.mjs';
import { courseList } from '../core/workwork.mjs';
import { loadQueue, saveQueue, loadReviews, saveSettings } from '../core/settings.mjs';
import { createControl } from '../run/control.mjs';
import { providerOf, cleanModel } from '../run/runner.mjs';
import { modelEntry, helperModels } from '../content/catalog.mjs';
import { checkTicket } from '../check.mjs';
import { buildTicket, canTicket, newJobId } from '../create/job.mjs';
import { EXAM_LABEL, buildExamTicket } from '../create/exam.mjs';
import { estimate, secondsPerFile, filesDone, clock } from '../run/progress.mjs';
import { standingFor } from '../create/standing.mjs';
import { submitButton, jobStages, pipeline, segments, dial, providerTabs, modelSelect } from '../core/ui.mjs';
import { endedState, findSessionDir, readCrew, settleCrew, shortCount, shortTime } from '../run/crew.mjs';
import { pictureStatus } from '../run/pictures.mjs';
import { earlierDocuments, earlierCopies } from '../create/earlier.mjs';
import { isHidden, canHide } from '../run/hidden.mjs';
import { jobNews, askingIn, trayTip } from '../run/alerts.mjs';

export function install(app) {
  const { $, XTERM, appIcon, currentUnit, esc, icon, keep, readCourses, renderMain, renderTabs, state, toast } = app;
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
      size: () => term.size(),
      autoFinish: () => state.settings.autoFinish !== false,
      standing: (ticket) => standingFor(state.settings, ticket),
      onChange: () => {
        // Drop a finished creator's question before drawing the next stage or announcing a new job.
        // The terminal poll can still be 1.5 seconds away. setAsking redraws the queue itself.
        if (state.asking && state.asking.id !== state.ctl.running) setAsking(null);
        else renderQueueParts();
        alerts(); badge(); renderReviewParts(); refreshMap(); pushStatus();
      },
      onData: (id, d) => { if (state.viewJob === id) term.write(d); },
      still: () => app.workStill(),
    });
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
  /** A Windows notification when the window isn't in front; a message in the window when it is. */
  function tell(body, tone, tabs) {
    if (looking()) { if (!tabs.includes(state.tab)) toast(body, { tone: tone || 'info' }); return; }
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
  /** The model new jobs run with: the last one picked, kept in this computer's settings. '' is Claude Code's own setting. */
  const pickedProvider = () => providerOf(state.settings.provider);
  const pickedModel = (provider = pickedProvider()) => cleanModel(provider === 'codex' ? state.settings.codexModel : state.settings.model);
  const creatorName = (provider, m) => provider === 'codex' ? (m ? 'Codex · ' + m : 'Codex') : 'Claude · ' + modelName(m);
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
    state.ctl?.setModel(id, s.value).then((ok) => { if (ok) toast(`This job will run with ${modelName(cleanModel(s.value))}.`, { tone: 'ok' }); else renderQueueParts(); }).catch(fail);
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
        step('Checking WorkWork');
        const before = state.pack.commit;
        const r = await app.pullWork();
        pulled = r.ok;
        if (!r.ok && !r.busy) toast(r.problem);
        await readCourses();
        if (!state.pack) throw new Error(state.packError ?? "WorkWork couldn't be read.");
        if (state.pack.commit !== before) {
          window.stopFenixFire?.();
          toast(`WorkWork changed (${before.slice(0, 7)} → ${state.pack.commit.slice(0, 7)}). Check the preview, then press Generate again.`);
          return;
        }
      }
      step(act === 'generate-revision' ? 'Checking library' : 'Checking documents');
      const jobId = newJobId();
      // `hold` and `run` come from a whole unit: pause the queue before this job, and the run it belongs to.
      const { ticket, prompt, copies, references, hold, run, pictures } = await make({ pulled, jobId, createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') });
      const bad = checkTicket(ticket);
      if (bad.length) throw new Error(bad.map((p) => p.message).join(' '));
      step('Adding to queue');
      // A job with Codex pictures (run/pictures.mjs) needs the picture section in the prompt it runs with.
      const usePictures = pictures && prompt.includes('\n## Pictures: Codex makes them') ? pictures : null;
      await ctl.submit(ticket, prompt.split('<job-id>').join(jobId), { copies, references, hold, run, provider, model, helperModels: helperModels(state.settings.stepModels), pictures: usePictures });
      state.promptEdit = null;
      // "Codex makes them" is a yes for this one job: the next one starts without it, and on the template's own picture style.
      if (usePictures) for (const [fam, o] of Object.entries(state.options ?? {})) if (o?.pictures) { const { pictureStyle: _s, ...rest } = o; state.options = { ...state.options, [fam]: { ...rest, pictures: '' } }; keep('options', state.options); }
      state.viewJob = jobId; keep('viewJob', jobId);
      app.show('queue');
      toast(ctl.running === jobId ? `Started with ${creatorName(provider, model)}.` : `Queued for ${creatorName(provider, model)}.`, { tone: 'ok' });
      return true;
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
      return {
        ticket: buildTicket({ plan: j.plan, pack: state.pack, course, unit, familyId: j.family.id, jobId, createdAt, pulled, device: state.device }),
        prompt, references: app.referencesFor(key), copies: app.earlierCopiesFor(j.earlier), pictures: j.pictures,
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

  /* Filed jobs Matt took off the lists (run/hidden.mjs). `state.showHidden` shows them again, on Queue and Review. */
  const jobHidden = (j) => isHidden(state.settings, j.ticket.jobId, state.ctl.statusOf(j).key);
  const shownJobs = (jobs = state.ctl.jobs) => (state.showHidden ? jobs : jobs.filter((j) => !jobHidden(j)));
  /** "Remove from list" on a filed job, or "Put back" on one already removed. */
  function hideButton(j) {
    if (!canHide(state.ctl.statusOf(j).key)) return '';
    const gone = jobHidden(j);
    return `<button class="btn press" data-act="${gone ? 'unhide-job' : 'hide-job'}" data-id="${esc(j.ticket.jobId)}" title="${gone ? 'Show this job on Queue and Review again' : 'Take this job off Queue and Review. The filed document is not touched.'}">${gone ? 'Put back on the list' : `${icon('x', { size: 16 })}Remove from list`}</button>`;
  }
  /** Above the job lists: clear every filed job at once, and see or hide the removed ones. */
  function tidyRow() {
    const filed = state.ctl.jobs.filter((j) => canHide(state.ctl.statusOf(j).key));
    const gone = filed.filter(jobHidden).length, left = filed.length - gone;
    if (!filed.length) return '';
    return `<div class="qtidy">${left ? `<button class="btn press" data-act="hide-filed">Remove all saved (${left})</button>` : ''}${gone ? `<button class="btn press" data-act="toggle-hidden" aria-pressed="${!!state.showHidden}">${state.showHidden ? 'Hide removed' : `Show removed (${gone})`}</button>` : ''}</div>`;
  }

  const jobIcons = new Map([['slide', 'slides'], ['slides', 'slides'], ['notes', 'guided-notes'], ['mc', 'exam'], ['written', 'exam'],
      ['quiz', 'quiz'], ['lab', 'lab'], ['test', 'exam'], ['reading', 'reading']]);
  function jobIcon(template) {
    return `<img class="place-icon" width="26" height="26" alt="" src="fenix/${jobIcons.get(template) ?? 'worksheet'}.webp">`;
  }

  function outputList(outputs) {
    if (!outputs.length) return '';
    const confirmed = outputs.every(o => o.receipt?.file);
    return `<section class="qoutputs"><h3>${confirmed ? 'Output files' : 'Expected files'} <span class="muted">${outputs.length}</span></h3>
      <ul>${outputs.map(o => {
        const file = o.receipt?.file ?? o.expectedName;
        const format = String(o.format ?? '').toLowerCase();
        return `<li><b class="file-kind" data-format="${esc(format)}">${esc(format.toUpperCase())}</b><span>${esc(file)}</span></li>`;
      }).join('')}</ul></section>`;
  }

  function queueView() {
    if (!state.ctl) {
      return `<h1 class="page-title">Queue</h1><div class="card placeholder"><p class="lede" style="margin:0">${state.desktop?.pty ? 'The queue opens once Claude Code, WorkWork and the outbox are set up.' : "This window can't open a terminal, so jobs can't run here. Copy the prompt from Create and run Claude Code yourself."}</p></div>`;
    }
    return `<div class="qhead"><h1 class="page-title">Queue</h1><div id="qbar"></div></div>
      <div class="qgrid"><div class="qside"><section class="qsum card" id="qsum" aria-label="Queue progress"></section><div id="qtidy"></div><ul class="qlist" id="qlist" aria-label="Jobs"></ul><div id="qruns"></div></div>
        <section class="qdetail"><div id="qjob"></div><div id="qcrew"></div>
          <details id="run-details"><summary>Run details</summary>
            <div class="termwrap"><div id="term-slot"></div></div><div id="qfoot"></div>
          </details></section></div>`;
  }

  function renderQueueParts() {
    if (state.tab !== 'queue' || state.mode !== 'ready' || !$('#qlist')) {
      const bar = $('.pickbar');
      // Not while a model picker in it is open: the redraw would close it under Matt's mouse.
      if (bar && state.tab === 'create' && state.pack && !choosing(bar)) { const { course, unit } = currentUnit(); bar.outerHTML = isExam() ? examPickBar(course) : state.exam === 'whole' ? app.wholePickBar(course, unit) : pickBar(course, unit); }
      return;
    }
    const c = state.ctl;
    const jobs = c.jobs, listed = shownJobs();
    if (!state.viewJob || !jobs.some((j) => j.ticket.jobId === state.viewJob)) state.viewJob = c.running ?? listed[0]?.ticket.jobId ?? null;
    const waiting = c.queue.order.length;
    const stopAt = c.queue.paused && c.queue.checkpoint ? c.jobs.find((x) => x.ticket.jobId === c.queue.checkpoint) : null;
    $('#qbar').innerHTML = `<span class="muted">${c.running ? 'One job running' : 'Nothing running'}${waiting ? ` · ${waiting} waiting` : ''}${c.queue.paused ? (stopAt ? ` · paused before ${esc(jobTitle(stopAt.ticket).title)} at a checkpoint` : ' · paused') : ''}</span>
      ${c.running && state.trayUp ? '<button class="btn press" data-act="hide-window" title="The job keeps running. Click the icon by the clock to bring the window back.">Hide and keep working</button>' : ''}<button class="btn press" data-act="${c.queue.paused ? 'unpause' : 'pause'}">${c.queue.paused ? 'Resume the queue' : 'Pause the queue'}</button>`;
    $('#qtidy').innerHTML = tidyRow();
    $('#qlist').innerHTML = listed.length ? listed.map((j) => {
      const st = c.statusOf(j), t = jobTitle(j.ticket), m = c.modelOf(j.ticket.jobId);
      return `<li><button class="qitem press" data-act="view-job" data-id="${j.ticket.jobId}" aria-current="${state.viewJob === j.ticket.jobId}">
        <span class="qt">${jobIcon(j.ticket.template)}${esc(t.title)}</span><span class="qw">${esc(t.where)} · ${esc(creatorName(c.queue.runs[j.ticket.jobId]?.provider, m))}</span>
        <span class="qs"><span class="st ${st.tone}"><i></i>${esc(st.label.split(' · ')[0])}</span><span class="muted">${esc(when(j.ticket.createdAt))}</span></span></button></li>`;
    }).join('') : `<li class="qempty">${jobs.length ? 'Nothing here now. The jobs you removed are saved: find them in Files.' : 'No jobs yet. Choose a template and sections under New, then press Generate.'}</li>`;
    $('#qsum').innerHTML = queueSummary(statusModel());
    if ($('#qruns')) $('#qruns').innerHTML = app.unitRunsHtml?.() ?? '';
    const j = jobs.find((x) => x.ticket.jobId === state.viewJob);
    const details = $('#run-details');
    details.hidden = !j;
    if (!j) { $('#qcrew').innerHTML = ''; document.documentElement.dataset.creator = ''; $('#qjob').innerHTML = ''; $('#qfoot').innerHTML = ''; showTerm(null); return; }
    if (choosing($('#qjob'))) return;
    const st = c.statusOf(j), a = c.actionsOf(j), t = jobTitle(j.ticket), run = c.queue.runs[j.ticket.jobId];
    // Keep the user's choice across progress updates. Reopen the terminal on a new question or error.
    const asking = state.asking?.id === j.ticket.jobId;
    const stage = `${j.ticket.jobId}/${st.key}/${asking}`;
    if (details.dataset.stage !== stage) {
      details.dataset.stage = stage;
      const failed = jobStages(st.key).some(s => s.state === 'fail') || !!run?.startError;
      if (failed) window.stopFenixFire?.();
      details.open = asking || st.key === 'generating' || failed;
    }
    const outs = documents(j).flatMap(r => r.outputs);
    const m = c.modelOf(j.ticket.jobId);
    // The model can change on any job that will still run: waiting in line, or stopped and offered Resume or Start again.
    const canModel = st.key !== 'generating' && (a.cancel || a.retry || a.resume);
    const codex = run?.provider === 'codex';
    document.documentElement.dataset.creator = codex ? 'codex' : 'claude';
    const creator = creatorName(run?.provider, m);
    const switcher = canModel && st.key !== 'waiting-pictures' ? providerTabs(run?.provider, j.ticket.jobId) : '';
    const modelLine = canModel && !codex
      ? `<div class="qmodel">${modelSelect(m, { attrs: `data-model-for="${esc(j.ticket.jobId)}"`, label: 'Claude model this job runs with', words: st.key === 'queued' ? 'Runs with' : 'Next run uses' })}</div>`
      : '';
    const btn = (act, label, cls = '') => `<button class="btn press ${cls}" data-act="${act}" data-id="${j.ticket.jobId}">${label}</button>`;
    $('#qjob').innerHTML = `<div class="qjtop" data-course="${esc(j.ticket.course)}"><div><h2 class="sub" style="margin:0">${esc(t.title)}</h2><p class="muted" style="margin:2px 0 0">${esc(t.where)} · ${outs.length} file${outs.length === 1 ? '' : 's'} · ${run?.attempt ? `attempt ${run.attempt}` : 'not started'} · ${esc(st.key === 'generating' ? `running with ${creator}` : creator)}</p></div>
      <span class="st big ${st.tone}"><i></i>${esc(st.label)}</span></div>
      ${pipeline(jobStages(st.key), 'Where this job is')}
      ${pictureStatus(c.picturesOf?.(j.ticket.jobId)) ? `<p class="muted qpics">${esc(pictureStatus(c.picturesOf(j.ticket.jobId)).replaceAll('Claude Code', codex ? 'Codex' : 'Claude Code'))}</p>` : ''}
      ${switcher}${modelLine}
      <div class="qacts">
        ${st.key === 'needs-review' ? `<button class="btn primary press" data-act="td-job" data-kind="review" data-id="${esc(j.ticket.jobId)}">Review files ${icon('review', { size: 16 })}</button>` : ''}
        ${st.key === 'generating' && c.stage !== 'pictures' ? btn('finish-job', `${icon('check', { size: 16 })}Finished – hand to File Butler`, state.settings.autoFinish === false ? 'primary' : '') : ''}
        ${a.resume ? btn('resume', st.key === 'waiting-pictures' ? 'Make the rest now' : 'Resume', 'primary') : ''}
        ${a.finishPictures ? btn('finish-pictures', 'Finish without them') : ''}
        ${a.retry ? btn('retry', a.resume ? 'Start again' : 'Start', a.resume ? '' : 'primary') : ''}
        ${a.stop ? btn('stop', 'Stop') : ''}
        ${a.done ? btn('done', 'I ran it myself – hand to File Butler') : ''}
        ${a.cancel ? btn('cancel', `${icon('x', { size: 16 })}Cancel`) : ''}
        ${hideButton(j)}
        ${btn('copy-job-prompt', 'Copy prompt')}${btn('copy-command', `${icon('terminal', { size: 16 })}Copy command`)}${btn('open-folder', `${icon('folder', { size: 16 })}Open folder`)}
      </div>
      ${state.asking?.id === j.ticket.jobId ? `<div class="notice qasking" role="status">${icon('warn')}<span><strong>${codex ? 'Codex' : 'Claude'} is waiting for your answer.</strong> ${esc(state.asking.q)} Click in the terminal below and choose one.</span></div>` : ''}
      ${st.key === 'generating' ? '<div id="qprog"></div>' : ''}
      ${run?.startError && (a.retry || a.resume) ? `<div class="notice" role="alert">${icon('warn')}<span>${esc(run.startError.message)}</span></div>` : ''}
      ${st.key === 'waiting-pictures' ? `<div class="notice">${icon('info')}<span>Codex reached your ChatGPT limit before every picture was made. The ${c.picturesOf(j.ticket.jobId)?.doc ? 'document' : 'deck'} is already built. This job waits here and makes the rest ${c.picturesOf(j.ticket.jobId)?.resetAt ? 'by itself once the limit resets, then finishes as usual' : 'when you press <strong>Make the rest now</strong> after the limit resets'}, even if you close ${APP} and open it later. <strong>Finish without them</strong> places the pictures already made and hands the job to File Butler now; <strong>Stop</strong> ends it without them. Nothing is ever bought.</span></div>` : ''}
      ${st.key === 'interrupted' ? '<div class="notice">' + icon('warn') + '<span>This run stopped when the window closed. <strong>Resume</strong> ' + (codex ? 'continues from saved files in a new Codex session' : 'picks up the same Claude Code conversation') + '; <strong>Start again</strong> begins a fresh one; <strong>Stop</strong> hands what was made to File Butler as cancelled.</span></div>' : ''}
      ${['mismatch', 'rejected', 'partly-filed', 'filing-failed'].includes(st.key) && j.receipt?.problems?.length ? `<div class="notice">${icon('warn')}<span>${j.receipt.problems.map((p) => esc(p.message)).join(' ')}</span></div>` : ''}
      ${outputList(outs)}`;
    $('#qfoot').innerHTML = st.key === 'generating'
      ? `<p class="muted">The selected creator runs in the terminal above. You can type to it. ${state.settings.autoFinish === false ? 'When it says it\'s done, press <strong>Finished</strong> (or type <code>/exit</code>) and File Butler checks the files.' : 'It closes by itself when it\'s done, and File Butler checks the files. Press <strong>Finished</strong> only if it gets stuck.'}</p>`
      : `<p class="muted">${c.output(j.ticket.jobId) ? 'What the terminal showed in this window.' : 'No terminal output from this window.'} Files: <code>${esc(j.dir)}</code></p>`;
    showTerm(j.ticket.jobId);
    drawProgress();
    drawCrew();
  }

  /* The overview under the job list: every count comes from the jobs' real statuses. */
  const SUM_GROUPS = [
    { key: 'filed', label: 'Saved', keys: ['filed'] },
    { key: 'review', label: 'Ready for review', keys: ['needs-review'] },
    { key: 'working', label: 'In progress', keys: ['generating', 'generated', 'file-requested', 'filing', 'waiting-pictures'] },
    { key: 'waiting', label: 'Waiting', keys: ['queued', 'not-started'] },
    { key: 'attention', label: 'Needs attention', keys: ['interrupted', 'failed', 'mismatch', 'rejected', 'partly-filed', 'filing-failed', 'unknown'] },
    { key: 'cancelled', label: 'Cancelled', keys: ['cancelled'] },
  ];
  /** The queue as plain data: drawn under the job list here, and sent to the phone. */
  function statusModel() {
    const c = state.ctl;
    // The jobs Matt removed are out of the counts and the phone's list too.
    const jobs = c.jobs.filter((j) => !jobHidden(j)).map((j) => {
      const st = c.statusOf(j), t = jobTitle(j.ticket);
      return { jobId: j.ticket.jobId, title: t.title, where: t.where, key: st.key, label: st.label.split(' · ')[0], tone: st.tone, createdAt: j.ticket.createdAt };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 200);
    const run = c.running && c.jobs.find((x) => x.ticket.jobId === c.running);
    let running = null;
    if (run) {
      const files = run.ticket.resources.flatMap((r) => r.outputs).length;
      running = { jobId: c.running, title: jobTitle(run.ticket).title, where: jobTitle(run.ticket).where, files, done: progFiles.id === c.running ? Math.min(progFiles.n, files) : 0, startedAt: c.queue.runs[c.running]?.startedAt ?? null };
    }
    return { device: state.device, waiting: c.queue.order.length, paused: !!c.queue.paused, running, jobs };
  }
  function queueSummary(m) {
    const total = m.jobs.length;
    if (!total) return '<p class="muted qsum-empty">Progress across your jobs shows here once there are some.</p>';
    const keys = m.jobs.map((j) => j.key);
    const groups = SUM_GROUPS.map((g) => ({ ...g, n: keys.filter((k) => g.keys.includes(k)).length }));
    const filed = groups[0].n;
    const bar = groups.filter((g) => g.n).map((g) => `<i class="g-${g.key}" style="flex-grow:${g.n}" title="${esc(g.label)}: ${g.n}"></i>`).join('');
    const legend = groups.filter((g) => g.n).map((g) => `<li><i class="g-${g.key}"></i><span>${esc(g.label)}</span><b>${g.n}</b></li>`).join('');
    const run = m.running;
    let now = '';
    if (run) {
      const { files, done, startedAt: started } = run;
      now = `<div class="qsum-now"><div class="qsum-nowtop"><span class="st run"><i></i>Now</span>${started ? `<span class="muted">${esc(clock((Date.now() - Date.parse(started)) / 1000))}</span>` : ''}</div>
        <b class="qsum-title">${esc(run.title)}</b>
        ${segments(Array.from({ length: files }, (_, i) => (i < done ? 'on' : '')), 'Files written', 'mini')}
        <span class="muted">${done} of ${files} file${files === 1 ? '' : 's'} written</span></div>`;
    }
    return `<div class="qsum-top">${dial(filed, total, 'Jobs saved')}<div><b>${filed} of ${total} saved</b><span class="muted">${m.waiting ? `${m.waiting} waiting in line` : run ? 'One running, none waiting' : 'Nothing in line'}</span></div></div>
      <div class="qsum-bar" role="img" aria-label="Jobs by status: ${groups.filter((g) => g.n).map((g) => `${g.label} ${g.n}`).join(', ')}">${bar}</div>
      <ul class="qsum-legend">${legend}</ul>${now}`;
  }

  /* The progress bar on a running job (src/progress.mjs): written files are real progress, the clock is an estimate. */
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
  function drawProgress() {
    const el = $('#qprog'), c = state.ctl;
    if (!el || !c?.running || c.running !== state.viewJob) { if (el) { el.innerHTML = ''; delete el.dataset.meter; } return; }
    const j = c.jobs.find((x) => x.ticket.jobId === c.running);
    const run = c.queue.runs[c.running];
    if (!j || !run?.startedAt) return;
    const files = j.ticket.resources.flatMap((r) => r.outputs).length;
    const others = Object.fromEntries(Object.entries(c.queue.runs).filter(([id]) => id !== c.running));
    const elapsed = (Date.now() - Date.parse(run.startedAt)) / 1000;
    const e = estimate({ elapsed, files, done: progFiles.id === c.running ? progFiles.n : 0, perFile: secondsPerFile(others, c.jobs) });
    const done = progFiles.id === c.running ? Math.min(progFiles.n, files) : 0;
    // Leave the meter mounted between clock ticks so the sweep can finish.
    const unavailable = progFiles.id === c.running && progFiles.unavailable;
    const key = [c.running, done, files, !!unavailable].join('/');
    if (el.dataset.meter !== key) {
      el.dataset.meter = key;
      const cells = Array.from({length: files}, (_, i) => i < done ? 'on' : i === done && !unavailable ? 'writing' : '');
      el.innerHTML = `<div class="prog output-meter">
        ${dial(done, files, 'Files written')}
        <div class="output-body">
          <div class="progtop"><b></b><span class="muted"></span></div>
          ${segments(cells, 'Files written')}
          <p class="muted progfoot" role="status">${unavailable ? 'Folder unavailable · last count ' : ''}${done} of ${files} file${files === 1 ? '' : 's'} written.</p>
        </div></div>`;
    }
    // A creator that asked something isn't working: no stage and no time left until it is answered.
    const asked = state.asking?.id === c.running;
    el.querySelector('.progtop b').textContent = asked ? 'Waiting for your answer' : unavailable ? 'Checking the job folder' : e.stage;
    el.querySelector('.progtop span').textContent = clock(elapsed) + ' so far' + (e.note && !unavailable && !asked ? ' · ' + e.note : '');
  }
  setInterval(() => {
    if (state.tab !== 'queue') return;
    if ($('#qprog')) drawProgress();
    if (state.ctl?.running && $('#qsum')) $('#qsum').innerHTML = queueSummary(statusModel());
  }, 1000);
  setInterval(() => { if (state.ctl?.running) countFiles().catch(() => {}); }, 3000);

  /* ---------- the crew: who is working on the job, from Claude Code's own log files ---------- */
  // `running` is whether the run was going when the list was read: a list read mid-run is read again once the
  // run ends, so the cards never keep "Working" after Claude Code has exited (Dec 14: the Overseer stuck on
  // "Writing its report" on a filed job).
  const crewCache = { jobId: null, dir: null, list: null, at: 0, busy: false, running: null };
  const CREW_ROLES = new Set(['overseer', 'designer', 'auditor', 'researcher', 'librarian', 'secretary', 'janitor', 'textbook-page-designer']);
  /** How the Overseer shows once this job's run is over (Done, or Stopped for a stopped or cut-off run). */
  function crewEnded(jobId) {
    return endedState(state.ctl?.jobs.find((x) => x.ticket.jobId === jobId));
  }
  async function loadCrew(jobId) {
    const c = state.ctl, run = c?.queue.runs[jobId];
    if (run?.provider === 'codex' || !run?.sessionId || crewCache.busy) return;
    crewCache.busy = true;
    let running = c.running === jobId;
    try {
      if (crewCache.jobId !== jobId) Object.assign(crewCache, { jobId, dir: null, list: null, at: 0, running: null });
      crewCache.dir ??= await findSessionDir(state.sys, run.sessionId);
      crewCache.list = crewCache.dir ? await readCrew(state.sys, crewCache.dir, run.sessionId, { running, ended: crewEnded(jobId) }) : null;
      // The run ended while the logs were being read: read them once more as an ended run.
      if (running && c.running !== jobId && crewCache.dir) {
        running = false;
        crewCache.list = await readCrew(state.sys, crewCache.dir, run.sessionId, { running, ended: crewEnded(jobId) });
      }
      crewCache.at = Date.now();
      crewCache.running = running;
    } catch { crewCache.list = null; crewCache.running = null; } finally { crewCache.busy = false; }
  }
  /** The crew panel: a lane per agent on one timeline, then a card each with what it is doing now. */
  function crewHtml(list, running) {
    const now = Date.now();
    const t0 = Math.min(...list.map((a) => a.start).filter(Boolean));
    const t1 = running ? now : Math.max(...list.map((a) => a.end ?? a.last ?? t0));
    const span = Math.max(1, t1 - t0);
    const pct = (t) => Math.max(0, Math.min(100, ((t - t0) / span) * 100));
    const cls = (a) => `r-${CREW_ROLES.has(a.type) ? a.type : 'helper'}`;
    const STATE = { working: 'Working', waiting: 'Waiting', done: 'Done', stopped: 'Stopped' };
    const lanes = list.map((a) => {
      const end = a.end ?? (running ? now : a.last);
      return `<div class="lane ${cls(a)} ${a.state}"><span class="lname"><i></i>${esc(a.role)}</span>
        <span class="track"><span class="bar" style="left:${pct(a.start).toFixed(2)}%;width:${Math.max(0.8, pct(end) - pct(a.start)).toFixed(2)}%"></span></span></div>`;
    }).join('');
    const cards = list.map((a) => {
      const took = shortTime((a.end ?? (running ? now : a.last)) - a.start);
      return `<article class="crewcard ${cls(a)} ${a.state}"><div class="avatar" aria-hidden="true"><span>${esc(a.role[0])}</span></div>
        <div class="cbody"><div class="ctop"><b>${esc(a.role)}</b><span class="cstate">${STATE[a.state]}</span></div>
          <div class="ctask">${esc(a.task)}</div>
          ${a.state === 'working' || a.state === 'waiting' ? `<div class="cdoing">${esc(a.action || 'Thinking it through')}</div>` : ''}
          <div class="cnums"><span>${took}</span><span title="How much it is holding in mind right now">${shortCount(a.context)} context</span><span title="Tokens it has written">${shortCount(a.written)} written</span></div></div></article>`;
    }).join('');
    const active = list.filter((a) => a.state === 'working').length;
    const written = list.reduce((n, a) => n + a.written, 0);
    return `<section class="crew card" aria-label="Who is working on this job">
      <header class="crewhead"><h3>Who's working</h3><span class="muted">${running ? `${active} working now · ` : ''}${list.length} agent${list.length === 1 ? '' : 's'} · ${shortTime(span)} · ${shortCount(written)} tokens written</span></header>
      <div class="lanes">${lanes}<div class="axis"><span>${new Date(t0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span><span>${running ? 'now' : new Date(t1).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div></div>
      <div class="crewcards">${cards}</div></section>`;
  }
  function drawCrew() {
    const el = $('#qcrew'), c = state.ctl, id = state.viewJob;
    if (!el || !c || !id) return;
    const running = c.running === id;
    const stale = crewCache.jobId !== id || crewCache.running !== running || (running && Date.now() - crewCache.at > 4000);
    if (stale) loadCrew(id).then(() => { if (state.viewJob === id) paintCrew(); });
    paintCrew();
  }
  function paintCrew() {
    const el = $('#qcrew'), c = state.ctl, id = state.viewJob;
    if (!el || !c) return;
    const running = c.running === id;
    const list = crewCache.jobId === id ? settleCrew(crewCache.list, { running, ended: crewEnded(id) }) : null;
    el.innerHTML = list?.[0]?.start ? crewHtml(list, running) : '';
  }
  setInterval(() => { if (state.tab === 'queue' && state.ctl?.running && state.ctl.running === state.viewJob) drawCrew(); }, 2000);

  /* The terminal: one xterm, kept across redraws and moved into the Queue page's slot. */
  const term = (() => {
    const NONE = Symbol('none');
    let xt = null, fit = null, el = null, shown = NONE, loading = null;
    const load = () => loading ??= (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import(XTERM.js), import(XTERM.fit)]);
      if (!document.querySelector('link[data-xterm]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="vendor/xterm.css" data-xterm>');
      el = document.createElement('div'); el.className = 'term'; el.id = 'term';
      const light = document.documentElement.dataset.theme === 'light';
      xt = new Terminal({ fontFamily: "'Cascadia Mono', 'SF Mono', Consolas, 'DejaVu Sans Mono', monospace", fontSize: 13, lineHeight: 1.2, cursorBlink: true, scrollback: 5000, convertEol: false,
        theme: (() => { const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim(); return { background: v('--bg'), foreground: v('--text'), cursor: v('--accent'), selectionBackground: v('--hover') }; })() });
      fit = new FitAddon(); xt.loadAddon(fit);
      xt.open(el);
      xt.onData((d) => { if (state.ctl?.running && state.viewJob === state.ctl.running) state.ctl.write(d); });
      new ResizeObserver(() => { try { fit.fit(); state.ctl?.resize(xt.cols, xt.rows); } catch { /* hidden */ } }).observe(el);
    })();
    return {
      async mount(slot) { await load(); if (slot && el.parentNode !== slot) { slot.append(el); try { fit.fit(); } catch { /* fine */ } } },
      write(d) { xt?.write(d); },
      forget() { shown = NONE; },
      size() { return xt ? { cols: Math.max(40, xt.cols), rows: Math.max(10, xt.rows) } : { cols: 120, rows: 32 }; },
      show(id) {
        if (!xt || shown === id) return;
        shown = id;
        xt.reset();
        if (id) xt.write(state.ctl.output(id));
        if (id && id === state.ctl?.running) xt.textarea?.focus({ preventScroll: true });
      },
    };
  })();
  function showTerm(id) { term.show(id); }
  async function mountTerminal() {
    if (!state.ctl) return;
    renderQueueParts();
    try {
      await term.mount($('#term-slot'));
      term.forget(); // redraw into the fresh slot
      renderQueueParts();
    } catch (e) {
      const s = $('#term-slot');
      if (s) s.innerHTML = `<div class="notice">${icon('warn')}<span>The terminal couldn't load (${esc(String(e?.message ?? e))}). Jobs still run; use Copy command to run one yourself.</span></div>`;
    }
  }
  // File Butler's receipts arrive in the job folders: look again every few seconds while something is unsettled.
  setInterval(() => {
    const c = state.ctl;
    if (!c || state.mode !== 'ready') return;
    if (state.tab !== 'queue' && state.tab !== 'review' && !c.running) return;
    if (c.running || c.jobs.slice(0, 20).some((j) => !c.statusOf(j).final)) c.refresh().catch(() => {});
  }, 4000);

  Object.assign(app, { courseName, earlierFor, earlierCopiesFor, jobHidden, shownJobs, hideButton, hideWindow, tidyRow, genButton, pickedModel, generate, generateButton, generateExam, jobTitle, mountTerminal, queueSummary, queueView, renderQueueParts, runGenerate, startControl, statusModel, when });
}
