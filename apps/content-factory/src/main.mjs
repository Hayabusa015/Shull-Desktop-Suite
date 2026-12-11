/* Content Factory: the page. Logic lives in the modules beside this file (tested in Node); this file
 * draws the shell and wires it to the Claude desktop app's `desktop` API (plan §4, §9; playbook C1). */
import { ICONS } from './core/icons.generated.mjs';
import { makeSys, urlMaker } from './core/host.mjs';
import { checkAll, ready, cloneWorkWork, findOutbox, findClaude, findWorkWork, pullWorkWork } from './core/setup.mjs';
import { loadCourses, courseList } from './core/workwork.mjs';
import { checkConnection, statusLine, MIN_FILE_BUTLER } from './core/connect.mjs';
import { loadSettings, saveSettings, loadQueue, saveQueue, loadReviews, saveReviews } from './core/settings.mjs';
import { createControl } from './run/control.mjs';
import { claudeCommandLine, shellQuote, FILES } from './run/runner.mjs';
import { documents, pdfPairs, runChecks as autoChecks, fileState, filedBadge, writeFileRequest, replaceable, decide, canDecide, needsReview, reviewable, DECISIONS } from './review/review.mjs';
import { renderPdf } from './review/pdfview.mjs';
import { CF_VERSION } from './create/job.mjs';
import { templateFor, readTemplateList, useTemplates, templateSource } from './content/templates.mjs';
import { loadGallery, choosePreview, hasKeys, previewImage } from './create/gallery.mjs';
import { checkTicket } from './check.mjs';
import { planJob, buildTicket, buildPrompt, formsFor, optionsFor, canTicket, newJobId } from './create/job.mjs';
import { EXAM_SCOPES, EXAM_LABEL, EXAM_KINDS, TEST_KINDS, DIFFICULTY, PHYSICS_WRITTEN_FIT, examOptions, tickedKinds, schoolYear, examFolder, planExam, buildExamTicket, buildExamPrompt } from './create/exam.mjs';
import { OBJECTIVES, familyOf, listResources, planRevision, buildRevisionTicket, buildRevisionPrompt } from './create/revise.mjs';
import { STATUSES, statusInfo, columns, unitGrid, courseCells, progress, missing } from './review/unitmap.mjs';
import { estimate, secondsPerFile, filesDone, clock } from './run/progress.mjs';
import { submitButton, jobPhase, jobStages, pipeline, segments, satinBar, indeterminate, dial, skeleton, loader, fillButton, installRipple } from './core/ui.mjs';
import { plannerStore } from './planner/plannerstore.mjs';
import { plannerSession } from './planner/plannersession.mjs';
import { plannerHtml, todayHtml, readEditor, readScanForm, VIEWS as PLANNER_VIEWS } from './planner/plannerview.mjs';
import { scanInstructions, guessClass, readScan, moveProposal, proposalLessons, icanRequest, cleanIcan } from './planner/planscan.mjs';
import { paths as remotePaths, catalogFrom, makeRequest, resolveRequest, requestLine, remoteStore } from './phone/remote.mjs';
import { findSessionDir, readCrew, shortCount, shortTime } from './run/crew.mjs';
import { typeLabel, loadLibrary, indexLibrary, splitFor, toggleCode, allCodes, validCodes, documentCount, summary } from './create/pick.mjs';

