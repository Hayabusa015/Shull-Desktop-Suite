/* The check when this window opens (ADR-0029): is Google Drive open on this computer, is anything still waiting to
 * be saved, has every new document reached Google, does every unit have its folders. It starts File Butler, which
 * answers. WorkWork and Claude Code are brought up to date behind it, and Fenix itself when a new version is out. When
 * all is well it closes by itself; what needs a hand stays, with the button that sorts it out. It can be skipped at any
 * moment. The Sync screen shows the same lines at any other time, with a button to do it all again. Part of the page:
 * main.mjs calls install(app). */

/** Longest it waits for an answer, or for documents still on their way to Google. */
export const LIMIT = 15_000;
const AGAIN = 1500, SEEN = 1100, READ = 3500;
/** What needs a hand comes first, then what is still busy; what is fine is last. */
const ORDER = { bad: 0, todo: 0, wait: 1, note: 2, ok: 3 };

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (list) => list.slice(0, 4).map((p) => p.split('/').pop()).concat(list.length > 4 ? [`and ${list.length - 4} more`] : []);

/** What the check says, a line each. `state`: ok, note (worth knowing, needs no one), wait (still busy), bad, or todo
 * (with `act`, the button for it). `also`: lines about WorkWork, Claude Code and Fenix itself, or nothing.
 * `late`: the time is up, so whatever hasn't answered by now is said to be so. `library`: 'none' when this PC has no
 * library yet, 'personal' when that one is open. */
export function lines(files, home, { also = [], ...how } = {}) {
  return [...fileLines(files, home, how), ...also.filter(Boolean)];
}
function fileLines(files, home, { late = false, error = '', library = null }) {
  if (files.state === 'updating') return [{ state: 'wait', text: files.title, more: files.text }];
  if (files.state !== 'ready') {
    const busy = ['off', 'starting'].includes(files.state) && !late;
    return [busy ? { state: 'wait', text: 'Starting Nest…' } : { state: 'bad', text: files.state === 'starting' ? 'Nest hasn’t answered yet' : files.title, more: files.text, act: ['files-open', ['off', 'closed'].includes(files.state) ? 'Start Nest' : 'Try again'] }];
  }
  if (library === 'none') return [{ state: 'todo', text: 'Files aren’t set up on this PC yet', more: 'Choose SHULL Science in Google Drive once, and every document you have is on this PC too.', act: ['check-setup', 'Set it up'] }];
  if (library === 'personal') return [{ state: 'todo', text: 'Your personal library is open', more: 'SHULL Science is checked when your teaching library is open.', act: ['check-teaching', 'Open my teaching library'] }];
  if (error) return [{ state: 'bad', text: 'Google Drive couldn’t be checked', more: error }];
  if (!home) return [{ state: late ? 'bad' : 'wait', text: late ? 'Nest hasn’t answered yet' : 'Looking at Google Drive…' }];
  if (!home.oneHome) return [{ state: 'todo', text: 'Your documents are still in two places', more: 'On this PC, and in SHULL Science in Google Drive. Bring them together once, and every PC opens the same folder.', act: ['check-home', 'Show me'] }];
  const out = [home.open
    ? { state: 'ok', text: 'Google Drive is open' }
    : { state: 'bad', text: 'Google Drive isn’t open on this PC', more: 'Open Google Drive. What you save until then is kept, and goes in by itself.' }];
  if (home.waiting.length) out.push({ state: home.open && !late ? 'wait' : 'bad', text: `${many(home.waiting.length, 'document')} waiting to be saved`, names: names(home.waiting) });
  if (!home.open) return out;
  if (home.uploading.length) out.push({ state: 'wait', up: true, text: `${many(home.uploading.length, 'new document')} going up to Google`, names: names(home.uploading) });
  else if (home.uploaded) out.push({ state: 'ok', text: 'Every new document has reached Google' });
  out.push(home.missingFolders.length
    ? { state: 'todo', text: `${many(home.missingFolders.length, 'unit or section folder')} not made yet`, names: names(home.missingFolders), act: ['check-folders', 'Make them'] }
    : { state: 'ok', text: 'Every unit and section has its folder' });
  return out;
}
/** What bringing Ember up to date came to (core/setup.mjs pullWorkWork), as a line. `had`: the version before it. */
export function emberLine(r, had) {
  const files = r.inTheWay?.length, one = files === 1;
  if (r.busy) return { state: 'note', text: 'Ember waits until your job ends', more: 'Press Sync now on the Sync screen once it has.' };
  if (r.kept) return { state: 'note', text: 'Ember was brought up to date', more: `What was changed on this PC is kept in ${r.kept.folder}`, act: ['ember-kept', 'Show it'], folder: r.kept.folder };
  if (r.ok) return { state: 'ok', text: r.commit === had ? 'Ember is up to date' : 'Ember was brought up to date' };
  if (r.offline) return { state: 'note', text: 'GitHub didn’t answer, so Ember wasn’t checked', more: 'The copy on this PC is used.' };
  if (files) return { state: 'todo', text: 'Ember isn’t up to date on this PC', more: `${one ? 'A file was' : `${files} files were`} changed here, and GitHub has ${one ? 'a newer one' : 'newer ones'}. Updating keeps yours in a folder beside Ember.`, names: names(r.inTheWay), act: ['ember-keep', 'Update Ember'] };
  return { state: 'bad', text: 'Ember couldn’t be brought up to date', more: `${r.why} The copy on this PC is used.` };
}
/** Nothing left for a person to do: documents still going up need no one, once the time is up. */
export const settled = (list, late) => list.every((l) => l.state === 'ok' || l.state === 'note' || (late && l.state === 'wait'));

