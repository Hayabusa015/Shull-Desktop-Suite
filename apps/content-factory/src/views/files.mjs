/* File Butler's own screens, inside this window (docs/architecture/ONE_APP_PLAN.md). They are a page of their own
 * (files/, built from apps/file-butler) in a frame that stays put while the rest of this page is redrawn, and
 * everything they ask goes through src/files/engine.mjs to the File Butler running on this computer. The menu is
 * this window's: it says which of them is open. Part of the page: main.mjs calls install(app). */
import { APP } from '../core/name.mjs';
import { makeEngine } from '../files/engine.mjs';
import { makeUpdate, known } from '../files/update.mjs';
import { findFileButler } from '../core/setup.mjs';
import { saveSettings } from '../core/settings.mjs';
import { BUILD } from '../core/build-info.mjs';

const PAGE = 'files/index.html';
/** This window's screens that File Butler draws, and its own name for each. */
const DRAWN = { files: 'files', inbox: 'inbox', filerules: 'rules', versions: 'revisions', duplicates: 'duplicates', onehome: 'onehome', filesettings: 'settings', backup: 'backup', activity: 'activity' };
/** Its other screens: two shelves of the library, and the finished jobs, which Review has. */
const BELONGS = { favorites: 'files', recent: 'files', ready: 'review' };
const screenFor = (view) => BELONGS[view] ?? Object.keys(DRAWN).find((k) => DRAWN[k] === view);
/** Windows writes one folder in many ways. */
const samePath = (a, b) => { const n = (p) => String(p ?? '').replace(/[\\/]+/g, '/').replace(/\/$/, ''); return /^[a-z]:/i.test(a ?? '') ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b); };

