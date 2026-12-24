/* Content Factory: the page. Logic lives in the modules in the folders beside this file (tested in Node);
 * this file draws the shell (tabs, sidebar, status bar, setup and Settings), handles the page-wide clicks and
 * forms, and wires it all to the Claude desktop app's `desktop` API (plan §4, §9; playbook C1). Each tab's
 * views live in src/views/ and are installed below, in the order they always ran. src/README.md has the map. */
import { APP, PARTS } from './core/name.mjs';
import { ICONS } from './core/icons.generated.mjs';
import { makeSys, urlMaker } from './core/host.mjs';
import { checkAll, ready, cloneWorkWork, findOutbox, findClaude, updateClaude, findWorkWork, pullWorkWork } from './core/setup.mjs';
import { loadCourses, courseList } from './core/workwork.mjs';
import { checkConnection, statusLine } from './core/connect.mjs';
import { loadSettings, saveSettings, saveReviews } from './core/settings.mjs';
import { codexCommandLine, claudeCommandLine, shellQuote, cleanModel, usualModel, FILES } from './run/runner.mjs';
import { hide, unhide, canHide } from './run/hidden.mjs';
import { standingNotes, addStanding, removeStanding, scopeStanding } from './create/standing.mjs';
import { fileState, writeFileRequest, replaceable, decide, canDecide, DECISIONS } from './review/review.mjs';
import { CF_VERSION } from './create/job.mjs';
import { BUILD } from './core/build-info.mjs';
import { readTemplateList, useTemplates, tickForm } from './content/templates.mjs';
import { loadGallery } from './create/gallery.mjs';
import { copyText, installRipple, providerTabs, modelSelect } from './core/ui.mjs';
import { HELPER_STEPS, HELPER_MODELS, helperModels, cleanAlias } from './content/catalog.mjs';
import { PICTURE_CAP, cleanCap, usageEstimate } from './run/pictures.mjs';
import { anyCodexPictures } from './content/templates.mjs';
import { loadLibrary, toggleCode, allCodes, typeLabel } from './create/pick.mjs';