/** The one sentence over the lines, and how it stands: look, busy or ok. */
export function headline(list) {
  const hands = list.filter((l) => l.state === 'bad' || l.state === 'todo').length;
  if (hands) return { tone: 'look', text: hands === 1 ? 'One thing needs a look' : `${hands} things need a look` };
  const busy = list.filter((l) => l.state === 'wait');
  if (busy.length) return { tone: 'busy', text: busy.every((l) => l.up) ? 'New documents are on their way' : 'Checking that everything is in sync' };
  return { tone: 'ok', text: list.some((l) => l.state === 'note') ? 'Your documents are in sync' : 'Everything is in sync' };
}

export function install(app) {
  const { $, esc, icon, state } = app;
  const box = $('#opencheck');
  let error = '', begun = 0, drawn = '', at = 0, syncing = false;
  const late = () => Date.now() - begun >= LIMIT;
  const now = () => lines(app.filesEngine().status(), state.home, { late: late(), error, library: state.openLibrary, also: [app.filesEngine().status().state === 'ready' && state.updated, state.work, state.claudeCode] });
  const MARK = { note: () => icon('info', { size: 16 }), ok: () => icon('check', { size: 15 }), wait: () => '<i class="dotwait"></i>', bad: () => icon('warn', { size: 17 }), todo: () => icon('folder', { size: 17 }) };

  const rows = (list) => `<ul class="synclist" aria-live="polite">${[...list].sort((a, b) => ORDER[a.state] - ORDER[b.state]).map((l) => `<li data-state="${l.state}"><span class="cmark">${MARK[l.state]()}</span><div><strong>${esc(l.text)}</strong>${l.more ? `<p>${esc(l.more)}</p>` : ''}${l.names ? `<p>${l.names.map(esc).join('<br>')}</p>` : ''}</div>
        ${l.act ? `<button type="button" class="btn${l.state === 'note' ? '' : ' primary'} press" data-act="${l.act[0]}">${esc(l.act[1])}</button>` : ''}</li>`).join('')}</ul>`;
  const top = (h, tag, under = '') => `<div class="synctop" data-tone="${h.tone}"><span class="syncmark">${h.tone === 'ok' ? icon('check', { size: 26 }) : h.tone === 'look' ? icon('warn', { size: 26 }) : icon('refresh', { size: 26 })}</span><div><${tag}>${h.text}</${tag}>${under}</div></div>`;

  function draw() {
    if (state.tab === 'sync') app.renderSync();
    if (!box.open) return;
    const list = now(), h = headline(list);
    const html = `${top(h, 'h2')}${rows(list)}
      <button type="button" class="btn press" data-act="check-close">${h.tone === 'busy' ? 'Skip' : 'Continue'}</button>`;
    if (html === drawn) return;
    drawn = html;
    box.innerHTML = html;
  }

  /* ---------- the Sync screen ---------- */
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  function syncView() {
    const list = now(), h = headline(list), home = state.home, busy = syncing || app.filesEngine().status().state === 'updating';
    const facts = [home?.oneHome && home.open && `${home.documents.toLocaleString()} documents in SHULL Science`, at && !busy && `checked at ${clock(at)}`].filter(Boolean).join(' · ');
    return `<h1 class="page-title">Sync</h1>
      <section class="card syncpage" aria-label="Sync">
        <div class="synchead">${top(h, 'h2', facts ? `<p>${esc(facts[0].toUpperCase() + facts.slice(1))}</p>` : '')}
          <button type="button" class="btn press${busy ? ' busy' : ''}" data-act="sync-now" ${busy ? 'disabled' : ''}>${icon('refresh', { size: 16 })}Sync now</button></div>
        ${rows(list)}
      </section>
      ${home?.oneHome ? `<p class="syncfoot">Every PC opens this one folder in Google Drive:<br><span class="mono">${esc(home.folder)}</span></p>` : ''}`;
  }
  /** Draw the screen again when it says something new: a button someone is on keeps its place. */
  function renderSync() {
    const m = $('#main'), html = syncView();
    if (m.hidden || (m.dataset.sync === html && m.querySelector('.syncpage'))) return;
    const on = m.contains(document.activeElement) ? document.activeElement.dataset?.act : null;
    m.innerHTML = m.dataset.sync = html;
    if (on) m.querySelector(`[data-act="${on}"]`)?.focus({ preventScroll: true });
  }
  /** Everything the opening check does, at the press of a button. `all`: WorkWork as well, which asks GitHub. */
  async function syncNow({ all = true } = {}) {
    if (syncing || !state.sys) return;
    syncing = true; begun = Date.now(); error = ''; draw();
    try {
      const work = all && state.checks?.workwork?.canPull ? app.freshWorkWork() : null;
      await app.filesEngine().open();
      while (app.filesEngine().status().state === 'ready') {
        error = await app.checkHome();
        draw();
        if (late() || state.tab !== 'sync' || !lines(app.filesEngine().status(), state.home, { error, library: state.openLibrary }).some((l) => l.state === 'wait')) break;
        await pause(AGAIN);
      }
      await work;
    } finally { syncing = false; draw(); }
  }
  /** The screen was opened: what isn't known yet is asked for. */
  function openSync() {
    renderSync();
    if (!state.home && !box.open) syncNow({ all: false }).catch(app.fail);
  }

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Ask until all is well or the check is closed. */
  async function watch() {
    while (box.open) {
      if (app.filesEngine().status().state === 'ready') error = await app.checkHome();
      draw();
      if (settled(now(), late())) { await pause(now().some((l) => l.state === 'note') ? READ : SEEN); box.close(); return; }
      await pause(late() ? AGAIN * 2 : AGAIN);
    }
  }

  let up = false; // the check is there, or on its way behind the wings: what it says needs no notice as well
  /** When the window opens: start File Butler and check. Nothing shows on a computer without it; Settings says that. */
  async function openCheck() { up = true; try { await check(); } finally { up = false; } }
  async function check() {
    if (!state.sys || !state.desktop?.childProcess?.spawn) return;
    const files = app.filesEngine(), usable = await files.here();
    // One that is too old or too new for this window says so here, and the check goes on once that is put right.
    if (!usable) { await files.open(); if (files.status().state === 'missing') return; }
    if (box.open) return;
    begun = Date.now(); error = ''; drawn = '';
    // Connect immediately. Only the native dialog must wait for the wings to land or be skipped.
    const stop = files.onStatus((s) => { if (s.state === 'starting') begun = Date.now(); draw(); });
    try {
      const show = Promise.resolve(window.fenixOpeningDone).then(() => {
        if (!document.querySelector('dialog[open]')) box.showModal();
        draw();
      });
      await Promise.all([show, usable && files.open()]);
      await watch();
    } finally { stop(); }
  }

  async function checkAct(act) {
    if (act === 'check-close') box.close();
    else if (act === 'sync-now') await syncNow();
    else if (act === 'ember-keep') await app.freshWorkWork({ keep: true });
    else if (act === 'ember-kept') await state.sys.open(state.work.folder);
    else if (act === 'check-home') { box.close(); app.show('onehome'); }
    else if (act === 'check-setup') { box.close(); app.show('files'); }
    else if (act === 'check-teaching') {
      try { await app.openTeaching(); error = ''; } catch (e) { error = String(e?.message ?? e); }
      draw();
    }
    else if (act === 'check-folders') {
      try { await app.askFiles('home_make_folders'); await app.checkHome(); } catch (e) { error = String(e?.message ?? e); }
      draw();
    } else return false;
    return true;
  }
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  /** Google Drive answered: from here, or from File Butler's screens while they are open. */
  const checked = () => { at = Date.now(); };
  Object.assign(app, { openCheck, checkAct, checkIsUp: () => up, drawCheck: draw, openSync, renderSync, checked });
}