export function install(app) {
  const { $, esc, icon, state } = app;
  let updater = null, engine = null, frame = null, line = null, was = 'off', view = 'files', target = null;
  /** Temp folders this window made for dropped files. Nothing else is ever cleared away. */
  const kept = new Set();

  function theEngine() {
    if (engine) return engine;
    engine = makeEngine({
      sys: state.sys,
      spawn: (program, args) => state.desktop.childProcess.spawn(program, args),
      dataDir: async () => (await findFileButler(state.sys)).dir ?? null,
    });
    engine.onEvent((event, payload) => {
      line?.postMessage({ event, payload });
      if (event === 'rules') checkFolders();
      // Something was saved or filed: it's on the list now, and on the job's receipt.
      if (event === 'ingest') { app.refreshLibrary(); if (payload?.kind === 'job') state.ctl?.refresh().catch(() => {}); }
      if (event === 'profile-changed' || (event === 'ingest' && ['drive-open', 'drive-closed', 'job'].includes(payload?.kind))) checkHome();
    });
    engine.onStatus((s) => {
      // The screens start afresh with a File Butler that came back: what they show may have changed meanwhile.
      if (s.state === 'ready' && frame && was !== 'ready') { line = null; frame.src = PAGE; }
      if (s.state === 'ready') { checkFolders(); checkHome(); } else { filesTold({}); state.home = state.openLibrary = null; }
      was = s.state;
      draw();
      app.renderStatus();
      app.drawCheck();
    });
    return engine;
  }

  /** This window and File Butler are one program: bring File Butler to the version this window was published with
   * (files/update.mjs). At every start, and `asked` when a button was pressed, which also installs it where it isn't. */
  function updateFiles({ asked = false } = {}) {
    const wanted = BUILD?.engine;
    if (state.sys.platform !== 'win32' || !known(wanted) || !state.desktop?.childProcess?.spawn) return;
    updater ??= makeUpdate({ sys: state.sys, wanted, about: theEngine().about });
    // An installer that this computer refuses isn't run again at every start.
    const tried = state.settings.fileButlerUpdate;
    if (!asked && tried?.version === wanted.version && Date.now() - tried.at < 20 * 3_600_000) return;
    let began = false;
    theEngine().prepare((begin) => updater.bring({ install: asked, begin: () => { began = true; state.updated = null; begin(); app.renderStatus(); } }))
      .catch((e) => { console.error('Update:', e); return began ? 'failed' : 'current'; })
      .then(async (how) => {
        if (!began) return;
        state.updated = how === 'updated' ? { state: 'ok', text: `${APP} was updated` }
          : { state: 'note', text: `${APP} couldn’t update itself`, more: how === 'offline' ? 'The new version couldn’t be fetched. The last one works as before, and it tries again the next time you open it.' : 'The last version works as before. It tries again tomorrow, or press Update in Settings, under Programs and folders.' };
        state.settings.fileButlerUpdate = how === 'failed' ? { version: wanted.version, at: Date.now() } : undefined;
        saveSettings(state.sys, state.settings).catch(() => {});
        await theEngine().open();
        app.drawCheck();
        if (!$('#opencheck').open) app.toast(state.updated.text, { tone: how === 'updated' ? 'ok' : 'info' });
        if (state.checks) state.checks.fileButler = await findFileButler(state.sys);
        app.renderMain();
      }).catch(app.fail);
  }
  /** The button that installs or updates File Butler, or null when there is nothing to press. */
  function updateButton() {
    if (state.sys?.platform !== 'win32' || !known(BUILD?.engine)) return null;
    const s = theEngine().status();
    return s.state === 'missing' || (state.checks && !state.checks.fileButler?.ok) ? 'Install it' : s.state === 'old' || state.settings.fileButlerUpdate ? 'Update' : null;
  }

  /** Files dropped on the screens: the browser gives their contents, never where they are, and File Butler imports from a folder. */
  async function keepDropped({ files }) {
    const { sys, desktop } = state;
    const folder = sys.join(await desktop.os.tmpdir(), `shull-dropped-${crypto.randomUUID()}`);
    kept.add(folder);
    try {
      const top = new Set();
      for (const { path, file } of files) {
        const parts = path.split('/');
        if (parts.some((p) => !p || p === '.' || p === '..' || /[\\/:]/.test(p))) throw new Error(`"${path}" can't be copied from here.`);
        await sys.mkdir(sys.join(folder, ...parts.slice(0, -1)));
        await sys.writeBytes(sys.join(folder, ...parts), new Uint8Array(await file.arrayBuffer()));
        top.add(parts[0]);
      }
      return { folder, paths: [...top].map((n) => sys.join(folder, n)) };
    } catch (e) {
      await forgetDropped({ folder });
      throw e;
    }
  }
  async function forgetDropped({ folder }) {
    if (!kept.delete(folder)) return;
    await state.desktop.fs.rm(folder, { recursive: true, force: true });
  }
  const OWN = { keep_dropped: keepDropped, forget_dropped: forgetDropped };

  async function answer(to, { id, cmd, args }) {
    try {
      const ok = OWN[cmd] ? await OWN[cmd](args) : await theEngine().ask(cmd, args, (progress) => to.postMessage({ id, progress }));
      to.postMessage({ id, ok });
    } catch (e) {
      to.postMessage({ id, err: e?.message ?? e });
    }
  }

  const theme = () => document.documentElement.dataset.theme;
  addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || e.data !== 'shull-files:ready') return;
    const { port1, port2 } = new MessageChannel();
    line = port1;
    port1.onmessage = ({ data }) => {
      if (line !== port1) return; // screens that were replaced
      if (data.tell === 'status') filesTold(data.payload);
      else if (data.tell === 'view') follow(data.payload);
      else if (data.tell === 'search') app.openFind();
      else if (data.tell === 'revise') app.reviseFile(data.payload);
      else if (data.cmd) answer(port1, data);
    };
    frame.contentWindow.postMessage('shull-files:line', '*', [port2]);
    port1.postMessage({ event: 'window:theme', payload: theme() });
    turnTo();
  });
  new MutationObserver(() => line?.postMessage({ event: 'window:theme', payload: theme() })).observe(document.documentElement, { attributeFilter: ['data-theme'] });

  /** What the screens say about themselves: the files that wait for a decision, for the menu, and what needs a hand. */
  function filesTold({ ok = true, text = '', inbox = 0, dupes = 0, home = null }) {
    if (home) homeIs(home); else checkHome();
    const now = { ok, text, inbox, dupes };
    if (JSON.stringify(now) === JSON.stringify(state.filesSay)) return;
    state.filesSay = now;
    state.inboxCount = inbox;
    state.duplicateCount = dupes;
    app.renderTabs();
    app.renderStatus();
    if (state.tab === 'today') app.renderMain();
  }

  /** How SHULL Science in Google Drive is (ADR-0029): from File Butler's screens while they are open, else asked for here.
   * `library`: why it can't be told, when that is no fault: 'none' on a PC without a library, 'personal' with that one open. */
  function homeIs(home, library = null) {
    if (home) app.checked();
    if (JSON.stringify([home, library]) === JSON.stringify([state.home, state.openLibrary ?? null])) { app.drawCheck(); return; }
    const moved = state.home?.oneHome !== home?.oneHome;
    state.home = home;
    state.openLibrary = library;
    // Backup is a screen of a library on this PC only.
    if (home?.oneHome && state.tab === 'backup') app.show('filesettings'); else if (moved) app.renderTabs();
    app.renderStatus();
    app.drawCheck();
  }
  /** Ask now. Says why it couldn't be told, or nothing. */
  async function checkHome() {
    try { homeIs(await engine.ask('home_status')); return ''; } catch (e) {
      const all = await engine.ask('list_profiles').catch(() => null);
      homeIs(null, !all ? null : !all.length ? 'none' : all.find((p) => p.active)?.kind === 'personal' ? 'personal' : null);
      return String(e?.message ?? e);
    }
  }
  /** Back to the teaching library, from a personal one. */
  async function openTeaching() {
    const t = (await engine.ask('list_profiles')).find((p) => p.kind === 'teaching');
    if (!t) { app.show('files'); return; }
    await engine.ask('switch_profile', { id: t.id });
    if (frame) { line = null; frame.src = PAGE; } // its screens start afresh with that library
    await checkHome();
  }
  setInterval(() => { if (engine?.status().state === 'ready' && !line) checkHome(); }, 30_000);

  /** Open the wanted screen in the frame, and there the file or folder that was asked for. */
  function turnTo() {
    line?.postMessage({ event: 'window:open', payload: { view, ...target } });
    if (line) target = null;
  }
  /** A button on File Butler's screens went to another of them: the menu follows, or this window's own screen opens. */
  function follow(to) {
    const screen = screenFor(to);
    if (!screen) return;
    // Bringing the documents together is done once; from then on Sync says how they are.
    if (screen === 'onehome' && state.home?.oneHome && state.tab !== 'onehome') { app.show('sync'); return; }
    if (!DRAWN[screen]) { app.show(screen); return; }
    view = to;
    app.showing(screen);
  }
  /** Show a file or folder of a library: {library, path, file}. */
  function openInFiles(what) {
    view = 'files';
    target = what;
    app.show('files');
  }

  /** The folders File Butler uses, against this window's own. */
  async function checkFolders() {
    try {
      const [out, info] = await Promise.all([engine.ask('outbox_get'), engine.ask('app_info')]);
      const o = info?.rulePack?.origin;
      state.filesFolders = { teaching: out.teaching, outbox: out.path, rules: o?.clonePath ?? null, live: !!o?.live, why: o?.fallbackReason ?? o?.namingDrift ?? '' };
    } catch { state.filesFolders = null; }
    if (['settings', 'today'].includes(state.tab)) app.renderMain();
  }
  /** One folder for finished documents and one WorkWork serve both. Null when they agree, or when File Butler isn't here to ask. */
  function foldersDiffer() {
    const f = state.filesFolders, c = state.checks;
    if (!f?.teaching || !c || engine?.status().state !== 'ready') return null;
    const outbox = !!c.outbox?.ok && !samePath(f.outbox, c.outbox.dir), rules = !!c.workwork?.ok && !samePath(f.rules, c.workwork.dir);
    return outbox || rules ? { outbox, rules } : null;
  }
  async function useSameFolders() {
    const d = foldersDiffer(), c = state.checks;
    if (!d) return;
    try {
      if (d.outbox) await engine.ask('outbox_set', { path: c.outbox.dir });
      if (d.rules) await engine.ask('rules_set_clone', { path: c.workwork.dir });
      app.toast('File Butler uses the same folders now.', { tone: 'ok' });
    } catch (e) { app.toast(String(e?.message ?? e), { tone: 'bad' }); }
    await checkFolders();
  }

  function draw() {
    const box = $('#files'), s = theEngine().status(), up = s.state === 'ready';
    if (up && !frame) {
      frame = Object.assign(document.createElement('iframe'), { name: 'shull-files', title: 'Files', src: PAGE });
      box.append(frame);
    }
    if (frame) frame.hidden = !up;
    let note = $('#files-note');
    if (up) { note?.remove(); return; }
    if (!note) { note = Object.assign(document.createElement('div'), { id: 'files-note', className: 'files-note' }); note.setAttribute('role', 'status'); box.append(note); }
    const busy = s.state === 'starting' || s.state === 'updating' || s.state === 'off';
    note.innerHTML = `<div class="card gate">${busy ? '' : `<span class="files-ico">${icon('folder', { size: 28, duo: true })}</span>`}<h2>${esc(s.title)}</h2>
      ${s.text ? `<p>${esc(s.text)}</p>` : ''}${s.state === 'failed' && s.detail ? `<p class="det mono">${esc(s.detail)}</p>` : ''}
      ${busy ? '' : `<button type="button" class="btn primary press" data-act="files-open">${icon('refresh')}${s.state === 'closed' ? 'Start File Butler' : (['old', 'missing'].includes(s.state) && updateButton()) || 'Try again'}</button>`}</div>`;
  }

  /** Show the screen if File Butler draws it, and say so. It isn't drawn into #main, so the frame keeps its place in the library. */
  function showFiles(screen) {
    const on = !!DRAWN[screen];
    $('#files').hidden = !on;
    $('#main').hidden = on;
    if (!on) return false;
    if (screenFor(view) !== screen) view = DRAWN[screen];
    turnTo();
    draw();
    const s = theEngine().status().state;
    if (s === 'off') theEngine().open();
    return true;
  }

  /** At start-up: a File Butler that is running says what waits for a decision before its screens are opened. */
  function lookForFiles() {
    if (state.sys && state.desktop?.childProcess?.spawn) theEngine().look().catch(() => {});
  }

  /** A click that belongs to these screens. */
  function filesAct(act) {
    if (act === 'files-open') { if (['old', 'missing'].includes(theEngine().status().state) && updateButton()) updateFiles({ asked: true }); else theEngine().open(); }
    else if (act === 'files-update') updateFiles({ asked: true });
    else if (act === 'same-folders') useSameFolders();
    else return false;
    return true;
  }

  /** For the status line, once this window has a line to File Butler: that says more than the files it leaves behind. */
  function filesStatus() {
    const s = engine?.status(), say = state.filesSay;
    if (s?.state === 'closed') return { tone: 'warn', text: "File Butler is closed, so nothing is saved", screen: 'files' };
    if (['old', 'newer'].includes(s?.state)) return { tone: 'warn', text: s.title, screen: 'files' };
    if (s?.state !== 'ready') return null;
    if (foldersDiffer()) return { tone: 'warn', text: 'File Butler uses another folder', screen: 'settings' };
    if (state.openLibrary === 'none') return { tone: 'warn', text: 'Files aren’t set up on this PC', screen: 'files' };
    const h = state.home, some = (n) => `${n} document${n === 1 ? '' : 's'}`;
    if (h && !h.oneHome) return { tone: 'warn', text: 'Your documents are in two places', screen: 'onehome' };
    if (h && !h.open) return { tone: 'warn', text: h.waiting.length ? `Open Google Drive: ${some(h.waiting.length)} waiting to be saved` : "Google Drive isn't open", screen: 'sync' };
    if (h?.waiting.length) return { tone: 'warn', text: `${some(h.waiting.length)} waiting to be saved`, screen: 'sync' };
    if (say && !say.ok) return { tone: 'warn', text: say.text, screen: 'filesettings' };
    const text = h?.uploading.length ? `${some(h.uploading.length)} going up to Google` : h?.uploaded ? 'Everything is in Google Drive' : 'Everything is working';
    return { tone: 'ok', text, version: s.version, screen: 'sync' };
  }
  /** One request to File Butler, for the search. Rejects when it isn't connected. */
  const askFiles = (cmd, args) => (engine ? engine.ask(cmd, args) : Promise.reject(new Error('File Butler is not connected.')));

  Object.assign(app, { updateFiles, updateButton, showFiles, filesAct, filesStatus, foldersDiffer, lookForFiles, openInFiles, askFiles, checkHome, openTeaching, filesEngine: theEngine });
}