{
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, { size = 18, duo = false } = {}) =>
    `<svg class="i" viewBox="0 0 256 256" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">${ICONS[name][duo ? 'duotone' : 'regular']}</svg>`;
  // xterm.js, pinned to the versions in package.json (tests use those copies). Loaded from jsdelivr, which the
  // artifact allows for scripts; only its small stylesheet is published with the app.
  const XTERM = { js: 'https://cdn.jsdelivr.net/npm/@xterm/xterm@6.0.0/lib/xterm.mjs', fit: 'https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.11.0/lib/addon-fit.mjs' };
  const COURSE_ICON = { chemistry: 'flask', physics: 'atom', geology: 'mountains' };

  const TABS = [
    { id: 'create', label: 'Create', icon: 'pulse' },
    { id: 'planner', label: 'Planner', icon: 'calendar' },
    { id: 'map', label: 'Unit map', icon: 'grid' },
    { id: 'queue', label: 'Queue', icon: 'queue' },
    { id: 'review', label: 'Review', icon: 'review' },
    { id: 'library', label: 'Library', icon: 'library' },
    { id: 'rules', label: 'Rules', icon: 'rules' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];
  // What each tab becomes, and when (playbook). Shown honestly until then.
  const LATER = {};

  const pref = (k, d) => { try { return JSON.parse(localStorage.getItem(`cf.${k}`)) ?? d; } catch { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(`cf.${k}`, JSON.stringify(v)); } catch { /* fine */ } };

  const state = {
    mode: 'opening', // opening | browser | phone | gate | setup | ready
    desktop: null, sys: null, settings: {}, checks: null, pack: null, packError: null,
    permission: null, tab: pref('tab', 'create'), sel: pref('sel', null), open: pref('open', {}),
    busy: {}, editing: null, installState: null,
    notes: pref('notes', {}), options: pref('options', {}), forms: {}, promptEdit: null, device: 'this-computer',
    hiddenTypes: pref('hiddenTypes', []), revise: null, libFilter: { course: '', text: '' },
    library: null, codes: pref('codes', {}), split: pref('split', null),
    exam: pref('exam', 'unit'), examPicks: pref('examPicks', {}), examOpts: pref('examOpts', {}), examNotes: pref('examNotes', {}),
    ctl: null, viewJob: pref('viewJob', null), generating: false,
    reviewCount: 0, fileKeys: new Map(), reviews: {}, reviewJob: pref('reviewJob', null), pdf: new Map(), reviewNote: {}, justFiled: new Set(),
    planner: { session: null, ready: false, unavailable: null, scan: null, view: pref('plView', 'week'), date: null, editing: null, imp: null, stab: 'classes', settingsOpen: false, pop: null, drop: null, dragId: null, density: pref('plDensity', 'semi'), undo: null, busy: false, conflict: null, mine: null, notice: null, yearError: null, editError: null, draft: {} },
    zoom: null, pageSize: pref('pageSize', 'side'),
    remote: { store: null, opening: null, catalog: null, requests: [], status: null, sending: false, error: null },
    gallery: null, variant: pref('variant', 'student'), template: pref('template', null), images: new Map(), pages: null,
  };

  /* ---------- theme: the viewer's data-theme, or the system's ---------- */
  const mq = matchMedia('(prefers-color-scheme: light)');
  const ownTheme = !document.documentElement.dataset.theme;
  const applyTheme = () => { if (ownTheme) document.documentElement.dataset.theme = mq.matches ? 'light' : 'dark'; };
  applyTheme();
  mq.addEventListener('change', applyTheme);

  /* ---------- toast ---------- */
  let toastTimer;
  /** A small notification. `tone`: info | ok | bad. `action`: {label, act} runs through the normal click handler (Undo, Retry, Open). */
  const TOAST_ICON = { ok: '<path d="M3 8.5l3.2 3.2L13 4.8"/>', bad: '<path d="M8 2l6.5 11.5h-13zM8 6.5v3M8 11.6v.1"/>', info: '<path d="M8 7v5M8 4.4v.1"/>' };
  const toast = (msg, { tone = 'info', action = null } = {}) => {
    const t = $('#toast');
    t.className = `toast ${tone}`;
    t.innerHTML = `<span class="t-ico"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOAST_ICON[tone] ?? TOAST_ICON.info}</svg></span><span class="t-msg">${esc(msg)}</span>${action ? `<button type="button" class="btn press edge t-act" data-act="${esc(action.act)}">${esc(action.label)}</button>` : ''}`;
    t.hidden = true; void t.offsetWidth; // restart the entrance
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 5200);
  };

  installRipple();

  /* ---------- app icon: drawn, never a stock tile ---------- */
  /* The app icon: the shared Laboratory Graphite mark (packages/design-system/logo.svg), drawn here
   * because the host wants a data URL synchronously. Same shapes, same colours as the SVG. */
  function drawIcon(px = 256) {
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d');
    g.scale(px / 256, px / 256);
    g.beginPath(); g.roundRect(4, 4, 248, 248, 44); g.fillStyle = '#1A1D20'; g.fill();
    g.lineWidth = 9; g.strokeStyle = '#6B95BD';
    g.beginPath(); g.arc(128, 128, 88, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#6B95BD';
    for (const [x, y] of [[189, 65], [67, 191]]) { g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fill(); }
    const wave = new Path2D('M16 134 H74 L94 94 L116 178 L140 54 L164 178 L186 94 L206 134 H240');
    g.lineJoin = g.lineCap = 'round'; g.lineWidth = 12; g.strokeStyle = '#A7D26F'; g.stroke(wave);
    return c.toDataURL('image/png');
  }
  $('#brand-tile').innerHTML = '<img src="logo.svg" alt="" width="40" height="40">';

  /* ---------- tabs ---------- */
  function renderTabs() {
    const nav = $('#tabs');
    nav.querySelectorAll('.tab').forEach((b) => b.remove());
    nav.insertAdjacentHTML('beforeend', shownTabs().map((t) =>
      `<button type="button" class="tab press" data-tab="${t.id}" ${state.tab === t.id ? 'aria-current="page"' : ''}>${icon(t.icon, { duo: state.tab === t.id })}<span>${t.label}</span>${t.id === 'review' && state.reviewCount ? `<b class="tabcount" aria-label="${state.reviewCount} to review">${state.reviewCount}</b>` : ''}</button>`).join(''));
    requestAnimationFrame(moveGlow);
  }
  const PHONE_TABS = new Set(['create', 'planner', 'queue']);
  const shownTabs = () => (state.mode === 'phone' ? TABS.filter((t) => PHONE_TABS.has(t.id)) : TABS);
  function moveGlow() {
    const on = $(`.tab[data-tab="${state.tab}"]`);
    const glow = $('#tab-glow');
    if (!on) return;
    glow.style.width = `${on.offsetWidth}px`;
    glow.style.transform = `translateX(${on.offsetLeft}px)`;
  }
  addEventListener('resize', moveGlow);
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (!b) return;
    state.tab = b.dataset.tab;
    keep('tab', state.tab);
    document.querySelectorAll('.tab').forEach((x) => {
      const on = x.dataset.tab === state.tab;
      x.toggleAttribute('aria-current', on);
      if (on) x.setAttribute('aria-current', 'page');
      const t = TABS.find((y) => y.id === x.dataset.tab);
      x.querySelector('svg').outerHTML = icon(t.icon, { duo: on });
    });
    moveGlow();
    renderMain();
  });

  /* ---------- sidebar: courses -> units (-> sections) from DECISIONS.md ---------- */
  $('#rail-toggle').innerHTML = icon('sidebar');
  const setRail = (on) => { $('#body').classList.toggle('rail', on); keep('rail', on); $('#rail-toggle').setAttribute('aria-label', on ? 'Expand the sidebar' : 'Collapse the sidebar'); };
  setRail(pref('rail', false));
  $('#rail-toggle').addEventListener('click', () => setRail(!$('#body').classList.contains('rail')));

  function renderTree() {
    const tree = $('#tree');
    if (!state.pack) {
      tree.innerHTML = `<li class="tree-empty lbl">${state.packError ? esc(state.packError) : 'The course tree appears once WorkWork is set up.'}</li>`;
      return;
    }
    tree.innerHTML = courseList(state.pack).map((c) => {
      const open = state.open[c.slug] ?? (state.sel?.course === c.slug);
      return `<li data-course="${c.slug}">
        <button type="button" class="tree-row course press" data-toggle="${c.slug}" aria-expanded="${open}" title="${esc(c.name)}">
          <span class="tw${open ? ' open' : ''}">${icon('caret', { size: 12 })}</span><span class="cicon">${icon(COURSE_ICON[c.slug], { size: 18, duo: true })}</span>
          <span class="tname">${esc(c.name)}</span><span class="count">${c.units.length}</span></button>
        ${open ? `<ul>${c.units.map((u) => {
          const on = state.sel?.course === c.slug && state.sel?.unit === u.number;
          return `<li><button type="button" class="tree-row press" data-unit="${c.slug}:${u.number}" ${on ? 'aria-current="true"' : ''} title="Unit ${u.number} · ${esc(u.title)}">
            <span class="ucode">U${u.number}</span><span class="tname">${esc(u.title)}</span>${ring(unitProgress(c, u))}<span class="count">${u.sections.length}</span></button></li>`;
        }).join('')}</ul>` : ''}
      </li>`;
    }).join('');
  }
  $('#tree').addEventListener('click', (e) => {
    const t = e.target.closest('[data-toggle]');
    if (t) {
      const slug = t.dataset.toggle;
      if ($('#body').classList.contains('rail')) setRail(false);
      state.open[slug] = !(state.open[slug] ?? (state.sel?.course === slug));
      keep('open', state.open);
      renderTree();
      return;
    }
    const u = e.target.closest('[data-unit]');
    if (u) {
      const [course, unit] = u.dataset.unit.split(':');
      state.sel = { course, unit: Number(unit) };
      keep('sel', state.sel);
      if (state.tab !== 'create') $('.tab[data-tab="create"]').click();
      renderTree();
      renderMain();
      if (state.gallery) loadPreviews();
    }
  });

  /* ---------- status bar ---------- */
  function renderStatus() {
    const c = state.checks;
    const parts = [];
    if (state.mode === 'browser') parts.push('<span><i class="dot"></i>Runs as a desktop app</span>');
    if (state.mode === 'phone') {
      const st = state.remote.status, cat = state.remote.catalog;
      parts.push(`<span><i class="dot ${pcOpen(st) ? 'ok' : ''}"></i>${st ? `${esc(st.device ?? 'Your PC')}: ${pcOpen(st) ? 'open now' : `last open ${esc(when(st.seenAt))}`}` : 'Your PC: not seen yet'}</span>`);
      if (cat?.commit) parts.push(`<span>${icon('git', { size: 15 })}Courses from WorkWork <span class="mono">${esc(String(cat.commit).slice(0, 7))}</span></span>`);
    }
    if (state.pack) {
      parts.push(`<span title="${esc(state.pack.origin.dir)}">${icon('git', { size: 15 })}WorkWork <span class="mono">${esc(state.pack.commit.slice(0, 7))}</span>${state.pack.origin.localChanges ? ' · local changes' : ''}</span>`);
    } else if (c) parts.push(`<span><i class="dot warn"></i>WorkWork: ${c.workwork?.ok ? 'reading…' : 'not set up'}</span>`);
    if (c) {
      parts.push(`<span><i class="dot ${c.claude?.ok ? 'ok' : 'warn'}"></i>${c.claude?.ok ? esc(c.claude.detail) : 'Claude Code not found'}</span>`);
      const fbs = state.connection ? statusLine(state.connection) : { tone: c.outbox?.watched ? 'ok' : c.outbox?.ok ? '' : 'warn', text: `File Butler: ${c.outbox?.watched ? 'watching the outbox' : c.outbox?.ok ? 'not watching yet' : 'no outbox'}` };
      parts.push(`<span><i class="dot ${fbs.tone}"></i>${esc(fbs.text)}</span>`);
    }
    if (state.mode !== 'browser' && state.mode !== 'phone') parts.push(`<span><i class="dot ${state.remote.store ? 'ok' : ''}"></i>${state.remote.store ? 'Phone jobs: on' : 'Sync: not set up yet'}</span>`);
    $('#status').innerHTML = parts.join('');
  }

  /* ---------- main ---------- */
  function renderMain() {
    const m = $('#main');
    if (state.mode === 'opening') { m.innerHTML = '<p class="loading">Opening Content Factory…</p>'; return; }
    // The Planner opens anywhere, a plain browser included (plan §10): it needs no desktop access.
    if (state.tab === 'planner') { m.innerHTML = plannerView(); return; }
    if (state.mode === 'phone') { m.innerHTML = state.tab === 'queue' ? phoneQueueView() : phoneCreateView(); return; }
    if (state.mode === 'browser') { m.innerHTML = browserView(); return; }
    if (state.mode === 'gate') { m.innerHTML = gateView(); return; }
    if (state.tab === 'settings' || state.mode === 'setup') { m.innerHTML = setupView(state.mode === 'setup'); return; }
    if (state.tab === 'rules') { m.innerHTML = rulesView(); return; }
    if (state.tab === 'create') { m.innerHTML = createView(); return; }
    if (state.tab === 'queue') { m.innerHTML = queueView(); mountTerminal(); return; }
    if (state.tab === 'review') { m.innerHTML = reviewView(); loadReviewPdfs(); return; }
    if (state.tab === 'library') { m.innerHTML = libraryView(); return; }
    if (state.tab === 'map') { m.innerHTML = mapView(); return; }
    const [title, what] = LATER[state.tab];
    m.innerHTML = `<h1 class="page-title">${esc(title)}</h1><div class="card placeholder"><p class="lede" style="margin:0">${esc(what)}</p><p class="next-note">Not built yet. It arrives in a later step of the build.</p></div>`;
  }

  function browserView() {
    const can = state.installState === 'available', inst = state.installState === 'installed';
    return `<div class="card gate"><h2>Content Factory runs as a desktop app</h2>
      <p>It works with files and programs on your computer (Claude Code, your WorkWork folder, File Butler's outbox), so it opens in its own window from the Claude desktop app.</p>
      ${can ? `<button type="button" class="btn primary press" data-act="install">${icon('download')}Install as app</button>`
        : inst && state.desktop?.install?.open ? `<button type="button" class="btn primary press" data-act="open-app">Open the app</button>`
        : '<p style="margin:0">Open this page in the Claude desktop app and choose <strong>Install as app</strong> from its menu.</p>'}</div>`;
  }

  function gateView() {
    const p = state.permission;
    return `<div class="card gate"><h2>Content Factory needs access to this computer</h2>
      <p>To find Claude Code, read your WorkWork folder and leave documents in File Butler's outbox, it needs full access to files and programs. It never deletes or replaces your files; anything it would change is shown first.</p>
      ${p === 'denied' ? `<p>Access was turned off for this app.</p><button type="button" class="btn primary press" data-act="manage">Open permissions</button>`
        : p === 'unavailable' ? '<p>Access isn\'t available in this window right now. If Claude is still signing in, wait a moment and reopen the app.</p><button type="button" class="btn press" data-act="recheck-perm">Try again</button>'
        : `<button type="button" class="btn primary press" data-act="allow">Allow access and check this computer</button>`}</div>`;
  }

  const ROWS = [
    ['claude', 'Claude Code', 'Makes the documents, on your Claude subscription.'],
    ['workwork', 'WorkWork', 'The rules, templates and curriculum. Read live, never copied.'],
    ['outbox', 'Content Factory outbox', 'Where finished documents wait for File Butler.'],
    ['fileButler', 'File Butler', 'Files and backs up what Content Factory makes.'],
    ['git', 'Git', 'Gets WorkWork and keeps it current.'],
    ['python', 'Python 3', "Runs WorkWork's document builders."],
    ['libreoffice', 'LibreOffice', 'Makes PDFs and page previews.'],
  ];
  const NEEDED = new Set(['claude', 'workwork', 'outbox']);

  /** Connect File Butler: each step, what was found, and what to do (playbook C10). */
  function connectView() {
    const cn = state.connection;
    if (!state.checks) return '';
    if (!cn) return `<section class="connect"><h2>Connect File Butler</h2><p class="det">Couldn't read File Butler's side just now. Choose Check again.</p></section>`;
    const items = cn.steps.map((s) => `<li class="cstep ${s.state}" data-step="${s.id}"><span class="st">${s.state === 'ok' ? icon('check', { size: 14 }) : s.state === 'bad' ? icon('warn', { size: 14 }) : icon('info', { size: 14 })}</span>
      <div><div class="name">${esc(s.label)}</div><div class="det">${esc(s.detail)}</div>${s.fix ? `<div class="fix">${esc(s.fix)}</div>` : ''}</div></li>`).join('');
    return `<section class="connect ${cn.connected ? 'ok' : ''}" aria-label="Connect File Butler"><h2>Connect File Butler</h2>
      <p class="det">${esc(cn.connected ? `Connected. Documents left in the outbox are filed when you press File. It needs File Butler ${MIN_FILE_BUTLER} or newer, open from your Teaching profile.` : cn.headline)}</p>
      <ol class="csteps">${items}</ol></section>`;
  }

  /** How jobs end on this computer. On: a run closes itself once its last step writes .done.json. */
  function jobsSettingsView() {
    const on = state.settings.autoFinish !== false;
    const outbox = state.checks?.outbox?.dir;
    return `<section class="jobset" aria-label="Jobs"><h2>Jobs</h2>
      <div class="jobrow"><div><div class="name">Finish jobs by themselves</div>
        <div class="det">${on ? 'When Claude Code says the job is done, Content Factory closes it and File Butler checks the files. You only press Finished if a job gets stuck.' : 'You press Finished when Claude Code says the job is done.'}</div></div>
        <div class="seg" role="group" aria-label="Finish jobs by themselves">${[['on', 'On'], ['off', 'Off']].map(([v, l]) => `<button type="button" data-act="auto-finish" data-v="${v}" aria-pressed="${(v === 'on') === on}">${l}</button>`).join('')}</div></div>
      <p class="det">Claude Code asks you to trust each new job folder unless you trust the outbox once. In a terminal, run <span class="mono">claude</span> in ${outbox ? `<span class="mono">${esc(outbox)}</span>` : 'the outbox folder'}, answer Yes when it asks whether you trust the folder, then type <span class="mono">/exit</span>. Every job folder inside it is covered from then on.</p>
    </section>`;
  }

  function setupView(first) {
    const c = state.checks;
    const rows = ROWS.map(([k, name, why]) => {
      const r = c?.[k];
      const cls = !r ? 'wait' : r.ok ? 'ok' : NEEDED.has(k) ? 'bad' : 'soft';
      const det = r?.ok ? (r.note ? `${r.detail} · ${r.note}` : r.detail) : (r?.problem ?? why);
      const acts = [];
      if (k === 'claude') acts.push(`<button type="button" class="btn press" data-edit="claude">Choose where claude is…</button>`);
      if (k === 'workwork') {
        if (r && !r.ok && r.canClone && c.git?.ok) acts.push(`<button type="button" class="btn primary press${state.busy.clone ? ' busy' : ''}" data-act="clone" ${state.busy.clone ? 'disabled' : ''}>Get WorkWork</button>`);
        if (r?.ok && r.canPull) acts.push(`<button type="button" class="btn press${state.busy.pull ? ' busy' : ''}" data-act="pull" ${state.busy.pull ? 'disabled' : ''}>${icon('refresh', { size: 16 })}Update</button>`);
        acts.push(`<button type="button" class="btn press" data-edit="workwork">Use another folder…</button>`);
      }
      if (k === 'outbox' && r && !r.ok) acts.push(`<button type="button" class="btn primary press" data-act="outbox">Make the outbox</button>`);
      const editing = state.editing === k;
      const value = k === 'workwork' ? (state.settings.workwork ?? r?.dir ?? '') : (state.settings.claude ?? '');
      return `<li class="check ${cls}" data-row="${k}">
        <span class="st">${!r ? '' : r.ok ? icon('check', { size: 16 }) : icon(NEEDED.has(k) ? 'warn' : 'info', { size: 16 })}</span>
        <div><div class="name">${esc(name)}${NEEDED.has(k) ? '' : ' <span class="det">(advised)</span>'}</div>
          <div class="det ${r?.ok && (k === 'workwork' || k === 'outbox') ? 'mono' : ''}">${esc(det)}</div>
          ${r && !r.ok && r.fix ? `<div class="fix">${esc(r.fix)}</div>` : ''}
          ${k === 'workwork' && !r?.ok && r?.canClone && c?.git?.ok ? `<div class="fix">Get WorkWork clones it into <span class="mono">${esc(r.dir)}</span>.</div>` : ''}</div>
        <div class="acts">${acts.join('')}</div>
        ${editing ? `<form data-form="${k}"><input id="path-${k}" value="${esc(value)}" placeholder="${k === 'claude' ? 'C:\\Users\\…\\.local\\bin\\claude.exe' : 'C:\\Users\\…\\Documents\\Shull\\WorkWork'}" aria-label="${esc(name)} location" autocomplete="off" spellcheck="false"><button class="btn primary press" type="submit">Use it</button><button class="btn press" type="button" data-act="cancel-edit">Cancel</button></form>` : ''}
      </li>`;
    }).join('');
    const done = ready(c);
    return `<h1 class="page-title">${first ? 'Set up Content Factory' : 'Settings'}</h1>
      <p class="lede">${first ? 'A one-time check of this computer. Each item says what it is for, and what to do if it is missing.' : 'What this computer has, and where Content Factory looks for it.'}</p>
      <ul class="checks">${rows}</ul>
      ${connectView()}
      ${first ? '' : jobsSettingsView()}
      <div class="setup-foot"><button type="button" class="btn press${state.busy.check ? ' busy' : ''}" data-act="check" ${state.busy.check ? 'disabled' : ''}>${icon('refresh', { size: 16 })}Check again</button>
        ${first && done ? `<button type="button" class="btn primary press" data-act="finish">Open Content Factory</button>` : ''}
        ${first && !done && c ? '<span class="det">Claude Code, WorkWork and the outbox are needed to continue.</span>' : ''}</div>`;
  }

  function currentUnit() {
    const list = courseList(state.pack);
    let course = list.find((c) => c.slug === state.sel?.course);
    let unit = course?.units.find((u) => u.number === state.sel?.unit);
    if (!unit) { course = list[0]; unit = course?.units.find((u) => u.number >= 1) ?? course?.units[0]; }
    return { course, unit };
  }

  /** Why there's no course tree yet, in plain words. Never blank. */
  function whyNoPack() {
    if (state.packError) return state.packError;
    const c = state.checks;
    if (!c) return state.busy.check ? 'Still checking Claude Code, Git and WorkWork. This usually takes a few seconds.' : "The startup checks haven't run. Open Settings and choose Check again.";
    if (!ready(c)) {
      const probs = ['claude', 'workwork', 'outbox'].filter((k) => !c[k]?.ok).map((k) => c[k]?.problem).filter(Boolean);
      return probs.length ? probs.join(' ') : 'A startup check failed. Open Settings to see which.';
    }
    return 'Reading the course files from WorkWork…';
  }

  function createView() {
    if (!state.pack) {
      return `<h1 class="page-title">Create</h1><div class="notice">${icon('warn')}<span><strong>The course tree couldn't be read.</strong> ${esc(whyNoPack())}</span></div>`;
    }
    const { course, unit } = currentUnit();
    if (!unit) return '<h1 class="page-title">Create</h1><p class="lede">No units were found in WorkWork.</p>';
    if (isExam()) return `<div data-course="${course.slug}">${createHead()}${examView(course)}</div>`;
    return `<div data-course="${course.slug}">${createHead()}
      ${galleryView(course)}
      ${unitView(course, unit)}
      ${sectionsView(course, unit)}
      ${jobView(course, unit)}
      ${pickBar(course, unit)}
    </div>`;
  }

  const isExam = () => state.exam === 'midterm' || state.exam === 'final';
  /** The page title and the Unit / Midterm / Final switch. */
  function createHead() {
    return `<div class="gal-head"><h1 class="page-title">Create</h1>
      <div class="seg examseg" role="group" aria-label="A unit, or a midterm or final exam">${[['unit', 'Unit'], ['midterm', 'Midterm'], ['final', 'Final']].map(([v, l]) => `<button data-act="exam-mode" data-v="${v}" aria-pressed="${state.exam === v}">${l}</button>`).join('')}</div></div>`;
  }

  const exists = () => (state.library?.ok ? indexLibrary(state.library.resources) : null);
  const codesFor = (course, unit) => validCodes(unit, state.codes[`${course.slug}:${unit.number}`]);
  const familyName = () => state.gallery?.families?.find((f) => f.id === state.template)?.name ?? null;

  const courseChips = (course) => courseList(state.pack).map((c) => `<button class="cchip" data-course="${c.slug}" data-act="course" data-c="${c.slug}" aria-pressed="${c.slug === course.slug}">${icon(COURSE_ICON[c.slug], { size: 16, duo: true })}${esc(c.name)}</button>`).join('');

  /* ---------- midterm and final exams (WorkWork SHULL-CHG-0165, 0166, 0169, 0171) ---------- */
  /** Each course keeps one selection and one set of options for its midterm and another for its final. */
  const examKey = (course) => `${course.slug}:${state.exam}`;
  const examPicksFor = (course) => state.examPicks[examKey(course)] ?? (state.exam === 'midterm' ? state.examPicks[course.slug] : null) ?? {};
  const examOptsFor = (course) => examOptions(course, state.examOpts[examKey(course)]);
  const examNotesFor = (course) => state.examNotes[examKey(course)] ?? '';
  /** Change one exam option ("mc.count", "written.versions", "study"...). A slider updates in place so it keeps the pointer. */
  function setExamOpt(course, path, value, redraw = false) {
    const cur = examOptsFor(course);
    const [a, b] = path.split('.');
    const next = b ? { ...cur, [a]: { ...cur[a], [b]: value } } : { ...cur, [a]: value };
    state.examOpts = { ...state.examOpts, [examKey(course)]: examOptions(course, next) };
    keep('examOpts', state.examOpts);
    if (redraw) { renderMain(); return; }
    const o = state.examOpts[examKey(course)];
    const out = $(`[data-xout="${path}"]`);
    if (out && b === 'count') out.textContent = String(o[a].count);
    if (out && b === 'difficulty') out.textContent = `${o[a].difficulty} · ${DIFFICULTY[o[a].difficulty]}`;
    const w = $(`[data-xwarn="${a}"]`);
    if (w) { const over = a === 'written' && course.slug === 'physics' && o.written.count > PHYSICS_WRITTEN_FIT; w.hidden = !over; w.innerHTML = over ? `${icon('warn', { size: 14 })}${o.written.count} problems may not fit the 2-page limit.` : ''; }
    if (!$('#preview') && !examPlanless(course)) { renderMain(); return; }
    renderPreview();
    const bar = $('.pickbar'); if (bar) bar.outerHTML = examPickBar(course);
  }
  const slider = (path, v, { min, max }, label, out) => `<label class="xslide"><span>${esc(label)}</span>
      <input type="range" min="${min}" max="${max}" step="1" value="${v}" data-xopt="${path}" aria-label="${esc(label)}" /><output data-xout="${path}">${esc(out)}</output></label>`;

  function examView(course) {
    const label = EXAM_LABEL[state.exam];
    const picks = examPicksFor(course);
    const o = examOptsFor(course);
    const units = course.units.filter((u) => u.sections.length).map((u, i) => {
      const on = (picks[u.number] ?? []).filter((c) => u.sections.some((s) => s.code === c));
      const state_ = on.length === 0 ? 'none' : on.length === u.sections.length ? 'all' : 'some';
      return `<li class="xunit ${state_}" style="--i:${i}">
        <button class="xuhead" data-act="xunit" data-u="${u.number}" aria-pressed="${state_ !== 'none'}">
          <span class="tick">${state_ === 'all' ? icon('check', { size: 16 }) : state_ === 'some' ? '<i class="part"></i>' : ''}</span>
          <span class="ucode">U${u.number}</span><span class="utitle">${esc(u.title)}</span>
          <span class="umeta">${on.length ? `${on.length} of ${u.sections.length}` : `${u.sections.length} section${u.sections.length === 1 ? '' : 's'}`}</span></button>
        <div class="xsecs">${u.sections.map((s) => `<button class="xsec" data-act="xsec" data-u="${u.number}" data-code="${esc(s.code)}" aria-pressed="${on.includes(s.code)}" title="${esc(s.title)}"><b>${esc(s.code)}</b> ${esc(s.short || s.title)}</button>`).join('')}</div></li>`;
    }).join('');
    const sel = planExam({ pack: state.pack, course, scope: state.exam, picks, kindId: 'study-guide', opts: o }).selection;
    const card = (k, body) => {
      const K = EXAM_KINDS[k], on = k === 'study-guide' ? o.study : o[k].on;
      return `<div class="kcard${on ? ' on' : ''}"><button class="khead" data-act="xtick" data-k="${k}" aria-pressed="${on}">
          <span class="tick">${on ? icon('check', { size: 16 }) : ''}</span><b>${esc(K.name)}</b><span>${esc(K.blurb)}</span></button>
        ${on ? `<div class="kbody">${body}</div>` : ''}</div>`;
    };
    const testBody = (k) => {
      const K = EXAM_KINDS[k], t = o[k];
      const vers = K.versions.max > 1 ? `<div class="xvers"><span>Versions</span><div class="seg" role="group" aria-label="Written test versions">${[1, 2, 3].map((n) => `<button data-act="xvers" data-k="${k}" data-v="${n}" aria-pressed="${t.versions === n}">${'ABC'.slice(0, n).split('').join(', ')}</button>`).join('')}</div></div>`
        : '<div class="xvers"><span>Versions</span><span class="muted">A only (for Edulastic)</span></div>';
      const warn = k === 'written' && course.slug === 'physics' && t.count > PHYSICS_WRITTEN_FIT
        ? `<p class="xwarn" data-xwarn="${k}">${icon('warn', { size: 14 })}${t.count} problems may not fit the 2-page limit.</p>` : `<p class="xwarn" data-xwarn="${k}" hidden></p>`;
      return `${slider(`${k}.count`, t.count, K.count, `Number of ${K.count.noun}`, String(t.count))}${warn}
        ${slider(`${k}.difficulty`, t.difficulty, { min: 1, max: 5 }, 'Difficulty', `${t.difficulty} · ${DIFFICULTY[t.difficulty]}`)}${vers}`;
    };
    const studyBody = `<label class="chk"><input type="checkbox" data-xopt="studyKey" ${o.studyKey ? 'checked' : ''} /><span>Answer key<small>A separate key file</small></span></label>`;
    return `<p class="lede">Pick the units and sections the ${esc(label.toLowerCase())} covers, then tick what to make. Each thing you tick becomes its own job. Names and folders come from WorkWork.</p>
      <h2 class="sub">Course</h2>
      <div class="cchips" role="group" aria-label="Course">${courseChips(course)}</div>
      <div class="gal-head"><h2 class="sub">Units and sections on the ${esc(label.toLowerCase())}</h2>
        <div class="selbtns"><button class="btn" data-act="xnone" ${Object.values(picks).some((c) => c.length) ? '' : 'disabled'}>Clear</button></div></div>
      <p class="lede">Click a unit to take all of its sections, then click sections to leave some out. ${sel.codes.length ? `<span class="saved">${icon('check', { size: 14 })}Saved for the ${esc(course.name)} ${esc(label.toLowerCase())}: Units ${esc(sel.numbers.join(', '))}, ${sel.codes.length} sections.</span>` : ''}</p>
      <ul class="xunits">${units}</ul>
      <h2 class="sub">What to make</h2>
      <div class="kcards" role="group" aria-label="What to make">${card('study-guide', studyBody)}${card('mc', testBody('mc'))}${card('written', testBody('written'))}</div>
      ${examJobView(course)}
      ${examPickBar(course)}`;
  }

  /** One job per thing ticked: its plan, prompt and ticket. */
  function currentExams(course) {
    const year = schoolYear();
    const o = examOptsFor(course);
    const outbox = state.checks?.outbox?.dir ?? '';
    const jobFolder = `${outbox}${state.sys?.sep ?? '/'}<job-id>`;
    return tickedKinds(o).map((kindId) => {
      const plan = planExam({ pack: state.pack, course, scope: state.exam, picks: examPicksFor(course), kindId, opts: o, libreoffice: !!state.checks?.libreoffice?.ok });
      if (plan.problems.length) return { kindId, plan, year, problems: plan.problems, prompt: '', shown: null };
      const prompt = buildExamPrompt({ course, scope: state.exam, year, kindId, plan, notes: examNotesFor(course), jobFolder });
      const args = { plan, pack: state.pack, course, scope: state.exam, year, kindId, device: state.device };
      const real = buildExamTicket({ ...args, jobId: '0'.repeat(26), createdAt: new Date().toISOString(), pulled: true });
      const shown = buildExamTicket({ ...args, jobId: '(assigned when you generate)', createdAt: '(set when you generate)', pulled: '(set when you generate)' });
      return { kindId, plan, year, prompt, shown, problems: checkTicket(real).map((p) => p.message) };
    });
  }

  function examJobView(course) {
    if (!tickedKinds(examOptsFor(course)).length || examPlanless(course)) return '';
    return `<h2 class="sub">Notes</h2>
      <p class="lede">Anything you write here goes to Claude Code in every prompt for this ${esc(EXAM_LABEL[state.exam].toLowerCase())}.</p>
      <label class="opt wide"><span>Notes for the ${esc(EXAM_LABEL[state.exam].toLowerCase())}</span><textarea data-xnote rows="3" placeholder="e.g. lean on the labs, leave out half-life calculations">${esc(examNotesFor(course))}</textarea></label>
      <h2 class="sub">Preview</h2>
      <div id="preview">${examPreview(course)}</div>`;
  }
  const examPlanless = (course) => Object.values(examPicksFor(course)).every((c) => !c.length);

  function examPreview(course) {
    const jobs = currentExams(course);
    const blocks = jobs.map((j) => {
      const K = EXAM_KINDS[j.kindId];
      const files = j.plan.resources.flatMap((r) => r.outputs).map((o) => `<li class="${o.error ? 'bad' : ''}"><code>${esc(o.expectedName ?? o.error)}</code>${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`].filter(Boolean).join(' · '))}</span></li>`).join('');
      const head = `<h3 class="sub3">${esc(EXAM_LABEL[state.exam])} ${esc(K.name.toLowerCase())}</h3>`;
      if (j.problems.length) return `<div class="xjob">${head}<div class="notice">${icon('warn')}<span><strong>This can't be generated yet.</strong> ${j.problems.map(esc).join(' ')}</span></div></div>`;
      return `<div class="xjob">${head}${j.plan.warnings.map((w) => `<div class="notice">${icon('warn')}<span>${esc(w)}</span></div>`).join('')}
        <ul class="files"><li><span class="rline">Units ${esc(j.plan.selection.numbers.join(', '))} · ${j.plan.selection.codes.length} sections</span><ul>${files}</ul></li></ul>
        <details class="ticket"><summary>The prompt</summary><textarea class="prompt" rows="14" readonly spellcheck="false" aria-label="The prompt for Claude Code">${esc(j.prompt)}</textarea>
          <div class="selbtns"><button class="btn" data-act="copy-xprompt" data-k="${j.kindId}">Copy prompt</button></div></details>
        <details class="ticket"><summary>The job ticket File Butler will read</summary><pre>${esc(JSON.stringify(j.shown, null, 2))}</pre></details></div>`;
    }).join('');
    const ok = jobs.length && jobs.every((j) => !j.problems.length);
    const files = jobs.reduce((a, j) => a + j.plan.resources.reduce((b, r) => b + r.outputs.length, 0), 0);
    return `${ok ? `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${jobs.length} job${jobs.length === 1 ? '' : 's'}, ${files} files expected.</div>` : ''}
      <p class="muted">Names are made by WorkWork's own naming rules. File Butler files them in <code>${esc(course.name)}/${esc(examFolder(state.exam, schoolYear()))}/</code>.</p>${blocks}`;
  }

  function examPickBar(course) {
    const o = examOptsFor(course);
    const kinds = tickedKinds(o);
    const sel = planExam({ pack: state.pack, course, scope: state.exam, picks: examPicksFor(course), kindId: 'study-guide', opts: o }).selection;
    const missing = [sel.numbers.length < 2 && 'sections from at least two units', !kinds.length && 'a study guide or a test'].filter(Boolean);
    let btn = '';
    if (!missing.length) {
      const bad = currentExams(course).some((j) => j.problems.length);
      btn = bad ? '<span class="muted">Fix what the preview says, then generate.</span>'
        : `<span class="genwrap">${state.ctl?.running ? '<span class="muted">A job is running; these wait their turn.</span>' : ''}${genButton('generate-exam', state.ctl?.running)}</span>`;
    }
    const what = kinds.map((k) => EXAM_KINDS[k].name.toLowerCase()).join(', ');
    return `<div class="pickbar${missing.length ? '' : ' ready'}" role="status" aria-live="polite">${
      missing.length ? `<span>Still to choose: ${missing.join(' and ')}.</span>` : `<span>${icon('check', { size: 16 })}${esc(`${course.name} ${EXAM_LABEL[state.exam].toLowerCase()}: ${what}. Units ${sel.numbers.join(', ')}, ${sel.codes.length} sections.`)}</span>`
    }${btn}</div>`;
  }

  /* ---------- course and unit ---------- */
  function unitView(course, unit) {
    const ex = exists();
    const chips = courseChips(course);
    const cards = course.units.filter((u) => u.sections.length).map((u) => {
      const here = ex?.unit.get(`${course.slug}:${u.number}`)?.length ?? 0;
      const chosen = validCodes(u, state.codes[`${course.slug}:${u.number}`]).length;
      return `<button class="ucard" data-act="unit" data-c="${course.slug}" data-u="${u.number}" aria-pressed="${u.number === unit.number}">
        <span class="ucode">U${u.number}</span><span class="utitle">${esc(u.title)}</span>
        <span class="umeta">${u.sections.length} section${u.sections.length === 1 ? '' : 's'}${chosen ? ` · ${chosen} chosen` : ''}${here ? ` · ${here} whole-unit file${here === 1 ? '' : 's'}` : ''}</span></button>`;
    }).join('');
    return `<h2 class="sub">Course and unit</h2>
      <div class="cchips" role="group" aria-label="Course">${chips}</div>
      <div class="ucards">${cards}</div>
      ${unit.warning ? `<div class="notice">${icon('warn')}<span>${esc(unit.warning)}</span></div>` : ''}`;
  }

  /* ---------- sections: several at once, with what already exists ---------- */
  function sectionsView(course, unit) {
    const ex = exists();
    const codes = codesFor(course, unit);
    const split = splitFor(state.template, state.split);
    const tiles = unit.sections.map((s, i) => {
      const on = codes.includes(s.code);
      const have = ex?.section.get(`${course.slug}:${unit.number}:${s.code}`) ?? [];
      return `<li><button class="sec" style="--i:${i}" data-act="section" data-code="${esc(s.code)}" aria-pressed="${on}">
        <span class="tick">${on ? icon('check', { size: 16 }) : ''}</span>
        <span class="code">${esc(s.code)}</span><span class="title">${esc(s.title)}</span>
        ${s.short ? `<span class="short">File names use “${esc(s.short)}”</span>` : ''}
        <span class="have">${have.length ? have.map((h) => `<span class="hv" title="${esc(h.title)}">${esc(h.type)}${h.roles.includes('key') ? ' + key' : ''}</span>`).join('') : (ex ? '<span class="none-yet">Nothing made yet</span>' : '')}</span>
      </button></li>`;
    }).join('');
    const lib = state.library;
    return `<div class="gal-head"><h2 class="sub">Sections in Unit ${unit.number}</h2>
      <div class="selbtns"><button class="btn" data-act="all-sections">Select all</button><button class="btn" data-act="no-sections" ${codes.length ? '' : 'disabled'}>Clear</button></div></div>
      <p class="lede">${esc(unit.title)}. Click several. ${lib?.ok ? '' : esc(lib?.problem ?? 'Loading what already exists…')}</p>
      <ul class="sections">${tiles}</ul>
      ${codes.length > 1 ? `<div class="splitrow"><span>${codes.length} sections chosen. Make</span>
        <div class="seg" role="group" aria-label="One document or one per section">${[['combined', 'One document covering them all'], ['each', 'One document per section']].map(([v, l]) => `<button data-act="split" data-v="${v}" aria-pressed="${split === v}">${l}</button>`).join('')}</div>
        <span class="muted">${state.split ? 'Your choice' : familyName() ? `${esc(familyName())} usually ${split === 'combined' ? 'covers them in one document' : 'makes one per section'}` : 'Choose a template for a sensible default'}</span></div>` : ''}`;
  }


  /* ---------- notes, options, forms, then the preview (playbook C4) ---------- */
  const notesKey = (course, unit) => `${course.slug}:${unit.number}`;
  const notesFor = (course, unit) => state.notes[notesKey(course, unit)] ?? { overall: '', sections: {} };
  const chosenFamily = () => state.gallery?.families?.find((f) => f.id === state.template) ?? null;

  function jobView(course, unit) {
    const family = chosenFamily();
    const codes = codesFor(course, unit);
    if (!family || !codes.length) return '';
    if (!canTicket(family.id, state.pack)) {
      return `<h2 class="sub">Notes and options</h2><div class="notice">${icon('warn')}<span><strong>${esc(family.name)} can't be set up here yet.</strong> There's no document type for it, so a job ticket can't be made. Pick another template.</span></div>`;
    }
    const n = notesFor(course, unit);
    const opts = state.options[family.id] ?? {};
    const sections = unit.sections.filter((s) => codes.includes(s.code));
    const control = (d) => {
      const v = opts[d.id];
      if (d.kind === 'text') return `<label class="opt"><span>${esc(d.label)}</span><input type="text" data-opt="${d.id}" value="${esc(v ?? '')}" placeholder="${esc(d.placeholder ?? '')}" /></label>`;
      if (d.kind === 'multi') return `<fieldset class="opt"><legend>${esc(d.label)}</legend><div class="checks">${d.choices.map((c) => `<label class="chk"><input type="checkbox" data-opt="${d.id}" value="${esc(c)}" ${(v ?? []).includes(c) ? 'checked' : ''} />${esc(c)}</label>`).join('')}</div></fieldset>`;
      return `<label class="opt"><span>${esc(d.label)}</span><select data-opt="${d.id}">${d.choices.map((c) => `<option value="${esc(c)}" ${c === (v ?? '') ? 'selected' : ''}>${c ? esc(c) : 'No preference'}</option>`).join('')}</select></label>`;
    };
    return `<h2 class="sub">Notes and options</h2>
      <p class="lede">Anything you write here goes to Claude Code in the prompt. WorkWork's own rules still decide what is allowed.</p>
      <label class="opt wide"><span>Notes for the whole job</span><textarea data-note="overall" rows="3" placeholder="e.g. keep it to one page, tie it to last week's lab">${esc(n.overall)}</textarea></label>
      <div class="secnotes">${sections.map((s) => `<label class="opt"><span><b>${esc(s.code)}</b> ${esc(s.title)}</span><textarea data-note="${esc(s.code)}" rows="2" placeholder="Notes for this section (optional)">${esc(n.sections?.[s.code] ?? '')}</textarea></label>`).join('')}</div>
      ${optionsFor(family.id).length ? `<div class="optgrid">${optionsFor(family.id).map(control).join('')}</div>` : ''}
      <fieldset class="opt forms"><legend>Also make</legend><div class="checks">${formsFor(family.id).map((f) => `<label class="chk"><input type="checkbox" data-form="${f.id}" ${state.forms[f.id] ? 'checked' : ''} /><span>${esc(f.label)}<small>${esc(f.hint)}</small></span></label>`).join('')}</div></fieldset>
      <h2 class="sub">Preview</h2>
      <div id="preview">${previewView(course, unit)}</div>`;
  }

  /** The job as it stands: plan, ticket, prompt. */
  function currentJob(course, unit) {
    const family = chosenFamily();
    const codes = codesFor(course, unit);
    const split = splitFor(state.template, state.split);
    const plan = planJob({ pack: state.pack, course, unit, codes, split, familyId: family.id, forms: state.forms, libreoffice: !!state.checks?.libreoffice?.ok });
    const outbox = state.checks?.outbox?.dir ?? '';
    const jobFolder = `${outbox}${state.sys?.sep ?? '/'}<job-id>`;
    const prompt = buildPrompt({ family, course, unit, plan, notes: notesFor(course, unit), options: state.options[family.id] ?? {}, optionDefs: optionsFor(family.id), jobFolder });
    const real = buildTicket({ plan, pack: state.pack, course, unit, familyId: family.id, jobId: '0'.repeat(26), createdAt: new Date().toISOString(), pulled: true, device: state.device });
    const shown = buildTicket({ plan, pack: state.pack, course, unit, familyId: family.id, jobId: '(assigned when you generate)', createdAt: '(set when you generate)', pulled: '(set when you generate)', device: state.device });
    const problems = [...plan.problems, ...(plan.problems.length ? [] : checkTicket(real).map((p) => p.message))];
    return { family, plan, prompt, shown, problems, split };
  }

  function previewView(course, unit) {
    const j = currentJob(course, unit);
    const edited = state.promptEdit;
    const stale = edited && edited.base !== j.prompt;
    const text = edited ? edited.text : j.prompt;
    const files = j.plan.resources.map((r) => `<li><span class="rline">${r.sections.length === 1 ? `Section ${esc(r.sections[0])}` : `Sections ${esc(r.sections.join(', '))}`}</span><ul>${r.outputs.map((o) => `<li class="${o.error ? 'bad' : ''}"><code>${esc(o.expectedName ?? o.error)}</code>${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`, o.differentiation].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></li>`).join('');
    const dirty = state.pack.origin?.localChanges;
    return `${j.problems.length ? `<div class="notice">${icon('warn')}<span><strong>This can't be generated yet.</strong> ${j.problems.map(esc).join(' ')}</span></div>` : `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${j.plan.resources.length} document${j.plan.resources.length === 1 ? '' : 's'}, ${j.plan.resources.reduce((n, r) => n + r.outputs.length, 0)} file${j.plan.resources.reduce((n, r) => n + r.outputs.length, 0) === 1 ? '' : 's'} expected.</div>`}
      <h3 class="sub3">Files Claude Code will be asked for</h3>
      <p class="muted">Names are made by WorkWork's own naming rules.</p>
      <ul class="files">${files}</ul>
      <p class="muted">Built against WorkWork <code>${esc(String(state.pack.commit).slice(0, 7))}</code>${dirty ? ' (this folder has changes that aren\'t committed)' : ''}. WorkWork is brought up to date when you generate.</p>
      <h3 class="sub3">The prompt</h3>
      <p class="muted">Edit it if you like. It starts at the Overseer and points at WorkWork's rules instead of copying them.</p>
      ${stale ? `<div class="notice">${icon('warn')}<span>You edited the prompt, then changed the job. Your text is kept.</span><button class="btn" data-act="reset-prompt">Use the new prompt</button></div>` : ''}
      <textarea id="prompt" class="prompt" rows="16" spellcheck="false" aria-label="The prompt for Claude Code">${esc(text)}</textarea>
      <div class="selbtns"><button class="btn" data-act="copy-prompt">Copy prompt</button>${edited ? '<button class="btn" data-act="reset-prompt">Reset to the generated prompt</button>' : ''}</div>
      <details class="ticket"><summary>The job ticket File Butler will read</summary><pre>${esc(JSON.stringify(j.shown, null, 2))}</pre></details>`;
  }

  function renderPreview() {
    const el = $('#preview');
    if (!el || !state.pack) return;
    const { course, unit } = currentUnit();
    const had = document.activeElement?.id === 'prompt';
    el.innerHTML = isExam() ? examPreview(course) : previewView(course, unit);
    if (had) $('#prompt')?.focus();
  }

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.closest('.planner')) return; // the Planner reads its forms on save
    if (state.mode === 'phone') { phoneInput(t); return; }
    if (t.dataset.reviewNote !== undefined) { state.reviewNote[t.dataset.reviewNote] = t.value; return; }
    if (t.dataset.maptype !== undefined) { const set = new Set(state.hiddenTypes); t.checked ? set.delete(t.dataset.maptype) : set.add(t.dataset.maptype); state.hiddenTypes = [...set]; keep('hiddenTypes', state.hiddenTypes); signature = ''; refreshMap(); return; }
    if (t.id === 'libtext') { state.libFilter = { ...state.libFilter, text: t.value }; const ul = $('#liblist'); if (ul && state.library?.ok) ul.innerHTML = libraryRows(); return; }
    if (t.dataset.obj !== undefined && state.revise) { const set = new Set(state.revise.objectives); t.checked ? set.add(t.dataset.obj) : set.delete(t.dataset.obj); state.revise.objectives = [...set]; redrawRevise(); return; }
    if (t.dataset.revnote !== undefined && state.revise) { state.revise.notes = t.value; redrawRevise(); return; }
    if (t.id === 'prompt') { const { course, unit } = currentUnit(); state.promptEdit = { text: t.value, base: currentJob(course, unit).prompt }; return; }
    const { course, unit } = currentUnit();
    if (t.dataset.xnote !== undefined) { state.examNotes = { ...state.examNotes, [examKey(course)]: t.value }; keep('examNotes', state.examNotes); renderPreview(); return; }
    if (t.dataset.xopt !== undefined) { setExamOpt(course, t.dataset.xopt, t.type === 'checkbox' ? t.checked : Number(t.value)); return; }
    if (t.dataset.note !== undefined) {
      const k = notesKey(course, unit), cur = notesFor(course, unit);
      state.notes = { ...state.notes, [k]: t.dataset.note === 'overall' ? { ...cur, overall: t.value } : { ...cur, sections: { ...cur.sections, [t.dataset.note]: t.value } } };
      keep('notes', state.notes); renderPreview();
    } else if (t.dataset.opt !== undefined) {
      const fam = state.template;
      const o = { ...(state.options[fam] ?? {}) };
      if (t.type === 'checkbox') { const set = new Set(o[t.dataset.opt] ?? []); t.checked ? set.add(t.value) : set.delete(t.value); o[t.dataset.opt] = [...set]; }
      else o[t.dataset.opt] = t.value;
      state.options = { ...state.options, [fam]: o }; keep('options', state.options); renderPreview();
    } else if (t.dataset.form !== undefined) {
      state.forms = { ...state.forms, [t.dataset.form]: t.checked }; renderPreview();
    }
  });

  function pickBar(course, unit) {
    const codes = codesFor(course, unit);
    const sum = summary({ template: familyName(), course: course.name, unit: unit.number, codes, split: splitFor(state.template, state.split) });
    const missing = [!state.template && 'a template', !codes.length && 'at least one section'].filter(Boolean);
    return `<div class="pickbar${missing.length ? '' : ' ready'}" role="status" aria-live="polite">${
      missing.length ? `<span>Still to choose: ${missing.join(' and ')}.</span>` : `<span>${icon('check', { size: 16 })}${esc(sum.text)}</span>`
    }${missing.length ? '' : generateButton(course, unit)}</div>`;
  }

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
      where: () => ({ outbox: state.checks.outbox.dir, workwork: state.checks.workwork.dir, claude: state.checks.claude.path }),
      saveQueue: (q) => saveQueue(state.sys, q),
      size: () => term.size(),
      autoFinish: () => state.settings.autoFinish !== false,
      onChange: () => { renderQueueParts(); badge(); renderReviewParts(); refreshMap(); pushStatus(); },
      onData: (id, d) => { if (state.viewJob === id) term.write(d); },
    });
    await state.ctl.refresh().catch(fail);
    await state.ctl.kick().catch(fail);
  }

  /** The dock badge: jobs running or waiting. */
  function badge() {
    const c = state.ctl;
    if (!c) return;
    const n = c.queue.order.length + (c.running ? 1 : 0);
    state.desktop?.app?.dock?.setBadge?.(n ? String(n) : '').catch(() => {});
  }

  /** The Generate control: idle, busy while really checking and queuing, or failed with the reason and a retry. */
  function genButton(act, busyNow) {
    const label = busyNow ? 'Add to the queue' : 'Generate';
    if (state.generating) return submitButton({ phase: 'queued', label: 'Checking and queuing', act });
    if (state.genError?.act === act) return submitButton({ phase: 'failed', label: "Couldn't generate", act, reason: state.genError.message, retryAct: act });
    return submitButton({ phase: 'idle', label, act, icon: icon('pulse', { size: 16 }) });
  }

  /**
   * Generate a job: bring WorkWork up to date (unless a job is running on it), then make the ticket and
   * prompt with `make({pulled, jobId})`, check the ticket and queue it. Create and Revision mode share it.
   * @param {(o: {pulled: boolean, jobId: string, createdAt: string}) => {ticket: object, prompt: string}} make
   * @param {() => void} redraw
   * @param {string} act which button asked, so a failure shows on that button
   */
  async function runGenerate(make, redraw, act = 'generate') {
    const ctl = state.ctl;
    if (!ctl) throw new Error('Content Factory isn\'t set up on this computer yet.');
    state.generating = true; state.genError = null; redraw();
    try {
      let pulled = false;
      // Only a clone of Hayabusa015/WorkWork is pulled (as Settings' Update button), and never under a running job.
      if (!ctl.running && state.checks?.workwork?.canPull) {
        const before = state.pack.commit;
        const r = await pullWorkWork(state.sys, state.checks.workwork.dir);
        pulled = r.ok;
        if (!r.ok) toast(r.problem);
        await readCourses();
        if (!state.pack) throw new Error(state.packError ?? "WorkWork couldn't be read.");
        if (state.pack.commit !== before) {
          toast(`WorkWork changed (${before.slice(0, 7)} → ${state.pack.commit.slice(0, 7)}). Check the preview, then press Generate again.`);
          return;
        }
      }
      const jobId = newJobId();
      const { ticket, prompt, copies } = make({ pulled, jobId, createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') });
      const bad = checkTicket(ticket);
      if (bad.length) throw new Error(bad.map((p) => p.message).join(' '));
      await ctl.submit(ticket, prompt.split('<job-id>').join(jobId), { copies });
      state.promptEdit = null;
      state.viewJob = jobId; keep('viewJob', jobId);
      $('.tab[data-tab="queue"]').click();
      toast(ctl.running === jobId ? 'Started. Claude Code is working in the terminal.' : 'Added to the queue.', { tone: 'ok' });
      return true;
    } catch (e) {
      state.genError = { act, message: String(e?.message ?? e).replace(/^E[A-Z]+:\s*/, '') };
      throw e;
    } finally {
      state.generating = false;
      redraw();
    }
  }

  const generate = () => runGenerate(({ pulled, jobId, createdAt }) => {
    const { course, unit } = currentUnit();
    const j = currentJob(course, unit);
    if (j.problems.length) throw new Error(j.problems.join(' '));
    return {
      ticket: buildTicket({ plan: j.plan, pack: state.pack, course, unit, familyId: j.family.id, jobId, createdAt, pulled, device: state.device }),
      prompt: state.promptEdit ? state.promptEdit.text : j.prompt,
    };
  }, () => { if (state.tab === 'create') renderMain(); });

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
        prompt: j.prompt,
      }), () => { if (state.tab === 'create') renderMain(); }, 'generate-exam');
      if (!done) return;
    }
    if (jobs.length > 1) toast(`${jobs.length} jobs added to the queue.`, { tone: 'ok' });
  }

  const courseName = (slug) => courseList(state.pack ?? { courses: [] }).find((c) => c.slug === slug)?.name ?? slug;
  function jobTitle(t) {
    if (t.exam) return { title: `${EXAM_LABEL[t.exam.scope] ?? ''} ${String(t.type ?? '').replace(/_/g, ' ')}`, where: `${courseName(t.course)} · Units ${(t.exam.units ?? []).join(', ')} · ${t.exam.schoolYear}` };
    const secs = [...new Set(t.resources.flatMap((r) => r.sections ?? []))];
    return { title: `${String(t.type ?? '').replace(/_/g, ' ')}`, where: `${courseName(t.course)} · Unit ${t.unit}${secs.length ? ` · ${secs.length === 1 ? 'Section' : 'Sections'} ${secs.join(', ')}` : ''}` };
  }
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

  function queueView() {
    if (!state.ctl) {
      return `<h1 class="page-title">Queue</h1><div class="card placeholder"><p class="lede" style="margin:0">${state.desktop?.pty ? 'The queue opens once Claude Code, WorkWork and the outbox are set up.' : "This window can't open a terminal, so jobs can't run here. Copy the prompt from Create and run Claude Code yourself."}</p></div>`;
    }
    return `<div class="qhead"><h1 class="page-title">Queue</h1><div id="qbar"></div></div>
      <div class="qgrid"><div class="qside"><ul class="qlist" id="qlist" aria-label="Jobs"></ul><section class="qsum card" id="qsum" aria-label="Queue progress"></section></div>
        <section class="qdetail"><div id="qjob"></div><div id="qcrew"></div><div class="termwrap"><div id="term-slot"></div></div><div id="qfoot"></div></section></div>`;
  }

  function renderQueueParts() {
    if (state.tab !== 'queue' || state.mode !== 'ready' || !$('#qlist')) {
      const bar = $('.pickbar');
      if (bar && state.tab === 'create' && state.pack) { const { course, unit } = currentUnit(); bar.outerHTML = isExam() ? examPickBar(course) : pickBar(course, unit); }
      return;
    }
    const c = state.ctl;
    const jobs = c.jobs;
    if (!state.viewJob || !jobs.some((j) => j.ticket.jobId === state.viewJob)) state.viewJob = c.running ?? jobs[0]?.ticket.jobId ?? null;
    const waiting = c.queue.order.length;
    $('#qbar').innerHTML = `<span class="muted">${c.running ? 'One job running' : 'Nothing running'}${waiting ? ` · ${waiting} waiting` : ''}${c.queue.paused ? ' · paused' : ''}</span>
      <button class="btn press" data-act="${c.queue.paused ? 'unpause' : 'pause'}">${c.queue.paused ? 'Resume the queue' : 'Pause the queue'}</button>`;
    $('#qlist').innerHTML = jobs.length ? jobs.map((j) => {
      const st = c.statusOf(j), t = jobTitle(j.ticket);
      return `<li><button class="qitem press" data-act="view-job" data-id="${j.ticket.jobId}" aria-current="${state.viewJob === j.ticket.jobId}">
        <span class="qt">${esc(t.title)}</span><span class="qw">${esc(t.where)}</span>
        <span class="qs"><span class="st ${st.tone}"><i></i>${esc(st.label.split(' · ')[0])}</span><span class="muted">${esc(when(j.ticket.createdAt))}</span></span></button></li>`;
    }).join('') : '<li class="qempty">No jobs yet. Choose a template and sections on Create, then press Generate.</li>';
    $('#qsum').innerHTML = queueSummary(statusModel());
    const j = jobs.find((x) => x.ticket.jobId === state.viewJob);
    if (!j) { $('#qjob').innerHTML = ''; $('#qfoot').innerHTML = ''; showTerm(null); return; }
    const st = c.statusOf(j), a = c.actionsOf(j), t = jobTitle(j.ticket), run = c.queue.runs[j.ticket.jobId];
    const outs = j.ticket.resources.flatMap((r) => r.outputs);
    const btn = (act, label, cls = '') => `<button class="btn press ${cls}" data-act="${act}" data-id="${j.ticket.jobId}">${label}</button>`;
    $('#qjob').innerHTML = `<div class="qjtop"><div><h2 class="sub" style="margin:0">${esc(t.title)}</h2><p class="muted" style="margin:2px 0 0">${esc(t.where)} · ${outs.length} file${outs.length === 1 ? '' : 's'} · ${run?.attempt ? `attempt ${run.attempt}` : 'not started'}</p></div>
      <span class="st big ${st.tone}"><i></i>${esc(st.label)}</span></div>
      ${pipeline(jobStages(st.key), 'Where this job is')}
      <div class="qacts">
        ${st.key === 'generating' ? btn('finish-job', `${icon('check', { size: 16 })}Finished – hand to File Butler`, 'primary') : ''}
        ${a.resume ? btn('resume', 'Resume', st.key === 'interrupted' ? 'primary' : '') : ''}
        ${a.retry ? btn('retry', a.resume ? 'Start again' : 'Start') : ''}
        ${a.stop ? btn('stop', 'Stop') : ''}
        ${a.done ? btn('done', 'I ran it myself – hand to File Butler') : ''}
        ${a.cancel ? btn('cancel', `${icon('x', { size: 16 })}Cancel`) : ''}
        ${btn('copy-job-prompt', 'Copy prompt')}${btn('copy-command', `${icon('terminal', { size: 16 })}Copy command`)}${btn('open-folder', `${icon('folder', { size: 16 })}Open folder`)}
      </div>
      ${st.key === 'generating' ? '<div id="qprog"></div>' : ''}
      ${st.key === 'interrupted' ? '<div class="notice">' + icon('warn') + '<span>This run stopped when the window closed. <strong>Resume</strong> picks up the same Claude Code conversation; <strong>Start again</strong> begins a fresh one; <strong>Stop</strong> hands what was made to File Butler as cancelled.</span></div>' : ''}
      ${['mismatch', 'rejected', 'partly-filed', 'filing-failed'].includes(st.key) && j.receipt?.problems?.length ? `<div class="notice">${icon('warn')}<span>${j.receipt.problems.map((p) => esc(p.message)).join(' ')}</span></div>` : ''}`;
    $('#qfoot').innerHTML = st.key === 'generating'
      ? '<p class="muted">Claude Code works in the terminal above; you can type to it. When it says it\'s done, press <strong>Finished</strong> (or type <code>/exit</code>) and File Butler checks the files.</p>'
      : `<p class="muted">${c.output(j.ticket.jobId) ? 'What the terminal showed in this window.' : 'No terminal output from this window.'} Files: <code>${esc(j.dir)}</code></p>`;
    showTerm(j.ticket.jobId);
    drawProgress();
    drawCrew();
  }

  /* The overview under the job list: every count comes from the jobs' real statuses. */
  const SUM_GROUPS = [
    { key: 'filed', label: 'Filed', keys: ['filed'] },
    { key: 'review', label: 'Ready for review', keys: ['needs-review'] },
    { key: 'working', label: 'In progress', keys: ['generating', 'generated', 'file-requested', 'filing'] },
    { key: 'waiting', label: 'Waiting', keys: ['queued', 'not-started'] },
    { key: 'attention', label: 'Needs attention', keys: ['interrupted', 'failed', 'mismatch', 'rejected', 'partly-filed', 'filing-failed', 'unknown'] },
    { key: 'cancelled', label: 'Cancelled', keys: ['cancelled'] },
  ];
  /** The queue as plain data: drawn under the job list here, and sent to the phone. */
  function statusModel() {
    const c = state.ctl;
    const jobs = c.jobs.map((j) => {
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
    return `<div class="qsum-top">${dial(filed, total, 'Jobs filed')}<div><b>${filed} of ${total} filed</b><span class="muted">${m.waiting ? `${m.waiting} waiting in line` : run ? 'One running, none waiting' : 'Nothing in line'}</span></div></div>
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
    const n = filesDone(j.ticket, await state.sys.readdir(j.dir).catch(() => []));
    const moved = progFiles.id !== id || progFiles.n !== n;
    progFiles = { id, n };
    if (moved) pushStatus();
  }
  function drawProgress() {
    const el = $('#qprog'), c = state.ctl;
    if (!el || !c?.running || c.running !== state.viewJob) { if (el) el.innerHTML = ''; return; }
    const j = c.jobs.find((x) => x.ticket.jobId === c.running);
    const run = c.queue.runs[c.running];
    if (!j || !run?.startedAt) return;
    const files = j.ticket.resources.flatMap((r) => r.outputs).length;
    const others = Object.fromEntries(Object.entries(c.queue.runs).filter(([id]) => id !== c.running));
    const elapsed = (Date.now() - Date.parse(run.startedAt)) / 1000;
    const e = estimate({ elapsed, files, done: progFiles.id === c.running ? progFiles.n : 0, perFile: secondsPerFile(others, c.jobs) });
    const done = progFiles.id === c.running ? Math.min(progFiles.n, files) : 0;
    // Only written files are counted; until one exists the bar is indeterminate. The time left stays words, marked an estimate.
    el.innerHTML = `<div class="prog">
      <div class="progtop"><b>${esc(e.stage)}</b><span class="muted">${esc(clock(elapsed))} so far${e.note ? ` · ${esc(e.note)}` : ''}</span></div>
      ${segments(Array.from({ length: files }, (_, i) => (i < done ? 'on' : '')), 'Files written')}
      <p class="muted progfoot">${done} of ${files} file${files === 1 ? '' : 's'} written.</p>
      ${done < files ? indeterminate('Claude Code is working') : ''}
      ${e.basis === 'guess' ? '<p class="muted progfoot">The time is an early guess. After a run or two it learns how long jobs take on this computer.</p>' : ''}</div>`;
  }
  setInterval(() => {
    if (state.tab !== 'queue') return;
    if ($('#qprog')) drawProgress();
    if (state.ctl?.running && $('#qsum')) $('#qsum').innerHTML = queueSummary(statusModel());
  }, 1000);
  setInterval(() => { if (state.ctl?.running) countFiles().catch(() => {}); }, 3000);

  /* ---------- the crew: who is working on the job, from Claude Code's own log files ---------- */
  const crewCache = { jobId: null, dir: null, list: null, at: 0, busy: false };
  const CREW_ROLES = new Set(['overseer', 'designer', 'auditor', 'researcher', 'librarian', 'secretary', 'janitor', 'textbook-page-designer']);
  async function loadCrew(jobId) {
    const c = state.ctl, run = c?.queue.runs[jobId];
    if (!run?.sessionId || crewCache.busy) return;
    crewCache.busy = true;
    try {
      if (crewCache.jobId !== jobId) Object.assign(crewCache, { jobId, dir: null, list: null, at: 0 });
      crewCache.dir ??= await findSessionDir(state.sys, run.sessionId);
      crewCache.list = crewCache.dir ? await readCrew(state.sys, crewCache.dir, run.sessionId, { running: c.running === jobId }) : null;
      crewCache.at = Date.now();
    } catch { crewCache.list = null; } finally { crewCache.busy = false; }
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
    if (crewCache.jobId !== id || (running && Date.now() - crewCache.at > 4000)) loadCrew(id).then(() => { if (state.viewJob === id) paintCrew(); });
    paintCrew();
  }
  function paintCrew() {
    const el = $('#qcrew'), c = state.ctl, id = state.viewJob;
    if (!el || !c) return;
    const list = crewCache.jobId === id ? crewCache.list : null;
    el.innerHTML = list?.[0]?.start ? crewHtml(list, c.running === id) : '';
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
        if (id && id === state.ctl?.running) xt.focus();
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

  /* ---------- Review (playbook C6): the rendered pages, the checks, your decision, then File ---------- */
  // pdf.js, pinned to the version in package.json (tests use that copy), from a CDN the artifact allows.
  const PDFJS = { js: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs', worker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs', fonts: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/standard_fonts/' };
  let pdfLoading = null;
  const pdfLib = () => pdfLoading ??= (async () => {
    const lib = await import(PDFJS.js);
    try { // a real worker from a blob; if the window refuses, pdf.js falls back to loading the worker itself
      const code = await (await fetch(PDFJS.worker)).text();
      lib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { type: 'module' });
    } catch { lib.GlobalWorkerOptions.workerSrc = PDFJS.worker; }
    return lib;
  })();

  const reviewJobs = () => (state.ctl ? reviewable(state.ctl.jobs) : []);
  const currentReview = () => { const l = reviewJobs(); return l.find((j) => j.ticket.jobId === state.reviewJob) ?? l[0] ?? null; };
  const pdfKey = (job, name) => `${job.dir}|${name}`;
  const fileOf = (job, o) => o.receipt?.file ?? o.expectedName;
  const pdfStatus = (job) => Object.fromEntries(documents(job).flatMap((d) => d.outputs).filter((o) => o.format === 'pdf').map((o) => [o.expectedName, state.pdf.get(pdfKey(job, o.expectedName)) ?? null]).filter(([, v]) => v).map(([k, v]) => [k, v.error ? { error: v.error } : { pages: v.pages }]));

  async function loadReviewPdfs() {
    const job = currentReview();
    if (!job || !state.sys) return;
    const todo = documents(job).flatMap((d) => d.outputs).filter((o) => o.format === 'pdf' && o.receipt && o.receipt.status !== 'missing' && !state.pdf.has(pdfKey(job, o.expectedName)));
    if (!todo.length) return;
    for (const o of todo) state.pdf.set(pdfKey(job, o.expectedName), { loading: true });
    let lib;
    try { lib = await pdfLib(); } catch (e) { for (const o of todo) state.pdf.set(pdfKey(job, o.expectedName), { error: `The PDF viewer couldn't load (${String(e?.message ?? e)}).` }); rerenderReview(); return; }
    for (const o of todo) {
      const k = pdfKey(job, o.expectedName);
      try {
        const b64 = await state.sys.readBase64(state.sys.join(job.dir, fileOf(job, o)));
        state.pdf.set(k, await renderPdf(lib, b64, { scale: 2.4, standardFontDataUrl: PDFJS.fonts }));
      } catch (e) { state.pdf.set(k, { error: String(e?.message ?? e).slice(0, 200) }); }
      rerenderReview();
    }
  }

  const reviewSig = () => JSON.stringify([state.reviewJob, reviewJobs().map((j) => [j.ticket.jobId, j.receipt?.state, j.receipt?.sequence, j.receipt?.stale, j.fileRequest?.requestId, j.receipt?.fileRequestId, !!j.finished]), state.reviews, state.justFiled.size, state.pdf.size, [...state.pdf.values()].filter((v) => !v.loading).length]);
  let lastReviewSig = '';
  function rerenderReview(force = false) {
    if (state.tab !== 'review' || state.mode !== 'ready' || !$('#rv')) return;
    const sig = reviewSig();
    if (!force && sig === lastReviewSig) return;
    if (document.activeElement?.closest?.('#rv textarea')) return; // never redraw under someone typing
    lastReviewSig = sig;
    const y = $('#main').scrollTop;
    $('#rv').outerHTML = reviewBody();
    $('#main').scrollTop = y;
  }
  function renderReviewParts() {
    const n = state.ctl ? needsReview(state.ctl.jobs, state.reviews).length : 0;
    if (n !== state.reviewCount) { state.reviewCount = n; renderTabs(); }
    for (const j of state.ctl?.jobs ?? []) { // the checkmark draws once, when filing finishes while you're looking
      const id = j.ticket.jobId, k = fileState(j).key, was = state.fileKeys.get(id);
      if (k === 'filed' && was && was !== 'filed') { state.justFiled.add(id); setTimeout(() => state.justFiled.delete(id), 2500); }
      state.fileKeys.set(id, k);
    }
    rerenderReview();
  }

  const tick = (cls = '') => `<svg class="tickdraw ${cls}" viewBox="0 0 52 52" width="44" height="44" aria-hidden="true"><circle cx="26" cy="26" r="23" fill="none" stroke="currentColor" stroke-width="3"/><path d="M15 27l8 8 15-17" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  function reviewView() {
    if (!state.ctl) return `<h1 class="page-title">Review</h1><div class="card placeholder"><p class="lede" style="margin:0">Review opens once Claude Code, WorkWork and the outbox are set up and a job has finished.</p></div>`;
    lastReviewSig = reviewSig();
    return `<h1 class="page-title">Review</h1>${reviewBody()}`;
  }

  function reviewBody() {
    const jobs = reviewJobs();
    if (!jobs.length) return `<div id="rv"><div class="card placeholder"><p class="lede" style="margin:0">Nothing to review yet. Generated documents show up here once a job has finished and File Butler has checked it.</p></div></div>`;
    const job = currentReview();
    state.reviewJob = job.ticket.jobId;
    const list = jobs.map((j) => {
      const st = state.ctl.statusOf(j), t = jobTitle(j.ticket), d = state.reviews[j.ticket.jobId];
      return `<li><button class="qitem press" data-act="view-review" data-id="${j.ticket.jobId}" aria-current="${j.ticket.jobId === job.ticket.jobId}">
        <span class="qt">${esc(t.title)}</span><span class="qw">${esc(t.where)}</span>
        <span class="qs"><span class="st ${st.tone}"><i></i>${esc(d ? DECISIONS[d.state] : st.label.split(' · ')[0])}</span><span class="muted">${esc(when(j.ticket.createdAt))}</span></span></button></li>`;
    }).join('');
    return `<div id="rv" class="qgrid"><ul class="qlist" aria-label="Jobs to review">${list}</ul><section class="rvdetail">${reviewDetail(job)}</section></div>`;
  }

  /** A magnifier with + or − (or plain), drawn here: the icon set has none. */
  const GLASS = (sign = '') => `<svg class="i" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>${sign ? '<path d="M7.5 10.5h6"/>' : ''}${sign === 'plus' ? '<path d="M10.5 7.5v6"/>' : ''}</svg>`;
  const ZOOMS = [1, 1.5, 2, 3];

  /** The page viewer: one page large, zoomable, with the other pages and the Student/Key twin a key away. */
  function renderZoom() {
    let m = $('#pzoom');
    const z = state.zoom;
    if (!z) { m?.remove(); return; }
    const v = state.pdf.get(z.k), twin = z.o ? state.pdf.get(z.o) : null;
    if (!v?.images?.length) { state.zoom = null; m?.remove(); return; }
    z.i = Math.max(0, Math.min(z.i, v.images.length - 1));
    if (!m) { m = document.createElement('div'); m.id = 'pzoom'; m.className = 'modal pzoom'; document.body.append(m); }
    if (z.course) m.dataset.course = z.course; else delete m.dataset.course;
    const twinLabel = z.label === 'Student' ? 'Key' : 'Student';
    const pct = Math.round(ZOOMS[z.z] * 100);
    m.innerHTML = `<div class="zsheet" role="dialog" aria-modal="true" aria-label="${esc(z.label)} page ${z.i + 1} of ${v.images.length}">
      <div class="zbar">
        <div class="zgroup"><button class="btn press" data-act="zoom-prev" ${z.i ? '' : 'disabled'} aria-label="Previous page">‹</button><span class="zpage">${esc(z.label)} · page ${z.i + 1} of ${v.images.length}</span><button class="btn press" data-act="zoom-next" ${z.i < v.images.length - 1 ? '' : 'disabled'} aria-label="Next page">›</button></div>
        ${twin?.images?.length ? `<div class="seg" role="group" aria-label="Student or key">${['Student', 'Key'].map((l) => `<button data-act="zoom-flip" data-to="${l}" aria-pressed="${z.label === l}">${l}</button>`).join('')}</div>` : ''}
        <div class="zgroup"><button class="btn press" data-act="zoom-out" ${z.z ? '' : 'disabled'} aria-label="Smaller">${GLASS('minus')}</button><button class="btn press zpct" data-act="zoom-fit" title="Fit the window">${z.z ? `${pct}%` : 'Fit'}</button><button class="btn press" data-act="zoom-in" ${z.z < ZOOMS.length - 1 ? '' : 'disabled'} aria-label="Larger">${GLASS('plus')}</button></div>
        <button class="btn press" data-act="zoom-close">${icon('x', { size: 16 })}Close</button>
      </div>
      <div class="zstage${z.z ? ' zoomed' : ''}"><img src="${v.images[z.i]}" alt="${esc(z.label)} page ${z.i + 1}" style="${z.z ? `width:${pct}%` : ''}" /></div>
      <p class="zhint muted">← → pages · + − size · ${twin?.images?.length ? `K flips to the ${twinLabel.toLowerCase()} · ` : ''}Esc closes</p></div>`;
    m.querySelector('[data-act=zoom-close]').focus({ preventScroll: true });
  }
  function zoomAct(act, b) {
    const z = state.zoom;
    if (act === 'zoom-page') { state.zoom = { k: b.dataset.k, o: b.dataset.o || null, label: b.dataset.label, i: Number(b.dataset.i), z: 0, course: b.closest('[data-course]')?.dataset.course || '' }; }
    else if (!z) return false;
    else if (act === 'zoom-close') state.zoom = null;
    else if (act === 'zoom-prev') z.i--;
    else if (act === 'zoom-next') z.i++;
    else if (act === 'zoom-in') z.z = Math.min(ZOOMS.length - 1, z.z + 1);
    else if (act === 'zoom-out') z.z = Math.max(0, z.z - 1);
    else if (act === 'zoom-fit') z.z = 0;
    else if (act === 'zoom-flip') { if (b.dataset.to !== z.label && z.o) state.zoom = { ...z, k: z.o, o: z.k, label: b.dataset.to }; }
    else return false;
    renderZoom();
    return true;
  }
  document.addEventListener('keydown', (e) => {
    const z = state.zoom;
    if (!z || e.target.closest?.('input, textarea, select')) return;
    const act = { Escape: 'zoom-close', ArrowLeft: 'zoom-prev', ArrowRight: 'zoom-next', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', '0': 'zoom-fit' }[e.key]
      ?? ((e.key === 'k' || e.key === 'K') && z.o ? 'zoom-flip' : null);
    if (!act) return;
    e.preventDefault();
    const v = state.pdf.get(z.k);
    if ((act === 'zoom-prev' && !z.i) || (act === 'zoom-next' && z.i >= (v?.images?.length ?? 1) - 1)) return;
    zoomAct(act, { dataset: { to: z.label === 'Student' ? 'Key' : 'Student' } });
  });
  // A click on the dark backdrop closes the viewer.
  document.addEventListener('click', (e) => { if (e.target.id === 'pzoom') zoomAct('zoom-close'); });

  function pageColumn(job, o, label, other = null) {
    if (!o) return `<div class="pcol none"><h4>${label}</h4><p class="muted">No ${label.toLowerCase()} PDF for this one.</p></div>`;
    const v = state.pdf.get(pdfKey(job, o.expectedName));
    const body = !o.receipt || o.receipt.status === 'missing' ? '<p class="muted">Not in the job folder.</p>'
      : !v || v.loading ? '<p class="muted">Opening…</p>'
      : v.error ? `<div class="notice">${icon('warn')}<span>Couldn't open this PDF. ${esc(v.error)}</span></div>`
      : `<div class="pages">${v.images.map((src, i) => `<button type="button" class="pgbtn" data-act="zoom-page" data-course="${esc(job.ticket?.course ?? job.course ?? '')}" data-k="${esc(pdfKey(job, o.expectedName))}" data-o="${other ? esc(pdfKey(job, other.expectedName)) : ''}" data-label="${esc(label)}" data-i="${i}" title="Open page ${i + 1} large"><img src="${src}" alt="${esc(label)} page ${i + 1} of ${v.pages}" /><span class="pgzoom" aria-hidden="true">${GLASS('plus')}</span></button>`).join('')}</div>${v.truncated ? `<p class="muted">First ${v.images.length} of ${v.pages} pages.</p>` : ''}`;
    return `<div class="pcol"><h4>${label}<span class="muted"> · ${esc(o.expectedName)}${v?.pages ? ` · ${v.pages} page${v.pages === 1 ? '' : 's'}` : ''}</span></h4>${body}</div>`;
  }

  function reviewDetail(job) {
    const c = state.ctl, st = c.statusOf(job), t = jobTitle(job.ticket);
    const checks = autoChecks(job, pdfStatus(job));
    const docs = documents(job);
    const fs = fileState(job);
    const badge = filedBadge(job);
    const dec = state.reviews[job.ticket.jobId];
    const note = state.reviewNote[job.ticket.jobId] ?? dec?.note ?? '';
    const r = job.receipt && !job.receipt.stale ? job.receipt : null;
    const sym = { pass: icon('check', { size: 16 }), fail: icon('warn', { size: 16 }), wait: '<i class="dotwait"></i>', info: icon('info', { size: 16 }) };
    const previews = docs.map((d) => {
      const pairs = pdfPairs(d);
      const head = `${d.sections.length === 1 ? `Section ${d.sections[0]}` : d.sections.length ? `Sections ${d.sections.join(', ')}` : 'Course reference'}`;
      return `<div class="doccard"><h3 class="sub3">${esc(head)}</h3>${pairs.length ? pairs.map((p) => `<div class="pair">
        ${(p.student?.version || p.key?.version) ? `<div class="pairhead">Version ${esc(p.student?.version ?? p.key?.version)}${p.student?.differentiation ? ` · ${esc(p.student.differentiation)}` : ''}</div>` : (p.student?.differentiation ? `<div class="pairhead">${esc(p.student.differentiation)}</div>` : '')}
        <div class="pcols">${pageColumn(job, p.student, 'Student', p.key)}${pageColumn(job, p.key, 'Key', p.student)}</div></div>`).join('') : `<p class="muted">This document has no PDF to preview: ${d.outputs.map((o) => esc(o.expectedName)).join(', ')}.</p>`}</div>`;
    }).join('');
    const dbtn = (k, label) => { const a = canDecide(job, k, state.reviews); return `<button class="btn press ripple${dec?.state === k ? ' primary' : ''}" data-act="decide" data-d="${k}" data-id="${job.ticket.jobId}" ${a.can ? '' : 'disabled'} ${a.why ? `title="${esc(a.why)}"` : ''}>${label}</button>`; };
    const lastWhy = ['approved', 'ready-for-class'].map((k) => canDecide(job, k, state.reviews)).find((a) => !a.can)?.why;
    const going = fs.key === 'filing' || fs.key === 'requested';
    return `<div class="qjtop"><div><h2 class="sub" style="margin:0">${esc(t.title)}</h2><p class="muted" style="margin:2px 0 0">${esc(t.where)} · ${docs.flatMap((d) => d.outputs).length} files</p></div>
        <span class="st big ${st.tone}"><i></i>${esc(st.label)}</span></div>
      <div class="card checkscard"><div class="chkhead"><strong>Automatic checks</strong><span class="muted">They show the files are the ones asked for. They don't judge the science or the teaching: that's your review.</span></div>
        <ul class="autochecks">${checks.map((k) => `<li class="ac ${k.state}"><span class="acs">${sym[k.state]}</span><div><div class="acl">${esc(k.label)}</div><div class="acd">${esc(k.detail)}</div></div></li>`).join('')}</ul></div>
      <div class="gal-head"><h2 class="sub">Pages</h2><div class="seg" role="group" aria-label="Page size">${[['side', 'Side by side'], ['large', 'Large']].map(([v, l]) => `<button data-act="pages-size" data-v="${v}" aria-pressed="${state.pageSize === v}">${l}</button>`).join('')}</div></div>
      <p class="muted pagetip">Click a page to open it full size.</p>
      <div class="docs${state.pageSize === 'large' ? ' large' : ''}">${previews}</div>
      <h2 class="sub">Your review</h2>
      <div class="card"><div class="decrow">${dbtn('approved', `${icon('check', { size: 16 })}Approve`)}${dbtn('needs-revision', 'Needs revision')}${dbtn('ready-for-class', 'Ready for class')}
        ${dec ? `<span class="muted">${esc(DECISIONS[dec.state])} · ${esc(when(dec.at))}</span>` : ''}</div>
        ${lastWhy && !dec ? `<p class="muted" style="margin:8px 0 0">${esc(lastWhy)}</p>` : ''}
        ${(() => { const rid = job.receipt && !job.receipt.stale ? job.receipt.outputs?.find((o) => o.filed?.resourceId)?.filed.resourceId : null; return rid ? `<div class="decrow" style="margin-top:10px"><button class="btn press" data-act="revise-from-job" data-id="${job.ticket.jobId}">Revise this document</button><span class="muted">Starts a revision of the filed document with the notes below.</span></div>` : ''; })()}
        <label class="opt wide" style="margin-top:12px"><span>Notes for yourself or for the revision</span><textarea data-review-note="${job.ticket.jobId}" rows="2" placeholder="e.g. Question 4 is too hard; the key is missing units">${esc(note)}</textarea></label></div>
      <h2 class="sub">Filing</h2>
      <div class="card filecard ${fs.key}${going ? ' going' : ''}${state.justFiled.has(job.ticket.jobId) ? ' just' : ''}">
        <div class="fstage" aria-hidden="true"><span class="fdoc">${icon('package', { size: 26, duo: true })}</span><span class="ftrack"></span><span class="ffolder">${icon('folder', { size: 30, duo: true })}</span>${fs.key === 'filed' ? `<span class="fcheck">${tick(state.justFiled.has(job.ticket.jobId) ? 'draw' : '')}</span>` : ''}</div>
        <div class="fbody">
          ${fs.key === 'filed' && badge ? `<div class="fbadges"><span class="fb ok">${icon('check', { size: 14 })}On PC</span>${badge.shullScience ? `<span class="fb ok">${icon('check', { size: 14 })}SHULL Science</span>` : '<span class="fb bad">SHULL Science: not confirmed</span>'}${badge.upload ? `<span class="fb ${badge.upload === 'Uploaded' ? 'ok' : 'wait'}">${esc(badge.upload)}</span>` : ''}<span class="muted">${esc(when(badge.at))}${badge.files < badge.of ? ` · ${badge.files} of ${badge.of} files` : ''}</span></div>` : ''}
          ${(() => { if (!r) return ''; const outErr = ['partly-filed', 'failed'].includes(r.state) ? r.outputs.filter((o) => o.error) : []; const seen = new Set(outErr.map((o) => o.error.message));
            const probs = ['partly-filed', 'failed', 'mismatch', 'rejected'].includes(r.state) ? r.problems.filter((p) => !seen.has(p.message)) : [];
            const rep = new Map(replaceable(job).map((x) => [x.line, x]));
            return (probs.length ? `<ul class="fprob">${probs.map((p) => `<li>${esc(p.message)}</li>`).join('')}</ul>` : '')
              + (outErr.length ? `<ul class="fprob">${outErr.map((o) => `<li><code>${esc(o.file ?? o.line)}</code>: ${esc(o.error.message)}${rep.has(o.line) ? `<div class="replrow"><button class="btn press" data-act="replace-older" data-id="${job.ticket.jobId}" data-line="${esc(o.line)}" ${fs.can ? '' : 'disabled'}>Replace the older copy</button><span class="muted">The older file is kept in the document's history, then moved to the Recycle Bin.</span></div>` : ''}</li>`).join('')}</ul>` : '')
              + (rep.size > 1 && outErr.length ? `<div class="replrow"><button class="btn press" data-act="replace-older" data-id="${job.ticket.jobId}" data-line="*" ${fs.can ? '' : 'disabled'}>Replace all ${rep.size} older copies</button></div>` : ''); })()}
          ${fs.why ? `<p class="muted fwhy">${esc(fs.why)}</p>` : ''}
          <div class="fact"><button class="btn primary press" data-act="file" data-id="${job.ticket.jobId}" ${fs.can ? '' : 'disabled'}>${icon('folder', { size: 16 })}${esc(fs.label)}</button>
            <button class="btn press" data-act="open-folder" data-id="${job.ticket.jobId}">Open job folder</button></div></div></div>
      <details class="ticket"><summary>The job ticket</summary><pre>${esc(JSON.stringify(job.ticket, null, 2))}</pre></details>`;
  }

  /* ---------- the unit map and dashboard (playbook C8) ---------- */
  const mapColumns = () => columns().filter((c) => !state.hiddenTypes.includes(c.type));
  /** Everything a square's status comes from, as it stands now on this computer. */
  function mapData() {
    const c = state.ctl;
    const jobs = c ? c.jobs.map((j) => ({ ...j, statusKey: c.statusOf(j).key })) : [];
    return { jobs, library: state.library?.ok ? state.library.resources : [], reviews: state.reviews ?? {} };
  }
  const unitProgress = (course, unit) => progress(unitGrid({ course, unit, columns: mapColumns(), ...mapData() }).flatMap((r) => r.cells));
  /** A small ring: finished work in the course colour, work in progress lighter. */
  function ring(p, size = 18) {
    if (!p.total || !p.started) return '';
    const r = 7, c = 2 * Math.PI * r;
    const done = (p.done / p.total) * c, started = (p.started / p.total) * c;
    return `<svg class="ring" viewBox="0 0 18 18" width="${size}" height="${size}" role="img" aria-label="${p.done} of ${p.total} finished, ${p.started} started"><circle cx="9" cy="9" r="${r}" class="rbg"/><circle cx="9" cy="9" r="${r}" class="rstart" stroke-dasharray="${started} ${c}"/><circle cx="9" cy="9" r="${r}" class="rdone" stroke-dasharray="${done} ${c}"/></svg>`;
  }
  /** A bar split by status, so what is finished and what is waiting can both be read at a glance. */
  function bar(p) {
    if (!p.total) return '<div class="pbar"></div>';
    const segs = STATUSES.filter((x) => x.key !== 'not-started' && p.by[x.key]).map((x) => `<i class="seg ${x.key}" style="flex:${p.by[x.key]}" title="${p.by[x.key]} ${esc(x.label)}"></i>`).join('');
    return `<div class="pbar" role="img" aria-label="${p.done} of ${p.total} finished, ${p.started} started">${segs}<i class="seg rest" style="flex:${p.total - p.started}"></i></div>`;
  }
  let signature = '';
  /** Redraw the sidebar rings and the map only when what they show changed. */
  function refreshMap() {
    if (!state.pack || state.mode !== 'ready') return;
    const d = mapData();
    const sig = JSON.stringify([d.jobs.map((j) => [j.ticket.jobId, j.statusKey]), d.library.map((r) => [r.resourceId, r.files.length]), d.reviews, state.hiddenTypes]);
    if (sig === signature) return;
    signature = sig;
    renderTree();
    if (state.tab === 'map') { const y = $('#main').scrollTop; renderMain(); $('#main').scrollTop = y; }
  }

  function mapView() {
    if (!state.pack) return `<h1 class="page-title">Unit map</h1><div class="notice">${icon('warn')}<span><strong>The course tree couldn't be read.</strong> ${esc(whyNoPack())}</span></div>`;
    const { course, unit } = currentUnit();
    if (!unit) return '<h1 class="page-title">Unit map</h1><p class="lede">No units were found in WorkWork.</p>';
    const data = mapData();
    const cols = mapColumns();
    const dash = courseList(state.pack).map((c) => {
      const p = progress(courseCells({ course: c, columns: cols, ...data }));
      return `<button class="dcard" data-course="${c.slug}" data-act="map-course" data-c="${c.slug}" aria-pressed="${c.slug === course.slug}">
        <span class="dtop">${icon(COURSE_ICON[c.slug], { size: 18, duo: true })}<strong>${esc(c.name)}</strong><span class="muted">${p.done} finished · ${p.started} started</span>${dial(p.done, p.total, `${c.name} finished`)}</span>${bar(p)}</button>`;
    }).join('');
    const units = course.units.filter((u) => u.sections.length).map((u) => `<button class="uchip" data-act="map-unit" data-c="${course.slug}" data-u="${u.number}" aria-pressed="${u.number === unit.number}" title="${esc(u.title)}">${ring(unitProgress(course, u))}<span>U${u.number}</span></button>`).join('');
    const grid = unitGrid({ course, unit, columns: cols, ...data });
    const p = progress(grid.flatMap((r) => r.cells));
    const gaps = missing(grid);
    const head = cols.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('');
    const segOf = (k) => (['approved', 'ready-for-class'].includes(k) ? 'on' : ['generated', 'needs-review', 'filed', 'generating'].includes(k) ? 'part' : ['attention', 'needs-revision'].includes(k) ? 'bad' : '');
    // Reached a stage = at it or past it, in the app's own order (Generated, Needs review, Filed, Approved).
    const RANK = { generating: 0, generated: 1, attention: 1, 'needs-review': 2, 'needs-revision': 2, filed: 3, approved: 4, 'ready-for-class': 4 };
    const cellsAll = grid.flatMap((r) => r.cells), reached = (n) => cellsAll.filter((c) => (RANK[c.key] ?? -1) >= n).length;
    const stages = [['Generated', 1], ['Reviewed', 2], ['Filed', 3], ['Approved', 4]].map(([label, n]) => ({ label, n: reached(n), state: reached(n) ? 'done' : '' }));
    const rows = grid.map((r) => `<tr><th scope="row"><b>${esc(r.code)}</b><span>${esc(r.title)}</span>${segments(r.cells.map((c) => segOf(c.key)), `${r.code} approved`, 'mini')}</th>${r.cells.map((c) => {
      const st = statusInfo(c.key);
      return `<td><button class="mcell ${c.key} ${st.tone}" data-act="map-cell" data-code="${esc(r.code)}" data-type="${esc(c.type)}" data-job="${esc(c.jobId ?? '')}" data-res="${esc(c.resourceId ?? '')}" data-key="${c.key}" title="${esc(`${r.code} ${typeLabel(c.type)}: ${st.label}`)}" aria-label="${esc(`${r.code} ${typeLabel(c.type)}: ${st.label}`)}"><i></i><span>${esc(st.label)}</span></button></td>`;
    }).join('')}</tr>`).join('');
    const show = columns().map((c) => `<label class="chk"><input type="checkbox" data-maptype="${esc(c.type)}" ${state.hiddenTypes.includes(c.type) ? '' : 'checked'} />${esc(c.label)}</label>`).join('');
    const legend = STATUSES.map((x) => `<span class="lg"><i class="seg ${x.key}"></i>${esc(x.label)}</span>`).join('');
    return `<div data-course="${course.slug}"><div class="gal-head"><h1 class="page-title">Unit map</h1>
        <div class="examgo" role="group" aria-label="Build an exam">${EXAM_SCOPES.map((v) => `<button class="btn press" data-act="map-exam" data-v="${v}">${icon('calendar', { size: 16 })}${EXAM_LABEL[v]}</button>`).join('')}</div></div>
      <p class="lede">Where every document stands, from the jobs on this computer, your reviews and File Butler's library. Nothing counts as approved until you approve it.</p>
      <div class="dash">${plannerToday()}${dash}</div>
      <h2 class="sub">${esc(course.name)} · Unit ${unit.number}: ${esc(unit.title)}</h2>
      <div class="uchips" role="group" aria-label="Unit">${units}</div>
      <div class="unitpipe">${pipeline(stages, `Unit ${unit.number} documents`)}</div>
      <div class="mapwrap"><table class="map"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="legend">${legend}</div>
      <p class="muted">${p.started} of ${p.total} squares started · ${p.done} finished. A square is "not started" until a job or a filed document exists for it.</p>
      <fieldset class="opt forms"><legend>Columns</legend><div class="checks">${show}</div></fieldset>
      <h2 class="sub">What's missing in this unit</h2>
      ${gaps.length ? `<ul class="gaps">${gaps.map((g) => `<li><b>${esc(g.code)}</b> ${esc(g.title)}<span class="muted"> · no ${g.types.map((t) => esc(typeLabel(t))).join(', ')}</span></li>`).join('')}</ul>` : '<p class="muted">Every square in these columns has been started.</p>'}
      <p class="muted">"What's missing for the next two weeks" needs the pacing dates from the planner, which isn't built yet.</p></div>`;
  }

  /** A square was clicked: see it, review it, revise it or make it. */
  function mapCell(b) {
    const { course, unit } = currentUnit();
    const { code, type, job, res, key } = b.dataset;
    const familyId = familyOf(type)?.id;
    if (job && ['generating'].includes(key)) { state.viewJob = job; keep('viewJob', job); $('.tab[data-tab="queue"]').click(); return; }
    if (job && ['attention'].includes(key)) { state.viewJob = job; keep('viewJob', job); $('.tab[data-tab="queue"]').click(); return; }
    if (job && ['generated', 'needs-review', 'needs-revision', 'approved', 'ready-for-class', 'filed'].includes(key)) {
      if (key === 'generated') { state.viewJob = job; keep('viewJob', job); $('.tab[data-tab="queue"]').click(); return; }
      state.reviewJob = job; keep('reviewJob', job); $('.tab[data-tab="review"]').click(); return;
    }
    if (res) { state.revise = { resourceId: res, objectives: [], notes: '', fromJob: null }; $('.tab[data-tab="library"]').click(); return; }
    // Nothing yet: Create, with this section and template already chosen.
    state.sel = { course: course.slug, unit: unit.number }; keep('sel', state.sel);
    state.codes = { ...state.codes, [`${course.slug}:${unit.number}`]: [code] }; keep('codes', state.codes);
    if (familyId) { state.template = familyId; keep('template', familyId); }
    renderTree(); $('.tab[data-tab="create"]').click();
  }

  /* ---------- the library and Revision mode (playbook C7) ---------- */
  const resourceById = (id) => state.library?.ok ? state.library.resources.find((r) => r.resourceId === id) ?? null : null;

  /** The revision as it stands: where it starts from, the files, the ticket and the prompt. */
  function reviseJob() {
    const rv = state.revise;
    const resource = resourceById(rv.resourceId);
    if (!resource) return { missing: true };
    const course = courseList(state.pack).find((c) => c.slug === resource.course);
    const unit = course?.units.find((u) => u.number === resource.unit);
    if (!course || !unit) return { resource, problems: [`This document's course or unit isn't in WorkWork's decisions any more (${resource.course}, unit ${resource.unit ?? '?'}).`] };
    const plan = planRevision({ resource, pack: state.pack, course, unit, objectives: rv.objectives, libreoffice: !!state.checks?.libreoffice?.ok });
    const problems = [...plan.problems];
    // The index's paths are relative to File Butler's library folder; the copies need the real place.
    if (!state.library?.libraryRoot) problems.push("File Butler's library index doesn't say where the library folder is. Open File Butler so it writes the index again.");
    if (!problems.length && !rv.objectives.filter((id) => !OBJECTIVES.find((o) => o.id === id)?.off).length && !rv.notes.trim()) problems.push('Choose what to change, or say it in the notes.');
    const outbox = state.checks?.outbox?.dir ?? '';
    const jobFolder = `${outbox}${state.sys?.sep ?? '/'}<job-id>`;
    const make = (o) => buildRevisionTicket({ resource, plan, pack: state.pack, course, unit, objectives: rv.objectives, version: CF_VERSION, device: state.device, ...o });
    if (!problems.length) problems.push(...checkTicket(make({ jobId: '0'.repeat(26), createdAt: new Date().toISOString(), pulled: true })).map((p) => p.message));
    return { resource, course, unit, plan, problems, make, prompt: plan.outputs.length ? buildRevisionPrompt({ resource, course, unit, plan, objectives: rv.objectives, notes: rv.notes, jobFolder, fromJob: rv.fromJob }) : '', shown: plan.outputs.length ? make({ jobId: '(assigned when you generate)', createdAt: '(set when you generate)', pulled: '(set when you generate)' }) : null };
  }

  function libraryView() {
    if (!state.pack) return `<h1 class="page-title">Library</h1><div class="notice">${icon('warn')}<span><strong>The course tree couldn't be read.</strong> ${esc(whyNoPack())}</span></div>`;
    if (state.revise) return reviseView();
    const lib = state.library;
    if (!lib?.ok) return `<h1 class="page-title">Library</h1><div class="card placeholder"><p class="lede" style="margin:0">${esc(lib?.problem ?? 'Looking for File Butler\'s library index…')}</p></div>`;
    const f = state.libFilter;
    const chips = [{ slug: '', name: 'All courses' }, ...courseList(state.pack)].map((c) => `<button class="cchip" ${c.slug ? `data-course="${c.slug}"` : ''} data-act="lib-course" data-c="${c.slug}" aria-pressed="${c.slug === f.course}">${c.slug ? icon(COURSE_ICON[c.slug], { size: 16, duo: true }) : ''}${esc(c.name)}</button>`).join('');
    return `<h1 class="page-title">Library</h1>
      <p class="lede">What File Butler has filed, as of ${esc(when(lib.writtenAt))}. Pick a document to revise it: it keeps its identity, and the old version stays in History.</p>
      <div class="cchips" role="group" aria-label="Course">${chips}</div>
      <label class="opt wide"><span>Search</span><input type="search" id="libtext" value="${esc(f.text)}" placeholder="e.g. acceleration, lab, 1.3" /></label>
      <ul class="liblist" id="liblist">${libraryRows()}</ul>`;
  }

  function libraryRows() {
    const list = listResources(state.library.resources, state.libFilter);
    if (!list.length) return '<li class="muted">Nothing matches.</li>';
    return list.map((r) => {
      const roles = [...new Set(r.files.map((x) => x.role === 'key' ? 'key' : 'student'))];
      return `<li class="libitem" data-course="${esc(r.course)}"><div class="libmain"><strong>${esc(r.title)}</strong>
        <span class="muted">${esc(courseName(r.course))} · ${r.unit == null ? 'Course' : `Unit ${r.unit}`}${r.sections.length ? ` · ${r.sections.length === 1 ? 'Section' : 'Sections'} ${esc(r.sections.join(', '))}` : ''} · ${esc(r.typeLabel)} · ${r.files.length} file${r.files.length === 1 ? '' : 's'} (${roles.join(' + ')})</span></div>
        <button class="btn press" data-act="revise" data-id="${esc(r.resourceId)}" ${r.canRevise ? '' : `disabled title="${esc(familyOfNote(r))}"`}>Revise</button></li>`;
    }).join('');
  }
  const familyOfNote = (r) => (r.files.some((f) => !f.revisionId) ? 'File Butler has no current version of one of its files.' : `A ${r.typeLabel} can't be revised here yet: there's no template for it.`);

  function reviseView() {
    const rv = state.revise;
    const j = reviseJob();
    const back = `<button class="btn press" data-act="revise-back">← Back to the library</button>`;
    if (j.missing) return `<h1 class="page-title">Revise</h1><div class="notice">${icon('warn')}<span>That document isn't in File Butler's library index now.</span></div>${back}`;
    const r = j.resource;
    const obj = OBJECTIVES.map((o) => `<label class="chk${o.off ? ' off' : ''}"><input type="checkbox" data-obj="${o.id}" ${rv.objectives.includes(o.id) ? 'checked' : ''} ${o.off ? 'disabled' : ''} /><span>${esc(o.label)}<small>${esc(o.off ?? o.hint)}</small></span></label>`).join('');
    return `<div data-course="${esc(r.course)}"><div class="revhead">${back}</div><h1 class="page-title">Revise: ${esc(r.title)}</h1>
      <p class="lede">${esc(courseName(r.course))} · ${r.unit == null ? 'Course' : `Unit ${r.unit}`}${r.sections.length ? ` · Section ${esc(r.sections.join(', '))}` : ''} · ${esc(typeLabel(r.type))}. The result is filed as a new version of this same document.</p>
      ${rv.fromJob ? `<div class="okline">${icon('info', { size: 16 })}Started from the review of job ${esc(rv.fromJob.slice(-6))}. Your notes are below.</div>` : ''}
      <h2 class="sub">What to change</h2>
      <fieldset class="opt forms"><legend>Objectives</legend><div class="checks">${obj}</div></fieldset>
      <label class="opt wide"><span>Notes</span><textarea data-revnote rows="4" placeholder="e.g. Question 3 has the wrong unit; make the graph larger">${esc(rv.notes)}</textarea></label>
      <h2 class="sub">Preview</h2><div id="revpreview">${revisePreview(j)}</div></div>`;
  }

  function revisePreview(j) {
    if (!j.plan) return `<div class="notice">${icon('warn')}<span><strong>This can't be revised yet.</strong> ${j.problems.map(esc).join(' ')}</span></div>`;
    const busyNow = state.ctl?.running;
    const files = j.plan.outputs.map((o) => `<li><code>${esc(o.expectedName)}</code>${o.existing ? '' : '<span class="opt-tag">new</span>'}${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`, o.differentiation].filter(Boolean).join(' · '))}</span></li>`).join('');
    return `${j.problems.length ? `<div class="notice">${icon('warn')}<span><strong>Not ready yet.</strong> ${j.problems.map(esc).join(' ')}</span></div>` : `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${j.plan.outputs.length} file${j.plan.outputs.length === 1 ? '' : 's'} expected.</div>`}
      <h3 class="sub3">Files Claude Code will be asked for</h3>
      <p class="muted">The same names the document has now, so File Butler stores each as a new version. Key files that are new are named by WorkWork's naming rules.</p>
      <ul class="files"><li><span class="rline">${esc(j.resource.title)}</span><ul>${files}</ul></li></ul>
      <details class="ticket"><summary>The prompt</summary><pre>${esc(j.prompt)}</pre></details>
      <details class="ticket"><summary>The job ticket File Butler will read</summary><pre>${esc(JSON.stringify(j.shown, null, 2))}</pre></details>
      <div class="pickbar${j.problems.length ? '' : ' ready'}"><span>${j.problems.length ? 'Fix what is above, then generate.' : esc(`Revision · ${j.resource.title}`)}</span>${j.problems.length ? '' : `<span class="genwrap">${busyNow ? '<span class="muted">A job is running; this one waits its turn.</span>' : ''}${genButton('generate-revision', busyNow)}</span>`}</div>`;
  }

  const redrawRevise = () => { if (state.tab === 'library' && state.revise) { const el = $('#revpreview'); if (el) el.innerHTML = revisePreview(reviseJob()); else renderMain(); } };

  /** Where each of the document's files is on this PC (the index's paths are relative to the library folder). */
  const startingCopies = (resource) => resource.files.map((f) => ({ from: state.sys.join(state.library.libraryRoot, ...String(f.path).split(/[\\/]/)), name: String(f.path).split(/[\\/]/).pop() }));

  const generateRevision = () => runGenerate(({ pulled, jobId, createdAt }) => {
    const j = reviseJob();
    if (j.problems.length) throw new Error(j.problems.join(' '));
    return { ticket: j.make({ jobId, createdAt, pulled }), prompt: j.prompt, copies: startingCopies(j.resource) };
  }, () => { if (state.tab === 'library') renderMain(); }, 'generate-revision');

  /** Needs revision, from a filed job: the document it filed is revised, with the reviewer's note. */
  function reviseFromJob(jobId) {
    const job = state.ctl.jobs.find((x) => x.ticket.jobId === jobId);
    const id = job?.receipt?.outputs?.find((o) => o.filed?.resourceId)?.filed.resourceId;
    if (!id || !resourceById(id)) throw new Error("That document isn't in File Butler's library index yet. Open File Butler so it can write the index, then try again.");
    state.revise = { resourceId: id, objectives: [], notes: state.reviewNote[jobId] ?? state.reviews[jobId]?.note ?? '', fromJob: jobId };
    $('.tab[data-tab="library"]').click();
  }

  /* ---------- the template gallery (playbook C2): WorkWork's own rendered previews ---------- */
  function galleryView(course) {
    const g = state.gallery;
    if (!g) return `<h2 class="sub">Template</h2>${loader("Loading WorkWork's template previews…")}`;
    if (g.problem) return `<h2 class="sub">Template</h2><div class="notice">${icon('warn')}<span>${esc(g.problem)}</span></div>`;
    const keys = hasKeys(g.families);
    const cards = g.families.map((f, i) => {
      const pick = choosePreview(f, course.slug, state.variant);
      const first = pick?.item.images[0];
      const src = first && state.images.get(first);
      const chosen = state.template === f.id;
      const notes = [pick?.otherCourse ? `Example shown is from ${esc(pick.item.course[0].toUpperCase() + pick.item.course.slice(1))}.` : '',
        state.variant === 'key' && pick?.noKey ? 'No key preview for this one.' : ''].filter(Boolean).join(' ');
      return `<li class="tcard${chosen ? ' chosen' : ''}${f.built ? '' : ' unbuilt'}" style="--i:${i}">
        <button class="tprev" data-act="pages" data-fam="${esc(f.id)}" aria-label="See every page of the ${esc(f.name)} preview">
          ${src ? `<img src="${src}" alt="Page 1 of the ${esc(f.name)} preview" />` : '<span class="tload skel block" aria-label="Loading preview"></span>'}
          <span class="tpages">${icon('grid', { size: 14 })}${pick?.item.images.length ?? 0} of ${pick?.item.total ?? '?'} pages</span>
        </button>
        <div class="tbody">
          <h3>${esc(f.name)}</h3>
          <p>${esc(f.blurb)}</p>
          ${notes ? `<p class="tnote">${notes}</p>` : ''}
          <div class="trow">
            <span class="pill ${f.built ? 'ok' : 'wait'}">${f.built ? 'WorkWork builds this' : `Not built yet (${esc(f.status ?? 'unknown')})`}</span>
            ${fillButton(chosen ? icon('check', { size: 16 }) + 'Chosen' : 'Choose', `data-act="pick" data-fam="${esc(f.id)}" aria-pressed="${chosen}"`)}
          </div>
        </div></li>`;
    }).join('');
    const none = g.unpreviewed.map((u) => `<li class="tcard none"><div class="tbody"><h3>${esc(u.name)}</h3><p>WorkWork has a ${esc(u.folder)} folder but no rendered preview of it yet, so it can't be picked here.</p><span class="pill wait">No preview yet</span></div></li>`).join('');
    return `<div class="gal-head"><h2 class="sub">Template</h2>
      ${keys ? `<div class="seg" role="group" aria-label="Which pages to preview">${['student', 'key'].map((v) => `<button data-act="variant" data-v="${v}" aria-pressed="${state.variant === v}">${v === 'student' ? 'Student' : 'Key'}</button>`).join('')}</div>` : ''}</div>
      <p class="lede">Real pages from WorkWork's templates, tinted for ${esc(course.name)}. Click a preview to see every page.</p>
      <ul class="tgrid">${cards}${none}</ul>`;
  }

  async function loadPreviews() {
    const g = state.gallery, dir = state.checks?.workwork?.dir;
    if (!g?.families || !dir) return;
    const { course } = currentUnit();
    const need = g.families.map((f) => choosePreview(f, course.slug, state.variant)?.item.images[0]).filter((n) => n && !state.images.has(n));
    if (!need.length) return;
    for (const n of need) state.images.set(n, await previewImage(state.sys, dir, n).catch(() => ''));
    if (state.tab === 'create' && state.mode === 'ready') renderMain();
  }

  async function showPages(famId) {
    const f = state.gallery.families.find((x) => x.id === famId);
    const { course } = currentUnit();
    const pick = choosePreview(f, course.slug, state.variant);
    if (!pick) return;
    state.pages = { name: f.name, images: pick.item.images, title: pick.item.title };
    renderModal();
    const dir = state.checks.workwork.dir;
    for (const n of pick.item.images) {
      if (!state.images.has(n)) state.images.set(n, await previewImage(state.sys, dir, n).catch(() => ''));
      if (state.pages) renderModal();
    }
  }

  function renderModal() {
    let m = $('#modal');
    if (!state.pages) { m?.remove(); return; }
    if (!m) { m = document.createElement('div'); m.id = 'modal'; m.className = 'modal'; document.body.append(m); }
    const p = state.pages;
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(p.name)} preview">
      <div class="sheet-head"><div><strong>${esc(p.name)}</strong><span>${esc(p.title ?? '')}</span></div><button class="btn" data-act="close-pages">${icon('x', { size: 16 })}Close</button></div>
      <div class="sheet-pages">${p.images.map((n, i) => state.images.get(n) ? `<img src="${state.images.get(n)}" alt="Page ${i + 1}" />` : '<div class="tload page skel block" aria-label="Loading page"></div>').join('')}</div></div>`;
    m.querySelector('[data-act=close-pages]').focus();
  }

  function rulesView() {
    const p = state.pack;
    if (!p) return `<h1 class="page-title">Rules</h1><p class="lede">${esc(state.packError ?? 'WorkWork is not set up yet.')}</p>`;
    const unmapped = courseList(p).filter((c) => c.unmappedCodes.length);
    return `<h1 class="page-title">Rules</h1>
      <p class="lede">Everything Content Factory knows about courses and names is read from your WorkWork folder each time it opens. Nothing is copied.</p>
      <div class="grid2"><div class="card"><dl class="kv">
        <dt>Folder</dt><dd class="mono">${esc(p.origin.dir)}</dd>
        <dt>Commit</dt><dd class="mono">${esc(p.commit.slice(0, 12))}</dd>
        <dt>Committed</dt><dd>${esc(new Date(p.committedAt).toLocaleString())}</dd>
        <dt>Local changes</dt><dd>${p.origin.localChanges ? 'Yes: files changed in the folder, not committed' : 'None'}</dd>
        <dt>Courses</dt><dd>${courseList(p).map((c) => `${esc(c.name)}: ${c.units.length} units, ${c.units.reduce((n, u) => n + u.sections.length, 0)} sections`).join('<br>')}</dd>
      </dl></div>
      <div class="card"><strong>Document types</strong> <span class="det">(standards/NAMING.md)</span><div class="types">${p.types.map((t) => `<span>${esc(t.replace(/_/g, ' '))}</span>`).join('')}</div>
        ${templateRules()}</div></div>
      ${unmapped.length ? `<div class="notice" style="margin-top:14px">${icon('info')}<span><strong>Codes in DECISIONS.md that aren't in any unit:</strong> ${unmapped.map((c) => `${esc(c.name)} ${c.unmappedCodes.map(esc).join(', ')}`).join('; ')}. Nothing is built against them.</span></div>` : ''}`;
  }

  /** Where the list of templates that can make a job comes from, and anything in WorkWork's list that wasn't used. */
  function templateRules() {
    const { source, problems } = templateSource();
    const from = source === 'workwork' ? 'WorkWork (templates/content-factory.json)' : 'Content Factory\'s built-in list';
    return `<p class="det" style="margin-top:10px">Templates that can make a job: ${esc(from)}</p>${problems.length ? `<div class="notice" style="margin-top:8px">${icon('info')}<span>${problems.map(esc).join('<br>')}</span></div>` : ''}`;
  }

  /* ---------- actions ---------- */
  const busy = async (key, fn) => {
    state.busy[key] = true; renderMain();
    try { return await fn(); } finally { state.busy[key] = false; renderMain(); }
  };
  const fail = (e) => toast(String(e?.message ?? e).replace(/^E[A-Z]+:\s*/, ''), { tone: 'bad', action: state.genError ? { label: 'Try again', act: state.genError.act } : null });

  async function runChecks() {
    await busy('check', async () => {
      state.checks = await checkAll(state.sys, state.settings);
      // File Butler's side: read from the files it writes; can't throw or hang the checks.
      state.connection = await Promise.race([
        checkConnection(state.sys, state.checks),
        new Promise((res) => setTimeout(() => res(null), 15000)),
      ]).catch(() => null);
    });
    renderStatus();
    if (ready(state.checks)) await readCourses();
  }

  async function readCourses() {
    const dir = state.checks.workwork.dir;
    const u = urlMaker();
    const limited = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('reading the course files took longer than 45 seconds. Choose Check again in Settings.')), 45000))]);
    try {
      try {
        state.pack = await limited(loadCourses(state.sys, dir, u.toUrl));
      } catch (e) {
        // Some windows refuse modules from blob: URLs. data: URLs work there.
        if (u.kind !== 'blob' || !/import|module|fetch|Content Security/i.test(String(e?.message ?? e))) throw e;
        u.useData();
        state.pack = await limited(loadCourses(state.sys, dir, u.toUrl));
      }
      state.packError = null;
      // Which templates can make a job: WorkWork's own list when the clone has one, else the built-in one.
      useTemplates(await readTemplateList(state.sys, dir, { types: state.pack.types }));
      if (!state.sel) {
        const { course, unit } = currentUnit();
        state.sel = { course: course.slug, unit: unit.number };
      }
    } catch (e) {
      state.pack = null;
      state.packError = `WorkWork's curriculum couldn't be read: ${String(e?.message ?? e)}`;
    } finally {
      u.release();
    }
    renderTree(); renderStatus(); renderMain();
    state.gallery = await loadGallery(state.sys, dir).catch((e) => ({ problem: `The template previews couldn't be read: ${String(e?.message ?? e)}`, families: [], unpreviewed: [] }));
    renderMain();
    loadPreviews();
    await startControl();
    await refreshLibrary();
    publishCatalog();
    pickupRequests();
  }

  async function refreshLibrary() {
    if (!state.sys || !state.checks?.outbox?.dir) return;
    const lib = await loadLibrary(state.sys, state.checks.outbox.dir).catch(() => null);
    const changed = JSON.stringify(lib) !== JSON.stringify(state.library);
    state.library = lib;
    refreshMap();
    if (changed && state.tab === 'create' && state.mode === 'ready' && state.pack && !state.pages) renderMain();
    if (changed && state.tab === 'library' && state.mode === 'ready' && state.pack && !state.revise && document.activeElement?.id !== 'libtext') renderMain();
  }
  addEventListener('focus', () => refreshLibrary());

  async function startDesktop() {
    const desktop = state.desktop;
    const platform = await desktop.os.platform();
    state.permission = await desktop.permissions.state('full-access').catch(() => 'unavailable');
    if (state.permission !== 'granted') { state.mode = 'gate'; renderMain(); renderStatus(); return; }
    const home = await desktop.os.homedir();
    state.device = String(await desktop.os.hostname().catch(() => 'this-computer')).replace(/[^\w .-]/g, '').slice(0, 63) || 'this-computer';
    state.sys = makeSys(desktop, { platform, home });
    state.settings = await loadSettings(state.sys);
    state.mode = state.settings.setupDone ? 'ready' : 'setup';
    renderMain();
    try {
      await runChecks();
    } catch (e) {
      state.packError = `Startup stopped: ${String(e?.message ?? e)}`;
      renderMain(); renderStatus();
      return;
    }
    if (state.settings.setupDone && !ready(state.checks)) { state.mode = 'setup'; renderMain(); }
  }

  async function save(patch) {
    state.settings = { ...state.settings, ...patch };
    await saveSettings(state.sys, state.settings).catch(fail);
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act],[data-edit]');
    if (!b) return;
    if (b.dataset.edit) { state.editing = b.dataset.edit; renderMain(); $(`#path-${state.editing}`)?.focus(); return; }
    const act = b.dataset.act;
    try {
      if (await plannerAct(act, b)) return;
      if (await phoneAct(act, b)) return;
      if (act?.startsWith('zoom-') && zoomAct(act, b)) return;
      if (act === 'auto-finish') { await save({ autoFinish: b.dataset.v === 'on' }); renderMain(); return; }
      if (act === 'pages-size') { state.pageSize = b.dataset.v; keep('pageSize', state.pageSize); rerenderReview(true); return; }
      if (act === 'install') {
        const r = await state.desktop.install.request();
        if (r === 'installed') toast('Installing. Open Content Factory from your apps when it finishes.');
      } else if (act === 'open-app') {
        await state.desktop.install.open();
      } else if (act === 'allow') {
        const r = await state.desktop.permissions.request(['full-access']);
        state.permission = r['full-access'];
        if (state.permission === 'granted') await startDesktop(); else renderMain();
      } else if (act === 'manage') {
        await state.desktop.permissions.manage();
        await startDesktop();
      } else if (act === 'recheck-perm') {
        await startDesktop();
      } else if (act === 'check') {
        await runChecks();
      } else if (act === 'clone') {
        const dir = state.checks.workwork.dir;
        await busy('clone', async () => { state.checks.workwork = await cloneWorkWork(state.sys, dir); });
        await save({ workwork: dir });
        toast('WorkWork is on this computer.');
        await runChecks();
      } else if (act === 'pull') {
        // Never change WorkWork's rules under a job Claude Code is running on them.
        if (state.ctl?.running) { toast('A job is running on WorkWork now. Bring it up to date once the job ends.'); return; }
        const r = await busy('pull', () => pullWorkWork(state.sys, state.checks.workwork.dir));
        toast(r.ok ? `WorkWork is up to date. ${r.detail}` : r.problem);
        await readCourses();
      } else if (act === 'outbox') {
        state.checks.outbox = await findOutbox(state.sys, state.settings.outbox, { create: true });
        toast('Outbox made. File Butler picks it up the next time it starts.');
        renderMain(); renderStatus();
        if (ready(state.checks)) await readCourses();
      } else if (act === 'variant') {
        state.variant = b.dataset.v; keep('variant', state.variant); renderMain(); loadPreviews();
      } else if (act === 'pick') {
        state.template = state.template === b.dataset.fam ? null : b.dataset.fam; keep('template', state.template);
        state.split = null; keep('split', null); renderMain();
      } else if (act === 'course') {
        const c = courseList(state.pack).find((x) => x.slug === b.dataset.c);
        const u = c.units.find((x) => x.sections.length && x.number >= 1) ?? c.units[0];
        state.sel = { course: c.slug, unit: u.number }; keep('sel', state.sel); renderTree(); renderMain(); loadPreviews();
      } else if (act === 'unit') {
        state.sel = { course: b.dataset.c, unit: Number(b.dataset.u) }; keep('sel', state.sel); renderTree(); renderMain();
      } else if (act === 'section' || act === 'all-sections' || act === 'no-sections') {
        const { course, unit } = currentUnit();
        const key = `${course.slug}:${unit.number}`;
        const now = codesFor(course, unit);
        state.codes = { ...state.codes, [key]: act === 'section' ? toggleCode(unit, now, b.dataset.code) : act === 'all-sections' ? allCodes(unit) : [] };
        keep('codes', state.codes); renderMain();
      } else if (act === 'split') {
        state.split = b.dataset.v; keep('split', state.split); renderMain();
      } else if (act === 'reset-prompt') {
        state.promptEdit = null; renderPreview();
      } else if (act === 'copy-prompt') {
        await navigator.clipboard.writeText($('#prompt').value).then(() => toast('Prompt copied.'), () => toast("Couldn't copy. Select the text and copy it."));
      } else if (act === 'view-review') {
        state.reviewJob = b.dataset.id; keep('reviewJob', state.reviewJob); renderMain();
      } else if (act === 'decide') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const a = canDecide(job, b.dataset.d, state.reviews);
        if (!a.can) throw new Error(a.why);
        state.reviews = decide(state.reviews, b.dataset.id, b.dataset.d, state.reviewNote[b.dataset.id] ?? state.reviews[b.dataset.id]?.note ?? '');
        await saveReviews(state.sys, state.reviews);
        renderReviewParts(); rerenderReview(true); refreshMap();
        toast(`${DECISIONS[b.dataset.d]}.`);
      } else if (act === 'file') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const f = fileState(job);
        if (!f.can) throw new Error(f.why);
        await writeFileRequest(state.sys, job, { version: CF_VERSION });
        await state.ctl.refresh();
        toast('Asked File Butler to file it. It needs to be open.');
      } else if (act === 'replace-older') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const f = fileState(job);
        if (!f.can) throw new Error(f.why);
        const one = replaceable(job).filter((x) => b.dataset.line === '*' || x.line === b.dataset.line);
        if (!one.length) throw new Error('That file is no longer in the way. Press Try again.');
        await writeFileRequest(state.sys, job, { version: CF_VERSION, replace: one });
        await state.ctl.refresh();
        toast('Asked File Butler to replace the older copy and file it. It needs to be open.');
      } else if (act === 'generate') {
        await generate();
      } else if (act === 'generate-exam') {
        await generateExam();
      } else if (act === 'exam-mode') {
        state.exam = b.dataset.v; keep('exam', state.exam); state.promptEdit = null; renderMain(); if (!isExam()) loadPreviews();
      } else if (act === 'xtick') {
        const { course } = currentUnit();
        const k = b.dataset.k;
        setExamOpt(course, k === 'study-guide' ? 'study' : `${k}.on`, k === 'study-guide' ? !examOptsFor(course).study : !examOptsFor(course)[k].on, true);
      } else if (act === 'xvers') {
        const { course } = currentUnit();
        setExamOpt(course, `${b.dataset.k}.versions`, Number(b.dataset.v), true);
      } else if (act === 'copy-xprompt') {
        const { course } = currentUnit();
        const j = currentExams(course).find((x) => x.kindId === b.dataset.k);
        await navigator.clipboard.writeText(j?.prompt ?? '').then(() => toast('Prompt copied.'), () => toast("Couldn't copy. Select the text and copy it."));
      } else if (act === 'map-exam') {
        state.exam = b.dataset.v; keep('exam', state.exam); state.promptEdit = null;
        $('.tab[data-tab="create"]').click();
      } else if (act === 'xunit' || act === 'xsec' || act === 'xnone') {
        const { course } = currentUnit();
        const picks = { ...examPicksFor(course) };
        if (act === 'xnone') for (const k of Object.keys(picks)) picks[k] = [];
        else {
          const u = course.units.find((x) => x.number === Number(b.dataset.u));
          const now = (picks[u.number] ?? []).filter((c) => u.sections.some((s) => s.code === c));
          if (act === 'xunit') picks[u.number] = now.length ? [] : u.sections.map((s) => s.code);
          else picks[u.number] = now.includes(b.dataset.code) ? now.filter((c) => c !== b.dataset.code) : [...now, b.dataset.code];
        }
        state.examPicks = { ...state.examPicks, [examKey(course)]: picks }; keep('examPicks', state.examPicks); renderMain();
      } else if (act === 'generate-revision') {
        await generateRevision();
      } else if (act === 'map-cell') {
        mapCell(b);
      } else if (act === 'map-course') {
        const c = courseList(state.pack).find((x) => x.slug === b.dataset.c);
        const u = c?.units.find((x) => x.number >= 1) ?? c?.units[0];
        if (c && u) { state.sel = { course: c.slug, unit: u.number }; keep('sel', state.sel); renderTree(); renderMain(); }
      } else if (act === 'map-unit') {
        state.sel = { course: b.dataset.c, unit: Number(b.dataset.u) }; keep('sel', state.sel); renderTree(); renderMain();
      } else if (act === 'lib-course') {
        state.libFilter = { ...state.libFilter, course: b.dataset.c }; renderMain();
      } else if (act === 'revise') {
        state.revise = { resourceId: b.dataset.id, objectives: [], notes: '', fromJob: null }; renderMain();
      } else if (act === 'revise-back') {
        state.revise = null; renderMain();
      } else if (act === 'revise-from-job') {
        reviseFromJob(b.dataset.id);
      } else if (act === 'view-job') {
        state.viewJob = b.dataset.id; keep('viewJob', state.viewJob); renderQueueParts();
      } else if (act === 'finish-job') {
        await state.ctl.finish();
      } else if (act === 'cancel' || act === 'retry' || act === 'resume' || act === 'stop' || act === 'done') {
        await state.ctl[act](b.dataset.id);
        if (act === 'stop') toast('Marked as stopped. File Butler checks whatever was made.');
        if (act === 'done') toast('Handed to File Butler. It checks the files now.');
      } else if (act === 'pause' || act === 'unpause') {
        await state.ctl.setPaused(act === 'pause');
      } else if (act === 'copy-job-prompt' || act === 'copy-command') {
        const dir = state.sys.join(state.checks.outbox.dir, b.dataset.id);
        const text = act === 'copy-job-prompt'
          ? await state.sys.readText(state.sys.join(dir, FILES.prompt))
          : `cd ${shellQuote(state.sys.platform, state.checks.workwork.dir)}\n${claudeCommandLine({ platform: state.sys.platform, claude: state.checks.claude.path, jobDir: dir, promptPath: state.sys.join(dir, FILES.prompt), sessionId: crypto.randomUUID() }).replace(/; exit \$\S+$/, '')}`;
        await navigator.clipboard.writeText(text).then(
          () => toast(act === 'copy-job-prompt' ? 'Prompt copied.' : 'Command copied. Run it in a terminal; when Claude Code is done, press “I ran it myself” here.'),
          () => toast("Couldn't copy."));
      } else if (act === 'open-folder') {
        await state.sys.open(state.sys.join(state.checks.outbox.dir, b.dataset.id));
      } else if (act === 'pages') {
        await showPages(b.dataset.fam);
      } else if (act === 'close-pages') {
        state.pages = null; renderModal();
      } else if (act === 'cancel-edit') {
        state.editing = null; renderMain();
      } else if (act === 'finish') {
        await save({ setupDone: true });
        state.mode = 'ready'; state.tab = 'create'; keep('tab', 'create');
        renderTabs(); renderMain();
      }
    } catch (x) { fail(x); }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.pages) { state.pages = null; renderModal(); } });

  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-form]');
    if (!f) return;
    e.preventDefault();
    const k = f.dataset.form;
    if (k.startsWith('pl-')) { await plannerSubmit(k, f).catch(fail); return; }
    const v = f.querySelector('input').value.trim().replace(/^"(.*)"$/, '$1');
    try {
      if (k === 'claude') {
        const r = await findClaude(state.sys, v || undefined);
        if (v && r.path !== v) throw new Error(`${v} isn't Claude Code (it didn't answer claude --version).`);
        await save({ claude: v || undefined });
        state.checks.claude = r;
      } else {
        const r = await findWorkWork(state.sys, v || undefined);
        if (!r.ok) throw new Error(r.problem);
        await save({ workwork: v || undefined });
        state.checks.workwork = r;
        await readCourses();
      }
      state.editing = null;
      renderMain(); renderStatus();
    } catch (x) { fail(x); }
  });


  /* ---------- phone mode: plan jobs away from the PC (src/remote.mjs) ---------- */
  const R = state.remote;
  /** Open the private store jobs travel through. Null when signed out or the database isn't on. */
  function openRemote() {
    R.opening ??= (async () => {
      const [db, user] = await Promise.all([
        Promise.resolve(window.claude?.use?.('db')).catch(() => null),
        Promise.resolve(window.claude?.use?.('user')).catch(() => null),
      ]);
      const uid = await Promise.resolve(user?.id?.()).catch(() => null);
      if (!db || !uid) return null;
      try { remotePaths(uid); } catch { return null; }
      R.store = remoteStore(db, uid);
      return R.store;
    })().catch(() => null);
    return R.opening;
  }
  const pcOpen = (st) => !!st?.seenAt && Date.now() - Date.parse(st.seenAt) < 10 * 60 * 1000;

  /** Phone: read the catalog, the requests and the PC's queue. */
  async function loadPhone() {
    try {
      const [catalog, requests, status] = await Promise.all([R.store.catalog(), R.store.requests(), R.store.status()]);
      const changed = JSON.stringify([catalog, requests, status]) !== JSON.stringify([R.catalog, R.requests, R.status]);
      Object.assign(R, { catalog, requests, status, error: null });
      if (catalog && !phoneUnit().unit) state.sel = null;
      return changed;
    } catch (e) { R.error = String(e?.message ?? e); return true; }
  }
  // While the page is open on the phone, check for the PC's news now and then; never redraw under typing.
  setInterval(async () => {
    if (state.mode !== 'phone' || document.hidden) return;
    const changed = await loadPhone();
    if (!changed) return;
    renderStatus();
    const typing = document.activeElement?.matches?.('textarea, input[type="text"], select');
    if (state.tab === 'queue') renderMain();
    else if ($('#ph-sent')) $('#ph-sent').innerHTML = phoneSent();
    else if (!typing) renderMain();
  }, 20000);

  function phoneUnit() {
    const list = R.catalog?.courses ?? [];
    let course = list.find((c) => c.slug === state.sel?.course);
    let unit = course?.units.find((u) => u.number === state.sel?.unit);
    if (!unit) { course = course ?? list[0]; unit = course?.units.find((u) => u.number >= 1) ?? course?.units[0]; }
    return { course, unit };
  }

  function phoneCreateView() {
    const cat = R.catalog;
    const install = state.installState === 'available' ? `<button type="button" class="btn press" data-act="install">${icon('download', { size: 16 })}Install on this computer</button>` : '';
    const head = `<div class="ph-head"><h1 class="page-title">Create</h1>${install}</div>
      <p class="lede">You're away from your PC. Choose what to make and press <strong>Send to my PC</strong>. It's built the next time Content Factory opens there, and File Butler files it as usual.</p>`;
    if (R.error) return `${head}<div class="notice">${icon('warn')}<span>${esc(R.error)}</span></div>`;
    if (!cat?.courses?.length) return `${head}<div class="card placeholder"><p style="margin:0">Open Content Factory on your PC once. It shares your course list here, so this page can offer the units and sections.</p></div>${phoneSentBlock()}`;
    const { course, unit } = phoneUnit();
    const codes = validCodes(unit, state.codes[`${course.slug}:${unit.number}`]);
    const tpl = cat.templates.find((t) => t.id === state.template) ?? null;
    const split = splitFor(tpl?.id, state.split);
    const n = state.notes[`${course.slug}:${unit.number}`] ?? { overall: '' };
    const opts = state.options[tpl?.id] ?? {};
    const control = (d) => {
      const v = opts[d.id];
      if (d.kind === 'text') return `<label class="opt"><span>${esc(d.label)}</span><input type="text" data-ph-opt="${d.id}" value="${esc(v ?? '')}" placeholder="${esc(d.placeholder ?? '')}" /></label>`;
      if (d.kind === 'multi') return `<fieldset class="opt"><legend>${esc(d.label)}</legend><div class="checks">${d.choices.map((c) => `<label class="chk"><input type="checkbox" data-ph-opt="${d.id}" value="${esc(c)}" ${(v ?? []).includes(c) ? 'checked' : ''} />${esc(c)}</label>`).join('')}</div></fieldset>`;
      return `<label class="opt"><span>${esc(d.label)}</span><select data-ph-opt="${d.id}">${d.choices.map((c) => `<option value="${esc(c)}" ${c === (v ?? '') ? 'selected' : ''}>${c ? esc(c) : 'No preference'}</option>`).join('')}</select></label>`;
    };
    const missing = [!tpl && 'a template', !codes.length && 'at least one section'].filter(Boolean);
    const send = R.sending ? submitButton({ phase: 'queued', label: 'Sending', act: 'ph-send' })
      : R.sendError ? submitButton({ phase: 'failed', label: "Couldn't send", act: 'ph-send', reason: R.sendError, retryAct: 'ph-send' })
      : submitButton({ phase: 'idle', label: 'Send to my PC', act: 'ph-send', icon: icon('pulse', { size: 16 }) });
    return `${head}
      <section class="ph-step"><h2 class="sub">Course and unit</h2>
        <div class="cchips" role="group" aria-label="Course">${cat.courses.map((c) => `<button class="cchip" data-course="${esc(c.slug)}" data-act="ph-course" data-c="${esc(c.slug)}" aria-pressed="${c.slug === course.slug}">${icon(COURSE_ICON[c.slug] ?? 'grid', { size: 16, duo: true })}${esc(c.name)}</button>`).join('')}</div>
        <label class="opt"><span>Unit</span><select data-ph="unit">${course.units.map((u) => `<option value="${u.number}" ${u.number === unit.number ? 'selected' : ''}>Unit ${u.number} · ${esc(u.title)}</option>`).join('')}</select></label>
        ${unit.warning ? `<div class="notice">${icon('warn')}<span>${esc(unit.warning)}</span></div>` : ''}</section>
      <section class="ph-step"><div class="gal-head"><h2 class="sub">Sections</h2><div class="selbtns"><button class="btn" data-act="ph-all">Select all</button><button class="btn" data-act="ph-none" ${codes.length ? '' : 'disabled'}>Clear</button></div></div>
        <ul class="ph-secs">${unit.sections.map((s) => `<li><button class="ph-sec press" data-act="ph-section" data-code="${esc(s.code)}" aria-pressed="${codes.includes(s.code)}"><span class="tick">${codes.includes(s.code) ? icon('check', { size: 14 }) : ''}</span><b>${esc(s.code)}</b><span>${esc(s.title)}</span></button></li>`).join('')}</ul></section>
      <section class="ph-step"><h2 class="sub">Template</h2>
        <div class="ph-tpls" role="group" aria-label="Template">${cat.templates.map((t) => `<button class="btn press ph-tpl" data-act="ph-template" data-id="${esc(t.id)}" aria-pressed="${t.id === tpl?.id}">${esc(t.name)}</button>`).join('') || '<p class="muted">No templates were shared from your PC yet.</p>'}</div>
        ${tpl && codes.length > 1 ? `<div class="seg" role="group" aria-label="One document or one per section">${[['combined', 'One document'], ['each', 'One per section']].map(([v, l]) => `<button data-act="ph-split" data-v="${v}" aria-pressed="${split === v}">${l}</button>`).join('')}</div>` : ''}</section>
      ${tpl ? `<section class="ph-step"><h2 class="sub">Notes and options</h2>
        <label class="opt wide"><span>Notes for the whole job</span><textarea data-ph-note="overall" rows="3" placeholder="e.g. keep it to one page">${esc(n.overall ?? '')}</textarea></label>
        ${optionsFor(tpl.id).length ? `<div class="optgrid">${optionsFor(tpl.id).map(control).join('')}</div>` : ''}
        <fieldset class="opt forms"><legend>Also make</legend><div class="checks">${formsFor(tpl.id).map((f) => `<label class="chk"><input type="checkbox" data-ph-form="${f.id}" ${state.forms[f.id] ? 'checked' : ''} /><span>${esc(f.label)}<small>${esc(f.hint)}</small></span></label>`).join('')}</div></fieldset></section>` : ''}
      <div class="pickbar ph-bar${missing.length ? '' : ' ready'}" role="status" aria-live="polite">${missing.length ? `<span>Still to choose: ${missing.join(' and ')}.</span>` : `<span>${icon('check', { size: 16 })}${esc(tpl.name)} · ${esc(course.name)} Unit ${unit.number} · ${codes.length === 1 ? 'Section' : 'Sections'} ${esc(codes.join(', '))}</span>${send}`}</div>
      <p class="muted ph-fine">Your PC checks the sections against WorkWork before it builds anything. File names come from WorkWork there, not from this page.</p>
      ${phoneSentBlock()}`;
  }

  const phoneSentBlock = () => `<h2 class="sub">Sent from here</h2><div id="ph-sent">${phoneSent()}</div>`;
  function phoneSent() {
    const reqs = [...R.requests].reverse().slice(0, 15);
    if (!reqs.length) return '<p class="muted">Nothing sent yet.</p>';
    const cname = (slug) => R.catalog?.courses?.find((c) => c.slug === slug)?.name ?? slug;
    const tname = (id) => R.catalog?.templates?.find((t) => t.id === id)?.name ?? id;
    return `<ul class="ph-reqs">${reqs.map((r) => {
      const l = requestLine(r, R.status);
      return `<li class="ph-req"><div><b>${esc(tname(r.familyId))}</b><span class="muted">${esc(cname(r.course))} · Unit ${esc(r.unit)} · ${esc(r.codes.join(', '))} · sent ${esc(when(r.createdAt))}</span>
        ${l.reason ? `<span class="ph-why">${esc(l.reason)}</span>` : ''}</div>
        <div class="ph-reqside"><span class="st ${l.tone}"><i></i>${esc(l.label)}</span>${r.state === 'waiting' ? `<button class="btn press" data-act="ph-cancel" data-id="${esc(r.id)}">Cancel</button>` : ''}</div></li>`;
    }).join('')}</ul>`;
  }

  function phoneQueueView() {
    const st = R.status;
    const head = `<div class="ph-head"><h1 class="page-title">Queue</h1><button class="btn press" data-act="ph-refresh">${icon('refresh', { size: 16 })}Refresh</button></div>`;
    if (!st) return `${head}<div class="card placeholder"><p style="margin:0">Your PC hasn't reported yet. Open Content Factory there and its queue shows here.</p></div>${phoneSentBlock()}`;
    const open = pcOpen(st);
    return `${head}<p class="lede">${esc(st.device ?? 'Your PC')} ${open ? 'is open now.' : `was last open ${esc(when(st.seenAt))}. Jobs wait until Content Factory opens there.`}${st.paused ? ' The queue is paused.' : ''}</p>
      <section class="qsum card" id="qsum" aria-label="Queue progress">${queueSummary(st)}</section>
      <h2 class="sub">Recent jobs</h2>
      <ul class="ph-jobs">${st.jobs.slice(0, 20).map((j) => `<li class="qitem"><span class="qt">${esc(j.title)}</span><span class="qw">${esc(j.where)}</span><span class="qs"><span class="st ${esc(j.tone)}"><i></i>${esc(j.label)}</span><span class="muted">${esc(when(j.createdAt))}</span></span></li>`).join('') || '<li class="qempty">No jobs yet.</li>'}</ul>
      ${phoneSentBlock()}`;
  }

  function phoneInput(t) {
    const { course, unit } = phoneUnit();
    if (!course) return;
    if (t.dataset.ph === 'unit') { state.sel = { course: course.slug, unit: Number(t.value) }; keep('sel', state.sel); renderMain(); return; }
    if (t.dataset.phNote !== undefined) {
      const k = `${course.slug}:${unit.number}`, cur = state.notes[k] ?? { overall: '', sections: {} };
      state.notes = { ...state.notes, [k]: { ...cur, overall: t.value } }; keep('notes', state.notes); return;
    }
    if (t.dataset.phOpt !== undefined) {
      const fam = state.template, o = { ...(state.options[fam] ?? {}) };
      if (t.type === 'checkbox') { const set = new Set(o[t.dataset.phOpt] ?? []); t.checked ? set.add(t.value) : set.delete(t.value); o[t.dataset.phOpt] = [...set]; } else o[t.dataset.phOpt] = t.value;
      state.options = { ...state.options, [fam]: o }; keep('options', state.options); return;
    }
    if (t.dataset.phForm !== undefined) state.forms = { ...state.forms, [t.dataset.phForm]: t.checked };
  }

  /** Phone buttons. Returns true when it handled the click. */
  async function phoneAct(act, b) {
    if (!act?.startsWith('ph-')) return false;
    const { course, unit } = phoneUnit();
    const k = course && `${course.slug}:${unit.number}`;
    const setCodes = (codes) => { state.codes = { ...state.codes, [k]: codes }; keep('codes', state.codes); };
    if (act === 'ph-course') { const c = R.catalog.courses.find((x) => x.slug === b.dataset.c); const u = c?.units.find((x) => x.number >= 1) ?? c?.units[0]; if (u) { state.sel = { course: c.slug, unit: u.number }; keep('sel', state.sel); } }
    else if (act === 'ph-section') setCodes(toggleCode(unit, validCodes(unit, state.codes[k]), b.dataset.code));
    else if (act === 'ph-all') setCodes(allCodes(unit));
    else if (act === 'ph-none') setCodes([]);
    else if (act === 'ph-template') { state.template = b.dataset.id; keep('template', state.template); }
    else if (act === 'ph-split') { state.split = b.dataset.v; keep('split', state.split); }
    else if (act === 'ph-refresh') { await loadPhone(); renderStatus(); }
    else if (act === 'ph-cancel') {
      const r = await R.store.moveRequest(b.dataset.id, 'waiting', { state: 'cancelled' });
      toast(r ? 'Cancelled. Your PC won\'t build it.' : 'Your PC already picked that one up. Cancel it in the Queue on your PC.', { tone: r ? 'ok' : 'bad' });
      await loadPhone();
    } else if (act === 'ph-send') {
      if (R.sending) return true;
      R.sending = true; R.sendError = null; renderMain();
      try {
        const req = makeRequest({ course: course.slug, unit: unit.number, codes: validCodes(unit, state.codes[k]), familyId: state.template, split: state.split, forms: state.forms, options: state.options[state.template] ?? {}, notes: state.notes[k] ?? {} }, { id: newJobId(), known: state.remote.catalog?.templates?.map((t) => t.id) ?? null });
        await R.store.addRequest(req);
        await loadPhone();
        toast(pcOpen(R.status) ? 'Sent. Your PC is open, so it starts shortly.' : 'Sent. It builds when Content Factory opens on your PC.', { tone: 'ok' });
      } catch (e) { R.sendError = String(e?.message ?? e); }
      finally { R.sending = false; }
    }
    renderMain();
    return true;
  }

  /* ---------- the PC's side of phone mode ---------- */
  /** Share the course list with the phone, only when it changed. */
  async function publishCatalog() {
    if (!state.pack || !state.gallery?.families?.length) return;
    const store = await openRemote();
    if (!store) return;
    await store.saveCatalog(catalogFrom(state.pack, state.gallery, { device: state.device })).catch(() => {});
    renderStatus();
  }

  let statusTimer = null;
  /** Tell the phone how the queue stands (a little after the last change; the store skips repeats). */
  function pushStatus() {
    if (!state.ctl || state.mode !== 'ready') return;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(async () => {
      const store = await openRemote();
      if (store && state.ctl) await store.saveStatus(statusModel()).catch(() => {});
    }, 1500);
  }
  setInterval(() => pushStatus(), 4 * 60 * 1000);

  let picking = false;
  /**
   * Build the jobs sent from the phone, as Generate would: WorkWork brought up to date first, then each
   * request rebuilt against it. A request whose sections WorkWork no longer has is held with the reason.
   */
  async function pickupRequests() {
    if (picking || !state.ctl || !state.pack || !state.gallery?.families) return;
    const store = await openRemote();
    if (!store) return;
    picking = true;
    try {
      const all = await store.requests();
      const stale = all.filter((r) => r.state === 'claimed' && r.claimedBy === state.device && !r.jobId && Date.now() - Date.parse(r.updatedAt) > 10 * 60 * 1000);
      for (const r of stale) await store.moveRequest(r.id, 'claimed', { state: 'held', reason: "Content Factory stopped while picking this up. Check the Queue on your PC; send it again if it isn't there." });
      const waiting = all.filter((r) => r.state === 'waiting');
      if (!waiting.length) return;
      let pulled = false;
      if (!state.ctl.running && state.checks?.workwork?.canPull) {
        const r = await pullWorkWork(state.sys, state.checks.workwork.dir);
        pulled = r.ok;
        if (r.ok) { picking = 'reading'; await readCourses(); }
        if (!state.pack) return;
      }
      let queued = 0; const held = [];
      for (const req of waiting) {
        const claimed = await store.moveRequest(req.id, 'waiting', { state: 'claimed', claimedBy: state.device });
        if (!claimed) continue;
        try {
          const res = resolveRequest(claimed, state.pack);
          if (!res.ok) throw new Error(res.problem);
          const family = state.gallery.families.find((f) => f.id === claimed.familyId) ?? { id: claimed.familyId, name: templateFor(claimed.familyId).type.replace(/_/g, ' ') };
          const plan = planJob({ pack: state.pack, course: res.course, unit: res.unit, codes: res.codes, split: splitFor(family.id, claimed.split), familyId: family.id, forms: claimed.forms, libreoffice: !!state.checks?.libreoffice?.ok });
          if (plan.problems.length) throw new Error(plan.problems.join(' '));
          const jobId = newJobId();
          const jobFolder = `${state.checks.outbox.dir}${state.sys.sep}<job-id>`;
          const prompt = buildPrompt({ family, course: res.course, unit: res.unit, plan, notes: claimed.notes, options: claimed.options, optionDefs: optionsFor(family.id), jobFolder });
          const ticket = buildTicket({ plan, pack: state.pack, course: res.course, unit: res.unit, familyId: family.id, jobId, createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), pulled, device: state.device });
          const bad = checkTicket(ticket);
          if (bad.length) throw new Error(bad.map((p) => p.message).join(' '));
          await state.ctl.submit(ticket, prompt.split('<job-id>').join(jobId));
          await store.moveRequest(req.id, 'claimed', { state: 'queued', jobId });
          queued++;
        } catch (e) {
          const reason = String(e?.message ?? e).replace(/^E[A-Z]+:\s*/, '');
          await store.moveRequest(req.id, 'claimed', { state: 'held', reason }).catch(() => {});
          held.push(reason);
        }
      }
      if (queued) toast(`Picked up ${queued} job${queued === 1 ? '' : 's'} sent from your phone.`, { tone: 'ok' });
      if (held.length) toast(`${held.length} job${held.length === 1 ? '' : 's'} from your phone held: ${held[0]}`, { tone: 'bad' });
      pushStatus();
    } catch { /* tried again on the next check */ } finally { picking = false; }
  }
  setInterval(() => { if (state.mode === 'ready') pickupRequests(); }, 30000);
  addEventListener('focus', () => { if (state.mode === 'ready') pickupRequests(); });

  /* ---------- the Planner (playbook D2, plan §10; data model ADR-0024) ---------- */
  const PL_COURSES = [{ slug: 'chemistry', name: 'Chemistry', units: [] }, { slug: 'physics', name: 'Physics', units: [] }, { slug: 'geology', name: 'Geology', units: [] }];
  const plCourses = () => (state.pack ? courseList(state.pack) : PL_COURSES);
  const plResources = () => (state.library?.ok ? state.library.resources : []);
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const H = { esc, icon };
  let plOpening = null;
  /** Open the planner's private storage: the artifact database, in the signed-in person's own space. */
  function openPlanner() {
    if (plOpening) return plOpening;
    plOpening = (async () => {
      const P = state.planner;
      const [db, user] = await Promise.all([
        Promise.resolve(window.claude?.use?.('db')).catch(() => null),
        Promise.resolve(window.claude?.use?.('user')).catch(() => null),
      ]);
      const uid = await Promise.resolve(user?.id?.()).catch(() => null);
      if (!db) { P.unavailable = "The planner keeps your plans in your private Claude storage, and that isn't switched on in this copy of Content Factory yet."; P.ready = true; return; }
      if (!uid) { P.unavailable = 'Sign in to Claude to open your plans. They are kept in your own private space, so the planner needs to know it is you.'; P.ready = true; return; }
      P.session = plannerSession(plannerStore(db, uid));
      const r = await P.session.load();
      if (!r.ok) P.unavailable = r.message;
      P.ready = true;
    })();
    plOpening.then(() => { if (state.tab === 'planner' || state.tab === 'map') renderMain(); });
    return plOpening;
  }
  function plannerView() {
    const P = state.planner;
    if (!P.ready) { openPlanner(); return '<h1 class="page-title">Planner</h1><p class="loading">Opening your plans…</p>'; }
    const st = P.session?.state;
    // WorkWork's units, live: check once per WorkWork commit whether any moved number (SHULL-CHG-0172).
    if (P.session && st?.year && state.pack && P.curriculumChecked !== `${st.year.id}@${state.pack.commit}`) {
      P.curriculumChecked = `${st.year.id}@${state.pack.commit}`;
      P.session.checkCurriculum(courseList(state.pack)).then((r) => { if (st.renumber) plRedraw(); else if (!r.ok) toast(r.message); });
    }
    return plannerHtml(H, {
      unavailable: P.unavailable, year: st?.year ?? null, lessons: st?.lessons ?? [], courses: plCourses(), resources: plResources(),
      view: P.view, date: P.date ?? todayIso(), editing: P.editing, conflict: P.conflict, editError: P.editError,
      imp: P.imp, stab: P.stab, settingsOpen: P.settingsOpen, pop: P.pop, drop: P.drop, density: P.density, undo: P.undo, removed: st?.removed ?? [], duplicates: P.session ? P.session.duplicates().length : 0,
      notice: P.notice, yearError: P.yearError, draft: P.draft, scan: P.scan, years: st?.years ?? [], renumber: st?.renumber ?? null,
    });
  }
  function plannerToday() {
    const P = state.planner;
    if (!P.ready) { openPlanner(); return ''; }
    if (P.unavailable) return '';
    const st = P.session.state;
    return todayHtml(H, { year: st.year, lessons: st.lessons, today: todayIso(), courses: plCourses() });
  }
  /** Put the lesson window beside the card it belongs to: to its right, or its left when there's no room. */
  function placePop() {
    const pop = document.querySelector('.plpop'); if (!pop) return;
    const card = [...document.querySelectorAll('.lcard')].find((c) => c.dataset.id === pop.dataset.id);
    if (!card) { state.planner.pop = null; pop.remove(); return; }
    const r = card.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight, gap = 10;
    const left = r.right + gap + w <= innerWidth - 8 ? r.right + gap : Math.max(8, r.left - gap - w);
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.min(Math.max(8, r.top), Math.max(8, innerHeight - ht - 8))}px`;
  }
  const plRedraw = () => { if (state.tab === 'planner') { const y = $('#main').scrollTop; renderMain(); $('#main').scrollTop = y; placePop(); } };
  $('#main').addEventListener('scroll', () => { if (state.planner.pop) placePop(); }, { passive: true });
  addEventListener('resize', () => { if (state.planner.pop) placePop(); });
  // The import button counts the lessons ticked as they are ticked.
  document.addEventListener('change', (e) => {
    const f = e.target.closest?.('form[data-form="pl-imp-go"]'); if (!f || e.target.name !== 'ids') return;
    const n = f.querySelectorAll('input[name="ids"]:checked').length;
    f.querySelector('[data-imp-count]').textContent = `Import ${n} lesson${n === 1 ? '' : 's'}`;
  });
  // Remember whether the calendar settings are open, so a save doesn't fold them away.
  document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('plsettings')) state.planner.settingsOpen = e.target.open; }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (state.planner.pop || state.planner.drop)) { state.planner.pop = null; state.planner.drop = null; plRedraw(); } });
  document.addEventListener('click', (e) => { // a click anywhere else closes the lesson window and the drop question
    const P = state.planner;
    if (P.drop && !e.target.closest('.pldrop')) { P.drop = null; plRedraw(); return; }
    if (!P.pop || e.target.closest('.plpop, .lcard')) return;
    P.pop = null; plRedraw();
  });
  // Dragging a lesson to another day of its own class: the day under the mouse glows.
  const dropCell = (e) => {
    const P = state.planner, td = e.target.closest?.('td.drop');
    const l = P.dragId && P.session?.state.lessons.find((x) => x.id === P.dragId);
    return td && l && td.dataset.class === l.classId ? td : null;
  };
  const unglow = () => document.querySelectorAll('td.drop.dropping').forEach((t) => t.classList.remove('dropping'));
  document.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('.lcard[data-id]'); if (!c || state.tab !== 'planner') return;
    state.planner.dragId = c.dataset.id; state.planner.pop = null;
    e.dataTransfer.setData('text/x-shull-lesson', c.dataset.id); e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => c.classList.add('dragging'));
  });
  document.addEventListener('dragover', (e) => {
    const td = dropCell(e); if (!td) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    if (!td.classList.contains('dropping')) { unglow(); td.classList.add('dropping'); }
  });
  document.addEventListener('dragleave', (e) => { const td = e.target.closest?.('td.drop'); if (td && !td.contains(e.relatedTarget)) td.classList.remove('dropping'); });
  document.addEventListener('drop', (e) => {
    const td = dropCell(e); if (!td) return;
    e.preventDefault(); unglow();
    const id = state.planner.dragId; state.planner.dragId = null;
    plannerAct('pl-move', { dataset: { id, date: td.dataset.date, x: e.clientX, y: e.clientY } }).catch(fail);
  });
  document.addEventListener('dragend', () => { state.planner.dragId = null; unglow(); document.querySelectorAll('.lcard.dragging').forEach((c) => c.classList.remove('dragging')); });
  const plLesson = (id) => state.planner.session.state.lessons.find((l) => l.id === id);
  /** Click actions inside the Planner. Returns true when it handled the click. */
  async function plannerAct(act, b) {
    // One click at a time: a second click while the first is still saving is ignored (a double click on
    // "Add these lessons" once saved every lesson twice).
    const P = state.planner;
    if (!act.startsWith('pl-')) return plannerActNow(act, b);
    if (P.busy) return true;
    P.busy = true;
    try { return await plannerActNow(act, b); } finally { P.busy = false; }
  }
  async function plannerActNow(act, b) {
    const P = state.planner, S = P.session;
    if (act === 'pl-open-tab') { $('.tab[data-tab="planner"]').click(); return true; }
    if (!act.startsWith('pl-')) return false;
    if (act === 'pl-day') { P.view = 'day'; keep('plView', 'day'); P.date = b.dataset.date || null; if (state.tab !== 'planner') $('.tab[data-tab="planner"]').click(); else plRedraw(); return true; }
    if (!S) return true;
    const report = (r) => { P.notice = r.message ?? null; if (r.conflicts?.length) toast(r.message, { tone: 'bad' }); };
    if (!['pl-remove', 'pl-dedupe', 'pl-undo'].includes(act)) P.undo = null;
    if (act === 'pl-view') { P.view = PLANNER_VIEWS.includes(b.dataset.view) ? b.dataset.view : 'week'; keep('plView', P.view); }
    else if (act === 'pl-go') { if (b.dataset.date) P.date = b.dataset.date; }
    else if (act === 'pl-today') P.date = todayIso();
    else if (act === 'pl-open') { P.pop = P.pop === b.dataset.id ? null : b.dataset.id; P.editing = null; }
    else if (act === 'pl-pop-close') P.pop = null;
    else if (act.startsWith('pl-imp-') && act !== 'pl-imp-go') {
      const im = P.imp; P.settingsOpen = true; P.stab = 'import';
      if (!im?.lessons) return true;
      const form = document.querySelector('form[data-form="pl-imp-go"]');
      if (form) { const fd = new FormData(form); im.picked = fd.getAll('ids'); im.targetClassId = String(fd.get('target') ?? im.targetClassId); im.from = String(fd.get('from') ?? '') || null; }
      const cls = im.year.classes.find((c) => c.id === im.classId);
      const all = im.lessons.filter((l) => l.classId === im.classId && l.status !== 'skipped');
      if (act === 'pl-imp-class') {
        const c = im.year.classes.find((x) => x.id === b.dataset.class);
        im.classId = b.dataset.class; im.picked = im.lessons.filter((l) => l.classId === im.classId && l.status !== 'skipped').map((l) => l.id);
        im.targetClassId = S.state.year.classes.find((x) => x.course === c?.course && x.name === c?.name)?.id ?? S.state.year.classes.find((x) => x.course === c?.course)?.id ?? S.state.year.classes[0]?.id ?? null;
        im.from = im.targetClassId ? S.importStart(im.targetClassId) : null;
      } else if (act === 'pl-imp-all') im.picked = all.map((l) => l.id);
      else if (act === 'pl-imp-none') im.picked = [];
      else if (act === 'pl-imp-unit') im.picked = [...new Set([...im.picked, ...all.filter((l) => String(l.section?.unit) === b.dataset.unit).map((l) => l.id)])];
      void cls;
    } else if (act === 'pl-stab') { P.stab = b.dataset.stab; P.settingsOpen = true; }
    else if (act === 'pl-off-remove') { const r = await S.removeDaysOff(b.dataset.key); P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = r.message; }
    else if (act === 'pl-density') { P.density = ['compact', 'semi', 'full'].includes(b.dataset.density) ? b.dataset.density : 'semi'; keep('plDensity', P.density); P.pop = null; }
    else if (act === 'pl-move') {
      // A lesson was dropped on a day: place it, or ask what to do when that day already has a lesson.
      const l = plLesson(b.dataset.id);
      const busyDay = l && S.state.lessons.some((x) => x.id !== l.id && x.classId === l.classId && x.date === b.dataset.date);
      if (!l || l.date === b.dataset.date) { /* nothing to do */ }
      else if (busyDay) P.drop = { id: l.id, classId: l.classId, date: b.dataset.date, x: Math.min(Number(b.dataset.x) || 0, innerWidth - 290), y: Math.min(Number(b.dataset.y) || 0, innerHeight - 250) };
      else { const r = await S.moveLesson({ lessonId: l.id, date: b.dataset.date, mode: 'move' }); report(r); if (!r.ok) toast(r.message); }
      P.pop = null;
    } else if (act === 'pl-drop') {
      const d = P.drop; P.drop = null;
      if (d) { const r = await S.moveLesson({ lessonId: d.id, date: d.date, mode: b.dataset.mode }); P.undo = r.removed?.length ? r.removed : null; report(r); if (!r.ok && !r.conflicts?.length) toast(r.message); }
    } else if (act === 'pl-drop-cancel') P.drop = null;
    else if (act === 'pl-edit') { P.editing = structuredClone(plLesson(b.dataset.id)); P.pop = null; P.conflict = null; P.editError = null; }
    else if (act === 'pl-close') { P.editing = null; P.conflict = null; }
    else if (act === 'pl-remove') {
      const r = await S.removeLessons([b.dataset.id]);
      P.pop = null; P.editing = null; P.undo = r.ok ? r.removed : null; report(r); if (!r.ok && !r.conflicts?.length) toast(r.message);
    } else if (act === 'pl-renumber' || act === 'pl-renumber-keep') {
      const r = act === 'pl-renumber' ? await S.applyRenumber() : await S.dismissRenumber(); report(r);
    } else if (act === 'pl-dedupe') {
      const r = await S.removeDuplicates(); P.undo = r.ok ? r.removed : null; report(r);
    } else if (act === 'pl-undo' || act === 'pl-restore') {
      const r = await S.restoreLessons(act === 'pl-undo' ? (P.undo ?? []) : [b.dataset.id]); P.undo = null; report(r);
    } else if (act === 'pl-approve' || act === 'pl-approve-week') {
      const r = await S.approve(act === 'pl-approve' ? [b.dataset.id] : String(b.dataset.ids ?? '').split(',').filter(Boolean)); report(r);
    } else if (act === 'pl-add') {
      const r = await S.addLesson({ classId: b.dataset.class, date: b.dataset.date || null });
      if (r.ok) { P.editing = structuredClone(r.lesson); P.conflict = null; } else toast(r.message);
    } else if (act === 'pl-bump' || act === 'pl-bump-all') {
      const r = await S.bump({ lessonId: P.pop ?? P.editing.id, by: Number(b.dataset.by), all: act === 'pl-bump-all' });
      report(r); if (r.ok || r.conflicts) { P.editing = null; P.pop = null; } else toast(r.message);
    } else if (act === 'pl-res' || act === 'pl-unres') {
      const cur = plLesson(P.editing.id).resources;
      const next = act === 'pl-res' ? [...cur, b.dataset.res] : cur.filter((x) => x !== b.dataset.res);
      // Keep what was typed but not saved yet on screen.
      const form = document.querySelector('form[data-form="pl-lesson"]');
      const typed = form ? readEditor(new FormData(form), { lesson: P.editing, year: S.state.year }) : {};
      const r = await S.setResources(P.editing.id, next);
      if (r.ok) P.editing = { ...structuredClone(r.lesson), ...typed }; else if (r.conflict) { P.conflict = r.conflict; P.mine = r.mine; } else toast(r.message);
    } else if (act === 'pl-take-theirs') { const r = S.takeTheirs(P.conflict); P.editing = structuredClone(r.lesson); P.conflict = null; }
    else if (act === 'pl-keep-mine') {
      const r = await S.keepMine(P.mine, P.conflict);
      if (r.ok) { P.editing = structuredClone(r.lesson); P.conflict = null; P.notice = 'Saved your version.'; } else if (r.conflict) { P.conflict = r.conflict; P.mine = r.mine; } else toast(r.message);
    } else if (act === 'pl-scan-close') { P.scan = null; }
    else if (act === 'pl-ican') {
      const form = document.querySelector('form[data-form="pl-lesson"]');
      const typed = form ? readEditor(new FormData(form), { lesson: P.editing, year: S.state.year }) : {};
      const sample = await plSample();
      if (!sample) { toast("Drafting needs Claude, and that isn't switched on in this copy of Content Factory."); return true; }
      const cls = S.state.year.classes.find((c) => c.id === P.editing.classId);
      const course = plCourses().find((c) => c.slug === cls?.course);
      const sec = typed.section ?? P.editing.section;
      const unit = course?.units.find((u) => u.number === sec?.unit);
      const section = unit?.sections.find((x) => x.code === sec?.code);
      try {
        const r = await sample(icanRequest({ course: course?.name ?? cls?.course ?? 'science', unit: unit ? `${unit.number}: ${unit.title}` : null, section: section ? `${section.code} ${section.title}` : null, topic: typed.fields?.topic ?? P.editing.fields?.topic ?? '', parts: Array.isArray(typed.fields?.lesson) ? typed.fields.lesson : [] }), { modelTier: 'quick' });
        const ican = cleanIcan(r.text);
        if (!ican) { toast("Claude didn't come back with a statement. Try again."); return true; }
        P.editing = { ...P.editing, ...typed, fields: { ...(typed.fields ?? P.editing.fields), ican }, drafts: [...new Set([...(typed.drafts ?? P.editing.drafts ?? []), 'ican'])] };
      } catch (e) { toast(e?.code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : `Couldn't draft one: ${e?.message ?? e}`); return true; }
    } else if (act === 'pl-make') {
      const sec = P.editing?.section;
      if (!sec?.code || !state.pack || state.mode !== 'ready') { toast('Make it needs the desktop app with WorkWork set up.'); return true; }
      state.sel = { course: sec.course, unit: sec.unit }; keep('sel', state.sel);
      state.codes = { ...state.codes, [`${sec.course}:${sec.unit}`]: [sec.code] }; keep('codes', state.codes);
      renderTree(); $('.tab[data-tab="create"]').click(); return true;
    }
    plRedraw();
    return true;
  }
  /** Form submits inside the Planner. Returns true when it handled the submit. */
  async function plannerSubmit(k, f) {
    const P = state.planner;
    if (!k.startsWith('pl-')) return false;
    if (P.busy) return true;
    P.busy = true;
    try { return await plannerSubmitNow(k, f); } finally { P.busy = false; }
  }
  async function plannerSubmitNow(k, f) {
    if (!k.startsWith('pl-')) return false;
    const P = state.planner, S = P.session;
    if (!S) return true;
    const fd = new FormData(f);
    if (k === 'pl-year') {
      P.draft = { start: fd.get('start'), end: fd.get('end') };
      const r = await S.createYear(P.draft);
      P.yearError = r.ok ? null : r.message;
      if (r.ok) P.date = todayIso();
    } else if (k === 'pl-class') {
      const meets = fd.getAll('meets').map(Number);
      const r = await S.addClass({ name: fd.get('name'), course: fd.get('course'), meets });
      P.yearError = r.ok ? null : r.message;
    } else if (k === 'pl-class-edit') {
      const r = await S.updateClass(f.dataset.class, { name: fd.get('name'), course: fd.get('course'), meets: fd.getAll('meets').map(Number) });
      P.yearError = r.ok ? null : r.message;
      if (r.ok) P.notice = r.message;
    } else if (k === 'pl-off') {
      const r = await S.addDaysOff({ from: fd.get('from'), to: fd.get('to') || null, label: String(fd.get('label') ?? '').trim(), cancel: fd.get('cancel') === 'on' });
      P.yearError = r.ok || r.conflicts ? null : r.message;
      if (r.message && r.ok !== false) P.notice = r.message; else if (r.conflicts) P.notice = r.message;
    } else if (k === 'pl-imp-load') {
      const r = await S.readYear(String(fd.get('year')));
      P.settingsOpen = true; P.stab = 'import';
      if (r.ok) P.imp = { yearId: r.year.id, year: r.year, lessons: r.lessons, classId: null, picked: [], targetClassId: null, from: null }; else { P.imp = null; P.yearError = r.message; }
    } else if (k === 'pl-imp-go') {
      const im = P.imp; P.settingsOpen = true; P.stab = 'import';
      const target = String(fd.get('target') ?? ''), from = String(fd.get('from') ?? '') || null;
      im.picked = fd.getAll('ids'); im.targetClassId = target; im.from = from;
      const r = await S.importLessons({ sourceLessons: im.lessons, sourceClassId: im.classId, ids: im.picked, targetClassId: target, from });
      P.yearError = r.ok ? null : r.message; if (r.ok) { P.notice = r.message; im.picked = []; im.from = S.importStart(target); }
    } else if (k === 'pl-off-edit') {
      const r = await S.updateDaysOff(f.dataset.key, { from: fd.get('from'), to: fd.get('to') || fd.get('from'), label: String(fd.get('label') ?? '') });
      P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = 'Saved.';
    } else if (k === 'pl-common') {
      const r = await S.addCommonDaysOff(fd.getAll('ids'), { movePlan: fd.get('move') === 'on' });
      P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = r.message;
    } else if (k === 'pl-open-year') {
      const r = await S.openYear(String(fd.get('year')));
      P.yearError = r.ok ? null : r.message; P.editing = null; P.date = null;
    } else if (k === 'pl-next') {
      if (!confirm('Start next school year from this one? Every lesson is copied onto next year\'s days; this year is not changed.')) return true;
      const r = await S.startNextYear({ start: fd.get('start'), end: fd.get('end') });
      P.yearError = r.ok || r.copied != null ? null : r.message;
      if (r.message && (r.ok || r.copied != null)) { P.notice = r.message; P.date = null; P.editing = null; }
    } else if (k === 'pl-scan-save') {
      const read = readScanForm(fd, P.scan.proposal);
      const p = read.weekOf !== read.proposal.weekOf ? moveProposal(read.proposal, read.weekOf) : read.proposal;
      const { lessons, skipped } = proposalLessons(p, { year: S.state.year, lessons: S.state.lessons, classFor: read.classFor, keep: read.keep, now: new Date().toISOString() });
      const why = [...new Set(skipped.map((x) => x.reason))].join(' ');
      if (!lessons.length) { P.scan = { ...P.scan, proposal: p, classFor: read.classFor, keep: [...read.keep], error: why || 'No day is ticked to add.' }; }
      else {
        const r = await S.addLessons(lessons);
        P.notice = `${r.message}${skipped.length ? ` Left out: ${why}` : ''} I can statements are marked as drafts until you check them.`;
        P.scan = null; P.view = 'week'; keep('plView', 'week'); P.date = p.weekOf;
      }
    } else if (k === 'pl-lesson') {
      const change = readEditor(fd, { lesson: plLesson(P.editing.id), year: S.state.year });
      const r = await S.saveLesson(P.editing.id, change);
      if (r.ok) { P.editing = null; P.editError = null; P.notice = null; toast('Lesson saved.'); }
      else if (r.conflict) { P.conflict = r.conflict; P.mine = r.mine; P.editing = structuredClone(r.mine); }
      else P.editError = r.message;
    }
    plRedraw();
    return true;
  }
  /** Claude, for reading scans and drafting I can statements (the artifact's `sample`), or null. */
  const plSample = () => Promise.resolve(window.claude?.use?.('sample')).catch(() => null);
  const dataUrlBlob = (u) => { const [head, b64] = u.split(','); const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: head.slice(5, head.indexOf(';')) || 'image/jpeg' }); };
  const fileBase64 = async (file) => { const a = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
  /** Read a scanned or photographed week and show it for review. Nothing is saved here. */
  async function plScan(file) {
    const P = state.planner, S = P.session;
    if (!S?.state.year || !file) return;
    P.editing = null;
    P.scan = { stage: 'reading', message: `Reading ${file.name}… Claude is reading the handwriting. This takes about a minute.` };
    plRedraw();
    try {
      const sample = await plSample();
      if (!sample) throw new Error("Reading scans needs Claude, and that isn't switched on in this copy of Content Factory yet.");
      const limits = await Promise.resolve(sample.limits?.()).catch(() => null);
      if (limits && !limits.images) throw new Error("Claude can't take pictures in this window, so the scan can't be read here.");
      let images;
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const r = await renderPdf(await pdfLib(), await fileBase64(file), { scale: 2, maxPages: 2, standardFontDataUrl: PDFJS.fonts });
        images = r.images.map(dataUrlBlob);
      } else if (file.type.startsWith('image/')) images = [file];
      else throw new Error('Pick a PDF scan or a photo of the page.');
      const r = await sample(scanInstructions({ courses: plCourses() }), { images, modelTier: 'complex', cache: false });
      const proposal = readScan(r.text, { courses: plCourses(), weekOf: P.date ?? todayIso() });
      const classFor = {};
      for (const c of proposal.cells) classFor[c.course] ??= guessClass(S.state.year, c.course);
      P.scan = { stage: 'review', proposal, classFor, keep: proposal.cells.map((c) => c.key) };
    } catch (e) {
      P.scan = { stage: 'error', message: e?.code === 'rate_limited' ? 'Claude is busy right now. Try again in a minute.' : e?.code === 'not_granted' ? 'Content Factory needs your OK to ask Claude. Try again and allow it.' : String(e?.message ?? e) };
    }
    plRedraw();
  }
  document.addEventListener('change', (e) => {
    if (!e.target.classList?.contains('pl-scanfile')) return;
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) plScan(f).catch(fail);
  });
  // A scan dropped anywhere on the Planner.
  document.addEventListener('dragover', (e) => { if (state.tab === 'planner' && e.dataTransfer?.types?.includes('Files') && e.target.closest?.('.planner')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (state.tab !== 'planner' || !f || !e.target.closest?.('.planner')) return;
    e.preventDefault();
    plScan(f).catch(fail);
  });
  // Typing a class name that says its course ("Physics – Period 4") picks that course.
  document.addEventListener('input', (e) => {
    const f = e.target.form;
    if (e.target.name !== 'name' || f?.dataset.form !== 'pl-class') return;
    const hit = ['chemistry', 'physics', 'geology'].find((c) => e.target.value.toLowerCase().includes(c));
    if (hit) f.elements.course.value = hit;
  });
  // A section change in the editor redraws the section list from that unit (the form keeps what was typed).
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'pl-unit' || !state.planner.editing) return;
    const P = state.planner;
    const fd = new FormData(e.target.form);
    const change = readEditor(fd, { lesson: P.editing, year: P.session.state.year });
    P.editing = { ...P.editing, ...change, section: change.section ? { ...change.section, code: null } : null };
    plRedraw();
  });
  // Resources dragged from the library list onto the card's resource area.
  document.addEventListener('dragstart', (e) => { const r = e.target.closest?.('[data-act="pl-res"]'); if (r) e.dataTransfer.setData('text/x-shull-resource', r.dataset.res); });
  document.addEventListener('dragover', (e) => { if (e.target.closest?.('[data-drop="resources"]')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const zone = e.target.closest?.('[data-drop="resources"]');
    const id = e.dataTransfer?.getData('text/x-shull-resource');
    if (!zone || !id) return;
    e.preventDefault();
    plannerAct('pl-res', { dataset: { res: id } }).catch(fail);
  });

  /* ---------- start ---------- */
  renderTabs();
  renderStatus();
  (async () => {
    const desktop = await Promise.resolve(window.claude?.use?.('desktop')).catch(() => null);
    state.desktop = desktop;
    if (!desktop?.fs) {
      state.installState = await desktop?.install?.state().catch(() => 'unavailable');
      // Away from the PC (a phone, or a browser): plan jobs here, and the PC builds them when it opens.
      const store = await openRemote();
      state.mode = store ? 'phone' : 'browser';
      if (store) {
        if (!PHONE_TABS.has(state.tab)) state.tab = 'create';
        $('#app').classList.add('phone');
        renderTabs();
        await loadPhone();
      }
      renderMain(); renderStatus();
      return;
    }
    desktop.app.dock.setIcon(drawIcon()).catch(() => {});
    desktop.window.setOptions({ width: 1320, height: 860, minWidth: 980, minHeight: 640 }).catch(() => {});
    await startDesktop();
  })().catch((e) => { $('#main').innerHTML = `<div class="notice">${icon('warn')}<span>${esc(String(e?.message ?? e))}</span></div>`; });
}