import { install as installCreate } from './views/create.mjs';
import { install as installWholeUnit } from './views/wholeunit.mjs';
import { install as installQueue } from './views/queue.mjs';
import { install as installQueuePage } from './views/queuepage.mjs';
import { install as installReview } from './views/review.mjs';
import { install as installUnitmap } from './views/unitmap.mjs';
import { install as installLibrary } from './views/library.mjs';
import { install as installMaker } from './views/maker.mjs';
import { install as installGallery } from './views/gallery.mjs';
import { install as installRules } from './views/rules.mjs';
import { install as installPhone } from './views/phone.mjs';
import { install as installPlanner } from './views/planner.mjs';
import { install as installFiles } from './views/files.mjs';
import { install as installSearch } from './views/search.mjs';
import { install as installOpenCheck, emberLine } from './views/opencheck.mjs';
import { install as installLimits } from './views/limits.mjs';
import { install as installBoard } from './views/board.mjs';
import { install as installToday } from './views/today.mjs';
{
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, { size = 18, duo = false } = {}) =>
    `<svg class="i" viewBox="0 0 256 256" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">${ICONS[name][duo ? 'duotone' : 'regular']}</svg>`;
  // xterm.js, pinned to the versions in package.json (tests use those copies). Loaded from jsdelivr, which the
  // artifact allows for scripts; only its small stylesheet is published with the app.
  const XTERM = { js: 'https://cdn.jsdelivr.net/npm/@xterm/xterm@6.0.0/lib/xterm.mjs', fit: 'https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.11.0/lib/addon-fit.mjs' };
  const PDFJS = { js: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs', worker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs', fonts: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/standard_fonts/' };
  const COURSE_ICON = { chemistry: 'flask', physics: 'atom', geology: 'mountains' };

  /* Six places. A place with more than one screen has a second row with its screens; the ones File Butler draws
   * are in views/files.mjs. A screen's id is what app.show() takes and what `state.tab` holds. */
  const PLACES = [
    { id: 'today', label: 'Today', icon: 'sun', screens: [['today', 'Today']] },
    { id: 'plan', label: 'Plan', icon: 'calendar', screens: [['planner', 'Planner'], ['map', 'Unit map'], ['curriculum', 'Curriculum']] },
    { id: 'make', label: 'Make', icon: 'pulse', screens: [['create', 'New'], ['library', 'Revise'], ['queue', 'Queue']] },
    { id: 'review', label: 'Review', icon: 'review', screens: [['review', 'Review']] },
    { id: 'files', label: 'Files', icon: 'folder', screens: [['files', 'Library'], ['inbox', 'Inbox'], ['sync', 'Sync'], ['onehome', 'Move to SHULL Science'], ['filerules', 'Filing rules'], ['versions', 'Versions'], ['duplicates', 'Duplicates']] },
    { id: 'settings', label: 'Settings', icon: 'settings', screens: [['settings', 'General'], ['filesettings', 'Files and folders'], ['backup', 'Backup'], ['rules', 'Courses and names'], ['activity', 'Activity']] },
  ];
  const without = (...ids) => PLACES.map((p) => ({ ...p, screens: p.screens.filter(([id]) => !ids.includes(id)) }));
  // SHULL Science in Google Drive needs no backup of its own (ADR-0029), and is moved to once: until it is, the menu has
  // the way there, and it stays while that screen is open.
  const MOVING_PLACES = { true: without('backup'), false: PLACES }, HOME_PLACES = without('backup', 'onehome'), UNSURE_PLACES = without('onehome');
  // Away from the PC there are only these.
  const PHONE_PLACES = [
    { id: 'make', label: 'Create', icon: 'pulse', screens: [['create', 'Create']] },
    { id: 'plan', label: 'Planner', icon: 'calendar', screens: [['planner', 'Planner']] },
    { id: 'queue', label: 'Queue', icon: 'queue', screens: [['queue', 'Queue']] },
  ];

  /** Screens that are part of another one now, for a window that was closed on them. */
  const MOVED = { making: 'settings', onehome: 'sync' };
  const pref = (k, d) => { try { return JSON.parse(localStorage.getItem(`cf.${k}`)) ?? d; } catch { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(`cf.${k}`, JSON.stringify(v)); } catch { /* fine */ } };

  const state = {
    mode: 'opening', // opening | browser | phone | gate | setup | ready
    opened: false, // the start-up is over: whatever can open has opened
    desktop: null, sys: null, settings: {}, checks: null, pack: null, packError: null,
    permission: null, tab: pref('hasPlan', false) ? 'today' : MOVED[pref('tab')] ?? pref('tab', 'create'), sel: pref('sel', null),
    busy: {}, editing: null, folds: new Set(), installState: null,
    notes: pref('notes', {}), options: pref('options', {}), forms: {}, refs: {}, refError: null, promptEdit: null, device: 'this-computer',
    hiddenTypes: pref('hiddenTypes', []), revise: null, libFilter: { course: '', text: '' },
    library: null, codes: pref('codes', {}), split: pref('split', null),
    exam: pref('exam', 'unit'), examPicks: pref('examPicks', {}), examOpts: pref('examOpts', {}), examNotes: pref('examNotes', {}),
    ctl: null, usualModel: 'opus', viewJob: null, queueFilter: 'all', watchRuns: pref('watchRuns', false), generating: false,
    reviewCount: 0, fileKeys: new Map(), reviews: {}, reviewJob: pref('reviewJob', null), pdf: new Map(), reviewNote: {}, justFiled: new Set(),
    planner: { session: null, ready: false, unavailable: null, scan: null, view: pref('plView', 'week'), date: null, editing: null, imp: null, stab: 'classes', settingsOpen: false, pop: null, drop: null, dragId: null, density: pref('plDensity', 'semi'), undo: null, busy: false, conflict: null, mine: null, notice: null, yearError: null, editError: null, draft: {} },
    zoom: null, pageSize: pref('pageSize', 'side'),
    remote: { store: null, opening: null, catalog: null, requests: [], status: null, sending: false, error: null },
    gallery: null, variant: pref('variant', 'student'), template: pref('template', null), ownTemplate: pref('ownTemplate', null), images: new Map(), pages: null,
  };

  /** The page's shared context: the state, the helpers, and every part's functions (each view installs its own). */
  const app = { state };
  // From the views, looked up when called.
  const codesFor = (...a) => app.codesFor(...a);
  const createView = (...a) => app.createView(...a);
  const currentExams = (...a) => app.currentExams(...a);
  const currentJob = (...a) => app.currentJob(...a);
  const examKey = (...a) => app.examKey(...a);
  const examOptsFor = (...a) => app.examOptsFor(...a);
  const examPicksFor = (...a) => app.examPicksFor(...a);
  const forgetMapSignature = (...a) => app.forgetMapSignature(...a);
  const generate = (...a) => app.generate(...a);
  const generateExam = (...a) => app.generateExam(...a);
  const generateRevision = (...a) => app.generateRevision(...a);
  const isExam = (...a) => app.isExam(...a);
  const libraryRows = (...a) => app.libraryRows(...a);
  const libraryView = (...a) => app.libraryView(...a);
  const loadPhone = (...a) => app.loadPhone(...a);
  const loadPreviews = (...a) => app.loadPreviews(...a);
  const mapCell = (...a) => app.mapCell(...a);
  const mapView = (...a) => app.mapView(...a);
  const notesFor = (...a) => app.notesFor(...a);
  const notesKey = (...a) => app.notesKey(...a);
  const openRemote = (...a) => app.openRemote(...a);
  const pcOpen = (...a) => app.pcOpen(...a);
  const phoneAct = (...a) => app.phoneAct(...a);
  const phoneCreateView = (...a) => app.phoneCreateView(...a);
  const phoneInput = (...a) => app.phoneInput(...a);
  const phoneQueueView = (...a) => app.phoneQueueView(...a);
  const pickupRequests = (...a) => app.pickupRequests(...a);
  const plannerAct = (...a) => app.plannerAct(...a);
  const plannerSubmit = (...a) => app.plannerSubmit(...a);
  const plannerView = (...a) => app.plannerView(...a);
  const publishCatalog = (...a) => app.publishCatalog(...a);
  const queueView = (...a) => app.queueView(...a);
  const redrawRevise = (...a) => app.redrawRevise(...a);
  const refreshMap = (...a) => app.refreshMap(...a);
  const renderModal = (...a) => app.renderModal(...a);
  const renderPreview = (...a) => app.renderPreview(...a);
  const renderQueueParts = (...a) => app.renderQueueParts(...a);
  const renderReviewParts = (...a) => app.renderReviewParts(...a);
  const rerenderReview = (...a) => app.rerenderReview(...a);
  const pushStatus = (...a) => app.pushStatus(...a);
  const reviseFromJob = (...a) => app.reviseFromJob(...a);
  const rulesView = (...a) => app.rulesView(...a);
  const setExamOpt = (...a) => app.setExamOpt(...a);
  const showPages = (...a) => app.showPages(...a);
  const startControl = (...a) => app.startControl(...a);
  const when = (...a) => app.when(...a);
  const zoomAct = (...a) => app.zoomAct(...a);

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

  /** The app's icon: the logo (packages/design-system/logo.png), as the picture data the host wants. */
  async function appIcon(px = 256) {
    const img = new Image();
    img.src = 'logo.png';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, px, px);
    return c.toDataURL('image/png');
  }
  $('#find-open').innerHTML = `${icon('search', { size: 16 })}<span>Search everything</span><span class="kbd">Ctrl K</span>`;

  /* ---------- tabs ---------- */
  const places = () => (state.mode === 'phone' ? PHONE_PLACES : state.tab === 'onehome' || (state.home && !state.home.oneHome) ? MOVING_PLACES[!!state.home?.oneHome] : state.home ? HOME_PLACES : UNSURE_PLACES);
  const placeOf = (screen) => places().find((p) => p.screens.some(([id]) => id === screen)) ?? places()[0];
  /** What waits on a screen: a number, or "!" for a question that holds up a job. */
  const waits = (screen) => (screen === 'queue' ? (state.asking ? '!' : 0) : { review: state.reviewCount, inbox: state.inboxCount, duplicates: state.duplicateCount }[screen] ?? 0);
  const count = (n) => (n === '!' ? '<b class="tabcount ask" aria-label="Waiting for your answer">!</b>' : n ? `<b class="tabcount" aria-label="${n} waiting">${n}</b>` : '');
  function renderTabs() {
    const here = placeOf(state.tab), nav = $('#tabs');
    // Until this computer is set up, only the files have more than one screen that works.
    const inside = here.screens.length > 1 && (state.mode === 'ready' || (state.mode === 'setup' && here.id === 'files'));
    const had = nav.contains(document.activeElement) ? document.activeElement.dataset : null;
    nav.innerHTML = places().map((p) => {
      // Duplicates can wait: they count on their own screen, not on the place. An open place's screens carry the counts.
      const on = p === here, n = on && inside ? 0 : p.screens.filter(([id]) => id !== 'duplicates').map(([id]) => waits(id)).find(Boolean);
      const button = `<button type="button" class="tab press fx-lit" data-place="${p.id}" ${on ? `aria-current="${inside ? 'true' : 'page'}"` : ''}><img class="place-icon" alt="" width="26" height="26" src="fenix/${p.id}.webp"><span>${p.label}</span>${count(n)}</button>`;
      return on && inside ? `${button}<div class="screens" role="group" aria-label="${p.label}">${p.screens.map(([id, label]) => `<button type="button" class="screen press fx-lit" data-screen="${id}" ${id === state.tab ? 'aria-current="page"' : ''}>${id === 'queue' ? '<img class="place-icon" width="20" height="20" src="fenix/queue.webp" alt="">' : ''}<span>${label}</span>${count(waits(id))}</button>`).join('')}</div>` : button;
    }).join('');
    $('#find-open').hidden = state.mode !== 'ready';
    if (had) $(had.place ? `.tab[data-place="${had.place}"]` : `.screen[data-screen="${had.screen}"]`)?.focus({ preventScroll: true });
  }
  /** The screens that show what is saved already. */
  const USES_LIBRARY = new Set(['create', 'library', 'map', 'planner', 'queue']);
  /** The menu for a screen that is there already. Its place opens there again next time. */
  function showing(screen) {
    state.tab = screen;
    keep('tab', screen);
    keep('last', { ...pref('last', {}), [placeOf(screen).id]: screen });
    renderTabs();
    if (USES_LIBRARY.has(screen)) refreshLibrary();
  }
  function show(screen) {
    showing(screen);
    renderMain();
    $('#main').scrollTop = 0;
  }
  $('#tabs').addEventListener('click', (e) => {
    const screen = e.target.closest('.screen');
    if (screen) { show(screen.dataset.screen); return; }
    const p = places().find((x) => x.id === e.target.closest('.tab')?.dataset.place);
    if (!p) return;
    const last = pref('last', {})[p.id];
    show(p.screens.some(([id]) => id === last) ? last : p.screens[0][0]);
  });

  /* ---------- status line ---------- */
  /** What stops a day's work on this computer, in plain words, with the screen that has the way to fix it. */
  const filesNow = (c) => app.filesStatus() ?? (state.connection ? statusLine(state.connection) : c.outbox?.ok ? null : { tone: 'warn', text: 'No folder for finished documents yet' });
  function troubles() {
    const c = state.checks, list = [];
    if (state.packError) list.push(["The course files couldn't be read", 'settings']);
    else if (!c.workwork?.ok) list.push(["Ember isn't set up", 'settings']);
    if (state.settings.provider === 'codex' ? !c.codex?.ok : !c.claude?.ok) list.push([state.settings.provider === 'codex' ? 'Codex needs its sign-in checked' : "Claude Code wasn't found", 'settings']);
    const files = filesNow(c);
    if (files?.tone === 'warn') list.push([files.text, files.screen ?? 'settings']);
    return list;
  }
  function renderStatus() {
    const c = state.checks, facts = [];
    let line;
    if (state.mode === 'browser') line = '<span><i class="dot"></i>Runs as a desktop app</span>';
    else if (state.mode === 'phone') {
      const st = state.remote.status, cat = state.remote.catalog;
      line = `<span><i class="dot ${pcOpen(st) ? 'ok' : ''}"></i>${st ? `${esc(st.device ?? 'Your PC')}: ${pcOpen(st) ? 'open now' : `last open ${esc(when(st.seenAt))}`}` : 'Your PC: not seen yet'}</span>`;
      if (cat?.commit) facts.push(`<span>Ember ${esc(String(cat.commit).slice(0, 7))}</span>`);
    } else if (!c) line = '<span><i class="dot"></i>Checking this computer…</span>';
    else {
      const bad = troubles(), files = filesNow(c);
      line = bad.length ? `<button type="button" class="statusline press" data-act="status" data-screen-id="${bad[0][1]}"><i class="dot warn"></i>${bad.map(([t]) => esc(t)).join(' · ')}</button>` : `<span><i class="dot ${files?.tone ?? 'ok'}"></i>${esc((state.connection?.connected && !app.filesStatus() ? null : files?.text) ?? 'Everything is working')}</span>`;
      if (!bad.length && files?.screen) line = `<button type="button" class="statusline press" data-act="status" data-screen-id="${files.screen}">${line.slice(6, -7)}</button>`;
    }
    if (state.pack) facts.push(`<span title="${esc(state.pack.origin.dir)}">Ember ${esc(state.pack.commit.slice(0, 7))}${state.pack.origin.localChanges ? ' + local changes' : ''}</span>`);
    // The published version (stamped at publish; none in the repository or the tests).
    if (BUILD) facts.push(`<span title="${APP} ${esc(BUILD.version)}, published ${esc(new Date(BUILD.publishedAt).toLocaleString())}">Version ${esc(String(BUILD.commit).slice(0, 7))}</span>`);
    $('#status').innerHTML = `${line}${facts.length ? `<span class="facts">${facts.join('')}</span>` : ''}`;
  }

  /* ---------- main ---------- */
  /** Draw the screen again while the window is still opening, keeping what was typed in its forms meanwhile. */
  function refreshMain() {
    const typed = [...$('#main').querySelectorAll('form[data-form]')].map((f) => [f.dataset.form, [...f.elements].filter((x) => x.name && x.type !== 'checkbox' && x.type !== 'radio').map((x) => [x.name, x.value, x === document.activeElement])]);
    renderMain();
    for (const [form, fields] of typed) {
      const f = $('#main').querySelector(`form[data-form="${form}"]`);
      if (f) for (const [name, value, focused] of fields) { const x = f.elements[name]; if (!x || !('value' in x)) continue; x.value = value; if (focused) x.focus({ preventScroll: true }); }
    }
  }
  function renderMain() {
    const creating = state.tab === 'create' || (state.tab === 'library' && state.revise);
    document.documentElement.dataset.creator = creating && ['ready', 'phone'].includes(state.mode)
      ? (state.settings.provider === 'codex' ? 'codex' : 'claude') : '';
    const m = $('#main');
    // The files are there whether or not WorkWork and the rest are set up.
    if (app.showFiles(['ready', 'setup'].includes(state.mode) ? state.tab : null)) return;
    if (state.mode === 'opening') { m.innerHTML = '<p class="loading">Opening ' + APP + '…</p>'; return; }
    // The Planner opens anywhere, a plain browser included (plan §10): it needs no desktop access.
    if (state.tab === 'planner') { m.innerHTML = plannerView(); return; }
    if (state.mode === 'phone') { m.innerHTML = state.tab === 'queue' ? phoneQueueView() : phoneCreateView(); return; }
    if (state.mode === 'browser') { m.innerHTML = browserView(); return; }
    if (state.mode === 'gate') { m.innerHTML = gateView(); return; }
    if (state.tab === 'sync') { app.openSync(); return; }
    if (state.mode === 'setup') { m.innerHTML = setupView(); return; }
    if (state.tab === 'settings') { m.innerHTML = settingsView(); return; }
    if (state.tab === 'rules') { m.innerHTML = rulesView(); return; }
    if (state.tab === 'create') { m.innerHTML = createView(); return; }
    if (state.tab === 'queue') { m.innerHTML = queueView(); renderQueueParts(); return; }
    if (state.tab === 'review') { app.drawReview(); return; }
    if (state.tab === 'library') { m.innerHTML = libraryView(); return; }
    if (state.tab === 'today') { m.innerHTML = app.todayView(); return; }
    if (state.tab === 'map') { m.innerHTML = mapView(); return; }
    if (state.tab === 'curriculum') { m.innerHTML = app.boardView(); app.mountBoard(); }
  }

  function browserView() {
    const can = state.installState === 'available', inst = state.installState === 'installed';
    return `<div class="card gate"><h2>${APP} runs as a desktop app</h2>
      <p>It works with files and programs on your computer (Claude Code, your rules and templates, the folder your finished documents wait in), so it opens in its own window from the Claude desktop app.</p>
      ${can ? `<button type="button" class="btn primary press" data-act="install">${icon('download')}Install as app</button>`
        : inst && state.desktop?.install?.open ? `<button type="button" class="btn primary press" data-act="open-app">Open the app</button>`
        : '<p style="margin:0">Open this page in the Claude desktop app and choose <strong>Install as app</strong> from its menu.</p>'}</div>`;
  }

  function gateView() {
    const p = state.permission;
    return `<div class="card gate"><h2>${APP} needs access to this computer</h2>
      <p>To find Claude Code, read your rules and templates and save finished documents, it needs full access to files and programs. It never deletes or replaces your files; anything it would change is shown first.</p>
      ${p === 'denied' ? `<p>Access was turned off for this app.</p><button type="button" class="btn primary press" data-act="manage">Open permissions</button>`
        : p === 'unavailable' ? '<p>Access isn\'t available in this window right now. If Claude is still signing in, wait a moment and reopen the app.</p><button type="button" class="btn press" data-act="recheck-perm">Try again</button>'
        : `<button type="button" class="btn primary press" data-act="allow">Allow access and check this computer</button>`}</div>`;
  }

  const ROWS = [
    ['claude', 'Claude Code', 'Default document creator.'],
    ['codex', 'Codex CLI', 'Optional creator using ChatGPT sign-in.'],
    ['workwork', 'Ember', 'The rules, templates and curriculum. Read live, never copied.'],
    ['outbox', 'Outbox', 'Where finished documents wait until you save them.'],
    ['fileButler', 'Nest', 'Saves what is made here into SHULL Science.'],
    ['git', 'Git', 'Gets Ember and keeps it current.'],
    ['python', 'Python 3', "Runs Ember's document builders."],
    ['libreoffice', 'LibreOffice', 'Makes PDFs and page previews.'],
  ];
  const NEEDED = new Set(['claude', 'workwork', 'outbox']);

  /** Connect File Butler: each step, what was found, and what to do (playbook C10). */
  function connectView() {
    const cn = state.connection, other = app.foldersDiffer();
    if (!state.checks) return '';
    if (other) return `<section class="connect" aria-label="Connect Nest"><h2>Nest looks in another folder</h2>
      <p class="det">${[other.outbox && 'It collects finished documents from a different folder than the one this window puts them in.', other.rules && 'It reads the course rules from another copy of Ember.'].filter(Boolean).join(' ')}</p>
      <button type="button" class="btn primary press" data-act="same-folders">Use the same folders</button></section>`;
    if (cn?.connected || app.filesEngine().status().state === 'ready') return ''; // its row in the list says so
    if (!cn) return `<section class="connect"><h2>Connect Nest</h2><p class="det">Couldn't read Nest's side just now. Choose Check again.</p></section>`;
    const items = cn.steps.map((s) => `<li class="cstep ${s.state}" data-step="${s.id}"><span class="st">${s.state === 'ok' ? icon('check', { size: 14 }) : s.state === 'bad' ? icon('warn', { size: 14 }) : icon('info', { size: 14 })}</span>
      <div><div class="name">${esc(s.label)}</div><div class="det">${esc(s.detail)}</div>${s.fix ? `<div class="fix">${esc(s.fix)}</div>` : ''}</div></li>`).join('');
    return `<section class="connect" aria-label="Connect Nest"><h2>Connect Nest</h2>
      <p class="det">${esc(cn.headline)}</p>
      <ol class="csteps">${items}</ol></section>`;
  }

  const onOff = (act, name, on) => `<div class="seg" role="group" aria-label="${name}">${[['on', 'On'], ['off', 'Off']].map(([v, l]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${(v === 'on') === on}">${l}</button>`).join('')}</div>`;
  const setRow = (name, det, control = '', more = '') => `<div class="jobrow"${more}><div><div class="name">${name}</div><div class="det">${det}</div></div>${control}</div>`;
  /** A part that is seldom needed: closed until it is opened, and it stays open while the screen is drawn again. */
  const fold = (id, title, hint, inside) => `<details class="fold" data-fold="${id}" ${state.folds.has(id) ? 'open' : ''}><summary><span class="name">${title}</span><span class="det">${hint}</span>${icon('caret', { size: 16 })}</summary><div class="foldin">${inside}</div></details>`;

  /** Settings, on one screen: how this computer is, how documents are made, and what happens while you work. */
  function settingsView() {
    const on = state.settings.autoFinish !== false, outbox = state.checks?.outbox?.dir;
    return `<h1 class="page-title">Settings</h1>
      ${computerView()}
      ${connectView()}
      <section class="jobset" aria-labelledby="set-make"><h2 id="set-make">Making documents</h2>
        ${setRow('Document creator', 'Makes every new document. Jobs already in the queue keep theirs.', providerTabs(state.settings.provider))}
        ${setRow('Claude model for new jobs', 'A new version is used as soon as Claude Code has it. The last one you pick, here or beside Generate, stays picked.', modelSelect(app.pickedModel('claude'), { label: 'Claude model for new jobs' }))}
        ${setRow('Codex model for new jobs', 'Leave it blank for the one Codex is set to. To name another, use its exact ID from /model.', `<input data-codex-model aria-label="Codex model" placeholder="Codex default" value="${esc(cleanModel(state.settings.codexModel))}">`)}
        ${picturesSettingsView()}
        ${helperModelsView()}
      </section>
      <section class="jobset" aria-labelledby="set-work"><h2 id="set-work">While you work</h2>
        ${setRow('Finish jobs by themselves', on ? 'A finished job closes by itself and its files are checked. Press Finished only if one gets stuck.' : 'You press Finished when the creator says the job is done.', onOff('auto-finish', 'Finish jobs by themselves', on))}
        ${setRow('Windows alerts', 'When a job is ready to review, needs you, or stopped to ask a question.', onOff('alerts', 'Windows alerts', state.settings.alerts !== false))}
        ${setRow('Jobs from your phone', state.remote.store ? 'On. Open ' + APP + ' in the Claude app on your phone, and what you send there is made on this computer.' : esc(state.remote.error ?? 'Off on this computer: the shared storage could not be reached.'), '', ' data-row="phone"')}
        ${fold('trust', 'Claude Code asks about every job folder', 'How to stop it', `<p class="det">Trust the outbox once and every job folder inside it is covered. In a terminal, run <span class="mono">claude</span> in ${outbox ? `<span class="mono">${esc(outbox)}</span>` : 'the outbox folder'}, answer Yes when it asks whether you trust the folder, then type <span class="mono">/exit</span>.</p>`)}
      </section>`;
  }

  /** Pictures by Codex (SHULL-CHG-0188, 0190): the most pictures one job may ask Codex for. Shown once WorkWork allows it. */
  function picturesSettingsView() {
    if (!anyCodexPictures()) return '';
    const cap = cleanCap(state.settings.pictureCap);
    const use = usageEstimate(cap);
    const opts = Array.from({ length: PICTURE_CAP.max - PICTURE_CAP.min + 1 }, (_, i) => i + PICTURE_CAP.min).map((n) => `<option value="${n}"${n === cap ? ' selected' : ''}>${n}</option>`).join('');
    return `<div class="jobrow"><div><div class="name">Pictures by Codex, at most per document</div>
        <div class="det">When you pick "Codex makes them". ${cap} is about ${use.fiveHour}% of your 5-hour limit and ${use.weekly}% of your weekly one, estimated from the December 14 test. Windows only.</div></div>
        <label class="opt"><span class="sr-only">Pictures per document</span><select data-picture-cap aria-label="Pictures by Codex, at most per document">${opts}</select></label></div>`;
  }

  /**
   * The model each WorkWork helper runs with (catalog HELPER_STEPS). Each shows Content Factory's recommendation;
   * "Use recommended" puts them all back. Models are named by alias, so a new Opus or Sonnet is used without a change.
   */
  function helperModelsView() {
    const picks = helperModels(state.settings.stepModels);
    const changed = HELPER_STEPS.some((st) => picks[st.role] !== st.recommended);
    const label = (id) => (HELPER_MODELS.find((m) => m.id === id) ?? { label: id }).label;
    const rows = HELPER_STEPS.map((st) => {
      const cur = picks[st.role];
      const list = HELPER_MODELS.some((m) => m.id === cur) ? HELPER_MODELS : [...HELPER_MODELS, { id: cur, label: cur }];
      const opts = list.map((m) => `<option value="${esc(m.id)}"${m.id === cur ? ' selected' : ''}>${esc(m.label)}${m.id === st.recommended ? ' (recommended)' : ''}</option>`).join('');
      return `<div class="jobrow"><div><div class="name">${esc(st.label)}</div><div class="det">${esc(st.does)}. Recommended: ${esc(label(st.recommended))}.</div></div>
        <label class="modelpick"><span>Model</span><select data-step-model="${esc(st.role)}" aria-label="${esc(`Claude model for the ${st.label}`)}">${opts}</select></label></div>`;
    }).join('');
    return fold('helpers', 'Claude model for each helper', changed ? 'Changed by you' : 'As recommended', `${setRow('The helpers a job starts', 'The model above runs the job, and these do its parts. A newer Opus, Sonnet or Haiku is used as soon as Claude Code has it.', `<button type="button" class="btn press" data-act="step-models-reset" ${changed ? '' : 'disabled'}>Use recommended</button>`)}
      ${rows}`);
  }

  /** What this computer has, a row each: all of it, or the ones `want` picks. */
  function checkRows(want = () => true) {
    const c = state.checks;
    return ROWS.filter(([k]) => want(k)).map(([k, name, why]) => {
      const r = c?.[k];
      const cls = !r ? 'wait' : r.ok ? 'ok' : NEEDED.has(k) ? 'bad' : 'soft';
      const joined = k === 'fileButler' && r?.ok && (app.filesEngine().status().state === 'ready' || state.connection?.connected);
      const det = r?.ok ? [r.detail, r.note, joined && 'connected'].filter(Boolean).join(' · ') : (r?.problem ?? why);
      const acts = [];
      if (k === 'claude') acts.push(`<button type="button" class="btn press" data-edit="claude">Choose where claude is…</button>`);
      if (k === 'workwork') {
        if (r && !r.ok && r.canClone && c.git?.ok) acts.push(`<button type="button" class="btn primary press${state.busy.clone ? ' busy' : ''}" data-act="clone" ${state.busy.clone ? 'disabled' : ''}>Get Ember</button>`);
        if (r?.ok && r.canPull) acts.push(`<button type="button" class="btn press${state.busy.pull ? ' busy' : ''}" data-act="pull" ${state.busy.pull ? 'disabled' : ''}>${icon('refresh', { size: 16 })}Update</button>`);
        acts.push(`<button type="button" class="btn press" data-edit="workwork">Use another folder…</button>`);
      }
      if (k === 'outbox' && r && !r.ok) acts.push(`<button type="button" class="btn primary press" data-act="outbox">Make the outbox</button>`);
      const put = k === 'fileButler' && r && app.updateButton();
      if (put) { const on = app.filesEngine().status().state === 'updating'; acts.push(`<button type="button" class="btn primary press${on ? ' busy' : ''}" data-act="files-update" ${on ? 'disabled' : ''}>${put}</button>`); }
      const editing = state.editing === k;
      const value = k === 'workwork' ? (state.settings.workwork ?? r?.dir ?? '') : (state.settings.claude ?? '');
      return `<li class="check ${cls}" data-row="${k}">
        <span class="st">${!r ? '' : r.ok ? icon('check', { size: 16 }) : icon(NEEDED.has(k) ? 'warn' : 'info', { size: 16 })}</span>
        <div><div class="name">${esc(name)}${NEEDED.has(k) ? '' : ' <span class="det">(advised)</span>'}</div>
          <div class="det ${r?.ok && (k === 'workwork' || k === 'outbox') ? 'mono' : ''}">${esc(det)}</div>
          ${r && !r.ok && r.fix ? `<div class="fix">${esc(r.fix)}</div>` : ''}
          ${k === 'workwork' && !r?.ok && r?.canClone && c?.git?.ok ? `<div class="fix">Get Ember puts it in <span class="mono">${esc(r.dir)}</span>.</div>` : ''}</div>
        <div class="acts">${acts.join('')}</div>
        ${editing ? `<form data-form="${k}"><input id="path-${k}" value="${esc(value)}" placeholder="${k === 'claude' ? 'C:\\Users\\…\\.local\\bin\\claude.exe' : 'C:\\Users\\…\\Documents\\Shull\\WorkWork'}" aria-label="${esc(name)} location" autocomplete="off" spellcheck="false"><button class="btn primary press" type="submit">Use it</button><button class="btn press" type="button" data-act="cancel-edit">Cancel</button></form>` : ''}
      </li>`;
    }).join('');
  }

  /** Does anything here need a hand? Only then is it on the screen; the rest is a line that opens. */
  function computerView() {
    const c = state.checks;
    const optional = state.settings.provider === 'codex' ? 'claude' : 'codex';
    const wrong = (k) => !!c && !c[k]?.ok && k !== optional;
    const n = ROWS.filter(([k]) => wrong(k)).length, fine = ROWS.length - n;
    const again = `<button type="button" class="btn press${state.busy.check ? ' busy' : ''}" data-act="check" ${state.busy.check ? 'disabled' : ''}>${icon('refresh', { size: 16 })}Check again</button>`;
    const tone = !c ? 'busy' : n ? 'look' : 'ok';
    return `<section class="jobset thispc" aria-label="This computer">
      <div class="synchead"><div class="synctop" data-tone="${tone}"><span class="syncmark">${icon(tone === 'ok' ? 'check' : tone === 'look' ? 'warn' : 'refresh', { size: 26 })}</span><div><h2>${!c ? 'Checking this computer' : n ? `${n === 1 ? 'One thing' : `${n} things`} on this computer need${n === 1 ? 's' : ''} a look` : 'This computer is ready'}</h2>
        <p>${!c ? 'A moment.' : n ? 'The rest is in place.' : APP + ' found everything it needs.'}</p></div></div>${again}</div>
      ${n ? `<ul class="checks">${checkRows(wrong)}</ul>` : ''}
      ${c && fine ? fold('pc', 'Programs and folders', c[optional]?.ok ? `${fine} in place` : `${fine - 1} in place, ${optional === 'codex' ? 'Codex' : 'Claude Code'} not set up`, `<ul class="checks">${checkRows((k) => !wrong(k))}</ul>`) : ''}
      ${fold('names', 'What the names mean', PARTS.map((p) => p.name).join(', ').replace(/, (?=[^,]*$)/, ' and '), PARTS.map((p) => setRow(p.name, p.does)).join(''))}
    </section>`;
  }

  /** The first start on a computer: every check, and the way on once the needed ones are there. */
  function setupView() {
    const c = state.checks, done = ready(c);
    return `<h1 class="page-title">Set up ${APP}</h1>
      <p class="lede">A one-time check of this computer. Each item says what it is for, and what to do if it is missing.</p>
      <ul class="checks">${checkRows()}</ul>
      ${connectView()}
      <div class="setup-foot"><button type="button" class="btn press${state.busy.check ? ' busy' : ''}" data-act="check" ${state.busy.check ? 'disabled' : ''}>${icon('refresh', { size: 16 })}Check again</button>
        ${done ? `<button type="button" class="btn primary press" data-act="finish">Open ${APP}</button>` : ''}
        ${!done && c ? '<span class="det">Claude Code, Ember and the outbox are needed to continue.</span>' : ''}</div>`;
  }

  function currentUnit() {
    const list = courseList(state.pack);
    let course = list.find((c) => c.slug === state.sel?.course);
    let unit = course?.units.find((u) => u.number === state.sel?.unit);
    if (!unit) { course = list[0]; unit = course?.units.find((u) => u.number >= 1) ?? course?.units[0]; }
    return { course, unit };
  }

  /** Why there's no course tree yet, in plain words. Never blank. */
  /** In place of the courses: what is still going on, or why they can't be read. */
  function noPack() {
    const reading = !state.packError && (state.checks ? ready(state.checks) : state.busy.check);
    return `<div class="notice">${icon(reading ? 'info' : 'warn')}<span>${reading ? '' : "<strong>The course tree couldn't be read.</strong> "}${esc(whyNoPack())}</span></div>`;
  }
  function whyNoPack() {
    if (state.packError) return state.packError;
    const c = state.checks;
    if (!c) return state.busy.check ? 'Still checking Claude Code, Git and Ember. This usually takes a few seconds.' : "The startup checks haven't run. Open Settings and choose Check again.";
    if (!ready(c)) {
      const probs = ['claude', 'workwork', 'outbox'].filter((k) => !c[k]?.ok).map((k) => c[k]?.problem).filter(Boolean);
      return probs.length ? probs.join(' ') : 'A startup check failed. Open Settings to see which.';
    }
    return 'Reading the course files from Ember…';
  }

  /* ---------- the page's parts (src/views): each installs its functions on `app` ---------- */
  Object.assign(app, { $, COURSE_ICON, PDFJS, XTERM, appIcon, currentUnit, esc, icon, keep, readCourses, renderMain, renderStatus, renderTabs, show, showing, places, state, toast, noPack });
  installMaker(app);
  installCreate(app);
  installWholeUnit(app);

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.closest('.planner')) return; // the Planner reads its forms on save
    if (state.mode === 'phone') { phoneInput(t); return; }
    if (app.makerInput(t)) return;
    if (t.dataset.reviewNote !== undefined) { state.reviewNote[t.dataset.reviewNote] = t.value; return; }
    if (t.dataset.maptype !== undefined) { const set = new Set(state.hiddenTypes); t.checked ? set.delete(t.dataset.maptype) : set.add(t.dataset.maptype); state.hiddenTypes = [...set]; keep('hiddenTypes', state.hiddenTypes); forgetMapSignature(); refreshMap(); return; }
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
      state.forms = tickForm(state.forms, t.dataset.form, t.checked);
      document.querySelectorAll('input[data-form]').forEach((x) => { x.checked = !!state.forms[x.dataset.form]; });
      renderPreview();
    }
  });
  installQueue(app);
  installQueuePage(app);

  installReview(app);

  installUnitmap(app);

  installLibrary(app);

  installGallery(app);

  installRules(app);

  installBoard(app);

  installFiles(app);
  installSearch(app);
  installOpenCheck(app);
  installLimits(app);

  /* ---------- actions ---------- */
  const busy = async (key, fn) => {
    const draw = key === 'check' ? refreshMain : renderMain; // the checks run while the window opens
    state.busy[key] = true; draw();
    try { return await fn(); } finally { state.busy[key] = false; draw(); }
  };
  const fail = (e) => toast(String(e?.message ?? e).replace(/^E[A-Z]+:\s*/, ''), { tone: 'bad', action: state.genError ? { label: 'Try again', act: state.genError.act } : null });
  Object.assign(app, { fail, refreshLibrary, pullWork, workStill, freshWorkWork });

  /* ---------- WorkWork, kept up to date ---------- */
  let pulling = Promise.resolve();
  /** Bring the WorkWork folder up to date with GitHub: one after the other, for git can't do two things in one folder
   * at once, and never under a job that runs on it. */
  function pull({ keep = false } = {}) {
    const next = () => (state.ctl?.busy ? { ok: false, busy: true, problem: 'A job is using Ember now. Bring it up to date once the job ends.' }
      : pullWorkWork(state.sys, state.checks.workwork.dir, { keep }));
    return (pulling = pulling.then(next).catch((e) => ({ ok: false, why: `${String(e?.message ?? e)}.`, problem: `Ember couldn't be brought up to date: ${String(e?.message ?? e)}` })));
  }
  /** The same, and the Sync screen has a line about what came of it: with the button for it when it needs a hand. */
  async function pullWork() {
    const had = state.pack?.commit, r = await pull();
    if (!r.busy) sayWork(emberLine(r, had));
    return r;
  }
  /** Nothing is being changed in that folder any more, and Claude Code has had two minutes for its own update. A job starts only then. */
  async function workStill() {
    await Promise.race([updating, new Promise((r) => setTimeout(r, 120000))]);
    for (let p; p !== pulling;) { p = pulling; await p; }
  }

  let updating = Promise.resolve();
  /** When the window opens: Claude Code itself, so that the newest model it has is the newest there is. */
  async function freshClaude() {
    const say = (line) => { state.claudeCode = line; app.drawCheck(); };
    const had = state.checks.claude, r = await updateClaude(state.sys, had, () => say({ state: 'wait', text: 'Checking Claude Code…' })).catch(() => null);
    if (r) { state.checks.claude = r.claude; renderStatus(); if (state.tab === 'settings') refreshMain(); }
    say(!r ? null
      : !r.claude.ok ? { state: 'bad', text: 'Claude Code doesn’t answer after its update', more: r.claude.fix }
        : r.how === 'updated' ? { state: 'ok', text: `Claude Code was updated to ${r.claude.version}` }
          : r.how === 'current' ? { state: 'ok', text: 'Claude Code is up to date' }
            : { state: 'note', text: 'Claude Code couldn’t look for a new version', more: `Version ${had.version} on this PC is used.` });
  }

  /** What the check at the start says about WorkWork (views/opencheck.mjs), or nothing. */
  function sayWork(line) { state.work = line; app.drawCheck(); }

  /** When the window opens: what GitHub has comes in behind the copy on this computer, which can be used meanwhile.
   * `keep`: files changed on this computer that are in its way are kept beside it, at the press of the button for that. */
  async function freshWorkWork({ keep = false } = {}) {
    if (!state.checks.workwork.canPull) { sayWork(null); return; }
    sayWork({ state: 'wait', text: keep ? 'Bringing Ember up to date…' : 'Checking Ember…' });
    const had = state.pack?.commit;
    const r = await pull({ keep });
    if (r.ok && r.commit !== had) await readWorkWork();
    sayWork(emberLine(r, had));
    if (!r.ok && !r.busy && !app.checkIsUp() && state.tab !== 'sync') toast(r.problem);
  }

  async function runChecks({ opening = false } = {}) {
    await busy('check', async () => {
      state.checks = await checkAll(state.sys, state.settings);
      // File Butler's side: read from the files it writes; can't throw or hang the checks.
      state.connection = await Promise.race([
        checkConnection(state.sys, state.checks),
        new Promise((res) => setTimeout(() => res(null), 15000)),
      ]).catch(() => null);
    });
    renderStatus();
    app.lookForFiles();
    if (opening && state.checks.claude.ok) updating = freshClaude();
    if (ready(state.checks)) await readCourses({ opening });
    app.lookAtLimits();
  }

  /** The first start of the queue, or the end of a start-up that found no use for one: Generate waits for it. */
  let begun = () => {};
  const started = new Promise((r) => { begun = r; });
  app.whenStarted = () => started;
  // Until then, Queue and Review say they are reading; after it, why there is nothing to show.
  started.then(() => { state.opened = true; if (!state.ctl && ['queue', 'review'].includes(state.tab)) renderMain(); });

  async function readCourses({ opening = false } = {}) {
    await readWorkWork();
    const fresh = opening ? freshWorkWork() : null;
    await startControl();
    begun();
    await refreshLibrary();
    await fresh;
    publishCatalog();
    pickupRequests();
  }

  /** Read the courses, the templates and their previews from the WorkWork folder, and show them. */
  async function readWorkWork() {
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
      state.packError = `Ember's curriculum couldn't be read: ${String(e?.message ?? e)}`;
    } finally {
      u.release();
    }
    renderStatus(); refreshMain();
    state.gallery = await loadGallery(state.sys, dir).catch((e) => ({ problem: `The template previews couldn't be read: ${String(e?.message ?? e)}`, families: [], unpreviewed: [] }));
    refreshMain();
    loadPreviews();
  }

  /** File Butler's list of what is saved, read again: on opening a screen that shows it, when File Butler says it
   * saved something, and every few seconds while such a screen is open. */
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
  setInterval(() => { if (!document.hidden && (state.tab === 'library' || state.tab === 'map')) refreshLibrary(); }, 5000);

  async function startDesktop() {
    const desktop = state.desktop;
    const platform = await desktop.os.platform();
    state.permission = await desktop.permissions.state('full-access').catch(() => 'unavailable');
    if (state.permission !== 'granted') { state.mode = 'gate'; renderMain(); renderStatus(); return; }
    const home = await desktop.os.homedir();
    state.device = String(await desktop.os.hostname().catch(() => 'this-computer')).replace(/[^\w .-]/g, '').slice(0, 63) || 'this-computer';
    state.sys = makeSys(desktop, { platform, home });
    state.settings = await loadSettings(state.sys);
    state.usualModel = await usualModel(state.sys);
    state.mode = state.settings.setupDone ? 'ready' : 'setup';
    state.work = { state: 'wait', text: 'Checking Ember…' };
    app.updateFiles();
    renderMain();
    if (state.mode === 'ready') app.openCheck().catch(fail);
    try {
      await runChecks({ opening: true });
    } catch (e) {
      state.packError = `Startup stopped: ${String(e?.message ?? e)}`;
      renderMain(); renderStatus();
      return;
    } finally {
      begun();
      if (state.work?.state === 'wait') sayWork(null);
    }
    if (state.settings.setupDone && !ready(state.checks)) { state.mode = 'setup'; renderMain(); }
  }

  async function save(patch) {
    state.settings = { ...state.settings, ...patch };
    await saveSettings(state.sys, state.settings).catch(fail);
  }

  /** Which filed jobs are off the lists. A failed save throws, so the page never says it worked when it didn't. */
  async function savePatch(patch) {
    const next = { ...state.settings, ...patch };
    await saveSettings(state.sys, next);
    state.settings = next;
  }

  // The most pictures Codex makes for one deck (Settings, run/pictures.mjs).
  document.addEventListener('change', (e) => {
    const s = e.target.closest?.('select[data-picture-cap]');
    if (!s) return;
    s.blur();
    save({ pictureCap: cleanCap(s.value) }).then(() => renderMain()).catch(fail);
  });

  // A helper's model, from Settings: kept in stepModels, role -> alias ('' is WorkWork's choice).
  document.addEventListener('change', (e) => {
    if (e.target.matches?.('[data-codex-model]')) {
      const model = cleanModel(e.target.value);
      if (!model && e.target.value.trim()) { toast('Enter a valid Codex model ID.'); e.target.value = state.settings.codexModel || ''; return; }
      save({ codexModel: model }).catch(fail);
      return;
    }
    const s = e.target.closest?.('select[data-step-model]');
    if (!s) return;
    s.blur();
    const role = s.dataset.stepModel;
    save({ stepModels: { ...(state.settings.stepModels ?? {}), [role]: cleanAlias(s.value) } }).then(() => renderMain()).catch(fail);
  });

  // A part that is folded away stays the way it was left.
  document.addEventListener('toggle', (e) => {
    const id = e.target.dataset?.fold;
    if (id && e.target.isConnected) state.folds[e.target.open ? 'add' : 'delete'](id);
  }, true);

  const sending = new Set();
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act],[data-edit]');
    if (!b) return;
    if (b.dataset.edit) { state.editing = b.dataset.edit; renderMain(); $(`#path-${state.editing}`)?.focus(); return; }
    const act = b.dataset.act;
    const requestId = ['approve-save', 'file', 'replace-older'].includes(act) && b.dataset.id;
    if (requestId) {
      if (b.disabled || sending.has(requestId)) return;
      sending.add(requestId);
      b.disabled = true;
      b.setAttribute('aria-busy', 'true');
    }
    try {
      if (await app.todayAct(act, b) || await app.queueAct(act, b) || await app.makerAct(act, b)) return;
      if (act === 'status') { show(b.dataset.screenId); return; }
      if (app.filesAct(act) || await app.checkAct(act)) return;
      if (await plannerAct(act, b)) return;
      if (await phoneAct(act, b)) return;
      if (act?.startsWith('zoom-') && zoomAct(act, b)) return;
      if (act === 'alerts') { await save({ alerts: b.dataset.v === 'on' }); renderMain(); if (b.dataset.v === 'on') await state.desktop?.permissions?.request?.(['notifications'])?.catch?.(() => {}); return; }
      if (act === 'hide-window') { await app.hideWindow(); return; }
      if (act === 'auto-finish') { await save({ autoFinish: b.dataset.v === 'on' }); renderMain(); return; }
      if (act === 'step-models-reset') { const { stepModels: _gone, ...rest } = state.settings; state.settings = rest; await saveSettings(state.sys, state.settings).catch(fail); renderMain(); toast('Every helper is back on its recommended model.', { tone: 'ok' }); return; }
      if (act === 'pages-size') { state.pageSize = b.dataset.v; keep('pageSize', state.pageSize); rerenderReview(true); return; }
      if (act === 'install') {
        const r = await state.desktop.install.request();
        if (r === 'installed') toast('Installing. Open ' + APP + ' from your apps when it finishes.');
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
        toast('Ember is on this computer.');
        await runChecks();
      } else if (act === 'pull') {
        const r = await busy('pull', pullWork);
        toast(r.ok ? `Ember is up to date. ${r.detail}` : r.problem);
        if (!r.busy) await readCourses();
      } else if (act === 'outbox') {
        state.checks.outbox = await findOutbox(state.sys, state.settings.outbox, { create: true });
        state.connection = await checkConnection(state.sys, state.checks);
        toast('Outbox made.');
        renderMain(); renderStatus();
        if (ready(state.checks)) await readCourses();
      } else if (act === 'variant') {
        state.variant = b.dataset.v; keep('variant', state.variant); renderMain(); loadPreviews();
      } else if (act === 'pick') {
        const on = state.template === b.dataset.fam && b.getAttribute('aria-pressed') === 'true';
        state.template = on ? null : b.dataset.fam; keep('template', state.template); app.dropOwnTemplate();
        state.split = null; keep('split', null); renderMain();
      } else if (act === 'course') {
        const c = courseList(state.pack).find((x) => x.slug === b.dataset.c);
        const u = c.units.find((x) => x.sections.length && x.number >= 1) ?? c.units[0];
        state.sel = { course: c.slug, unit: u.number }; keep('sel', state.sel); renderMain(); loadPreviews();
      } else if (act === 'unit') {
        state.sel = { course: b.dataset.c, unit: Number(b.dataset.u) }; keep('sel', state.sel); renderMain();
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
        await copyText($('#prompt').value).then(() => toast('Prompt copied.'), () => toast("Couldn't copy. Select the text and copy it."));
      } else if (act === 'view-review') {
        app.pickReview(b.dataset.id);
      } else if (act === 'decide' || act === 'approve-save') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const a = canDecide(job, b.dataset.d, state.reviews);
        if (!a.can) throw new Error(a.why);
        state.reviews = decide(state.reviews, b.dataset.id, b.dataset.d, state.reviewNote[b.dataset.id] ?? state.reviews[b.dataset.id]?.note ?? '');
        await saveReviews(state.sys, state.reviews);
        renderReviewParts(); rerenderReview(true); refreshMap();
        if (act === 'approve-save') {
          const f = fileState(job);
          if (!f.can || f.key !== 'ready') throw new Error(f.why || 'It is approved. Look at how saving went below.');
          await writeFileRequest(state.sys, job, { version: CF_VERSION });
          await state.ctl.refresh();
          toast('Approved. Waiting for Nest to save it.');
        } else toast(`${DECISIONS[b.dataset.d]}.`);
      } else if (act === 'file') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const f = fileState(job);
        if (!f.can) throw new Error(f.why);
        await writeFileRequest(state.sys, job, { version: CF_VERSION });
        await state.ctl.refresh();
        toast('Asked Nest to save it. It needs to be open.');
      } else if (act === 'replace-older') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const f = fileState(job);
        if (!f.can) throw new Error(f.why);
        const one = replaceable(job).filter((x) => b.dataset.line === '*' || x.line === b.dataset.line);
        if (!one.length) throw new Error('That file is no longer in the way. Press Try again.');
        await writeFileRequest(state.sys, job, { version: CF_VERSION, replace: one });
        await state.ctl.refresh();
        toast('Asked Nest to replace it. It needs to be open.');
      } else if (act === 'generate') {
        await generate();
      } else if (act === 'generate-exam') {
        await generateExam();
      } else if (act === 'exam-mode') {
        state.maker.screen = null;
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
        await copyText(j?.prompt ?? '').then(() => toast('Prompt copied.'), () => toast("Couldn't copy. Select the text and copy it."));
      } else if (act === 'map-exam') {
        state.maker.screen = null;
        state.exam = b.dataset.v; keep('exam', state.exam); state.promptEdit = null;
        app.show('create');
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
        if (c && u) { state.sel = { course: c.slug, unit: u.number }; keep('sel', state.sel); renderMain(); }
      } else if (act === 'map-unit') {
        state.sel = { course: b.dataset.c, unit: Number(b.dataset.u) }; keep('sel', state.sel); renderMain();
      } else if (act === 'lib-course') {
        state.libFilter = { ...state.libFilter, course: b.dataset.c }; renderMain();
      } else if (act === 'revise') {
        state.revise = { resourceId: b.dataset.id, objectives: [], notes: '', fromJob: null }; renderMain();
      } else if (act === 'revise-back') {
        state.revise = null; renderMain();
      } else if (act === 'revise-from-job') {
        reviseFromJob(b.dataset.id);
      } else if (act === 'send-back') {
        if (b.disabled) return;
        b.disabled = true;
        try { await app.sendBack(b.dataset.id); } finally { b.disabled = false; }
      } else if (act === 'standing-add') {
        const job = state.ctl.jobs.find((j) => j.ticket.jobId === b.dataset.id);
        const had = standingNotes(state.settings).length;
        await savePatch(addStanding(state.settings, { type: job.ticket.type, course: job.ticket.course, text: state.reviewNote[b.dataset.id] ?? state.reviews[b.dataset.id]?.note ?? '' }));
        rerenderReview(true);
        toast(standingNotes(state.settings).length > had ? `Every new ${typeLabel(job.ticket.type)} in this course now gets this note.` : 'That note is already on the list.', { tone: 'ok' });
      } else if (act === 'standing-remove' || act === 'standing-all') {
        await savePatch(act === 'standing-remove' ? removeStanding(state.settings, b.dataset.id) : scopeStanding(state.settings, b.dataset.id));
        renderMain();
      } else if (act === 'hide-job' || act === 'hide-filed' || act === 'hide-aside') {
        // One job, every saved one, or every one that was cancelled or sent back.
        const keyOf = (j) => app.listKey(j), mine = act === 'hide-job' ? (j) => j.ticket.jobId === b.dataset.id : (j) => (keyOf(j) === 'filed') === (act === 'hide-filed');
        const jobs = state.ctl.jobs.filter((j) => canHide(keyOf(j)) && !app.jobHidden(j) && mine(j)), gone = jobs.map((j) => j.ticket.jobId);
        if (!gone.length) return;
        await savePatch(hide(state.settings, gone));
        state.showHidden = false; // so what was just removed really leaves the list
        // The page moves on to the next job on the list.
        if (gone.includes(state.viewJob)) state.viewJob = null;
        if (gone.includes(state.reviewJob)) { state.reviewJob = null; keep('reviewJob', null); }
        renderQueueParts(); rerenderReview(true); pushStatus();
        const saved = jobs.filter((j) => keyOf(j) === 'filed').length;
        toast(`${gone.length === 1 ? 'Removed' : `${gone.length} jobs removed`} from the list.${saved ? ` Your saved ${saved === 1 ? 'document is' : 'documents are'} safe in Files.` : ' No file was touched.'}`, { tone: 'ok' });
      } else if (act === 'unhide-job') {
        await savePatch(unhide(state.settings, [b.dataset.id]));
        if (!state.settings.hiddenJobs.length) state.showHidden = false;
        renderQueueParts(); rerenderReview(true); pushStatus();
      } else if (act === 'toggle-hidden') {
        state.showHidden = !state.showHidden;
        rerenderReview(true);
      } else if (act === 'finish-job') {
        await state.ctl.finish();
      } else if (act === 'finish-pictures') {
        const r = await state.ctl.finishPictures(b.dataset.id);
        if (r && r.placed) toast(`The creator places the ${r.placed === 1 ? 'picture' : `${r.placed} pictures`} already made, then hands the job to Nest${r.paused ? ' once you resume the Queue' : ''}.`);
        else if (r) toast('Handed to Nest as built, with no Codex pictures.');
      } else if (act === 'cancel' || act === 'retry' || act === 'resume' || act === 'stop' || act === 'done') {
        await state.ctl[act](b.dataset.id);
        if (act === 'stop') toast('Marked as stopped. Nest checks whatever was made.');
        if (act === 'done') toast('Handed to Nest. It checks the files now.');
      } else if (act === 'pause' || act === 'unpause') {
        await state.ctl.setPaused(act === 'pause');
      } else if (act === 'copy-job-prompt' || act === 'copy-command') {
        const dir = state.sys.join(state.checks.outbox.dir, b.dataset.id);
        const text = act === 'copy-job-prompt'
          ? await state.sys.readText(state.sys.join(dir, FILES.prompt))
          : state.ctl?.queue.runs[b.dataset.id]?.provider === 'codex'
          ? codexCommandLine({ platform: state.sys.platform, workwork: state.checks.workwork.dir, jobDir: dir, model: state.ctl.modelOf(b.dataset.id), copy: true })
          : `cd ${shellQuote(state.sys.platform, state.checks.workwork.dir)}\n${claudeCommandLine({ platform: state.sys.platform, claude: state.checks.claude.path, jobDir: dir, promptPath: state.sys.join(dir, FILES.prompt), sessionId: crypto.randomUUID(), model: state.ctl?.modelOf(b.dataset.id) }).replace(/; exit \$\S+$/, '')}`;
        await copyText(text).then(
          () => toast(act === 'copy-job-prompt' ? 'Prompt copied.' : 'Command copied. Run it in a terminal; when the creator is done, press “I ran it myself” here.'),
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
    finally {
      if (requestId) {
        sending.delete(requestId);
        b.removeAttribute('aria-busy');
        b.disabled = false;
      }
    }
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


  installPhone(app);

  installPlanner(app);
  installToday(app);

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
        if (!PHONE_PLACES.some((p) => p.screens[0][0] === state.tab)) state.tab = 'create';
        $('#app').classList.add('phone');
        renderTabs();
        await loadPhone();
      }
      renderMain(); renderStatus();
      return;
    }
    appIcon().then((png) => desktop.app.dock.setIcon(png)).catch(() => {});
    desktop.window.setOptions({ width: 1320, height: 860, minWidth: 980, minHeight: 640 }).catch(() => {});
    await startDesktop();
  })().catch((e) => { $('#main').innerHTML = `<div class="notice">${icon('warn')}<span>${esc(String(e?.message ?? e))}</span></div>`; });
}
