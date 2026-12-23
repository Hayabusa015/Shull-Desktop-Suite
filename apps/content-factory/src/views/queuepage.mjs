/* The Queue page: the running job on top, then every other job under its heading, all the way down the page
 * (run/queuelist.mjs says what goes where). A job opens where it stands. Only what changed is drawn again, so the
 * button under the mouse, the keyboard's place and a half-typed answer in the terminal stay put while jobs move on.
 * Part of the page: main.mjs calls install(app). queue.mjs has what happens to jobs; this file has how it looks. */
import { APP } from '../core/name.mjs';
import { jobStages, keepFocus, pipeline, segments, dial, providerTabs, modelSelect } from '../core/ui.mjs';
import { documents } from '../review/review.mjs';
import { estimate, secondsPerFile, clock } from '../run/progress.mjs';
import { endedState, findSessionDir, modelSince, readCrew, settleCrew, shortCount, shortTime } from '../run/crew.mjs';
import { versionName } from '../content/catalog.mjs';
import { canHide } from '../run/hidden.mjs';
import { pictureStatus } from '../run/pictures.mjs';
import { GROUPS, dayLabel, groupOf, queueGroups, queueShares, rowAction, rowTime, savedAt, topicOf } from '../run/queuelist.mjs';
import { fileToOpen } from '../today/today.mjs';

export function install(app) {
  const { $, XTERM, esc, icon, keep, state } = app;
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const outputsOf = (j) => documents(j).flatMap((r) => r.outputs);

  /* ---------- drawing only what changed ---------- */
  const drawn = new WeakMap(); // an element, and the html last put in it
  function patch(el, html) {
    if (!el || drawn.get(el) === html) return;
    drawn.set(el, html);
    keepFocus(el, () => { el.innerHTML = html; });
  }
  /** Make `parent`'s children these, in this order. One that stays is the same element, moved only if its place changed. */
  function keyed(parent, items) {
    const want = new Set(items.map((x) => x.key)), have = new Map();
    for (const el of [...parent.children]) if (want.has(el.dataset.key)) have.set(el.dataset.key, el); else el.remove();
    let at = parent.firstElementChild;
    for (const it of items) {
      let el = have.get(it.key);
      if (!el) { el = document.createElement(it.tag); el.dataset.key = it.key; }
      if (el === at) at = at.nextElementSibling; else parent.insertBefore(el, at);
      it.draw(el);
    }
  }

  const ICONS = { slide: 'slides', slides: 'slides', notes: 'guided-notes', mc: 'exam', written: 'exam', test: 'exam', quiz: 'quiz', lab: 'lab', reading: 'reading' };
  const jobIcon = (template, size = 26) => `<img class="place-icon" width="${size}" height="${size}" alt="" src="fenix/${ICONS[template] ?? 'worksheet'}.webp">`;

  /* ---------- the jobs, as this page shows them ---------- */
  const look = (job) => ({ job, id: job.ticket.jobId, ...app.jobLook(job), gone: app.jobHidden(job) });

  /* The row that is open: the one Matt opened, until he closes it ('' until the next job runs). While he has opened
   * none, it is the job that ran last in this window, for as long as something is still to do with it. */
  let lastRan = null;
  function openRow(all, run) {
    if (run && lastRan !== run.id) {
      lastRan = run.id;
      if (state.viewJob === run.id || state.viewJob === '') state.viewJob = null; // a running job has the card at the top
    }
    if (state.viewJob === '') return null;
    const his = all.find((r) => r.id === state.viewJob);
    if (his) return his === run ? null : his;
    const last = run ? null : all.find((r) => r.id === lastRan);
    return last && ['needs', 'checking'].includes(groupOf(last.key)) ? last : null;
  }

  function queueView() {
    if (!state.ctl) {
      return `<h1 class="page-title">Queue</h1><div class="card placeholder"><p class="lede" role="status" style="margin:0">${!state.desktop?.pty ? "This window can't open a terminal, so jobs can't run here. Copy the prompt from Create and run Claude Code yourself." : state.opened ? 'The queue opens once Claude Code, Ember and the outbox are set up.' : 'Reading your jobs…'}</p></div>`;
    }
    state.queueFilter = 'all'; // every job shows when the page opens
    return `<div class="qhead"><h1 class="page-title">Queue</h1><div id="qbar"></div></div>
      <div class="qpage"><section id="qnow" class="qnow card" aria-label="Being made now" hidden></section><div id="qruns"></div>
        <section id="qsum" class="qcount card" aria-label="Queue progress" hidden></section><div id="qlist"></div></div>`;
  }

  function drawQueuePage() {
    const c = state.ctl;
    if (!c || !$('#qlist')) return;
    const all = c.jobs.map(look), run = all.find((r) => r.id === c.running) ?? null;
    const open = openRow(all, run);
    decideWatch(run, open);
    drawBar(c);
    drawNow(run);
    patch($('#qruns'), app.unitRunsHtml?.() ?? '');
    drawJobs(all, run, open);
    const shown = run ?? open;
    document.documentElement.dataset.creator = shown ? (c.queue.runs[shown.id]?.provider === 'codex' ? 'codex' : 'claude') : '';
    placeLive();
    drawProgress();
    drawTeams();
  }

  function drawBar(c) {
    const waiting = c.queue.order.length, q = c.queue;
    const stopAt = q.paused && q.checkpoint ? c.jobs.find((x) => x.ticket.jobId === q.checkpoint) : null;
    patch($('#qbar'), `<span class="muted">${c.running ? 'One job running' : 'Nothing running'}${waiting ? ` · ${waiting} waiting` : ''}${q.paused ? (stopAt ? ` · paused before ${esc(app.jobTitle(stopAt.ticket).title)} at a checkpoint` : ' · paused') : ''}</span>
      ${c.running && state.trayUp ? '<button type="button" class="btn press" data-act="hide-window" title="The job keeps running. Click the icon by the clock to bring the window back.">Hide and keep working</button>' : ''}<button type="button" class="btn press${q.paused && waiting ? ' primary' : ''}" data-act="${q.paused ? 'unpause' : 'pause'}">${q.paused ? 'Resume the queue' : 'Pause the queue'}</button>`);
  }

  /* ---------- the job being made now ---------- */
  const named = (r) => { const t = app.jobTitle(r.job.ticket), topic = topicOf(r.job.ticket); return { ...t, topic, both: `<span class="qt">${esc(t.title)}</span>${topic ? ` <span class="qtopic">${esc(topic)}</span>` : ''}` }; };
  const btn = (r, act, label, cls = '', more = '') => `<button type="button" class="btn press${cls ? ` ${cls}` : ''}" data-act="${act}" data-id="${esc(r.id)}"${more}>${label}</button>`;
  const watchButton = (r, label) => btn(r, 'watch-job', `${icon('terminal', { size: 16 })}${label}${icon('caret', { size: 14 })}`, 'qwatch', ` aria-expanded="${watching === r.id}"`);
  /** Who makes a job, and on which model. One that ran says the exact version its log names; an old one may not know it. */
  function creatorOf(r) {
    const c = state.ctl, run = c.queue.runs[r.id];
    const ran = c.running === r.id ? modelSince(crewOf(r.id)?.[0], run?.startedAt) : r.key === 'queued' ? '' : run?.ranOn;
    return app.creatorName(run?.provider, ran || (run?.outcome && !run.model ? '' : c.modelOf(r.id)));
  }
  const notice = (html, { icon: i = 'warn', cls = '', role = '' } = {}) => `<div class="notice${cls ? ` ${cls}` : ''}"${role ? ` role="${role}"` : ''}>${icon(i)}<span>${html}</span></div>`;
  function picturesLine(r) {
    const p = pictureStatus(state.ctl.picturesOf?.(r.id));
    return p ? `<p class="muted qpics">${esc(p.replaceAll('Claude Code', state.ctl.queue.runs[r.id]?.provider === 'codex' ? 'Codex' : 'Claude Code'))}</p>` : '';
  }

  let making = null; // the job on the card
  function drawNow(run) {
    const el = $('#qnow'), c = state.ctl;
    making = run;
    el.hidden = !run;
    el.dataset.id = run?.id ?? '';
    if (!run) { patch(el, ''); return; }
    // Only the title and the buttons lie on the course picture. What moves goes under it: how far it is, who is on it, and a question.
    patch(el, `<div class="qjtop" data-course="${esc(run.job.ticket.course)}" data-job="${esc(run.id)}"><div class="qjob"></div><div class="qsay"></div></div>
      <div id="qprog"></div><div id="qteam" class="qteam"></div><div class="qask"></div>
      <div class="qouts"></div><div class="qhost" data-id="${esc(run.id)}"></div>`);
    drawTitle();
    const asked = state.asking?.id === run.id;
    el.classList.toggle('asking', asked);
    patch(el.querySelector('.qask'), asked ? notice(`<strong>${c.queue.runs[run.id]?.provider === 'codex' ? 'Codex' : 'Claude'} is waiting for your answer.</strong> ${esc(state.asking.q)} Click in the terminal below and choose one.`, { cls: 'qasking', role: 'status' }) : '');
    patch(el.querySelector('.qsay'), `<div class="qacts">${c.stage !== 'pictures' ? btn(run, 'finish-job', `${icon('check', { size: 16 })}Finished – hand to Nest`, state.settings.autoFinish === false ? 'primary' : '') : ''}
        ${btn(run, 'cancel', `${icon('x', { size: 16 })}Cancel`)}${watchButton(run, 'Watch it work')}</div>`);
    // While he watches, the files it has to make stand above the crew and the terminal. A question needs the terminal in sight.
    patch(el.querySelector('.qouts'), watching === run.id && !asked ? filesHtml(run) : '');
  }

  /** The card's title. It is drawn again when Claude Code's log names the exact version the job runs on. */
  function drawTitle() {
    if (!making) return;
    const { id, job, tone, label } = making, attempt = state.ctl.queue.runs[id]?.attempt ?? 1, n = named(making);
    patch($('#qnow .qjob'), `${jobIcon(job.ticket.template, 48)}<div><span class="st big ${tone}"><i></i>${esc(label)}</span>
      <h2>${n.both}</h2><p class="muted">${esc(n.where)} · ${count(outputsOf(job).length, 'file')} · ${esc(creatorOf(making))}${attempt > 1 ? ` · attempt ${attempt}` : ''}</p>${picturesLine(making)}</div>`);
  }

  /* The progress bar on the running job (run/progress.mjs): written files are real progress, the clock is an estimate. */
  function drawProgress() {
    const el = $('#qprog'), c = state.ctl;
    if (!el || !c?.running) return;
    const j = c.jobs.find((x) => x.ticket.jobId === c.running), run = c.queue.runs[c.running];
    if (!j || !run?.startedAt) return;
    const files = outputsOf(j).length, seen = app.filesWritten(c.running);
    const others = Object.fromEntries(Object.entries(c.queue.runs).filter(([id]) => id !== c.running));
    const elapsed = (Date.now() - Date.parse(run.startedAt)) / 1000, done = Math.min(seen.n, files);
    const e = estimate({ elapsed, files, done: seen.n, perFile: secondsPerFile(others, c.jobs) });
    // Leave the meter mounted between clock ticks so the sweep can finish.
    const cells = Array.from({ length: files }, (_, i) => (i < done ? 'on' : i === done && !seen.unavailable ? 'writing' : ''));
    patch(el, `<div class="prog output-meter" data-job="${esc(c.running)}">
      ${dial(done, files, 'Files written')}
      <div class="output-body">
        <div class="progtop"><b></b><span class="muted"></span></div>
        ${segments(cells, 'Files written')}
        <p class="muted progfoot" role="status">${seen.unavailable ? 'Folder unavailable · last count ' : ''}${done} of ${count(files, 'file')} written.</p>
      </div></div>`);
    // A creator that asked something isn't working: no stage and no time left until it is answered.
    const asked = state.asking?.id === c.running, say = (s, text) => { const x = el.querySelector(s); if (x.textContent !== text) x.textContent = text; };
    say('.progtop b', asked ? 'Waiting for your answer' : seen.unavailable ? 'Checking the job folder' : e.stage);
    say('.progtop span', `${clock(elapsed)} so far${e.note && !seen.unavailable && !asked ? ` · ${e.note}` : ''}`);
  }
  setInterval(() => { if (state.tab === 'queue') drawProgress(); }, 1000);

  /* ---------- how many of each, and the list ---------- */
  function drawJobs(all, run, open) {
    const rest = all.filter((r) => r !== run), listed = rest.filter((r) => !r.gone), gone = rest.length - listed.length;
    let pick = state.queueFilter;
    // A heading that has emptied shows everything again.
    if (pick !== 'all' && !(pick === 'removed' ? gone : listed.some((r) => groupOf(r.key) === pick))) pick = state.queueFilter = 'all';
    drawCount({ listed, gone, run, pick });
    // One he removed still shows while it is open: the Unit map and the search can bring him to it.
    const rows = pick === 'removed' ? rest.filter((r) => r.gone) : rest.filter((r) => (!r.gone || r === open) && (pick === 'all' || groupOf(r.key) === pick));
    const groups = queueGroups(rows, state.ctl.queue.order), now = new Date();
    const lostFocus = document.activeElement?.closest?.('#qlist .qrow');
    const next = lostFocus && (lostFocus.nextElementSibling ?? lostFocus.previousElementSibling);
    keyed($('#qlist'), [
      ...groups.map((g) => ({ key: g.key, tag: 'section', draw: (el) => drawGroup(el, g, { open, now }) })),
      ...(groups.length ? [] : [{ key: 'empty', tag: 'div', draw: (el) => { el.className = 'qempty'; patch(el, emptyHtml({ all, run, gone })); } }]),
    ]);
    if (lostFocus && !lostFocus.isConnected && document.activeElement === document.body) next?.querySelector('.qitem')?.focus({ preventScroll: true });
  }

  function emptyHtml({ all, run, gone }) {
    if (!state.ctl.loaded) return '<p role="status">Reading your jobs…</p>';
    if (!all.length) return `<p>No jobs yet. Choose a template and sections under New, then press Generate.</p><button type="button" class="btn primary press" data-act="status" data-screen-id="create">${icon('pulse', { size: 16 })}Make something</button>`;
    if (run && !gone) return '<p>Nothing else in the queue.</p>';
    return '<p>Nothing here now. What you saved is in Files.</p>';
  }

  const shareBar = (shares) => `<div class="qshare" role="img" aria-label="Jobs: ${shares.map((g) => `${g.n} ${g.label.toLowerCase()}`).join(', ')}">${shares.map((g) => `<i class="g-${g.key}" style="flex-grow:${g.n}" title="${esc(g.label)}: ${g.n}"></i>`).join('')}</div>`;
  /** How many of the jobs that end in saved documents have done so: a cancelled one, or one sent back, never will. */
  const savedOf = (shares) => [shares.find((g) => g.key === 'saved')?.n ?? 0, shares.reduce((n, g) => n + (g.key === 'aside' ? 0 : g.n), 0)];
  /** Every count comes from the jobs' real statuses; a press on one lists only those. */
  function drawCount({ listed, gone, run, pick }) {
    const el = $('#qsum'), keys = [...listed.map((r) => r.key), ...(run ? [run.key] : [])], shares = queueShares(keys);
    el.hidden = !keys.length && !gone;
    const [saved, of] = savedOf(shares), chips = GROUPS.map((g) => shares.find((x) => x.key === g.key)).filter(Boolean);
    const chip = (key, label, k) => `<button type="button" class="seg-pill__tab press${pick === key ? ' is-active' : ''}" data-act="queue-filter" data-v="${key}" aria-pressed="${pick === key}">${key === 'all' || key === 'removed' ? '' : `<i class="g-${key}"></i>`}${esc(label)}${k == null ? '' : ` <span class="seg-pill__chip">${k}</span>`}</button>`;
    patch(el, `${keys.length ? `<b>${saved ? `${saved} of ${of} saved` : count(keys.length, 'job')}</b>${shareBar(shares)}` : ''}
      <div class="seg-pill" role="group" aria-label="Show">${chip('all', 'All')}${chips.map((g) => chip(g.key, g.label, g.n)).join('')}${gone ? chip('removed', 'Removed', gone) : ''}</div>`);
  }
  /** The same count on the phone, from what the PC last sent (queue.mjs statusModel). */
  function queueSummary(m) {
    if (!m.jobs.length) return '<p class="muted qsum-empty">Progress across your jobs shows here once there are some.</p>';
    const shares = queueShares(m.jobs.map((j) => j.key)), [saved, of] = savedOf(shares), run = m.running;
    return `<div class="qsum-top">${dial(saved, of, 'Jobs saved')}<div class="qsaved"><b>${saved} of ${of} saved</b><span class="muted">${m.waiting ? `${m.waiting} waiting in line` : run ? 'One running, none waiting' : 'Nothing in line'}</span></div></div>${shareBar(shares)}
      <ul class="qsum-legend">${shares.map((g) => `<li><i class="g-${g.key}"></i><span>${esc(g.label)}</span><b>${g.n}</b></li>`).join('')}</ul>${run ? `<div class="qsum-now"><div class="qsum-nowtop"><span class="st run"><i></i>Now</span>${run.startedAt ? `<span class="muted">${esc(clock((Date.now() - Date.parse(run.startedAt)) / 1000))}</span>` : ''}</div>
        <b class="qsum-title">${esc(run.title)}</b>
        ${segments(Array.from({ length: run.files }, (_, i) => (i < run.done ? 'on' : '')), 'Files written', 'mini')}
        <span class="muted">${run.done} of ${count(run.files, 'file')} written</span></div>` : ''}`;
  }

  function drawGroup(el, g, { open, now }) {
    el.className = 'qgroup';
    el.dataset.group = g.key;
    if (!el.firstElementChild) el.innerHTML = '<header class="qghead"></header><ul class="qrows"></ul>';
    const clear = g.rows.filter((r) => canHide(r.key) && !r.gone);
    patch(el.children[0], `<h2><i class="g-${g.key}"></i>${esc(g.label)} <span class="muted">${g.rows.length}</span></h2>${clear.length && ['saved', 'aside'].includes(g.key)
      ? `<button type="button" class="btn sm press" data-act="${g.key === 'saved' ? 'hide-filed' : 'hide-aside'}" title="Take these off the list. No document is touched.">${g.key === 'saved' ? 'Remove all saved' : 'Remove all'} (${clear.length})</button>` : ''}`);
    let day = null;
    keyed(el.children[1], g.rows.flatMap((r) => {
      const label = g.key === 'saved' ? dayLabel(r.at, now) : null, first = label !== day;
      day = label;
      return [
        ...(first && label ? [{ key: `day ${label}`, tag: 'li', draw: (li) => { li.className = 'qday'; patch(li, esc(label)); } }] : []),
        { key: r.id, tag: 'li', draw: (li) => drawRow(li, r, { open: r.id === open?.id, time: rowTime(r.at, { now, dayShown: !!label }) }) },
      ];
    }));
  }

  /* ---------- a job's row, and the row that is open ---------- */
  function drawRow(li, r, { open, time }) {
    li.className = `qrow${open ? ' open' : ''}`;
    li.dataset.id = r.id;
    li.dataset.status = r.key;
    if (!li.firstElementChild) li.innerHTML = '<div class="qline"></div>';
    const n = named(r), act = r.gone ? { act: 'unhide-job', label: 'Put back' } : rowAction(r.key);
    const say = r.key === 'filed' ? `<span class="muted">${count(outputsOf(r.job).length, 'file')}</span>` : `<span class="st ${r.tone}"><i></i>${esc(r.says)}</span>`;
    const quick = act && (!open || r.gone) ? btn(r, act.act === 'review' ? 'td-job' : act.act, act.label, `sm${act.primary ? ' primary' : ''}`, act.act === 'review' ? ' data-kind="review"' : '') : '';
    patch(li.children[0], `<button type="button" class="qitem press" data-act="view-job" data-id="${esc(r.id)}" aria-expanded="${open}">${jobIcon(r.job.ticket.template)}
        <span class="qname">${n.both}</span><span class="qw">${esc(n.where)}</span><span class="qs">${say}</span><span class="qwhen muted">${esc(time)}</span></button>
      <span class="qquick">${quick}${canHide(r.key) && !r.gone ? btn(r, 'hide-job', icon('x', { size: 16 }), 'sm qx', ' aria-label="Remove from list" title="Remove from list. No document is touched."') : ''}</span>`);
    let panel = li.children[1];
    if (!open) { panel?.remove(); return; }
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'qopen qdetail';
      panel.innerHTML = `<div class="qjob"></div><div class="qsay"></div><div class="qouts"></div><div class="qhost" data-id="${esc(r.id)}"></div>`;
      li.append(panel);
    }
    const [head, sayEl, files] = panel.children;
    patch(head, headHtml(r));
    if (!app.choosing(sayEl)) patch(sayEl, sayHtml(r));
    patch(files, filesHtml(r));
  }

  function headHtml(r) {
    const c = state.ctl, attempt = c.queue.runs[r.id]?.attempt, made = app.when(r.job.ticket.createdAt);
    const line = [r.key === 'filed' ? `saved ${app.when(savedAt(r.job))}` : `asked for ${made}`, !attempt ? 'not started' : attempt > 1 ? `attempt ${attempt}` : '', creatorOf(r)].filter(Boolean).join(' · ');
    return `<div class="qjtop" data-course="${esc(r.job.ticket.course)}"><div><span class="st big ${r.tone}"><i></i>${esc(r.label)}</span><p class="muted">${esc(line)}</p>${picturesLine(r)}</div></div>
      ${['saved', 'aside'].includes(groupOf(r.key)) ? '' : pipeline(jobStages(state.ctl.statusOf(r.job).key), 'Where this job is')}`;
  }

  /** What to know about the job as it stands, who makes it, and what can be done with it. */
  function sayHtml(r) {
    const c = state.ctl, j = r.job, run = c.queue.runs[r.id], a = c.actionsOf(j), codex = run?.provider === 'codex', key = r.key;
    const again = a.retry || a.resume, pics = c.picturesOf?.(r.id), problems = j.receipt && !j.receipt.stale ? j.receipt.problems ?? [] : [];
    const says = [
      run?.startError && again ? notice(esc(run.startError.message), { role: 'alert' }) : '',
      key === 'failed' && !run?.startError ? notice(`It ended with an error before the files were done.${c.output(r.id) ? ' <strong>Run details</strong> has what the terminal showed.' : ''} <strong>Resume</strong> goes on from what is there; <strong>Start again</strong> begins a fresh one.`) : '',
      key === 'waiting-pictures' ? notice(`Codex reached your ChatGPT limit before every picture was made. The ${pics?.doc ? 'document' : 'deck'} is already built. This job waits here and makes the rest ${pics?.resetAt ? 'by itself once the limit resets, then finishes as usual' : 'when you press <strong>Make the rest now</strong> after the limit resets'}, even if you close ${APP} and open it later. <strong>Finish without them</strong> places the pictures already made and hands the job to Nest now; <strong>Stop</strong> ends it without them. Nothing is ever bought.`, { icon: 'info' }) : '',
      key === 'interrupted' ? notice(`This run stopped when the window closed. <strong>Resume</strong> ${codex ? 'continues from saved files in a new Codex session' : 'picks up the same Claude Code conversation'}; <strong>Start again</strong> begins a fresh one; <strong>Stop</strong> hands what was made to Nest as cancelled.`) : '',
      ['mismatch', 'rejected', 'partly-filed', 'filing-failed'].includes(key) && problems.length ? notice(problems.map((p) => esc(p.message)).join(' ')) : '',
    ].join('');
    // The model can change on any job that will still run: waiting in line, or stopped and offered Resume or Start again.
    const canModel = a.cancel || again;
    const model = canModel ? `<div class="qmodel">${key !== 'waiting-pictures' ? providerTabs(run?.provider, r.id) : ''}${codex ? '' : modelSelect(c.modelOf(r.id), { attrs: `data-model-for="${esc(r.id)}"`, label: 'Claude model this job runs with', words: key === 'queued' ? 'Runs with' : 'Next run uses' })}</div>` : '';
    const sentAs = state.reviews?.[r.id]?.sentBackAs, look = ['filed', 'partly-filed', 'filing-failed', 'mismatch', 'rejected', 'sent-back'].includes(key);
    const lead = key === 'cancelled' ? '' : 'primary';
    return `${says}${model}<div class="qacts">
      ${key === 'needs-review' ? btn(r, 'td-job', `Review files ${icon('review', { size: 16 })}`, 'primary', ' data-kind="review"') : ''}
      ${a.resume ? btn(r, 'resume', key === 'waiting-pictures' ? 'Make the rest now' : 'Resume', lead) : ''}
      ${a.finishPictures ? btn(r, 'finish-pictures', 'Finish without them') : ''}
      ${a.retry ? btn(r, 'retry', a.resume ? 'Start again' : 'Start', a.resume ? '' : lead) : ''}
      ${a.stop ? btn(r, 'stop', 'Stop') : ''}
      ${a.cancel ? btn(r, 'cancel', `${icon('x', { size: 16 })}Cancel`) : ''}
      ${sentAs && c.jobs.some((x) => x.ticket.jobId === sentAs) ? `<button type="button" class="btn press" data-act="open-queue-job" data-id="${esc(sentAs)}">Open the new job</button>` : ''}
      ${key === 'filed' ? btn(r, 'show-saved', `${icon('folder', { size: 16 })}Show in Files`) : ''}
      ${look ? btn(r, 'td-job', `${icon('review', { size: 16 })}Open in Review`, '', ' data-kind="review"') : ''}
      ${watchButton(r, 'Run details')}</div>`;
  }

  function filesHtml(r) {
    const outs = outputsOf(r.job);
    if (!outs.length) return '';
    const there = outs.every((o) => o.receipt?.file);
    return `<section class="qoutputs"><h3>${there ? 'Files' : 'Files it makes'} <span class="muted">${outs.length}</span></h3>
      <ul>${outs.map((o) => {
        const file = o.receipt?.file ?? o.expectedName, format = String(o.format ?? '').toLowerCase();
        const inside = `<b class="file-kind" data-format="${esc(format)}">${esc(format.toUpperCase())}</b><span>${esc(file)}</span>`;
        return `<li>${o.receipt?.file ? `<button type="button" class="qfile press" data-act="open-saved" data-id="${esc(r.id)}" data-line="${esc(o.line)}" title="Open this file">${inside}</button>` : inside}</li>`;
      }).join('')}</ul></section>`;
  }

  /* ---------- opening a job's files ---------- */
  /**
   * Where one of a job's files is now: File Butler's index knows a saved one that was moved or renamed since, the
   * receipt where it was saved, and a file that isn't saved yet is in the job folder. `rel` is its place in Files.
   */
  function placeOf(job, o) {
    const f = o.receipt?.filed;
    if (!f) return { path: o.receipt?.file ? state.sys.join(job.dir, o.receipt.file) : null, rel: null };
    const lib = state.library, root = lib?.libraryRoot, same = (a, b) => (a ?? '') === (b ?? '');
    const now = lib?.resources?.find((r) => r.resourceId === f.resourceId)?.files?.find((x) => x.role === o.role && x.format === o.format && same(x.version, o.version) && same(x.differentiation, o.differentiation));
    if (now?.path && root) return { path: state.sys.join(root, ...now.path.split(/[\\/]/)), rel: slashes(now.path) };
    const was = f.pc?.path ?? null, home = root && `${slashes(root).replace(/\/+$/, '')}/`;
    return { path: was, rel: home && slashes(was).toLowerCase().startsWith(home.toLowerCase()) ? slashes(was).slice(home.length) : null };
  }
  const slashes = (path) => String(path ?? '').replaceAll('\\', '/');
  function fileOf(jobId, line) {
    const job = state.ctl.jobs.find((x) => x.ticket.jobId === jobId);
    if (!job) throw new Error('That job is no longer in the outbox.');
    const outs = outputsOf(job).filter((o) => o.receipt?.file || o.receipt?.filed);
    // The row's own button opens what the class gets, as Today does: the PDF where there is one, never the key first.
    const o = line ? outs.find((x) => x.line === line) : fileToOpen({ files: outs }) ?? outs[0];
    if (!o) throw new Error("Nest hasn't said where that file is yet. Try again in a moment.");
    return { name: o.receipt.file ?? o.expectedName, ...placeOf(job, o) };
  }

  /* ---------- watching it work: who is on the job, and its terminal. One job at a time ---------- */
  let watching = null, was = { run: null, asking: false, open: null, failed: false };
  const live = document.createElement('div');
  live.id = 'qlive';
  live.innerHTML = '<div id="qcrew"></div><div class="termwrap"><div id="term-slot"></div></div><div id="qfoot"></div>';

  function decideWatch(run, open) {
    const c = state.ctl, now = {
      run: run?.id ?? null, open: open?.id ?? null, asking: !!run && state.asking?.id === run.id,
      failed: !!open && !!c.output(open.id) && (open.key === 'failed' || !!c.queue.runs[open.id]?.startError),
    };
    // The run he watched has ended: its row says what came of it.
    if (watching && now.run !== was.run && watching === was.run) watching = null;
    if (watching && watching !== now.run && watching !== now.open) watching = null;
    if (now.run && now.run !== was.run && state.watchRuns && !watching) watching = now.run;
    // A run that broke shows its terminal once, and a question always does: that is where it is answered.
    if (now.failed && (now.open !== was.open || !was.failed)) { watching = now.open; window.stopFenixFire?.(); }
    if (now.asking && !was.asking) { watching = now.run; term.wantKeys(); }
    was = now;
  }
  function toggleWatch(id) {
    const on = watching !== id;
    watching = on ? id : null;
    // His choice for running jobs holds for the next ones.
    if (id === state.ctl?.running) { state.watchRuns = on; keep('watchRuns', on); }
    drawQueuePage();
    if (on) live.scrollIntoView({ block: 'nearest' });
  }

  function placeLive() {
    const host = watching ? [...document.querySelectorAll('.qhost')].find((x) => x.dataset.id === watching) : null;
    if (!host) { live.remove(); term.stop(); return; }
    if (live.parentNode !== host) host.append(live);
    const c = state.ctl, id = watching, running = c.running === id, a = c.actionsOf(c.jobs.find((x) => x.ticket.jobId === id)), r = { id };
    const shows = running || !!c.output(id);
    live.children[1].hidden = !shows;
    patch(live.querySelector('#qfoot'), `<p class="muted">${running
      ? `The creator runs in the terminal above. You can type to it. ${state.settings.autoFinish === false ? 'When it says it\'s done, press <strong>Finished</strong> (or type <code>/exit</code>) and Nest checks the files.' : 'It closes by itself when it\'s done, and Nest checks the files. Press <strong>Finished</strong> only if it gets stuck.'}`
      : `${shows ? 'What the terminal showed in this window.' : 'No terminal output from this window.'} Files: <code>${esc(c.jobs.find((x) => x.ticket.jobId === id).dir)}</code>`}</p>
      <div class="qacts">${btn(r, 'copy-job-prompt', 'Copy prompt')}${btn(r, 'copy-command', `${icon('terminal', { size: 16 })}Copy command`)}${btn(r, 'open-folder', `${icon('folder', { size: 16 })}Open folder`)}${a.done ? btn(r, 'done', 'I ran it myself – hand to Nest') : ''}</div>`);
    if (shows) term.show(live.querySelector('#term-slot'), id); else term.stop();
  }

  /* The terminal: one xterm, loaded the first time it is looked at. While nobody looks it is off, and shows all of it on opening. */
  const term = (() => {
    let xt = null, fit = null, el = null, shown = null, loading = null, fitted = false, keys = false;
    const load = () => loading ??= (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import(XTERM.js), import(XTERM.fit)]);
      if (!document.querySelector('link[data-xterm]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="vendor/xterm.css" data-xterm>');
      el = document.createElement('div'); el.className = 'term'; el.id = 'term';
      const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
      xt = new Terminal({ fontFamily: "'Cascadia Mono', 'SF Mono', Consolas, 'DejaVu Sans Mono', monospace", fontSize: 13, lineHeight: 1.2, cursorBlink: true, scrollback: 5000, convertEol: false,
        theme: { background: v('--bg'), foreground: v('--text'), cursor: v('--accent'), selectionBackground: v('--hover') } });
      fit = new FitAddon(); xt.loadAddon(fit);
      $('#term-slot')?.append(el); // xterm measures its letters on opening, so it opens where it can be seen
      xt.open(el);
      xt.onData((d) => { if (shown && shown === state.ctl?.running) state.ctl.write(d); });
      new ResizeObserver(refit).observe(el);
    })().catch((e) => { loading = null; throw e; });
    /** The creator draws for the size this terminal has: only a terminal that is on the screen says what that is. */
    function refit() {
      if (!el.isConnected || el.clientWidth < 80 || el.clientHeight < 40) return;
      try { fit.fit(); fitted = true; if (shown && shown === state.ctl?.running) state.ctl.resize(xt.cols, xt.rows); } catch { /* it isn't drawn yet */ }
    }
    return {
      size: () => (fitted ? { cols: Math.max(40, xt.cols), rows: Math.max(10, xt.rows) } : { cols: 120, rows: 32 }),
      data(id, d) { if (id === shown) xt?.write(d); },
      /** Put the keyboard in it once it shows, unless Matt is typing somewhere else. */
      wantKeys() { keys = document.activeElement === document.body; },
      stop() { shown = null; keys = false; },
      async show(slot, id) {
        try { await load(); } catch (e) {
          slot.innerHTML = notice(`The terminal couldn't load (${esc(String(e?.message ?? e))}). Jobs still run; use Copy command to run one yourself.`);
          return;
        }
        if (watching !== id || !slot.isConnected) return; // he closed it, or opened another, while it loaded
        if (el.parentNode !== slot) slot.replaceChildren(el);
        if (shown !== id) {
          refit();
          shown = id;
          xt.reset();
          xt.write(state.ctl.output(id));
          refit(); // a running creator draws again at this size
        }
        if (keys && id === state.ctl.running) { keys = false; xt.textarea?.focus({ preventScroll: true }); }
      },
    };
  })();

  /* ---------- the crew: who is working on the job, from Claude Code's own log files ---------- */
  // `running` is whether the run was going when the list was read: a list read mid-run is read again once the
  // run ends, so the cards never keep "Working" after Claude Code has exited (Dec 14: the Overseer stuck on
  // "Writing its report" on a filed job).
  const crews = new Map(); // job id -> { dir, list, at, running, busy }
  const CREW_ROLES = new Set(['overseer', 'designer', 'auditor', 'researcher', 'librarian', 'secretary', 'janitor', 'textbook-page-designer']);
  const roleClass = (a) => `r-${CREW_ROLES.has(a.type) ? a.type : 'helper'}`;
  /** How the Overseer shows once this job's run is over (Done, or Stopped for a stopped or cut-off run). */
  const crewEnded = (jobId) => endedState(state.ctl?.jobs.find((x) => x.ticket.jobId === jobId));
  async function loadCrew(jobId) {
    const c = state.ctl, run = c?.queue.runs[jobId];
    if (run?.provider === 'codex' || !run?.sessionId) return;
    const x = crews.get(jobId) ?? { dir: null, list: null, at: 0, running: null, busy: false, session: run.sessionId };
    if (x.busy) return;
    if (x.session !== run.sessionId) Object.assign(x, { dir: null, list: null, session: run.sessionId });
    crews.set(jobId, x);
    x.busy = true;
    let running = c.running === jobId;
    try {
      x.dir ??= await findSessionDir(state.sys, run.sessionId);
      x.list = x.dir ? await readCrew(state.sys, x.dir, run.sessionId, { running, ended: crewEnded(jobId) }) : null;
      // The run ended while the logs were being read: read them once more as an ended run.
      if (running && c.running !== jobId && x.dir) {
        running = false;
        x.list = await readCrew(state.sys, x.dir, run.sessionId, { running, ended: crewEnded(jobId) });
      }
      x.at = Date.now();
      x.running = running;
    } catch { x.list = null; x.running = null; } finally { x.busy = false; }
  }
  function crewOf(jobId) {
    const list = settleCrew(crews.get(jobId)?.list ?? null, { running: state.ctl.running === jobId, ended: crewEnded(jobId) });
    return list?.[0]?.start ? list : null;
  }
  /** The crew panel: a lane per agent on one timeline, then a card each with what it is doing now. */
  function crewHtml(list, running) {
    const now = Date.now();
    const t0 = Math.min(...list.map((a) => a.start).filter(Boolean));
    const t1 = running ? now : Math.max(...list.map((a) => a.end ?? a.last ?? t0));
    const span = Math.max(1, t1 - t0);
    const pct = (t) => Math.max(0, Math.min(100, ((t - t0) / span) * 100));
    const STATE = { working: 'Working', waiting: 'Waiting', done: 'Done', stopped: 'Stopped' };
    const lanes = list.map((a) => {
      const end = a.end ?? (running ? now : a.last);
      return `<div class="lane ${roleClass(a)} ${a.state}"><span class="lname"><i></i>${esc(a.role)}</span>
        <span class="track"><span class="bar" style="left:${pct(a.start).toFixed(2)}%;width:${Math.max(0.8, pct(end) - pct(a.start)).toFixed(2)}%"></span></span></div>`;
    }).join('');
    const cards = list.map((a) => {
      const took = shortTime((a.end ?? (running ? now : a.last)) - a.start);
      return `<article class="crewcard ${roleClass(a)} ${a.state}"><div class="avatar" aria-hidden="true"><span>${esc(a.role[0])}</span></div>
        <div class="cbody"><div class="ctop"><b>${esc(a.role)}</b><span class="cstate">${STATE[a.state]}</span></div>
          <div class="ctask">${esc(a.task)}</div>
          ${a.state === 'working' || a.state === 'waiting' ? `<div class="cdoing">${esc(a.action || 'Thinking it through')}</div>` : ''}
          <div class="cnums">${a.model ? `<span title="The model it runs on">${esc(versionName(a.model))}</span>` : ''}<span>${took}</span><span title="How much it is holding in mind right now">${shortCount(a.context)} context</span><span title="Tokens it has written">${shortCount(a.written)} written</span></div></div></article>`;
    }).join('');
    const active = list.filter((a) => a.state === 'working').length;
    const written = list.reduce((n, a) => n + a.written, 0);
    return `<section class="crew card" aria-label="Who is working on this job">
      <header class="crewhead"><h3>Who's working</h3><span class="muted">${running ? `${active} working now · ` : ''}${count(list.length, 'agent')} · ${shortTime(span)} · ${shortCount(written)} tokens written</span></header>
      <div class="lanes">${lanes}<div class="axis"><span>${new Date(t0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span><span>${running ? 'now' : new Date(t1).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div></div>
      <div class="crewcards">${cards}</div></section>`;
  }
  /** The same crew in one line on the Now card: who is busy and with what. */
  function teamHtml(list) {
    const busy = list.filter((a) => a.state === 'working' || a.state === 'waiting'), done = list.length - busy.length;
    return `${busy.map((a) => `<span class="qmate crewcard ${roleClass(a)} ${a.state}"><span class="avatar" aria-hidden="true"><span>${esc(a.role[0])}</span></span><b>${esc(a.role)}</b><span class="cdoing">${esc(a.action || 'Thinking it through')}</span></span>`).join('')}${done ? `<span class="muted">${done} done</span>` : ''}`;
  }
  function drawTeams() {
    const c = state.ctl;
    if (!c || !$('#qnow')) return;
    for (const id of new Set([c.running, watching].filter(Boolean))) {
      const x = crews.get(id), running = c.running === id;
      if (!x || x.running !== running || (running && Date.now() - x.at > 4000)) loadCrew(id).then(paintTeams);
    }
    paintTeams();
  }
  function paintTeams() {
    const c = state.ctl;
    if (!c || !$('#qnow')) return;
    const now = c.running && crewOf(c.running), seen = watching && crewOf(watching);
    drawTitle();
    patch($('#qteam'), now ? teamHtml(now) : '');
    patch(live.querySelector('#qcrew'), seen ? crewHtml(seen, c.running === watching) : '');
  }
  setInterval(() => { if (state.tab === 'queue' && state.ctl?.running) drawTeams(); }, 2000);

  /* ---------- the page's buttons ---------- */
  const rowOf = (id) => [...document.querySelectorAll('.qrow')].find((x) => x.dataset.id === id);
  /** Open a row, or close it. The row stays under the mouse when the one above it closes. */
  function toggleJob(id) {
    const before = rowOf(id)?.getBoundingClientRect().top, open = rowOf(id)?.classList.contains('open');
    state.viewJob = open ? '' : id;
    drawQueuePage();
    const row = rowOf(id);
    if (!row || before == null) return;
    $('#main').scrollTop += row.getBoundingClientRect().top - before;
    if (!open) row.scrollIntoView({ block: 'nearest' });
  }
  /** Come to the Queue with this job open: from Today, the Unit map, the search or Review. */
  function openJob(id) {
    state.viewJob = id;
    app.show('queue');
    (state.asking?.id === id ? live.querySelector('.termwrap') : rowOf(id))?.scrollIntoView({ block: 'nearest' });
  }
  /** Returns true when it handled the press. */
  async function queueAct(act, b) {
    if (act === 'view-job') toggleJob(b.dataset.id);
    else if (act === 'open-queue-job') openJob(b.dataset.id);
    else if (act === 'watch-job') toggleWatch(b.dataset.id);
    else if (act === 'queue-filter') { state.queueFilter = b.dataset.v; drawQueuePage(); } else if (act === 'open-saved') {
      const { name, path } = fileOf(b.dataset.id, b.dataset.line);
      if (!path || !await state.sys.exists(path)) throw new Error(`${name} isn't where it was saved. Look for it under Files.`);
      await state.sys.open(path);
    } else if (act === 'show-saved') {
      const { rel } = fileOf(b.dataset.id);
      if (rel) app.openInFiles({ library: null, path: rel, file: true }); else app.show('files');
    } else return false;
    return true;
  }

  Object.assign(app, { drawQueuePage, jobIcon, openJob, queueAct, queueSummary, queueView, termSize: () => term.size(), termData: (id, d) => term.data(id, d) });
}
